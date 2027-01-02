/**
 * Procedural Low-Poly Asset Factory (v1)
 *
 * Implements constrained parametric 3D asset recipes with closed-form triangle equations,
 * hard triangle-budget enforcement (`sum(T_i) <= B_asset`), focal-silhouette budget diagnostics,
 * optional joint pivots for future rigging, BSP cache-tier checks, LLM prompt contracts,
 * and Blender 5.0.1 / Three.js generator emitters.
 *
 * Reuses existing canonical owners:
 *   - `sha256HexSync` (`sha256-sync-v1.ts`)
 *   - `SCENE_MATERIAL_KEYS_V1` (`$lib/splat/scene-primitive-registry-v1.js`)
 *   - `buildBspFromCenteredBoxesV1` / `inspectBspCacheBudgetV1` (`$lib/spatial/bsp-tree-v1.js`)
 *   - `WORLD_SCENE_ENVIRONMENT_IDS_V1` (`world-scene-taxonomy-v1.ts`)
 *
 * Authority note:
 *   - Generated assets are strictly `GENERATED_ILLUSTRATIVE_BLOCKOUT` (never calibrated evidence).
 *   - Zero database writes occur here; PG18 DDL lives in unapplied
 *     `drizzle/manual/20261228_asset_factory_recipes_v1_PROPOSAL.sql`.
 */
import { z } from 'zod';
import {
	buildBspFromCenteredBoxesV1,
	inspectBspCacheBudgetV1,
	type BspCacheBudgetReportV1
} from '$lib/spatial/bsp-tree-v1.js';
import { SCENE_MATERIAL_KEYS_V1 } from '$lib/splat/scene-primitive-registry-v1.js';
import { sceneAssetAuthoringV1Schema, type SceneAssetAuthoringV1 } from './scene-asset-authoring-v1.js';
import { sha256HexSync } from './sha256-sync-v1.js';
import { WORLD_SCENE_ENVIRONMENT_IDS_V1 } from './world-scene-taxonomy-v1.js';

export const ASSET_FACTORY_REVISION_V1 = 'atlas.procedural-asset-factory/v1' as const;

export const PARAMETRIC_PRIMITIVE_SLUGS_V1 = [
	'quad_card',
	'crossed_cards',
	'tapered_prism',
	'deformed_box',
	'lofted_tube',
	'wheel_disc',
	'wedge_ramp',
	'icosphere_low',
	'lathe_revolve',
	'arch_ring'
] as const;
export type ParametricPrimitiveSlugV1 = (typeof PARAMETRIC_PRIMITIVE_SLUGS_V1)[number];

export const ASSET_DOMAINS_V1 = ['tree', 'car', 'animal', 'character', 'prop'] as const;
export type AssetDomainV1 = (typeof ASSET_DOMAINS_V1)[number];

export const CULLING_RULES_V1 = [
	'cull_bottom_cap',
	'cull_top_cap',
	'cull_inner_cap',
	'cull_underside',
	'cull_start_cap',
	'cull_end_cap'
] as const;
export type CullingRuleV1 = (typeof CULLING_RULES_V1)[number];

export const UV_STRATEGIES_V1 = ['alpha_card', 'planar_view', 'box_atlas', 'cylindrical_strip'] as const;
export type UvStrategyV1 = (typeof UV_STRATEGIES_V1)[number];

const vec3Schema = z
	.tuple([z.number().finite(), z.number().finite(), z.number().finite()])
	.transform((v): [number, number, number] => [v[0], v[1], v[2]]);
const positiveVec3Schema = z
	.tuple([
		z.number().finite().positive().max(40),
		z.number().finite().positive().max(40),
		z.number().finite().positive().max(40)
	])
	.transform((v): [number, number, number] => [v[0], v[1], v[2]]);

export const quadCardParamsSchema = z
	.object({
		width: z.number().finite().positive().max(20).default(1),
		height: z.number().finite().positive().max(20).default(1),
		doubleSided: z.boolean().default(false)
	})
	.strict();

export const crossedCardsParamsSchema = z
	.object({
		width: z.number().finite().positive().max(20).default(1.4),
		height: z.number().finite().positive().max(20).default(1.4),
		doubleSided: z.boolean().default(true)
	})
	.strict();

export const taperedPrismParamsSchema = z
	.object({
		n: z.number().int().min(3).max(24).default(4),
		r0: z.number().finite().positive().max(10).default(0.25),
		r1: z.number().finite().positive().max(10).default(0.12),
		height: z.number().finite().positive().max(25).default(2.0)
	})
	.strict();

export const deformedBoxParamsSchema = z
	.object({
		width: z.number().finite().positive().max(20).default(1.0),
		height: z.number().finite().positive().max(20).default(1.0),
		depth: z.number().finite().positive().max(20).default(1.0),
		taperX: z.number().finite().min(0.1).max(2.0).default(0.85),
		taperZ: z.number().finite().min(0.1).max(2.0).default(0.85)
	})
	.strict();

export const loftedTubeParamsSchema = z
	.object({
		n: z.number().int().min(3).max(16).default(4),
		k: z.number().int().min(2).max(16).default(5),
		radiusX: z.number().finite().positive().max(10).default(0.5),
		radiusY: z.number().finite().positive().max(10).default(0.4),
		length: z.number().finite().positive().max(30).default(2.0),
		taperEnd: z.number().finite().min(0.1).max(2.0).default(0.75)
	})
	.strict();

export const wheelDiscParamsSchema = z
	.object({
		n: z.number().int().min(4).max(24).default(6),
		radius: z.number().finite().positive().max(5).default(0.35),
		width: z.number().finite().positive().max(2).default(0.22),
		flatDisc: z.boolean().default(false)
	})
	.strict();

export const wedgeRampParamsSchema = z
	.object({
		width: z.number().finite().positive().max(20).default(1.2),
		height: z.number().finite().positive().max(20).default(0.8),
		depth: z.number().finite().positive().max(20).default(2.0)
	})
	.strict();

export const icosphereLowParamsSchema = z
	.object({
		subdivisions: z.number().int().min(0).max(2).default(0),
		radius: z.number().finite().positive().max(20).default(0.9)
	})
	.strict();

export const latheRevolveParamsSchema = z
	.object({
		n: z.number().int().min(3).max(24).default(6),
		k: z.number().int().min(2).max(16).default(4),
		r0: z.number().finite().positive().max(10).default(0.35),
		rMid: z.number().finite().positive().max(10).default(0.18),
		r1: z.number().finite().positive().max(10).default(0.3),
		height: z.number().finite().positive().max(25).default(1.6)
	})
	.strict();

export const archRingParamsSchema = z
	.object({
		segments: z.number().int().min(3).max(24).default(8),
		radius: z.number().finite().positive().max(20).default(1.5),
		tubeWidth: z.number().finite().positive().max(5).default(0.3),
		tubeHeight: z.number().finite().positive().max(5).default(0.35),
		arcDeg: z.number().finite().min(30).max(360).default(180)
	})
	.strict();

export interface ParametricPrimitiveDefV1 {
	readonly slug: ParametricPrimitiveSlugV1;
	readonly category: 'card' | 'trunk' | 'limb' | 'hull' | 'wheel' | 'foliage' | 'architecture';
	readonly baseShape: 'quad' | 'x_plane' | 'prism' | 'box' | 'loft' | 'wheel' | 'wedge' | 'icosphere' | 'lathe' | 'arch';
	readonly triFormula: string;
	readonly defaultParams: Readonly<Record<string, number | boolean>>;
	readonly cullingRules: readonly CullingRuleV1[];
	readonly uvStrategy: UvStrategyV1;
	readonly description: string;
}

