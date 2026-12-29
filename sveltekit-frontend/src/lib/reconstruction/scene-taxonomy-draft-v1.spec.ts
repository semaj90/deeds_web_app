// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	draftFromEnvironmentV1,
	emptySceneDraftV1,
	keywordCollisionsV1,
	planSceneDraftLodV1,
	validateSceneDraftV1,
	type SceneDraftItemV1
} from './scene-taxonomy-draft-v1.js';
import { WORLD_SCENE_ENVIRONMENTS_V1 } from './world-scene-taxonomy-v1.js';

const item = (over: Partial<SceneDraftItemV1> = {}): SceneDraftItemV1 => ({
	ref: 'primitive:box',
	kind: 'authoring_primitive',
	label: 'Box',
	distanceMeters: 10,
	count: 1,
	estimatedTris: 12,
	...over
});

describe('scene taxonomy draft', () => {
	it('accepts a variant of a built-in environment and rejects reusing its id', () => {
		const draft = draftFromEnvironmentV1(WORLD_SCENE_ENVIRONMENTS_V1.gas_station);
		expect(validateSceneDraftV1(draft)).toEqual([]);
		expect(validateSceneDraftV1({ ...draft, id: 'gas_station' }).join()).toContain('built-in');
	});

	it('reports what an empty draft still needs', () => {
		const errors = validateSceneDraftV1(emptySceneDraftV1()).join('\n');
		expect(errors).toContain('ontologyConceptId');
		expect(errors).toContain('keywords');
	});

	it('flags keywords already claimed by a built-in environment', () => {
		expect(keywordCollisionsV1(['Pier', 'silo'])).toEqual([{ keyword: 'pier', environmentId: 'beach_shore' }]);
	});

	it('moves tiers with camera distance', () => {
		const tierAt = (extraCameraMeters: number) =>
			planSceneDraftLodV1([item()], { extraCameraMeters }).plan.decisions[0].tier;
		expect([tierAt(0), tierAt(20), tierAt(60), tierAt(200)]).toEqual(['NEAR', 'MID', 'FAR', 'CULLED']);
	});

	it('demotes instances to fit the budget and reports caps', () => {
		const result = planSceneDraftLodV1([item({ count: 100 }), item({ ref: 'x', count: 1, estimatedTris: 5000 })]);
		expect(result.plan.totals.demotedCount).toBeGreaterThan(0);
		expect(result.plan.totals.fitsL2Worker).toBe(true);
		expect(result.overSceneObjectCap).toBe(true);
		expect(result.overNearTriangles.map((entry) => entry.ref)).toEqual(['x']);
	});
});
