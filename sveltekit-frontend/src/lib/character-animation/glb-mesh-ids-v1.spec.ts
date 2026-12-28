// @vitest-environment node
// The server counts from the file; the browser picks from GLTFLoader objects. Both must agree.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SpatialBvhManagerV1 } from '../splat/spatial-bvh-manager-v1.js';
import { glbTriangleCountsV1, meshIdOfObjectV1 } from './glb-mesh-ids-v1.js';

/** `count` separate triangles in the z = 0 plane, facing +z, spread along x. */
function triangles(count: number): number[] {
	return Array.from({ length: count }, (_, i) => [i * 2, 0, 0, i * 2 + 1, 0, 0, i * 2, 1, 0]).flat();
}

function buildGlb(): Uint8Array {
	const views: { buffer: 0; byteOffset: number; byteLength: number }[] = [];
	const accessors: Record<string, unknown>[] = [];
	const chunks: Uint8Array[] = [];
	let offset = 0;
	const add = (data: Float32Array | Uint16Array, type: 'VEC3' | 'SCALAR') => {
		const bytes = new Uint8Array(Math.ceil(data.byteLength / 4) * 4);
		bytes.set(new Uint8Array(data.buffer));
		views.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength });
		offset += bytes.byteLength;
		chunks.push(bytes);
		const size = type === 'VEC3' ? 3 : 1;
		accessors.push({
			bufferView: views.length - 1,
			componentType: data instanceof Float32Array ? 5126 : 5123,
			count: data.length / size,
			type,
			...(type === 'VEC3' ? { min: [0, 0, 0], max: [20, 20, 0] } : {})
		});
		return accessors.length - 1;
	};
	const indexed = (count: number) => ({
		attributes: { POSITION: add(new Float32Array(triangles(count)), 'VEC3') },
		indices: add(Uint16Array.from({ length: count * 3 }, (_, i) => i), 'SCALAR')
	});
	const loose = (count: number) => ({ attributes: { POSITION: add(new Float32Array(triangles(count)), 'VEC3') } });
	// Zigzag: five vertices make three triangles.
	const strip = { mode: 5, attributes: { POSITION: add(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0]), 'VEC3') } };

	const gltf = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0, 1, 2, 4] }],
		// Mesh 0 is used by two nodes, names repeat, and node 3 is a child of node 2.
		nodes: [
			{ name: 'wall', mesh: 0 },
			{ name: 'wall', mesh: 0, translation: [0, 10, 0] },
			{ name: 'group', mesh: 1, translation: [0, 20, 0], children: [3] },
			{ name: 'wall', mesh: 2, translation: [0, 10, 0] },
			{ name: 'ribbon', mesh: 3, translation: [0, 40, 0] },
			{ name: 'not-in-scene', mesh: 0 }
		],
		meshes: [
			{ name: 'wall', primitives: [indexed(2)] },
			{ name: 'two-parts', primitives: [indexed(3), loose(4)] },
			{ name: 'wall', primitives: [loose(5)] },
			{ name: 'ribbon', primitives: [strip] }
		],
		accessors,
		bufferViews: views,
		buffers: [{ byteLength: offset }]
	};

	let json = JSON.stringify(gltf);
	json += ' '.repeat((4 - (json.length % 4)) % 4);
	const jsonBytes = new TextEncoder().encode(json);
	const total = 12 + 8 + jsonBytes.length + 8 + offset;
	const glb = new Uint8Array(total);
	const view = new DataView(glb.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	glb.set(jsonBytes, 20);
	let at = 20 + jsonBytes.length;
	view.setUint32(at, offset, true);
	view.setUint32(at + 4, 0x004e4942, true);
	at += 8;
	for (const chunk of chunks) {
		glb.set(chunk, at);
		at += chunk.byteLength;
	}
	return glb;
}