function defPrimitive<T extends ParametricPrimitiveDefV1>(entry: T): Readonly<T> {
	return Object.freeze(entry);
}

/** Canonical 6 parametric primitives matching the proposed PG18 `asset_primitives` table. */
export const PARAMETRIC_PRIMITIVES_V1: Readonly<Record<ParametricPrimitiveSlugV1, ParametricPrimitiveDefV1>> =
	Object.freeze({
		quad_card: defPrimitive({
			slug: 'quad_card',
			category: 'card',
			baseShape: 'quad',
			triFormula: 'doubleSided ? 4 : 2',
			defaultParams: Object.freeze({ width: 1, height: 1, doubleSided: false }),
			cullingRules: Object.freeze([] as readonly CullingRuleV1[]),
			uvStrategy: 'alpha_card',
			description: 'Flat quad or alpha-cutout card for leaves, ears, grilles, mirrors, spoilers, and antennae.'
		}),
		crossed_cards: defPrimitive({
			slug: 'crossed_cards',
			category: 'card',
			baseShape: 'x_plane',
			triFormula: 'doubleSided ? 8 : 4',
			defaultParams: Object.freeze({ width: 1.4, height: 1.4, doubleSided: true }),
			cullingRules: Object.freeze([] as readonly CullingRuleV1[]),
			uvStrategy: 'alpha_card',
			description: 'Two orthogonal quads rotated 90 degrees around Y for canopies, bushes, and fluffy tails.'
		}),
		tapered_prism: defPrimitive({
			slug: 'tapered_prism',
			category: 'trunk',
			baseShape: 'prism',
			triFormula: '2*n + (cull_bottom_cap ? 0 : n-2) + (cull_top_cap ? 0 : n-2)',
			defaultParams: Object.freeze({ n: 4, r0: 0.25, r1: 0.12, height: 2 }),
			cullingRules: Object.freeze(['cull_bottom_cap', 'cull_top_cap'] as const),
			uvStrategy: 'cylindrical_strip',
			description: 'Tapered frustum/open cylinder (n-gon fan caps) for trunks, branches, legs, necks, and snouts.'
		}),
		deformed_box: defPrimitive({
			slug: 'deformed_box',
			category: 'hull',
			baseShape: 'box',
			triFormula: '(cull_underside || cull_bottom_cap) ? 10 : 12',
			defaultParams: Object.freeze({ width: 1, height: 1, depth: 1, taperX: 0.85, taperZ: 0.85 }),
			cullingRules: Object.freeze(['cull_bottom_cap', 'cull_underside'] as const),
			uvStrategy: 'box_atlas',
			description: 'Tapered box scaled by y-taper for cabins, chassis blocks, crates, and animal torsos.'
		}),
		lofted_tube: defPrimitive({
			slug: 'lofted_tube',
			category: 'hull',
			baseShape: 'loft',
			triFormula: '2*n*(k-1) + (cull_start_cap ? 0 : n-2) + (cull_end_cap ? 0 : n-2)',
			defaultParams: Object.freeze({ n: 4, k: 5, radiusX: 0.5, radiusY: 0.4, length: 2, taperEnd: 0.75 }),
			cullingRules: Object.freeze(['cull_start_cap', 'cull_end_cap', 'cull_underside'] as const),
			uvStrategy: 'planar_view',
			description: 'Cross-section ring swept across k stations along Z for vehicle silhouettes, spines, and heads.'
		}),
		wheel_disc: defPrimitive({
			slug: 'wheel_disc',
			category: 'wheel',
			baseShape: 'wheel',
			triFormula: 'flatDisc ? 2*n : (2*n + (cull_inner_cap ? n : 2*n))',
			defaultParams: Object.freeze({ n: 6, radius: 0.35, width: 0.22, flatDisc: false }),
			cullingRules: Object.freeze(['cull_inner_cap'] as const),
			uvStrategy: 'planar_view',
			description: 'Hub-fan polar wheel/cylinder (4n capped, 3n inner-cap culled, 2n double-sided flat disc).'
		}),
		wedge_ramp: defPrimitive({
			slug: 'wedge_ramp',
			category: 'architecture',
			baseShape: 'wedge',
			triFormula: '(cull_underside || cull_bottom_cap) ? 6 : 8',
			defaultParams: Object.freeze({ width: 1.2, height: 0.8, depth: 2.0 }),
			cullingRules: Object.freeze(['cull_bottom_cap', 'cull_underside'] as const),
			uvStrategy: 'box_atlas',
			description: 'Triangular prism ramp/curb/roof wedge (8 tris closed, 6 tris with bottom culled).'
		}),
		icosphere_low: defPrimitive({
			slug: 'icosphere_low',
			category: 'foliage',
			baseShape: 'icosphere',
			triFormula: '20 * 4^subdivisions',
			defaultParams: Object.freeze({ subdivisions: 0, radius: 0.9 }),
			cullingRules: Object.freeze([] as readonly CullingRuleV1[]),
			uvStrategy: 'planar_view',
			description: 'Low-poly geodesic icosahedron canopy, boulder, cloud, or bush (20/80/320 tris).'
		}),
		lathe_revolve: defPrimitive({
			slug: 'lathe_revolve',
			category: 'hull',
			baseShape: 'lathe',
			triFormula: '2*n*(k-1) + (cull_start_cap ? 0 : n-2) + (cull_end_cap ? 0 : n-2)',
			defaultParams: Object.freeze({ n: 6, k: 4, r0: 0.35, rMid: 0.18, r1: 0.3, height: 1.6 }),
			cullingRules: Object.freeze(['cull_start_cap', 'cull_end_cap'] as const),
			uvStrategy: 'cylindrical_strip',
			description: 'Waisted revolved profile (lamps, bottles, bollards, pillars) with exact closed-form ring count.'
		}),
		arch_ring: defPrimitive({
			slug: 'arch_ring',
			category: 'architecture',
			baseShape: 'arch',
			triFormula: '8*segments + (arcDeg < 360 ? ((cull_start_cap ? 0 : 2) + (cull_end_cap ? 0 : 2)) : 0)',
			defaultParams: Object.freeze({ segments: 8, radius: 1.5, tubeWidth: 0.3, tubeHeight: 0.35, arcDeg: 180 }),
			cullingRules: Object.freeze(['cull_start_cap', 'cull_end_cap'] as const),
			uvStrategy: 'cylindrical_strip',
			description: 'Swept rectangular arch/portal/wheel-arch ring across arcDeg (default 180-deg half arch).'
		})
	});

/** Parse and validate primitive-specific parameters (fail closed). */
export function parsePrimitiveParamsV1(
	slug: ParametricPrimitiveSlugV1,
	rawParams: Record<string, unknown> = {}
): Record<string, number | boolean> {
	switch (slug) {
		case 'quad_card':
			return quadCardParamsSchema.parse(rawParams);
		case 'crossed_cards':
			return crossedCardsParamsSchema.parse(rawParams);
		case 'tapered_prism':
			return taperedPrismParamsSchema.parse(rawParams);
		case 'deformed_box':
			return deformedBoxParamsSchema.parse(rawParams);
		case 'lofted_tube':
			return loftedTubeParamsSchema.parse(rawParams);
		case 'wheel_disc':
			return wheelDiscParamsSchema.parse(rawParams);
		case 'wedge_ramp':
			return wedgeRampParamsSchema.parse(rawParams);
		case 'icosphere_low':
			return icosphereLowParamsSchema.parse(rawParams);
		case 'lathe_revolve':
			return latheRevolveParamsSchema.parse(rawParams);
		case 'arch_ring':
			return archRingParamsSchema.parse(rawParams);
	}
}

