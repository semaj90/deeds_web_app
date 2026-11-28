// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileSceneDynamicsV1, sceneDynamicsObjectRefsV1, sceneDynamicsV1Schema, type SceneDynamicsV1 } from './scene-dynamics-v1.js';
import { createSceneDocumentV1, createSceneQualityReceiptV1 } from '$lib/splat/scene-document-v1.js';

const ids = {
	car: '11111111-1111-4111-8111-111111111111',
	suspectA: '22222222-2222-4222-8222-222222222222',
	suspectB: '33333333-3333-4333-8333-333333333333',
	windowIntact: '44444444-4444-4444-8444-444444444444',
	windowShards: '55555555-5555-4555-8555-555555555555',
};

function dynamics(): SceneDynamicsV1 {
	return {
		schema: 'parent-atlas.scene-dynamics.v1', timeBasis: 'SCENE_RELATIVE', visualizationStatus: 'UNREVIEWED_ILLUSTRATION', tickHz: 60, durationMs: 60_000,
		moon: { startAzElDeg: [120, 18], endAzElDeg: [145, 32], startMs: 0, endMs: 60_000, colorHex: '#b8d0ff', intensity: 0.45 },
		splineMovers: [{ moverId: 'car_pass_01', objectId: ids.car, pointsMeters: [[-15, 0, 4], [0, 0, 4], [18, 0, 4]], startMs: 2_000, endMs: 7_500 }],
		keyframeActors: [
			{ actorId: 'suspect_a', objectId: ids.suspectA, clipName: 'run_flee', keyframes: [{ tMs: 3_000, positionMeters: [1.2, 0, -1.0], yawRad: 0.8 }, { tMs: 8_000, positionMeters: [9.5, 0, -6.4], yawRad: 0.8 }] },
			{ actorId: 'suspect_b', objectId: ids.suspectB, clipName: 'run_flee', keyframes: [{ tMs: 3_200, positionMeters: [2.0, 0, -0.8], yawRad: 1.1 }, { tMs: 8_200, positionMeters: [11.0, 0, -4.2], yawRad: 1.1 }] },
		],
		triggers: [{ triggerId: 'trig_alley_exit', shape: 'box', centerMeters: [8.5, 1.0, -5.5], sizeMeters: [3.0, 2.5, 3.0], watchObjectIds: [ids.suspectA, ids.suspectB] }],
		destructibles: [{ destructibleId: 'window_01', intactObjectId: ids.windowIntact, shardsObjectId: ids.windowShards, breakOn: { kind: 'TRIGGER_ENTER', triggerId: 'trig_alley_exit' } }],
	};
}

const at = (tMs: number) => compileSceneDynamicsV1(dynamics()).evaluateAt(tMs);
const transform = (state: ReturnType<typeof at>, objectId: string) => state.transforms.find((t) => t.objectId === objectId)!;
const visible = (state: ReturnType<typeof at>, objectId: string) => state.visibility.find((v) => v.objectId === objectId)!.visible;

