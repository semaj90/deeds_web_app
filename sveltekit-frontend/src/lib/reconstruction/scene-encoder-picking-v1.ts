/**
 * CPU picking for the scene-encoder demo. Returns the same demo/… and blockout/… IDs as the
 * project manifest. Rebuild after applyBlockoutPlan; call refit() after objects move.
 */
import * as THREE from 'three';
import { SpatialBvhManagerV1 } from '$lib/splat/spatial-bvh-manager-v1.js';
import { ENCODER_LAYERS_V1 } from './scene-encoder-scene-three-v1.js';

export type EncoderPickV1 = { id: string; distance: number; point: [number, number, number] };

const layers = new Set<string>(ENCODER_LAYERS_V1.map((l) => l.id));

export function encoderObjectIdV1(object: THREE.Object3D): string | null {
	for (let node: THREE.Object3D | null = object; node; node = node.parent) {
		if (typeof node.userData.sceneAssetId === 'string') return 'asset/' + node.userData.sceneAssetId;
		if (typeof node.userData.blockoutId === 'string') return 'blockout/' + node.userData.blockoutId;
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
	let disposed = false;

	return {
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
