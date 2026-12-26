import { describe, expect, it } from 'vitest';
import {
	ENU_TO_WORLD_MATRIX_V1,
	assertRightHandedFrameV1,
	assertSameSceneFrameV1,
	cameraIllustrativePositionV1,
	enuToWorldV1,
	groundPlaneToScenePositionV1,
	mapEastNorthToSceneV1,
	matrix3DeterminantV1,
	worldToEnuV1,
	zUpToWorldYUpV1,
} from './scene-coordinate-frame-v1';

const frame = { calibrationRevisionId: '11111111-1111-4111-8111-111111111111', originPlaneM: [2, 3] };

describe('scene coordinate frame', () => {
	it('puts the ground plane at y=0 around the reviewed origin, rounded to millimetres', () => {
		expect(groundPlaneToScenePositionV1(frame, [3.00049, 1])).toMatchObject({ space: 'SCENE_GROUND_METERS', position: [1, 0, 2] });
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

	it('transforms ENU <-> Three.js Y-up with det=+1 and zero reflection', () => {
		expect(matrix3DeterminantV1(ENU_TO_WORLD_MATRIX_V1)).toBe(1);
		expect(() => assertRightHandedFrameV1(ENU_TO_WORLD_MATRIX_V1)).not.toThrow();

		const w = enuToWorldV1(12.5, 4.25, 3.0);
		expect(w).toEqual([12.5, 3.0, -4.25]);
		expect(worldToEnuV1(...w)).toEqual([12.5, 4.25, 3.0]);
		expect(zUpToWorldYUpV1(12.5, 4.25, 3.0)).toEqual([12.5, 3.0, -4.25]);

		// Mirror/reflection matrix (det = -1) must fail closed
		const reflection = [
			[1, 0, 0],
			[0, 1, 0],
			[0, 0, -1],
		] as const;
		expect(matrix3DeterminantV1(reflection)).toBe(-1);
		expect(() => assertRightHandedFrameV1(reflection)).toThrow('SCENE_FRAME_NOT_RIGHT_HANDED');
	});
});
