import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	OFFICE_DOOR_OPENING_V1,
	OFFICE_LAYOUT_PREVIEW_PREFAB_ID,
	OFFICE_WINDOW_OPENING_V1,
	withIllustrativeOfficeLayoutV1
} from './scene-office-layout-preview-v1.js';
import { P0_MODULAR_RECIPES_V1 } from './scene-modular-p0-recipes-v1.js';
import type { SceneRuntimeRecipeV1 } from './scene-runtime-recipe-v1.js';

const narrative = { status: 'unknown' as const, text: null, evidenceIds: [], reviewStatus: 'unreviewed' as const, reviewDecisionId: null };
function runtimeRecipe(kind: 'indoor' | 'beach'): SceneRuntimeRecipeV1 {
	return {
		schema: 'parent-atlas.scene-runtime-recipe/v1', planHash: 'a'.repeat(64),
		caseId: '11111111-1111-4111-8111-111111111111', sceneId: '22222222-2222-4222-8222-222222222222', sceneRevision: 0,
		environment: { kind, seed: 1, profile: kind === 'indoor' ? 'indoor-room-v1' : 'beach-v1', customRecipeId: null,
			cellSizeMeters: 32, extentMeters: { x: 32, z: 32 }, coordinateStatus: 'illustrative_uncalibrated' },
		streaming: { algorithm: 'parent-atlas.scene-cell-residency/v1', maxResidentCells: 64, unloadGraceMs: 1500, activeSceneMemoryMiB: 8 },
		actors: [], primitiveRegistry: [], assets: [], placements: [], eventLanes: [],
		quality: { profile: 'balanced', maxTextureDimension: 1024, maxTriangles: 100_000, maxInstances: 256 },
		narrative: { why: narrative, how: narrative },
		provenance: { generator: 'procedural-three-scene-v1', clockPolicy: 'source_local_unaligned',
			identityPolicy: 'pseudonymous_visual_handles', motivePolicy: 'unknown_or_cited_hypothesis' }
	};
}

const components = () => withIllustrativeOfficeLayoutV1(runtimeRecipe('indoor')).prefabAssemblies![0]!.components;
/** Default runtime box is 0.5 m, so rendered size is scale / 2. */
const bounds = (c: ReturnType<typeof components>[number]) => [0, 1].map((axis) => [
	c.position[axis]! - c.scale[axis]! / 4, c.position[axis]! + c.scale[axis]! / 4
]);

describe('illustrative office layout preview', () => {
	it('returns a copy and leaves the source recipe and plan hash unchanged', () => {
		const source = runtimeRecipe('indoor');
		const before = JSON.stringify(source);
		const display = withIllustrativeOfficeLayoutV1(source);
		expect(JSON.stringify(source)).toBe(before);
		expect(display.planHash).toBe(source.planHash);
		expect(display.prefabAssemblies?.map((a) => a.prefabId)).toEqual([OFFICE_LAYOUT_PREVIEW_PREFAB_ID]);
	});

	it('does nothing for a non-indoor recipe', () => {
		const source = runtimeRecipe('beach');
		expect(withIllustrativeOfficeLayoutV1(source)).toBe(source);
	});

	it.each([
		['north', OFFICE_WINDOW_OPENING_V1],
		['south', OFFICE_DOOR_OPENING_V1]
	] as const)('leaves a clear opening in the %s wall and closes the rest', (side, opening) => {
		const all = components();
		const wall = all.filter((c) => c.objectId.includes(`:wall_${side}_`));
		const z = wall[0]!.position[2];
		const inWallPlane = all.filter((c) => Math.abs(c.position[2] - z) < 0.01);
		const covers = (list: typeof all, x: number, y: number) => list.some((c) => {
			const [[x0, x1], [y0, y1]] = bounds(c) as [[number, number], [number, number]];
			return x > x0 && x < x1 && y > y0 && y < y1;
		});
		// Nothing, including frame trim, fills the gap.
		for (const dx of [-0.45, 0, 0.45]) for (const t of [0.05, 0.5, 0.95]) {
			const x = opening.centerX + dx * opening.width;
			const y = opening.bottom + t * (opening.top - opening.bottom);
			expect(covers(inWallPlane, x, y)).toBe(false);
		}
		expect(covers(wall, -3.9, 1)).toBe(true);
		expect(covers(wall, 3.9, 1)).toBe(true);
		expect(covers(wall, opening.centerX, 2.5)).toBe(true);
		expect(covers(wall, opening.centerX, 0.45)).toBe(opening.bottom > 0);
	});

	it('uses only catalog concepts and existing P0 recipes', () => {
		const catalog = readFileSync('src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json', 'utf8');
		const known = new Set(P0_MODULAR_RECIPES_V1.map((entry) => entry.recipe.recipeId));
		for (const component of components()) {
			expect(catalog).toContain(`"${component.ontologyConceptId}"`);
			expect(known.has(component.recipeId)).toBe(true);
		}
	});
});
