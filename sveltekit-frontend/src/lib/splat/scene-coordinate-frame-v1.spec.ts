import { describe, expect, it } from 'vitest';
import {
	assertSameSceneFrameV1,
	cameraIllustrativePositionV1,
	groundPlaneToScenePositionV1,
	mapEastNorthToSceneV1,
} from './scene-coordinate-frame-v1';

const frame = { calibrationRevisionId: '11111111-1111-4111-8111-111111111111', originPlaneM: [2, 3] };

describe('scene coordinate frame', () => {
	it('puts the ground plane at y=0 around the reviewed origin, rounded to millimetres', () => {
		expect(groundPlaneToScenePositionV1(frame, [3.00049, 1])).toMatchObject({ space: 'SCENE_GROUND_METERS', position: [1, 0, -2] });
		expect(mapEastNorthToSceneV1([5, 7])).toEqual([5, 0, -7]);
	});

	it('keeps camera positions labelled illustrative and refuses to mix frames', () => {
		const camera = cameraIllustrativePositionV1([1, 2, 3]);
		expect(camera).toMatchObject({ space: 'CAMERA_ILLUSTRATIVE', label: 'illustrative' });
		const ground = groundPlaneToScenePositionV1(frame, [2, 3]);
		expect(() => assertSameSceneFrameV1([ground, camera])).toThrow('SCENE_FRAME_MIXED');
		const otherCalibration = groundPlaneToScenePositionV1({ ...frame, calibrationRevisionId: '22222222-2222-4222-8222-222222222222' }, [2, 3]);
		expect(() => assertSameSceneFrameV1([ground, otherCalibration])).toThrow('SCENE_FRAME_MIXED');
		expect(() => assertSameSceneFrameV1([ground, ground])).not.toThrow();
	});

	it('requires a calibration revision', () => {
		expect(() => groundPlaneToScenePositionV1({ originPlaneM: [0, 0] }, [0, 0])).toThrow();
	});
});
