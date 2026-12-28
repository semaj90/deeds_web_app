/**
 * Seeded procedural 4bpp tiles for demonstrative scene dressing, never for evidence surfaces.
 *
 * Only the generator lives here. The PRNG, palette and nibble packing, row-pitch rule and packed
 * size arithmetic belong to their existing owners.
 */
import { alignWebGpuBytesPerRow, assertPixelFilingAlignmentV1 } from '$lib/gpu/arpc-envelope-v1.js';
import { mulberry32V1 } from '$lib/spatial/scene-variant-manifest-v1.js';
import {
	INDEXED_PALETTE16_V1,
	decodeIndexed4BppToRgbaV1,
	quantizeRgbaToIndexed4BppV1,
	type IndexedTexture4BppV1
} from '$lib/splat/indexed-palette-texture-v1.js';
import { tileMemoryV1 } from '$lib/splat/n64-tile-budget-cache-v1.js';

export const PROCEDURAL_TILE_REVISION_V1 = 'atlas-procedural-tile-v1' as const;
/** Largest tile is 64x64 at 4bpp: the 2 KiB of N64 texture memory left beside a palette. */
export const PROCEDURAL_TILE_SIDES_V1 = Object.freeze([8, 16, 32, 64] as const);

export type ProceduralTileOptionsV1 = {
	pattern: 'speckle' | 'brick';
	/** Unsigned 32-bit integer. */
	seed: number;
	width: number;
	height: number;
	/** Indices into INDEXED_PALETTE16_V1: main color, second color, then mortar (brick only). */
	colors: readonly [number, number, number];
};

export type ProceduralTileV1 = {
	/** Covers every input, so it is safe as a tile-budget cache key. */
	key: string;
	indexed: IndexedTexture4BppV1;
	/** Index bytes plus palette: what a packed tile budget should be charged. */
	packedBytes: number;
};

export function buildProceduralTileV1(options: ProceduralTileOptionsV1): ProceduralTileV1 {
	const { pattern, seed, width, height, colors } = options;
	const sides: readonly number[] = PROCEDURAL_TILE_SIDES_V1;
	if (pattern !== 'speckle' && pattern !== 'brick') throw new RangeError('PROCEDURAL_TILE_PATTERN_INVALID');
	if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) throw new RangeError('PROCEDURAL_TILE_SEED_INVALID');
	if (!sides.includes(width) || !sides.includes(height)) throw new RangeError('PROCEDURAL_TILE_SIZE_INVALID');
	if (colors.length !== 3 || !colors.every((c) => Number.isInteger(c) && INDEXED_PALETTE16_V1[c])) {
		throw new RangeError('PROCEDURAL_TILE_COLOR_INVALID');
	}

	const random = mulberry32V1(seed);
	const [main, second, mortar] = colors;
	// Four courses of two bricks each. Both counts divide the tile, so it repeats without a seam.
	const courseHeight = height / 4;
	const brickWidth = width / 2;
	const shades = pattern === 'brick' ? Array.from({ length: 8 }, () => (random() < 0.5 ? main : second)) : [];

	const rgba = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) {
		const course = Math.floor(y / courseHeight);
		const shift = course % 2 ? brickWidth / 2 : 0;
		for (let x = 0; x < width; x++) {
			let color: number;
			if (pattern === 'speckle') {
				color = random() < 0.25 ? second : main;
			} else {
				const along = (x + shift) % width;
				const joint = y % courseHeight === 0 || along % brickWidth === 0;
				color = joint ? mortar : shades[course * 2 + Math.floor(along / brickWidth)]!;
			}
			rgba.set(INDEXED_PALETTE16_V1[color]!.rgba, (y * width + x) * 4);
		}
	}

	return Object.freeze({
		key: `${PROCEDURAL_TILE_REVISION_V1}:${pattern}:${seed}:${width}x${height}:${colors.join('.')}`,
		indexed: quantizeRgbaToIndexed4BppV1(width, height, rgba),
		packedBytes: tileMemoryV1(width, height).packedBytes
	});
}

export type TileUploadV1 = {
	/** RGBA8 rows padded to `bytesPerRow`. Do not hand this to a three.js DataTexture. */
	data: Uint8Array<ArrayBuffer>;
	bytesPerRow: number;
	width: number;
	height: number;
};

/** Expands a packed tile into a transient upload buffer. It is not part of the packed budget. */
export function buildTileUploadV1(indexed: IndexedTexture4BppV1): TileUploadV1 {
	const rgba = decodeIndexed4BppToRgbaV1(indexed);
	const { width, height } = indexed;
	const rowBytes = width * 4;
	const bytesPerRow = alignWebGpuBytesPerRow(rowBytes);
	const data = new Uint8Array(bytesPerRow * height);
	for (let y = 0; y < height; y++) {
		data.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), y * bytesPerRow);
	}
	assertPixelFilingAlignmentV1({ bytesPerRow, rows: height, textureBufferByteLength: data.byteLength });
	return { data, bytesPerRow, width, height };
}
