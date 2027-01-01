/**
 * Opt-in, preview-only office room layout. It arranges existing P0 recipes into a
 * runtime-recipe prefab assembly. It is illustrative, not evidence, and must never
 * be written back to a scene plan, plan hash, job or saved revision.
 */
import {
	buildOfficePrefabV1,
	compilePrefabToPlanComponentsV1,
	recipeSizeMetersV1
} from './scene-modular-p0-recipes-v1.js';
import { createScenePrefabV1, type PrefabComponentV1 } from './scene-prefab-registry-v1.js';
import { SceneRuntimeRecipeV1Schema, type SceneRuntimeRecipeV1 } from './scene-runtime-recipe-v1.js';

export const OFFICE_LAYOUT_PREVIEW_PREFAB_ID = 'office.openings.preview.v1';

const ROOM = { width: 8, depth: 8, height: 2.8, wall: 0.14, centerZ: -3 } as const;
export const OFFICE_DOOR_OPENING_V1 = { centerX: 1.5, width: 1.0, bottom: 0, top: 2.1 } as const;
export const OFFICE_WINDOW_OPENING_V1 = { centerX: 1.5, width: 1.4, bottom: 0.9, top: 2.1 } as const;
const TRIM = 0.08;

type Size = [number, number, number];

function part(componentId: string, name: string, conceptId: string, recipeId: string, position: Size, size: Size): PrefabComponentV1 {
	const recipe = buildOfficePrefabV1().recipes.find((candidate) => candidate.recipeId === recipeId);
	if (!recipe) throw new Error(`OFFICE_LAYOUT_RECIPE_MISSING:${recipeId}`);
	// Component scale is a multiplier on the recipe size.
	const base = recipeSizeMetersV1(recipe);
	return {
		componentId,
		name,
		conceptId,
		recipeId,
		relativeTransform: { position, rotationXyzw: [0, 0, 0, 1], scale: [size[0] / base[0], size[1] / base[1], size[2] / base[2]] },
		isInstanced: true,
		behaviorPolicy: 'STATIC_COLLIDER'
	};
}

/** A wall along X split into segments around one opening, plus trim strips lining the gap. */
function wallWithOpening(
	side: 'north' | 'south',
	z: number,
	opening: { centerX: number; width: number; bottom: number; top: number },
	frame: { id: string; label: string; conceptId: string; recipeId: string }
): PrefabComponentV1[] {
	const wall = (id: string, label: string, x0: number, x1: number, y0: number, y1: number) =>
		part(`wall_${side}_${id}`, label, 'pa:space.structure.wall', 'p0_wall_interior_4m_v1',
			[(x0 + x1) / 2, (y0 + y1) / 2, z], [x1 - x0, y1 - y0, ROOM.wall]);
	const trim = (id: string, x: number, y: number, width: number, height: number) =>
		part(`${frame.id}_${id}`, `${frame.label} ${id}`, frame.conceptId, frame.recipeId, [x, y, z], [width, height, ROOM.wall + 0.04]);

	const left = opening.centerX - opening.width / 2;
	const right = opening.centerX + opening.width / 2;
	const middleY = (opening.bottom + opening.top) / 2;
	const height = opening.top - opening.bottom;
	const parts = [
		wall('left', `${side} wall left`, -ROOM.width / 2, left, 0, ROOM.height),
		wall('right', `${side} wall right`, right, ROOM.width / 2, 0, ROOM.height),
		wall('header', `${side} wall header`, left, right, opening.top, ROOM.height),
		// Trim sits on the solid wall around the gap so the opening keeps its full size.
		trim('jamb_left', left - TRIM / 2, middleY, TRIM, height),
		trim('jamb_right', right + TRIM / 2, middleY, TRIM, height),
		trim('lintel', opening.centerX, opening.top + TRIM / 2, opening.width + 2 * TRIM, TRIM)
	];
	if (opening.bottom > 0) {
		parts.push(
			wall('sill', `${side} wall below window`, left, right, 0, opening.bottom),
			trim('ledge', opening.centerX, opening.bottom - TRIM / 2, opening.width + 2 * TRIM, TRIM)
		);
	}
	return parts;
}

function officeLayoutComponents(): { components: PrefabComponentV1[]; recipes: ReturnType<typeof buildOfficePrefabV1>['recipes'] } {
	const { prefab, recipes } = buildOfficePrefabV1();
	// Furniture and light come from office.v1; its floor, wall and solid door block are rearranged here.
	const furnishings = prefab.components
		.filter((component) => !['office_floor', 'office_wall_n', 'office_door_frame'].includes(component.componentId))
		.map((component): PrefabComponentV1 => {
			const [x, y, z] = component.relativeTransform.position;
			return { ...component, relativeTransform: { ...component.relativeTransform, position: [x!, y!, z! + ROOM.centerZ] } };
		});

	const halfDepth = ROOM.depth / 2;
	const sideWall = (id: string, label: string, x: number) =>
		part(id, label, 'pa:space.structure.wall', 'p0_wall_interior_4m_v1',
			[x, ROOM.height / 2, ROOM.centerZ], [ROOM.wall, ROOM.height, ROOM.depth]);

	return {
		recipes,
		components: [
			part('office_floor', 'Office Floor', 'pa:space.structure.floor-slab', 'p0_floor_slab_4x4_v1',
				[0, -0.06, ROOM.centerZ], [ROOM.width, 0.12, ROOM.depth]),
			sideWall('wall_west', 'west wall', -ROOM.width / 2),
			sideWall('wall_east', 'east wall', ROOM.width / 2),
			...wallWithOpening('north', ROOM.centerZ - halfDepth, OFFICE_WINDOW_OPENING_V1,
				{ id: 'window_frame', label: 'Window frame', conceptId: 'pa:space.structure.window', recipeId: 'p0_window_frame_v1' }),
			...wallWithOpening('south', ROOM.centerZ + halfDepth, OFFICE_DOOR_OPENING_V1,
				{ id: 'door_frame', label: 'Door frame', conceptId: 'pa:geometry.composite.door-frame', recipeId: 'p0_door_frame_v1' }),
			...furnishings
		]
	};
}

/** Returns a display copy of an indoor runtime recipe. The input recipe is not modified. */
export function withIllustrativeOfficeLayoutV1(recipe: SceneRuntimeRecipeV1): SceneRuntimeRecipeV1 {
	if (recipe.environment.kind !== 'indoor') return recipe;
	const { components, recipes } = officeLayoutComponents();
	const prefab = createScenePrefabV1({
		prefabId: OFFICE_LAYOUT_PREVIEW_PREFAB_ID,
		name: 'Illustrative office layout (not evidence)',
		category: 'room',
		visualStyle: 'balanced',
		authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT',
		dimensions: { width: ROOM.width, height: ROOM.height, depth: ROOM.depth },
		components
	});
	return SceneRuntimeRecipeV1Schema.parse({
		...recipe,
		prefabAssemblies: [
			...(recipe.prefabAssemblies ?? []),
			{ prefabId: prefab.prefabId, version: '1.0.0', components: compilePrefabToPlanComponentsV1(prefab, recipes) }
		]
	});
}
