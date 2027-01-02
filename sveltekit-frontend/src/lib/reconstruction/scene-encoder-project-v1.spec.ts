// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	ENCODER_TRACK_V1, activeKeyframeV1, addKeyV1, buildKeyframeDocumentV1, frameKeyTimeV1, keyframeFrameV1,
	moveKeyV1, objectTransformAtV1, removeKeyV1, stepKeyframeFrameV1
} from './scene-encoder-keyframes-v1.js';
import { initialEncoderSettingsV1, lockSceneV1, readSceneV1 } from './scene-encoder-project-v1.js';
import { SCENE_ENCODER_PIXEL_FIXTURE_V1 } from './scene-pixel-impostor-v1.js';
import type { CameraSplinePointV1 } from './scene-camera-spline-v1.js';

const defaults = ENCODER_TRACK_V1.keyframes;
const key = { ...defaults[1]!, t: frameKeyTimeV1(2) };
const transform = { t: 0, position: [0, 0, 0] as [number, number, number], rotationYDeg: 0, scale: [1, 1, 1] as [number, number, number] };

describe('editable keys', () => {
	it('adds, moves and removes without mutating', () => {
		const added = addKeyV1(defaults, key);
		expect(added.map((k) => k.t)).toEqual([0, 66, 2500, 5000, 8000]);
		expect([keyframeFrameV1(1, added), activeKeyframeV1(2, added), stepKeyframeFrameV1(0, 1, added)]).toEqual([2, 1, 2]);
		expect(moveKeyV1(added, 1, 6000).map((k) => k.t)).toEqual([0, 2500, 5000, 6000, 8000]);
		expect(removeKeyV1(added, 1)).toEqual(defaults);
		expect(defaults).toHaveLength(4);
	});

	it('rejects collisions, unknown keys and too few keys', () => {
		expect(() => addKeyV1(defaults, defaults[0]!)).toThrow();
		expect(() => moveKeyV1(defaults, 1, 5000)).toThrow();
		expect(() => removeKeyV1(defaults, 9)).toThrow();
		expect(() => removeKeyV1(defaults.slice(0, 2), 0)).toThrow();
	});

	it('interpolates and holds object transforms', () => {
		const keys = [transform, { ...transform, t: 1000, position: [2, 0, 0] as [number, number, number] }];
		expect([-5, 500, 9000].map((ms) => objectTransformAtV1(keys, ms).position[0])).toEqual([0, 1, 2]);
		expect(objectTransformAtV1([transform], 500).scale).toEqual([1, 1, 1]);
	});

	it('leaves the default document names unchanged', () => {
		expect(buildKeyframeDocumentV1().keyframes.map((k) => k.name)).toContain('Facade Orbit');
		expect(buildKeyframeDocumentV1([], addKeyV1(defaults, key)).keyframes[1]!.name).toBe('Keyframe 2');
	});
});

describe('project round-trip', () => {
	const edited = () => ({
		...initialEncoderSettingsV1(),
		camera: { beatId: ENCODER_TRACK_V1.beatId, keyframes: addKeyV1(defaults, key) },
		objectTracks: [{ id: 'demo/vehicle', keys: [transform] }]
	});

	it('omits tracks for the default project', async () => {
		const lock = await lockSceneV1(initialEncoderSettingsV1());
		expect(lock.manifest.settings).not.toHaveProperty('objectTracks');
		expect(await readSceneV1(JSON.stringify(lock))).toEqual(lock.manifest.settings);
	});

	it('round-trips optional pixel representation settings without changing the default hash', async () => {
		const base = await lockSceneV1(initialEncoderSettingsV1());
		const withSprite = await lockSceneV1({ ...initialEncoderSettingsV1(), pixelFixture: { objectId: 'car-red', sourceSha256: SCENE_ENCODER_PIXEL_FIXTURE_V1.glbSha256, atlasSha256: SCENE_ENCODER_PIXEL_FIXTURE_V1.atlasSha256, profile: 'night', representation: 'sprite' } });
		expect(withSprite.manifest.settings.pixelFixture).toEqual({ objectId: 'car-red', sourceSha256: SCENE_ENCODER_PIXEL_FIXTURE_V1.glbSha256, atlasSha256: SCENE_ENCODER_PIXEL_FIXTURE_V1.atlasSha256, profile: 'night', representation: 'sprite' });
		expect(await readSceneV1(JSON.stringify(withSprite))).toEqual(withSprite.manifest.settings);
		expect(await lockSceneV1(initialEncoderSettingsV1())).toEqual(base);
	});

	it('round-trips edited keys and tracks and rejects tampering', async () => {
		const lock = await lockSceneV1(edited());
		expect(await readSceneV1(JSON.stringify(lock))).toEqual(lock.manifest.settings);
		const tampered = structuredClone(lock);
		tampered.manifest.settings.objectTracks![0]!.keys[0]!.position[0] = 4;
		await expect(readSceneV1(JSON.stringify(tampered))).rejects.toThrow('integrity');
	});

	it('rejects off-frame, unordered, too few keys and unresolved tracks', async () => {
		const s = edited();
		const withKeys = (keyframes: typeof defaults) => lockSceneV1({ ...s, camera: { ...s.camera, keyframes } });
		await expect(withKeys([defaults[0]!, { ...key, t: 67 }])).rejects.toThrow();
		await expect(withKeys([defaults[1]!, defaults[0]!])).rejects.toThrow();
		await expect(withKeys([defaults[0]!])).rejects.toThrow();
		await expect(lockSceneV1({ ...s, objectTracks: [{ id: 'blockout/nope', keys: [transform] }] })).rejects.toThrow();
		await expect(lockSceneV1({ ...s, objectTracks: [{ id: 'demo/vehicle', keys: [transform, transform] }] })).rejects.toThrow();
	});
});

