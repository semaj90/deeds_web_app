import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseCutsceneCsvV1 } from './cutscene-csv-v1.js';
import { buildCutsceneFrameTruthV1, projectBoxV1 } from './cutscene-frames-three-v1.js';
import { buildCutsceneShotsV1 } from './cutscene-shots-v1.js';

describe('cutscene frame truth', () => {
	it('projects to pixels, clips to the frame and drops points behind the camera', () => {
		// 90 degrees, square: at 1 m away the frame spans -1..1.
		const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 10);
		camera.updateMatrixWorld(true);
		const at = (...xyz: number[][]) => projectBoxV1(xyz.map((p) => new THREE.Vector3(...p)), camera, 100, 100);
		expect(at([-0.5, 0.5, -1], [0.5, -0.5, -1])!.map(Math.round)).toEqual([25, 25, 75, 75]);
		expect(at([0, 0, -1], [3, -3, -1])!.map(Math.round)).toEqual([50, 50, 100, 100]);
		expect(at([3, 0, -1], [4, 1, -1])).toBeNull();
		expect(at([0, 0, -1], [0, 0, 1])).toBeNull();
	});

	it('records one frame per step with the shot, pose, positions and boxes, the same every time', () => {
		const shots = buildCutsceneShotsV1(parseCutsceneCsvV1(
			'start_ms,end_ms,actor,action,line,camera,prop,actor_pos,prop_pos\n0,500,A,enters,,wide,box,-2 0 0,1 0 0\n500,1000,A,leaves,,side,box,0 0 -2,1 0 0\n'));
		const build = () => buildCutsceneFrameTruthV1(shots, { fps: 4, width: 1280, height: 720, actorModel: null });
		const frames = build();
		expect(frames.map(({ timeMs, shotId }) => [timeMs, shotId])).toEqual([[0, 'shot-1'], [250, 'shot-1'], [500, 'shot-2'], [750, 'shot-2']]);
		expect(frames[0]!.objects.map(({ position }) => position)).toEqual([[-2, 0, 0], [1, 0, 0]]);
		const [actor, prop] = frames[0]!.objects;
		expect(actor!.box![2]).toBeLessThan(prop!.box![0]);
		expect(build()).toEqual(frames);
	});
});
