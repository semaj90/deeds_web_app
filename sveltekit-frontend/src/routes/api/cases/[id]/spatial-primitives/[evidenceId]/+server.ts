import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { cases, evidence, spatialPrimitivesV1 } from '$lib/server/db/schema.js';
import { decodeSpatialArtifactV1, type SpatialBoundsV1 } from '$lib/spatial/spatial-primitive-v1.js';
import { isUuid } from '$lib/server/validation.js';
import { produceSpatialPrimitiveV1 } from '$lib/server/spatial/spatial-primitive-producer-v1.js';
import { getFileFromSeaweed } from '$lib/server/storage/seaweed.js';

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
		// Wire rule: bulk geometry travels as the stored bytes; headers carry only the small descriptor.
		return new Response(new Uint8Array(artifact), { headers: {
			'content-type': 'application/octet-stream',
			'cache-control': 'private, no-store',
			'x-spatial-schema': 'atlas.spatial-primitive-read.v1',
			'x-spatial-evidence-id': row.evidenceId,
			'x-spatial-source-revision': row.sourceRevision,
			'x-spatial-artifact-sha256': digest,
			'x-spatial-bounds': JSON.stringify(row.bounds),
			'x-spatial-vertex-count': String(row.vertexCount),
			'x-spatial-triangle-count': String(row.triangleCount)
		} });
	} catch {
		return privateJson({ ...empty, status: 'READ_FAILED' }, 500);
	}
};

/** One depth run per evidence item at a time; the model takes most of a minute on CPU. */
const inFlight = new Set<string>();

/** Creates the primitive from the stored evidence bytes. Takes no request body: nothing is caller-chosen. */
export const POST: RequestHandler = async ({ params, locals }) => {
	const reply = (status: string, code: number, extra: Record<string, unknown> = {}) =>
		privateJson({ schema: 'atlas.spatial-primitive-create.v1', status, evidenceId: null, artifactSha256: null, ...extra }, code);
	if (!locals.user?.id) return reply('UNAUTHORIZED', 401);
	if (!isUuid(params.id) || !isUuid(params.evidenceId)) return reply('INVALID_ID', 400);
	const evidenceId = params.evidenceId;
	try {
		const uid = Number(locals.user.id);
		const [item] = await db.select({ id: evidence.id, caseId: cases.id, hash: evidence.hash, mimeType: evidence.mimeType,
			filePath: evidence.filePath, fileUrl: evidence.fileUrl })
			.from(evidence).innerJoin(cases, eq(cases.id, evidence.caseId))
			.where(and(eq(cases.id, params.id), eq(evidence.id, evidenceId), isNull(evidence.deletedAt),
				or(eq(cases.userId, uid), eq(cases.assignedAttorney, uid))))
			.limit(1);
		if (!item) return reply('NOT_FOUND_OR_FORBIDDEN', 404);
		const location = /^seaweed(?:fs)?:\/\/([^/]+)\/(.+)$/.exec(item.filePath ?? item.fileUrl ?? '');
		if (!item.mimeType?.startsWith('image/') || !item.hash || !location) return reply('EVIDENCE_NOT_ELIGIBLE', 422, { evidenceId });
		if (inFlight.has(evidenceId)) return reply('ALREADY_RUNNING', 409, { evidenceId });
		inFlight.add(evidenceId);
		try {
			const bytes = Buffer.from(await getFileFromSeaweed({ bucket: location[1]!, objectKey: location[2]!, maximumBytes: 50 * 1024 * 1024 }));
			const sourceRevision = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
			if (sourceRevision !== `sha256:${item.hash.toLowerCase().replace(/^sha256:/, '')}`) return reply('SOURCE_REVISION_MISMATCH', 409, { evidenceId });
			const built = await produceSpatialPrimitiveV1({ evidenceId, caseId: item.caseId, bucket: location[1]!, sourceBytes: bytes, sourceRevision });
			const { schema: _schema, artifactBytes: _bytes, ...values } = built.descriptor;
			const inserted = await db.insert(spatialPrimitivesV1).values({ ...values, artifact: Buffer.from(built.artifact) })
				.onConflictDoNothing().returning({ id: spatialPrimitivesV1.id });
			return reply(inserted.length ? 'CREATED' : 'EXISTS', inserted.length ? 201 : 200, { evidenceId, artifactSha256: values.artifactSha256 });
		} finally {
			inFlight.delete(evidenceId);
		}
	} catch (cause) {
		console.error('spatial primitive create failed', cause instanceof Error ? cause.message.slice(0, 200) : 'unknown');
		return reply('CREATE_FAILED', 500);
	}
};
