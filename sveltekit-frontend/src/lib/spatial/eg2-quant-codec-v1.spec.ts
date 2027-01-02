// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	EG2_DEFAULT_BLOCK_SIZE_V1,
	joinUint8NibblesV1,
	packBinarySignV1,
	packInt4BlockwiseV1,
	packInt4FixedScaleV1,
	splitUint8NibblesV1,
	unpackInt4BlockwiseV1,
	unpackInt4FixedScaleV1
} from './eg2-quant-codec-v1.js';

describe('atlas.eg2-quantized-codec.v1 (TS reference)', () => {
	it('matches exact illustrative 0xD5 signed INT4 fixture', () => {
		const packed = packInt4FixedScaleV1([0.63, -0.38], 0.125);
		expect(Array.from(packed)).toEqual([0xd5]);
		expect(packed[0]! & 0x0f).toBe(5);
		expect((packed[0]! >>> 4) & 0x0f).toBe(13);
		const decoded = unpackInt4FixedScaleV1(packed, 2, 0.125);
		expect(decoded[0]).toBeCloseTo(0.625, 6);
		expect(decoded[1]).toBeCloseTo(-0.375, 6);
	});

	it('zeroes odd tail nibble and rejects nonzero tail', () => {
		const packed = packInt4FixedScaleV1([0.63, -0.38, 0.25], 0.125);
		expect(Array.from(packed)).toEqual([0xd5, 0x02]);
		expect(() => unpackInt4FixedScaleV1(new Uint8Array([0xd5, 0x12]), 3, 0.125)).toThrow(
			/NONZERO_TAIL_NIBBLE/
		);
	});

	it('packs 768D blockwise INT4 into 480B (6.4x) and binary sign into 96B (32x)', () => {
		const vec = new Float32Array(768);
		for (let i = 0; i < 768; i++) vec[i] = Math.sin(i * 0.13) * 0.5;
		const payload = packInt4BlockwiseV1(vec, EG2_DEFAULT_BLOCK_SIZE_V1);
		expect(payload.packedCodes.byteLength).toBe(384);
		expect(payload.scales.byteLength).toBe(96);
		expect(payload.totalPayloadBytes).toBe(480);
		const rec = unpackInt4BlockwiseV1(payload);
		let dot = 0;
		let na = 0;
		let nb = 0;
		for (let i = 0; i < 768; i++) {
			dot += vec[i]! * rec[i]!;
			na += vec[i]! * vec[i]!;
			nb += rec[i]! * rec[i]!;
		}
		expect(dot / Math.sqrt(na * nb)).toBeGreaterThan(0.99);
		expect(packBinarySignV1(vec).byteLength).toBe(96);
	});

	it('splits and rejoins UINT8 high/low nibbles (181 -> bucket 11, residual 5)', () => {
		expect(splitUint8NibblesV1(181)).toEqual({
			high: 11,
			low: 5,
			intervalLo: 176,
			intervalHi: 191
		});
		expect(joinUint8NibblesV1(11, 5)).toBe(181);
	});
});
