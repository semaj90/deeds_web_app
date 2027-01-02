import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { sceneAssetAuthoringV1Schema } from '$lib/reconstruction/scene-asset-authoring-v1.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { ENV } from '$lib/server/env.server.js';
import { findSceneMeshAssetsV1, updateSceneMeshMetadataV1 } from '$lib/server/scene/mesh-asset-metadata-v1.js';
import type { RequestHandler } from './$types';

const uuid = z.uuid();
const code = z.coerce.number().int().min(0).max(255);
const catalogId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,119}$/);
const taxonomyId = z.string().regex(/^pa:[a-z0-9][a-z0-9._-]{0,159}$/);
const colorHex = z.string().regex(/^#[0-9a-fA-F]{6}$/).transform((value) => value.toLowerCase());
const Query = z.object({
	label: z.string().trim().min(1).max(120).optional(),
	taxonomyCode: code.optional(),
	taxonomyId: taxonomyId.optional(),
	primitiveId: catalogId.optional(),
	shaderId: catalogId.optional(),
	paletteId: catalogId.optional(),
	colorHex: colorHex.optional(),
	maxTriangles: z.coerce.number().int().positive().optional(),
	featureCodes: z.array(code).max(32)
});
const Body = z.object({
	assetId: uuid,
	label: z.string().trim().min(1).max(120),
	taxonomyCode: z.number().int().min(0).max(255),
	taxonomyIds: z.array(taxonomyId).max(64).optional(),
	authoring: sceneAssetAuthoringV1Schema.optional(),
	lod: z.number().int().min(0).max(2),
	triangleCount: z.number().int().positive().max(2_000_000_000),
	featureCodes: z.array(z.number().int().min(0).max(255)).max(32).optional()
}).strict();

async function authorize(locals: App.Locals, params: { id: string; sceneId: string }) {
	const scope = z.object({ caseId: uuid, sceneId: uuid }).safeParse({ caseId: params.id, sceneId: params.sceneId });
	if (!scope.success) return { status: 400, message: 'Invalid identifiers' } as const;
	const actorId = Number(locals.user?.id);
	if (!Number.isSafeInteger(actorId) || actorId <= 0) return { status: 401, message: 'Unauthorized' } as const;
	try {
		if (!(await getAuthorizedCase(scope.data.caseId, actorId))) return { status: 404, message: 'Case not found' } as const;
	} catch {
		return { status: 500, message: 'Case authorization failed' } as const;
	}
	return { scope: scope.data, actorId };
}

export const GET: RequestHandler = async ({ locals, params, url }) => {
	const access = await authorize(locals, params);
	if (!('scope' in access)) return json({ success: false, data: [], message: access.message }, { status: access.status });
	const query = Query.safeParse({
		label: url.searchParams.get('label') ?? undefined,
		taxonomyCode: url.searchParams.get('taxonomyCode') ?? undefined,
		taxonomyId: url.searchParams.get('taxonomyId') ?? undefined,
		primitiveId: url.searchParams.get('primitiveId') ?? undefined,
		shaderId: url.searchParams.get('shaderId') ?? undefined,
		paletteId: url.searchParams.get('paletteId') ?? undefined,
		colorHex: url.searchParams.get('colorHex') ?? undefined,
		maxTriangles: url.searchParams.get('maxTriangles') ?? undefined,
		featureCodes: url.searchParams.getAll('feature')
	});
	if (!query.success) return json({ success: false, data: [], message: 'Invalid search parameters' }, { status: 400 });
	try {
		const data = await findSceneMeshAssetsV1({ ...access.scope, ...query.data });
		return json({ success: true, data, message: 'OK' }, { headers: { 'cache-control': 'private, no-store' } });
	} catch {
		return json({ success: false, data: [], message: 'Mesh search unavailable' });
	}
};

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const access = await authorize(locals, params);
	if (!('scope' in access)) return json({ success: false, data: null, message: access.message }, { status: access.status });
	if (!ENV.SCENE_PERSISTENCE_ENABLED) return json({ success: false, data: null, message: 'Scene asset writes are disabled' }, { status: 503 });
	const body = Body.safeParse(await request.json().catch(() => null));
	if (!body.success) return json({ success: false, data: null, message: 'Invalid mesh metadata' }, { status: 400 });
	try {
		const data = await updateSceneMeshMetadataV1({ ...access.scope, actorId: access.actorId, ...body.data });
		if (!data) return json({ success: false, data: null, message: 'Scene mesh asset not found' }, { status: 404 });
		return json({ success: true, data, message: 'Updated' });
	} catch {
		return json({ success: false, data: null, message: 'Mesh metadata update failed' }, { status: 500 });
	}
};
