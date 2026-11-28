import { describe, expect, it } from 'vitest';
import {
	evaluateDestructiblesAtTimeV1,
	evaluateMoonStateV1,
	evaluateSplineMotionV1,
	evaluateVideoTracksAtTimeV1,
} from './scene-timeline-evaluator-v1';

describe('scene-timeline-evaluator-v1', () => {
	it('evaluates moon, spline, actor tracks, and destructible state deterministically', () => {
		const moon = evaluateMoonStateV1(
			{ start_az_el: [120, 18], end_az_el: [145, 32], duration_ms: 60000, color: '#b8d0ff', intensity: 0.45 },
			30000,
		);
		expect(moon.azimuthDeg).toBeCloseTo(132.5, 5);
		expect(moon.elevationDeg).toBeCloseTo(25, 5);

		const car = evaluateSplineMotionV1(
			{ id: 'car_pass_01', asset_key: 'assets/sedan.glb', points: [[-10, 0, 4], [10, 0, 4]], t_start_ms: 2000, t_end_ms: 6000, headlights: true },
			4000,
		);
		expect(car.active).toBe(true);
		expect(car.position).toEqual([0, 0, 4]);
		expect(car.tangent).toEqual([1, 0, 0]);
		expect(car.headlights).toBe(true);

		const actors = evaluateVideoTracksAtTimeV1(
			[
				{ t_ms: 1000, actor_id: 'a1', pos: [0, 0, 0], yaw_rad: 0, source_frame: 'f1.jpg' },
				{ t_ms: 3000, actor_id: 'a1', pos: [4, 0, 2], yaw_rad: 1, source_frame: 'f2.jpg' },
			],
			2000,
		);
		expect(actors[0].position).toEqual([2, 0, 1]);
		expect(actors[0].yawRad).toBeCloseTo(0.5, 5);

		const dest = evaluateDestructiblesAtTimeV1(
			[{ id: 'win_01', intact_key: 'intact.glb', shards_key: 'shards.glb', trigger_id: 't1', t_break_ms: 4500 }],
			5000,
		);
		expect(dest[0].state).toBe('shattered');
		expect(dest[0].assetKey).toBe('shards.glb');
	});
});
