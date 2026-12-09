import * as THREE from 'three';
import type { Camera, Object3D, Scene } from 'three';

export type SceneRendererBackendV1 = 'webgpu' | 'webgl2';

type BrowserRendererV1 = {
	domElement: HTMLCanvasElement;
	info: { render: { frame: number; calls: number; triangles: number }; memory: { geometries: number; textures: number } };
	setPixelRatio(value: number): void;
	setSize(width: number, height: number, updateStyle?: boolean): void;
	render(scene: Scene, camera: Camera): void;
	dispose(): void;
};

export interface SceneRendererHandleV1 {
	renderer: BrowserRendererV1;
	backend: SceneRendererBackendV1;
}

/** Browser-only factory. Call from onMount; it never touches DOM or navigator during SSR. */
export async function createRendererV1(
	canvas: HTMLCanvasElement,
	options: { antialias?: boolean; preferWebGPU?: boolean } = {}
): Promise<SceneRendererHandleV1> {
	const preferWebGPU = options.preferWebGPU ?? true;
	const { WebGPURenderer } = await import('three/webgpu');
	const antialias = options.antialias ?? false;
	if (preferWebGPU && 'gpu' in navigator) {
		const webgpu = new WebGPURenderer({ canvas, antialias });
		try {
			await webgpu.init();
			return { renderer: webgpu, backend: webgpu.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2' };
		} catch (error) {
			webgpu.dispose();
			// WebGPURenderer also owns Three.js' WebGL2 backend. This fallback keeps the same
			// renderer API and scene resources while avoiding a second render loop.
			const fallback = new WebGPURenderer({ canvas, antialias, forceWebGL: true });
			try {
				await fallback.init();
				return { renderer: fallback, backend: 'webgl2' };
			} catch (fallbackError) {
				fallback.dispose();
				throw new AggregateError([error, fallbackError], 'SCENE_RENDERER_WEBGPU_AND_WEBGL2_INIT_FAILED');
			}
		}
	}
	const renderer = new WebGPURenderer({ canvas, antialias, forceWebGL: true });
	try {
		await renderer.init();
		return { renderer, backend: 'webgl2' };
	} catch (error) {
		renderer.dispose();
		throw new Error('SCENE_RENDERER_WEBGL2_INIT_FAILED', { cause: error });
	}
}

export interface BubbleProjectionV1 {
	visible: boolean;
	x: number;
	y: number;
	depth: number;
}

/** Project a world-space anchor to viewport pixels; hidden when behind the camera or outside the frustum. */
export function projectBubbleToScreenV1(
	camera: Camera,
	worldPosition: THREE.Vector3,
	viewport: { left: number; top: number; width: number; height: number }
): BubbleProjectionV1 {
	if (![viewport.left, viewport.top, viewport.width, viewport.height].every(Number.isFinite) || viewport.width <= 0 || viewport.height <= 0) {
		return { visible: false, x: 0, y: 0, depth: 1 };
	}
	const projected = worldPosition.clone().project(camera);
	const visible = Number.isFinite(projected.x) && Number.isFinite(projected.y) && Number.isFinite(projected.z) &&
		projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1;
	return {
		visible,
		x: viewport.left + (projected.x + 1) * 0.5 * viewport.width,
		y: viewport.top + (1 - projected.y) * 0.5 * viewport.height,
		depth: projected.z
	};
}

export interface ScenePlacementProposalV1 {
	objectId: string;
	positionMeters: readonly [number, number, number];
	rotationXyzw: readonly [number, number, number, number];
	scale: readonly [number, number, number];
	sourceRevision: string;
	previewOnly: true;
}

/** Apply a revision-bound placement proposal to an existing scene node for preview only. */
export function applyProposalToSceneV1(root: Object3D, proposal: ScenePlacementProposalV1): boolean {
	if (proposal.previewOnly !== true || !proposal.objectId.trim() || !proposal.sourceRevision.trim()) return false;
	if (![...proposal.positionMeters, ...proposal.rotationXyzw, ...proposal.scale].every(Number.isFinite) ||
		proposal.scale.some((value) => value <= 0)) return false;
	let target: Object3D | null = null;
	root.traverse((node) => {
		if (!target && node.userData.objectId === proposal.objectId && node.userData.sourceRevision === proposal.sourceRevision) target = node;
	});
	if (!target) return false;
	target.position.set(...proposal.positionMeters);
	target.quaternion.set(...proposal.rotationXyzw).normalize();
	target.scale.set(...proposal.scale);
	target.userData.previewProposal = true;
	return true;
}

/** Dispose only resources owned by the preview subtree; shared assets must be released by their cache owner. */
export function disposeScenePreviewV1(root: Object3D, owned: { geometries?: ReadonlySet<THREE.BufferGeometry>; materials?: ReadonlySet<THREE.Material> } = {}): void {
	const geometries = owned.geometries ?? new Set<THREE.BufferGeometry>();
	const materials = owned.materials ?? new Set<THREE.Material>();
	root.traverse((node) => {
		const mesh = node as THREE.Mesh;
		if (!mesh.isMesh) return;
		if (mesh.geometry && geometries.has(mesh.geometry)) mesh.geometry.dispose();
		const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
		for (const material of list) if (materials.has(material)) material.dispose();
	});
}
