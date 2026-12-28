import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { addEvidenceMarker, createCalibratedGroup, measureMarkerWorldDiameterM } from './three-calibrated-markers.js';
import {
	applyTransform,
	calibrate,
	calibrateSimilarity3d,
	markerDiameterM,
	solveSimilarity3d,
	solveTwoAnchorTransform,
	type CalibrationAnchor
} from './calibration.js';

const dist = (a: readonly number[], b: readonly number[]) =>
	Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Splat-space anchors with a known true transform: scale 2.5, yaw 0.7 rad, translation (4, 1, -3)
const TRUE_SCALE = 2.5;
const TRUE_YAW = 0.7;
const TRUE_T = [4, 1, -3] as const;
function trueWorld(p: readonly [number, number, number]): [number, number, number] {
	const c = Math.cos(TRUE_YAW);
	const s = Math.sin(TRUE_YAW);
	const r = [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
	return [TRUE_SCALE * r[0] + TRUE_T[0], TRUE_SCALE * r[1] + TRUE_T[1], TRUE_SCALE * r[2] + TRUE_T[2]];
}

const SPLAT_PTS: Array<[number, number, number]> = [
	[0.1, 0.0, 0.2],
	[1.3, 0.4, -0.5],
	[-0.7, 0.9, 1.1],
	[2.0, -0.3, 0.6]
];

function anchors(): CalibrationAnchor[] {
	return SPLAT_PTS.map((p, i) => ({ id: `a${i}`, splat: p, worldM: trueWorld(p) }));
}

describe('solveTwoAnchorTransform', () => {
	it('recovers scale, yaw and translation from exact two-anchor data', () => {
		const t = solveTwoAnchorTransform(anchors()[0], anchors()[1]);
		expect(t.scale).toBeCloseTo(TRUE_SCALE, 9);
		expect(t.yawRad).toBeCloseTo(TRUE_YAW, 9);
		expect(t.translation[0]).toBeCloseTo(TRUE_T[0], 9);
		expect(t.translation[1]).toBeCloseTo(TRUE_T[1], 9);
		expect(t.translation[2]).toBeCloseTo(TRUE_T[2], 9);
	});

	it('maps both fitted anchors exactly onto their measured positions', () => {
		const a = anchors();
		const t = solveTwoAnchorTransform(a[0], a[1]);
		expect(dist(applyTransform(t, a[0].splat), a[0].worldM)).toBeLessThan(1e-9);
		expect(dist(applyTransform(t, a[1].splat), a[1].worldM)).toBeLessThan(1e-9);
	});

	it('throws on coincident anchors instead of returning a degenerate transform', () => {
		const a = anchors();
		expect(() => solveTwoAnchorTransform(a[0], { ...a[0], id: 'dup' })).toThrow(
			'CALIBRATION_ANCHORS_COINCIDE_IN_SPLAT_SPACE'
		);
	});
});

describe('calibrate', () => {
	it('passes with independent check anchors inside tolerance', () => {
		const r = calibrate(anchors(), 0.02);
		expect(r.pass).toBe(true);
		expect(r.maxResidualM).toBeLessThan(1e-6);
		expect(r.residualsM).toHaveLength(4);
	});

	it('fails when a check anchor is measured off by more than tolerance', () => {
		const a = anchors();
		a[3] = { ...a[3], worldM: [a[3].worldM[0] + 0.15, a[3].worldM[1], a[3].worldM[2]] };
		const r = calibrate(a, 0.02);
		expect(r.pass).toBe(false);
		expect(r.maxResidualM).toBeGreaterThan(0.1);
	});

	it('rejects fewer than two anchors', () => {
		expect(() => calibrate([anchors()[0]], 0.02)).toThrow('CALIBRATION_NEEDS_TWO_ANCHORS');
	});
});

describe('marker sizing in calibrated meters', () => {
	it('a 0.5 m object measures 0.5 m in the scene after the splat transform', () => {
		const a = anchors();
		const t = solveTwoAnchorTransform(a[0], a[1]);
		// Marker endpoints of a 0.5 m object, defined in splat space by the same scale ratio
		const diameter = markerDiameterM(0.5, { anchors: a, toleranceM: 0.02 });
		const p0 = a[0].splat;
		// Choose a splat-space offset whose calibrated length is exactly `diameter`
		const offsetSplat: [number, number, number] = [diameter / TRUE_SCALE, 0, 0];
		const p1: [number, number, number] = [p0[0] + offsetSplat[0], p0[1], p0[2]];
		const measured = dist(applyTransform(t, p0), applyTransform(t, p1));
		expect(measured).toBeCloseTo(0.5, 6);
	});

	it('rejects non-positive or non-finite sizes', () => {
		const calibration = { anchors: anchors(), toleranceM: 0.02 };
		expect(() => markerDiameterM(0, calibration)).toThrow('MARKER_SIZE_MUST_BE_POSITIVE_METERS');
		expect(() => markerDiameterM(-1, calibration)).toThrow('MARKER_SIZE_MUST_BE_POSITIVE_METERS');
		expect(() => markerDiameterM(Number.NaN, calibration)).toThrow('MARKER_SIZE_MUST_BE_POSITIVE_METERS');
	});
});

describe('calibration receipt fails closed', () => {
	it('records per-anchor residuals and independent check count', () => {
		const r = calibrate(anchors(), 0.02);
		expect(r.residualsM.map((x) => x.id)).toEqual(['a0', 'a1', 'a2', 'a3']);
		expect(r.independentCheckCount).toBe(2);
		expect(r.failureReason).toBeNull();
	});

	it('does not pass on the two fitted anchors alone', () => {
		const r = calibrate(anchors().slice(0, 2), 0.02);
		expect(r.pass).toBe(false);
		expect(r.failureReason).toBe('NO_INDEPENDENT_CHECK_ANCHOR');
	});

	it('does not count a re-entered fit anchor as an independent check', () => {
		const a = anchors();
		const r = calibrate([a[0], a[1], { ...a[0], id: 'copy' }], 0.02);
		expect(r.pass).toBe(false);
		expect(r.independentCheckCount).toBe(0);
	});

	it('rejects degenerate, non-finite and ambiguous input', () => {
		const a = anchors();
		const vertical = { id: 'up', splat: [0.1, 2, 0.2] as const, worldM: [1, 5, 1] as const };
		expect(() => calibrate([a[0], vertical, a[2]], 0.02)).toThrow('CALIBRATION_ANCHORS_VERTICAL_UNSUPPORTED');
		expect(() => calibrate([a[0], { ...a[1], worldM: a[0].worldM }, a[2]], 0.02)).toThrow(
			'CALIBRATION_ANCHORS_COINCIDE_IN_WORLD_SPACE'
		);
		expect(() => calibrate([a[0], a[1], { ...a[2], worldM: [Number.NaN, 0, 0] }], 0.02)).toThrow(
			'CALIBRATION_ANCHOR_NOT_FINITE'
		);
		expect(() => calibrate(a, Number.POSITIVE_INFINITY)).toThrow('CALIBRATION_TOLERANCE_INVALID');
		expect(() => calibrate([a[0], a[1], { ...a[2], id: 'a0' }], 0.02)).toThrow(
			'CALIBRATION_ANCHOR_IDS_NOT_UNIQUE'
		);
	});

	it('never yields a metric marker size for an uncalibrated or failed splat', () => {
		const a = anchors();
		const off = { ...a[2], worldM: [a[2].worldM[0] + 1, a[2].worldM[1], a[2].worldM[2]] as const };
		for (const calibration of [
			null,
			undefined,
			{ anchors: a.slice(0, 2), toleranceM: 0.02 },
			{ anchors: [a[0], a[1], off], toleranceM: 0.02 }
		]) {
			expect(() => markerDiameterM(0.5, calibration)).toThrow('SPLAT_UNCALIBRATED_NO_METRIC_SIZE');
		}
	});
});

describe('full-rotation similarity fit', () => {
	// Synthetic truth built with Three.js, independent of the solver's own rotation math.
	const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.9, -2.1, 0.4, 'XYZ'));
	const truth = new THREE.Matrix4().compose(new THREE.Vector3(4, 1, -3), q, new THREE.Vector3(2.5, 2.5, 2.5));
	const at = (id: string, splat: [number, number, number]): CalibrationAnchor => ({
		id,
		splat,
		worldM: new THREE.Vector3(...splat).applyMatrix4(truth).toArray()
	});
	const fit = () => [at('f0', [0, 0, 0]), at('f1', [2, 0.1, 0]), at('f2', [0.3, 1.5, 0.2]), at('f3', [0.2, 0.1, 1.8])];
	const checks = () => [at('c0', [1, 0.8, 0.9])];
	const nudge = (a: CalibrationAnchor, dx: number): CalibrationAnchor => ({
		...a,
		worldM: [a.worldM[0] + dx, a.worldM[1], a.worldM[2]]
	});

	it('recovers pitch, roll, yaw, scale and translation that the yaw-only fit cannot', () => {
		const r = calibrateSimilarity3d(fit(), checks(), 0.02);
		expect(r.pass).toBe(true);
		expect(r.independentCheckCount).toBe(1);
		expect(r.maxResidualM).toBeLessThan(1e-8);
		expect(r.transform.scale).toBeCloseTo(2.5, 9);
		expect(Math.abs(new THREE.Quaternion(...r.transform.rotation).dot(q))).toBeCloseTo(1, 9);
		r.transform.translation.forEach((v, i) => expect(v).toBeCloseTo([4, 1, -3][i], 8));
		expect(calibrate([...fit(), ...checks()], 0.02).pass).toBe(false);
	});

	it('works from three coplanar fit anchors', () => {
		expect(calibrateSimilarity3d(fit().slice(0, 3), checks(), 0.02).pass).toBe(true);
	});

	it('reports per-anchor, max and RMS residuals for noisy measurements', () => {
		const noisy = fit().map((a, i) => nudge(a, i % 2 === 0 ? 0.01 : -0.01));
		const loose = calibrateSimilarity3d(noisy, checks(), 0.05);
		expect(loose.pass).toBe(true);
		expect(loose.residualsM.map((x) => x.role)).toEqual(['fit', 'fit', 'fit', 'fit', 'check']);
		expect(loose.rmsResidualM).toBeGreaterThan(0);
		expect(loose.rmsResidualM).toBeLessThanOrEqual(loose.maxResidualM);
		expect(calibrateSimilarity3d(noisy, checks(), 0.001).failureReason).toBe('RESIDUAL_EXCEEDS_TOLERANCE');
	});

	it('keeps check anchors out of the fit and fails when one disagrees', () => {
		const r = calibrateSimilarity3d(fit(), [nudge(checks()[0], 0.2)], 0.02);
		expect(r.failureReason).toBe('RESIDUAL_EXCEEDS_TOLERANCE');
		expect(r.transform).toEqual(solveSimilarity3d(fit()));
		expect(r.residualsM[4].residualM).toBeCloseTo(0.2, 6);
	});

	it('does not pass without an independent check anchor', () => {
		const onFitPoint = { ...fit()[0], id: 'copy' };
		for (const check of [[], [onFitPoint], [at('mid', [1, 0.05, 0])]]) {
			expect(calibrateSimilarity3d(fit(), check, 0.02).failureReason).toBe('NO_INDEPENDENT_CHECK_ANCHOR');
		}
	});

	it('fails a mirrored non-coplanar correspondence set', () => {
		const mirrored = [...fit(), ...checks()].map(
			(a): CalibrationAnchor => ({ ...a, worldM: [-a.worldM[0], a.worldM[1], a.worldM[2]] })
		);
		expect(calibrateSimilarity3d(mirrored.slice(0, 4), mirrored.slice(4), 0.02).pass).toBe(false);
	});

	it('throws on degenerate, non-finite and ambiguous input', () => {
		const f = fit();
		const line = [at('l0', [0, 0, 0]), at('l1', [1, 1, 1]), at('l2', [2, 2, 2])];
		expect(() => solveSimilarity3d(f.slice(0, 2))).toThrow('CALIBRATION_NEEDS_THREE_FIT_ANCHORS');
		expect(() => solveSimilarity3d(line)).toThrow('CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_SPLAT_SPACE');
		expect(() => solveSimilarity3d(f.map((a) => ({ ...a, splat: f[0].splat })))).toThrow(
			'CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_SPLAT_SPACE'
		);
		expect(() => solveSimilarity3d(f.slice(0, 3).map((a, i) => ({ ...a, worldM: line[i].worldM })))).toThrow(
			'CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_WORLD_SPACE'
		);
		expect(() => calibrateSimilarity3d(f, [{ ...checks()[0], worldM: [Number.NaN, 0, 0] }], 0.02)).toThrow(
			'CALIBRATION_ANCHOR_NOT_FINITE'
		);
		expect(() => calibrateSimilarity3d(f, [{ ...checks()[0], id: 'f0' }], 0.02)).toThrow(
			'CALIBRATION_ANCHOR_IDS_NOT_UNIQUE'
		);
		expect(() => calibrateSimilarity3d(f, checks(), 0)).toThrow('CALIBRATION_TOLERANCE_INVALID');
	});

	it('does not mutate its inputs', () => {
		const [f, c] = [fit(), checks()];
		const before = JSON.stringify([f, c]);
		calibrateSimilarity3d(f, c, 0.02);
		expect(JSON.stringify([f, c])).toBe(before);
	});
});

describe('Three.js marker adapter', () => {
	const calibration = { anchors: anchors(), toleranceM: 0.02 };

	it('a 0.5 m object marker measures 0.5 m in the calibrated scene', () => {
		const scene = new THREE.Scene();
		const frame = createCalibratedGroup(calibrate(calibration.anchors, 0.02).transform);
		scene.add(frame);
		const mesh = addEvidenceMarker(scene, { id: 'm', realSizeM: 0.5, positionM: [1, 0, 1] }, calibration);
		scene.updateMatrixWorld(true);
		expect(frame.scale.x).toBeCloseTo(TRUE_SCALE, 9);
		expect(measureMarkerWorldDiameterM(mesh)).toBeCloseTo(0.5, 6);
	});

	it('adds nothing to the scene without a calibration', () => {
		const scene = new THREE.Scene();
		expect(() => addEvidenceMarker(scene, { id: 'm', realSizeM: 0.5, positionM: [0, 0, 0] }, null)).toThrow(
			'SPLAT_UNCALIBRATED_NO_METRIC_SIZE'
		);
		expect(scene.children).toHaveLength(0);
	});
});
