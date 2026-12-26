import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { evaluateSceneCameraTrackAtSourceTimeV1 } from '$lib/client/scenes/scene-camera-director-v1.js';
import { parseCutsceneCsvV1 } from './cutscene-csv-v1.js';
import { buildCutsceneFrameTruthV1 } from './cutscene-frames-three-v1.js';
import { buildShotCameraTrackV1, createShotStageThreeV1, shotActorPositionV1 } from './cutscene-shots-three-v1.js';
import { applyShotBudgetV1, buildCutsceneShotsV1, shotActorNeedsDetailV1, shotIndexAtV1, SHOT_CAMERAS_V1, savedObjectOriginV1, savedObjectPlaceholdersV1 } from './cutscene-shots-v1.js';

const header = 'start_ms,end_ms,actor,action,line,camera,prop,actor_pos,prop_pos';
const csv = `${header}\n0,2000,clerk,enters,,wide,case file,-1 0 0,1 0 0.5\n2500,4000,clerk,points,Here,close,case file,0 0 0,1 0 0.5\n`;
const shots = buildCutsceneShotsV1(parseCutsceneCsvV1(csv));

describe('shot stage dynamics (SCENE-DYN-02)', () => {
	const [crate, pane] = ['crate', 'pane'];
	const make = () => createShotStageThreeV1(savedObjectPlaceholdersV1([
		{ objectId: crate, name: 'Crate', position: [-1, 0, 0] }, { objectId: pane, name: 'Pane', position: [1, 0, 0] }
	]));
	const matrices = (stage: ReturnType<typeof make>) => [...(stage.group.children[0] as THREE.InstancedMesh).instanceMatrix.array];
	const state = (x: number, yawRad: number, visible: boolean) => ({
		moon: null, transforms: [{ objectId: crate, positionMeters: [x, 0, 0] as [number, number, number], yawRad, clip: null }], visibility: [{ objectId: pane, visible }]
	});

	it('turns and moves an object, and restores a hidden one exactly', () => {
		const stage = make();
		const saved = matrices(stage);
		stage.applyDynamics(state(3, Math.PI / 2, false));
		const moved = matrices(stage);
		expect(moved[12]).toBeCloseTo(3);
		expect(moved[13]).toBeCloseTo(saved[13]!); // still standing on the ground
		expect(moved[0]).toBeCloseTo(0);
		expect(moved[2]).toBeCloseTo(-1);
		expect(moved.slice(16, 27).every((value) => value === 0)).toBe(true);
		const down = new THREE.Raycaster(new THREE.Vector3(1, 5, 0), new THREE.Vector3(0, -1, 0));
		stage.group.updateMatrixWorld(true);
		expect(down.intersectObjects(stage.group.children, false)).toEqual([]);
		stage.applyDynamics(state(-1, 0, true));
		matrices(stage).forEach((value, index) => expect(value).toBeCloseTo(saved[index]!, 6));
		expect(down.intersectObjects(stage.group.children, false)[0]?.instanceId).toBe(1);
		stage.dispose();
	});

	it('gives the same placement whatever was shown before, and adds one moon light', () => {
		const direct = make();
		const scrubbed = make();
		const moon = { azDeg: 0, elDeg: 90, directionToMoon: [0, 1, 0] as [number, number, number], colorHex: '#b8d0ff', intensity: 0.5 };
		scrubbed.applyDynamics({ ...state(9, 2, false), moon });
		scrubbed.applyDynamics({ ...state(2, 0.4, true), moon });
		direct.applyDynamics({ ...state(2, 0.4, true), moon });
		expect(matrices(scrubbed)).toEqual(matrices(direct));
		const lights = () => scrubbed.group.children.filter((child) => child instanceof THREE.DirectionalLight);
		expect(lights().map((light) => light.position.toArray())).toEqual([[0, 20, 0]]);
		scrubbed.applyDynamics(state(2, 0.4, true));
		expect(lights()).toEqual([]);
	});
});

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

	describe('moving shots', () => {
		const moving = `${header},actor_path,camera_path\n0,2000,a,walks,,wide,box,-2 0 0,1 0 0,0 0 1;2 0 0,2 2.6 7;4 2.6 5\n2500,4000,a,stops,,close,box,2 0 0,1 0 0,,\n`;
		const paths = buildCutsceneShotsV1(parseCutsceneCsvV1(moving));
		const track = buildShotCameraTrackV1(paths, 'c', 'r');
		const camera = (ms: number) => evaluateSceneCameraTrackAtSourceTimeV1(track, 'c', Math.round(ms * 1000));

		it('passes through every CSV point on a curve, not straight lines', () => {
			const at = (ms: number) => shotActorPositionV1(paths[0]!, ms)!;
			([[0, [-2, 0, 0]], [1000, [0, 0, 1]], [2000, [2, 0, 0]]] as const).forEach(([ms, point]) => point.forEach((v, i) => expect(at(ms)[i]).toBeCloseTo(v, 9)));
			expect(at(500)[2]).toBeGreaterThan(0.55);
			expect(shotActorPositionV1(paths[1]!, 3000)).toBeNull();
		});

		it('moves the camera, holds its last pose in the gap, then cuts without bending the path', () => {
			([[0, [0, 2.6, 7]], [1000, [2, 2.6, 7]], [2000, [4, 2.6, 5]], [2499, [4, 2.6, 5]], [2500, SHOT_CAMERAS_V1.close.position]] as const)
				.forEach(([ms, point]) => point.forEach((v, i) => expect(camera(ms).position[i]).toBeCloseTo(v, 4)));
			const probe = new THREE.PerspectiveCamera();
			probe.position.set(2, 2.6, 7);
			probe.lookAt(...SHOT_CAMERAS_V1.wide.lookAt);
			expect(new THREE.Quaternion(...camera(1000).quaternion).angleTo(probe.quaternion)).toBeLessThan(1e-6);
		});

		it('moves the drawn prism and model together', () => {
			const stage = createShotStageThreeV1(paths[0]!.objects);
			const model = new THREE.Object3D();
			stage.showActorModel(model);
			stage.moveActor([0, 0, 1]);
			const prism = stage.group.getObjectByName('shot:hexagon') as THREE.InstancedMesh;
			prism.computeBoundingBox();
			const centre = prism.boundingBox!.getCenter(new THREE.Vector3());
			expect([centre.x, centre.z]).toEqual([expect.closeTo(0), expect.closeTo(1)]);
			expect(model.position.toArray()).toEqual([0, 0, 1]);
			expect(stage.actor!.position).toEqual([0, 0, 1]);
			stage.dispose();
		});

		it('records the moved actor and camera in the frame answers', () => {
			const frame = buildCutsceneFrameTruthV1(paths, { fps: 4, width: 1280, height: 720, actorModel: null })[4]!;
			expect(frame.objects[0]!.position.map((v) => +v.toFixed(6))).toEqual([0, 0, 1]);
			expect(frame.camera.position[0]).toBeCloseTo(2, 6);
		});

		it('rejects a bad point and camera paths too long to store', () => {
			const row = (end: number, path: string) => `${header},actor_path,camera_path\n0,${end},a,b,,wide,box,0 0 0,0 0 0,,${path}\n`;
			expect(() => parseCutsceneCsvV1(row(10, '1 2'))).toThrow('CUTSCENE_CSV_ROW_INVALID');
			expect(() => buildCutsceneShotsV1(parseCutsceneCsvV1(row(60_000, '1 2 3')))).toThrow('CUTSCENE_CAMERA_PATHS_TOO_LONG');
		});
	});
});

