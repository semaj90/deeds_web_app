/** Triangle counts of a case's stored GLB, read from the bytes whose hash was verified. Read-only. */
import { and, eq } from 'drizzle-orm';
import { db } from '$lib/server/db/client.js';
import { sceneAssets } from '$lib/server/db/schema/scene-assets.js';
import { readSceneGlbV1 } from '$lib/server/scene-assets-v1.js';
import { glbTriangleCountsV1 } from '$lib/character-animation/glb-mesh-ids-v1.js';

// Counts depend only on the file bytes, so the hash is a safe key. The case row is still checked every time.
const countsBySha256 = new Map<string, ReadonlyMap<string, number>>();
const MAX_CACHED_ASSETS = 32;

/** Null when the case has no stored GLB with this id and hash. Throws if the stored bytes do not verify. */
export async function loadMeshTriangleCountsV1(input: {
	caseId: string;
	assetId: string;
	assetSha256: string;
}): Promise<ReadonlyMap<string, number> | null> {
	const [row] = await db
		.select({ sceneId: sceneAssets.sceneId })
		.from(sceneAssets)
		.where(and(
			eq(sceneAssets.caseId, input.caseId),
			eq(sceneAssets.assetId, input.assetId),
			eq(sceneAssets.sha256, input.assetSha256),
			eq(sceneAssets.format, 'GLB')
		))
		.limit(1);
	if (!row) return null;
	const cached = countsBySha256.get(input.assetSha256);
	if (cached) return cached;
	const glb = await readSceneGlbV1({ caseId: input.caseId, sceneId: row.sceneId, assetId: input.assetId });
	if (!glb || glb.sha256 !== input.assetSha256) return null;
	const counts = glbTriangleCountsV1(glb.bytes);
	if (countsBySha256.size >= MAX_CACHED_ASSETS) countsBySha256.delete(countsBySha256.keys().next().value as string);
	countsBySha256.set(input.assetSha256, counts);
	return counts;
}
