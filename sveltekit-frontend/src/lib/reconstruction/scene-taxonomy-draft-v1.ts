/**
 * Draft world-scene environment entries and their LOD budget test (v1).
 *
 * A draft is an authoring proposal: nothing here writes a database or changes
 * `WORLD_SCENE_ENVIRONMENTS_V1`. Budgets come from the existing owners
 * (`nes-lod-budget-v1.ts`, `scene-optimization-registry-v1.ts`).
 */
import { z } from 'zod';
import {
	LOD_TRIANGLES_V1,
	planNesLodBudgetV1,
	type LodBudgetPlanV1,
	type TextureFormat128V1
} from '$lib/splat/nes-lod-budget-v1.js';
import { PLACEHOLDER_BUDGET_V1 } from '$lib/splat/scene-optimization-registry-v1.js';
import { WORLD_SCENE_ENVIRONMENTS_V1, type WorldSceneEnvironmentV1 } from './world-scene-taxonomy-v1.js';

export const SCENE_DRAFT_CATEGORIES_V1 = [
	'building',
	'room',
	'vehicle',
	'furniture_set',
	'street_prop',
	'courtroom',
	'beach_cluster'
] as const;

/** Catalog-search kinds that can stand in the scene. Shaders and environments are not placeable. */
export const SCENE_DRAFT_ITEM_KINDS_V1 = ['ontology', 'parametric_primitive', 'blueprint', 'authoring_primitive'] as const;

export const MAX_DRAFT_INSTANCES_V1 = 500;

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'must be a #rrggbb color');
const paletteIndex = z.number().int().min(0).max(15);

export const sceneDraftItemSchemaV1 = z
	.object({
		ref: z.string().min(1).max(200),
		kind: z.enum(SCENE_DRAFT_ITEM_KINDS_V1),
		label: z.string().min(1).max(200),
		distanceMeters: z.number().min(0).max(1000),
		count: z.number().int().min(1).max(100),
		estimatedTris: z.number().int().min(0).nullable()
	})
	.strict();

export const sceneDraftSchemaV1 = z
	.object({
		id: z
			.string()
			.regex(/^[a-z][a-z0-9_]{1,63}$/, 'use lower_snake_case')
			.refine((id) => !(id in WORLD_SCENE_ENVIRONMENTS_V1), 'already used by a built-in environment'),
		label: z.string().trim().min(1).max(120),
		conceptId: z.string().regex(/^env\.[a-z0-9_.]+$/, 'must look like env.urban.alley'),
		ontologyConceptId: z.string().regex(/^pa:[a-z0-9_.-]+$/, 'pick a pa:* concept'),
		defaultSkyColor: hexColor,
		defaultGroundColor: hexColor,
		categories: z.array(z.enum(SCENE_DRAFT_CATEGORIES_V1)).min(1),
		keywords: z.array(z.string().trim().min(1).max(40)).min(1).max(40),
		tilePreset: z
			.object({
				pattern: z.enum(['speckle', 'brick']),
				seed: z.number().int().min(0).max(0xffff_ffff),
				colors: z.tuple([paletteIndex, paletteIndex, paletteIndex])
			})
			.strict(),
		authority: z.literal('GENERATED_ILLUSTRATIVE_BLOCKOUT'),
		items: z.array(sceneDraftItemSchemaV1).max(200)
	})
	.strict();

export type SceneDraftItemV1 = z.infer<typeof sceneDraftItemSchemaV1>;
export type SceneDraftV1 = z.infer<typeof sceneDraftSchemaV1>;

export function emptySceneDraftV1(): SceneDraftV1 {
	return {
		id: 'new_scene',
		label: 'New scene',
		conceptId: 'env.urban.new_scene',
		ontologyConceptId: '',
		defaultSkyColor: '#a9d3ee',
		defaultGroundColor: '#8a8f7a',
		categories: ['street_prop'],
		keywords: [],
		tilePreset: { pattern: 'speckle', seed: 1, colors: [6, 1, 8] },
		authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT',
		items: []
	};
}

/** Start a new draft from a built-in environment. The id is changed so it cannot shadow the original. */
export function draftFromEnvironmentV1(env: WorldSceneEnvironmentV1): SceneDraftV1 {
	return {
		id: `${env.id}_variant`,
		label: `${env.label} (variant)`,
		conceptId: `${env.conceptId}.variant`,
		ontologyConceptId: env.ontologyConceptId,
		defaultSkyColor: env.defaultSkyColor,
		defaultGroundColor: env.defaultGroundColor,
		categories: [...env.categories],
		keywords: [...env.keywords],
		tilePreset: { ...env.tilePreset, colors: [...env.tilePreset.colors] },
		authority: env.authority,
		items: []
	};
}

export function validateSceneDraftV1(raw: unknown): string[] {
	const parsed = sceneDraftSchemaV1.safeParse(raw);
	if (parsed.success) return [];
	return parsed.error.issues.map((issue) => `${issue.path.join('.') || 'draft'}: ${issue.message}`);
}

/** Keywords also claimed by a built-in environment; `classifyWorldEnvironmentV1` could pick either. */
export function keywordCollisionsV1(keywords: readonly string[]): Array<{ keyword: string; environmentId: string }> {
	const collisions: Array<{ keyword: string; environmentId: string }> = [];
	for (const keyword of keywords) {
		const lower = keyword.trim().toLowerCase();
		for (const env of Object.values(WORLD_SCENE_ENVIRONMENTS_V1)) {
			if (env.keywords.includes(lower)) collisions.push({ keyword: lower, environmentId: env.id });
		}
	}
	return collisions;
}

export interface SceneDraftLodPlanV1 {
	readonly plan: LodBudgetPlanV1;
	/** Instances left out of the plan because of MAX_DRAFT_INSTANCES_V1. */
	readonly truncatedInstances: number;
	readonly overSceneObjectCap: boolean;
	/** Items whose own triangle estimate is above the NEAR tier the planner assumes for every object. */
	readonly overNearTriangles: readonly SceneDraftItemV1[];
}

export function planSceneDraftLodV1(
	items: readonly SceneDraftItemV1[],
	opts: { extraCameraMeters?: number; textureFormat?: TextureFormat128V1; l2WorkerBudgetBytes?: number } = {}
): SceneDraftLodPlanV1 {
	const extra = opts.extraCameraMeters ?? 0;
	const requested = items.reduce((sum, item) => sum + item.count, 0);
	const instances = items
		.flatMap((item) =>
			Array.from({ length: item.count }, (_, index) => ({
				id: `${item.ref}#${index + 1}`,
				distanceMeters: item.distanceMeters + extra,
				textureFormat: opts.textureFormat
			}))
		)
		.slice(0, MAX_DRAFT_INSTANCES_V1);

	return {
		plan: planNesLodBudgetV1(instances, { l2WorkerBudgetBytes: opts.l2WorkerBudgetBytes }),
		truncatedInstances: requested - instances.length,
		overSceneObjectCap: requested > PLACEHOLDER_BUDGET_V1.maxObjectsPerScene,
		overNearTriangles: items.filter((item) => (item.estimatedTris ?? 0) > LOD_TRIANGLES_V1.NEAR)
	};
}
