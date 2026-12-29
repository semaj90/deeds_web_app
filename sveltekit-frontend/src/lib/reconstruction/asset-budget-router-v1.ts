/**
 * Pure CPU-only Naive Bayes Asset Budget Router + Indexed Tile-Atlas Codec (v1).
 *
 * 1. Naive Bayes budget router (`classifyAssetBudgetV1`):
 *    Lightweight multinomial Naive Bayes classifier predicting asset class, recommended
 *    triangle budget, 3-tier LOD targets (`NEAR` / `MID` / `FAR`), texture pixel tier,
 *    decimation ratio against a raw high-poly mesh count (e.g. TRELLIS output), and target
 *    renderer (`webgl2` | `webgpu`). Routing only — actual retopology is executed by
 *    `scripts/blender/retopo-glb-v1.py` / `scripts/blender/build-lod-chain-v1.py`.
 *
 * 2. Indexed tile-atlas codec (`tileCellToByteRangeV1`, `byteOffsetToTileCellV1`, `packTileIndexGridV1`):
 *    Maps 2D `(row, col)` atlas coordinates <-> byte ranges inside `public.asset_bin_buckets_v1`
 *    <-> NES-style hex tile-map grids (`00..FF`).
 */

export type AssetBudgetClassV1 =
	| 'foliage'
	| 'vehicle'
	| 'character'
	| 'room_interior'
	| 'prop'
	| 'fx_surface';

export interface AssetBudgetProfileV1 {
	readonly assetClass: AssetBudgetClassV1;
	readonly lodNearTris: number;
	readonly lodMidTris: number;
	readonly lodFarTris: number;
	readonly texturePx: 32 | 64 | 128 | 256;
	readonly renderer: 'webgl2' | 'webgpu';
	readonly alphaCutout: boolean;
	readonly useParametricFactory: boolean;
	readonly keywords: readonly string[];
}

export const ASSET_BUDGET_PROFILES_V1: Readonly<Record<AssetBudgetClassV1, AssetBudgetProfileV1>> =
	Object.freeze({
		foliage: {
			assetClass: 'foliage',
			lodNearTris: 120,
			lodMidTris: 60,
			lodFarTris: 24,
			texturePx: 32,
			renderer: 'webgl2',
			alphaCutout: true,
			useParametricFactory: true,
			keywords: [
				'tree', 'oak', 'pine', 'bush', 'hedge', 'grass', 'leaf', 'leaves', 'foliage',
				'bracken', 'fern', 'plant', 'canopy', 'forest', 'flower'
			]
		},
		vehicle: {
			assetClass: 'vehicle',
			lodNearTris: 600,
			lodMidTris: 220,
			lodFarTris: 120,
			texturePx: 64,
			renderer: 'webgl2',
			alphaCutout: false,
			useParametricFactory: true,
			keywords: [
				'car', 'sedan', 'coupe', 'van', 'truck', 'vehicle', 'rally', 'wheel',
				'tire', 'windshield', 'headlight', 'chassis', 'motorcycle', 'bumper', 'door'
			]
		},
		character: {
			assetClass: 'character',
			lodNearTris: 1100,
			lodMidTris: 400,
			lodFarTris: 260,
			texturePx: 128,
			renderer: 'webgl2',
			alphaCutout: false,
			useParametricFactory: false,
			keywords: [
				'person', 'actor', 'character', 'figure', 'detective', 'witness', 'fox',
				'animal', 'jester', 'helmet', 'suit', 'driver', 'face', 'avatar', 'rig'
			]
		},
		room_interior: {
			assetClass: 'room_interior',
			lodNearTris: 1400,
			lodMidTris: 520,
			lodFarTris: 180,
			texturePx: 128,
			renderer: 'webgl2',
			alphaCutout: false,
			useParametricFactory: true,
			keywords: [
				'room', 'bedroom', 'bathroom', 'kitchen', 'wall', 'floor', 'stair', 'stairs',
				'staircase', 'stairwell', 'bed', 'sofa', 'table', 'courtroom', 'doorway', 'window'
			]
		},
		prop: {
			assetClass: 'prop',
			lodNearTris: 400,
			lodMidTris: 160,
			lodFarTris: 64,
			texturePx: 64,
			renderer: 'webgl2',
			alphaCutout: false,
			useParametricFactory: true,
			keywords: [
				'pump', 'sign', 'lamp', 'streetlight', 'crate', 'box', 'barrel', 'cone',
				'marker', 'bollard', 'bench', 'hydrant', 'fire-pit', 'stump', 'log', 'stone', 'rock'
			]
		},
		fx_surface: {
			assetClass: 'fx_surface',
			lodNearTris: 256,
			lodMidTris: 64,
			lodFarTris: 16,
			texturePx: 32,
			renderer: 'webgpu',
			alphaCutout: true,
			useParametricFactory: false,
			keywords: [
				'snow', 'rain', 'wet', 'puddle', 'fire', 'flame', 'ember', 'smoke',
				'ocean', 'wave', 'water', 'glass', 'particle', 'fog', 'shader', 'wgsl'
			]
		}
	});

