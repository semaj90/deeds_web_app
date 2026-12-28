// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ScenePrefabRegistryV1 } from './scene-prefab-registry-v1.js';
import {
	WORLD_SCENE_ENVIRONMENTS_V1,
	buildCarPrefabV1,
	classifyWorldEnvironmentV1,
	inferCarSpecFromPromptV1
} from './world-scene-taxonomy-v1.js';

describe('world-scene-taxonomy-v1', () => {
	it('compiles a semantic car prefab with exact requested 2 wheels, 4 doors, and 5 windows', () => {
		const car = buildCarPrefabV1({
			id: 'vehicle.custom.2w4d5w',
			label: 'Custom 2W/4D/5W Vehicle',
			style: 'sedan',
			wheels: 2,
			doors: 4,
			windows: 5
		});

		expect(car.prefab.category).toBe('vehicle');
		expect(car.prefab.authority).toBe('GENERATED_ILLUSTRATIVE_BLOCKOUT');
		expect(car.partCounts).toEqual({ wheels: 2, doors: 4, windows: 5, totalComponents: 13 }); // chassis + cabin + 2 + 4 + 5
		expect(car.texture.shaderTarget).toBe('glsl-webgl2+wgsl-v1');
		expect(car.texture.withinN64PackedBudget).toBe(true);
		expect(car.texture.tileKey).toContain('atlas-procedural-tile-v1:speckle:');
		expect(car.bsp.nodeStrideBytes).toBe(64);
		expect(car.bsp.tier).toBe('L1D_FIT');

		// Compiles cleanly through the existing ScenePrefabRegistryV1 owner.
		const registry = new ScenePrefabRegistryV1();
		for (const recipe of car.recipes) registry.registerRecipe(recipe);
		registry.registerPrefab(car.prefab);
		const spawned = registry.compilePrefab(car.prefab.prefabId, {
			rootPosition: [4, 0, -2],
			rootRotationY: Math.PI / 2,
			caseId: '00000000-0000-0000-0000-000000000001',
			sceneId: '00000000-0000-0000-0000-000000000002'
		});
		expect(spawned.spawnedObjects).toHaveLength(13);
	});

	it('infers exact wheel/door/window counts and vehicle style from natural language prompts', () => {
		expect(inferCarSpecFromPromptV1('Park a car with 2 wheels 4 doors 5 windows near the curb')).toEqual({
			style: 'sedan',
			wheels: 2,
			doors: 4,
			windows: 5
		});
		expect(inferCarSpecFromPromptV1('A red coupe with 2 doors')).toEqual({
			style: 'coupe',
			wheels: 4,
			doors: 2,
			windows: 5
		});
		expect(inferCarSpecFromPromptV1('Motorcycle parked by the streetlight')).toEqual({
			style: 'motorcycle',
			wheels: 2,
			doors: 0,
			windows: 0
		});
		expect(inferCarSpecFromPromptV1('Empty courtyard with a stone fountain')).toBeNull();
	});

	it('classifies prompts into the canonical world scene environment taxonomy', () => {
		expect(classifyWorldEnvironmentV1('Night gas station with 2 fuel pumps and canopy').id).toBe('gas_station');
		expect(classifyWorldEnvironmentV1('Crosswalk intersection with traffic roundabout').id).toBe('street_intersection');
		expect(classifyWorldEnvironmentV1('Studio apartment kitchen interior').id).toBe('residential_interior');
		expect(classifyWorldEnvironmentV1('Public courtyard with stone bench and fountain').id).toBe('courtyard');
		expect(classifyWorldEnvironmentV1('Courtroom judge bench and witness stand').id).toBe('courtroom');
		expect(classifyWorldEnvironmentV1('Coastal beach shore near the pier').id).toBe('beach_shore');
		expect(Object.keys(WORLD_SCENE_ENVIRONMENTS_V1)).toHaveLength(6);

		const catalogPath = path.resolve(process.cwd(), 'src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json');
		const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as { concepts: Array<{ id: string }> };
		const validIds = new Set(catalog.concepts.map((c) => c.id));
		for (const env of Object.values(WORLD_SCENE_ENVIRONMENTS_V1)) {
			expect(validIds.has(env.ontologyConceptId)).toBe(true);
		}
	});
});
