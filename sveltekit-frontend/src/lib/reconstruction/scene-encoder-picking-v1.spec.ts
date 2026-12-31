// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createEncoderPickerV1 } from './scene-encoder-picking-v1.js';
import { buildEncoderSceneV1 } from './scene-encoder-scene-three-v1.js';

const down = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0));
const box = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());

describe('scene encoder picking v1', () => {
	it('returns stable IDs, skips hidden objects, picks instances, refits and disposes', () => {
		const scene = new THREE.Scene();
		const vehicle = new THREE.Group();
		vehicle.name = 'vehicle';
		vehicle.add(box());
		const block = box();
		block.userData.blockoutId = 'pump-1';
		block.position.x = 5;
		const trees = new THREE.Group();
		trees.name = 'trees';
		const instances = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 1);
		instances.setMatrixAt(0, new THREE.Matrix4().makeTranslation(10, 0, 0));
		trees.add(instances);
		scene.add(vehicle, block, trees);
		const raycast = block.raycast;
		const picker = createEncoderPickerV1(scene);

		expect(picker.pick(down(0, 0))?.id).toBe('demo/vehicle');
		expect(picker.pick(down(5, 0))?.id).toBe('blockout/pump-1');
		expect(picker.pick(down(10, 0))?.id).toBe('demo/trees');
		vehicle.visible = false;
		expect(picker.pick(down(0, 0))).toBeNull();
		block.position.x = 20;
		picker.refit();
		expect(picker.pick(down(20, 0))?.id).toBe('blockout/pump-1');

		picker.dispose();
		expect(block.raycast).toBe(raycast);
		expect(block.geometry.boundsTree).toBeUndefined();
		expect(picker.pick(down(20, 0))).toBeNull();
	});

	it('picks the real synthetic scene', () => {
		const built = buildEncoderSceneV1();
		const picker = createEncoderPickerV1(built.scene);
		built.vehicle.position.set(1.8, 0, 20);
		picker.refit();
		expect(picker.pick(down(1.8, 20))?.id).toBe('demo/vehicle');
		expect(picker.pick(down(60, 60))?.id).toMatch(/^demo\//);
		picker.dispose();
		built.dispose();
	});

	it('keeps imported asset picks bound to the local asset id', () => {
		const scene = new THREE.Scene();
		const asset = box();
		asset.userData.sceneAssetId = 'sha256-1234';
		scene.add(asset);
		const picker = createEncoderPickerV1(scene);
		expect(picker.pick(down(0, 0))?.id).toBe('asset/sha256-1234');
		picker.dispose();
	});
});
