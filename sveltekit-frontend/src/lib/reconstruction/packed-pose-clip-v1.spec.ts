import { packedPoseKeyframesV1 } from './packed-pose-clip-v1.js';
import { describe, expect, it } from 'vitest';
import { createPackedPoseClipV1, packPoseV1, unpackPoseV1, type PoseBoundsV1, type PoseV1 } from './packed-pose-clip-v1.js';

const lo: PoseBoundsV1 = [-5, -5, -5, 0, 0, 0];
const hi: PoseBoundsV1 = [5, 5, 5, 2, 2, 2];
const at = (x: number): PoseV1 => [x, 0, 0, 0, 0, 0, 1, 1, 1, 1];

describe('packed pose clip v1', () => {
	it('keeps 4,096 rotations within 0.4 degrees and positions within 0.1 mm', () => {
		let worst = 0;
		for (let i = 0; i < 4096; i++) {
			const q = [Math.sin(i), Math.cos(i * 3), Math.cos(i * 7), Math.sin(i * 11)] as const;
			const out = unpackPoseV1(packPoseV1([1, 2, -3, ...q, 1, 1, 1], lo, hi), lo, hi);
			const dot = Math.abs(q.reduce((sum, value, j) => sum + value * out[3 + j]!, 0) / Math.hypot(...q));
			worst = Math.max(worst, (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI);
			expect(Math.abs(out[2] + 3)).toBeLessThan(0.0001);
		}
		expect(worst).toBeLessThan(0.4);
	});

	it('stores 120 samples in 1,920 bytes and evicts the least recently used pose', () => {
		const clip = createPackedPoseClipV1(Array.from({ length: 120 }, (_, i) => at(i / 60)), lo, hi);
		expect(clip.data.byteLength).toBe(1920);
		for (let i = 0; i < 8; i++) clip.read(i);
		clip.read(0);
		clip.read(8); // evicts 1, not 0
		clip.read(0);
		expect(clip.stats).toEqual({ hits: 2, misses: 9 });
		clip.read(1);
		expect(clip.stats.misses).toBe(10);
	});

	it('rejects bad poses, bounds and indexes', () => {
		expect(() => packPoseV1(at(6), lo, hi)).toThrow('PACKED_POSE_OUT_OF_BOUNDS');
		expect(() => packPoseV1([0, 0, 0, 0, 0, 0, 0, 1, 1, 1], lo, hi)).toThrow('PACKED_POSE_INVALID');
		expect(() => createPackedPoseClipV1([at(0)], lo, hi).read(1)).toThrow('PACKED_POSE_INDEX_INVALID');
	});
});

describe('packedPoseKeyframesV1', () => {
	it('keeps time, position and heading', () => {
		const half = Math.PI / 4;
		const clip = createPackedPoseClipV1([[0, 0, 0, 0, 0, 0, 1, 1, 1, 1], [1, 0, 0, 0, Math.sin(half), 0, Math.cos(half), 1, 1, 1]], [0, 0, 0, 1, 1, 1], [1, 0, 0, 1, 1, 1]);
		const [first, second] = packedPoseKeyframesV1(clip, 250);
		expect(first).toMatchObject({ tMs: 0, positionMeters: [0, 0, 0] });
		expect(second).toMatchObject({ tMs: 250, positionMeters: [1, 0, 0] });
		expect(second!.yawRad).toBeCloseTo(Math.PI / 2, 2);
	});
});
