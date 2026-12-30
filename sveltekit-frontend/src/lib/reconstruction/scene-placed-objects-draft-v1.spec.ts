import { describe, expect, it } from 'vitest';
import type { Mesh } from 'three';
import {
	placePrimitiveObjectV1,
	PLACEABLE_PRIMITIVE_KINDS_V1,
	removePlacedObjectV1,
	updatePlacedObjectTransformV1
} from './scene-placed-objects-draft-v1.js';
import { createPlacedSceneObjectsThreeV1 } from './scene-placed-objects-three-v1.js';
import { hashGeometryRecipeV1 } from './scene-object-registry-v1.js';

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
});
