/**
 * Turns decoded SPZ residents into Three.js `GaussianSplat` objects inside a caller-owned scene.
 * Same geometry path as /demos/spz-renderer. `GaussianSplat` uses a node material and storage buffers,
 * so the page must render with `WebGPURenderer` from `three/webgpu` (`forceWebGL: true` is allowed).
 * A plain `WebGLRenderer` cannot draw these objects. No renderer is created here.
 */
import type { Object3D } from 'three';
import type { Similarity3dTransform } from './calibration.js';
import type { SceneSplatResidentV1 } from './scene-splat-set-v1.js';
import type { SpzDecodedPayload } from './spz-decode-core.js';

export interface SceneSplatPlacementV1 {
	transform: Similarity3dTransform | null;
	visible: boolean;
}

export interface SceneSplatObjectV1 {
	object: Object3D;
	dispose(): void;
}

export function applySceneSplatPlacementV1(object: Object3D, placement: SceneSplatPlacementV1): void {
	const t = placement.transform;
	object.position.set(...(t?.translation ?? [0, 0, 0]));
	object.quaternion.set(...(t?.rotation ?? [0, 0, 0, 1]));
	object.scale.setScalar(t?.scale ?? 1);
	object.visible = placement.visible;
	object.updateMatrixWorld(true);
}

/** Browser only: the Three.js splat modules are loaded on first use. */
export async function createSceneSplatObjectV1(resident: SceneSplatResidentV1): Promise<SceneSplatObjectV1> {
	const [{ GaussianSplat }, { workerPayloadToGaussianGeometry }] = await Promise.all([
		import('three/addons/objects/GaussianSplat.js'),
		import('./worker-three-geometry.js')
	]);
	// The adapter reads only the SpzData fields; the payload checksums are not used.
	const geometry = workerPayloadToGaussianGeometry(resident.data as SpzDecodedPayload);
	const splat = new GaussianSplat(geometry, { autoSort: true });
	splat.name = resident.assetId;
	return {
		object: splat,
		dispose() {
			geometry.dispose();
			splat.geometry.dispose();
			for (const material of [splat.material].flat()) material.dispose();
		}
	};
}

/**
 * Keeps one object per asset id in `parent`. A remove that arrives while an object is still being built
 * disposes it instead of attaching it. Wire `add`, `update`, `remove` to `SceneSplatPanel`.
 */
export function createSceneSplatLayerV1(
	parent: Object3D,
	options: { onchange?: () => void; create?: typeof createSceneSplatObjectV1 } = {}
) {
	const create = options.create ?? createSceneSplatObjectV1;
	const slots = new Map<string, { placement: SceneSplatPlacementV1; built: SceneSplatObjectV1 | null }>();

	function remove(assetId: string): void {
		const slot = slots.get(assetId);
		if (!slot) return;
		slots.delete(assetId);
		if (slot.built) {
			parent.remove(slot.built.object);
			slot.built.dispose();
			options.onchange?.();
		}
	}

	return {
		async add(resident: SceneSplatResidentV1): Promise<void> {
			remove(resident.assetId);
			const slot = {
				placement: { transform: resident.transform, visible: true } as SceneSplatPlacementV1,
				built: null as SceneSplatObjectV1 | null
			};
			slots.set(resident.assetId, slot);
			let built: SceneSplatObjectV1;
			try {
				built = await create(resident);
			} catch (error) {
				if (slots.get(resident.assetId) === slot) slots.delete(resident.assetId);
				throw error;
			}
			if (slots.get(resident.assetId) !== slot) return built.dispose();
			slot.built = built;
			applySceneSplatPlacementV1(built.object, slot.placement);
			parent.add(built.object);
			options.onchange?.();
		},
		update(assetId: string, placement: SceneSplatPlacementV1): void {
			const slot = slots.get(assetId);
			if (!slot) return;
			slot.placement = placement;
			if (slot.built) {
				applySceneSplatPlacementV1(slot.built.object, placement);
				options.onchange?.();
			}
		},
		remove,
		objects: (): Array<{ id: string; object: Object3D }> =>
			[...slots].flatMap(([id, s]) => (s.built ? [{ id, object: s.built.object }] : [])),
		dispose(): void {
			for (const id of [...slots.keys()]) remove(id);
		}
	};
}
