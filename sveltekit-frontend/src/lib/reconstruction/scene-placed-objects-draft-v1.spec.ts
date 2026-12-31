import { describe, expect, it } from 'vitest';
import type { Mesh } from 'three';
import {
	floorPlacementPositionV1,
	withPlacedObjectsV1,
	placePrimitiveObjectV1,
	PLACEABLE_PRIMITIVE_KINDS_V1,
	removePlacedObjectV1,
	updatePlacedObjectTransformV1
} from './scene-placed-objects-draft-v1.js';
import { createPlacedSceneObjectsThreeV1 } from './scene-placed-objects-three-v1.js';
import { hashGeometryRecipeV1 } from './scene-object-registry-v1.js';
import { createSceneQualityReceiptV1, sceneDocumentV1Schema, stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';

describe('placePrimitiveObjectV1 (COMP-03b)', () => {
	it('creates valid demonstrative recipes and instances for all four primitive kinds', () => {
		let recipes = [] as ReturnType<typeof placePrimitiveObjectV1>['geometryRecipes'];
		let objects = [] as ReturnType<typeof placePrimitiveObjectV1>['authoredObjects'];
		let seq = 0;

		for (const kind of PLACEABLE_PRIMITIVE_KINDS_V1) {
			seq += 1;
			const result = placePrimitiveObjectV1({
				kind,
				authoredObjects: objects,
				geometryRecipes: recipes,
				createObjectId: () => `00000000-0000-4000-8000-00000000000${seq}`
			});
			expect(result.reusedRecipe).toBe(false);
			expect(result.placed.sourceBinding).toBeUndefined();
			expect(result.placed.isInstanced).toBe(true);
			expect(result.placed.instancedMeshKey).toBe(result.recipe.recipeId);
			const { recipeHash, ...unsigned } = result.recipe;
			expect(hashGeometryRecipeV1(unsigned)).toBe(recipeHash);
			recipes = result.geometryRecipes;
			objects = result.authoredObjects;
		}

		expect(recipes).toHaveLength(4);
		expect(objects).toHaveLength(4);
		const { group, skipped } = createPlacedSceneObjectsThreeV1(objects, recipes);
		expect(skipped).toEqual([]);
		expect(group.children).toHaveLength(4);
	});

	it('reuses the existing recipe and shares geometry when placing duplicate primitives', () => {
		const first = placePrimitiveObjectV1({
			kind: 'box',
			authoredObjects: [],
			geometryRecipes: [],
			createObjectId: () => '00000000-0000-4000-8000-000000000010'
		});
		const second = placePrimitiveObjectV1({
			kind: 'box',
			authoredObjects: first.authoredObjects,
			geometryRecipes: first.geometryRecipes,
			createObjectId: () => '00000000-0000-4000-8000-000000000011'
		});

		expect(first.reusedRecipe).toBe(false);
		expect(second.reusedRecipe).toBe(true);
		expect(second.geometryRecipes).toHaveLength(1);
		expect(second.authoredObjects).toHaveLength(2);
		expect(second.placed.name).toBe('Box 2');
		expect(second.placed.instanceIndex).toBe(1);
		expect(second.placed.transform.position).not.toEqual(first.placed.transform.position);

		const { group, skipped } = createPlacedSceneObjectsThreeV1(second.authoredObjects, second.geometryRecipes);
		expect(skipped).toEqual([]);
		const [meshA, meshB] = group.children as Mesh[];
		expect(meshA.geometry).toBe(meshB.geometry);
		expect(meshA.material).not.toBe(meshB.material);
	});

	it('updates transforms on one placed object and prunes orphaned recipes on delete (COMP-03c)', () => {
		const first = placePrimitiveObjectV1({
			kind: 'box',
			authoredObjects: [],
			geometryRecipes: [],
			createObjectId: () => '00000000-0000-4000-8000-000000000020'
		});
		const second = placePrimitiveObjectV1({
			kind: 'box',
			authoredObjects: first.authoredObjects,
			geometryRecipes: first.geometryRecipes,
			createObjectId: () => '00000000-0000-4000-8000-000000000021'
		});

		const moved = updatePlacedObjectTransformV1({
			authoredObjects: second.authoredObjects,
			objectId: '00000000-0000-4000-8000-000000000020',
			position: [3, 1.5, -2],
			scale: [2, 1, 0.5]
		});
		expect(moved[0]!.transform.position).toEqual([3, 1.5, -2]);
		expect(moved[0]!.transform.scale).toEqual([2, 1, 0.5]);
		expect(moved[1]!.transform.position).toEqual(second.authoredObjects[1]!.transform.position);

		// Deleting one box keeps the shared recipe.
		const afterOneDelete = removePlacedObjectV1({
			authoredObjects: moved,
			geometryRecipes: second.geometryRecipes,
			objectId: '00000000-0000-4000-8000-000000000020'
		});
		expect(afterOneDelete.authoredObjects).toHaveLength(1);
		expect(afterOneDelete.geometryRecipes).toHaveLength(1);

		// Deleting the last box prunes the now-orphaned recipe.
		const afterAllDeleted = removePlacedObjectV1({
			authoredObjects: afterOneDelete.authoredObjects,
			geometryRecipes: afterOneDelete.geometryRecipes,
			objectId: '00000000-0000-4000-8000-000000000021'
		});
		expect(afterAllDeleted.authoredObjects).toHaveLength(0);
		expect(afterAllDeleted.geometryRecipes).toHaveLength(0);
	});

	const id = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
	type PlaceInput = Parameters<typeof placePrimitiveObjectV1>[0];
	const placeBox = (authoredObjects: PlaceInput['authoredObjects'], geometryRecipes: PlaceInput['geometryRecipes'], n: number) =>
		placePrimitiveObjectV1({ kind: 'box', authoredObjects, geometryRecipes, createObjectId: () => id(n) });

	it('keeps names, indices and floor slots unique when placing after a delete', () => {
		const first = placeBox([], [], 30);
		const second = placeBox(first.authoredObjects, first.geometryRecipes, 31);
		const after = removePlacedObjectV1({ authoredObjects: second.authoredObjects, geometryRecipes: second.geometryRecipes, objectId: id(30) });
		const third = placeBox(after.authoredObjects, after.geometryRecipes, 32);
		expect(third.placed.name).toBe('Box 3');
		expect(third.placed.instanceIndex).toBe(2);
		expect(third.placed.transform.position).toEqual(first.placed.transform.position);
		expect(third.placed.transform.position).not.toEqual(second.placed.transform.position);
	});

	it('puts a shape on the floor where the picking ray lands, or nowhere', () => {
		const origin = { x: 1, y: 10, z: 2 };
		expect(floorPlacementPositionV1({ kind: 'cone', origin, direction: { x: 0.6, y: -0.8, z: 0 } })).toEqual([8.5, 0.6, 2]);
		for (const y of [0, 0.5]) {
			expect(floorPlacementPositionV1({ kind: 'box', origin, direction: { x: 1, y, z: 0 } })).toBeNull();
		}
	});

	it('keeps placed fields through the saved-manifest schema and drops them once all are deleted', () => {
		const placed = placeBox([], [], 40);
		const base = {
			schema: 'parent-atlas.scene-document.v1' as const, sceneId: id(41), caseId: id(42), status: 'HYPOTHESIS' as const,
			revision: 1, parentManifestSha256: null, createdAt: '2026-12-31T00:00:00.000Z', coordinateFrame: 'LOCAL_UNCALIBRATED' as const,
			objects: [], animations: [], assets: [], quality: createSceneQualityReceiptV1({ derivedAssetBytes: 0, triangleCount: 0 })
		};
		const saved = sceneDocumentV1Schema.parse(withPlacedObjectsV1(base, placed.authoredObjects, placed.geometryRecipes));
		const reread = sceneDocumentV1Schema.parse(JSON.parse(stableStringifySceneDocumentV1(saved)));
		expect(reread.authoredSceneObjects).toEqual(placed.authoredObjects);
		expect(reread.geometryRecipes).toEqual(placed.geometryRecipes);

		const emptied = removePlacedObjectV1({ authoredObjects: placed.authoredObjects, geometryRecipes: placed.geometryRecipes, objectId: id(40) });
		const next = withPlacedObjectsV1(reread, emptied.authoredObjects, emptied.geometryRecipes);
		expect(next).not.toHaveProperty('authoredSceneObjects');
		expect(next).not.toHaveProperty('geometryRecipes');
	});
});
