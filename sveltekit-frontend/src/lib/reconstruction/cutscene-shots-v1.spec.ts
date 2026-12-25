import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { evaluateSceneCameraTrackAtSourceTimeV1 } from '$lib/client/scenes/scene-camera-director-v1.js';
import { parseCutsceneCsvV1 } from './cutscene-csv-v1.js';
import { buildShotCameraTrackV1, createShotStageThreeV1 } from './cutscene-shots-three-v1.js';
import { applyShotBudgetV1, buildCutsceneShotsV1, shotActorNeedsDetailV1, shotIndexAtV1, SHOT_CAMERAS_V1 } from './cutscene-shots-v1.js';

const header = 'start_ms,end_ms,actor,action,line,camera,prop,actor_pos,prop_pos';
const csv = `${header}\n0,2000,clerk,enters,,wide,case file,-1 0 0,1 0 0.5\n2500,4000,clerk,points,Here,close,case file,0 0 0,1 0 0.5\n`;
const shots = buildCutsceneShotsV1(parseCutsceneCsvV1(csv));

describe('cutscene shots v1', () => {
	it('builds two illustrative meshes per shot at the CSV positions', () => {
		expect(shots.map((shot) => shot.objects.map(({ id, position }) => [id, position]))).toEqual([
			[['shot-1:actor', [-1, 0, 0]], ['shot-1:prop', [1, 0, 0.5]]],
			[['shot-2:actor', [0, 0, 0]], ['shot-2:prop', [1, 0, 0.5]]]
		]);
		expect(shots[0]!.objects.every((o) => o.source === 'placeholder' && o.provenance === 'illustrative-placeholder')).toBe(true);
	});

	it.each([
		['0,1,a,b,,wide,box,1 2,0 0 0', 'CUTSCENE_CSV_ROW_INVALID'],
		['0,1,a,b,,drone,box,0 0 0,0 0 0', 'CUTSCENE_SHOT_CAMERA_UNKNOWN'],
		['0,1,a,b,,wide,,0 0 0,0 0 0', 'CUTSCENE_SHOT_PROP_REQUIRED'],
		['0,5,a,b,,wide,x,0 0 0,0 0 0\n4,9,a,b,,wide,x,0 0 0,0 0 0', 'CUTSCENE_SHOT_OVERLAP']
	])('rejects %s', (row, code) => {
		expect(() => buildCutsceneShotsV1(parseCutsceneCsvV1(`${header}\n${row}\n`))).toThrow(code);
	});

	it('keeps positions to 3 decimals', () => {
		const [row] = parseCutsceneCsvV1(`${header}\n0,1,a,b,,wide,box,1.23456 0 -0.9999,0 0 0\n`);
		expect(row!.actor_pos).toEqual([1.235, 0, -1]);
	});

	it('never invents a position', () => {
		const rows = parseCutsceneCsvV1('start_ms,end_ms,actor,action,line,camera,prop\n0,1,a,b,,wide,box\n');
		expect(() => buildCutsceneShotsV1(rows)).toThrow('CUTSCENE_SHOT_POSITION_REQUIRED');
	});

	it('cuts between fixed cameras at the shot start, holding across a gap', () => {
		const track = buildShotCameraTrackV1(shots, 'clock', 'rev');
		const at = (ms: number) => evaluateSceneCameraTrackAtSourceTimeV1(track, 'clock', ms * 1000).position;
		expect(at(2400)).toEqual([...SHOT_CAMERAS_V1.wide.position]);
		expect(at(2500)).toEqual([...SHOT_CAMERAS_V1.close.position]);
		expect([0, 2400, 2500, 9999].map((ms) => shotIndexAtV1(shots, ms))).toEqual([0, 0, 1, 1]);
	});

	it('renders at the CSV position, standing on the ground', () => {
		const { group, dispose } = createShotStageThreeV1(shots[0]!.objects);
		for (const [name, x, z] of [['shot:hexagon', -1, 0], ['shot:box', 1, 0.5]] as const) {
			const mesh = group.getObjectByName(name) as THREE.InstancedMesh;
			mesh.computeBoundingBox();
			const centre = mesh.boundingBox!.getCenter(new THREE.Vector3());
			expect(centre.x).toBeCloseTo(x);
			expect(centre.z).toBeCloseTo(z);
			expect(mesh.boundingBox!.min.y).toBeCloseTo(0);
		}
		dispose();
	});

	it('needs the actor model only near the camera or when selected', () => {
		const need = (n: number, selected: string | null = null) =>
			shotActorNeedsDetailV1(shots[n]!.objects[0]!, SHOT_CAMERAS_V1[shots[n]!.camera].position, selected);
		expect([need(0), need(1), need(0, 'shot-1:actor')]).toEqual([false, true, true]);
	});

	it('swaps the prism for the model at the actor position and back', () => {
		const stage = createShotStageThreeV1(shots[0]!.objects);
		const model = new THREE.Group();
		const prism = stage.group.getObjectByName('shot:hexagon')!;
		stage.showActorModel(model);
		expect([prism.visible, model.parent === stage.group, model.position.toArray()]).toEqual([false, true, [-1, 0, 0]]);
		stage.showActorModel(null);
		expect(prism.visible).toBe(true);
		stage.dispose();
	});

	it('shares one geometry between repeated primitives', () => {
		const prop = shots[0]!.objects[1]!;
		const { group, dispose } = createShotStageThreeV1(Array.from({ length: 30 }, (_, i) => ({ ...prop, id: `p${i}` })));
		expect(group.children).toHaveLength(1);
		expect((group.children[0] as THREE.InstancedMesh).count).toBe(30);
		dispose();
	});
});

describe('shot budget v1', () => {
	const box = (id: string, boxArea: number, confidence = 0.9) => ({ id, meshClass: 'box' as const, triangles: 12, boxArea, confidence });

	it('hides the smallest box, then the lowest confidence, over 40 objects', () => {
		const objects = [...Array.from({ length: 39 }, (_, i) => box(`big${i}`, 100)), box('low', 5, 0.2), box('high', 5, 0.8), box('tiny', 1)];
		const result = applyShotBudgetV1(objects);
		expect(result.hidden).toEqual([{ id: 'tiny', reason: 'SHOT_OBJECT_BUDGET' }, { id: 'low', reason: 'SHOT_OBJECT_BUDGET' }]);
		expect(result.visible).toHaveLength(40);
	});

	it('rejects an object over its class limit and reports it', () => {
		const result = applyShotBudgetV1([box('ok', 1), { ...box('heavy', 1), triangles: 13 }]);
		expect(result.rejected).toEqual([{ id: 'heavy', reason: 'CLASS_TRIANGLE_BUDGET' }]);
		expect(result.triangles).toBe(12);
	});

	it('admits the 969-triangle detective as an actor but not as a prop', () => {
		const detective = (meshClass: 'actor-glb' | 'glb') => ({ id: meshClass, meshClass, triangles: 969 });
		const result = applyShotBudgetV1([detective('actor-glb'), detective('glb')]);
		expect(result.visible.map(({ id }) => id)).toEqual(['actor-glb']);
		expect(result.rejected).toEqual([{ id: 'glb', reason: 'CLASS_TRIANGLE_BUDGET' }]);
	});

	it('keeps 40 props at the GLB class limit within the triangle total', () => {
		const glb = Array.from({ length: 40 }, (_, i) => ({ id: `g${i}`, meshClass: 'glb' as const, triangles: 500 }));
		expect(applyShotBudgetV1(glb)).toMatchObject({ hidden: [], triangles: 20_000 });
	});
});