/**
 * Exact closed-form triangle count matching both the blueprint specification and the emitted
 * Blender 5.0.1 `bmesh` builder (`actual_tris === estimated_tris`).
 */
export function computePrimitiveTrianglesV1(
	slug: ParametricPrimitiveSlugV1,
	rawParams: Record<string, unknown> = {},
	cullingRules: readonly CullingRuleV1[] = []
): number {
	const cull = new Set(cullingRules);
	switch (slug) {
		case 'quad_card': {
			const p = quadCardParamsSchema.parse(rawParams);
			return p.doubleSided ? 4 : 2;
		}
		case 'crossed_cards': {
			const p = crossedCardsParamsSchema.parse(rawParams);
			return p.doubleSided ? 8 : 4;
		}
		case 'tapered_prism': {
			const p = taperedPrismParamsSchema.parse(rawParams);
			const sides = 2 * p.n;
			const bottomCap = cull.has('cull_bottom_cap') ? 0 : p.n - 2;
			const topCap = cull.has('cull_top_cap') ? 0 : p.n - 2;
			return sides + bottomCap + topCap;
		}
		case 'deformed_box': {
			deformedBoxParamsSchema.parse(rawParams);
			return cull.has('cull_bottom_cap') || cull.has('cull_underside') ? 10 : 12;
		}
		case 'lofted_tube': {
			const p = loftedTubeParamsSchema.parse(rawParams);
			const shell = 2 * p.n * (p.k - 1);
			const startCap = cull.has('cull_start_cap') ? 0 : p.n - 2;
			const endCap = cull.has('cull_end_cap') ? 0 : p.n - 2;
			return shell + startCap + endCap;
		}
		case 'wheel_disc': {
			const p = wheelDiscParamsSchema.parse(rawParams);
			if (p.flatDisc) return 2 * p.n;
			return cull.has('cull_inner_cap') ? 3 * p.n : 4 * p.n;
		}
		case 'wedge_ramp': {
			wedgeRampParamsSchema.parse(rawParams);
			return cull.has('cull_bottom_cap') || cull.has('cull_underside') ? 6 : 8;
		}
		case 'icosphere_low': {
			const p = icosphereLowParamsSchema.parse(rawParams);
			return 20 * 4 ** p.subdivisions;
		}
		case 'lathe_revolve': {
			const p = latheRevolveParamsSchema.parse(rawParams);
			const shell = 2 * p.n * (p.k - 1);
			const startCap = cull.has('cull_start_cap') ? 0 : p.n - 2;
			const endCap = cull.has('cull_end_cap') ? 0 : p.n - 2;
			return shell + startCap + endCap;
		}
		case 'arch_ring': {
			const p = archRingParamsSchema.parse(rawParams);
			const shell = 8 * p.segments;
			if (p.arcDeg >= 360) return shell;
			const startCap = cull.has('cull_start_cap') ? 0 : 2;
			const endCap = cull.has('cull_end_cap') ? 0 : 2;
			return shell + startCap + endCap;
		}
	}
}

export const assetPartV1Schema = z
	.object({
		partId: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/i),
		label: z.string().trim().min(1).max(80),
		primitiveSlug: z.enum(PARAMETRIC_PRIMITIVE_SLUGS_V1),
		params: z.record(z.string(), z.union([z.number().finite(), z.boolean()])).default({}),
		cullingRules: z.array(z.enum(CULLING_RULES_V1)).default([]),
		position: vec3Schema.default([0, 0, 0] as [number, number, number]),
		rotationDeg: vec3Schema.default([0, 0, 0] as [number, number, number]),
		boundsSize: positiveVec3Schema.default([1, 1, 1] as [number, number, number]),
		materialKey: z.enum(SCENE_MATERIAL_KEYS_V1).default('ivory'),
		colorHex: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
		focalSilhouette: z.boolean().default(false),
		jointPivot: z
			.object({
				name: z.string().trim().min(1).max(48),
				origin: vec3Schema
			})
			.strict()
			.optional(),
		/** Descriptive metadata only — not a rigid-body simulation weight. */
		massKg: z.number().finite().min(0).max(50_000).optional()
	})
	.strict();

export type AssetPartV1 = z.infer<typeof assetPartV1Schema>;

export const assetBlueprintV1Schema = z
	.object({
		name: z.string().trim().min(1).max(80).regex(/^[a-z0-9][a-z0-9._-]*$/i),
		domain: z.enum(ASSET_DOMAINS_V1),
		worldEnvId: z.enum(WORLD_SCENE_ENVIRONMENT_IDS_V1).optional(),
		triBudget: z.number().int().positive().max(20_000),
		tags: z.array(z.string().trim().min(1).max(40)).max(24).default([]),
		authority: z.literal('GENERATED_ILLUSTRATIVE_BLOCKOUT').default('GENERATED_ILLUSTRATIVE_BLOCKOUT'),
		parts: z.array(assetPartV1Schema).min(1).max(128)
	})
	.strict();

export type AssetBlueprintInputV1 = z.input<typeof assetBlueprintV1Schema>;
export type AssetBlueprintV1 = z.infer<typeof assetBlueprintV1Schema>;

export interface CompiledAssetBlueprintV1 {
	readonly revision: typeof ASSET_FACTORY_REVISION_V1;
	readonly blueprint: AssetBlueprintV1;
	readonly blueprintHash: string;
	readonly partTriangles: Readonly<Record<string, number>>;
	readonly estimatedTris: number;
	readonly focalTris: number;
	readonly focalShare: number;
	readonly budgetRemaining: number;
	readonly warnings: readonly string[];
	readonly bsp: BspCacheBudgetReportV1;
	readonly jointPivots: readonly { readonly partId: string; readonly name: string; readonly origin: readonly [number, number, number] }[];
}

export function estimateAssetBlueprintTrianglesV1(raw: AssetBlueprintInputV1): {
	totalTris: number;
	focalTris: number;
	partTriangles: Record<string, number>;
} {
	const bp = assetBlueprintV1Schema.parse(raw);
	let totalTris = 0;
	let focalTris = 0;
	const partTriangles: Record<string, number> = {};
	for (const part of bp.parts) {
		const tris = computePrimitiveTrianglesV1(part.primitiveSlug, part.params, part.cullingRules);
		partTriangles[part.partId] = tris;
		totalTris += tris;
		if (part.focalSilhouette) focalTris += tris;
	}
	return { totalTris, focalTris, partTriangles };
}

/**
 * Validate and compile a parametric asset blueprint.
 * Fails closed on duplicate part IDs, invalid primitive parameters, or `estimatedTris > triBudget`.
 */
