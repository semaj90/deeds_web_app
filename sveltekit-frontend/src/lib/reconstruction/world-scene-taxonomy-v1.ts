/**
 * World Scene Environment Taxonomy & Composite Vehicle Prefab Builder (v1).
 *
 * Reuses existing canonical owners instead of duplicating schemas:
 *   - `ScenePrefabRegistryV1` / `createScenePrefabV1` (`scene-prefab-registry-v1.ts`)
 *   - `createGeometryRecipeV1` (`scene-object-registry-v1.ts`)
 *   - `buildProceduralTileV1` (`courtroom/n64/procedural-tiles-v1.ts`)
 *   - `buildBspFromCenteredBoxesV1` / `inspectBspCacheBudgetV1` (`spatial/bsp-tree-v1.ts`)
 *   - `PACKED_ASSET_BUDGET_BYTES_V1` (`splat/n64-tile-budget-cache-v1.ts`)
 *
 * Explicitly separates:
 *   - Composite semantic object ("car") vs its primitive parts ("2 wheels, 4 doors, 5 windows")
 *   - Procedural 4bpp tile texture metadata (`packedBytes`, cache tier) vs uncalibrated geometry
 *   - WGSL v1 (WebGPU compute/render) vs GLSL (WebGL2) — there is no "WGSL2" standard.
 */
import { z } from 'zod';
import { buildProceduralTileV1 } from '$lib/courtroom/n64/procedural-tiles-v1.js';
import {
	buildBspFromCenteredBoxesV1,
	inspectBspCacheBudgetV1,
	type BspCacheBudgetReportV1
} from '$lib/spatial/bsp-tree-v1.js';
import { PACKED_ASSET_BUDGET_BYTES_V1 } from '$lib/splat/n64-tile-budget-cache-v1.js';
import { createGeometryRecipeV1, type SceneGeometryRecipeV1 } from './scene-object-registry-v1.js';
import {
	createScenePrefabV1,
	type PrefabComponentV1,
	type ScenePrefabV1
} from './scene-prefab-registry-v1.js';

export const WORLD_SCENE_TAXONOMY_REVISION_V1 = 'atlas.world-scene-taxonomy/v1' as const;

export const WORLD_SCENE_ENVIRONMENT_IDS_V1 = [
	'street_intersection',
	'gas_station',
	'residential_interior',
	'courtyard',
	'courtroom',
	'beach_shore'
] as const;
export type WorldSceneEnvironmentIdV1 = (typeof WORLD_SCENE_ENVIRONMENT_IDS_V1)[number];

export interface WorldSceneEnvironmentV1 {
	readonly id: WorldSceneEnvironmentIdV1;
	readonly label: string;
	readonly conceptId: string;
	/** Canonical `pa:*` concept ID verified against `scene-ontology-catalog-v1.json`. */
	readonly ontologyConceptId: string;
	readonly defaultSkyColor: string;
	readonly defaultGroundColor: string;
	readonly categories: readonly ScenePrefabV1['category'][];
	readonly keywords: readonly string[];
	readonly tilePreset: {
		readonly pattern: 'speckle' | 'brick';
		readonly seed: number;
		readonly colors: readonly [number, number, number];
	};
	readonly authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT';
}

function defEnv<T extends WorldSceneEnvironmentV1>(entry: T): Readonly<T> {
	return Object.freeze(entry);
}

