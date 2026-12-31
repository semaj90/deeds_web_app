import { describe, expect, it } from 'vitest';
import type { Mesh } from 'three';
import { createPlacedSceneObjectsThreeV1, updatePlacedObjectBoundsV1 } from './scene-placed-objects-three-v1.js';
import { sceneGeometryRecipeV1Schema, sceneObjectInstanceV1Schema } from './scene-object-contract-v1.js';

const recipe = (recipeId: string, extra: Record<string, unknown>) => sceneGeometryRecipeV1Schema.parse({
	recipeId, name: recipeId, primitiveKind: 'box', dimensions: { width: 1, height: 2, depth: 3 },
	materialKey: 'steel', recipeHash: 'a'.repeat(64), ...extra
});
const object = (n: number, recipeId: string) => sceneObjectInstanceV1Schema.parse({
	objectId: `00000000-0000-4000-8000-00000000000${n}`, name: `Object ${n}`, recipeId, ontologyConceptId: 'prop',
	transform: { position: [n, 0, 0], rotationXyzw: [0, 0, 0, 1], scale: [1, 2, 1] }
});

describe('createPlacedSceneObjectsThreeV1', () => {
	it('draws saved objects at their saved transform and shares geometry per recipe', () => {
		const { group, skipped } = createPlacedSceneObjectsThreeV1([object(1, 'crate'), object(2, 'crate')], [recipe('crate', {})]);
		const [first, second] = group.children as Mesh[];
		expect(skipped).toEqual([]);
		expect(second.position.toArray()).toEqual([2, 0, 0]);
		expect(second.scale.toArray()).toEqual([1, 2, 1]);
		expect(first.geometry).toBe(second.geometry);
		expect(first.material).not.toBe(second.material);
		expect(first.userData.houseObject).toMatchObject({ id: first.userData.objectId, label: 'Object 1' });
	});

	it('reports what it cannot draw instead of inventing a shape', () => {
		const { group, skipped } = createPlacedSceneObjectsThreeV1(
			[object(1, 'gone'), object(2, 'model'), object(3, 'flat')],
			[recipe('model', { primitiveKind: 'glb', dimensions: {} }), recipe('flat', { dimensions: { width: 1 } })]
		);
		expect(group.children).toHaveLength(0);
		expect(skipped.map(({ reason }) => reason)).toEqual(['MISSING_RECIPE', 'UNSUPPORTED_GEOMETRY', 'MISSING_DIMENSIONS']);
	});

	it('updates world-space AABB bounds on move/scale while keeping shared geometry intact (COMP-04)', () => {
		const { group } = createPlacedSceneObjectsThreeV1([object(1, 'crate'), object(2, 'crate')], [recipe('crate', {})]);
		const [first, second] = group.children as Mesh[];
		const initialFirstBounds = first.userData.worldBounds;

		second.position.set(10, 0, -5);
		second.scale.set(2, 2, 2);
		const updated = updatePlacedObjectBoundsV1(group, second.userData.objectId);

		expect(first.geometry).toBe(second.geometry);
		expect(updated.size).toBe(1);
		expect(first.userData.worldBounds).toEqual(initialFirstBounds);
		// Box(1,2,3) scaled 2x -> half-extents (1, 2, 3) centered at (10, 0, -5)
		expect(second.userData.worldBounds).toEqual({
			min: [9, -2, -8],
			max: [11, 2, -2]
		});
	});
});
