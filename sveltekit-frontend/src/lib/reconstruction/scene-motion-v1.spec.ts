// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import catalog from '$lib/splat/scene-ontology/scene-ontology-catalog-v1.json';
import { createEncoderPickerV1 } from './scene-encoder-picking-v1.js';
import { initialEncoderSettingsV1, lockSceneV1, readSceneV1 } from './scene-encoder-project-v1.js';
import { createMotionActorsV1 } from './scene-motion-actors-three-v1.js';
import { humanCoco17PoseSchemaV1 } from '$lib/shared/pose-skeleton-schema-v1.js';
import {
	createMotionSamplerV1, humanoidJointsV1, motionBindingV1, motionDemoV1, retimeMotionsV1,
	sceneMotionBindingV1Schema, SCENE_MOTION_PATH_CONCEPT_V1, SCENE_MOTION_PROFILES_V1, wheelAngleV1
} from './scene-motion-v1.js';

const straight = () => motionBindingV1('motion/sedan-01', 'vehicle', [[0, 0, 0], [0, 0, 5], [0, 0, 10]], 1000, 11000);

describe('scene motion v1', () => {
	it('keeps COCO joints on their pivot, preserves anchors across edits and rejects cross-profile pins', async () => {
		const scene = new THREE.Scene();
		const actors = createMotionActorsV1(scene);
		const binding = { ...motionBindingV1('motion/walk', 'humanoid', [[0,0,0],[0,0,7]], 1000, 11000), landmark: 'left_wrist' };
		expect(sceneMotionBindingV1Schema.safeParse({ ...binding, landmark: 'front_bumper' }).success).toBe(false);
		expect(sceneMotionBindingV1Schema.safeParse({ ...straight(), landmark: 'nose' }).success).toBe(false);
		const car = { ...straight(), landmark: 'front_bumper' };
		actors.sync([binding, car]);
		const rig = actors.rigs()[0]!;
		expect(rig.joints.map(j => j.name)).toEqual(humanCoco17PoseSchemaV1.joints.map(j => j.name));
		expect(rig.joints.every(j => j.estimated)).toBe(true);
		actors.pose(1500);
		const wrist = actors.landmarks()[0]!.world;
		expect(wrist.z).toBeCloseTo(0.35 + 0.7 * Math.sin(0.42), 3);
		expect(actors.landmarks()[1]!.world.z).toBeCloseTo(2.5, 3);
		const edited = { ...binding, path: { ...binding.path, points: [[1,0,0],[1,0,7]] as [number,number,number][] } };
		expect(actors.sync([edited, car])).toBe(false);
		expect(actors.rigs()[0]).toBe(rig);
		actors.pose(1500);
		expect(actors.landmarks()[0]!.world.x).toBeCloseTo(wrist.x + 1);
		const locked = await lockSceneV1({ ...initialEncoderSettingsV1(), durationMs: 20000, motions: [edited, car] });
		expect((await readSceneV1(JSON.stringify(locked))).motions).toEqual([edited, car]);
		actors.dispose();
		expect(actors.rigs()).toHaveLength(0);
	});

	it('refits the BVH for box contacts, filters non-solids and self, and reuses local trees', () => {
		const scene = new THREE.Scene();
		const actors = createMotionActorsV1(scene);
		actors.sync([straight()]);
		const obstacle = new THREE.Mesh(new THREE.BoxGeometry(1,1,1));
		obstacle.userData.blockoutId = 'pillar';
		obstacle.position.set(0, 0.7, 5);
		const ground = new THREE.Mesh(new THREE.BoxGeometry(50,1,50));
		ground.name = 'synthetic-ground';
		scene.add(obstacle, ground);
		const picker = createEncoderPickerV1(scene);
		const tree = obstacle.geometry.boundsTree;
		const contacts = () => picker.contacts(actors.roots());
		actors.pose(0);
		expect(contacts()).toEqual([]);
		actors.pose(6000);
		expect(contacts()).toEqual([{ actor:'motion/sedan-01', obstacle:'blockout/pillar' }]);
		obstacle.visible = false;
		expect(contacts()).toEqual([]);
		obstacle.visible = true;
		obstacle.position.x = 8;
		expect(contacts()).toEqual([]);
		expect(tree).toBeDefined();
		expect(obstacle.geometry.boundsTree).toBe(tree);
		picker.dispose();
		expect(contacts()).toEqual([]);
		actors.dispose();
	});

	it('counts moving pairs once and checks visible instance transforms', () => {
		const scene = new THREE.Scene();
		const actors = createMotionActorsV1(scene);
		actors.sync([straight(), { ...straight(), objectId:'motion/second' }]);
		const trees = new THREE.Group();
		trees.name = 'trees';
		const trunks = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
		trunks.setMatrixAt(0, new THREE.Matrix4().makeTranslation(10, 1, 0));
		trunks.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 1, 0));
		trees.add(trunks);
		scene.add(trees);
		const picker = createEncoderPickerV1(scene);
		actors.pose(0);
		expect(picker.contacts(actors.roots())).toHaveLength(3);
		trees.visible = false;
		expect(picker.contacts(actors.roots())).toHaveLength(1);
		picker.dispose();
		actors.dispose();
	});
	it('binds only concept IDs that exist in the ontology catalog', () => {
		const text = JSON.stringify(catalog);
		for (const id of [...Object.values(SCENE_MOTION_PROFILES_V1).map((p) => p.conceptId), SCENE_MOTION_PATH_CONCEPT_V1]) {
			expect(text).toContain(JSON.stringify(id));
		}
	});

	it('travels by arc length, holds before and after, and heads along the path', () => {
		const sampler = createMotionSamplerV1(straight());
		expect(sampler.length).toBeCloseTo(10, 3);
		expect(sampler.at(0)).toMatchObject({ position: [0, 0, 0], distance: 0, action: 'idle' });
		const half = sampler.at(6000);
		expect(half.position[2]).toBeCloseTo(5, 2);
		expect(half.yaw).toBeCloseTo(0, 5);
		expect(half.action).toBe('walk');
		expect(wheelAngleV1(half.distance, 0.5)).toBeCloseTo(10, 2);
		expect(sampler.at(20000)).toMatchObject({ action: 'idle' });
		expect(sampler.at(20000).position[2]).toBeCloseTo(10, 5);
		const east = createMotionSamplerV1(motionBindingV1('motion/sedan-02', 'vehicle', [[0, 0, 0], [8, 0, 0]], 0, 8000));
		expect(east.at(4000).yaw).toBeCloseTo(Math.PI / 2, 5);
	});

	it('evaluates a time the same way regardless of what was evaluated before', () => {
		const binding = motionDemoV1().motions[0]!;
		const a = createMotionSamplerV1(binding);
		const b = createMotionSamplerV1(binding);
		b.at(19000);
		b.at(200);
		expect(b.at(8123)).toEqual(a.at(8123));
		expect(humanoidJointsV1(a.at(8123), 8123)).toEqual(humanoidJointsV1(b.at(8123), 8123));
	});

	it('rejects a wrong concept, a repeated point, a reversed time and enabled physics', () => {
		const ok = straight();
		for (const bad of [
			{ ...ok, conceptId: SCENE_MOTION_PROFILES_V1.humanoid.conceptId },
			{ ...ok, path: { ...ok.path, points: [[0, 0, 0], [0, 0, 0]] } },
			{ ...ok, path: { ...ok.path, endMs: ok.path.startMs } },
			{ ...ok, physics: { enabled: true, bodyType: 'dynamic' } }
		]) expect(sceneMotionBindingV1Schema.safeParse(bad).success).toBe(false);
	});

	it('saves and reopens motions, and leaves a project without them byte-identical', async () => {
		const base = initialEncoderSettingsV1();
		const plain = await lockSceneV1(base);
		expect(JSON.stringify(plain.manifest)).not.toContain('motion');
		const demo = motionDemoV1();
		const settings = { ...base, durationMs: demo.durationMs, motions: demo.motions };
		const locked = await lockSceneV1(settings);
		expect(locked.manifest.objects.map((o) => o.id)).toEqual(expect.arrayContaining(['motion/sedan-01', 'motion/humanoid-01']));
		expect((await readSceneV1(JSON.stringify(locked))).motions).toEqual(demo.motions);
		await expect(lockSceneV1({ ...settings, durationMs: 8000 })).rejects.toThrow();
		await expect(lockSceneV1({ ...settings, motions: [demo.motions[0]!, demo.motions[0]!] })).rejects.toThrow();
		expect(retimeMotionsV1(demo.motions, 20000, 10000)[0]!.path).toMatchObject({ startMs: 500, endMs: 8500 });
	});

	it('builds pickable actors, poses them, and removes them', () => {
		const scene = new THREE.Scene();
		const actors = createMotionActorsV1(scene);
		const motions = [straight()];
		expect(actors.sync(motions)).toBe(true);
		expect(actors.sync(motions)).toBe(false);
		actors.pose(6000);
		const root = scene.getObjectByName('motion/sedan-01')!;
		expect(root.position.z).toBeCloseTo(5, 2);
		const picker = createEncoderPickerV1(scene);
		const ray = new THREE.Raycaster(new THREE.Vector3(0, 20, root.position.z), new THREE.Vector3(0, -1, 0));
		expect(picker.pick(ray)?.id).toBe('motion/sedan-01');
		picker.dispose();
		actors.sync([]);
		expect(scene.getObjectByName('motion/sedan-01')).toBeUndefined();
		actors.dispose();
	});

	it('follows a centripetal curve through every point of a bent path at even speed', () => {
		const points: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [1, 0, 8], [9, 0, 8]];
		const sampler = createMotionSamplerV1(motionBindingV1('motion/sedan-03', 'vehicle', points, 0, 10000));
		const vectors = points.map((p) => new THREE.Vector3(...p));
		const expected = new THREE.CatmullRomCurve3(vectors, false, 'centripetal');
		const uniform = new THREE.CatmullRomCurve3(vectors, false, 'catmullrom');
		for (const t of [0.15, 0.5, 0.85]) expect(sampler.curve.getPoint(t).distanceTo(expected.getPoint(t))).toBeLessThan(1e-9);
		expect(sampler.curve.getPoint(0.5 / 3).distanceTo(uniform.getPoint(0.5 / 3))).toBeGreaterThan(0.1);
		for (const [i, p] of vectors.entries()) expect(sampler.curve.getPoint(i / 3).distanceTo(p)).toBeLessThan(1e-9);
		// Short steps, so that a straight chord stays close to the distance travelled around a corner.
		const steps = Array.from({ length: 100 }, (_, i) =>
			new THREE.Vector3(...sampler.at((i + 1) * 100).position).distanceTo(new THREE.Vector3(...sampler.at(i * 100).position)));
		for (const step of steps) expect(step / (sampler.length / 100)).toBeGreaterThan(0.95);
		for (const step of steps) expect(step / (sampler.length / 100)).toBeLessThan(1.02);
	});

	it('rotates all four wheel meshes by distance over radius', () => {
		const scene = new THREE.Scene();
		const actors = createMotionActorsV1(scene);
		actors.sync([straight()]);
		const root = scene.getObjectByName('motion/sedan-01')!;
		const wheels = root.children.filter((c) => c instanceof THREE.Group);
		expect(wheels).toHaveLength(4);
		actors.pose(0);
		expect(wheels.map((w) => w.rotation.x)).toEqual([0, 0, 0, 0]);
		actors.pose(6000);
		for (const wheel of wheels) expect(wheel.rotation.x).toBeCloseTo(wheelAngleV1(5), 2);
		actors.dispose();
	});

	it('swings opposite limbs when walking and only sways when idle', () => {
		const scene = new THREE.Scene();
		const actors = createMotionActorsV1(scene);
		const binding = motionBindingV1('motion/humanoid-02', 'humanoid', [[0, 0, 0], [0, 0, 7]], 1000, 11000);
		actors.sync([binding]);
		const limbs = () => scene.getObjectByName('motion/humanoid-02')!.children.filter((c) => c instanceof THREE.Group).map((c) => c.rotation.x);
		// A quarter stride along the path is the widest point of the swing.
		actors.pose(1500);
		const [leftLeg, rightLeg, leftArm, rightArm] = limbs();
		expect(leftLeg).toBeCloseTo(0.6, 2);
		expect(rightLeg).toBeCloseTo(-leftLeg!, 9);
		expect(Math.sign(leftArm!)).toBe(-Math.sign(leftLeg!));
		expect(rightArm).toBeCloseTo(-leftArm!, 9);
		actors.pose(500);
		const idle = limbs();
		expect(idle.slice(0, 2)).toEqual([0, 0]);
		expect(Math.max(...idle.map(Math.abs))).toBeLessThan(0.05);
		actors.dispose();
	});
});