export const WORLD_SCENE_ENVIRONMENTS_V1: Readonly<Record<WorldSceneEnvironmentIdV1, WorldSceneEnvironmentV1>> =
	Object.freeze({
		street_intersection: defEnv({
			id: 'street_intersection',
			label: 'Street Intersection & Roundabout',
			conceptId: 'env.urban.intersection',
			ontologyConceptId: 'pa:space.outdoor-zone.intersection',
			defaultSkyColor: '#a9d3ee',
			defaultGroundColor: '#a8c98a',
			categories: ['building', 'vehicle', 'street_prop'] as const,
			keywords: ['street', 'road', 'intersection', 'crosswalk', 'roundabout', 'traffic', 'alley', 'sidewalk'] as const,
			tilePreset: { pattern: 'brick' as const, seed: 16742, colors: [12, 7, 8] as const },
			authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
		}),
		gas_station: defEnv({
			id: 'gas_station',
			label: 'Gas Station & Forecourt',
			conceptId: 'env.commercial.gas_station',
			ontologyConceptId: 'pa:space.outdoor-zone.parking-lot',
			defaultSkyColor: '#25324a',
			defaultGroundColor: '#5c6068',
			categories: ['building', 'vehicle', 'street_prop'] as const,
			keywords: ['gas station', 'fuel', 'pump', 'canopy', 'forecourt', 'service station'] as const,
			tilePreset: { pattern: 'speckle' as const, seed: 20481, colors: [6, 1, 8] as const },
			authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
		}),
		residential_interior: defEnv({
			id: 'residential_interior',
			label: 'Residential Interior Room',
			conceptId: 'env.interior.residential',
			ontologyConceptId: 'pa:space.building.house',
			defaultSkyColor: '#dfd7c8',
			defaultGroundColor: '#6f5c4a',
			categories: ['room', 'furniture_set'] as const,
			keywords: ['apartment', 'studio', 'bedroom', 'kitchen', 'living room', 'interior', 'hallway', 'house'] as const,
			tilePreset: { pattern: 'speckle' as const, seed: 30011, colors: [5, 4, 8] as const },
			authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
		}),
		courtyard: defEnv({
			id: 'courtyard',
			label: 'Public Courtyard & Plaza',
			conceptId: 'env.urban.courtyard',
			ontologyConceptId: 'pa:space.outdoor-zone.plaza',
			defaultSkyColor: '#b7dcf2',
			defaultGroundColor: '#b8b2a6',
			categories: ['building', 'street_prop'] as const,
			keywords: ['courtyard', 'plaza', 'park', 'fountain', 'bench', 'square', 'garden'] as const,
			tilePreset: { pattern: 'brick' as const, seed: 41009, colors: [6, 8, 4] as const },
			authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
		}),
		courtroom: defEnv({
			id: 'courtroom',
			label: 'Courtroom Chamber',
			conceptId: 'env.civic.courtroom',
			ontologyConceptId: 'pa:space.building.courthouse',
			defaultSkyColor: '#2a2622',
			defaultGroundColor: '#5a4636',
			categories: ['courtroom', 'furniture_set'] as const,
			keywords: ['courtroom', 'judge', 'bench', 'jury', 'witness stand', 'gallery'] as const,
			tilePreset: { pattern: 'brick' as const, seed: 50021, colors: [4, 5, 9] as const },
			authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
		}),
		beach_shore: defEnv({
			id: 'beach_shore',
			label: 'Coastal Beach & Shore',
			conceptId: 'env.coastal.beach',
			ontologyConceptId: 'pa:space.site.beach',
			defaultSkyColor: '#9ad0f0',
			defaultGroundColor: '#d9c598',
			categories: ['beach_cluster', 'street_prop'] as const,
			keywords: ['beach', 'shore', 'coast', 'pier', 'sand', 'ocean', 'curfew'] as const,
			tilePreset: { pattern: 'speckle' as const, seed: 60037, colors: [10, 8, 14] as const },
			authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
		})
	});

export function classifyWorldEnvironmentV1(prompt: string): WorldSceneEnvironmentV1 {
	const lower = String(prompt ?? '').toLowerCase();
	let best: WorldSceneEnvironmentV1 = WORLD_SCENE_ENVIRONMENTS_V1.street_intersection;
	let bestScore = 0;
	for (const env of Object.values(WORLD_SCENE_ENVIRONMENTS_V1)) {
		let score = 0;
		for (const kw of env.keywords) {
			if (lower.includes(kw)) score += kw.includes(' ') ? 3 : 1;
		}
		if (score > bestScore) {
			best = env;
			bestScore = score;
		}
	}
	return best;
}

