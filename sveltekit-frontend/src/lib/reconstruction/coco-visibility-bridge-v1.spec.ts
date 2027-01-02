import { describe, expect, it } from 'vitest';
import {
	COCO_VISIBILITY_BRIDGE_REVISION_V1,
	atlasToCocoVisibilityV1,
	cocoToAtlasVisibilityV1,
	convertAtlasSkeletonVisibilityToCoco17V1,
	convertCoco17VisibilityToAtlasV1
} from './coco-visibility-bridge-v1.js';

describe('coco-visibility-bridge-v1 (Phase 6)', () => {
	it('maps Atlas visible=1/occluded=2 <-> COCO visible=2/occluded=1 losslessly', () => {
		expect(COCO_VISIBILITY_BRIDGE_REVISION_V1).toBe('atlas-coco17-visibility-bridge-v1');
		expect(atlasToCocoVisibilityV1(0)).toBe(0);
		expect(atlasToCocoVisibilityV1(1)).toBe(2);
		expect(atlasToCocoVisibilityV1(2)).toBe(1);
		expect(cocoToAtlasVisibilityV1(0)).toBe(0);
		expect(cocoToAtlasVisibilityV1(1)).toBe(2);
		expect(cocoToAtlasVisibilityV1(2)).toBe(1);

		const atlas17 = Uint8Array.of(1, 1, 1, 2, 2, 1, 1, 2, 0, 1, 1, 1, 2, 1, 0, 2, 1);
		const coco17 = convertAtlasSkeletonVisibilityToCoco17V1(atlas17);
		expect(Array.from(coco17)).toEqual([2, 2, 2, 1, 1, 2, 2, 1, 0, 2, 2, 2, 1, 2, 0, 1, 2]);
		expect(convertCoco17VisibilityToAtlasV1(coco17)).toEqual(atlas17);
	});

	it('fails closed on wrong landmark count or out-of-range visibility code', () => {
		expect(() => atlasToCocoVisibilityV1(3)).toThrow(RangeError);
		expect(() => cocoToAtlasVisibilityV1(-1)).toThrow(RangeError);
		expect(() => convertAtlasSkeletonVisibilityToCoco17V1([1, 2, 0])).toThrow('EXPECTED_17_LANDMARKS');
	});
});
