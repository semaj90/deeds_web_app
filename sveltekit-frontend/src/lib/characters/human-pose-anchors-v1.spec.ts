// @vitest-environment node
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { bindPoseRigV1, evaluatePoseV1, type PosePointV1 } from './human-pose-anchors-v1.js';

const FILES = {
	'detective-actor-v1': '../../../static/models/detective-actor-v1.glb',
	'rubber-hose-actor-v1': '../../../static/models/rubber-hose-actor-v1.glb',
	'detective-lowpoly-sample': '../../../static/demos/east-quay-bank-case-v1/examples/detective-lowpoly-sample.glb'
};

beforeAll(() => { (globalThis as { self?: unknown }).self ??= globalThis; });

async function load(path: string): Promise<THREE.Object3D> {
	const file = await readFile(new URL(path, import.meta.url));
	const gltf = await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, '');
	return gltf.scene;
}

function look(scene: THREE.Object3D, from: [number, number, number]) {
	const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
	camera.position.set(...from);
	camera.lookAt(0, 0.9, 0);
	camera.updateMatrixWorld(true);
	scene.updateMatrixWorld(true);
	return camera;
}

const byName = (points: PosePointV1[]) => Object.fromEntries(points.map((p) => [p.name, p]));

describe('human pose anchors v1', () => {
	it.each(Object.entries(FILES))('%s gives 17 points in a human arrangement', async (id, path) => {
		const root = await load(path);
		const rig = bindPoseRigV1(root)!;
		expect(rig?.id).toBe(id);
		const camera = look(root, [0, 1, 5]);
		const points = evaluatePoseV1(rig, camera, 1000, 1000, root);
		expect(points.map((p) => p.index)).toEqual([...Array(17).keys()]);
		const at = byName(points);
		// The figure faces +Z, so its left is +X, which a front camera sees on the right.
		for (const joint of ['eye', 'ear', 'shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle']) {
			expect(at[`left_${joint}`]!.x!).toBeGreaterThan(at[`right_${joint}`]!.x!);
		}
		const down = ['nose', 'left_shoulder', 'left_hip', 'left_knee', 'left_ankle'].map((n) => at[n]!.y!);
		expect(down).toEqual([...down].sort((a, b) => a - b));
		for (const name of ['nose', 'left_eye', 'right_eye', 'left_shoulder', 'right_wrist', 'left_knee']) {
			expect(at[name]!.visibility, name).toBe('visible');
		}
	});

	it('hides the face from behind and follows the model when it moves', async () => {
		const root = await load(FILES['detective-actor-v1']);
		const rig = bindPoseRigV1(root)!;
		const behind = evaluatePoseV1(rig, look(root, [0, 1, -5]), 1000, 1000, root);
		expect(byName(behind).nose!.visibility).toBe('occluded');
		expect(byName(behind).left_eye!.visibility).toBe('occluded');

		const before = evaluatePoseV1(rig, look(root, [0, 1, 5]), 1000, 1000, root);
		root.position.set(2, 0, 0);
		root.scale.setScalar(2);
		const after = evaluatePoseV1(rig, look(root, [0, 1, 5]), 1000, 1000, root);
		before.forEach((p, i) => {
			expect(after[i]!.world[0]).toBeCloseTo(p.world[0] * 2 + 2, 5);
			expect(after[i]!.world[1]).toBeCloseTo(p.world[1] * 2, 5);
		});
	});

	it('marks points outside the view or on a hidden figure as not labeled', async () => {
		const root = await load(FILES['detective-actor-v1']);
		const rig = bindPoseRigV1(root)!;
		root.position.set(50, 0, 0);
		const away = evaluatePoseV1(rig, look(root, [0, 1, 5]), 1000, 1000, root);
		expect(away.every((p) => p.visibility === 'not_labeled' && p.x === null && p.y === null)).toBe(true);
		root.position.set(0, 0, 0);
		root.visible = false;
		const off = evaluatePoseV1(rig, look(root, [0, 1, 5]), 1000, 1000, root);
		expect(off.every((p) => p.visibility === 'not_labeled')).toBe(true);
	});

	it('returns null for a model it does not know', () => {
		expect(bindPoseRigV1(new THREE.Group())).toBeNull();
	});
});
