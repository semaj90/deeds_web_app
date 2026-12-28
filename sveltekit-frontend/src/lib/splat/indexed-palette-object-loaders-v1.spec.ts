// @vitest-environment node
// openspec 11.44.3: the material adapter exercised with REAL loader output (GLTFLoader, OBJLoader)
// and the REAL registered scene primitives, not in-memory fixtures.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { applyIndexedPaletteToObjectV1 } from './indexed-palette-object-v1.js';
import { quantizeRgbaToIndexed4BppV1 } from './indexed-palette-texture-v1.js';
import { createScenePrimitiveMeshV1 } from './scene-primitive-three-v1.js';
import {
	PRIMITIVE_DETAIL_LEVELS_V1,
	SCENE_PRIMITIVE_KINDS_V1,
} from './scene-primitive-registry-v1.js';

const W = 8;
const H = 8;
const RGBA = new Uint8Array(W * H * 4).fill(180);
const INDEXED = quantizeRgbaToIndexed4BppV1(W, H, RGBA);

function rgbaTexture(flipY: boolean) {
	const texture = new THREE.DataTexture(new Uint8Array(RGBA), W, H, THREE.RGBAFormat);
	texture.flipY = flipY;
	return texture;
}

function meshes(root: any): any[] {
	const out: any[] = [];
	root.traverse((o: any) => { if (o.isMesh) out.push(o); });
	return out;
}

/** Builds a minimal binary glTF 2.0 (GLB) container around one JSON chunk and one BIN chunk. */
function buildGlb(json: Record<string, unknown>, bin: Uint8Array): ArrayBuffer {
	const pad = (bytes: Uint8Array, fill: number) => {
		const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4).fill(fill);
		padded.set(bytes);
		return padded;
	};
	const jsonChunk = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
	const binChunk = pad(bin, 0x00);
	const total = 12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength;
	const out = new ArrayBuffer(total);
	const view = new DataView(out);
	view.setUint32(0, 0x46546c67, true); // 'glTF'
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonChunk.byteLength, true);
	view.setUint32(16, 0x4e4f534a, true); // 'JSON'
	new Uint8Array(out, 20, jsonChunk.byteLength).set(jsonChunk);
	const binOffset = 20 + jsonChunk.byteLength;
	view.setUint32(binOffset, binChunk.byteLength, true);
	view.setUint32(binOffset + 4, 0x004e4942, true); // 'BIN\0'
	new Uint8Array(out, binOffset + 8, binChunk.byteLength).set(binChunk);
	return out;
}

/** One triangle with TEXCOORD_0, one untextured PBR material (no image decoding needed). */
function triangleGlb(): ArrayBuffer {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
	const bin = new Uint8Array(positions.byteLength + uvs.byteLength);
	bin.set(new Uint8Array(positions.buffer), 0);
	bin.set(new Uint8Array(uvs.buffer), positions.byteLength);
	const json = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, name: 'glb-triangle' }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
		materials: [{ name: 'glb-gold', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.1, 1], metallicFactor: 0.2, roughnessFactor: 0.6 } }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
		],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
			{ buffer: 0, byteOffset: positions.byteLength, byteLength: uvs.byteLength },
		],
		buffers: [{ byteLength: bin.byteLength }],
	};
	return buildGlb(json, bin);
}

function parseGlb(buffer: ArrayBuffer): Promise<any> {
	return new Promise((resolve, reject) => {
		new GLTFLoader().parse(buffer, '', (gltf: any) => resolve(gltf), (error: unknown) => reject(error));
	});
}