describe('scene dynamics v1', () => {
	it('moves the car along its spline at constant speed, facing the direction of travel', () => {
		expect(transform(at(0), ids.car).positionMeters[0]).toBeCloseTo(-15, 3);
		expect(transform(at(7_500), ids.car).positionMeters[0]).toBeCloseTo(18, 3);
		expect(transform(at(4_750), ids.car).positionMeters[0]).toBeCloseTo(1.5, 1);
		expect(transform(at(4_750), ids.car).yawRad).toBeCloseTo(Math.PI / 2, 3);
	});

	it('interpolates keyframed actors and drives the clip from the scene clock', () => {
		const mid = transform(at(5_500), ids.suspectA);
		expect(mid.positionMeters).toEqual([5.35, 0, -3.7]);
		expect(mid.clip).toEqual({ name: 'run_flee', timeSeconds: 2.5 });
		expect(transform(at(1_000), ids.suspectA)).toMatchObject({ positionMeters: [1.2, 0, -1], clip: { timeSeconds: 0 } });
	});

	it('interpolates the moon and gives a unit direction for the directional light', () => {
		const moon = at(30_000).moon!;
		expect([moon.azDeg, moon.elDeg]).toEqual([132.5, 25]);
		expect(Math.hypot(...moon.directionToMoon)).toBeCloseTo(1, 5);
		expect(moon.directionToMoon[1]).toBeCloseTo(Math.sin((25 * Math.PI) / 180), 5);
	});

	it('fires the trigger on the first 60 Hz tick inside the box and breaks the window then', () => {
		const compiled = compileSceneDynamicsV1(dynamics());
		// Suspect A crosses x = 7 at about 6,494 ms; the next tick is 6,500 ms.
		expect(compiled.events.find((e) => e.objectId === ids.suspectA)).toEqual({ tMs: 6_500, kind: 'TRIGGER_ENTER', id: 'trig_alley_exit', objectId: ids.suspectA });
		expect(compiled.breakAtMs.get('window_01')).toBe(compiled.events.find((e) => e.kind === 'TRIGGER_ENTER')!.tMs);
		const breakAt = compiled.breakAtMs.get('window_01')!;
		const before = compiled.evaluateAt(breakAt - 1);
		const after = compiled.evaluateAt(breakAt);
		expect([visible(before, ids.windowIntact), visible(before, ids.windowShards)]).toEqual([true, false]);
		expect([visible(after, ids.windowIntact), visible(after, ids.windowShards)]).toEqual([false, true]);
		expect(after.events.at(-1)).toMatchObject({ kind: 'DESTRUCTIBLE_BREAK', id: 'window_01' });
	});

	it('is deterministic under scrubbing in any order', () => {
		const compiled = compileSceneDynamicsV1(dynamics());
		compiled.evaluateAt(9_000);
		const scrubbedBack = compiled.evaluateAt(3_000);
		expect(scrubbedBack).toEqual(compileSceneDynamicsV1(dynamics()).evaluateAt(3_000));
		expect(compileSceneDynamicsV1(dynamics()).events).toEqual(compiled.events);
		expect(scrubbedBack.events).toEqual([]);
	});

	it('rejects an object driven twice, non-increasing keyframes and unknown trigger references', () => {
		const twice = dynamics();
		twice.keyframeActors[0]!.objectId = ids.car;
		expect(sceneDynamicsV1Schema.safeParse(twice).success).toBe(false);

		const backwards = dynamics();
		backwards.keyframeActors[0]!.keyframes[1]!.tMs = 3_000;
		expect(sceneDynamicsV1Schema.safeParse(backwards).success).toBe(false);

		const ghost = dynamics();
		ghost.destructibles[0]!.breakOn = { kind: 'TRIGGER_ENTER', triggerId: 'nope' };
		expect(sceneDynamicsV1Schema.safeParse(ghost).success).toBe(false);
	});

	it('attaches to SceneDocumentV1 only when every referenced object is in the manifest', () => {
		const object = (objectId: string, name: string) => ({
			objectId, parentObjectId: null, name, kind: 'MESH', assetSha256: null,
			transform: { translation: [0, 0, 0], rotationXyzw: [0, 0, 0, 1], scale: [1, 1, 1] }, geometry: null,
		});
		const doc = (objectIds: string[]) => ({
			schema: 'parent-atlas.scene-document.v1', sceneId: '66666666-6666-4666-8666-666666666666', caseId: null, status: 'FIXTURE', revision: 1,
			parentManifestSha256: null, createdAt: '2026-11-28T00:00:00.000Z', coordinateFrame: 'GLTF_Y_UP_METERS',
			objects: objectIds.map((objectId, index) => object(objectId, `object-${index}`)),
			animations: [], evidenceBindings: [], assets: [],
			quality: createSceneQualityReceiptV1({ derivedAssetBytes: 0, triangleCount: 0, textureBytes: 0 }),
			sceneDynamics: dynamics(),
		});
		const refs = sceneDynamicsObjectRefsV1(dynamics());
		expect(refs).toHaveLength(5);
		expect(createSceneDocumentV1(doc(refs)).sceneDynamics?.splineMovers).toHaveLength(1);
		expect(() => createSceneDocumentV1(doc(refs.slice(1)))).toThrow(/Scene dynamics reference an object missing/);
	});
});