const ALL_CLASSES: readonly AssetBudgetClassV1[] = Object.freeze([
	'foliage',
	'vehicle',
	'character',
	'room_interior',
	'prop',
	'fx_surface'
]);

export function tokenizeAssetPromptV1(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, ' ')
		.trim()
		.split(/\s+/)
		.filter((t) => t.length >= 2);
}

export interface AssetBudgetDecisionV1 {
	readonly assetClass: AssetBudgetClassV1;
	readonly probability: number;
	readonly scores: Readonly<Record<AssetBudgetClassV1, number>>;
	readonly lodNearTris: number;
	readonly lodMidTris: number;
	readonly lodFarTris: number;
	readonly decimateRatioNear: number;
	readonly decimateRatioMid: number;
	readonly decimateRatioFar: number;
	readonly texturePx: 32 | 64 | 128 | 256;
	readonly renderer: 'webgl2' | 'webgpu';
	readonly alphaCutout: boolean;
	readonly strategy: 'parametric_factory' | 'blender_retopo_lod' | 'shader_fx';
	readonly matchedTokens: readonly string[];
}

/**
 * Laplace-smoothed multinomial Naive Bayes router predicting asset class, LOD budgets,
 * and decimation ratios from prompt text and optional raw high-poly triangle count.
 */
export function classifyAssetBudgetV1(input: {
	prompt: string;
	rawTris?: number;
}): AssetBudgetDecisionV1 {
	const tokens = tokenizeAssetPromptV1(input.prompt);
	const vocab = new Set<string>();
	const keywordSets = new Map<AssetBudgetClassV1, Set<string>>();
	for (const cls of ALL_CLASSES) {
		const ks = new Set(ASSET_BUDGET_PROFILES_V1[cls].keywords);
		keywordSets.set(cls, ks);
		for (const k of ks) vocab.add(k);
	}
	const vocabSize = vocab.size;
	const logPrior = Math.log(1 / ALL_CLASSES.length);

	const logScores: Record<AssetBudgetClassV1, number> = {
		foliage: logPrior,
		vehicle: logPrior,
		character: logPrior,
		room_interior: logPrior,
		prop: logPrior,
		fx_surface: logPrior
	};

	const matchedByClass = new Map<AssetBudgetClassV1, string[]>();
	for (const cls of ALL_CLASSES) {
		const ks = keywordSets.get(cls)!;
		const denom = ks.size + vocabSize;
		const hits: string[] = [];
		for (const tok of tokens) {
			const hit = ks.has(tok) ? 1 : 0;
			if (hit) hits.push(tok);
			// Weighted Laplace likelihood so direct keyword matches clearly separate classes.
			const num = hit ? 8 + 1 : 1;
			logScores[cls] += Math.log(num / (denom + 8));
		}
		matchedByClass.set(cls, [...new Set(hits)]);
	}

	// Softmax normalization (scores strictly sum to 1.0, numerical stability via max shift).
	const maxLog = Math.max(...ALL_CLASSES.map((c) => logScores[c]));
	let expSum = 0;
	const rawExp: Record<AssetBudgetClassV1, number> = {
		foliage: 0,
		vehicle: 0,
		character: 0,
		room_interior: 0,
		prop: 0,
		fx_surface: 0
	};
	for (const cls of ALL_CLASSES) {
		const e = Math.exp(logScores[cls] - maxLog);
		rawExp[cls] = e;
		expSum += e;
	}
	const probs: Record<AssetBudgetClassV1, number> = {
		foliage: 0,
		vehicle: 0,
		character: 0,
		room_interior: 0,
		prop: 0,
		fx_surface: 0
	};
	let bestClass: AssetBudgetClassV1 = 'prop';
	let bestProb = -1;
	for (const cls of ALL_CLASSES) {
		const p = Number((rawExp[cls] / expSum).toFixed(4));
		probs[cls] = p;
		if (p > bestProb) {
			bestProb = p;
			bestClass = cls;
		}
	}

	const profile = ASSET_BUDGET_PROFILES_V1[bestClass];
	const rawTris = input.rawTris && input.rawTris > 0 ? input.rawTris : 0;
	const ratioFor = (target: number) =>
		rawTris > target ? Number(Math.max(0.005, target / rawTris).toFixed(4)) : 1.0;

	const strategy: AssetBudgetDecisionV1['strategy'] =
		bestClass === 'fx_surface'
			? 'shader_fx'
			: rawTris > profile.lodNearTris || !profile.useParametricFactory
				? 'blender_retopo_lod'
				: 'parametric_factory';

	return {
		assetClass: bestClass,
		probability: bestProb,
		scores: probs,
		lodNearTris: profile.lodNearTris,
		lodMidTris: profile.lodMidTris,
		lodFarTris: profile.lodFarTris,
		decimateRatioNear: ratioFor(profile.lodNearTris),
		decimateRatioMid: ratioFor(profile.lodMidTris),
		decimateRatioFar: ratioFor(profile.lodFarTris),
		texturePx: profile.texturePx,
		renderer: profile.renderer,
		alphaCutout: profile.alphaCutout,
		strategy,
		matchedTokens: matchedByClass.get(bestClass) ?? []
	};
}

