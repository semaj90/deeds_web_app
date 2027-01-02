// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { packBinarySignV1, packInt4BlockwiseV1, packInt4FixedScaleV1 } from './eg2-quant-codec-v1.js';

const WASM_PATH = resolve(process.cwd(), '../.tmp/atlas_eg2_quant_v1.wasm');

describe.skipIf(!existsSync(WASM_PATH))('atlas_eg2_quant_v1.wasm (QNT-07 768D parity)', () => {
	it('matches TS reference byte-for-byte on 0xD5, 768D blockwise INT4 (480B), and binary sign (96B)', async () => {
		const bytes = readFileSync(WASM_PATH);
		const { instance } = await WebAssembly.instantiate(bytes, {});
		const ex = instance.exports as {
			memory: WebAssembly.Memory;
			atlas_eg2_wasm_arena_ptr: () => number;
			atlas_eg2_wasm_arena_bytes: () => number;
			atlas_eg2_wasm_abi_version: () => number;
			atlas_eg2_wasm_pack_int4_fixed: (i: number, c: number, s: number, o: number, cap: number) => number;
			atlas_eg2_wasm_pack_int4_blockwise: (
				i: number, d: number, bs: number, co: number, cc: number, so: number, sc: number
			) => number;
			atlas_eg2_wasm_pack_binary_sign: (i: number, d: number, o: number, cap: number) => number;
			atlas_eg2_wasm_hamming: (a: number, b: number, n: number) => number;
		};

		expect(ex.atlas_eg2_wasm_abi_version()).toBe(1001);
		expect(ex.atlas_eg2_wasm_arena_bytes()).toBe(16384);
		const base = ex.atlas_eg2_wasm_arena_ptr();
		const memU8 = new Uint8Array(ex.memory.buffer);
		const memF32 = new Float32Array(ex.memory.buffer);

		// 1. Exact 0xD5 fixture
		memF32.set([0.63, -0.38], base / 4);
		expect(ex.atlas_eg2_wasm_pack_int4_fixed(0, 2, 0.125, 4096, 16)).toBe(0);
		expect(memU8[base + 4096]).toBe(0xd5);
		expect(memU8[base + 4096]).toBe(packInt4FixedScaleV1([0.63, -0.38], 0.125)[0]);

		// 2. Full 768D blockwise INT4 (single call inside 16 KiB arena!)
		const vec = new Float32Array(768);
		for (let i = 0; i < 768; i++) vec[i] = Math.sin(i * 0.13) * 0.5;
		const tsBlk = packInt4BlockwiseV1(vec, 32);

		memF32.set(vec, base / 4);
		expect(ex.atlas_eg2_wasm_pack_int4_blockwise(0, 768, 32, 4096, 384, 5120, 24)).toBe(0);
		expect(Array.from(memU8.subarray(base + 4096, base + 4096 + 384))).toEqual(
			Array.from(tsBlk.packedCodes)
		);
		expect(Array.from(memF32.subarray((base + 5120) / 4, (base + 5120) / 4 + 24))).toEqual(
			Array.from(tsBlk.scales)
		);

		// 3. Full 768D binary sign + Hamming
		const tsBits = packBinarySignV1(vec);
		expect(ex.atlas_eg2_wasm_pack_binary_sign(0, 768, 6144, 96)).toBe(0);
		expect(Array.from(memU8.subarray(base + 6144, base + 6144 + 96))).toEqual(Array.from(tsBits));
		expect(ex.atlas_eg2_wasm_hamming(6144, 6144, 96)).toBe(0);
	});
});
