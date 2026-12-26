import { describe, expect, it } from 'vitest';
import {
	computePairwiseDistancesV1,
	computeReprojectionErrorV1,
	projectPoint3dV1,
	type Mat3,
} from './camera-projection-math-v1.js';

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

describe('camera-projection-math-v1', () => {
	it('projects 3D points through K[R|t] and rejects points behind camera', () => {
		const K = { fx: 800, fy: 800, cx: 640, cy: 360 };
		const pose = { R: IDENTITY, t: [0, 0, 0] as const };
		const p = projectPoint3dV1(K, pose, [1, 0.5, 4]);
		expect(p.u).toBeCloseTo(840, 6);
		expect(p.v).toBeCloseTo(460, 6);
		expect(p.depthZ).toBe(4);
		expect(() => projectPoint3dV1(K, pose, [0, 0, -1])).toThrow(/POINT_BEHIND_CAMERA/);
	});

	it('computes exact RMSE reprojection error', () => {
		const K = { fx: 500, fy: 500, cx: 320, cy: 240 };
		const pose = { R: IDENTITY, t: [0, 0, 0] as const };
		const err = computeReprojectionErrorV1([
			{ K, pose, worldPoint: [0, 0, 5], observedPx: [323, 244] },
		]);
		expect(err.count).toBe(1);
		expect(err.sumSquaredPx).toBeCloseTo(25, 6);
		expect(err.rmsePx).toBeCloseTo(5, 6);
	});

	it('computes pairwise distance matrix matching sqrt(3^2 + 2.3^2) = 3.780m and rejects mismatched frames', () => {
		const res = computePairwiseDistancesV1([
			{ id: 'A', positionM: [1.2, 0.8, 0], uncertaintyM: 0.03, coordinateFrameId: 'enu-sf-1', calibrationRevision: 'cal-v1', sourceClass: 2 },
			{ id: 'B', positionM: [4.2, 3.1, 0], uncertaintyM: 0.04, coordinateFrameId: 'enu-sf-1', calibrationRevision: 'cal-v1', sourceClass: 2 },
		]);
		expect(res.distancesM[1]).toBeCloseTo(Math.hypot(3.0, 2.3), 6);
		expect(res.distancesM[1]).toBeCloseTo(3.7802116, 4);
		expect(res.uncertaintiesM[1]).toBeCloseTo(0.05, 6);
		expect(res.canonicalAuthority).toBe(false);

		expect(() =>
			computePairwiseDistancesV1([
				{ id: 'A', positionM: [0, 0, 0], uncertaintyM: 0, coordinateFrameId: 'f1', calibrationRevision: 'v1', sourceClass: 2 },
				{ id: 'B', positionM: [1, 0, 0], uncertaintyM: 0, coordinateFrameId: 'f2', calibrationRevision: 'v1', sourceClass: 2 },
			]),
		).toThrow(/COORDINATE_FRAME_MISMATCH/);
	});
});
