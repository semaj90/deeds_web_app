import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	buildRetroPbrMaterialAssetV1,
	serializeRetroPbrCanonicalBytesV1,
	unpackRetroPbrToMapsV1,
	type NormalV1
} from '../spatial/retro-pbr-material-texel-v1.js';
import {
	createRetroPbrTslMaterialV1,
	createRetroPbrWebGl2MaterialV1
} from './indexed-palette-shader-v1.js';

function makeFixtureAsset() {
	const colorPalette = new Uint8Array(64);
	for (let i = 0; i < 16; i++) {
		colorPalette.set([i * 17, 255 - i * 17, (i * 31) & 255, 255], i * 4);
	}
	// 2x2 fixture: flat normal [0,0,1], rotated tangents, boundary roughness/AO
	const normals: NormalV1[] = [
		[0, 0, 1],
		[0.5, 0, Math.sqrt(0.75)],
		[0, -0.5, Math.sqrt(0.75)],
		[-0.4, 0.4, Math.sqrt(0.68)]
	];
	return buildRetroPbrMaterialAssetV1({
		width: 2,
		height: 2,
		colorPalette,
		colorIndices: Uint8Array.of(0, 5, 10, 15),
		normals,
		roughness: [0, 1 / 3, 2 / 3, 1],
		ao: [1, 2 / 3, 1 / 3, 0]
	});
}

describe('Retro-PBR CPU unpacker, WebGL2 fallback, and Three 0.186.1 TSL parity', () => {
	it('unpacks albedo, tangent normal, roughness, and AO maps matching CPU oracle', () => {
		const { asset } = makeFixtureAsset();
		const maps = unpackRetroPbrToMapsV1(asset);
		expect(maps.width).toBe(2);
		expect(maps.height).toBe(2);
		expect(maps.albedoRgba.byteLength).toBe(16);
		// Pixel 0: color index 0 -> [0, 255, 0, 255], flat normal [0,0,1] -> ~[128,128,255,255], roughness 0 -> 0, ao 1 -> 255
		expect(Array.from(maps.albedoRgba.slice(0, 4))).toEqual([0, 255, 0, 255]);
		expect(maps.normalRgba[0]).toBe(128);
		expect(maps.normalRgba[1]).toBe(128);
		expect(maps.normalRgba[2]).toBe(255);
		expect(maps.normalRgba[3]).toBe(255);
		expect(maps.roughnessRgba[0]).toBe(0);
		expect(maps.aoRgba[0]).toBe(255);
		// Pixel 3: color index 15 -> [255, 0, 209, 255], roughness 1 -> 255, ao 0 -> 0
		expect(Array.from(maps.albedoRgba.slice(12, 16))).toEqual([255, 0, (15 * 31) & 255, 255]);
		expect(maps.roughnessRgba[12]).toBe(255);
		expect(maps.aoRgba[12]).toBe(0);
	});

	it('produces deterministic canonical bytes sensitive to palette and texel changes', () => {
		const { asset } = makeFixtureAsset();
		const h1 = createHash('sha256').update(serializeRetroPbrCanonicalBytesV1(asset)).digest('hex');
		const h2 = createHash('sha256').update(serializeRetroPbrCanonicalBytesV1(asset)).digest('hex');
		expect(h1).toBe(h2);
		const mutated = { ...asset, texelsLE: asset.texelsLE.slice() };
		mutated.texelsLE[0] ^= 1;
		const h3 = createHash('sha256').update(serializeRetroPbrCanonicalBytesV1(mutated)).digest('hex');
		expect(h3).not.toBe(h1);
	});

	it('builds and disposes a WebGL2 MeshStandardMaterial with matching color spaces and fails closed', () => {
		const { asset } = makeFixtureAsset();
		const built = createRetroPbrWebGl2MaterialV1(THREE, asset, 1.25);
		try {
			expect(built.material).toBeInstanceOf(THREE.MeshStandardMaterial);
			expect(built.textures).toHaveLength(4);
			expect(built.material.map?.colorSpace).toBe(THREE.SRGBColorSpace);
			expect(built.material.normalMap?.colorSpace).toBe(THREE.NoColorSpace);
			expect(built.material.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace);
			expect(built.material.aoMap?.colorSpace).toBe(THREE.NoColorSpace);
			expect(built.material.normalScale.x).toBe(1.25);
			expect(built.material.normalScale.y).toBe(1.25);
			expect(built.material.metalness).toBe(0);
			expect(built.material.userData.atlasRetroPbrRendererPath).toBe('webgl2-unpacked-fallback');
			expect(built.gpuTexelBytes).toBe(64);
		} finally {
			built.dispose();
		}
		expect(() => createRetroPbrWebGl2MaterialV1({}, asset)).toThrow('RETRO_PBR_WEBGL2_UNAVAILABLE');
		expect(() => createRetroPbrWebGl2MaterialV1(THREE, asset, 3)).toThrow(RangeError);
	});

	it('compiles createRetroPbrTslMaterialV1 against pinned three/webgpu + three/tsl and fails closed when absent', async () => {
		const { asset } = makeFixtureAsset();
		expect(() => createRetroPbrTslMaterialV1(THREE, asset)).toThrow('RETRO_PBR_TSL_UNAVAILABLE');

		const [threeWebGpu, tsl] = await Promise.all([import('three/webgpu'), import('three/tsl')]);
		const threeWithTsl = { ...threeWebGpu, TSL: tsl };
		const built = createRetroPbrTslMaterialV1(threeWithTsl, asset, 0.75);
		try {
			expect(built.textures).toHaveLength(3);
			expect(built.material.colorNode).toBeTruthy();
			expect(built.material.normalNode).toBeTruthy();
			expect(built.material.roughnessNode).toBeTruthy();
			expect(built.material.aoNode).toBeTruthy();
			expect(built.material.metalness).toBe(0);
			expect(built.gpuTexelBytes).toBe(asset.width * asset.height * 4 + 128);
		} finally {
			built.dispose();
		}
	});
});