describe('where a saved object came from (DET-02)', () => {
	const evidenceId = '11111111-1111-4111-8111-111111111111';
	const link = { evidenceId, observationId: 'obs-7', coordinateStatus: 'ILLUSTRATIVE_UNCALIBRATED' };
	it('tells observed, source and illustrative objects apart', () => {
		expect(savedObjectOriginV1({ objectId: 'a' })).toEqual({ status: 'illustrative', evidenceIds: [], observationId: null, frameTimeUs: null, calibrated: false });
		expect(savedObjectOriginV1({ objectId: 'a', sourceBindings: [{ evidenceId }] })).toMatchObject({ status: 'source', evidenceIds: [evidenceId], observationId: null });
		expect(savedObjectOriginV1({ objectId: 'a', sourceBindings: [{ evidenceId }] }, [{ objectId: 'a', sourceBinding: { ...link, frameTimeUs: 1_250_000 } }]))
			.toEqual({ status: 'observed', evidenceIds: [evidenceId], observationId: 'obs-7', frameTimeUs: 1_250_000, calibrated: false });
	});
	it('leaves a missing frame time empty, keeps a zero one, and ignores links to other objects', () => {
		expect(savedObjectOriginV1({ objectId: 'a' }, [{ objectId: 'a', sourceBinding: link }]).frameTimeUs).toBeNull();
		expect(savedObjectOriginV1({ objectId: 'a' }, [{ objectId: 'a', sourceBinding: { ...link, frameTimeUs: 0 } }]).frameTimeUs).toBe(0);
		expect(savedObjectOriginV1({ objectId: 'a' }, [{ objectId: 'b', sourceBinding: link }]).status).toBe('illustrative');
	});
});
