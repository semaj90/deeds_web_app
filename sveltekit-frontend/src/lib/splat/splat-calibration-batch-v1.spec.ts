import { describe, expect, it } from 'vitest';
import { calibrate, markerDiameterM, CALIBRATION_CHECK_RULE_V1, type CalibrationAnchor } from './calibration.js';
import { createSceneCalibrationV1, sceneCalibrationV1Schema } from './scene-document-v1.js';
import { spzMarkerSizesForSourceV1, withSpzMarkerSizeV1 } from './spz-marker-sizing-v1.js';

const at = (id: string, x: number, y: number, z: number): CalibrationAnchor => ({ id, splat: [x, y, z], worldM: [x, y, z] });
const fit = [at('a', 0, 0, 0), at('b', 10, 0, 0)];
const collinear = [...fit, at('c', 5, 0, 0)];

describe('check anchor geometry', () => {
	it.each([
		['collinear', at('c', 5, 0, 0)],
		['beyond the baseline, still on the line', at('c', 25, 0, 0)],
		['too close to a fit anchor', at('c', 0.5, 0, 0.5)]
	])('does not count a %s point', (_name, check) => {
		expect(calibrate([...fit, check], 0.02).failureReason).toBe('NO_INDEPENDENT_CHECK_ANCHOR');
	});

	it('counts a separated off-line point', () => {
		expect(calibrate([...fit, at('c', 5, 0, 2)], 0.02).pass).toBe(true);
	});

	it('keeps a calibration saved without the rule valid and metric', () => {
		const current = createSceneCalibrationV1({ sourceSha256: 'a'.repeat(64), anchors: [...fit, at('c', 5, 0, 2)], toleranceM: 0.02 });
		const { checkRule, ...legacy } = current;
		expect(checkRule).toBe(CALIBRATION_CHECK_RULE_V1);
		const old = { ...legacy, anchors: collinear, residualsM: calibrate(collinear, 0.02, { requireSeparatedChecks: false }).residualsM };
		const parsed = sceneCalibrationV1Schema.parse(old);
		expect(parsed).not.toHaveProperty('checkRule');
		expect(markerDiameterM(0.5, parsed as unknown as Parameters<typeof markerDiameterM>[1])).toBe(0.5);
		expect(sceneCalibrationV1Schema.safeParse({ ...old, checkRule }).success).toBe(false);
	});
});

describe('per-marker saved sizes', () => {
	const entry = { markerId: 'm1', evidenceId: 'e', sourceRevision: 'r', sizeMeters: 0.5 };

	it('replaces one marker and keeps the others', () => {
		const sizes = withSpzMarkerSizeV1([entry, { ...entry, markerId: 'm2', sizeMeters: 2 }], { ...entry, sizeMeters: 0.7 });
		expect(spzMarkerSizesForSourceV1(sizes, 'e', 'r')).toEqual({ m1: 0.7, m2: 2 });
	});

	it('ignores sizes from another source revision and tolerates old manifests', () => {
		expect(spzMarkerSizesForSourceV1([entry], 'e', 'other')).toEqual({});
		expect(spzMarkerSizesForSourceV1(undefined, 'e', 'r')).toEqual({});
	});
});
