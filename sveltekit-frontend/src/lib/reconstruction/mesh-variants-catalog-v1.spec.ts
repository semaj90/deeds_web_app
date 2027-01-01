// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { meshVariantsToCatalogEntriesV1, pickMeshLodV1 } from './mesh-variants-catalog-v1.js';
import { createSceneCatalogService, decodeScenePack, encodeScenePack } from './scene-catalog-pack-v1.js';

function glb(fill: number): Uint8Array {
	const bytes = new Uint8Array(24).fill(fill);
	const view = new DataView(bytes.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, bytes.length, true);
	return bytes;
}

const files: Record<string, Uint8Array> = { source: glb(1), near: glb(2), mid: glb(3), far: glb(4) };
const manifest = {
	schema: 'atlas.masked-relief-glb-variants.v1',
	canonicalAuthority: false,
	variants: Object.entries(files).map(([name, bytes], index) => ({
		name,
		triangles: 8000 >> (index * 2),
		vertices: 10,
		glbBytes: bytes.length,
		glbPath: name,
		glbSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
	}))
};
const input = { manifest, label: 'camera', taxonomyCode: 7, featureCodes: [3], readGlb: async (path: string) => files[path]! };

describe('mesh variants catalog', () => {
	it('packs near/mid/far through the existing PASC owner and queries them', async () => {
		const items = await meshVariantsToCatalogEntriesV1(input);
		expect(items.map((item) => [item.meta.lodName, item.entry.lod])).toEqual([['near', 0], ['mid', 1], ['far', 2]]);
		const decoded = decodeScenePack(encodeScenePack(items.map((item) => item.entry)));
		expect(decoded.entries.map((entry) => entry.assetSha256)).toEqual(items.map((item) => item.entry.assetSha256));

		const service = createSceneCatalogService({
			listSceneCandidates: async () => items.map((item) => item.entry),
			mayReadAsset: async () => true
		});
		const context = { principalId: 1, caseId: 'case' };
		expect(await service.query(context, { sceneId: 'scene', taxonomyCode: 7, requiredFeatures: [3] })).toHaveLength(3);
		expect(await service.query(context, { sceneId: 'scene', requiredFeatures: [4] })).toHaveLength(0);
	});

	it('picks the most detailed LOD inside a triangle budget', async () => {
		const items = await meshVariantsToCatalogEntriesV1(input);
		expect(pickMeshLodV1(items, 1000).map((item) => item.meta.lodName)).toEqual(['mid']);
		expect(pickMeshLodV1(items, 10)).toEqual([]);
	});

	it('rejects a GLB that does not match its manifest digest', async () => {
		await expect(meshVariantsToCatalogEntriesV1({ ...input, readGlb: async () => glb(9) })).rejects.toThrow('MESH_CATALOG_GLB_MISMATCH');
	});
});
