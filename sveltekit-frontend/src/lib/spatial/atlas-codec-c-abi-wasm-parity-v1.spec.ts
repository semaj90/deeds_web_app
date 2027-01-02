// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeMorphWeightsV1 } from '../reconstruction/morph-weight-codec-v1.js';
import { packCi4HighNibbleFirstV1, packCi4IndicesV1 } from './procedural-material-bank-v1.js';

const WASM_PATH = resolve(process.cwd(), '../.tmp/atlas_codec_c_abi_v1.wasm');

describe('atlas_codec_c_abi_v1.wasm runtime parity (Step 1)', () => {
	it('executes freestanding wasm32 exports and matches TS XYZ10, CI4 LOW/HIGH, and morph UINT8/UINT4 byte-for-byte', async () => {
		const wasmBytes = readFileSync(WASM_PATH);
		const { instance } = await WebAssembly.instantiate(wasmBytes, {});
		const ex = instance.exports as {
			memory: WebAssembly.Memory;
			atlas_wasm_arena_ptr: () => number;
			atlas_wasm_abi_version: () => number;
			atlas_wasm_pack_xyz10: (inOff: number, count: number, outOff: number, outCap: number) => number;
			atlas_wasm_unpack_xyz10: (inOff: number, count: number, outOff: number, outCap: number) => number;
			atlas_wasm_pack_ci4_low: (inOff: number, count: number, outOff: number, outCap: number) => number;
			atlas_wasm_pack_ci4_high: (inOff: number, count: number, outOff: number, outCap: number) => number;
			atlas_wasm_morph_encode_uint8: (inOff: number, count: number, outOff: number, outCap: number) => number;
			atlas_wasm_morph_encode_uint4: (inOff: number, count: number, outOff: number, outCap: number) => number;
		};

		expect(ex.atlas_wasm_abi_version()).toBe(1000);
		const base = ex.atlas_wasm_arena_ptr();
		const u8 = new Uint8Array(ex.memory.buffer);
		const dv = new DataView(ex.memory.buffer);

		// 1. XYZ10 batch round-trip in WASM
		const xyzf = [0, 0, 0, 0, 512, 256, 1023, 3, 1023, 1023, 0, 1];
		xyzf.forEach((v, i) => dv.setUint32(base + i * 4, v, true));
		expect(ex.atlas_wasm_pack_xyz10(0, 3, 128, 3)).toBe(0);
		expect(dv.getUint32(base + 128 + 4, true)).toBe((512 | (256 << 10) | (1023 << 20) | (3 << 30)) >>> 0);
		expect(ex.atlas_wasm_unpack_xyz10(128, 3, 256, 12)).toBe(0);
		const rt = Array.from({ length: 12 }, (_, i) => dv.getUint32(base + 256 + i * 4, true));
		expect(rt).toEqual(xyzf);

		// 2. CI4 LOW_NIBBLE_FIRST & HIGH_NIBBLE_FIRST parity vs TS procedural-material-bank-v1
		const idx16 = Uint8Array.from({ length: 256 }, (_, i) => i & 15);
		u8.set(idx16, base + 512);
		expect(ex.atlas_wasm_pack_ci4_low(512, 256, 1024, 128)).toBe(0);
		expect(ex.atlas_wasm_pack_ci4_high(512, 256, 1280, 128)).toBe(0);
		expect(u8.slice(base + 1024, base + 1024 + 128)).toEqual(packCi4IndicesV1(idx16, 16));
		expect(u8.slice(base + 1280, base + 1280 + 128)).toEqual(packCi4HighNibbleFirstV1(idx16, 16));

		// Odd-length CI4 tail nibble zeroing
		u8.set([1, 10, 3, 15, 7], base + 1536);
		u8.fill(0xff, base + 1600, base + 1603);
		expect(ex.atlas_wasm_pack_ci4_low(1536, 5, 1600, 3)).toBe(0);
		expect(Array.from(u8.slice(base + 1600, base + 1603))).toEqual([0xa1, 0xf3, 0x07]);
		expect(ex.atlas_wasm_pack_ci4_high(1536, 5, 1600, 3)).toBe(0);
		expect(Array.from(u8.slice(base + 1600, base + 1603))).toEqual([0x1a, 0x3f, 0x70]);

		// Golden binary fixture matrix (CI4 [1,2], [1,2,3], [15,15], invalid [16,0]; XYZ10 min/max/capacity/zero-length)
		u8.set([1, 2, 3], base + 1700);
		expect(ex.atlas_wasm_pack_ci4_low(1700, 2, 1720, 1)).toBe(0);
		expect(u8[base + 1720]).toBe(0x21);
		expect(ex.atlas_wasm_pack_ci4_high(1700, 2, 1720, 1)).toBe(0);
		expect(u8[base + 1720]).toBe(0x12);
		expect(ex.atlas_wasm_pack_ci4_low(1700, 3, 1720, 2)).toBe(0);
		expect(Array.from(u8.slice(base + 1720, base + 1722))).toEqual([0x21, 0x03]);
		expect(ex.atlas_wasm_pack_ci4_high(1700, 3, 1720, 2)).toBe(0);
		expect(Array.from(u8.slice(base + 1720, base + 1722))).toEqual([0x12, 0x30]);
		u8.set([15, 15], base + 1740);
		expect(ex.atlas_wasm_pack_ci4_low(1740, 2, 1750, 1)).toBe(0);
		expect(u8[base + 1750]).toBe(0xff);
		u8.set([16, 0], base + 1740);
		expect(ex.atlas_wasm_pack_ci4_low(1740, 2, 1750, 1)).toBe(-3);
		expect(ex.atlas_wasm_pack_ci4_high(1740, 2, 1750, 1)).toBe(-3);
		// XYZ10 min (0x00000000), max (0xFFFFFFFF), insufficient capacity, zero-length no-op
		[0, 0, 0, 0, 1023, 1023, 1023, 3].forEach((v, i) => dv.setUint32(base + 1800 + i * 4, v, true));
		expect(ex.atlas_wasm_pack_xyz10(1800, 2, 1864, 2)).toBe(0);
		expect(dv.getUint32(base + 1864, true)).toBe(0x00000000);
		expect(dv.getUint32(base + 1868, true)).toBe(0xffffffff);
		expect(ex.atlas_wasm_pack_xyz10(1800, 2, 1864, 1)).toBe(-2);
		expect(ex.atlas_wasm_pack_xyz10(1800, 0, 1864, 0)).toBe(0);

		// 3. Morph UINT8 & UINT4 byte-exact parity vs TS morph-weight-codec-v1
		const weights = [0.0, 0.25, 0.4, 0.5, 1.0];
		weights.forEach((w, i) => dv.setFloat64(base + 2048 + i * 8, w, true));
		expect(ex.atlas_wasm_morph_encode_uint8(2048, 5, 2176, 5)).toBe(0);
		expect(u8.slice(base + 2176, base + 2176 + 5)).toEqual(encodeMorphWeightsV1(weights, 'UINT8'));
		expect(ex.atlas_wasm_morph_encode_uint4(2048, 5, 2240, 3)).toBe(0);
		expect(u8.slice(base + 2240, base + 2240 + 3)).toEqual(encodeMorphWeightsV1(weights, 'UINT4'));

		// Fail-closed invalid weight (NaN)
		dv.setFloat64(base + 2304, Number.NaN, true);
		expect(ex.atlas_wasm_morph_encode_uint8(2304, 1, 2368, 1)).toBe(-3);
		expect(ex.atlas_wasm_morph_encode_uint4(2304, 1, 2368, 1)).toBe(-3);

		// Typed WASM arena views require 8-byte input alignment and full-span bounds checks.
		expect(ex.atlas_wasm_morph_encode_uint8(2049, 1, 2368, 1)).toBe(-5);
		expect(ex.atlas_wasm_morph_encode_uint4(4088, 2, 2368, 1)).toBe(-2);
		expect(ex.atlas_wasm_morph_encode_uint8(2304, 1, 4095, 2)).toBe(-2);
		expect(ex.atlas_wasm_pack_xyz10(4080, 2, 128, 2)).toBe(-2);
		expect(ex.atlas_wasm_unpack_xyz10(128, 2, 4088, 8)).toBe(-2);
		expect(ex.atlas_wasm_pack_xyz10(1801, 1, 1864, 1)).toBe(-5);
	});
});