export const carSpecV1Schema = z
	.object({
		id: z.string().trim().min(1).max(64).regex(/^[a-z0-9._-]+$/i).default('vehicle.car.custom.v1'),
		label: z.string().trim().min(1).max(120).default('Composite Vehicle Blockout'),
		style: z.enum(['sedan', 'coupe', 'van', 'motorcycle']).default('sedan'),
		wheels: z.number().int().min(2).max(6).default(4),
		doors: z.number().int().min(0).max(6).default(4),
		windows: z.number().int().min(0).max(8).default(5),
		materialKey: z.enum(['evidence-gold', 'brass', 'steel', 'dark-leather', 'ivory']).default('steel'),
		tileSeed: z.number().int().min(0).max(0xffff_ffff).default(20261),
		visualStyle: z.enum(['retro', 'balanced', 'detailed']).default('retro')
	})
	.strict();

export type CarSpecV1 = z.input<typeof carSpecV1Schema>;

export interface CompiledCarPrefabV1 {
	readonly spec: z.output<typeof carSpecV1Schema>;
	readonly prefab: ScenePrefabV1;
	readonly recipes: readonly SceneGeometryRecipeV1[];
	readonly texture: {
		readonly tileKey: string;
		readonly packedBytes: number;
		readonly shaderTarget: 'glsl-webgl2+wgsl-v1';
		readonly withinN64PackedBudget: boolean;
	};
	readonly bsp: BspCacheBudgetReportV1;
	readonly partCounts: {
		readonly wheels: number;
		readonly doors: number;
		readonly windows: number;
		readonly totalComponents: number;
	};
}

/**
 * Compile a single semantic vehicle prefab ("car") out of shared primitive recipes:
 * chassis + cabin (if doors/windows > 0 or non-motorcycle) + exact requested wheels, doors, windows.
 * Attaches a deterministic 4bpp procedural tile texture key and 64B-stride BSP cache report.
 */
