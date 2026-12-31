/**
 * Draws the placed objects a saved scene carries (`authoredSceneObjects` + `geometryRecipes`).
 * They are demonstrative stand-ins, never evidence, and are read-only here.
 */
import * as THREE from 'three';
import { SCENE_MATERIAL_KEYS_V1, resolveSceneMaterialV1, type SceneMaterialKeyV1 } from '$lib/splat/scene-primitive-registry-v1.js';
import type { SceneGeometryRecipeV1, SceneObjectInstanceV1 } from './scene-object-contract-v1.js';

export type PlacedObjectSkipReasonV1 = 'MISSING_RECIPE' | 'UNSUPPORTED_GEOMETRY' | 'MISSING_DIMENSIONS';

export interface PlacedSceneObjectsV1 {
	group: THREE.Group;
	skipped: { objectId: string; reason: PlacedObjectSkipReasonV1 }[];
}

function geometryFor({ primitiveKind, dimensions: d }: SceneGeometryRecipeV1): THREE.BufferGeometry | PlacedObjectSkipReasonV1 {
	switch (primitiveKind) {
		case 'box':
			return d.width && d.height && d.depth ? new THREE.BoxGeometry(d.width, d.height, d.depth) : 'MISSING_DIMENSIONS';
		case 'sphere':
			return d.radius ? new THREE.SphereGeometry(d.radius, 16, 12) : 'MISSING_DIMENSIONS';
		case 'cylinder':
			return d.radius && d.height ? new THREE.CylinderGeometry(d.radius, d.radius, d.height, 16) : 'MISSING_DIMENSIONS';
		case 'cone':
			return d.radius && d.height ? new THREE.ConeGeometry(d.radius, d.height, 16) : 'MISSING_DIMENSIONS';
		default:
			return 'UNSUPPORTED_GEOMETRY';
	}
}

export interface PlacedObjectWorldBoundsV1 {
	min: [number, number, number];
	max: [number, number, number];
}

/**
 * COMP-04: Updates world matrices, ensures shared geometry bounds exist, and
 * records fresh world-space AABB bounds (`userData.worldBounds`) for one placed
 * object (or all placed objects in the group) so BVH/picking broad-phase stays
 * aligned after moves, rotations, or scales.
 */
export function updatePlacedObjectBoundsV1(
	group: THREE.Group,
	objectId?: string
): Map<string, PlacedObjectWorldBoundsV1> {
	const updated = new Map<string, PlacedObjectWorldBoundsV1>();
	const scratchBox = new THREE.Box3();
	group.updateMatrixWorld(true);
	for (const child of group.children) {
		const mesh = child as THREE.Mesh;
		if (!mesh.isMesh) continue;
		const id = typeof mesh.userData?.objectId === 'string' ? mesh.userData.objectId : mesh.name;
		if (objectId && id !== objectId) continue;
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
		mesh.updateMatrixWorld(true);
		scratchBox.setFromObject(mesh);
		const bounds: PlacedObjectWorldBoundsV1 = {
			min: [scratchBox.min.x, scratchBox.min.y, scratchBox.min.z],
			max: [scratchBox.max.x, scratchBox.max.y, scratchBox.max.z]
		};
		mesh.userData = { ...mesh.userData, worldBounds: bounds };
		updated.set(id, bounds);
	}
	return updated;
}

/**
 * Objects with the same recipe share one geometry. Each mesh has its own material, so a local
 * material preview on one object does not repaint the others.
 */
export function createPlacedSceneObjectsThreeV1(
	objects: readonly SceneObjectInstanceV1[] = [],
	recipes: readonly SceneGeometryRecipeV1[] = []
): PlacedSceneObjectsV1 {
	const group = new THREE.Group();
	group.name = 'placed-scene-objects';
	const skipped: PlacedSceneObjectsV1['skipped'] = [];
	const recipeById = new Map(recipes.map((recipe) => [recipe.recipeId, recipe]));
	const geometries = new Map<string, THREE.BufferGeometry | PlacedObjectSkipReasonV1>();

	for (const { objectId, name, recipeId, transform, sourceBinding } of objects) {
		const recipe = recipeById.get(recipeId);
		if (!recipe) {
			skipped.push({ objectId, reason: 'MISSING_RECIPE' });
			continue;
		}
		const geometry = geometries.get(recipeId) ?? geometryFor(recipe);
		geometries.set(recipeId, geometry);
		if (typeof geometry === 'string') {
			skipped.push({ objectId, reason: geometry });
			continue;
		}
		const key = (SCENE_MATERIAL_KEYS_V1 as readonly string[]).includes(recipe.materialKey) ? recipe.materialKey as SceneMaterialKeyV1 : 'ivory';
		const { color, metalness, roughness } = resolveSceneMaterialV1(key);
		const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, metalness, roughness }));
		mesh.name = objectId;
		mesh.position.fromArray(transform.position as number[]);
		mesh.quaternion.fromArray(transform.rotationXyzw as number[]).normalize();
		mesh.scale.fromArray(transform.scale as number[]);
		mesh.userData = {
			objectId,
			illustrative: true,
			calibrated: false,
			houseObject: {
				id: objectId,
				label: name,
				room: 'Placed object (illustrative)',
				...(sourceBinding ? { sourceEvidenceId: sourceBinding.evidenceId, sourceRevision: sourceBinding.sourceRevision } : {})
			}
		};
		group.add(mesh);
	}
	updatePlacedObjectBoundsV1(group);
	return { group, skipped };
}
