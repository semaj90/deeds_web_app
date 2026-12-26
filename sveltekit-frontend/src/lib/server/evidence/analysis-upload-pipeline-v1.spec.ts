import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
	buildAnalysisUploadEvidencePayloadV1,
	executeAnalysisUploadPipelineV1,
} from './analysis-upload-pipeline-v1.js';

const evidenceId = '0f76c08a-04d3-4f1e-a7bc-e1a7f1b54e22';
const analysisJobId = 'af5368e3-7e37-48dc-b6fd-03798462bed3';
const sourceSha256 = `sha256:${'a'.repeat(64)}`;
const metadata = {
	evidenceId,
	caseId: null,
	object_bucket: 'legal-evidence',
	objectKey: 'evidence/5/case-file.pdf',
	sourceSha256,
	fileName: 'case-file.pdf',
	contentType: 'application/pdf',
	uploadedBy: 5,
};

describe('DB-backed evidence upload pipeline contract', () => {
	it('builds a source-bound processor payload that fetches the persisted original', () => {
		const payload = buildAnalysisUploadEvidencePayloadV1({ evidenceId, analysisJobId, metadata });
		expect(payload).toMatchObject({
			evidenceId,
			text: 'Queued source file: case-file.pdf',
			sourceRevision: sourceSha256,
			metadata: {
				object_bucket: 'legal-evidence',
				objectKey: 'evidence/5/case-file.pdf',
				fileType: 'application/pdf',
				sourceSha256,
				jobId: analysisJobId,
			},
		});
	});

	it('rejects malformed source digest, unsafe object key, and mismatched evidence identity', () => {
		expect(() => buildAnalysisUploadEvidencePayloadV1({
			evidenceId, analysisJobId, metadata: { ...metadata, sourceSha256: 'unverified' },
		})).toThrow();
		expect(() => buildAnalysisUploadEvidencePayloadV1({
			evidenceId, analysisJobId, metadata: { ...metadata, objectKey: 'evidence/5/../other.pdf' },
		})).toThrow();
		expect(() => buildAnalysisUploadEvidencePayloadV1({
			evidenceId, analysisJobId, metadata: { ...metadata, evidenceId: analysisJobId },
		})).toThrow('ANALYSIS_UPLOAD_EVIDENCE_ID_MISMATCH');
		expect(() => buildAnalysisUploadEvidencePayloadV1({
			evidenceId, analysisJobId, metadata: { ...metadata, object_bucket: 'atlas-artifacts' },
		})).toThrow('ANALYSIS_UPLOAD_BUCKET_MISMATCH');
	});

	it('reports processed only after the canonical worker resolves', async () => {
		const synthesis = {
			schema: 'atlas.evidence-synthesis.v1' as const,
			status: 'DISABLED' as const,
			sourceId: evidenceId,
			sourceRevision: sourceSha256,
			textSourceSha256: null,
			provider: null,
			producerRevision: null,
			modelId: null,
			outputSha256: null,
			claims: [],
			rejectedFactCount: 0,
			textTruncated: false,
			canonicalAuthority: false as const,
			summaryStatus: 'NOT_GENERATED' as const,
		};
		const processEvidence = vi.fn().mockResolvedValue({
			chunkCount: 2,
			persistedCount: 2,
			sourceRevision: sourceSha256,
			synthesis,
		});
		const result = await executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata, processEvidence,
		});
		expect(processEvidence).toHaveBeenCalledOnce();
		expect(result).toMatchObject({
			status: 'processed', evidenceId, sourceRevision: sourceSha256, representationId: 'semantic_768',
			canonicalStore: 'postgresql.evidence_vectors', chunkCount: 2, persistedCount: 2,
			synthesis,
		});
		processEvidence.mockRejectedValueOnce(new Error('embedding unavailable'));
		await expect(executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata, processEvidence,
		})).rejects.toThrow('embedding unavailable');
	});

	it('does not report success without a complete source-matched persistence receipt', async () => {
		const processEvidence = vi.fn().mockResolvedValue({
			chunkCount: 2,
			persistedCount: 1,
			sourceRevision: sourceSha256,
		});
		await expect(executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata, processEvidence,
		})).rejects.toThrow('ANALYSIS_UPLOAD_CANONICAL_RECEIPT_INVALID');
	});

	it('accepts a zero-vector video receipt only when canonical persistence was verified', async () => {
		const processEvidence = vi.fn().mockResolvedValue({
			chunkCount: 0,
			persistedCount: 0,
			sourceRevision: sourceSha256,
			canonicalReceiptVerified: true,
			canonicalStore: 'postgresql.evidence+audio_transcripts+whisper_segments',
		});
		const result = await executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata, processEvidence,
		});
		expect(result).toMatchObject({
			status: 'processed',
			canonicalReceiptVerified: true,
			canonicalStore: 'postgresql.evidence+audio_transcripts+whisper_segments',
			chunkCount: 0,
			persistedCount: 0,
		});
	});

	it('forwards source-processing stage updates without changing the canonical receipt', async () => {
		const stages = ['source_fetch', 'text_extraction', 'content_analysis', 'canonical_indexing'] as const;
		const onProgress = vi.fn();
		const processEvidence = vi.fn(async (_payload, reportProgress) => {
			for (const stage of stages) await reportProgress?.(stage);
			return { chunkCount: 1, persistedCount: 1, sourceRevision: sourceSha256 };
		});

		const result = await executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata, processEvidence, onProgress,
		});

		expect(onProgress.mock.calls.map(([stage]) => stage)).toEqual(stages);
		expect(result).toMatchObject({ status: 'processed', sourceRevision: sourceSha256 });
	});
});