export interface TileAtlasGeometryV1 {
	readonly gridRows: number;
	readonly gridCols: number;
	readonly strideBytes: number;
}

export function tileCellToByteRangeV1(
	atlas: TileAtlasGeometryV1,
	row: number,
	col: number
): { tileIndex: number; hexIndex: string; byteOffset: number; byteLength: number } {
	if (
		!Number.isInteger(row) ||
		!Number.isInteger(col) ||
		row < 0 ||
		col < 0 ||
		row >= atlas.gridRows ||
		col >= atlas.gridCols
	) {
		throw new RangeError(`ATLAS_CELL_OUT_OF_RANGE:(${row},${col}) in ${atlas.gridRows}x${atlas.gridCols}`);
	}
	const tileIndex = row * atlas.gridCols + col;
	return {
		tileIndex,
		hexIndex: tileIndex.toString(16).toUpperCase().padStart(2, '0'),
		byteOffset: tileIndex * atlas.strideBytes,
		byteLength: atlas.strideBytes
	};
}

export function byteOffsetToTileCellV1(
	atlas: TileAtlasGeometryV1,
	byteOffset: number
): { row: number; col: number; tileIndex: number; hexIndex: string } {
	if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset % atlas.strideBytes !== 0) {
		throw new RangeError(`ATLAS_BYTE_OFFSET_UNALIGNED:${byteOffset} stride=${atlas.strideBytes}`);
	}
	const tileIndex = byteOffset / atlas.strideBytes;
	if (tileIndex >= atlas.gridRows * atlas.gridCols) {
		throw new RangeError(`ATLAS_BYTE_OFFSET_OUT_OF_RANGE:${byteOffset}`);
	}
	return {
		row: Math.floor(tileIndex / atlas.gridCols),
		col: tileIndex % atlas.gridCols,
		tileIndex,
		hexIndex: tileIndex.toString(16).toUpperCase().padStart(2, '0')
	};
}

/** Build an NES-style 2D hex tile-index grid (`null` -> `'00'`? Wait: `'--'` marks empty cells so index `00` stays unambiguous!). */
export function packTileIndexGridV1(
	atlas: TileAtlasGeometryV1,
	occupied: ReadonlyArray<{ atlasRow: number | null; atlasCol: number | null }>
): string[][] {
	const grid: string[][] = Array.from({ length: atlas.gridRows }, () =>
		Array.from({ length: atlas.gridCols }, () => '--')
	);
	for (const entry of occupied) {
		if (entry.atlasRow === null || entry.atlasCol === null) continue;
		if (
			entry.atlasRow >= 0 &&
			entry.atlasRow < atlas.gridRows &&
			entry.atlasCol >= 0 &&
			entry.atlasCol < atlas.gridCols
		) {
			const cell = tileCellToByteRangeV1(atlas, entry.atlasRow, entry.atlasCol);
			grid[entry.atlasRow]![entry.atlasCol] = cell.hexIndex;
		}
	}
	return grid;
}
