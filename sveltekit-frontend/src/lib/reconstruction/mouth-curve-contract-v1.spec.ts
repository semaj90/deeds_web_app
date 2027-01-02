import { describe, expect, it } from 'vitest';
import {
	MOUTH_CURVE_CONTRACT_REVISION_V1,
	VISEME_PRESETS_V1,
	buildMouthCurvePatchV1,
	evaluateCubicBezier3V1,
	evaluateMouthSurfaceBatchV1,
	evaluateMouthSurfaceV1,
	packExpressionWeightsUint4V1,
	packMorphWeightsUint4V1,
	sampleVisemeTimelineAtUsV1,
	unpackMorphWeightsUint4V1
} from './mouth-curve-contract-v1.js';

describe('mouth-curve-contract-v1', () => {
	it('evaluates cubic Bezier & bilinear mouth surface matching exact endpoints and midpoint', () => {
		const patch = buildMouthCurvePatchV1({ viseme: 'AA', opening: 0.85, smile: 0.1, width: 1.0 });
		expect(patch.schema).toBe(MOUTH_CURVE_CONTRACT_REVISION_V1);
		expect(patch.provenance).toBe('DEMONSTRATIVE_ONLY');
		expect(patch.canonicalAuthority).toBe(false);

		expect(evaluateCubicBezier3V1(0, patch.upper)).toEqual(patch.upper[0]);
		expect(evaluateCubicBezier3V1(1, patch.upper)).toEqual(patch.upper[3]);

		const topMid = evaluateMouthSurfaceV1(0.5, 0, patch.upper, patch.lower);
		const botMid = evaluateMouthSurfaceV1(0.5, 1, patch.upper, patch.lower);
		expect(topMid[1]).toBeGreaterThan(botMid[1]);

		const batch = evaluateMouthSurfaceBatchV1(new Float32Array([0.5, 0, 0.5, 1]), patch.upper, patch.lower);
		expect(batch[1]).toBeCloseTo(topMid[1], 6);
		expect(batch[4]).toBeCloseTo(botMid[1], 6);
	});

	it('interpolates viseme keyframes smoothly by microsecond framePtsUs', () => {
		const mid = sampleVisemeTimelineAtUsV1(
			[
				{ framePtsUs: 0, viseme: 'REST' },
				{ framePtsUs: 1_000_000, viseme: 'AA' }
			],
			500_000
		);
		expect(mid.opening).toBeCloseTo((VISEME_PRESETS_V1.REST.opening + VISEME_PRESETS_V1.AA.opening) / 2, 5);
		expect(mid.provenance).toBe('DEMONSTRATIVE_ONLY');
	});

	it('packs/unpacks morph weights as LOW_NIBBLE_FIRST uint4 and rejects non-zero tail nibbles', () => {
		const packed = packExpressionWeightsUint4V1({ blinkLeft: 1, blinkRight: 0, mouthOpen: 0.6, smile: 0.2, browRaise: 1 });
		expect(packed.byteLength).toBe(3);
		const unpacked = unpackMorphWeightsUint4V1(packed, 5);
		expect(unpacked[0]).toBe(1);
		expect(unpacked[1]).toBe(0);
		expect(unpacked[2]).toBeCloseTo(0.6, 2);
		expect(unpacked[4]).toBe(1);

		const bad = packMorphWeightsUint4V1([0.5]);
		bad[0] |= 0xf0;
		expect(() => unpackMorphWeightsUint4V1(bad, 1)).toThrow('MORPH_PACKED_NONZERO_TAIL_NIBBLE');
	});
});
