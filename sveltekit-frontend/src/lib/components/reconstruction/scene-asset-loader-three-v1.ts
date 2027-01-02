/**
 * Parses locally supplied GLB/OBJ/FBX bytes into a THREE.Object3D with the loaders shipped with three.
 * No renderer is created. SPZ is not handled here (see lib/splat).
 *
 * External references inside a file are never fetched: only data: and blob: URLs resolve.
 */
import * as THREE from 'three';
import type { SceneAssetFormatV1 } from './scene-asset-drop-v1.js';
import { hydrateSceneAssetAuthoringFromGltfV1 } from '$lib/reconstruction/scene-asset-authoring-gltf-v1.js';
import type { SceneAssetAuthoringV1 } from '$lib/reconstruction/scene-asset-authoring-v1.js';

export interface LoadedSceneAssetV1 {
	object: THREE.Object3D;
	animations: THREE.AnimationClip[];
	/** External URLs the file referenced and that were refused. */
	blockedUrls: string[];
	/** Optional validated taxonomy/part metadata carried in GLB extras. */
	sceneAuthoring?: SceneAssetAuthoringV1 | null;
	/** Removes the object from its parent and frees geometries, materials, textures and skeletons. */
	dispose: () => void;
}

export function disposeSceneObjectV1(root: THREE.Object3D): void {
	const geometries = new Set<THREE.BufferGeometry>();
	const materials = new Set<THREE.Material>();
	const textures = new Set<THREE.Texture>();
	const skeletons = new Set<THREE.Skeleton>();
	root.traverse((node) => {
		const mesh = node as THREE.Mesh;
		if (mesh.geometry) geometries.add(mesh.geometry);
		if ((node as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((node as THREE.SkinnedMesh).skeleton);
		const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
		for (const material of list) {
			materials.add(material);
			for (const value of Object.values(material)) {
				if (value instanceof THREE.Texture) textures.add(value);
			}
		}
	});
	root.removeFromParent();
	for (const skeleton of skeletons) skeleton.dispose();
	for (const geometry of geometries) geometry.dispose();
	for (const material of materials) material.dispose();
	for (const texture of textures) {
		(texture.image as { close?: () => void } | null)?.close?.();
		texture.dispose();
	}
}

export async function loadSceneAssetObjectV1(asset: {
	format: SceneAssetFormatV1;
	bytes: Uint8Array;
}): Promise<LoadedSceneAssetV1> {
	if (asset.format === 'spz') throw new Error('SPZ is not an Object3D format; decode it with lib/splat.');
	const blockedUrls: string[] = [];
	const manager = new THREE.LoadingManager();
	manager.setURLModifier((url) => {
		if (url.startsWith('data:') || url.startsWith('blob:')) return url;
		blockedUrls.push(url);
		return 'data:,';
	});
	// Loaders get their own copy so the caller's bytes (and their digest) stay untouched.
	const buffer = new Uint8Array(asset.bytes).buffer;

	let object: THREE.Object3D;
	let animations: THREE.AnimationClip[];
	let sceneAuthoring: SceneAssetAuthoringV1 | null = null;
	if (asset.format === 'glb') {
		const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
		const gltf = await new GLTFLoader(manager).parseAsync(buffer, '');
		object = gltf.scene;
		animations = gltf.animations;
		sceneAuthoring = hydrateSceneAssetAuthoringFromGltfV1(object);
	} else if (asset.format === 'obj') {
		const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
		object = new OBJLoader(manager).parse(new TextDecoder().decode(buffer));
		animations = object.animations;
	} else {
		const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
		object = new FBXLoader(manager).parse(buffer, '');
		animations = object.animations;
	}
	return { object, animations, blockedUrls, sceneAuthoring, dispose: () => disposeSceneObjectV1(object) };
}
