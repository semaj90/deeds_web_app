// @vitest-environment node
import { describe, it, expect } from 'vitest';
import * as THREE from 'three/webgpu';
import { applyIndexedPaletteToObjectV1, uvAffineForTextureFlipV1 } from './indexed-palette-object-v1.js';
import { IDENTITY_MODE7_UV_AFFINE_V1 } from './mode7-uv-affine-v1.js';
import { quantizeRgbaToIndexed4BppV1 } from './indexed-palette-texture-v1.js';

function fixtureGroup(meshCount: number, withUv = true) {
	const group = new THREE.Group();
	for (let i = 0; i < meshCount; i += 1) {
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
		if (withUv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
		const material = new THREE.MeshStandardMaterial({ color: 0xffffff });
		group.add(new THREE.Mesh(geometry, material));
	}
	// One mesh without UVs must be skipped, not coerced.
	const bare = new THREE.BufferGeometry();
	bare.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
	group.add(new THREE.Mesh(bare, new THREE.MeshStandardMaterial()));
	return group;
}

describe('applyIndexedPaletteToObjectV1', () => {
	const width = 8;
	const height = 8;
	const rgba = new Uint8Array(width * height * 4).fill(200);
	const indexed = quantizeRgbaToIndexed4BppV1(width, height, rgba);
	const rgbaTexture = new THREE.DataTexture(new Uint8Array(rgba), width, height, THREE.RGBAFormat);

	it('applies the TSL path to every UV mesh, shares one texture set, and skips the bare mesh', () => {
		const group = fixtureGroup(3);
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, rgbaTexture, 'webgpu');
		expect(application.path).toBe('webgpu-tsl-packed');
		expect(application.meshCount).toBe(3);
		expect(application.skippedMeshCount).toBe(1);
		expect(application.textures).not.toBeNull();

		const materials: any[] = [];
		group.traverse((o: any) => { if (o.isMesh && o.geometry.attributes.uv) materials.push(o.material); });
		for (const material of materials) {
			expect(material.isMeshStandardNodeMaterial).toBe(true);
			expect(material.userData.atlasIndexedPaletteRendererPath).toBe('webgpu-tsl-packed');
		}
		application.dispose();
	});

	it('restores original materials and disposes only what it created', () => {
		const group = fixtureGroup(2);
		const originals: any[] = [];
		group.traverse((o: any) => { if (o.isMesh) originals.push(o.material); });
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, rgbaTexture, 'webgpu');
		application.restore();
		const restored: any[] = [];
		group.traverse((o: any) => { if (o.isMesh) restored.push(o.material); });
		expect(restored).toEqual(originals);
		application.dispose();
		application.dispose(); // idempotent
	});

	it('uses the RGBA compatibility path with no packed textures when the backend is unknown', () => {
		const group = fixtureGroup(2);
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, rgbaTexture, 'unknown');
		expect(application.path).toBe('rgba-compat');
		expect(application.textures).toBeNull();
		group.traverse((o: any) => { if (o.isMesh && o.geometry.attributes.uv) expect(o.material.map).toBe(rgbaTexture); });
		application.dispose();
	});

	it('rejects an invalid root and a missing RGBA texture', () => {
		expect(() => applyIndexedPaletteToObjectV1(THREE, null, indexed, rgbaTexture, 'webgpu')).toThrow(/ROOT_INVALID/);
		expect(() => applyIndexedPaletteToObjectV1(THREE, new THREE.Group(), indexed, null, 'webgpu')).toThrow(/RGBA_TEXTURE_REQUIRED/);
	});

	it('gives Phong sources (the OBJ loader default) finite PBR values so the TSL output is not black', () => {
		const group = new THREE.Group();
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
		geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
		group.add(new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ color: 0xc8a060 })));
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, rgbaTexture, 'webgpu');
		let material: any = null;
		group.traverse((o: any) => { if (o.isMesh) material = o.material; });
		expect(Number.isFinite(material.roughness)).toBe(true);
		expect(Number.isFinite(material.metalness)).toBe(true);
		expect(Number.isFinite(material.opacity)).toBe(true);
		application.dispose();
	});
});

