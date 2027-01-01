/**
 * CPU picking for the scene-encoder demo. Returns the same demo/… and blockout/… IDs as the
 * project manifest. Rebuild after applyBlockoutPlan; call refit() after objects move.
 */
import * as THREE from 'three';
import { ObjectBVH } from 'three-mesh-bvh';
import { OBB } from 'three/examples/jsm/math/OBB.js';
import { SpatialBvhManagerV1 } from '$lib/splat/spatial-bvh-manager-v1.js';
import { ENCODER_LAYERS_V1 } from './scene-encoder-scene-three-v1.js';

export type EncoderPickV1 = { id: string; distance: number; point: [number, number, number] };
export type MotionContactV1 = { actor: string; obstacle: string };

// Ground, paint, grass and atmospheric scenery are not solid obstacles.
function solid(id: string | null): id is string {
	return !!id && (!id.startsWith('demo/') || ['demo/buildings', 'demo/figures', 'demo/vehicle', 'demo/trees'].includes(id));
}

const layers = new Set<string>(ENCODER_LAYERS_V1.map((l) => l.id));

export function encoderObjectIdV1(object: THREE.Object3D): string | null {
	for (let node: THREE.Object3D | null = object; node; node = node.parent) {
		if (typeof node.userData.sceneAssetId === 'string') return 'asset/' + node.userData.sceneAssetId;
		if (typeof node.userData.blockoutId === 'string') return 'blockout/' + node.userData.blockoutId;
		if (typeof node.userData.sceneMotionId === 'string') return node.userData.sceneMotionId;
		if (node.name === 'synthetic-ground') return 'demo/ground';
		if (node.name === 'prompt-blockout-asphalt-slab') return 'demo/asphalt';
		if ((node.parent as THREE.Scene | null)?.isScene && layers.has(node.name)) return 'demo/' + node.name;
	}
	return null;
}

const shown = (object: THREE.Object3D) => {
	for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
	return true;
};

export function createEncoderPickerV1(root: THREE.Object3D) {
	const single: THREE.Object3D[] = [];
	// The manager replaces raycast(), which would drop per-instance hits, so instances stay native.
	const instanced: THREE.InstancedMesh[] = [];
	root.updateWorldMatrix(true, true);
	root.traverse((object) => {
		if ((object as THREE.InstancedMesh).isInstancedMesh) instanced.push(object as THREE.InstancedMesh);
		else if ((object as THREE.Mesh).isMesh || (object as THREE.Points).isPoints) {
			// The manager indexes a whole subtree per root, so a nested drawable is not listed twice.
			for (let node = object.parent; node; node = node.parent) if (single.includes(node)) return;
			single.push(object);
		}
	});
	const manager = new SpatialBvhManagerV1();
	manager.build(single);
	const solids = instanced.filter(mesh => solid(encoderObjectIdV1(mesh)) && mesh.count > 0);
	const instances = solids.length ? new ObjectBVH(solids) : null;
	let disposed = false;

	return {
		/** Discrete kinematic checks at the playhead. Oriented part boxes are conservative proxies. */
		contacts(actors: readonly THREE.Group[]): MotionContactV1[] {
			if (disposed || !actors.length) return [];
			root.updateWorldMatrix(true, true);
			manager.refitRigid();
			instances?.refit();
			const contacts: MotionContactV1[] = [];
			const seen = new Set<string>();
			const local = new THREE.Box3();
			const rotation = new THREE.Matrix4();
			function bounds(mesh: THREE.Mesh, matrix: THREE.Matrix4) {
				if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
				local.copy(mesh.geometry.boundingBox!);
				const box = new OBB();
				local.getCenter(box.center).applyMatrix4(matrix);
				local.getSize(box.halfSize).multiplyScalar(0.5).multiply(new THREE.Vector3().setFromMatrixScale(matrix));
				box.rotation.setFromMatrix4(rotation.extractRotation(matrix));
				return box;
			}
			for (const actor of actors) {
				const id = encoderObjectIdV1(actor);
				if (!id || !shown(actor)) continue;
				const broad = new THREE.Box3().setFromObject(actor);
				const parts: OBB[] = [];
				actor.traverseVisible(node => {
					if (node instanceof THREE.Mesh) parts.push(bounds(node, node.matrixWorld));
				});
				const check = (node: THREE.Object3D, instance?: number) => {
					if (!(node instanceof THREE.Mesh) || !shown(node)) return;
					const obstacle = encoderObjectIdV1(node);
					if (obstacle === id || !solid(obstacle)) return;
					const pair = [id, obstacle].sort().join('|');
					if (seen.has(pair)) return;
					const matrix = node.matrixWorld.clone();
					if (node instanceof THREE.InstancedMesh) {
						if (instance === undefined) return;
						const transform = new THREE.Matrix4();
						node.getMatrixAt(instance, transform);
						matrix.multiply(transform);
					}
					if (matrix.determinant() === 0) return;
					const other = bounds(node, matrix);
					if (!parts.some(part => part.intersectsOBB(other))) return;
					seen.add(pair);
					contacts.push({ actor: id, obstacle });
				};
				for (const node of manager.queryBox(broad)) check(node);
				instances?.shapecast({ intersectsBounds: box => broad.intersectsBox(box), intersectsObject: check });
			}
			return contacts;
		},
		/** Nearest visible object under the ray, or null. */
		pick(raycaster: THREE.Raycaster): EncoderPickV1 | null {
			if (disposed) return null;
			root.updateWorldMatrix(true, true);
			const hits = [...manager.raycast(raycaster), ...raycaster.intersectObjects(instanced, false)]
				.sort((a, b) => a.distance - b.distance);
			for (const hit of hits) {
				const id = shown(hit.object) ? encoderObjectIdV1(hit.object) : null;
				if (id) return { id, distance: hit.distance, point: hit.point.toArray() };
			}
			return null;
		},
		refit() {
			if (disposed) return;
			root.updateWorldMatrix(true, true);
			manager.refit();
			for (const mesh of instanced) mesh.computeBoundingSphere();
		},
		dispose() {
			disposed = true;
			manager.dispose();
			instanced.length = 0;
		}
	};
}
