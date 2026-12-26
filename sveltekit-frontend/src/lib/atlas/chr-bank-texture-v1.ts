/**
 * One 8 KiB CHR bank as a single-channel texture plus a tile -> UV lookup table for vertex shaders.
 * Row 0 of the pixel data is the top of tile row 0, so upload with flipY = false (v grows downward).
 */
import { CHR_BANK_BYTES, CHR_BANK_TILES, decodeChrTile8x8 } from './chr-glyph-atlas-v1.js';

export const CHR_BANK_TEXTURE_COLUMNS_V1 = 32;
export const CHR_BANK_TEXTURE_WIDTH_V1 = CHR_BANK_TEXTURE_COLUMNS_V1 * 8; // 256
export const CHR_BANK_TEXTURE_HEIGHT_V1 = (CHR_BANK_TILES / CHR_BANK_TEXTURE_COLUMNS_V1) * 8; // 128

/** Palette indices 0..3, one byte per pixel. The shader applies the palette. */
export function chrBankToIndexPixelsV1(bank: Uint8Array): Uint8Array {
	if (bank.byteLength !== CHR_BANK_BYTES) throw new Error('CHR_BANK_SIZE_INVALID');
	const out = new Uint8Array(CHR_BANK_TEXTURE_WIDTH_V1 * CHR_BANK_TEXTURE_HEIGHT_V1);
	for (let tile = 0; tile < CHR_BANK_TILES; tile++) {
		const pixels = decodeChrTile8x8(bank, tile);
		const left = (tile % CHR_BANK_TEXTURE_COLUMNS_V1) * 8;
		const top = Math.floor(tile / CHR_BANK_TEXTURE_COLUMNS_V1) * 8;
		for (let row = 0; row < 8; row++) {
			out.set(pixels.subarray(row * 8, row * 8 + 8), (top + row) * CHR_BANK_TEXTURE_WIDTH_V1 + left);
		}
	}
	return out;
}

/** [u0, v0, u1, v1] per tile, on texel edges. Use nearest filtering. */
export function buildChrTileUvLutV1(): Float32Array {
	const lut = new Float32Array(CHR_BANK_TILES * 4);
	for (let tile = 0; tile < CHR_BANK_TILES; tile++) {
		const x = (tile % CHR_BANK_TEXTURE_COLUMNS_V1) * 8;
		const y = Math.floor(tile / CHR_BANK_TEXTURE_COLUMNS_V1) * 8;
		lut.set(
			[x / CHR_BANK_TEXTURE_WIDTH_V1, y / CHR_BANK_TEXTURE_HEIGHT_V1, (x + 8) / CHR_BANK_TEXTURE_WIDTH_V1, (y + 8) / CHR_BANK_TEXTURE_HEIGHT_V1],
			tile * 4
		);
	}
	return lut;
}
