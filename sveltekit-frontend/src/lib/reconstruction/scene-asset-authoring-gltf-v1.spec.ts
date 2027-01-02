// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1,
	SCENE_ASSET_PART_GLTF_EXTRA_V1,
	SCENE_ASSET_PRIMITIVE_PARAMS_GLTF_EXTRA_V1,
	hydrateSceneAssetAuthoringFromGltfV1
} from './scene-asset-authoring-gltf-v1.js';

const descriptor = {
	schema: 'atlas.scene-asset-authoring.v1' as const,
	paletteId: 'street-night',
	parts: [{
		partId: 'car-body',
		taxonomyId: 'pa:object.vehicle.car',
		primitiveId: 'deformed_box',
		parameters: [2, 1, 4] as [number, number, number],
		colorHex: '#aabbcc',
		materialId: null,
		shaderId: 'paint-v1'
	}]
};

describe('scene-asset-authoring-gltf-v1', () => {
	it('hydrates validated GLB extras and binds stable part metadata to the matching node', () => {
		const root = new THREE.Group();
		root.userData[SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1] = JSON.stringify(descriptor);
		const partNode = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		partNode.name = 'car-body';
		partNode.userData[SCENE_ASSET_PART_GLTF_EXTRA_V1] = JSON.stringify(descriptor.parts[0]);
		partNode.userData[SCENE_ASSET_PRIMITIVE_PARAMS_GLTF_EXTRA_V1] = '{"depth":4,"height":1,"width":2}';
		root.add(partNode);

		expect(hydrateSceneAssetAuthoringFromGltfV1(root)).toEqual(descriptor);
		expect(root.userData.sceneAssetAuthoringV1).toEqual(descriptor);
		expect(partNode.userData.sceneAssetPartAuthoringV1).toEqual(descriptor.parts[0]);
		expect(partNode.userData.primitiveParamsV1).toEqual({ depth: 4, height: 1, width: 2 });
	});

	it('leaves ordinary GLBs without the optional metadata contract unchanged', () => {
		expect(hydrateSceneAssetAuthoringFromGltfV1(new THREE.Group())).toBeNull();
	});

	it('hydrates sprite representation references through the existing GLB authoring extra', () => {
		const root = new THREE.Group();
		const withSprite = {
			...descriptor,
			logicalObjectId: 'car-red',
			representations: [{
				kind: 'SPRITE_ATLAS', levelSize: 64, artifactRef: 'atlases/sprite_atlas_64.png', sha256: 'a'.repeat(64),
				byteLength: 2048, width: 512, height: 192, columns: 8,
				lightingProfiles: ['dawn', 'day', 'night'], azimuthsDeg: [0, 45, 90, 135, 180, 225, 270, 315]
			}]
		};
		root.userData[SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1] = JSON.stringify(withSprite);
		const partNode = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		partNode.name = 'car-body';
		partNode.userData[SCENE_ASSET_PART_GLTF_EXTRA_V1] = JSON.stringify(descriptor.parts[0]);
		root.add(partNode);

		expect(hydrateSceneAssetAuthoringFromGltfV1(root)?.representations).toEqual(withSprite.representations);
	});

	it('rejects incomplete or mismatched authoring extras', () => {
		const root = new THREE.Group();
		root.userData[SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1] = JSON.stringify(descriptor);
		const partNode = new THREE.Group();
		partNode.name = 'wrong-node';
		partNode.userData[SCENE_ASSET_PART_GLTF_EXTRA_V1] = JSON.stringify(descriptor.parts[0]);
		root.add(partNode);
		expect(() => hydrateSceneAssetAuthoringFromGltfV1(root)).toThrow(/PART_NODE_MISMATCH/);
	});
});
