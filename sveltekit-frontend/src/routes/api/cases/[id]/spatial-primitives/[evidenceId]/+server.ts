import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { cases, evidence, spatialPrimitivesV1 } from '$lib/server/db/schema.js';
import { decodeSpatialArtifactV1, type SpatialBoundsV1 } from '$lib/spatial/spatial-primitive-v1.js';
import { isUuid } from '$lib/server/validation.js';

const empty = { schema: 'atlas.spatial-primitive-read.v1', status: 'ERROR', evidenceId: null, primitive: null };
const privateJson = (body: unknown, status = 200) => json(body, { status, headers: { 'cache-control': 'private, no-store' } });
export const GET: RequestHandler = async ({ params, locals }) => {
	if (!locals.user?.id) return privateJson({ ...empty, status: 'UNAUTHORIZED' }, 401);
	if (!isUuid(params.id) || !isUuid(params.evidenceId)) return privateJson({ ...empty, status: 'INVALID_ID' }, 400);
	try {
		const uid = Number(locals.user.id);
		const [row] = await db.select({ evidenceId: evidence.id, sourceRevision: spatialPrimitivesV1.sourceRevision,
			modelId: spatialPrimitivesV1.modelId, modelRevision: spatialPrimitivesV1.modelRevision,
			parameterRevision: spatialPrimitivesV1.parameterRevision, bounds: spatialPrimitivesV1.bounds,
			vertexCount: spatialPrimitivesV1.vertexCount, triangleCount: spatialPrimitivesV1.triangleCount,
			artifact: spatialPrimitivesV1.artifact, artifactSha256: spatialPrimitivesV1.artifactSha256,
			evidenceHash: evidence.hash, evidenceDeletedAt: evidence.deletedAt })
			.from(spatialPrimitivesV1).innerJoin(evidence, eq(evidence.id, spatialPrimitivesV1.evidenceId))
			.innerJoin(cases, eq(cases.id, evidence.caseId))
			.where(and(eq(cases.id, params.id), eq(evidence.id, params.evidenceId), isNull(evidence.deletedAt),
				or(eq(cases.userId, uid), eq(cases.assignedAttorney, uid))))
			.orderBy(desc(spatialPrimitivesV1.createdAt), desc(spatialPrimitivesV1.id))
			.limit(1);
		if (!row) return privateJson({ ...empty, status: 'NOT_FOUND_OR_FORBIDDEN', evidenceId: params.evidenceId }, 404);
		const artifact = Buffer.from(row.artifact);
		const digest = `sha256:${createHash('sha256').update(artifact).digest('hex')}`;
		if (digest !== row.artifactSha256 || row.evidenceHash !== row.sourceRevision) return privateJson({ ...empty, status: 'REVISION_OR_DIGEST_MISMATCH', evidenceId: row.evidenceId }, 409);
		const mesh = decodeSpatialArtifactV1(artifact, row.bounds as SpatialBoundsV1);
		if (mesh.positions.length / 3 !== row.vertexCount || mesh.indices.length / 3 !== row.triangleCount) return privateJson({ ...empty, status: 'GEOMETRY_COUNT_MISMATCH', evidenceId: row.evidenceId }, 409);
		return privateJson({ schema: 'atlas.spatial-primitive-read.v1', status: 'OK', evidenceId: row.evidenceId,
			primitive: { sourceRevision: row.sourceRevision, modelId: row.modelId, modelRevision: row.modelRevision,
				parameterRevision: row.parameterRevision, artifactSha256: digest, bounds: row.bounds,
				vertexCount: row.vertexCount, triangleCount: row.triangleCount,
				positions: Array.from(mesh.positions), indices: Array.from(mesh.indices) } });
	} catch {
		return privateJson({ ...empty, status: 'READ_FAILED' }, 500);
	}
};
