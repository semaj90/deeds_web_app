import { describe, expect, it } from 'vitest';
import { initialEncoderSettingsV1, lockSceneV1, projectPoseV1, readSceneV1 } from './scene-encoder-project-v1.js';
import { splineToCameraTrackV1 } from './scene-camera-spline-v1.js';

/** Hashes recorded before the v2 manifest existed. They must never change. */
describe('v1 scene manifest golden hashes', () => {
	it('keeps earlier hashes and stays readable', async () => {
		const base = initialEncoderSettingsV1();
		const eight = await lockSceneV1(base);
		const twenty = await lockSceneV1({ ...base, durationMs: 20000, fps: 24, frame: 479 });
		expect([eight.sha256, twenty.sha256]).toEqual(['69b759ef795d4f0987f431af80292193b3e25e26518284faee0b8b937c79af95', 'd162bdc510d1827b12d3e8fa077b206926e1f5eca0b7a5205562703a565baed2']);
		expect(await readSceneV1(JSON.stringify(eight))).toEqual(eight.manifest.settings);
	});
});

describe('v2 scene manifest', () => {
	it('keeps roll, projection and one quaternion sign, and reads back', async () => {
		const q: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
		const points = [
			{ t: 0, position: [0, 5, 10] as [number, number, number], lookAt: [0, 0, 0] as [number, number, number], quaternion: q, projection: 'orthographic' as const, orthoHeight: 12 },
			{ t: 8000, position: [5, 5, 10] as [number, number, number], lookAt: [0, 0, 0] as [number, number, number] }
		];
		const lock = await lockSceneV1({ ...initialEncoderSettingsV1(), cameraSpline: points });
		const negated = points.map((p) => (p.quaternion ? { ...p, quaternion: q.map((v) => 0 - v) as typeof q } : p));
		expect(lock.manifest.schema).toBe('scene-encoder-project-v2');
		expect((await lockSceneV1({ ...initialEncoderSettingsV1(), cameraSpline: negated })).sha256).toBe(lock.sha256);
		expect((await readSceneV1(JSON.stringify(lock))).cameraSpline).toEqual(lock.manifest.settings.cameraSpline);
		expect(projectPoseV1(lock.manifest.settings, 0).position).toEqual([0, 5, 10]);
	});

	it('refuses to merge two points onto one key step', () => {
		const point = (t: number, x: number) => ({ t, position: [x, 5, 10] as [number, number, number], lookAt: [0, 0, 0] as [number, number, number] });
		expect(() => splineToCameraTrackV1([point(0, 0), point(10, 1), point(8000, 2)])).toThrow('closer than');
	});
});
