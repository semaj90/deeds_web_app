// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	EG2_TURBO8_BINDING_SCHEMA_V1,
	VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
	assertSingleRepresentationForCollectionV1,
	assertVideoTranscriptVectorFp32V1,
	buildTranscriptKvPayloadV1,
	buildTranscriptQdrantPointIdV1,
	buildTranscriptSegmentKeyV1,
	eg2Turbo8BindingV1Schema
} from './video-transcript-index-contract-v1.js';

const SHA_A = 'a'.repeat(64);

describe('video-transcript-index-contract-v1', () => {
	it('builds deterministic segment keys, UUIDv5-shaped Qdrant point IDs, and bounded KV payloads', () => {
		const p1 = buildTranscriptKvPayloadV1({
			sourceSha256: SHA_A,
			startMs: 1200,
			endMs: 5400,
			asrModel: 'faster-whisper-large-v3-turbo',
			representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
			library: 'case-videos'
		});
		const p2 = buildTranscriptKvPayloadV1({
			sourceSha256: SHA_A,
			startMs: 1200,
			endMs: 5400,
			asrModel: 'faster-whisper-large-v3-turbo',
			representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
			library: 'case-videos'
		});

		expect(p1).toEqual(p2);
		expect(p1.segmentKey).toBe(buildTranscriptSegmentKeyV1(SHA_A, 1200, 5400));
		expect(p1.qdrantPointId).toBe(
			buildTranscriptQdrantPointIdV1(p1.segmentKey, 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1')
		);
		expect(p1.payloadSchemaVersion).toBe('eg2-turbo8-v1');
		expect('embedding' in p1).toBe(false);
	});

	it('fails closed on representation mixing, identical revisions, invalid time ranges, or bad vectors', () => {
		const binding = eg2Turbo8BindingV1Schema.parse({
			schema: EG2_TURBO8_BINDING_SCHEMA_V1,
			collection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
			representationRevision: `sha256:${'1'.repeat(64)}`,
			projectionRevision: `sha256:${'2'.repeat(64)}`,
			modelArtifactSha256: '3'.repeat(64)
		});

		expect(() =>
			assertSingleRepresentationForCollectionV1(binding, 'embeddinggemma2-q8-challenger')
		).toThrow(/EG2_REPRESENTATION_MIX_FORBIDDEN/);

		expect(() =>
			eg2Turbo8BindingV1Schema.parse({
				...binding,
				projectionRevision: binding.representationRevision
			})
		).toThrow(/EG2_PROJECTION_REVISION_MUST_DIFFER_FROM_REPRESENTATION/);

		expect(() => buildTranscriptSegmentKeyV1(SHA_A, 5000, 1000)).toThrow(/TRANSCRIPT_TIME_RANGE_INVALID/);

		expect(() => assertVideoTranscriptVectorFp32V1(new Float32Array(384))).toThrow(/EG2_VECTOR_DIM_INVALID/);
		expect(() => assertVideoTranscriptVectorFp32V1(new Float32Array(768))).toThrow(/EG2_VECTOR_ZERO_NORM/);

		const good = new Float32Array(768);
		good[0] = 0.5;
		expect(() => assertVideoTranscriptVectorFp32V1(good)).not.toThrow();
	});
});
