import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getSeaweedFile: vi.fn(),
	dbUpdate: vi.fn(),
	dbInsert: vi.fn(),
	processEvidenceDocumentCanonicalV1: vi.fn(),
	processEvidenceImageCanonicalV1: vi.fn(),
	processCanonicalVideoAnalysisV1: vi.fn(),
	analyzeWithVlm: vi.fn(),
	embedTexts: vi.fn(),
	countEg2Tokens: vi.fn(),
	countEg2DocumentTokens: vi.fn(),
	extractEntities: vi.fn(),
	detectForensicPatterns: vi.fn(),
}));

// Object store and every persistence / embedding / model / infrastructure boundary is mocked.
vi.mock('$lib/server/seaweed-client.js', () => ({ getSeaweedFile: mocks.getSeaweedFile }));
vi.mock('$lib/server/db/client', () => ({
	db: {
		update: mocks.dbUpdate,
		insert: mocks.dbInsert,
	},
}));
vi.mock('$lib/server/evidence/process-evidence-document-v1.js', () => ({
	processEvidenceDocumentCanonicalV1: mocks.processEvidenceDocumentCanonicalV1,
}));
vi.mock('$lib/server/evidence/process-evidence-image-canonical-v1.js', () => ({
	processEvidenceImageCanonicalV1: mocks.processEvidenceImageCanonicalV1,
}));
vi.mock('$lib/server/features/evidence/video/durable-video-analysis-v1.js', () => ({
	processCanonicalVideoAnalysisV1: mocks.processCanonicalVideoAnalysisV1,
}));
vi.mock('$lib/server/analysis/entity-extraction.js', () => ({ extractEntities: mocks.extractEntities }));
vi.mock('$lib/server/analysis/forensics.js', () => ({ detectForensicPatterns: mocks.detectForensicPatterns }));
vi.mock('$lib/server/ai/vlm-document-analyzer.js', () => ({ analyzeWithVlm: mocks.analyzeWithVlm }));
vi.mock('$lib/server/batch-embedder.js', () => ({ embedTexts: mocks.embedTexts }));
vi.mock('$lib/server/eg2-token-counter.js', () => ({
	countEg2Tokens: mocks.countEg2Tokens,
	countEg2DocumentTokens: mocks.countEg2DocumentTokens,
}));

// NOTE: $lib/server/document-processor.js is deliberately NOT mocked: the real processor runs.
import { DocumentProcessingError } from '$lib/server/document-processor.js';
import { EvidenceProcessWorker } from './queue-worker.js';

const TXT_MIME = 'text/plain';
const PDF_MIME = 'application/pdf';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function digestOf(bytes: Buffer): string {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** Runs the worker against a stored object; the object store returns `bytes`. */
function uploadJob(bytes: Buffer, fileName: string, fileType: string) {
	mocks.getSeaweedFile.mockResolvedValue(bytes);
	return {
		evidenceId: `evidence-${fileName}`,
		text: `Queued source file: ${fileName}`,
		contentType: 'document',
		caseId: '00000000-0000-4000-8000-000000000010',
		metadata: {
			objectKey: `evidence/1/${fileName}`,
			object_bucket: 'legal-evidence',
			fileName,
			fileType,
			sourceSha256: digestOf(bytes),
		},
	};
}

function expectNothingPersistedOrEmbedded() {
	expect(mocks.dbUpdate).not.toHaveBeenCalled();
	expect(mocks.dbInsert).not.toHaveBeenCalled();
	expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	expect(mocks.processEvidenceImageCanonicalV1).not.toHaveBeenCalled();
	expect(mocks.processCanonicalVideoAnalysisV1).not.toHaveBeenCalled();
	expect(mocks.embedTexts).not.toHaveBeenCalled();
}

describe('EvidenceProcessWorker upload rejection (real document-processor)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.dbUpdate.mockReturnValue({ set: () => ({ where: async () => undefined }) });
		mocks.dbInsert.mockReturnValue({ values: async () => undefined });
		mocks.countEg2Tokens.mockImplementation((text: string) => text.split(/\s+/).filter(Boolean).length);
		mocks.countEg2DocumentTokens.mockImplementation((_name: string, text: string) =>
			text.split(/\s+/).filter(Boolean).length,
		);
		mocks.extractEntities.mockResolvedValue([]);
		mocks.detectForensicPatterns.mockReturnValue([]);
		mocks.embedTexts.mockResolvedValue([]);
		mocks.processEvidenceDocumentCanonicalV1.mockImplementation(async (input: { sourceBytes: Buffer }) => ({
			chunkCount: 1,
			persistedCount: 1,
			sourceRevision: digestOf(input.sourceBytes),
		}));
	});

	it('rejects a 0-byte file with EMPTY_INPUT and persists or embeds nothing', async () => {
		const worker = new EvidenceProcessWorker();
		const empty = Buffer.alloc(0);

		const run = worker.processCanonical(uploadJob(empty, 'empty.txt', TXT_MIME));

		await expect(run).rejects.toBeInstanceOf(DocumentProcessingError);
		await expect(run).rejects.toMatchObject({ code: 'EMPTY_INPUT' });
		expectNothingPersistedOrEmbedded();
	});

	it('rejects a corrupt PDF with PDF_PARSE_FAILED, never sends it to the VLM, and persists nothing', async () => {
		const worker = new EvidenceProcessWorker();
		const corrupt = Buffer.from('%PDF-1.4\n%%truncated-garbage \x00\x01 not a real xref table');

		const run = worker.processCanonical(uploadJob(corrupt, 'corrupt.pdf', PDF_MIME));

		await expect(run).rejects.toBeInstanceOf(DocumentProcessingError);
		await expect(run).rejects.toMatchObject({ code: 'PDF_PARSE_FAILED' });
		expect(mocks.analyzeWithVlm).not.toHaveBeenCalled();
		expectNothingPersistedOrEmbedded();
	});

	it('rejects an .xlsx-like buffer containing NUL bytes as BINARY_CONTENT and persists nothing', async () => {
		const worker = new EvidenceProcessWorker();
		// ZIP local-file header followed by NUL-filled binary payload, as a spreadsheet would carry.
		const xlsxLike = Buffer.concat([
			Buffer.from([0x50, 0x4b, 0x03, 0x04]),
			Buffer.alloc(64, 0x00),
			Buffer.from('xl/workbook.xml'),
		]);

		const run = worker.processCanonical(uploadJob(xlsxLike, 'book.xlsx', XLSX_MIME));

		await expect(run).rejects.toBeInstanceOf(DocumentProcessingError);
		await expect(run).rejects.toMatchObject({ code: 'BINARY_CONTENT' });
		expectNothingPersistedOrEmbedded();
	});

	it('accepts a valid .txt, extracts it, and reaches canonical persistence', async () => {
		const worker = new EvidenceProcessWorker();
		const text = Buffer.from('The lease commences on 1 March and terminates on 28 February next year.');

		await expect(worker.processCanonical(uploadJob(text, 'lease.txt', TXT_MIME))).resolves.toMatchObject({
			chunkCount: 1,
			persistedCount: 1,
			sourceRevision: digestOf(text),
		});
		expect(mocks.processEvidenceDocumentCanonicalV1).toHaveBeenCalledWith(expect.objectContaining({
			evidenceId: 'evidence-lease.txt',
			text: text.toString('utf-8'),
		}));
	});
});
