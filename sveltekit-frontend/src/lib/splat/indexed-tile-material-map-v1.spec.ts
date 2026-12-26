// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { mapIndexedTilesToMaterialsV1 } from './indexed-tile-material-map-v1.js';

const revision = { assetSha256: 'a'.repeat(64), textureSha256: 'b'.repeat(64), width: 32, height: 16 };
function mesh(uvs: number[] | null) {
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
	if (uvs) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
}

describe('indexed tile to material map', () => {
	it('lists only the tiles each mesh samples and reports meshes without UVs', () => {
		const root = new THREE.Group();
		root.add(mesh([0, 1, 0.25, 1, 0, 0.5]), mesh(null));
		const nested = new THREE.Group();
		nested.add(mesh([0.75, 0, 1, 0, 0.75, 0.5]));
		root.add(nested);
		const map = mapIndexedTilesToMaterialsV1(root, revision);
		expect(map).toMatchObject({ ...revision, columns: 4, unmappedMeshRefs: ['0/1'] });
		expect(map.entries).toEqual([
			{ meshRef: '0/0', materialSlot: 0, tiles: [0] },
			{ meshRef: '0/2/0', materialSlot: 0, tiles: [7] },
		]);
	});

	it('wraps repeated UVs and separates material slots', () => {
		const root = mesh([0.9, 1, 1.1, 1, 0.9, 0.6]);
		expect(mapIndexedTilesToMaterialsV1(root, revision).entries[0].tiles).toEqual([0, 3]);
		const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), Array.from({ length: 6 }, () => new THREE.MeshBasicMaterial()));
		expect(mapIndexedTilesToMaterialsV1(box, revision).entries.map((entry) => [entry.materialSlot, entry.tiles.length]))
			.toEqual([0, 1, 2, 3, 4, 5].map((slot) => [slot, 8]));
	});

	it('refuses missing revisions and unusable UVs', () => {
		expect(() => mapIndexedTilesToMaterialsV1(mesh([0, 0, 1, 0, 0, 1]), { ...revision, textureSha256: '' })).toThrow('TILE_MAP_REVISION_INVALID');
		expect(() => mapIndexedTilesToMaterialsV1(mesh([NaN, 0, 1, 0, 0, 1]), revision)).toThrow('TILE_MAP_UV_INVALID');
	});
});
