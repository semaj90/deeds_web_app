import { describe, expect, it } from 'vitest';
import {
	createSourceFrameTransformV1,
	joinFrameLayersV1,
	outputToSourceBoxV1,
	outputToSourcePointV1,
	sourceToOutputPointV1,
} from './source-frame-transform-v1';

const letterbox = createSourceFrameTransformV1({ sourceWidth: 1920, sourceHeight: 1080, outputWidth: 640, outputHeight: 640, mode: 'LETTERBOX' });
const cropped = createSourceFrameTransformV1({
	sourceWidth: 1920, sourceHeight: 1080, outputWidth: 1024, outputHeight: 512, mode: 'STRETCH',
	crop: { x: 100, y: 50, width: 800, height: 600 },
});

describe('source frame transforms', () => {
	it('letterboxes with centred padding', () => {
		expect(letterbox.padLeft).toBe(0);
		expect(letterbox.padTop).toBe(140);
		expect(sourceToOutputPointV1(letterbox, [1920, 1080])).toEqual([640, 500]);
	});

	it('round trips points through letterbox and crop-stretch', () => {
		for (const t of [letterbox, cropped]) {
			for (const point of [[t.crop.x, t.crop.y], [333.25, 444.5], [t.crop.x + t.crop.width, t.crop.y + t.crop.height]] as [number, number][]) {
				const back = outputToSourcePointV1(t, sourceToOutputPointV1(t, point));
				expect(back[0]).toBeCloseTo(point[0], 8);
				expect(back[1]).toBeCloseTo(point[1], 8);
			}
		}
	});

	it('rejects padding and out-of-crop points, and clips boxes', () => {
		expect(() => outputToSourcePointV1(letterbox, [320, 10])).toThrow('OUTPUT_POINT_OUTSIDE_CONTENT');
		expect(() => sourceToOutputPointV1(cropped, [0, 0])).toThrow('SOURCE_POINT_OUTSIDE_CROP');
		expect(outputToSourceBoxV1(letterbox, [-10, 100, 320, 320])).toEqual([0, 0, 960, 540]);
		expect(() => outputToSourceBoxV1(letterbox, [0, 0, 100, 100])).toThrow('FRAME_BOX_OUTSIDE_CONTENT');
		expect(() => createSourceFrameTransformV1({ sourceWidth: 10, sourceHeight: 10, outputWidth: 5, outputHeight: 5, mode: 'STRETCH', crop: { x: 5, y: 0, width: 10, height: 10 } })).toThrow('CROP_OUTSIDE_SOURCE');
	});

	it('joins layers only for the same source revision and PTS, with no metric scale', () => {
		const identity = { evidenceId: '11111111-1111-4111-8111-111111111111', sourceRevision: `sha256:${'a'.repeat(64)}`, framePtsUs: 40_000 };
		const detections = { kind: 'DETECTIONS', identity, analysisRevision: 'yolox-1', transform: letterbox };
		const depth = { kind: 'RELATIVE_DEPTH', identity, analysisRevision: 'depth-1', transform: cropped };
		expect(joinFrameLayersV1([detections, depth])).toMatchObject({ depthSemantics: 'RELATIVE_UNITLESS', metricScale: null, status: 'DERIVED_HYPOTHESIS' });
		expect(() => joinFrameLayersV1([detections, { ...depth, identity: { ...identity, framePtsUs: 80_000 } }])).toThrow('FRAME_LAYER_PTS_MISMATCH');
		expect(() => joinFrameLayersV1([detections, { ...depth, identity: { ...identity, sourceRevision: `sha256:${'b'.repeat(64)}` } }])).toThrow('FRAME_LAYER_SOURCE_REVISION_MISMATCH');
	});
});