describe('GLB mesh ids', () => {
	const glb = buildGlb();
	const load = () => new GLTFLoader().parseAsync(glb.slice().buffer, '');

	it('counts triangles per node and part, for the default scene only', () => {
		expect(Object.fromEntries(glbTriangleCountsV1(glb))).toEqual({
			'node:0:0': 2,
			'node:1:0': 2,
			'node:2:0': 3,
			'node:2:1': 4,
			'node:3:0': 5,
			'node:4:0': 3
		});
	});

	it('gives every mesh the loader builds the same id and triangle count as the server', async () => {
		const gltf = await load();
		const inBrowser: [string | null, number][] = [];
		gltf.scene.traverse((object) => {
			const mesh = object as THREE.Mesh;
			if (!mesh.isMesh) return;
			const vertices = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count;
			inBrowser.push([meshIdOfObjectV1(mesh, gltf.parser.associations), vertices / 3]);
		});
		expect(inBrowser).toHaveLength(6);
		expect(Object.fromEntries(inBrowser as [string, number][])).toEqual(Object.fromEntries(glbTriangleCountsV1(glb)));
	});

	it('picks the same triangle number through the viewer BVH', async () => {
		const gltf = await load();
		const bvh = new SpatialBvhManagerV1();
		bvh.build(gltf.scene);
		const meshes: THREE.Mesh[] = [];
		gltf.scene.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh); });

		let picked = 0;
		for (const mesh of meshes) {
			const position = mesh.geometry.getAttribute('position');
			const index = mesh.geometry.index;
			const count = (index?.count ?? position.count) / 3;
			for (let triangle = 0; triangle < count; triangle++) {
				const centroid = new THREE.Vector3();
				for (let corner = 0; corner < 3; corner++) {
					const vertex = index ? index.getX(triangle * 3 + corner) : triangle * 3 + corner;
					centroid.add(new THREE.Vector3().fromBufferAttribute(position, vertex));
				}
				centroid.divideScalar(3).applyMatrix4(mesh.matrixWorld);
				// Meshes may overlap in the plane, so keep this mesh's own hit.
				const ray = new THREE.Raycaster(centroid.clone().setZ(5), new THREE.Vector3(0, 0, -1));
				const hit = bvh.raycast(ray).find((candidate) => candidate.object === mesh);
				expect(hit?.faceIndex).toBe(triangle);
				picked++;
			}
		}
		expect(picked).toBe(19);
		bvh.dispose();
	});
});

// The GLB above is too small for the tree to split, so it cannot show triangles being reordered.
describe('triangle numbering on a mesh large enough to split the BVH', () => {
	const COUNT = 400;
	/** Triangle i sits in a scattered grid cell, so a spatial sort has to move it. */
	const scattered = (indexed: boolean) => {
		const positions = new Float32Array(Array.from({ length: COUNT }, (_, i) => {
			const cell = (i * 229) % COUNT;
			const x = (cell % 20) * 2;
			const y = Math.floor(cell / 20) * 2;
			return [x, y, 0, x + 1, y, 0, x, y + 1, 0];
		}).flat());
		const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3));
		if (indexed) geometry.setIndex(Array.from({ length: COUNT * 3 }, (_, i) => i));
		return geometry;
	};

	it('would be renumbered by the default tree, which is why the viewer must not use it', () => {
		const geometry = scattered(true);
		const before = Array.from(geometry.index!.array);
		new MeshBVH(geometry);
		expect(Array.from(geometry.index!.array)).not.toEqual(before);
	});

	it.each([true, false])('keeps file order through the viewer BVH (indexed: %s)', (indexed) => {
		const geometry = scattered(indexed);
		const before = geometry.index ? Array.from(geometry.index.array) : null;
		const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
		const bvh = new SpatialBvhManagerV1();
		bvh.build(mesh);

		expect(geometry.index ? Array.from(geometry.index.array) : null).toEqual(before);
		const position = geometry.getAttribute('position');
		const wrong: number[] = [];
		for (let triangle = 0; triangle < COUNT; triangle++) {
			const x = position.getX(triangle * 3) + 0.25;
			const y = position.getY(triangle * 3) + 0.25;
			const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));
			if (bvh.raycast(ray)[0]?.faceIndex !== triangle) wrong.push(triangle);
		}
		expect(wrong).toEqual([]);
		bvh.dispose();
	});
});
