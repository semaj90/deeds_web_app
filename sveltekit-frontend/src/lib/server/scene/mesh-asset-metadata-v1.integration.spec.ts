// @vitest-environment node
// Opt-in live PostgreSQL check: ATLAS_MESH_META_DB_TEST=1. Everything runs in a rolled-back transaction.
import { describe, expect, it } from 'vitest';
import { db } from '$lib/server/db/client.js';
import { sceneAssets } from '$lib/server/db/schema/scene-assets.js';
import { eq } from 'drizzle-orm';
import { findSceneMeshAssetsV1, updateSceneMeshMetadataV1 } from './mesh-asset-metadata-v1.js';

describe.skipIf(process.env.ATLAS_MESH_META_DB_TEST !== '1')('mesh asset metadata (live PG, rolled back)', () => {
	it('updates, finds, filters and stays inside the case scope', async () => {
		const rollback = new Error('ROLLBACK');
		await expect(db.transaction(async (tx) => {
			const [asset] = await tx.select().from(sceneAssets).where(eq(sceneAssets.format, 'GLB')).limit(1);
			expect(asset).toBeDefined();
			const scope = { caseId: asset!.caseId, sceneId: asset!.sceneId };
			const other = { ...scope, caseId: '00000000-0000-4000-8000-000000000000' };
			const input = { assetId: asset!.assetId, actorId: 1, label: 'camera', taxonomyCode: 7, lod: 1, triangleCount: 1008, featureCodes: [3] };
			expect(await updateSceneMeshMetadataV1({ ...scope, ...input }, tx)).toMatchObject({ label: 'camera' });
			expect(await updateSceneMeshMetadataV1({ ...scope, ...input, label: 'camera body' }, tx)).toMatchObject({ label: 'camera body' });
			expect(await updateSceneMeshMetadataV1({ ...other, ...input }, tx)).toBeNull();
			const find = (extra: object) => findSceneMeshAssetsV1({ ...scope, ...extra }, tx);
			expect(await find({ label: 'camera body', taxonomyCode: 7, featureCodes: [3], maxTriangles: 2000 })).toHaveLength(1);
			expect(await find({ featureCodes: [4] })).toHaveLength(0);
			expect(await find({ maxTriangles: 10 })).toHaveLength(0);
			expect(await findSceneMeshAssetsV1(other, tx)).toHaveLength(0);
			throw rollback;
		})).rejects.toBe(rollback);
	});
});
