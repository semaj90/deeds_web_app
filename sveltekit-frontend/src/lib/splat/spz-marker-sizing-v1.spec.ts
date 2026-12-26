import { describe, expect, it } from 'vitest';
import type { CalibrationAnchor } from './calibration.js';
import {
	resolveSpzMarkerSizingV1,
	screenPixelsToWorldV1,
	spzMarkerWorldDiametersV1,
} from './spz-marker-sizing-v1.js';

const anchors: CalibrationAnchor[] = [
	{ id: 'a', splat: [0, 0, 0], worldM: [0, 0, 0] },
	{ id: 'b', splat: [1, 0, 0], worldM: [2, 0, 0] },
	{ id: 'c', splat: [0, 0, 1], worldM: [0, 0, 2] },
];
const passing = { anchors, toleranceM: 0.02 };

describe('resolveSpzMarkerSizingV1', () => {
	it('sizes in meters with a passing calibration and an object size', () => {
		expect(resolveSpzMarkerSizingV1(passing, 0.5)).toMatchObject({ mode: 'METRIC', diameterM: 0.5 });
	});

	it('keeps handles when calibrated but no object size is known', () => {
		for (const size of [null, undefined, 0, -1, Number.NaN]) {
			expect(resolveSpzMarkerSizingV1(passing, size)).toMatchObject({ mode: 'HANDLE', reason: 'NO_OBJECT_SIZE' });
		}
	});

	it('labels missing or failing calibration as uncalibrated', () => {
		const failing = { anchors: anchors.slice(0, 2), toleranceM: 0.02 };
		for (const calibration of [null, failing]) {
			const sizing = resolveSpzMarkerSizingV1(calibration, 0.5);
			expect(sizing).toMatchObject({ mode: 'HANDLE', reason: 'UNCALIBRATED' });
			expect(sizing.label).toContain('uncalibrated');
		}
	});
});

describe('marker world diameters', () => {
	it('keeps handles a constant pixel size as the camera moves', () => {
		const sizing = resolveSpzMarkerSizingV1(null, null);
		const near = spzMarkerWorldDiametersV1(sizing, 1, 45, 600);
		const far = spzMarkerWorldDiametersV1(sizing, 10, 45, 600);
		expect(far.glyph / near.glyph).toBeCloseTo(10);
		expect(near.glyph / screenPixelsToWorldV1(1, 1, 45, 600)).toBeCloseTo(28);
		expect(near.hit / screenPixelsToWorldV1(1, 1, 45, 600)).toBeCloseTo(44);
	});

	it('does not change metric glyph size with distance', () => {
		const sizing = resolveSpzMarkerSizingV1(passing, 0.5);
		expect(spzMarkerWorldDiametersV1(sizing, 1, 45, 600).glyph).toBe(0.5);
		expect(spzMarkerWorldDiametersV1(sizing, 100, 45, 600).glyph).toBe(0.5);
		expect(spzMarkerWorldDiametersV1(sizing, 100, 45, 600).hit).toBeGreaterThan(0.5);
	});

	it('returns zero for a degenerate viewport or distance', () => {
		expect(screenPixelsToWorldV1(28, 0, 45, 600)).toBe(0);
		expect(screenPixelsToWorldV1(28, 1, 45, 0)).toBe(0);
	});
});