describe('GLB loader output through the indexed-palette adapter (11.44.3)', () => {
	it('parses a real binary GLB, keeps UVs, and restores the loader material and its values', async () => {
		const gltf = await parseGlb(triangleGlb());
		const mesh = meshes(gltf.scene)[0];
		expect(mesh.geometry.attributes.uv.count).toBe(3);
		const original = mesh.material;
		expect(original.isMeshStandardMaterial).toBe(true);
		expect(original.name).toBe('glb-gold');

		const application = applyIndexedPaletteToObjectV1(THREE, gltf.scene, INDEXED, rgbaTexture(false), 'webgpu');
		expect(application.meshCount).toBe(1);
		expect(application.skippedMeshCount).toBe(0);
		expect(mesh.material).not.toBe(original);
		expect(mesh.material.isMeshStandardNodeMaterial).toBe(true);
		// The loader UVs are not rewritten by the material swap.
		expect(Array.from(mesh.geometry.attributes.uv.array)).toEqual([0, 0, 1, 0, 0, 1]);

		application.restore();
		expect(mesh.material).toBe(original);
		expect(original.name).toBe('glb-gold');
		expect(original.color.r).toBeCloseTo(0.8, 5);
		expect(original.metalness).toBeCloseTo(0.2, 5);
		expect(original.roughness).toBeCloseTo(0.6, 5);
		application.dispose();
	});

	it('disposes the replacement packed textures on dispose() but not the caller RGBA texture', async () => {
		const gltf = await parseGlb(triangleGlb());
		const source = rgbaTexture(false);
		let rgbaDisposed = false;
		source.addEventListener('dispose', () => { rgbaDisposed = true; });
		const application = applyIndexedPaletteToObjectV1(THREE, gltf.scene, INDEXED, source, 'webgpu');
		const textures = application.textures!;
		expect(textures).not.toBeNull();
		const fired = { packed: false, palette: false };
		textures.packedIndexTexture.addEventListener('dispose', () => { fired.packed = true; });
		textures.paletteTexture.addEventListener('dispose', () => { fired.palette = true; });

		application.dispose();
		expect(fired).toEqual({ packed: true, palette: true });
		expect(rgbaDisposed).toBe(false);
		// The loader's original material is put back, not disposed by the adapter.
		expect(meshes(gltf.scene)[0].material.isMeshStandardNodeMaterial).not.toBe(true);
	});

	it('records the flipY=false (glTF) UV affine: V is mirrored, so sampled V = 1 - v', async () => {
		const gltf = await parseGlb(triangleGlb());
		const application = applyIndexedPaletteToObjectV1(THREE, gltf.scene, INDEXED, rgbaTexture(false), 'webgpu');
		expect(meshes(gltf.scene)[0].material.userData.atlasIndexedPaletteUvAffine).toEqual([1, 0, 0, 0, -1, 1]);
		application.dispose();
	});
});

const OBJ_WITH_AND_WITHOUT_UVS = `
o textured
v 0 0 0
v 1 0 0
v 0 1 0
vt 0 0
vt 1 0
vt 0 1
f 1/1 2/2 3/3
o plain
v 2 0 0
v 3 0 0
v 2 1 0
f 4 5 6
`;

describe('OBJ loader output through the indexed-palette adapter (11.44.3)', () => {
	it('applies to the UV object, reports the UV-less object as skipped, and restores the Phong originals', () => {
		const root = new OBJLoader().parse(OBJ_WITH_AND_WITHOUT_UVS);
		const all = meshes(root);
		expect(all.length).toBe(2);
		const textured = all.find((m) => m.name === 'textured')!;
		const plain = all.find((m) => m.name === 'plain')!;
		expect(textured.geometry.attributes.uv).toBeDefined();
		expect(plain.geometry.attributes.uv).toBeUndefined();
		const texturedOriginal = textured.material;
		const plainOriginal = plain.material;
		expect(texturedOriginal.isMeshPhongMaterial).toBe(true);

		const application = applyIndexedPaletteToObjectV1(THREE, root, INDEXED, rgbaTexture(true), 'webgpu');
		expect(application.meshCount).toBe(1);
		expect(application.skippedMeshCount).toBe(1);
		expect(application.skippedMeshes).toEqual([{ name: 'plain', reason: 'NO_UV_ATTRIBUTE' }]);
		expect(textured.material).not.toBe(texturedOriginal);
		expect(plain.material).toBe(plainOriginal);
		expect(plain.material.isMeshStandardNodeMaterial).not.toBe(true);

		// OBJ sources use flipY=true (three default): the affine stays identity.
		expect(textured.material.userData.atlasIndexedPaletteUvAffine).toEqual([1, 0, 0, 0, 1, 0]);

		application.restore();
		expect(textured.material).toBe(texturedOriginal);
		expect(plain.material).toBe(plainOriginal);
		application.dispose();
	});
});

describe('registered scene primitives through the adapter (11.44.3)', () => {
	const cases = SCENE_PRIMITIVE_KINDS_V1.flatMap((kind) =>
		PRIMITIVE_DETAIL_LEVELS_V1.map((detail) => [kind, detail] as const)
	);

	it.each(cases)('%s / %s: real factory mesh gets the packed material and restores cleanly', (kind, detail) => {
		const mesh = createScenePrimitiveMeshV1(kind, { detail, name: `${kind}-${detail}` });
		const group = new THREE.Group();
		group.add(mesh);
		const original = mesh.material;
		expect(mesh.geometry.attributes.uv).toBeDefined();

		const application = applyIndexedPaletteToObjectV1(THREE, group, INDEXED, rgbaTexture(true), 'webgpu');
		expect(application.meshCount).toBe(1);
		expect(application.skippedMeshCount).toBe(0);
		const packed = mesh.material as unknown as { isMeshStandardNodeMaterial?: boolean; userData: Record<string, unknown> };
		expect(packed.isMeshStandardNodeMaterial).toBe(true);
		expect(packed.userData.atlasIndexedPaletteRendererPath).toBe('webgpu-tsl-packed');
		// Registry metadata on the primitive survives the material swap (it lives on the mesh).
		expect(mesh.userData.primitiveKind).toBe(kind);

		application.restore();
		expect(mesh.material).toBe(original);
		application.dispose();
	});
});
