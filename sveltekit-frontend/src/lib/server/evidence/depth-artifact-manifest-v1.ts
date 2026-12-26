import { sql } from 'drizzle-orm';
import { z } from 'zod';

const sourceDigest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const hexDigest = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * What a stored depth PNG is bound to. The depth-map route serves bytes only after this parses.
 * `frame` is always the whole still image: video frames have no stored-depth route.
 * A missing model revision stays visible as UNRECORDED; it is never filled in.
 */
export const depthArtifactManifestV1Schema = z.object({
	schema: z.literal('atlas.depth-artifact-manifest.v1'),
	evidenceId: z.uuid(),
	sourceRevision: sourceDigest,
	frame: z.object({ kind: z.literal('whole_image') }).strict(),
	width: z.number().int().positive(),
	height: z.number().int().positive(),
	depthSha256: hexDigest,
	modelRevision: z.string().min(1).max(256).nullable(),
	modelRevisionStatus: z.enum(['VERIFIED', 'UNVERIFIED', 'UNRECORDED']),
}).strict().refine((m) => (m.modelRevision === null) === (m.modelRevisionStatus === 'UNRECORDED'), 'model revision and status disagree');

export type DepthArtifactManifestV1 = z.infer<typeof depthArtifactManifestV1Schema>;

/** Validates a stored depth record (canonical `depthMap` or legacy `depthAnalysis`). Null when it does not qualify. */
export function buildDepthArtifactManifestV1(input: {
	evidenceId: string;
	sourceRevision: string;
	width: unknown;
	height: unknown;
	depthSha256: unknown;
	modelRevision?: unknown;
	modelRevisionStatus?: unknown;
}): DepthArtifactManifestV1 | null {
	const modelRevision = input.modelRevision ?? null;
	const parsed = depthArtifactManifestV1Schema.safeParse({
		schema: 'atlas.depth-artifact-manifest.v1',
		evidenceId: input.evidenceId,
		sourceRevision: input.sourceRevision,
		frame: { kind: 'whole_image' },
		width: input.width,
		height: input.height,
		depthSha256: input.depthSha256,
		modelRevision,
		modelRevisionStatus: modelRevision === null ? 'UNRECORDED' : input.modelRevisionStatus === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED',
	});
	return parsed.success ? parsed.data : null;
}

/**
 * Digest (`sha256:<hex>`) of the depth map the depth-map route would serve now, or null.
 * Same precedence as the route: a canonical image row for this source wins, then the legacy JSONB record.
 */
export async function readCurrentDepthSha256V1(
	tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> },
	evidenceId: string,
	sourceRevision: string
): Promise<string | null> {
	const result = await tx.execute(sql`
		SELECT coalesce(
			(SELECT CASE WHEN v.source_revision = ${sourceRevision} THEN v.metadata #>> '{visualAnalysis,depthMap,artifactSha256}' END
			 FROM public.evidence_multimodal_vectors v
			 WHERE v.evidence_id = e.id AND v.modality = 'image' AND v.source_locator->>'kind' = 'whole_image'
			 ORDER BY v.created_at DESC, v.id DESC LIMIT 1),
			CASE WHEN e.ai_analysis #>> '{depthAnalysis,sourceRevision}' = ${sourceRevision}
			     THEN e.ai_analysis #>> '{depthAnalysis,depthSha256}' END
		) AS depth_sha256
		FROM public.evidence e WHERE e.id = ${evidenceId}::uuid`);
	const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows;
	const value = (rows?.[0] as { depth_sha256?: unknown } | undefined)?.depth_sha256;
	return hexDigest.safeParse(value).success ? `sha256:${value}` : null;
}
