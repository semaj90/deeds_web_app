// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	ENCODER_LAST_FRAME_V1, ENCODER_TRACK_V1, activeKeyframeV1, buildKeyframeDocumentV1, clampFrameV1, cubicInOutV1,
	encoderPoseAtV1, formatTimecodeV1, gzipJsonV1, keyframeFrameV1, stepKeyframeFrameV1, vehiclePositionAtV1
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
		expect(ENCODER_LAST_FRAME_V1).toBe(240);
		expect([clampFrameV1(-3), clampFrameV1(12.9), clampFrameV1(999), clampFrameV1(Number.NaN)]).toEqual([0, 12, 240, 0]);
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
