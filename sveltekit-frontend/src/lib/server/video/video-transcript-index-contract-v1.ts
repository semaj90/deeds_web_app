/**
 * Video Transcript FTS / EG2 FP32 / Qdrant `turbo8` Projection Binding Contract (v1).
 *
 * Aligned byte-for-byte with the live canonical Qdrant writer:
 *   - `scripts/atlas/video_transcript_index_v1.py` (`1,381` live points, `video_transcripts_eg2_768_turbo8`)
 *   - `drizzle/manual/20261228_video_transcripts_fts_eg2_v1_PROPOSAL.sql` (PG 18.7 sidecar)
 *   - `services/go-retrieval-service/eg2_turbo8_binding.go` (`atlas.eg2-turbo8-projection-binding.v1`)
 *
 * Ownership invariants:
 *   - `scripts/atlas/video_transcript_index_v1.py` owns the live CPU Q8 `turbo8` collection IDs:
 *       packetId         = `video:{sha12}:{startMs}-{endMs}`
 *       representationId = `semantic_768_eg2_q8_cpu_video_transcript_v1`
 *       point_id         = UUIDv5(NAMESPACE_URL, `${representationId}/${packetId}`)
 *   - Never mix `:8094` CPU Q8 and `:18094` FP32 TRT-RTX inside one collection or `representationId`.
 *   - Never persist raw vectors, hidden thoughts, or tensors in Redis/Valkey KV payloads.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1 = 'video_transcripts_eg2_768_turbo8' as const;
export const EG2_TURBO8_BINDING_SCHEMA_V1 = 'atlas.eg2-turbo8-projection-binding.v1' as const;
export const EG2_TURBO8_PAYLOAD_VERSION_V1 = 'eg2-turbo8-v1' as const;

export const VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1 =
	'semantic_768_eg2_q8_cpu_video_transcript_v1' as const;
export const VIDEO_TRANSCRIPT_TRT_REPRESENTATION_ID_V1 =
	'semantic_768_eg2_trt_rtx_video_transcript_v1' as const;
export const VIDEO_TRANSCRIPT_Q8_MANIFEST_SHA256_V1 =
	'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996' as const;

export const ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1 = [
	VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1,
	VIDEO_TRANSCRIPT_TRT_REPRESENTATION_ID_V1
] as const;
export type AllowedEg2VideoRepresentationV1 = (typeof ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1)[number];

/** RFC 4122 `uuid.NAMESPACE_URL` bytes (`6ba7b811-9dad-11d1-80b4-00c04fd430c8`). */
const UUID_NAMESPACE_URL_BYTES = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const sha256Rev = z.string().regex(/^sha256:[0-9a-f]{64}$/);

export const eg2Turbo8BindingV1Schema = z
	.object({
		schema: z.literal(EG2_TURBO8_BINDING_SCHEMA_V1),
		collection: z.string().trim().min(1).max(120),
		vectorKey: z.literal('content').default('content'),
		distanceMetric: z.literal('Cosine').default('Cosine'),
		datatype: z.literal('turbo8').default('turbo8'),
		payloadSchemaVersion: z.literal(EG2_TURBO8_PAYLOAD_VERSION_V1).default(EG2_TURBO8_PAYLOAD_VERSION_V1),
		representationId: z.enum(ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1),
		representationRevision: sha256Rev,
		projectionRevision: sha256Rev,
		modelArtifactSha256: sha256Hex
	})
	.strict()
	.refine((b) => b.representationRevision !== b.projectionRevision, {
		message: 'EG2_PROJECTION_REVISION_MUST_DIFFER_FROM_REPRESENTATION'
	});

export type Eg2Turbo8BindingV1 = z.infer<typeof eg2Turbo8BindingV1Schema>;

/** Matches `scripts/atlas/video_transcript_index_v1.py` `packetId`: `video:{sha12}:{startMs}-{endMs}`. */
export function buildTranscriptSegmentKeyV1(
	sourceSha256: string,
	startMs: number,
	endMs: number
): string {
	const cleaned = sourceSha256.toLowerCase().replace(/^sha256:/, '');
	const sha = sha256Hex.parse(cleaned);
	if (!Number.isInteger(startMs) || !Number.isInteger(endMs) || startMs < 0 || endMs < startMs) {
		throw new RangeError(`TRANSCRIPT_TIME_RANGE_INVALID:${startMs}..${endMs}`);
	}
	return `video:${sha.slice(0, 12)}:${startMs}-${endMs}`;
}

/**
 * Exact RFC 4122 UUIDv5 matching Python `scripts/atlas/video_transcript_index_v1.py:181`:
 *   `str(uuid.uuid5(uuid.NAMESPACE_URL, f"{REPRESENTATION_ID}/{packet['packetId']}"))`
 */
