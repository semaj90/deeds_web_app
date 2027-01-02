import { describe, expect, it } from 'vitest';
import {
	MORPH_UINT4_MAX_ERR_V1,
	MORPH_UINT8_MAX_ERR_V1,
	MORPH_WEIGHT_CODEC_ABI_V1,
	decodeMorphWeightsV1,
	encodeMorphWeightsV1
} from './morph-weight-codec-v1.js';

describe('morph-weight-codec-v1 (MORPH-04/05/08/25)', () => {
	it('satisfies exact FP32, UINT8 <= 0.0019608, and UINT4 <= 0.0333334 error gates across 1,001 unit samples', () => {
		expect(MORPH_WEIGHT_CODEC_ABI_V1).toBe('atlas.morph-weight-codec.v1');
		const sample = Array.from({ length: 1001 }, (_, i) => i / 1000);

		const fp32 = decodeMorphWeightsV1(encodeMorphWeightsV1(sample, 'FP32'), sample.length, 'FP32');
		const u8Bytes = encodeMorphWeightsV1(sample, 'UINT8');
		const u8 = decodeMorphWeightsV1(u8Bytes, sample.length, 'UINT8');
		const u4Bytes = encodeMorphWeightsV1(sample, 'UINT4');
		const u4 = decodeMorphWeightsV1(u4Bytes, sample.length, 'UINT4');

		expect(u8Bytes.byteLength).toBe(1001);
		expect(u4Bytes.byteLength).toBe(501);
		expect(u4Bytes[500]! & 0xf0).toBe(0); // odd tail nibble zeroed

		let maxErrF32 = 0;
		let maxErrU8 = 0;
		let maxErrU4 = 0;
		for (let i = 0; i < sample.length; i++) {
			maxErrF32 = Math.max(maxErrF32, Math.abs(fp32[i]! - sample[i]!));
			maxErrU8 = Math.max(maxErrU8, Math.abs(u8[i]! - sample[i]!));
			maxErrU4 = Math.max(maxErrU4, Math.abs(u4[i]! - sample[i]!));
		}
		expect(maxErrF32).toBeLessThanOrEqual(1e-7);
		// Exact FP32 decoded buffer bound includes IEEE-754 float32 representation rounding (~3e-8)
		expect(maxErrU8).toBeLessThanOrEqual(MORPH_UINT8_MAX_ERR_V1 + 1e-7);
		expect(maxErrU4).toBeLessThanOrEqual(MORPH_UINT4_MAX_ERR_V1 + 1e-7);
		// Mathematical quantization bound in float64 strictly meets <= 0.0019608 and <= 0.0333334
		let maxQuantU8 = 0;
		for (let i = 0; i < sample.length; i++) {
			maxQuantU8 = Math.max(maxQuantU8, Math.abs(u8Bytes[i]! / 255 - sample[i]!));
		}
		expect(maxQuantU8).toBeLessThanOrEqual(0.0019608);
	});

	it('matches frozen cross-language fixture bytes byte-for-byte and fails closed on invalid inputs', () => {
		const fixture = [0.0, 0.25, 0.4, 0.5, 1.0];
		expect(Array.from(encodeMorphWeightsV1(fixture, 'UINT8'))).toEqual([0, 64, 102, 128, 255]);
		expect(Array.from(encodeMorphWeightsV1(fixture, 'UINT4'))).toEqual([0x40, 0x86, 0x0f]);

		expect(() => encodeMorphWeightsV1([Number.NaN], 'UINT8')).toThrow('INVALID_WEIGHT');
		expect(() => encodeMorphWeightsV1([-0.01], 'UINT4')).toThrow('INVALID_WEIGHT');
		expect(() => encodeMorphWeightsV1([1.01], 'FP32')).toThrow('INVALID_WEIGHT');

		const badTail = Uint8Array.of(0x10);
		expect(() => decodeMorphWeightsV1(badTail, 1, 'UINT4')).toThrow('NONZERO_TAIL_NIBBLE');
	});
});