describe('timed path points', () => {
	const timed = (pointMs: (number | null)[]) => {
		const b = straight();
		return { ...b, path: { ...b.path, pointMs } };
	};

	it('reaches each timed point at its time and holds before a delayed first point', () => {
		const sampler = createMotionSamplerV1(timed([3000, 9000, null]));
		expect(sampler.at(2000).distance).toBe(0);
		expect(sampler.at(2000).action).toBe('idle');
		expect(sampler.at(9000).position[2]).toBeCloseTo(5, 2);
		expect(sampler.at(11000).position[2]).toBeCloseTo(10, 2);
	});

	it('samples an untimed path the same as before and rejects bad times', () => {
		const plain = createMotionSamplerV1(straight());
		const nulls = createMotionSamplerV1(timed([null, null, null]));
		for (const t of [0, 1000, 3500, 6000, 11000, 12000]) expect(nulls.at(t)).toEqual(plain.at(t));
		for (const bad of [[1000, 2000], [null, 5000, 5000], [500, null, null], [null, null, 12000]]) {
			expect(sceneMotionBindingV1Schema.safeParse(timed(bad)).success).toBe(false);
		}
	});

	it('drops a time that retiming would collapse', () => {
		const [out] = retimeMotionsV1([timed([2000, 2001, null])], 20000, 1000);
		expect(out!.path.pointMs).toEqual([100, null, null]);
		expect(sceneMotionBindingV1Schema.safeParse(out).success).toBe(true);
	});
});