export function buildCarPrefabV1(rawSpec: CarSpecV1 = {}): CompiledCarPrefabV1 {
	const spec = carSpecV1Schema.parse(rawSpec);
	const isBike = spec.style === 'motorcycle';
	const bodyW = isBike ? 0.65 : 1.9;
	const bodyH = spec.style === 'van' ? 1.1 : 0.72;
	const bodyL = isBike ? 2.15 : spec.style === 'van' ? 4.8 : spec.style === 'coupe' ? 4.1 : 4.4;
	const wheelR = isBike ? 0.32 : 0.36;
	const wheelW = isBike ? 0.16 : 0.24;
	const cabinH = spec.style === 'van' ? 1.0 : 0.62;
	const cabinL = spec.style === 'van' ? 3.5 : spec.style === 'coupe' ? 1.85 : 2.3;
	const hasCabin = !isBike || spec.doors > 0 || spec.windows > 0;

	const chassisRecipe = createGeometryRecipeV1({
		recipeId: `${spec.id}.chassis`,
		name: `${spec.label} Chassis`,
		primitiveKind: 'box',
		dimensions: { width: bodyW, height: bodyH, depth: bodyL },
		materialKey: spec.materialKey,
		detailLevel: spec.visualStyle
	});
	const cabinRecipe = createGeometryRecipeV1({
		recipeId: `${spec.id}.cabin`,
		name: `${spec.label} Cabin`,
		primitiveKind: 'box',
		dimensions: { width: bodyW * 0.9, height: cabinH, depth: cabinL },
		materialKey: spec.materialKey,
		detailLevel: spec.visualStyle
	});
	const wheelRecipe = createGeometryRecipeV1({
		recipeId: `${spec.id}.wheel`,
		name: `${spec.label} Wheel`,
		primitiveKind: 'cylinder',
		dimensions: { radius: wheelR, height: wheelW },
		materialKey: 'dark-leather',
		detailLevel: spec.visualStyle
	});
	const doorRecipe = createGeometryRecipeV1({
		recipeId: `${spec.id}.door`,
		name: `${spec.label} Door Panel`,
		primitiveKind: 'box',
		dimensions: { width: 0.08, height: bodyH * 0.92, depth: Math.min(1.15, (cabinL * 0.9) / Math.max(1, Math.ceil(spec.doors / 2))) },
		materialKey: spec.materialKey,
		detailLevel: spec.visualStyle
	});
	const windowRecipe = createGeometryRecipeV1({
		recipeId: `${spec.id}.window`,
		name: `${spec.label} Window Pane`,
		primitiveKind: 'box',
		dimensions: { width: 0.78, height: cabinH * 0.72, depth: 0.04 },
		materialKey: 'ivory',
		detailLevel: spec.visualStyle
	});

	const recipes: SceneGeometryRecipeV1[] = [chassisRecipe, wheelRecipe];
	if (hasCabin) recipes.push(cabinRecipe);
	if (spec.doors > 0) recipes.push(doorRecipe);
	if (spec.windows > 0) recipes.push(windowRecipe);

	const components: PrefabComponentV1[] = [];
	const bspBoxes: { id: string; position: [number, number, number]; size: [number, number, number]; massKg: number }[] = [];
	const qId: [number, number, number, number] = [0, 0, 0, 1];
	const qWheel: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

	const push = (
		componentId: string,
		name: string,
		conceptId: string,
		recipeId: string,
		position: [number, number, number],
		rotationXyzw: [number, number, number, number],
		size: [number, number, number],
		massKg: number,
		isInstanced: boolean,
		behaviorPolicy: PrefabComponentV1['behaviorPolicy'] = 'STATIC_COLLIDER'
	) => {
		components.push({
			componentId,
			name,
			conceptId,
			recipeId,
			relativeTransform: { position, rotationXyzw, scale: [1, 1, 1] },
			isInstanced,
			behaviorPolicy
		});
		bspBoxes.push({ id: componentId, position, size, massKg });
	};

	const chassisY = wheelR + bodyH / 2;
	push('chassis', 'Body Chassis', 'object.vehicle.chassis', chassisRecipe.recipeId, [0, chassisY, 0], qId, [bodyW, bodyH, bodyL], isBike ? 160 : 980, false);

	const cabinY = wheelR + bodyH + cabinH / 2;
	if (hasCabin) {
		push('cabin', 'Upper Cabin', 'object.vehicle.cabin', cabinRecipe.recipeId, [0, cabinY, -0.15], qId, [bodyW * 0.9, cabinH, cabinL], 260, false);
	}

	// Place wheels cleanly: 2 wheels center-aligned (inline), 4+ wheels paired left/right across axles.
	for (let i = 0; i < spec.wheels; i++) {
		const isInline = spec.wheels === 2;
		const axles = isInline ? 2 : Math.ceil(spec.wheels / 2);
		const axleIndex = isInline ? i : Math.floor(i / 2);
		const side = isInline ? 0 : i % 2 === 0 ? -1 : 1;
		const t = axles === 1 ? 0 : axleIndex / (axles - 1) - 0.5;
		const wz = t * (bodyL * 0.64);
		const wx = side * (bodyW / 2 + wheelW * 0.15);
		push(`wheel_${i + 1}`, `Wheel ${i + 1}`, 'object.vehicle.wheel', wheelRecipe.recipeId, [wx, wheelR, wz], qWheel, [wheelR * 2, wheelR * 2, wheelW], 18, true);
	}

	// Place doors symmetrically along left/right flanks.
	for (let i = 0; i < spec.doors; i++) {
		const side = i % 2 === 0 ? -1 : 1;
		const perSide = Math.ceil(spec.doors / 2);
		const rank = Math.floor(i / 2);
		const t = perSide === 1 ? 0 : rank / (perSide - 1) - 0.5;
		const dz = -0.15 + t * (cabinL * 0.55);
		const dx = side * (bodyW / 2 + 0.04);
		push(`door_${i + 1}`, `Door ${i + 1}`, 'object.vehicle.door', doorRecipe.recipeId, [dx, chassisY + 0.04, dz], qId, [0.08, bodyH * 0.92, 0.95], 32, true, 'INTERACTIVE_GIZMO');
	}

	// Place windows: slot 0 = windshield, slot 1 = rear glass, remaining = side/roof panes.
	for (let i = 0; i < spec.windows; i++) {
		let pos: [number, number, number];
		let sz: [number, number, number];
		if (i === 0) {
			pos = [0, cabinY, -0.15 + cabinL / 2 + 0.02];
			sz = [bodyW * 0.78, cabinH * 0.72, 0.04];
		} else if (i === 1) {
			pos = [0, cabinY, -0.15 - cabinL / 2 - 0.02];
			sz = [bodyW * 0.78, cabinH * 0.72, 0.04];
		} else {
			const sideIdx = i - 2;
			const side = sideIdx % 2 === 0 ? -1 : 1;
			const pairCount = Math.ceil((spec.windows - 2) / 2);
			const rank = Math.floor(sideIdx / 2);
			const t = pairCount <= 1 ? 0 : rank / (pairCount - 1) - 0.5;
			pos = [side * (bodyW * 0.45 + 0.02), cabinY, -0.15 + t * (cabinL * 0.56)];
			sz = [0.04, cabinH * 0.65, 0.76];
		}
		push(`window_${i + 1}`, `Window ${i + 1}`, 'object.vehicle.window', windowRecipe.recipeId, pos, qId, sz, 9, true, 'PASSIVE_DECORATION');
	}

	const prefab = createScenePrefabV1({
		prefabId: spec.id,
		name: spec.label,
		category: 'vehicle',
		visualStyle: spec.visualStyle,
		authority: 'GENERATED_ILLUSTRATIVE_BLOCKOUT',
		dimensions: { width: bodyW, height: wheelR + bodyH + (hasCabin ? cabinH : 0), depth: bodyL },
		components
	});

	const tile = buildProceduralTileV1({
		pattern: 'speckle',
		seed: spec.tileSeed,
		width: 32,
		height: 32,
		colors: [13, 1, 8]
	});
	const bspTree = buildBspFromCenteredBoxesV1(bspBoxes);
	const bsp = inspectBspCacheBudgetV1(bspTree);

	return {
		spec,
		prefab,
		recipes,
		texture: {
			tileKey: tile.key,
			packedBytes: tile.packedBytes,
			shaderTarget: 'glsl-webgl2+wgsl-v1',
			withinN64PackedBudget: tile.packedBytes <= PACKED_ASSET_BUDGET_BYTES_V1
		},
		bsp,
		partCounts: {
			wheels: spec.wheels,
			doors: spec.doors,
			windows: spec.windows,
			totalComponents: components.length
		}
	};
}