export function compileAssetBlueprintV1(raw: AssetBlueprintInputV1): CompiledAssetBlueprintV1 {
	const blueprint = assetBlueprintV1Schema.parse(raw);
	const seen = new Set<string>();
	const partTriangles: Record<string, number> = {};
	let estimatedTris = 0;
	let focalTris = 0;
	const jointPivots: { partId: string; name: string; origin: readonly [number, number, number] }[] = [];

	const normalizedParts = blueprint.parts.map((part) => {
		if (seen.has(part.partId)) {
			throw new Error(`ASSET_DUPLICATE_PART_ID:${part.partId}`);
		}
		seen.add(part.partId);
		const parsedParams = parsePrimitiveParamsV1(part.primitiveSlug, part.params);
		const tris = computePrimitiveTrianglesV1(part.primitiveSlug, parsedParams, part.cullingRules);
		partTriangles[part.partId] = tris;
		estimatedTris += tris;
		if (part.focalSilhouette) focalTris += tris;
		if (part.jointPivot) {
			jointPivots.push({
				partId: part.partId,
				name: part.jointPivot.name,
				origin: part.jointPivot.origin
			});
		}
		return { ...part, params: parsedParams };
	});

	if (estimatedTris > blueprint.triBudget) {
		throw new RangeError(
			`ASSET_TRI_BUDGET_EXCEEDED:${blueprint.name}:estimated=${estimatedTris}>budget=${blueprint.triBudget}`
		);
	}

	const focalShare = estimatedTris > 0 ? focalTris / estimatedTris : 0;
	const warnings: string[] = [];
	if (focalShare < 0.4 || focalShare > 0.5) {
		warnings.push(
			`FOCAL_SILHOUETTE_SHARE_OUTSIDE_TARGET:${(focalShare * 100).toFixed(1)}% (target 40.0%-50.0%)`
		);
	}

	const canonical = { ...blueprint, parts: normalizedParts };
	const blueprintHash = sha256HexSync(JSON.stringify(canonical));
	const bspTree = buildBspFromCenteredBoxesV1(
		normalizedParts.map((part) => ({
			id: part.partId,
			position: part.position,
			size: part.boundsSize,
			illustrative: true,
			massKg: part.massKg
		}))
	);

	return Object.freeze({
		revision: ASSET_FACTORY_REVISION_V1,
		blueprint: canonical,
		blueprintHash,
		partTriangles: Object.freeze(partTriangles),
		estimatedTris,
		focalTris,
		focalShare,
		budgetRemaining: blueprint.triBudget - estimatedTris,
		warnings: Object.freeze(warnings),
		bsp: inspectBspCacheBudgetV1(bspTree),
		jointPivots: Object.freeze(jointPivots)
	});
}

