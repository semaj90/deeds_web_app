import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { extractGlbMeshBuffersV1 } from './glb-mesh-buffers-v1.js';

const load = (name: string) => new Uint8Array(readFileSync(`static/models/${name}.glb`));

/** A one-triangle GLB under a node with the given fields. */
function triangleGlb(node: object, primitive: object = {}, extra: object = {}): Uint8Array {
	const bin = new Uint8Array(44);
	new Float32Array(bin.buffer, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	new Uint16Array(bin.buffer, 36, 3).set([0, 1, 2]);
	const json = new TextEncoder().encode(JSON.stringify({
		asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, ...node }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, ...primitive }] }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
		bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }], buffers: [{ byteLength: 44 }], ...extra
	}));
	const padded = Math.ceil(json.length / 4) * 4;
	const out = new Uint8Array(28 + padded + bin.length).fill(32);
	const view = new DataView(out.buffer);
	[0x46546c67, 2, out.length, padded, 0x4e4f534a].forEach((value, i) => view.setUint32(i * 4, value, true));
	out.set(json, 20);
	view.setUint32(20 + padded, bin.length, true);
	view.setUint32(24 + padded, 0x004e4942, true);
	out.set(bin, 28 + padded);
	return out;
}

describe('GLB mesh buffers', () => {
	it('matches the Three.js loader, triangle by triangle', async () => {
		const bytes = load('crime-scene-primitives-v1');
		const { scene } = await new GLTFLoader().parseAsync(bytes.slice().buffer, '');
		scene.updateMatrixWorld(true);
		const expected: number[] = [];
		scene.traverse((node) => {
			if (!(node instanceof THREE.Mesh)) return;
			const { index, attributes } = node.geometry;
			for (let i = 0; i < index!.count; i++) expected.push(...new THREE.Vector3().fromBufferAttribute(attributes.position as THREE.BufferAttribute, index!.getX(i)).applyMatrix4(node.matrixWorld));
		});
		const mesh = extractGlbMeshBuffersV1(bytes);
		const actual = [...mesh.indices].flatMap((i) => [...mesh.positions.subarray(i * 3, i * 3 + 3)]);
		expect(actual).toHaveLength(expected.length);
		expect(Math.max(...actual.map((value, i) => Math.abs(value - expected[i]!)))).toBeLessThan(1e-5);
		expect(mesh.parts).toHaveLength(9);
		expect(mesh.normals).toHaveLength(mesh.positions.length);
		expect(mesh.uvs).toHaveLength((mesh.positions.length / 3) * 2);
	});

	it('marks the detective as skinned and is the same every time', () => {
		const mesh = extractGlbMeshBuffersV1(load('detective-actor-v1'));
		expect(mesh.parts.every(({ skinned }) => skinned)).toBe(true);
		expect(mesh.indices).toBeInstanceOf(Uint16Array);
		expect(extractGlbMeshBuffersV1(load('detective-actor-v1'))).toEqual(mesh);
	});

	it('moves vertices, and keeps front faces when a node is mirrored', () => {
		expect([...extractGlbMeshBuffersV1(triangleGlb({ translation: [2, 0, 0] })).positions.subarray(0, 3)]).toEqual([2, 0, 0]);
		expect([...extractGlbMeshBuffersV1(triangleGlb({ scale: [-1, 1, 1] })).indices]).toEqual([0, 2, 1]);
	});

	it('rejects lines, compressed files and files that are not GLB', () => {
		expect(() => extractGlbMeshBuffersV1(triangleGlb({}, { mode: 1 }))).toThrow('GLB_MESH_NOT_TRIANGLES');
		expect(() => extractGlbMeshBuffersV1(triangleGlb({}, {}, { extensionsRequired: ['KHR_draco_mesh_compression'] }))).toThrow('GLB_MESH_EXTENSION_UNSUPPORTED');
		expect(() => extractGlbMeshBuffersV1(new Uint8Array(32))).toThrow('not a GLB v2 file');
	});
});
