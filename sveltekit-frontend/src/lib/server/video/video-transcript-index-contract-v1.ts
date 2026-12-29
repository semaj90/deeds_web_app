/**
 * Video Transcript FTS / EG2 FP32 / Qdrant `turbo8` Projection Binding Contract (v1).
 *
 * Pure CPU-only contract module aligned with:
 *   - `drizzle/manual/20261228_video_transcripts_fts_eg2_v1_PROPOSAL.sql`
 *   - `services/go-retrieval-service/eg2_turbo8_binding.go` (`atlas.eg2-turbo8-projection-binding.v1`)
 *   - Qdrant `video_transcripts_eg2_768_turbo8` (`content`, 768-d Cosine, `datatype: "turbo8"`)
 *
 * Ownership invariants:
 *   - PostgreSQL 18.7 holds canonical FP32 `vector(768)` rows.
 *   - Qdrant `turbo8` is a rebuildable quantized projection — never mix `:8094` CPU Q8 and `:18094`
 *     FP32 TRT-RTX inside the same collection or `representation_id`.
 *   - Never persist raw vectors, hidden thoughts, or tensors in Redis/Valkey KV payloads.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1 = 'video_transcripts_eg2_768_turbo8' as const;
export const EG2_TURBO8_BINDING_SCHEMA_V1 = 'atlas.eg2-turbo8-projection-binding.v1' as const;
export const EG2_TURBO8_PAYLOAD_VERSION_V1 = 'eg2-turbo8-v1' as const;

export const ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1 = [
	'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
	'embeddinggemma2-q8-challenger'
] as const;
export type AllowedEg2VideoRepresentationV1 = (typeof ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1)[number];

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

export function buildTranscriptSegmentKeyV1(
	sourceSha256: string,
	startMs: number,
	endMs: number
): string {
	const sha = sha256Hex.parse(sourceSha256.toLowerCase());
	if (!Number.isInteger(startMs) || !Number.isInteger(endMs) || startMs < 0 || endMs < startMs) {
		throw new RangeError(`TRANSCRIPT_TIME_RANGE_INVALID:${startMs}..${endMs}`);
	}
	return `vt:${sha}:${startMs}:${endMs}`;
}

export function buildTranscriptQdrantPointIdV1(
	segmentKey: string,
	representationId: AllowedEg2VideoRepresentationV1
): string {
	const hex = createHash('sha256').update(`${representationId}|${segmentKey}`).digest('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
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
		segmentKey: z.string().min(1).max(160),
		sourceSha256: sha256Hex,
		qdrantPointId: z.string().uuid(),
		startMs: z.number().int().nonnegative(),
		endMs: z.number().int().nonnegative(),
		language: z.string().trim().min(1).max(16).default('en'),
		asrModel: z.string().trim().min(1).max(120),
		representationId: z.enum(ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1),
		payloadSchemaVersion: z.literal(EG2_TURBO8_PAYLOAD_VERSION_V1),
		library: z.string().trim().min(1).max(80).optional(),
		speaker: z.string().trim().min(1).max(80).optional(),
		hasTranslation: z.boolean().default(false)
	})
	.strict()
	.refine((p) => p.endMs >= p.startMs, { message: 'endMs must be >= startMs' });

export type TranscriptKvPayloadV1 = z.infer<typeof transcriptKvPayloadV1Schema>;

/** Build a bounded KV payload safe for PG18 `metadata_kv` and Qdrant payload (no vectors/thoughts). */
export function buildTranscriptKvPayloadV1(input: {
	sourceSha256: string;
	startMs: number;
	endMs: number;
	asrModel: string;
	representationId: AllowedEg2VideoRepresentationV1;
	language?: string;
	library?: string;
	speaker?: string;
	hasTranslation?: boolean;
}): TranscriptKvPayloadV1 {
	const segmentKey = buildTranscriptSegmentKeyV1(input.sourceSha256, input.startMs, input.endMs);
	const qdrantPointId = buildTranscriptQdrantPointIdV1(segmentKey, input.representationId);
	return transcriptKvPayloadV1Schema.parse({
		segmentKey,
		sourceSha256: input.sourceSha256.toLowerCase(),
		qdrantPointId,
		startMs: input.startMs,
		endMs: input.endMs,
		language: input.language ?? 'en',
		asrModel: input.asrModel,
		representationId: input.representationId,
		payloadSchemaVersion: EG2_TURBO8_PAYLOAD_VERSION_V1,
		...(input.library ? { library: input.library } : {}),
		...(input.speaker ? { speaker: input.speaker } : {}),
		hasTranslation: Boolean(input.hasTranslation)
	});
}
