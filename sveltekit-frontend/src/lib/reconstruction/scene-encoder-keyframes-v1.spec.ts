// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	ENCODER_LAST_FRAME_V1, ENCODER_TRACK_V1, activeKeyframeV1, buildKeyframeDocumentV1, clampFrameV1, cubicInOutV1,
	encoderPoseAtV1, formatTimecodeV1, gzipJsonV1, keyframeFrameV1, stepKeyframeFrameV1, vehiclePositionAtV1,
	encoderFrameCountV1, encoderLastFrameV1, frameKeyTimeV1, frameToMsV1, isEncoderDurationV1, isKeyTimeV1, retimeKeysV1
} from './scene-encoder-keyframes-v1.js';

describe('scene encoder keyframes v1', () => {
	it('eases cubic in-out and clamps', () => {
		expect([-1, 0, 0.25, 0.5, 0.75, 1, 2].map(cubicInOutV1)).toEqual([0, 0, 0.0625, 0.5, 0.9375, 1, 1]);
	});

	it('hits every keyframe exactly and holds the ends', () => {
		for (const { t, position, lookAt, fov } of ENCODER_TRACK_V1.keyframes) {
			expect(encoderPoseAtV1(t)).toEqual({ position, lookAt, fov });
		}
		expect(encoderPoseAtV1(-50)).toEqual(encoderPoseAtV1(0));
		expect(encoderPoseAtV1(9000)).toEqual(encoderPoseAtV1(8000));
	});

	it('applies easing inside a segment and is independent of call order', () => {
		const [a, b] = ENCODER_TRACK_V1.keyframes;
		const quarter = encoderPoseAtV1(625);
		expect(quarter.position[0]).toBeCloseTo(a!.position[0] + (b!.position[0] - a!.position[0]) * 0.0625);
		encoderPoseAtV1(7000);
		expect(encoderPoseAtV1(625)).toEqual(quarter);
	});

	it('maps frames and steps between keyframes', () => {
		expect([0, 1, 2, 3].map(keyframeFrameV1)).toEqual([0, 75, 150, 240]);
		expect(ENCODER_LAST_FRAME_V1).toBe(239);
		expect([clampFrameV1(-3), clampFrameV1(12.9), clampFrameV1(999), clampFrameV1(Number.NaN)]).toEqual([0, 12, 239, 0]);
		expect([activeKeyframeV1(74), activeKeyframeV1(75), activeKeyframeV1(240)]).toEqual([0, 1, 3]);
		expect([stepKeyframeFrameV1(0, -1), stepKeyframeFrameV1(0, 1), stepKeyframeFrameV1(100, -1), stepKeyframeFrameV1(240, 1)]).toEqual([0, 75, 75, 240]);
		expect(formatTimecodeV1(2500)).toBe('00:02.50');
	});

	it('moves the vehicle deterministically', () => {
		expect(vehiclePositionAtV1(0)).toEqual([1.8, 0, 20]);
		expect(vehiclePositionAtV1(4000)).toEqual([1.8, 0, 16]);
		expect(vehiclePositionAtV1(8000)).toEqual([1.8, 0, 12]);
	});

	it('encodes the real keyframe document as gzip JSON', async () => {
		const document = buildKeyframeDocumentV1(['trees', 'grass']);
		expect(document.hiddenLayers).toEqual(['grass', 'trees']);
		expect(document.keyframes.map((k) => k.t)).toEqual([0, 2500, 5000, 8000]);
		const { blob, rawBytes } = await gzipJsonV1(document);
		const text = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
		expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(document)));
		expect(new TextEncoder().encode(text).byteLength).toBe(rawBytes);
	});
});

describe('clip duration 8 to 20 s', () => {
	it('keeps the 8 s output when the duration is omitted or given', () => {
		expect(buildKeyframeDocumentV1([], ENCODER_TRACK_V1.keyframes, 8000)).toEqual(buildKeyframeDocumentV1());
		expect(vehiclePositionAtV1(4000, 8000)).toEqual(vehiclePositionAtV1(4000));
	});

	it('extends frames, actions and keys to the chosen duration', () => {
		expect([8000, 20000].map((d) => encoderLastFrameV1(d))).toEqual([239, 599]);
		expect([encoderFrameCountV1(8000, 24), encoderFrameCountV1(20000, 24), encoderFrameCountV1(8000, 15)]).toEqual([192, 480, 120]);
		expect([clampFrameV1(999, 20000), frameToMsV1(191, 8000, 24), frameKeyTimeV1(600, 20000)]).toEqual([599, (191 * 1000) / 24, 20000]);
		expect([isKeyTimeV1(15000), isKeyTimeV1(15000, 20000)]).toEqual([false, true]);
		expect(vehiclePositionAtV1(10000, 20000)).toEqual([1.8, 0, 16]);
		expect(buildKeyframeDocumentV1([], ENCODER_TRACK_V1.keyframes, 20000).actions[0]!.endMs).toBe(20000);
		const long = retimeKeysV1(ENCODER_TRACK_V1.keyframes, 8000, 20000);
		expect(long.map((k) => k.t)).toEqual([0, 6266, 12500, 20000]);
		expect(long.every((k) => isKeyTimeV1(k.t, 20000))).toBe(true);
		expect(retimeKeysV1(long, 20000, 8000)).toEqual(ENCODER_TRACK_V1.keyframes);
		expect([isEncoderDurationV1(8500), isEncoderDurationV1(7000), isEncoderDurationV1(21000)]).toEqual([false, false, false]);
	});
});
