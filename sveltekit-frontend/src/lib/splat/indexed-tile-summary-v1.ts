import { INDEXED_PALETTE_TEXTURE_REVISION_V1, type IndexedTexture4BppV1 } from './indexed-palette-texture-v1.js';

export const INDEXED_TILE_SUMMARY_REVISION_V1 = 'atlas-indexed-tile-summary-v1' as const;
export const INDEXED_TILE_SIZE_V1 = 8;

export interface IndexedTileV1 {
	readonly column: number;
	readonly row: number;
	/** Palette index -> pixel count, for the indices present. Index 0 is transparent. */
	readonly histogram: Readonly<Record<number, number>>;
	readonly opaquePixels: number;
	/** Size plus one hex digit per pixel. Equal keys mean identical tiles; it is content, not material identity. */
	readonly contentKey: string;
}

export interface IndexedTileSummaryV1 {
	readonly revision: typeof INDEXED_TILE_SUMMARY_REVISION_V1;
	readonly paletteRevision: typeof INDEXED_PALETTE_TEXTURE_REVISION_V1;
	readonly columns: number;
	readonly rows: number;
	readonly uniqueTiles: number;
	readonly opaqueCoverage: number;
	readonly tiles: readonly IndexedTileV1[];
}

/** Summarize a packed texture as 8x8 tiles. Reads the texture only; edge tiles keep their real size. */
export function summarizeIndexedTilesV1(texture: IndexedTexture4BppV1): IndexedTileSummaryV1 {
	const { width, height, packedIndices } = texture;
	if (texture.paletteRevision !== INDEXED_PALETTE_TEXTURE_REVISION_V1) throw new RangeError('Unsupported palette revision.');
	if (!(width > 0 && height > 0) || packedIndices.length !== Math.ceil((width * height) / 2)) {
		throw new RangeError('Packed byte count does not match the texture dimensions.');
	}
	const columns = Math.ceil(width / INDEXED_TILE_SIZE_V1);
	const rows = Math.ceil(height / INDEXED_TILE_SIZE_V1);
	const tiles: IndexedTileV1[] = [];
	const unique = new Set<string>();
	let opaqueTotal = 0;
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			const left = column * INDEXED_TILE_SIZE_V1;
			const top = row * INDEXED_TILE_SIZE_V1;
			const right = Math.min(left + INDEXED_TILE_SIZE_V1, width);
			const bottom = Math.min(top + INDEXED_TILE_SIZE_V1, height);
			const histogram: Record<number, number> = {};
			let digits = '';
			for (let y = top; y < bottom; y++) {
				for (let x = left; x < right; x++) {
					const pixel = y * width + x;
					const index = pixel & 1 ? packedIndices[pixel >>> 1] >>> 4 : packedIndices[pixel >>> 1] & 0x0f;
					histogram[index] = (histogram[index] ?? 0) + 1;
					digits += index.toString(16);
				}
			}
			const contentKey = `${right - left}x${bottom - top}:${digits}`;
			const opaquePixels = digits.length - (histogram[0] ?? 0);
			unique.add(contentKey);
			opaqueTotal += opaquePixels;
			tiles.push({ column, row, histogram, opaquePixels, contentKey });
		}
	}
	return {
		revision: INDEXED_TILE_SUMMARY_REVISION_V1, paletteRevision: texture.paletteRevision,
		columns, rows, uniqueTiles: unique.size, opaqueCoverage: opaqueTotal / (width * height), tiles
	};
}
