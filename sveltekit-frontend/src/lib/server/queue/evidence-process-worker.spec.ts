import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getSeaweedFile: vi.fn(),
	processDocument: vi.fn(),
	extractEntities: vi.fn(),
	detectForensicPatterns: vi.fn(),
	processEvidenceDocumentCanonicalV1: vi.fn(),
	processEvidenceImageCanonicalV1: vi.fn(),
	processCanonicalVideoAnalysisV1: vi.fn(),
}));

vi.mock('$lib/server/seaweed-client.js', () => ({ getSeaweedFile: mocks.getSeaweedFile }));
vi.mock('$lib/server/document-processor.js', () => ({ processDocument: mocks.processDocument }));
vi.mock('$lib/server/analysis/entity-extraction.js', () => ({ extractEntities: mocks.extractEntities }));
vi.mock('$lib/server/analysis/forensics.js', () => ({ detectForensicPatterns: mocks.detectForensicPatterns }));
vi.mock('$lib/server/evidence/process-evidence-document-v1.js', () => ({
	processEvidenceDocumentCanonicalV1: mocks.processEvidenceDocumentCanonicalV1,
}));
vi.mock('$lib/server/evidence/process-evidence-image-canonical-v1.js', () => ({
	processEvidenceImageCanonicalV1: mocks.processEvidenceImageCanonicalV1,
}));
vi.mock('$lib/server/features/evidence/video/durable-video-analysis-v1.js', () => ({
	processCanonicalVideoAnalysisV1: mocks.processCanonicalVideoAnalysisV1,
}));

import { EvidenceProcessWorker } from './queue-worker.js';

