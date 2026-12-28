/**
 * Marker anchors (MARK-01): where a scene marker sits on evidence, not only where it floats.
 *
 * Two kinds, matching the scene_markers CHECK constraints:
 * - IMAGE_UV: normalized image coordinates in [0, 1] on a still image (evidence_id).
 * - MESH_SURFACE: a triangle of a stored mesh plus barycentric weights (sums to 1).
 *
 * Anchors are DRAFT when written. Review status comes only from a server-side review route,
 * never from the client. Video UVs need a frame reference (MARK-03) and are not accepted here.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

const finite = z.number().refine(Number.isFinite, 'must be a finite number');
const sha256Revision = z.string().regex(/^sha256:[0-9a-f]{64}$/, 'must be sha256:<64 lowercase hex>');

export const imageUvAnchorSchema = z
	.object({
		kind: z.literal('IMAGE_UV'),
		u: finite.min(0).max(1),
		v: finite.min(0).max(1),
	})
	.strict();

export const meshSurfaceAnchorSchema = z
	.object({
		kind: z.literal('MESH_SURFACE'),
		meshId: z.string().min(1).max(200),
		triangleIndex: z.number().int().nonnegative(),
		barycentric: z
			.tuple([finite.min(0), finite.min(0), finite.min(0)])
			.refine((b) => Math.abs(b[0] + b[1] + b[2] - 1) <= 1e-6, 'barycentric weights must sum to 1'),
	})
	.strict();

export const markerAnchorSchema = z.discriminatedUnion('kind', [imageUvAnchorSchema, meshSurfaceAnchorSchema]);
export type MarkerAnchor = z.infer<typeof markerAnchorSchema>;

/** Provenance the anchor was placed against. Both optional; recorded when present. */
export const anchorProvenanceSchema = z
	.object({
		sourceRevision: sha256Revision.nullable().default(null),
		sourceSha256: sha256Revision.nullable().default(null),
		/** Stored depth map on screen when the anchor was placed. Checked against the current one on write. */
		depthSha256: sha256Revision.nullable().optional(),
	})
	.strict();

/** Row values for the scene_markers anchor columns. Null when no anchor was given. */
export function anchorRowValues(anchor: MarkerAnchor | null | undefined) {
	if (!anchor) {
		return { anchorKind: null, anchorU: null, anchorV: null, meshId: null, triangleIndex: null, barycentric: null, anchorStatus: 'DRAFT' as const };
	}
	if (anchor.kind === 'IMAGE_UV') {
		return { anchorKind: 'IMAGE_UV' as const, anchorU: anchor.u, anchorV: anchor.v, meshId: null, triangleIndex: null, barycentric: null, anchorStatus: 'DRAFT' as const };
	}
	return {
		anchorKind: 'MESH_SURFACE' as const,
		anchorU: null,
		anchorV: null,
		meshId: anchor.meshId,
		triangleIndex: anchor.triangleIndex,
		barycentric: anchor.barycentric,
		anchorStatus: 'DRAFT' as const,
	};
}

// ---------------------------------------------------------------------------
// Pure write-side helpers (no database, no I/O). The DB writer (move-marker.ts)
// applies these decisions; it does not own the contract.
// ---------------------------------------------------------------------------

/**
 * Write input for a source-bound UV anchor. Source revision is REQUIRED here (the readback
 * owner in ../scene/marker-anchor-binding-v1.ts treats a missing revision as UNVERIFIABLE).
 */
export const markerAnchorWriteInputV1Schema = z
	.object({
		caseId: z.string().min(1).max(200),
		sceneKey: z.string().min(1).max(200),
		evidenceId: z.string().min(1).max(200),
		clientRequestId: z.string().min(8).max(128),
		expectedRevision: z.number().int().nonnegative().nullable(),
		anchor: markerAnchorSchema,
		provenance: anchorProvenanceSchema.extend({ sourceRevision: sha256Revision }),
	})
	.strict();
export type MarkerAnchorWriteInputV1 = z.infer<typeof markerAnchorWriteInputV1Schema>;