/** Starter blueprints covering tree (28-60 tris), car (90-180 tris), and animal (120-240 tris). */
export const STARTER_ASSET_BLUEPRINTS_V1: Readonly<Record<'oak_tree_ultra_low' | 'sedan_140t' | 'fox_low_poly', AssetBlueprintV1>> =
	Object.freeze({
		oak_tree_ultra_low: assetBlueprintV1Schema.parse({
			name: 'oak_tree_ultra_low',
			domain: 'tree',
			worldEnvId: 'street_intersection',
			triBudget: 48,
			tags: ['tree', 'oak', 'alpha-card', 'foliage', 'low-poly'],
			parts: [
				{
					partId: 'trunk',
					label: 'Open Tapered Trunk',
					primitiveSlug: 'tapered_prism',
					params: { n: 5, r0: 0.3, r1: 0.16, height: 2.4 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [0, 0, 0],
					boundsSize: [0.6, 2.4, 0.6],
					materialKey: 'dark-leather',
					colorHex: '#6b4e37',
					focalSilhouette: true,
					jointPivot: { name: 'root', origin: [0, 0, 0] },
					massKg: 420
				},
				{
					partId: 'branch_l',
					label: 'Primary Left Branch',
					primitiveSlug: 'tapered_prism',
					params: { n: 4, r0: 0.14, r1: 0.06, height: 1.1 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [-0.25, 1.9, 0],
					rotationDeg: [0, 0, 38],
					boundsSize: [0.9, 1.0, 0.4],
					materialKey: 'dark-leather',
					colorHex: '#5e432e',
					focalSilhouette: true,
					jointPivot: { name: 'branch_l', origin: [-0.12, 1.9, 0] }
				},
				{
					partId: 'branch_r',
					label: 'Primary Right Branch',
					primitiveSlug: 'tapered_prism',
					params: { n: 4, r0: 0.13, r1: 0.06, height: 1.0 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [0.24, 1.85, 0.08],
					rotationDeg: [8, 0, -34],
					boundsSize: [0.85, 0.95, 0.4],
					materialKey: 'dark-leather',
					colorHex: '#5e432e',
					focalSilhouette: false,
					jointPivot: { name: 'branch_r', origin: [0.12, 1.85, 0.05] }
				},
				{
					partId: 'canopy_lower',
					label: 'Lower Canopy Crossed Alpha Cards',
					primitiveSlug: 'crossed_cards',
					params: { width: 2.3, height: 1.4, doubleSided: true },
					cullingRules: [],
					position: [0, 2.35, 0],
					boundsSize: [2.3, 1.4, 2.3],
					materialKey: 'ivory',
					colorHex: '#5c8c4a',
					focalSilhouette: false
				},
				{
					partId: 'canopy_upper',
					label: 'Upper Canopy Crossed Alpha Cards',
					primitiveSlug: 'crossed_cards',
					params: { width: 1.65, height: 1.1, doubleSided: true },
					cullingRules: [],
					position: [0, 3.0, 0],
					rotationDeg: [0, 45, 0],
					boundsSize: [1.65, 1.1, 1.65],
					materialKey: 'ivory',
					colorHex: '#73a35a',
					focalSilhouette: false
				}
			]
		}),
		sedan_140t: assetBlueprintV1Schema.parse({
			name: 'sedan_140t',
			domain: 'car',
			worldEnvId: 'gas_station',
			triBudget: 140,
			tags: ['car', 'sedan', 'vehicle', 'silhouette', 'low-poly'],
			parts: [
				{
					partId: 'body_hull',
					label: 'Lofted Body Silhouette',
					primitiveSlug: 'lofted_tube',
					params: { n: 4, k: 7, radiusX: 0.92, radiusY: 0.4, length: 4.3, taperEnd: 0.88 },
					cullingRules: ['cull_start_cap', 'cull_end_cap', 'cull_underside'],
					position: [0, 0.72, 0],
					boundsSize: [1.84, 0.8, 4.3],
					materialKey: 'steel',
					colorHex: '#b83d32',
					focalSilhouette: true,
					massKg: 980
				},
				{
					partId: 'cabin_roof',
					label: 'Tapered Cabin & Roofline',
					primitiveSlug: 'deformed_box',
					params: { width: 1.56, height: 0.62, depth: 2.15, taperX: 0.82, taperZ: 0.76 },
					cullingRules: ['cull_bottom_cap'],
					position: [0, 1.06, -0.15],
					boundsSize: [1.56, 0.62, 2.15],
					materialKey: 'steel',
					colorHex: '#9f332a',
					focalSilhouette: true,
					massKg: 260
				},
				{
					partId: 'wheel_fl',
					label: 'Front Left Wheel',
					primitiveSlug: 'wheel_disc',
					params: { n: 6, radius: 0.34, width: 0.22, flatDisc: false },
					cullingRules: ['cull_inner_cap'],
					position: [-0.9, 0.34, 1.32],
					boundsSize: [0.22, 0.68, 0.68],
					materialKey: 'dark-leather',
					colorHex: '#252320',
					jointPivot: { name: 'axle_fl', origin: [-0.9, 0.34, 1.32] },
					massKg: 18
				},
				{
					partId: 'wheel_fr',
					label: 'Front Right Wheel',
					primitiveSlug: 'wheel_disc',
					params: { n: 6, radius: 0.34, width: 0.22, flatDisc: false },
					cullingRules: ['cull_inner_cap'],
					position: [0.9, 0.34, 1.32],
					rotationDeg: [0, 180, 0],
					boundsSize: [0.22, 0.68, 0.68],
					materialKey: 'dark-leather',
					colorHex: '#252320',
					jointPivot: { name: 'axle_fr', origin: [0.9, 0.34, 1.32] },
					massKg: 18
				},
				{
					partId: 'wheel_rl',
					label: 'Rear Left Wheel',
					primitiveSlug: 'wheel_disc',
					params: { n: 6, radius: 0.34, width: 0.22, flatDisc: false },
					cullingRules: ['cull_inner_cap'],
					position: [-0.9, 0.34, -1.32],
					boundsSize: [0.22, 0.68, 0.68],
					materialKey: 'dark-leather',
					colorHex: '#252320',
					jointPivot: { name: 'axle_rl', origin: [-0.9, 0.34, -1.32] },
					massKg: 18
				},
				{
					partId: 'wheel_rr',
					label: 'Rear Right Wheel',
					primitiveSlug: 'wheel_disc',
					params: { n: 6, radius: 0.34, width: 0.22, flatDisc: false },
					cullingRules: ['cull_inner_cap'],
					position: [0.9, 0.34, -1.32],
					rotationDeg: [0, 180, 0],
					boundsSize: [0.22, 0.68, 0.68],
					materialKey: 'dark-leather',
					colorHex: '#252320',
					jointPivot: { name: 'axle_rr', origin: [0.9, 0.34, -1.32] },
					massKg: 18
				},
				{
					partId: 'mirror_l',
					label: 'Left Mirror Alpha Card',
					primitiveSlug: 'quad_card',
					params: { width: 0.18, height: 0.12, doubleSided: false },
					cullingRules: [],
					position: [-0.96, 1.12, 0.65],
					boundsSize: [0.18, 0.12, 0.04],
					materialKey: 'steel',
					colorHex: '#33312e'
				},
				{
					partId: 'mirror_r',
					label: 'Right Mirror Alpha Card',
					primitiveSlug: 'quad_card',
					params: { width: 0.18, height: 0.12, doubleSided: false },
					cullingRules: [],
					position: [0.96, 1.12, 0.65],
					boundsSize: [0.18, 0.12, 0.04],
					materialKey: 'steel',
					colorHex: '#33312e'
				},
				{
					partId: 'grille_card',
					label: 'Headlight & Grille Card',
					primitiveSlug: 'quad_card',
					params: { width: 1.5, height: 0.36, doubleSided: false },
					cullingRules: [],
					position: [0, 0.66, 2.18],
					boundsSize: [1.5, 0.36, 0.04],
					materialKey: 'ivory',
					colorHex: '#d8d3c6'
				}
			]
		}),
		fox_low_poly: assetBlueprintV1Schema.parse({
			name: 'fox_low_poly',
			domain: 'animal',
			worldEnvId: 'courtyard',
			triBudget: 160,
			tags: ['animal', 'fox', 'quadruped', 'alpha-card', 'low-poly'],
			parts: [
				{
					partId: 'head',
					label: 'Focal Sculpted Head',
					primitiveSlug: 'lofted_tube',
					params: { n: 6, k: 5, radiusX: 0.18, radiusY: 0.16, length: 0.34, taperEnd: 0.58 },
					cullingRules: ['cull_start_cap', 'cull_end_cap'],
					position: [0, 0.66, 0.44],
					boundsSize: [0.36, 0.32, 0.34],
					materialKey: 'evidence-gold',
					colorHex: '#c8662c',
					focalSilhouette: true,
					jointPivot: { name: 'neck', origin: [0, 0.6, 0.3] },
					massKg: 1.2
				},
				{
					partId: 'snout',
					label: 'Tapered Snout Prism',
					primitiveSlug: 'tapered_prism',
					params: { n: 4, r0: 0.1, r1: 0.035, height: 0.24 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [0, 0.63, 0.58],
					rotationDeg: [90, 0, 0],
					boundsSize: [0.2, 0.18, 0.24],
					materialKey: 'ivory',
					colorHex: '#f1ead8',
					focalSilhouette: true
				},
				{
					partId: 'torso',
					label: 'Lofted Torso Spine',
					primitiveSlug: 'lofted_tube',
					params: { n: 5, k: 4, radiusX: 0.17, radiusY: 0.16, length: 0.68, taperEnd: 0.82 },
					cullingRules: ['cull_start_cap', 'cull_end_cap'],
					position: [0, 0.48, 0],
					boundsSize: [0.34, 0.32, 0.68],
					materialKey: 'evidence-gold',
					colorHex: '#bd5c24',
					massKg: 4.5
				},
				{
					partId: 'leg_fl',
					label: 'Front Left Leg',
					primitiveSlug: 'tapered_prism',
					params: { n: 3, r0: 0.055, r1: 0.03, height: 0.44 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [-0.11, 0, 0.22],
					boundsSize: [0.11, 0.44, 0.11],
					materialKey: 'dark-leather',
					colorHex: '#35261c',
					jointPivot: { name: 'shoulder_l', origin: [-0.11, 0.44, 0.22] }
				},
				{
					partId: 'leg_fr',
					label: 'Front Right Leg',
					primitiveSlug: 'tapered_prism',
					params: { n: 3, r0: 0.055, r1: 0.03, height: 0.44 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [0.11, 0, 0.22],
					boundsSize: [0.11, 0.44, 0.11],
					materialKey: 'dark-leather',
					colorHex: '#35261c',
					jointPivot: { name: 'shoulder_r', origin: [0.11, 0.44, 0.22] }
				},
				{
					partId: 'leg_rl',
					label: 'Rear Left Leg',
					primitiveSlug: 'tapered_prism',
					params: { n: 3, r0: 0.06, r1: 0.032, height: 0.44 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [-0.11, 0, -0.22],
					boundsSize: [0.12, 0.44, 0.12],
					materialKey: 'dark-leather',
					colorHex: '#35261c',
					jointPivot: { name: 'hip_l', origin: [-0.11, 0.44, -0.22] }
				},
				{
					partId: 'leg_rr',
					label: 'Rear Right Leg',
					primitiveSlug: 'tapered_prism',
					params: { n: 3, r0: 0.06, r1: 0.032, height: 0.44 },
					cullingRules: ['cull_bottom_cap', 'cull_top_cap'],
					position: [0.11, 0, -0.22],
					boundsSize: [0.12, 0.44, 0.12],
					materialKey: 'dark-leather',
					colorHex: '#35261c',
					jointPivot: { name: 'hip_r', origin: [0.11, 0.44, -0.22] }
				},
				{
					partId: 'ear_l',
					label: 'Left Ear Alpha Card',
					primitiveSlug: 'quad_card',
					params: { width: 0.11, height: 0.16, doubleSided: true },
					cullingRules: [],
					position: [-0.1, 0.84, 0.4],
					rotationDeg: [0, 0, 14],
					boundsSize: [0.11, 0.16, 0.04],
					materialKey: 'evidence-gold',
					colorHex: '#c8662c'
				},
				{
					partId: 'ear_r',
					label: 'Right Ear Alpha Card',
					primitiveSlug: 'quad_card',
					params: { width: 0.11, height: 0.16, doubleSided: true },
					cullingRules: [],
					position: [0.1, 0.84, 0.4],
					rotationDeg: [0, 0, -14],
					boundsSize: [0.11, 0.16, 0.04],
					materialKey: 'evidence-gold',
					colorHex: '#c8662c'
				},
				{
					partId: 'tail',
					label: 'Fluffy Tail Crossed Alpha Cards',
					primitiveSlug: 'crossed_cards',
					params: { width: 0.24, height: 0.56, doubleSided: true },
					cullingRules: [],
					position: [0, 0.46, -0.52],
					rotationDeg: [-62, 0, 0],
					boundsSize: [0.24, 0.34, 0.52],
					materialKey: 'evidence-gold',
					colorHex: '#d97836',
					jointPivot: { name: 'tail_base', origin: [0, 0.48, -0.34] }
				}
			]
		})
	});

/** Build the strict LLM generation prompt contract using retrieved primitives & closest blueprint. */
export function buildProceduralAssetFactoryPromptV1(opts: {
	domain: AssetDomainV1;
	triBudget: number;
	primitives?: readonly ParametricPrimitiveDefV1[];
	exampleBlueprint?: AssetBlueprintV1;
	targetRuntime?: 'blender_bpy' | 'threejs';
}): string {
	if (!Number.isInteger(opts.triBudget) || opts.triBudget <= 0) {
		throw new RangeError('ASSET_TRI_BUDGET_INVALID');
	}
	const primitives = opts.primitives ?? Object.values(PARAMETRIC_PRIMITIVES_V1);
	const example =
		opts.exampleBlueprint ??
		Object.values(STARTER_ASSET_BLUEPRINTS_V1).find((b) => b.domain === opts.domain) ??
		STARTER_ASSET_BLUEPRINTS_V1.oak_tree_ultra_low;
	const runtimeLabel = opts.targetRuntime === 'threejs' ? 'Three.js' : 'Blender `bpy` (5.0.1)';

	return [
		'You are a low-poly procedural asset factory generator.',
		'',
		'# Inputs',
		`- Target domain: ${opts.domain}`,
		`- Hard triangle budget: ${opts.triBudget} tris (output MUST fail validation if total_tris > ${opts.triBudget})`,
		`- Retrieved primitives from PostgreSQL: ${JSON.stringify(primitives)}`,
		`- Closest blueprint example: ${JSON.stringify(example)}`,
		'',
		'# Rules',
		'1. Only compose meshes from the retrieved base primitives.',
		'2. Apply culling rules immediately (no hidden internal faces, no ground-facing bottom caps).',
		'3. Allocate 40-50% of the triangle budget to the primary focal silhouette (e.g., animal head, car roofline/cabin, tree trunk fork).',
		'4. Use alpha-cutout flat cards (T=2 or T=4) for thin details (leaves, ears, spoilers, antennae, tails).',
		`5. Output two blocks: \`recipe.json\` (matching \`asset_blueprints.recipe\`, including computed \`estimatedTris\`) and executable ${runtimeLabel} code with \`assert total_tris <= ${opts.triBudget}\`.`
	].join('\n');
}

function hexToRgba(hex?: string): [number, number, number, number] {
	const clean = (hex ?? '#d8d3c6').replace('#', '');
	const r = parseInt(clean.slice(0, 2), 16) / 255;
	const g = parseInt(clean.slice(2, 4), 16) / 255;
	const b = parseInt(clean.slice(4, 6), 16) / 255;
	return [Number(r.toFixed(4)), Number(g.toFixed(4)), Number(b.toFixed(4)), 1.0];
}

/**
 * Emit a standalone headless Blender 5.0.1 Python script that constructs exact closed-form
 * `bmesh` geometry (no deprecated `Material.use_nodes`), creates joint pivot empties, asserts
 * `total_tris <= tri_budget` AND `total_tris == estimated_tris`, exports `.glb`, re-imports it
 * into a blank scene, and writes a JSON receipt.
 */
export function emitBlenderBpyScriptV1(
	compiled: CompiledAssetBlueprintV1,
	outDirRel = '.tmp/asset-factory-smoke',
	authoringInput?: SceneAssetAuthoringV1
): string {
	const authoring = authoringInput === undefined ? null : sceneAssetAuthoringV1Schema.parse(authoringInput);
	if (authoring) {
		const blueprintParts = new Map(compiled.blueprint.parts.map((part) => [part.partId, part]));
		if (authoring.parts.length !== blueprintParts.size) throw new Error('ASSET_AUTHORING_PART_COUNT_MISMATCH');
		for (const part of authoring.parts) {
			const blueprintPart = blueprintParts.get(part.partId);
			if (!blueprintPart) throw new Error(`ASSET_AUTHORING_PART_UNKNOWN:${part.partId}`);
			if (part.primitiveId !== blueprintPart.primitiveSlug) throw new Error(`ASSET_AUTHORING_PRIMITIVE_MISMATCH:${part.partId}`);
			const generatedColor = (blueprintPart.colorHex ?? '#d8d3c6').toLowerCase();
			if (part.colorHex !== generatedColor) throw new Error(`ASSET_AUTHORING_COLOR_MISMATCH:${part.partId}`);
		}
	}
	const payload = JSON.stringify(
		{
			name: compiled.blueprint.name,
			domain: compiled.blueprint.domain,
			tri_budget: compiled.blueprint.triBudget,
			estimated_tris: compiled.estimatedTris,
			blueprint_hash: compiled.blueprintHash,
			authority: compiled.blueprint.authority,
			scene_asset_authoring: authoring,
			parts: compiled.blueprint.parts.map((part) => ({
				part_id: part.partId,
				label: part.label,
				slug: part.primitiveSlug,
				params: part.params,
				culling_rules: part.cullingRules,
				position: part.position,
				rotation_deg: part.rotationDeg,
				color_rgba: hexToRgba(part.colorHex),
				expected_tris: compiled.partTriangles[part.partId],
				focal: part.focalSilhouette,
				joint_pivot: part.jointPivot ?? null,
				mass_kg: part.massKg ?? 0.0
			}))
		},
		null,
		2
	).replace(/true/g, 'True').replace(/false/g, 'False').replace(/null/g, 'None');

	return `"""Auto-generated Blender 5.0.1 low-poly asset factory script for '${compiled.blueprint.name}'.
Authority: ${compiled.blueprint.authority}
Blueprint SHA-256: ${compiled.blueprintHash}
"""
import json
import hashlib
import math
from pathlib import Path
import bmesh
import bpy

SPEC = ${payload}

OUT_DIR = Path(__file__).resolve().parents[2] / ${JSON.stringify(outDirRel)}
OUT_DIR.mkdir(parents=True, exist_ok=True)
GLB_PATH = OUT_DIR / f"{SPEC['name']}.glb"
RECEIPT_PATH = OUT_DIR / f"{SPEC['name']}.receipt.json"

bpy.ops.wm.read_factory_settings(use_empty=True)

asset_root = None
authoring_by_part = {}
if SPEC["scene_asset_authoring"] is not None:
    authoring_json = json.dumps(SPEC["scene_asset_authoring"], sort_keys=True, separators=(",", ":"))
    asset_root = bpy.data.objects.new("asset-root-" + SPEC["name"], None)
    bpy.context.collection.objects.link(asset_root)
    asset_root["atlas_scene_asset_authoring_v1"] = authoring_json
    asset_root["atlas_blueprint_hash_v1"] = SPEC["blueprint_hash"]
    authoring_by_part = {part["partId"]: part for part in SPEC["scene_asset_authoring"]["parts"]}

def build_quad(bm, uv_layer, width, height, double_sided, rotate_y=0.0):
    c, s = math.cos(rotate_y), math.sin(rotate_y)
    hw = width / 2.0
    pts = [(-hw, 0.0, 0.0), (hw, 0.0, 0.0), (hw, 0.0, height), (-hw, 0.0, height)]
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    verts = [bm.verts.new((x * c - y * s, x * s + y * c, z)) for (x, y, z) in pts]
    face = bm.faces.new(verts)
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    if double_sided:
        rev = [bm.verts.new((v.co.x, v.co.y, v.co.z)) for v in reversed(verts)]
        rface = bm.faces.new(rev)
        for loop, uv in zip(rface.loops, reversed(uvs)):
            loop[uv_layer].uv = uv

def build_part_bmesh(slug, params, cull):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    if slug == "quad_card":
        build_quad(bm, uv_layer, params["width"], params["height"], params.get("doubleSided", False), 0.0)
    elif slug == "crossed_cards":
        ds = params.get("doubleSided", True)
        build_quad(bm, uv_layer, params["width"], params["height"], ds, 0.0)
        build_quad(bm, uv_layer, params["width"], params["height"], ds, math.pi / 2.0)
    elif slug == "tapered_prism":
        n = int(params["n"])
        r0, r1, h = float(params["r0"]), float(params["r1"]), float(params["height"])
        bot = [bm.verts.new((r0 * math.cos(2 * math.pi * i / n), r0 * math.sin(2 * math.pi * i / n), 0.0)) for i in range(n)]
        top = [bm.verts.new((r1 * math.cos(2 * math.pi * i / n), r1 * math.sin(2 * math.pi * i / n), h)) for i in range(n)]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((bot[i], bot[j], top[j], top[i]))
        if "cull_bottom_cap" not in cull:
            bm.faces.new(list(reversed(bot)))
        if "cull_top_cap" not in cull:
            bm.faces.new(top)
    elif slug == "deformed_box":
        w, h, d = float(params["width"]) / 2.0, float(params["height"]), float(params["depth"]) / 2.0
        tx, tz = float(params["taperX"]), float(params["taperZ"])
        v = [
            bm.verts.new((-w, -d, 0.0)), bm.verts.new((w, -d, 0.0)), bm.verts.new((w, d, 0.0)), bm.verts.new((-w, d, 0.0)),
            bm.verts.new((-w * tx, -d * tz, h)), bm.verts.new((w * tx, -d * tz, h)), bm.verts.new((w * tx, d * tz, h)), bm.verts.new((-w * tx, d * tz, h)),
        ]
        if "cull_bottom_cap" not in cull and "cull_underside" not in cull:
            bm.faces.new((v[3], v[2], v[1], v[0]))
        bm.faces.new((v[4], v[5], v[6], v[7]))
        bm.faces.new((v[0], v[1], v[5], v[4]))
        bm.faces.new((v[1], v[2], v[6], v[5]))
        bm.faces.new((v[2], v[3], v[7], v[6]))
        bm.faces.new((v[3], v[0], v[4], v[7]))
    elif slug == "lofted_tube":
        n, k = int(params["n"]), int(params["k"])
        rx, ry, length, taper = float(params["radiusX"]), float(params["radiusY"]), float(params["length"]), float(params["taperEnd"])
        rings = []
        for s in range(k):
            t = s / float(k - 1)
            scale = 1.0 + (taper - 1.0) * t
            y_pos = (t - 0.5) * length
            rings.append([
                bm.verts.new((rx * scale * math.cos(2 * math.pi * i / n), y_pos, ry * scale * math.sin(2 * math.pi * i / n)))
                for i in range(n)
            ])
        for s in range(k - 1):
            r_a, r_b = rings[s], rings[s + 1]
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((r_a[i], r_a[j], r_b[j], r_b[i]))
        if "cull_start_cap" not in cull:
            bm.faces.new(list(reversed(rings[0])))
        if "cull_end_cap" not in cull:
            bm.faces.new(rings[-1])
    elif slug == "wheel_disc":
        n = int(params["n"])
        r, w = float(params["radius"]), float(params["width"]) / 2.0
        if params.get("flatDisc", False):
            ring = [bm.verts.new((0.0, r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n))) for i in range(n)]
            center = bm.verts.new((0.0, 0.0, 0.0))
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((center, ring[i], ring[j]))
            rev_ring = [bm.verts.new((v.co.x, v.co.y, v.co.z)) for v in ring]
            rev_center = bm.verts.new((0.0, 0.0, 0.0))
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((rev_center, rev_ring[j], rev_ring[i]))
        else:
            outer = [bm.verts.new((-w, r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n))) for i in range(n)]
            inner = [bm.verts.new((w, r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n))) for i in range(n)]
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((outer[i], outer[j], inner[j], inner[i]))
            c_out = bm.verts.new((-w, 0.0, 0.0))
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((c_out, outer[j], outer[i]))
            if "cull_inner_cap" not in cull:
                c_in = bm.verts.new((w, 0.0, 0.0))
                for i in range(n):
                    j = (i + 1) % n
                    bm.faces.new((c_in, inner[i], inner[j]))
    elif slug == "wedge_ramp":
        w, h, d = float(params["width"]) / 2.0, float(params["height"]), float(params["depth"]) / 2.0
        v = [
            bm.verts.new((-w, -d, 0.0)), bm.verts.new((w, -d, 0.0)),
            bm.verts.new((w, d, 0.0)), bm.verts.new((-w, d, 0.0)),
            bm.verts.new((-w, d, h)), bm.verts.new((w, d, h)),
        ]
        if "cull_bottom_cap" not in cull and "cull_underside" not in cull:
            bm.faces.new((v[3], v[2], v[1], v[0]))
        bm.faces.new((v[0], v[1], v[5], v[4]))  # sloped ramp face
        bm.faces.new((v[2], v[3], v[4], v[5]))  # vertical back face
        bm.faces.new((v[3], v[0], v[4]))        # left triangle
        bm.faces.new((v[1], v[2], v[5]))        # right triangle
    elif slug == "icosphere_low":
        bmesh.ops.create_icosphere(bm, subdivisions=int(params["subdivisions"]), radius=float(params["radius"]))
    elif slug == "lathe_revolve":
        n, k = int(params["n"]), int(params["k"])
        r0, rmid, r1, h = float(params["r0"]), float(params["rMid"]), float(params["r1"]), float(params["height"])
        rings = []
        for s in range(k):
            t = s / float(k - 1)
            r = (1 - t) * (1 - t) * r0 + 2 * (1 - t) * t * rmid + t * t * r1
            z_pos = t * h
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n), z_pos)) for i in range(n)])
        for s in range(k - 1):
            ra, rb = rings[s], rings[s + 1]
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((ra[i], ra[j], rb[j], rb[i]))
        if "cull_start_cap" not in cull:
            bm.faces.new(list(reversed(rings[0])))
        if "cull_end_cap" not in cull:
            bm.faces.new(rings[-1])
    elif slug == "arch_ring":
        segs = int(params["segments"])
        rad = float(params["radius"])
        hw = float(params["tubeWidth"]) / 2.0
        hh = float(params["tubeHeight"]) / 2.0
        arc = math.radians(float(params["arcDeg"]))
        closed = float(params["arcDeg"]) >= 360.0
        count = segs if closed else segs + 1
        rings = []
        for s in range(count):
            ang = (2 * math.pi * s / segs) if closed else (arc * s / segs)
            ca, sa = math.cos(ang), math.sin(ang)
            rings.append([
                bm.verts.new(((rad - hh) * ca, -hw, (rad - hh) * sa)),
                bm.verts.new(((rad + hh) * ca, -hw, (rad + hh) * sa)),
                bm.verts.new(((rad + hh) * ca,  hw, (rad + hh) * sa)),
                bm.verts.new(((rad - hh) * ca,  hw, (rad - hh) * sa)),
            ])
        for s in range(segs):
            ra = rings[s]
            rb = rings[(s + 1) % count]
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new((ra[i], ra[j], rb[j], rb[i]))
        if not closed:
            if "cull_start_cap" not in cull:
                bm.faces.new(list(reversed(rings[0])))
            if "cull_end_cap" not in cull:
                bm.faces.new(rings[-1])
    else:
        raise ValueError(f"Unknown primitive slug: {slug}")
    bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
    return bm

def build_alpha_cutout_image(name, rgba):
    size = 32
    img = bpy.data.images.new(name=f"alpha_card_{name}", width=size, height=size, alpha=True)
    pixels = []
    r, g, b, _ = rgba
    for y in range(size):
        ny = (y + 0.5) / size * 2.0 - 1.0
        for x in range(size):
            nx = (x + 0.5) / size * 2.0 - 1.0
            # Deterministic scalloped low-poly foliage/silhouette alpha cutout mask
            dist = math.sqrt(nx * nx * 1.15 + ny * ny)
            lobe = 0.86 + 0.12 * math.sin(math.atan2(ny, nx) * 5.0)
            a = 1.0 if dist <= lobe else 0.0
            pixels.extend([r, g, b, a])
    img.pixels[:] = pixels
    img.pack()
    return img

def make_material(name, rgba, is_alpha_card=False):
    mat = bpy.data.materials.new(name=name)
    # Avoid deprecated Material.use_nodes in Blender 5.x/6.x where node trees are built by default.
    mat.diffuse_color = rgba
    nt = getattr(mat, "node_tree", None)
    if nt is not None:
        bsdf = nt.nodes.get("Principled BSDF")
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = rgba
            bsdf.inputs["Roughness"].default_value = 0.85
            if is_alpha_card:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = build_alpha_cutout_image(name, rgba)
                thresh = nt.nodes.new("ShaderNodeMath")
                thresh.operation = "GREATER_THAN"
                thresh.inputs[1].default_value = 0.5
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
                nt.links.new(tex.outputs["Alpha"], thresh.inputs[0])
                nt.links.new(thresh.outputs["Value"], bsdf.inputs["Alpha"])
    return mat

total_tris = 0
part_counts = {}
for part in SPEC["parts"]:
    bm = build_part_bmesh(part["slug"], part["params"], set(part["culling_rules"]))
    tris = len(bm.faces)
    assert tris == part["expected_tris"], f"{part['part_id']}: actual {tris} != expected {part['expected_tris']}"
    mesh = bpy.data.meshes.new(part["part_id"])
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(part["part_id"], mesh)
    bpy.context.collection.objects.link(obj)
    if asset_root is not None:
        authored_part = authoring_by_part.get(part["part_id"])
        if authored_part is None or authored_part["primitiveId"] != part["slug"]:
            raise ValueError("Authoring descriptor does not bind generated part " + part["part_id"])
        obj.parent = asset_root
        obj["atlas_scene_asset_part_v1"] = json.dumps(authored_part, sort_keys=True, separators=(",", ":"))
        obj["atlas_primitive_params_v1"] = json.dumps(part["params"], sort_keys=True, separators=(",", ":"))
    # Convert Y-up (Three.js/recipe) -> Z-up (Blender)
    px, py, pz = part["position"]
    obj.location = (px, pz, py)
    rx, ry, rz = part["rotation_deg"]
    obj.rotation_euler = (math.radians(rx), math.radians(rz), math.radians(ry))
    obj.data.materials.append(
        make_material(
            f"mat_{part['part_id']}",
            tuple(part["color_rgba"]),
            is_alpha_card=part["slug"] in ("quad_card", "crossed_cards"),
        )
    )
    obj["blueprint_hash"] = SPEC["blueprint_hash"]
    obj["authority"] = SPEC["authority"]
    obj["physics_weight_kg"] = float(part["mass_kg"])
    obj["focal_silhouette"] = bool(part["focal"])
    part_counts[part["part_id"]] = tris
    total_tris += tris
    if part["joint_pivot"]:
        jp = bpy.data.objects.new(f"pivot_{part['joint_pivot']['name']}", None)
        ox, oy, oz = part["joint_pivot"]["origin"]
        jp.location = (ox, oz, oy)
        bpy.context.collection.objects.link(jp)

assert total_tris == SPEC["estimated_tris"], f"total_tris {total_tris} != estimated_tris {SPEC['estimated_tris']}"
assert total_tris <= SPEC["tri_budget"], f"total_tris {total_tris} exceeds budget {SPEC['tri_budget']}"

bpy.ops.export_scene.gltf(filepath=str(GLB_PATH), export_format="GLB", export_extras=True)

# Independent clean re-import verification
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB_PATH))
reimported_tris = sum(
    sum(len(poly.vertices) - 2 for poly in obj.data.polygons)
    for obj in bpy.context.scene.objects
    if obj.type == "MESH"
)
reimported_images = len(bpy.data.images)
reimported_uv_layers = sum(len(obj.data.uv_layers) for obj in bpy.context.scene.objects if obj.type == "MESH")
assert reimported_tris == total_tris, f"reimported {reimported_tris} != exported {total_tris}"
reimported_authoring_roots = [obj for obj in bpy.context.scene.objects if obj.get("atlas_scene_asset_authoring_v1") is not None]
reimported_authoring_parts = [obj for obj in bpy.context.scene.objects if obj.get("atlas_scene_asset_part_v1") is not None]
authoring_sha256 = None
if SPEC["scene_asset_authoring"] is not None:
    expected_authoring = json.dumps(SPEC["scene_asset_authoring"], sort_keys=True, separators=(",", ":"))
    assert len(reimported_authoring_roots) == 1, "authoring root extras did not round-trip"
    assert reimported_authoring_roots[0]["atlas_scene_asset_authoring_v1"] == expected_authoring, "authoring descriptor changed"
    assert len(reimported_authoring_parts) == len(SPEC["scene_asset_authoring"]["parts"]), "part extras count changed"
    reimported_parts = {obj["atlas_scene_asset_part_v1"] for obj in reimported_authoring_parts}
    expected_parts = {json.dumps(part, sort_keys=True, separators=(",", ":")) for part in SPEC["scene_asset_authoring"]["parts"]}
    assert reimported_parts == expected_parts, "per-part authoring extras changed"
    authoring_sha256 = hashlib.sha256(expected_authoring.encode("utf-8")).hexdigest()

receipt = {
    "schema": "atlas.asset-factory-blender-receipt.v1",
    "blender_version": bpy.app.version_string,
    "name": SPEC["name"],
    "domain": SPEC["domain"],
    "blueprint_hash": SPEC["blueprint_hash"],
    "tri_budget": SPEC["tri_budget"],
    "total_tris": total_tris,
    "reimported_tris": reimported_tris,
    "reimported_images": reimported_images,
    "reimported_uv_layers": reimported_uv_layers,
    "scene_authoring_sha256": authoring_sha256,
    "reimported_authoring_parts": len(reimported_authoring_parts),
    "glb_bytes": GLB_PATH.stat().st_size,
    "part_tris": part_counts,
    "pass": True,
}
RECEIPT_PATH.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
print(json.dumps(receipt))
`;
}

/** Emit a compact Three.js budget-asserting stub for an LLM or runtime consumer. */
export function emitThreeJsGeneratorSnippetV1(compiled: CompiledAssetBlueprintV1): string {
	return [
		`// Auto-generated Three.js factory snippet for '${compiled.blueprint.name}'`,
		`// Authority: ${compiled.blueprint.authority} | SHA-256: ${compiled.blueprintHash}`,
		`export const ASSET_TRI_BUDGET = ${compiled.blueprint.triBudget} as const;`,
		`export const ASSET_RECIPE = ${JSON.stringify(compiled.blueprint, null, 2)} as const;`,
		`export const ASSET_PART_TRIS = ${JSON.stringify(compiled.partTriangles)} as const;`,
		`const totalTris = Object.values(ASSET_PART_TRIS).reduce((a, b) => a + b, 0);`,
		`if (totalTris > ASSET_TRI_BUDGET) throw new RangeError(\`total_tris \${totalTris} > \${ASSET_TRI_BUDGET}\`);`
	].join('\n');
}