/** Parse optional wheel/door/window counts & vehicle style from a natural-language prompt. */
export function inferCarSpecFromPromptV1(prompt: string): Partial<CarSpecV1> | null {
	const text = String(prompt ?? '').toLowerCase();
	const mentionsVehicle = /\b(car|sedan|coupe|van|truck|vehicle|motorcycle|bike|wheels?|doors?)\b/.test(text);
	if (!mentionsVehicle) return null;

	const wheelsMatch = text.match(/\b([2-6])\s+wheels?\b/);
	const doorsMatch = text.match(/\b([0-6])\s+doors?\b/);
	const windowsMatch = text.match(/\b([0-8])\s+windows?\b/);

	const style: CarSpecV1['style'] = /\bmotorcycle|bike\b/.test(text)
		? 'motorcycle'
		: /\bvan\b/.test(text)
			? 'van'
			: /\bcoupe\b/.test(text)
				? 'coupe'
				: 'sedan';

	return {
		style,
		wheels: wheelsMatch ? Number(wheelsMatch[1]) : style === 'motorcycle' ? 2 : 4,
		doors: doorsMatch ? Number(doorsMatch[1]) : style === 'motorcycle' ? 0 : style === 'coupe' ? 2 : 4,
		windows: windowsMatch ? Number(windowsMatch[1]) : style === 'motorcycle' ? 0 : 5
	};
}