/** Canonical JSON: object keys sorted recursively, undefined dropped. Used only for hashing. */
function canonicalJsonV1(value: unknown): string {
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map((v) => canonicalJsonV1(v === undefined ? null : v)).join(',')}]`;
	const entries = Object.keys(value as Record<string, unknown>)
		.filter((k) => (value as Record<string, unknown>)[k] !== undefined)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${canonicalJsonV1((value as Record<string, unknown>)[k])}`);
	return `{${entries.join(',')}}`;
}

function sha256Of(text: string): string {
	return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/**
 * Retry scope key: the same (case, scene, evidence, client request) always maps to the same key.
 * It is not a marker identity and does not authorize an upsert on its own.
 */
export function markerWriteIdempotencyKeyV1(input: Pick<MarkerAnchorWriteInputV1, 'caseId' | 'sceneKey' | 'evidenceId' | 'clientRequestId'>): string {
	return sha256Of(canonicalJsonV1({ schema: 'atlas.marker-write-idempotency.v1', caseId: input.caseId, sceneKey: input.sceneKey, evidenceId: input.evidenceId, clientRequestId: input.clientRequestId }));
}

/** Payload fingerprint: anchor + provenance. A replay with a different fingerprint is a conflict. */
export function markerWritePayloadFingerprintV1(input: Pick<MarkerAnchorWriteInputV1, 'anchor' | 'provenance'>): string {
	return sha256Of(canonicalJsonV1({ schema: 'atlas.marker-write-payload.v1', anchor: input.anchor, provenance: input.provenance }));
}

/** Frozen namespace for deriving marker ids. Changing it orphans every derived id. */
export const MARKER_ANCHOR_ID_NAMESPACE_V1 = '6f1c2b9e-3d4a-5e7f-8a90-b1c2d3e4f5a6';

function uuidBytes(uuid: string): Buffer {
	return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

/**
 * RFC 9562 UUIDv5 over the idempotency key. A deterministic lookup id only: it must not be
 * used to skip the revision check or the replay comparison.
 */
export function markerStableIdV1(idempotencyKey: string): string {
	if (!/^sha256:[0-9a-f]{64}$/.test(idempotencyKey)) throw new Error('MARKER_IDEMPOTENCY_KEY_INVALID');
	const hash = createHash('sha1').update(uuidBytes(MARKER_ANCHOR_ID_NAMESPACE_V1)).update(idempotencyKey, 'utf8').digest();
	const b = Buffer.from(hash.subarray(0, 16));
	b[6] = (b[6] & 0x0f) | 0x50;
	b[8] = (b[8] & 0x3f) | 0x80;
	const hex = b.toString('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export type MarkerRevisionDecisionV1 =
	| { ok: true; nextRevision: number }
	| { ok: false; code: 'MARKER_REVISION_CONFLICT'; expectedRevision: number; currentRevision: number | null };

/**
 * Optimistic concurrency. Accept only when the caller's expected revision equals the current one
 * (null = not found or deleted, which is always a conflict). Never guesses a revision.
 */
export function decideMarkerRevisionV1(expectedRevision: number, currentRevision: number | null): MarkerRevisionDecisionV1 {
	if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('MARKER_EXPECTED_REVISION_INVALID');
	if (currentRevision !== null && (!Number.isSafeInteger(currentRevision) || currentRevision < 0)) throw new Error('MARKER_CURRENT_REVISION_INVALID');
	if (currentRevision === expectedRevision) return { ok: true, nextRevision: expectedRevision + 1 };
	return { ok: false, code: 'MARKER_REVISION_CONFLICT', expectedRevision, currentRevision };
}

export type MarkerReplayDecisionV1 = 'NEW' | 'REPLAY' | 'CONFLICT';

/**
 * Idempotent retry decision against a stored write (null = nothing stored under this key).
 * Same key and same payload fingerprint is a replay; same key with a different payload is a conflict.
 */
export function decideMarkerReplayV1(
	stored: { idempotencyKey: string; payloadFingerprint: string } | null,
	incoming: { idempotencyKey: string; payloadFingerprint: string }
): MarkerReplayDecisionV1 {
	if (!stored) return 'NEW';
	if (stored.idempotencyKey !== incoming.idempotencyKey) return 'NEW';
	return stored.payloadFingerprint === incoming.payloadFingerprint ? 'REPLAY' : 'CONFLICT';
}
