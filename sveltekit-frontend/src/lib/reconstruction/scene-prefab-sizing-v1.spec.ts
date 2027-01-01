// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createScenePrimitiveMeshV1 } from '$lib/splat/scene-primitive-three-v1.js';
import { SCENE_PRIMITIVE_KINDS_V1 } from '$lib/splat/scene-primitive-registry-v1.js';
import {
	buildBeachNightPrefabV1,
	buildCityBlockPrefabV1,
	buildCourtroomGenericPrefabV1,
	buildFourBedroomHousePrefabV1,
	buildOfficePrefabV1,
	buildParkingLotPrefabV1,
	compilePrefabToPlanComponentsV1,
	recipeSizeMetersV1
} from './scene-modular-p0-recipes-v1.js';

describe.each([
	['office.v1', buildOfficePrefabV1],
	['parking lot', buildParkingLotPrefabV1],
	['four-bedroom house', buildFourBedroomHousePrefabV1],
	['city block', buildCityBlockPrefabV1],
	['beach at night', buildBeachNightPrefabV1],
	['courtroom', buildCourtroomGenericPrefabV1]
])('%s draws each part at its recipe size', (_name, build) => {
	const { prefab, recipes } = build();
	const compiled = compilePrefabToPlanComponentsV1(prefab, recipes);

	it.each(compiled.map((component, index) => [component.objectId, component, prefab.components[index]!] as const))(
		'%s',
		(_id, component, source) => {
			// Same fallback as the runtime: kinds it lacks (polygon_prism, glb) are drawn as a box.
			const kind = SCENE_PRIMITIVE_KINDS_V1.find((candidate) => candidate === component.primitiveKind) ?? 'box';
			const mesh = createScenePrimitiveMeshV1(kind);
			mesh.scale.set(...component.scale);
			mesh.updateMatrixWorld();
			const drawn = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3()).toArray();
			const recipe = recipes.find((candidate) => candidate.recipeId === source.recipeId)!;
			recipeSizeMetersV1(recipe).forEach((size, axis) => {
				expect(drawn[axis]).toBeCloseTo(size * source.relativeTransform.scale[axis]!, 5);
			});
		}
	);
});

it('sits the gable roof stand-in on top of the walls, not down inside the rooms', () => {
	const { prefab, recipes } = buildFourBedroomHousePrefabV1();
	const roof = compilePrefabToPlanComponentsV1(prefab, recipes).find((part) => part.objectId.endsWith(':roof_main'))!;
	// Roof origin 2.8 m, outline 0 to 1.8 m above it.
	expect(roof.position[1]).toBeCloseTo(3.7, 5);
});
