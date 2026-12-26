/**
 * Mode-7 floor for the ground plane: a repeating 10 x 10 digit-tile map, turned, zoomed and panned by the
 * shared UV affine. The scene camera supplies the perspective. Illustration only; never for evidence meshes.
 */
import * as THREE from 'three';
import { buildParentAtlasChrRom8KiB } from '$lib/atlas/chr-glyph-atlas-v1.js';
import { CHR_BANK_TEXTURE_COLUMNS_V1, CHR_BANK_TEXTURE_WIDTH_V1, chrBankToIndexPixelsV1 } from '$lib/atlas/chr-bank-texture-v1.js';
import { tileMemoryV1 } from './n64-tile-budget-cache-v1.js';
import { parseMode7UvAffineV1, transformMode7UvV1, type Mode7UvAffineV1 } from './mode7-uv-affine-v1.js';

export type Mode7FloorViewV1 = { degrees: number; zoom: number; panX?: number; panY?: number };

const TILES = 10; // tiles per side before the map repeats
const TILE_PX = 32;
const SIDE = TILES * TILE_PX;
const CHR_BANK_BYTES = 8192;
/** The glyph bank as stored, then the floor picture made from it. The texture size is an estimate, not a GPU reading. */
export const MODE7_FLOOR_MEMORY_V1 = Object.freeze({ packedBytes: CHR_BANK_BYTES, decodedBytes: tileMemoryV1(SIDE, SIDE).decodedBytes, estimatedTextureBytes: tileMemoryV1(SIDE, SIDE).estimatedTextureBytes });
const GLYPH_COLORS = [[0, 0, 0], [25, 75, 100], [61, 148, 155], [114, 202, 193]] as const;
const wrap = (value: number) => ((value % TILES) + TILES) % TILES;
const digitAt = (column: number, row: number) => (17 * column + 7 * row) % 10;

/** Plane UV to map UV. One tile is `tileMetres` wide at zoom 1; the turn is about the plane centre. */
export function mode7FloorAffineV1({ degrees, zoom, panX = 0, panY = 0 }: Mode7FloorViewV1, sizeMetres: number, tileMetres = 1): Mode7UvAffineV1 {
	if (!(zoom > 0 && sizeMetres > 0 && tileMetres > 0)) throw new RangeError('MODE7_FLOOR_SCALE_INVALID');
	const scale = sizeMetres / (zoom * tileMetres * TILES);
	const angle = (degrees * Math.PI) / 180;
	const c = Math.cos(angle) * scale;
	const s = Math.sin(angle) * scale;
	return parseMode7UvAffineV1([c, -s, (s - c) / 2 + panX / TILES, s, c, -(s + c) / 2 + panY / TILES]);
}

/** The tile under a plane UV, as from a raycast hit. */
export function mode7FloorTileAtV1(u: number, v: number, affine: Mode7UvAffineV1) {
	const [mapU, mapV] = transformMode7UvV1(u, v, affine);
	const column = Math.floor(wrap(mapU * TILES));
	const row = Math.floor(wrap(mapV * TILES));
	return { column, row, digit: digitAt(column, row) };
}

/** RGBA pixels, bottom row first, because Three.js puts data row 0 at v = 0 (the near edge of the floor). */
export function buildMode7FloorPixelsV1(bank: Uint8Array = buildParentAtlasChrRom8KiB()): Uint8Array {
	const glyphs = chrBankToIndexPixelsV1(bank);
	const out = new Uint8Array(SIDE * SIDE * 4);
	for (let y = 0; y < SIDE; y++) {
		for (let x = 0; x < SIDE; x++) {
			const column = Math.floor(x / TILE_PX);
			const row = Math.floor(y / TILE_PX);
			const px = x % TILE_PX;
			const down = TILE_PX - 1 - (y % TILE_PX);
			let color: readonly number[] = px === 0 || down === 0 ? [65, 141, 157] : (column + row) % 2 ? [28, 59, 79] : [20, 46, 67];
			if (px >= 8 && px < 24 && down >= 8 && down < 24) {
				const tile = 48 + digitAt(column, row);
				const glyphY = Math.floor(tile / CHR_BANK_TEXTURE_COLUMNS_V1) * 8 + ((down - 8) >> 1);
				const code = glyphs[glyphY * CHR_BANK_TEXTURE_WIDTH_V1 + (tile % CHR_BANK_TEXTURE_COLUMNS_V1) * 8 + ((px - 8) >> 1)]!;
				if (code) color = GLYPH_COLORS[code]!;
			}
			out.set([...color, 255], 4 * (y * SIDE + x));
		}
	}
	return out;
}

/** Caller owns the result. Mipmaps steady the far rows. */
export function createMode7FloorMaterialV1(sizeMetres: number, anisotropy = 1) {
	const map = new THREE.DataTexture(buildMode7FloorPixelsV1(), SIDE, SIDE);
	map.wrapS = map.wrapT = THREE.RepeatWrapping;
	map.magFilter = THREE.NearestFilter;
	map.minFilter = THREE.LinearMipmapLinearFilter;
	map.generateMipmaps = true;
	map.anisotropy = anisotropy;
	map.colorSpace = THREE.SRGBColorSpace;
	map.matrixAutoUpdate = false;
	map.needsUpdate = true;
	const material = new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
	material.name = 'mode-7 floor (illustrative)';
	return {
		material,
		setView(view: Mode7FloorViewV1) {
			const [a, b, tx, c, d, ty] = mode7FloorAffineV1(view, sizeMetres);
			map.matrix.set(a, b, tx, c, d, ty, 0, 0, 1);
		},
		dispose() {
			map.dispose();
			material.dispose();
		}
	};
}
