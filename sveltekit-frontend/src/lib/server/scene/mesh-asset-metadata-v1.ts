/**
 * Find and update the search fields of a case scene's GLB assets. Callers must authorize the case
 * first; every query here is scoped to that case and scene.
 */
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { encodeFeatureMask, hasAllFeatures } from '$lib/reconstruction/scene-catalog-pack-v1.js';
import type { SceneAssetAuthoringV1 } from '$lib/reconstruction/scene-asset-authoring-v1.js';
import { pickMeshLodV1 } from '$lib/reconstruction/mesh-variants-catalog-v1.js';
import { db } from '$lib/server/db/client.js';
import { sceneAssetMeshMetadata as meta, sceneAssets } from '$lib/server/db/schema/scene-assets.js';

type Scope = { caseId: string; sceneId: string };
export const MESH_FIND_LIMIT = 200;

export async function updateSceneMeshMetadataV1(
	input: Scope & { assetId: string; actorId: number; label: string; taxonomyCode: number; taxonomyIds?: readonly string[]; authoring?: SceneAssetAuthoringV1; lod: number; triangleCount: number; featureCodes?: readonly number[] },
	database: Pick<typeof db, 'select' | 'insert'> = db
) {
	const [asset] = await database.select({ format: sceneAssets.format }).from(sceneAssets).where(and(
		eq(sceneAssets.caseId, input.caseId), eq(sceneAssets.sceneId, input.sceneId), eq(sceneAssets.assetId, input.assetId)
	)).limit(1);
	if (!asset || asset.format !== 'GLB') return null;
	const values = {
		label: input.label.trim(),
		taxonomyCode: input.taxonomyCode,
		taxonomyIds: [...new Set([...(input.taxonomyIds ?? []), ...(input.authoring?.parts.map((part) => part.taxonomyId) ?? [])])].sort(),
		authoring: input.authoring ?? { schema: 'atlas.scene-asset-authoring.v1', paletteId: null, parts: [] },
		lod: input.lod,
		triangleCount: input.triangleCount,
		featureMask: Buffer.from(encodeFeatureMask(input.featureCodes ?? [])),
		updatedBy: input.actorId,
		updatedAt: new Date()
	};
	const [row] = await database.insert(meta).values({ assetId: input.assetId, ...values })
		.onConflictDoUpdate({ target: meta.assetId, set: values })
		.returning({ assetId: meta.assetId, label: meta.label, updatedAt: meta.updatedAt });
	return row ?? null;
}

export async function findSceneMeshAssetsV1(
	input: Scope & { label?: string; taxonomyCode?: number; taxonomyId?: string; primitiveId?: string; shaderId?: string; paletteId?: string; colorHex?: string; featureCodes?: readonly number[]; maxTriangles?: number },
	database: Pick<typeof db, 'select'> = db
) {
	const rows = await database.select({
		assetId: sceneAssets.assetId, sha256: sceneAssets.sha256, byteLength: sceneAssets.byteLength,
		label: meta.label, taxonomyCode: meta.taxonomyCode, taxonomyIds: meta.taxonomyIds, authoring: meta.authoring,
		lod: meta.lod, triangles: meta.triangleCount, featureMask: meta.featureMask
	}).from(sceneAssets).innerJoin(meta, eq(meta.assetId, sceneAssets.assetId)).where(and(
		eq(sceneAssets.caseId, input.caseId),
		eq(sceneAssets.sceneId, input.sceneId),
		eq(sceneAssets.format, 'GLB'),
		input.label === undefined ? undefined : eq(meta.label, input.label.trim()),
		input.taxonomyCode === undefined ? undefined : eq(meta.taxonomyCode, input.taxonomyCode),
		input.taxonomyId === undefined ? undefined : sql`${meta.taxonomyIds} @> ARRAY[${input.taxonomyId}]::text[]`,
		input.primitiveId === undefined ? undefined : sql`${meta.authoring} @> ${JSON.stringify({ parts: [{ primitiveId: input.primitiveId }] })}::jsonb`,
		input.shaderId === undefined ? undefined : sql`${meta.authoring} @> ${JSON.stringify({ parts: [{ shaderId: input.shaderId }] })}::jsonb`,
		input.paletteId === undefined ? undefined : sql`${meta.authoring} @> ${JSON.stringify({ paletteId: input.paletteId })}::jsonb`,
		input.colorHex === undefined ? undefined : sql`${meta.authoring} @> ${JSON.stringify({ parts: [{ colorHex: input.colorHex.toLowerCase() }] })}::jsonb`,
		input.maxTriangles === undefined ? undefined : lte(meta.triangleCount, input.maxTriangles)
	)).orderBy(asc(meta.label), asc(meta.lod), asc(sceneAssets.assetId)).limit(MESH_FIND_LIMIT);
	const matched = rows
		.filter((row) => hasAllFeatures(row.featureMask, input.featureCodes ?? []))
		.map(({ featureMask: _mask, ...row }) => ({ ...row, meta: { label: row.label, triangles: row.triangles } }));
	// With a budget, return one asset per label: the most detailed one that fits.
	const picked = input.maxTriangles === undefined ? matched : pickMeshLodV1(matched, input.maxTriangles);
	return picked.map(({ meta: _meta, ...row }) => row);
}