export function buildTranscriptQdrantPointIdV1(
	packetId: string,
	representationId: AllowedEg2VideoRepresentationV1
): string {
	const hash = createHash('sha1')
		.update(UUID_NAMESPACE_URL_BYTES)
		.update(`${representationId}/${packetId}`, 'utf8')
		.digest();
	const bytes = Buffer.from(hash.subarray(0, 16));
	bytes[6] = (bytes[6]! & 0x0f) | 0x50; // version 5
	bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
	const hex = bytes.toString('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Fail-closed guard verifying canonical FP32 768-d finite non-zero embedding vectors. */
export function assertVideoTranscriptVectorFp32V1(vector: readonly number[] | Float32Array): void {
	if (vector.length !== 768) {
		throw new RangeError(`EG2_VECTOR_DIM_INVALID:${vector.length}`);
	}
	let normSq = 0;
	for (let i = 0; i < 768; i++) {
		const v = vector[i]!;
		if (!Number.isFinite(v)) {
			throw new RangeError(`EG2_VECTOR_NON_FINITE:index=${i}`);
		}
		normSq += v * v;
	}
	if (normSq <= 1e-12) {
		throw new RangeError('EG2_VECTOR_ZERO_NORM');
	}
}

/** Fail-closed guard preventing mixing `:8094` CPU Q8 and `:18094` FP32 TRT-RTX in one collection. */
export function assertSingleRepresentationForCollectionV1(
	collectionBinding: Eg2Turbo8BindingV1,
	candidateRepresentationId: AllowedEg2VideoRepresentationV1
): void {
	if (collectionBinding.representationId !== candidateRepresentationId) {
		throw new Error(
			`EG2_REPRESENTATION_MIX_FORBIDDEN:${collectionBinding.collection}:expected=${collectionBinding.representationId}:got=${candidateRepresentationId}`
		);
	}
}

export const transcriptKvPayloadV1Schema = z
	.object({
		packetId: z.string().regex(/^video:[0-9a-f]{12}:\d+-\d+$/),
		videoSha256: sha256Rev,
		qdrantPointId: z.string().uuid(),
		startMs: z.number().int().nonnegative(),
		endMs: z.number().int().nonnegative(),
		representationId: z.enum(ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1),
		embeddingArtifactManifestSha256: sha256Hex,
		payloadSchemaVersion: z.literal(EG2_TURBO8_PAYLOAD_VERSION_V1),
		classificationStatus: z.literal('PROPOSAL_ONLY'),
		canonicalAuthority: z.literal(false),
		library: z.string().trim().min(1).max(80).optional(),
		language: z.string().trim().min(1).max(16).optional(),
		asrModel: z.string().trim().min(1).max(120).optional()
	})
	.strict()
	.refine((p) => p.endMs >= p.startMs, { message: 'endMs must be >= startMs' });

export type TranscriptKvPayloadV1 = z.infer<typeof transcriptKvPayloadV1Schema>;

/** Build a bounded KV payload matching live Qdrant keys (no raw vectors or hidden thoughts). */
export function buildTranscriptKvPayloadV1(input: {
	sourceSha256: string;
	startMs: number;
	endMs: number;
	representationId?: AllowedEg2VideoRepresentationV1;
	embeddingArtifactManifestSha256?: string;
	library?: string;
	language?: string;
	asrModel?: string;
}): TranscriptKvPayloadV1 {
	const rawSha = sha256Hex.parse(input.sourceSha256.toLowerCase().replace(/^sha256:/, ''));
	const rep = input.representationId ?? VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1;
	const packetId = buildTranscriptSegmentKeyV1(rawSha, input.startMs, input.endMs);
	const qdrantPointId = buildTranscriptQdrantPointIdV1(packetId, rep);
	return transcriptKvPayloadV1Schema.parse({
		packetId,
		videoSha256: `sha256:${rawSha}`,
		qdrantPointId,
		startMs: input.startMs,
		endMs: input.endMs,
		representationId: rep,
		embeddingArtifactManifestSha256: (
			input.embeddingArtifactManifestSha256 ?? VIDEO_TRANSCRIPT_Q8_MANIFEST_SHA256_V1
		).toLowerCase(),
		payloadSchemaVersion: EG2_TURBO8_PAYLOAD_VERSION_V1,
		classificationStatus: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		...(input.library ? { library: input.library } : {}),
		...(input.language ? { language: input.language } : {}),
		...(input.asrModel ? { asrModel: input.asrModel } : {})
	});
}