function sourceRevision(bytes: Uint8Array): string {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

describe('EvidenceProcessWorker canonical vector path', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getSeaweedFile.mockResolvedValue(Buffer.from('uploaded legal source'));
		mocks.processDocument.mockResolvedValue({ rawText: 'Extracted legal text', extractionMethod: 'fixture' });
		mocks.extractEntities.mockResolvedValue([{ label: 'fixture' }]);
		mocks.detectForensicPatterns.mockReturnValue([]);
		mocks.processEvidenceDocumentCanonicalV1.mockResolvedValue({
			chunkCount: 1,
			persistedCount: 1,
			sourceRevision: sourceRevision(Buffer.from('uploaded legal source')),
		});
		mocks.processEvidenceImageCanonicalV1.mockImplementation(async (input: { sourceRevision: string }) => ({
			analysis: { schema: 'atlas.evidence-visual-analysis.v1', sourceRevision: input.sourceRevision },
			vectorId: 'multimodal-vector-1',
			qdrantPointId: 'projection-point-1',
			outputSha256: `sha256:${'a'.repeat(64)}`,
			chunkCount: 1 as const,
			persistedCount: 1 as const,
			sourceRevision: input.sourceRevision,
			representationId: 'evidence_multimodal_semantic_768' as const,
			canonicalStore: 'postgresql.evidence_multimodal_vectors' as const,
		}));
		mocks.processCanonicalVideoAnalysisV1.mockResolvedValue({
			canonicalReceiptVerified: true,
			chunkCount: 0,
			persistedCount: 0,
			sourceRevision: sourceRevision(Buffer.from('uploaded legal source')),
			analysisRevision: 'video-analysis-v1:fixture',
			representationId: 'video-analysis-v1',
			canonicalStore: 'postgresql.evidence+audio_transcripts+whisper_segments',
			analysis: { status: 'PARTIAL', transcriptionStatus: 'SKIPPED_NO_AUDIO', transcriptSegmentCount: 0, detectorStatus: 'UNAVAILABLE', frameCount: 0, coverage: 'BOUNDED_SAMPLE_NOT_FULL_VIDEO_COVERAGE' },
		});
	});

	it('writes no vectors and returns a verified non-vector receipt when embeddings are off', async () => {
		const bytes = Buffer.from('image-only bytes');
		const digest = sourceRevision(bytes);
		mocks.getSeaweedFile.mockResolvedValue(bytes);
		mocks.processDocument.mockResolvedValue({ rawText: '', extractionMethod: 'image-no-ocr' });
		const worker = new EvidenceProcessWorker();

		await expect(worker.processCanonical({
			evidenceId: 'evidence-no-embeddings',
			text: 'Queued source file: photo.png',
			contentType: 'document',
			caseId: '00000000-0000-4000-8000-000000000003',
			metadata: {
				objectKey: 'evidence/1/photo.png',
				object_bucket: 'legal-evidence',
				fileName: 'photo.png',
				fileType: 'image/png',
				sourceSha256: digest,
				enableEmbeddings: false,
			},
		})).resolves.toEqual({
			chunkCount: 0,
			persistedCount: 0,
			sourceRevision: digest,
			canonicalReceiptVerified: true,
			representationId: 'none',
			canonicalStore: 'postgresql.evidence',
		});
		expect(mocks.processEvidenceImageCanonicalV1).not.toHaveBeenCalled();
		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('rejects legacy RabbitMQ execution outside the durable analysis_jobs worker', async () => {
		const worker = new EvidenceProcessWorker();
		await expect(worker.process({ evidenceId: 'evidence-legacy', text: 'payload' }))
			.rejects.toThrow('EVIDENCE_PROCESS_REQUIRES_DURABLE_ANALYSIS_JOB');
		expect(mocks.getSeaweedFile).not.toHaveBeenCalled();
		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('verifies the uploaded bytes and persists through the canonical processor without projection bypass', async () => {
		const bytes = Buffer.from('uploaded legal source');
		const digest = sourceRevision(bytes);
		const worker = new EvidenceProcessWorker();
		const stages: string[] = [];

		await worker.processCanonical({
			evidenceId: 'evidence-1',
			text: 'form placeholder',
			contentType: 'application/pdf',
			caseId: 'case-1',
			metadata: {
				objectKey: 'evidence/1/file.pdf',
				object_bucket: 'legal-evidence',
				fileName: 'file.pdf',
				sourceSha256: digest,
				source_revision: digest,
			},
		}, (stage) => { stages.push(stage); });

		expect(stages).toEqual([
			'source_fetch',
			'text_extraction',
			'content_analysis',
			'canonical_indexing',
		]);

		expect(mocks.getSeaweedFile).toHaveBeenCalledWith('legal-evidence', 'evidence/1/file.pdf');
		expect(mocks.processEvidenceDocumentCanonicalV1).toHaveBeenCalledWith(expect.objectContaining({
			evidenceId: 'evidence-1',
			text: 'Extracted legal text',
			metadata: expect.objectContaining({ caseId: 'case-1', source_revision: digest }),
		}));
		const canonicalInput = mocks.processEvidenceDocumentCanonicalV1.mock.calls[0][0];
		expect(canonicalInput.sourceBytes).toEqual(bytes);
		expect(canonicalInput.metadata).not.toHaveProperty('objectKey');
		expect(canonicalInput.metadata).not.toHaveProperty('object_bucket');
	});

	it('returns chunk persistence counts and rejects incomplete canonical readback', async () => {
		const bytes = Buffer.from('uploaded legal source');
		const digest = sourceRevision(bytes);
		const worker = new EvidenceProcessWorker();
		const payload = {
			evidenceId: 'evidence-receipt',
			text: 'form placeholder',
			metadata: {
				objectKey: 'evidence/1/file.pdf',
				object_bucket: 'legal-evidence',
				fileName: 'file.pdf',
				sourceSha256: digest,
			},
		};

		await expect(worker.processCanonical(payload)).resolves.toMatchObject({
			chunkCount: 1,
			persistedCount: 1,
			sourceRevision: digest,
		});
		mocks.processEvidenceDocumentCanonicalV1.mockResolvedValueOnce({
			chunkCount: 2,
			persistedCount: 1,
			sourceRevision: digest,
		});
		await expect(worker.processCanonical(payload)).rejects.toThrow(
			'EVIDENCE_CANONICAL_PERSISTENCE_RECEIPT_INVALID',
		);
	});

	it('uses the uploaded MIME type and forwards verified image bytes to visual analysis', async () => {
		const bytes = Buffer.from('uploaded image bytes');
		mocks.getSeaweedFile.mockResolvedValue(bytes);
		mocks.processEvidenceDocumentCanonicalV1.mockResolvedValue({
			chunkCount: 1,
			persistedCount: 1,
			sourceRevision: sourceRevision(bytes),
		});
		const digest = sourceRevision(bytes);
		const worker = new EvidenceProcessWorker();

		await worker.processCanonical({
			evidenceId: 'evidence-image',
			text: 'form placeholder',
			contentType: 'document',
			caseId: '00000000-0000-4000-8000-000000000001',
			metadata: {
				objectKey: 'evidence/1/image.png',
				object_bucket: 'legal-evidence',
				fileName: 'image.png',
				fileType: 'image/png',
				sourceSha256: digest,
			},
		});

		expect(mocks.processDocument).toHaveBeenCalledWith(expect.objectContaining({
			mimeType: 'image/png',
		}));
		expect(mocks.processEvidenceDocumentCanonicalV1).toHaveBeenCalledWith(expect.objectContaining({
			sourceBytes: bytes,
			contentType: 'image/png',
			visualAnalysis: expect.objectContaining({ sourceRevision: digest }),
		}));
		expect(mocks.processEvidenceImageCanonicalV1).toHaveBeenCalledWith(expect.objectContaining({
			evidenceId: 'evidence-image',
			caseId: '00000000-0000-4000-8000-000000000001',
			sourceRevision: digest,
			bytes,
		}));
	});

	it('indexes an image with no extracted text through the canonical multimodal vector owner', async () => {
		const bytes = Buffer.from('image-only bytes');
		const digest = sourceRevision(bytes);
		mocks.getSeaweedFile.mockResolvedValue(bytes);
		mocks.processDocument.mockResolvedValue({ rawText: '', extractionMethod: 'image-no-ocr' });
		const worker = new EvidenceProcessWorker();

		await expect(worker.processCanonical({
			evidenceId: 'evidence-image-only',
			text: 'Queued source file: photo.png',
			contentType: 'document',
			caseId: '00000000-0000-4000-8000-000000000002',
			metadata: {
				objectKey: 'evidence/1/photo.png',
				object_bucket: 'legal-evidence',
				fileName: 'photo.png',
				fileType: 'image/png',
				sourceSha256: digest,
			},
		})).resolves.toMatchObject({
			chunkCount: 1,
			persistedCount: 1,
			sourceRevision: digest,
			representationId: 'evidence_multimodal_semantic_768',
			canonicalStore: 'postgresql.evidence_multimodal_vectors',
		});
		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
		expect(mocks.processEvidenceImageCanonicalV1).toHaveBeenCalledOnce();
	});

	it('routes verified video bytes through the durable video stage and skips document extraction', async () => {
		const bytes = Buffer.from('uploaded legal source');
		const digest = sourceRevision(bytes);
		mocks.getSeaweedFile.mockResolvedValue(bytes);
		const worker = new EvidenceProcessWorker();
		const stages: string[] = [];

		await expect(worker.processCanonical({
			evidenceId: 'evidence-video',
			text: 'Queued source file: security.mp4',
			caseId: '00000000-0000-4000-8000-000000000003',
			metadata: {
				objectKey: 'evidence/1/security.mp4',
				object_bucket: 'legal-evidence',
				fileName: 'security.mp4',
				fileType: 'video/mp4',
				sourceSha256: digest,
				uploadedBy: 12,
				jobId: '00000000-0000-4000-8000-000000000004',
			},
		}, (stage) => { stages.push(stage); })).resolves.toMatchObject({
			canonicalReceiptVerified: true,
			analysis: { transcriptionStatus: 'SKIPPED_NO_AUDIO' },
		});

		expect(stages).toEqual(['source_fetch', 'text_extraction', 'content_analysis']);
		expect(mocks.processCanonicalVideoAnalysisV1).toHaveBeenCalledWith(expect.objectContaining({
			evidenceId: 'evidence-video',
			caseId: '00000000-0000-4000-8000-000000000003',
			analysisJobId: '00000000-0000-4000-8000-000000000004',
			uploadedBy: 12,
			sourceRevision: digest,
			bytes,
		}));
		expect(mocks.processDocument).not.toHaveBeenCalled();
		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('fails closed when an object reference has no valid source digest', async () => {
		const worker = new EvidenceProcessWorker();

		await expect(worker.processCanonical({
			evidenceId: 'evidence-2',
			text: 'placeholder',
			metadata: { objectKey: 'evidence/1/file.pdf', object_bucket: 'legal-evidence' },
		})).rejects.toThrow('EVIDENCE_SOURCE_SHA256_REQUIRED');

		expect(mocks.getSeaweedFile).not.toHaveBeenCalled();
		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('rejects embedding caller-supplied text without a persisted source object', async () => {
		const worker = new EvidenceProcessWorker();

		await expect(worker.processCanonical({
			evidenceId: 'evidence-6',
			text: 'caller-supplied content',
		})).rejects.toThrow('EVIDENCE_SOURCE_OBJECT_REFERENCE_REQUIRED');

		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('rejects object references outside the evidence bucket and prefix', async () => {
		const worker = new EvidenceProcessWorker();

		await expect(worker.processCanonical({
			evidenceId: 'evidence-5',
			text: 'placeholder',
			metadata: {
				objectKey: '../private/file.pdf',
				object_bucket: 'legal-library',
				sourceSha256: 'sha256:' + '0'.repeat(64),
			},
		})).rejects.toThrow('EVIDENCE_OBJECT_REFERENCE_INVALID');

		expect(mocks.getSeaweedFile).not.toHaveBeenCalled();
		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('rejects bytes that do not match the claimed source revision', async () => {
		const worker = new EvidenceProcessWorker();

		await expect(worker.processCanonical({
			evidenceId: 'evidence-3',
			text: 'placeholder',
			metadata: {
				objectKey: 'evidence/1/file.pdf',
				object_bucket: 'legal-evidence',
				sourceSha256: 'sha256:' + '0'.repeat(64),
			},
		})).rejects.toThrow('EVIDENCE_SOURCE_SHA256_MISMATCH');

		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});

	it('preserves intentional skipEmbedding jobs without invoking vector persistence', async () => {
		const worker = new EvidenceProcessWorker();

		await worker.processCanonical({ evidenceId: 'evidence-4', text: 'already processed', skipEmbedding: true });

		expect(mocks.processEvidenceDocumentCanonicalV1).not.toHaveBeenCalled();
	});
});