describe('upload pipeline stage failures', () => {
	const receipt = (analysis: unknown) => async () => ({
		chunkCount: 0, persistedCount: 0, canonicalReceiptVerified: true,
		sourceRevision: sourceSha256, analysis,
	});

	it('records failed stages with their error text on the job result', async () => {
		const result = await executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata,
			processEvidence: receipt({
				status: 'PARTIAL',
				substages: {
					transcription: { status: 'FAILED', error: 'path outside ASR_ALLOWED_ROOTS' },
					keyframes: { status: 'FAILED', count: 0 },
					yolo: { status: 'COMPLETED' },
				},
			}),
		});
		expect(result.status).toBe('processed');
		expect(result.stageFailures).toEqual([
			{ stage: 'transcription', status: 'FAILED', error: 'path outside ASR_ALLOWED_ROOTS' },
			{ stage: 'keyframes', status: 'FAILED', error: 'NO_ERROR_TEXT_RECORDED' },
		]);
	});

	it('adds nothing when no stage failed, including a silent video', async () => {
		const result = await executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId, metadata,
			processEvidence: receipt({
				substages: {
					transcription: { status: 'SKIPPED_NO_AUDIO' },
					audioEmbedding: { status: 'SKIPPED_NO_AUDIO' },
					keyframes: { status: 'COMPLETED', count: 3 },
					adaptiveKeyframeSelection: { status: 'UNAVAILABLE' },
				},
			}),
		});
		expect(result).not.toHaveProperty('stageFailures');
	});

	it('stores 3D files without reading them as text or embedding them', async () => {
		const bytes = new Uint8Array([78, 71, 83, 80, 0, 0]);
		const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
		const processEvidence = vi.fn();
		const run = (sha: string) => executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId,
			metadata: { ...metadata, fileName: 'room.SPZ', objectKey: 'evidence/5/room.spz', sourceSha256: sha },
			processEvidence,
			readSource: async () => bytes,
		});
		await expect(run(digest)).resolves.toMatchObject({
			status: 'processed', chunkCount: 0, persistedCount: 0, canonicalReceiptVerified: true,
		});
		await expect(run(sourceSha256)).rejects.toThrow('EVIDENCE_SOURCE_REVISION_READBACK_MISMATCH');
		expect(processEvidence).not.toHaveBeenCalled();
	});

	const runTable = (fileName: string, text: string) => {
		const bytes = new TextEncoder().encode(text);
		const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
		const persistTable = vi.fn(async (_id: string, _table: Record<string, unknown>) => {});
		const processEvidence = vi.fn(async () => ({ chunkCount: 1, persistedCount: 1, sourceRevision: digest }));
		const result = executeAnalysisUploadPipelineV1({
			evidenceId, analysisJobId,
			metadata: { ...metadata, fileName, objectKey: `evidence/5/${fileName}`, sourceSha256: digest },
			processEvidence,
			persistTable,
			readSource: async () => bytes,
		});
		return { result, persistTable, processEvidence, digest };
	};

	it('persists schema, row count and row locators for a table, then processes it as before', async () => {
		const { result, persistTable, processEvidence, digest } = runTable('calls.csv', 'who,minutes\nann,3\nbo,5\n');
		await expect(result).resolves.toMatchObject({ status: 'processed', chunkCount: 1 });
		expect(processEvidence).toHaveBeenCalledOnce();
		expect(persistTable).toHaveBeenCalledWith(evidenceId, expect.objectContaining({
			ok: true, format: 'csv', sourceRevision: digest, rowCount: 2,
			chunks: [{ chunkIndex: 0, sheetName: null, rowStart: 0, rowEnd: 2 }],
			sampleRowsTruncated: false,
		}));
	});

	it('records a typed failure and never processes or completes a malformed table', async () => {
		const { result, persistTable, processEvidence } = runTable('bad.json', '{"a": [1, ');
		await expect(result).rejects.toThrow('EVIDENCE_TABLE_PARSE_FAILED');
		expect(persistTable).toHaveBeenCalledWith(evidenceId, expect.objectContaining({ ok: false, errorCode: 'PARSE_FAILED' }));
		expect(processEvidence).not.toHaveBeenCalled();
	});
});
