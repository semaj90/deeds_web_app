// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	EG2_TURBO8_BINDING_SCHEMA_V1,
	VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1,
	VIDEO_TRANSCRIPT_Q8_MANIFEST_SHA256_V1,
	VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
	VIDEO_TRANSCRIPT_TRT_REPRESENTATION_ID_V1,
	assertSingleRepresentationForCollectionV1,
	assertVideoTranscriptVectorFp32V1,
	buildTranscriptKvPayloadV1,
	buildTranscriptQdrantPointIdV1,
	buildTranscriptSegmentKeyV1,
	eg2Turbo8BindingV1Schema
} from './video-transcript-index-contract-v1.js';

// Verified directly against live Qdrant `video_transcripts_eg2_768_turbo8` scroll output (2026-12-28).
const LIVE_SHA_1 = '7cdd3185af6f6e4070312768e6e9c4a20f98001eb9b64f62e3c37ef633a6b283';
const LIVE_SHA_2 = '3ae830aac7549cefc9cd02a7b11be92bea3bd94ac1854d040a56af23aa1ed934';

describe('video-transcript-index-contract-v1', () => {
	it('matches live Python uuid5 point IDs and packetIds byte-for-byte', () => {
		const p1 = buildTranscriptKvPayloadV1({
			sourceSha256: `sha256:${LIVE_SHA_1}`,
			startMs: 0,
			endMs: 61840,
			library: 'retrieval-rag'
		});
		expect(p1.packetId).toBe('video:7cdd3185af6f:0-61840');
		expect(p1.qdrantPointId).toBe('0036eb4f-b3e8-59cb-91a7-86c7074e3085');
		expect(p1.videoSha256).toBe(`sha256:${LIVE_SHA_1}`);
		expect(p1.representationId).toBe(VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1);
		expect(p1.embeddingArtifactManifestSha256).toBe(VIDEO_TRANSCRIPT_Q8_MANIFEST_SHA256_V1);
		expect(p1.classificationStatus).toBe('PROPOSAL_ONLY');
		expect(p1.canonicalAuthority).toBe(false);
		expect('embedding' in p1).toBe(false);

		const packetId2 = buildTranscriptSegmentKeyV1(LIVE_SHA_2, 271500, 333500);
		expect(packetId2).toBe('video:3ae830aac754:271500-333500');
		expect(buildTranscriptQdrantPointIdV1(packetId2, VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1)).toBe(
			'009b5669-4921-5749-9a5e-c33000a49775'
		);
	});

	it('fails closed on representation mixing, identical revisions, invalid time ranges, or bad vectors', () => {
		const binding = eg2Turbo8BindingV1Schema.parse({
			schema: EG2_TURBO8_BINDING_SCHEMA_V1,
			collection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			representationId: VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1,
			representationRevision: `sha256:${'1'.repeat(64)}`,
			projectionRevision: `sha256:${'2'.repeat(64)}`,
			modelArtifactSha256: VIDEO_TRANSCRIPT_Q8_MANIFEST_SHA256_V1
		});

		expect(() =>
			assertSingleRepresentationForCollectionV1(binding, VIDEO_TRANSCRIPT_TRT_REPRESENTATION_ID_V1)
		).toThrow(/EG2_REPRESENTATION_MIX_FORBIDDEN/);

		expect(() =>
			eg2Turbo8BindingV1Schema.parse({
				...binding,
				projectionRevision: binding.representationRevision
			})
		).toThrow(/EG2_PROJECTION_REVISION_MUST_DIFFER_FROM_REPRESENTATION/);

		expect(() => buildTranscriptSegmentKeyV1(LIVE_SHA_1, 5000, 1000)).toThrow(/TRANSCRIPT_TIME_RANGE_INVALID/);

		expect(() => assertVideoTranscriptVectorFp32V1(new Float32Array(384))).toThrow(/EG2_VECTOR_DIM_INVALID/);
		expect(() => assertVideoTranscriptVectorFp32V1(new Float32Array(768))).toThrow(/EG2_VECTOR_ZERO_NORM/);

		const good = new Float32Array(768);
		good[0] = 0.5;
		expect(() => assertVideoTranscriptVectorFp32V1(good)).not.toThrow();
	});
});
