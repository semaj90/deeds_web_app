/**
 * A stored case model in the 3D view: load the exact stored bytes, and turn a ray hit on it into
 * a marker anchor (mesh id, triangle, barycentric). Illustrative placement, never a measurement.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { meshIdOfObjectV1 } from '../../character-animation/glb-mesh-ids-v1.js';

export type CaseModelRefV1 = { url: string; assetId: string; assetSha256: string };

export type CaseSurfaceAnchorV1 = {
	meshId: string;
	triangleIndex: number;
	barycentric: [number, number, number];
	assetId: string;
	assetSha256: string;
};

export type CaseModelStatsV1 = {
	meshes: number;
	triangles: number;
	meshesWithUv: number;
	fileBytes: number;
	/** Vertex and index arrays only; textures are not counted. */
	geometryBytes: number;
};

export type LoadedCaseModelV1 = { root: THREE.Group; ref: CaseModelRefV1; stats: CaseModelStatsV1 };

const MAX_FILE_BYTES = 64 * 1024 * 1024;

export async function loadCaseModelV1(ref: CaseModelRefV1, fetchFn: typeof fetch = fetch): Promise<LoadedCaseModelV1> {
	const response = await fetchFn(ref.url, { credentials: 'same-origin' });
	if (!response.ok) throw new Error(`CASE_MODEL_HTTP_${response.status}`);
	const bytes = await response.arrayBuffer();
	if (!bytes.byteLength || bytes.byteLength > MAX_FILE_BYTES) throw new Error('CASE_MODEL_SIZE');
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== ref.assetSha256) {
		throw new Error('CASE_MODEL_HASH_MISMATCH');
	}

	// The file must be self-contained: a model never makes the browser call another address.
	const manager = new THREE.LoadingManager();
	manager.setURLModifier((url) => (/^(data|blob):/.test(url) ? url : 'data:,'));
	const gltf = await new GLTFLoader(manager).parseAsync(bytes, '');

	const stats: CaseModelStatsV1 = { meshes: 0, triangles: 0, meshesWithUv: 0, fileBytes: bytes.byteLength, geometryBytes: 0 };
	const buffers = new Set<ArrayBufferLike>();
	gltf.scene.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		const meshId = meshIdOfObjectV1(object, gltf.parser.associations);
		if (meshId) object.userData.caseMeshId = meshId;
		const geometry = object.geometry as THREE.BufferGeometry;
		stats.meshes += 1;
		stats.triangles += Math.floor((geometry.index ?? geometry.getAttribute('position')).count / 3);
		if (geometry.getAttribute('uv')) stats.meshesWithUv += 1;
		for (const attribute of [...Object.values(geometry.attributes), ...(geometry.index ? [geometry.index] : [])]) {
			const array = (attribute as THREE.BufferAttribute).array ?? (attribute as THREE.InterleavedBufferAttribute).data.array;
			if (buffers.has(array.buffer)) continue;
			buffers.add(array.buffer);
			stats.geometryBytes += array.byteLength;
		}
	});
	gltf.scene.updateMatrixWorld(true);
	return { root: gltf.scene, ref, stats };
}

/**
 * Nearest hit on the model. `anchor` is null where the surface has no stable mesh id, so the
 * point can still be used without claiming a triangle.
 */
export function caseSurfaceHitV1(
	raycaster: THREE.Raycaster,
	model: LoadedCaseModelV1
): { point: THREE.Vector3; distance: number; anchor: CaseSurfaceAnchorV1 | null } | null {
	const hit = raycaster.intersectObject(model.root, true).find((entry) => entry.object instanceof THREE.Mesh && entry.face);
	if (!hit?.face || hit.faceIndex === undefined || hit.faceIndex === null) return null;
	const mesh = hit.object as THREE.Mesh;
	const meshId = mesh.userData.caseMeshId as string | undefined;
	// getVertexPosition includes skinning and morphs, so the weights match what was clicked.
	const [a, b, c] = [hit.face.a, hit.face.b, hit.face.c].map((index) => mesh.getVertexPosition(index, new THREE.Vector3()));
	const weights = THREE.Triangle.getBarycoord(mesh.worldToLocal(hit.point.clone()), a, b, c, new THREE.Vector3());
	let anchor: CaseSurfaceAnchorV1 | null = null;
	if (meshId && weights) {
		// Clamp rounding noise: a weight a hair below zero is refused by the server.
		const clamped = [weights.x, weights.y, weights.z].map((w) => Math.max(0, w));
		const total = clamped[0] + clamped[1] + clamped[2];
		anchor = {
			meshId,
			triangleIndex: hit.faceIndex,
			barycentric: [clamped[0] / total, clamped[1] / total, clamped[2] / total],
			assetId: model.ref.assetId,
			assetSha256: model.ref.assetSha256
		};
	}
	return { point: hit.point.clone(), distance: hit.distance, anchor };
}