describe('project duration', () => {
	it('keeps 30 fps implicit and bounds frames by the chosen rate', async () => {
		const base = initialEncoderSettingsV1();
		expect(await lockSceneV1({ ...base, fps: 30 })).toEqual(await lockSceneV1(base));
		const lock = await lockSceneV1({ ...base, fps: 24, frame: 191 });
		expect(lock.manifest.fps).toBe(24);
		expect(await readSceneV1(JSON.stringify(lock))).toEqual(lock.manifest.settings);
		await expect(lockSceneV1({ ...base, fps: 24, frame: 192 })).rejects.toThrow();
		await expect(lockSceneV1({ ...base, fps: 60 })).rejects.toThrow();
	});

	it('gives 8 s the same bytes whether or not it is named', async () => {
		const plain = await lockSceneV1(initialEncoderSettingsV1());
		expect(await lockSceneV1({ ...initialEncoderSettingsV1(), durationMs: 8000 })).toEqual(plain);
	});

	it('round-trips 20 s and rejects times past the end', async () => {
		const base = initialEncoderSettingsV1();
		const lock = await lockSceneV1({ ...base, durationMs: 20000, frame: 599 });
		expect([lock.manifest.durationMs, lock.manifest.actions[0]!.endMs]).toEqual([20000, 20000]);
		expect(await readSceneV1(JSON.stringify(lock))).toEqual(lock.manifest.settings);
		await expect(lockSceneV1({ ...base, frame: 240 })).rejects.toThrow();
		await expect(lockSceneV1({ ...base, durationMs: 21000 })).rejects.toThrow();
		await expect(lockSceneV1({ ...base, objectTracks: [{ id: 'demo/vehicle', keys: [{ ...transform, t: 9000 }] }] })).rejects.toThrow();
	});

	it('keeps legacy manifests stable and round-trips orthographic roll in v2', async () => {
		const base = initialEncoderSettingsV1();
		const legacy = await lockSceneV1(base);
		expect(legacy.manifest.schema).toBe('scene-encoder-project-v1');
		expect(legacy.manifest.settings).not.toHaveProperty('cameraSpline');
		const q = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as [number, number, number, number];
		const cameraSpline: CameraSplinePointV1[] = [
			{ position: [0, 2, 8], lookAt: [0, 0, 0], projection: 'orthographic', orthoHeight: 6, quaternion: q, t: 0 },
			{ position: [1, 2, 8], lookAt: [0, 0, 0], projection: 'orthographic', orthoHeight: 8, quaternion: q, t: 8000 }
		];
		const v2 = await lockSceneV1({ ...base, cameraSpline });
		expect(v2.manifest.schema).toBe('scene-encoder-project-v2');
		expect((await readSceneV1(JSON.stringify(v2))).cameraSpline).toEqual(cameraSpline);
		expect(await lockSceneV1(base)).toEqual(legacy);
	});
});
