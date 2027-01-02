import * as THREE from 'three';
import { sceneAssetAuthoringV1Schema, type SceneAssetAuthoringV1 } from './scene-asset-authoring-v1.js';

export const SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1 = 'atlas_scene_asset_authoring_v1' as const;
export const SCENE_ASSET_PART_GLTF_EXTRA_V1 = 'atlas_scene_asset_part_v1' as const;
export const SCENE_ASSET_PRIMITIVE_PARAMS_GLTF_EXTRA_V1 = 'atlas_primitive_params_v1' as const;

function parseExtra(value: unknown, label: string): unknown {
	if (typeof value === 'string') {
		try { return JSON.parse(value); } catch { throw new Error(`SCENE_ASSET_GLTF_EXTRA_INVALID:${label}`); }
	}
	return value;
}

/**
 * Reads Blender/glTF `extras` copied by GLTFLoader into Object3D.userData, validates the exact
 * authoring descriptor, and binds each descriptor part to one named GLTF node. A malformed or
 * incomplete advertised descriptor fails closed; assets without this optional contract return null.
 */
export function hydrateSceneAssetAuthoringFromGltfV1(root: THREE.Object3D): SceneAssetAuthoringV1 | null {
	const manifestRows: Array<{ node: THREE.Object3D; raw: unknown }> = [];
	const partRows: Array<{ node: THREE.Object3D; raw: unknown }> = [];
	root.traverse((node) => {
		if (node.userData[SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1] !== undefined) {
			manifestRows.push({ node, raw: node.userData[SCENE_ASSET_AUTHORING_GLTF_EXTRA_V1] });
		}
		if (node.userData[SCENE_ASSET_PART_GLTF_EXTRA_V1] !== undefined) {
			partRows.push({ node, raw: node.userData[SCENE_ASSET_PART_GLTF_EXTRA_V1] });
		}
	});
	if (!manifestRows.length && !partRows.length) return null;
	if (manifestRows.length !== 1) throw new Error('SCENE_ASSET_GLTF_MANIFEST_COUNT_INVALID');
	const authoring = sceneAssetAuthoringV1Schema.parse(parseExtra(manifestRows[0]!.raw, 'manifest'));
	const byId = new Map<string, { node: THREE.Object3D; part: SceneAssetAuthoringV1['parts'][number] }>();
	for (const row of partRows) {
		const part = sceneAssetAuthoringV1Schema.shape.parts.element.parse(parseExtra(row.raw, 'part'));
		if (byId.has(part.partId)) throw new Error(`SCENE_ASSET_GLTF_PART_DUPLICATE:${part.partId}`);
		if (row.node.name !== part.partId) throw new Error(`SCENE_ASSET_GLTF_PART_NODE_MISMATCH:${part.partId}`);
		byId.set(part.partId, { node: row.node, part });
	}
	if (byId.size !== authoring.parts.length) throw new Error('SCENE_ASSET_GLTF_PART_COUNT_MISMATCH');
	for (const expected of authoring.parts) {
		const found = byId.get(expected.partId);
		if (!found || JSON.stringify(found.part) !== JSON.stringify(expected)) {
			throw new Error(`SCENE_ASSET_GLTF_PART_DESCRIPTOR_MISMATCH:${expected.partId}`);
		}
		const rawParams = found.node.userData[SCENE_ASSET_PRIMITIVE_PARAMS_GLTF_EXTRA_V1];
		if (rawParams !== undefined) {
			const primitiveParams = parseExtra(rawParams, `primitive-params:${expected.partId}`);
			if (!primitiveParams || typeof primitiveParams !== 'object' || Array.isArray(primitiveParams)) {
				throw new Error(`SCENE_ASSET_GLTF_PRIMITIVE_PARAMS_INVALID:${expected.partId}`);
			}
			found.node.userData.primitiveParamsV1 = primitiveParams;
		}
		found.node.userData.sceneAssetPartAuthoringV1 = found.part;
	}
	manifestRows[0]!.node.userData.sceneAssetAuthoringV1 = authoring;
	root.userData.sceneAssetAuthoringV1 = authoring;
	return authoring;
}
