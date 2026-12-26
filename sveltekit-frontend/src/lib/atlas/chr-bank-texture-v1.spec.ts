import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildParentAtlasChrRom8KiB, nesPixel } from './chr-glyph-atlas-v1.js';
import { buildChrTileUvLutV1, chrBankToIndexPixelsV1, CHR_BANK_TEXTURE_HEIGHT_V1, CHR_BANK_TEXTURE_WIDTH_V1 } from './chr-bank-texture-v1.js';

describe('chr bank texture v1', () => {
	it('samples through the UV LUT to the same pixel as nesPixel, for every tile', () => {
		const bank = buildParentAtlasChrRom8KiB();
		const pixels = chrBankToIndexPixelsV1(bank);
		const lut = buildChrTileUvLutV1();
		let mismatches = 0;
		for (let tile = 0; tile < 512; tile++) {
			const [u0, v0, u1, v1] = lut.subarray(tile * 4, tile * 4 + 4);
			for (let y = 0; y < 8; y++) {
				for (let x = 0; x < 8; x++) {
					const u = u0! + ((x + 0.5) / 8) * (u1! - u0!);
					const v = v0! + ((y + 0.5) / 8) * (v1! - v0!);
					const sampled = pixels[Math.floor(v * CHR_BANK_TEXTURE_HEIGHT_V1) * CHR_BANK_TEXTURE_WIDTH_V1 + Math.floor(u * CHR_BANK_TEXTURE_WIDTH_V1)];
					if (sampled !== nesPixel(bank, tile, x, y)) mismatches++;
				}
			}
		}
		expect(mismatches).toBe(0);
		expect(pixels.some((p) => p !== 0)).toBe(true);
	});

	// simd-bridge/cpp/chr_bank_texture_v1_parity.cpp must produce these same hashes.
	it('keeps the reference bytes shared with the C++ port', () => {
		const bank = Uint8Array.from({ length: 8192 }, (_, i) => (i * 73 + 41) ^ (i >> 8));
		const sha256 = (view: Uint8Array | Float32Array) => createHash('sha256').update(Buffer.from(view.buffer, view.byteOffset, view.byteLength)).digest('hex');
		expect(sha256(chrBankToIndexPixelsV1(bank))).toBe('b195c0a80356c4b9baf2a0819fbda9f336763119adf967c0c6ce7e45b3def3b1');
		expect(sha256(buildChrTileUvLutV1())).toBe('34a830d87eaf273e723393269ac1dcd934d6af326f0b9a59739f3d44e08b8837');
	});

	it('rejects a bank of the wrong size', () => {
		expect(() => chrBankToIndexPixelsV1(new Uint8Array(16))).toThrow('CHR_BANK_SIZE_INVALID');
	});
});