describe('applyIndexedPaletteToObjectV1 import-shape cases (11.44.3)', () => {
	const width = 8;
	const height = 8;
	const rgba = new Uint8Array(width * height * 4).fill(180);
	const indexed = quantizeRgbaToIndexed4BppV1(width, height, rgba);
	const makeRgba = (flipY: boolean) => {
		const texture = new THREE.DataTexture(new Uint8Array(rgba), width, height, THREE.RGBAFormat);
		texture.flipY = flipY;
		return texture;
	};
	const uvGeometry = () => {
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
		geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
		return geometry;
	};

	it('composes the UV affine for flipY=false (glTF) and leaves flipY=true (OBJ/FBX) unchanged', () => {
		expect(uvAffineForTextureFlipV1(IDENTITY_MODE7_UV_AFFINE_V1, true)).toEqual([1, 0, 0, 0, 1, 0]);
		expect(uvAffineForTextureFlipV1(IDENTITY_MODE7_UV_AFFINE_V1, undefined)).toEqual([1, 0, 0, 0, 1, 0]);
		// V' = 1 - (c*u + d*v + ty) with c=0,d=1,ty=0 -> V' = 1 - v
		expect(uvAffineForTextureFlipV1(IDENTITY_MODE7_UV_AFFINE_V1, false)).toEqual([1, 0, 0, 0, -1, 1]);
	});

	it('applies the TSL path with a flipY=false (glTF) RGBA texture without throwing', () => {
		const group = new THREE.Group();
		group.add(new THREE.Mesh(uvGeometry(), new THREE.MeshStandardMaterial()));
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(false), 'webgpu');
		expect(application.path).toBe('webgpu-tsl-packed');
		expect(application.meshCount).toBe(1);
		application.dispose();
	});

	it('reports explicit skip reasons for UV-less meshes and material arrays, and never wraps them', () => {
		const group = new THREE.Group();
		const bare = new THREE.BufferGeometry();
		bare.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
		const noUv = new THREE.Mesh(bare, new THREE.MeshStandardMaterial());
		noUv.name = 'no-uv';
		const multi = new THREE.Mesh(uvGeometry(), [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
		multi.name = 'multi';
		group.add(noUv, multi);
		const multiBefore = multi.material;
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(true), 'webgpu');
		expect(application.meshCount).toBe(0);
		expect(application.skippedMeshCount).toBe(2);
		expect(application.skippedMeshes).toEqual([
			{ name: 'no-uv', reason: 'NO_UV_ATTRIBUTE' },
			{ name: 'multi', reason: 'MATERIAL_ARRAY_UNSUPPORTED' },
		]);
		expect(noUv.material.isMeshStandardNodeMaterial).not.toBe(true);
		expect(multi.material).toBe(multiBefore);
		application.dispose();
	});

	it('replaces a SkinnedMesh material and keeps the skinned geometry attributes', () => {
		const geometry = uvGeometry();
		geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4));
		geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
		const skinned = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
		const group = new THREE.Group();
		group.add(skinned);
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(false), 'webgpu');
		expect(application.meshCount).toBe(1);
		expect(skinned.material.isMeshStandardNodeMaterial).toBe(true);
		expect(skinned.geometry).toBe(geometry);
		application.restore();
		expect(skinned.material.isMeshStandardNodeMaterial).not.toBe(true);
		application.dispose();
	});

	it('creates one replacement for a material shared by several meshes and restores it once', () => {
		const group = new THREE.Group();
		const shared = new THREE.MeshStandardMaterial({ color: 0xffffff });
		const a = new THREE.Mesh(uvGeometry(), shared);
		const b = new THREE.Mesh(uvGeometry(), shared);
		group.add(a, b);
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(true), 'webgpu');
		expect(application.meshCount).toBe(2);
		expect(a.material).toBe(b.material);
		expect(a.material).not.toBe(shared);
		application.restore();
		application.restore();
		expect(a.material).toBe(shared);
		expect(b.material).toBe(shared);
		application.dispose();
	});

	it('keeps emissive and other non-map slots, and never disposes the original map', () => {
		const originalMap = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4, THREE.RGBAFormat);
		const emissiveMap = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4, THREE.RGBAFormat);
		const original = new THREE.MeshStandardMaterial({ map: originalMap, emissiveMap, emissive: 0x402000 });
		let originalMapDisposed = false;
		originalMap.addEventListener('dispose', () => { originalMapDisposed = true; });
		const group = new THREE.Group();
		const mesh = new THREE.Mesh(uvGeometry(), original);
		group.add(mesh);
		const application = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(false), 'webgpu');
		expect(mesh.material).not.toBe(original);
		expect(mesh.material.emissiveMap).toBe(emissiveMap);
		expect(original.map).toBe(originalMap);
		expect(original.emissiveMap).toBe(emissiveMap);
		application.dispose();
		expect(originalMapDisposed).toBe(false);
		expect(mesh.material).toBe(original);
	});

	it('does not wrap a mesh twice on a second apply, and restores the originals through the first application', () => {
		const group = new THREE.Group();
		const original = new THREE.MeshStandardMaterial();
		const mesh = new THREE.Mesh(uvGeometry(), original);
		group.add(mesh);
		const first = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(true), 'webgpu');
		const packed = mesh.material;
		const second = applyIndexedPaletteToObjectV1(THREE, group, indexed, makeRgba(true), 'webgpu');
		expect(second.meshCount).toBe(0);
		expect(second.alreadyAppliedMeshCount).toBe(1);
		expect(mesh.material).toBe(packed);
		second.dispose();
		expect(mesh.material).toBe(packed);
		first.restore();
		expect(mesh.material).toBe(original);
		first.dispose();
	});
});
