import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildSceneGenerationPlanV1 } from '$lib/server/reconstruction/scene-generation-plan-v1.js';
import { compileSceneRuntimeRecipeV1 } from './scene-runtime-recipe-v1.js';
import { createSceneRuntimeThreeV1 } from './scene-runtime-three-v1.js';

const caseId = '44444444-4444-4444-8444-444444444444';
const sceneId = '33333333-3333-4333-8333-333333333333';
const evidenceA = '11111111-1111-4111-8111-111111111111';
const evidenceB = '22222222-2222-4222-8222-222222222222';
const hashA = 'a'.repeat(64);
const hashB = 'b'.repeat(64);

function makeRuntime(kind: 'beach' | 'four-bedroom-house' = 'beach', calibrated = false, withMovementConflict = false, withRotationConflict = false,
	propTransform = { rotationQuaternion: [0, 0, 0, 1], scale: [1, 1, 1] }) {
	const plan = buildSceneGenerationPlanV1({
		schema: 'parent-atlas.scene-generation-plan/v1', caseId, sceneId, expectedSceneRevision: 2, generator: 'procedural-three-scene-v1',
		caseIntake: null, narrative: { why: { status: 'unknown' }, how: { status: 'unknown' } },
		sources: [
			{ evidenceId: evidenceA, sourceRevision: `sha256:${hashA}`, sha256: hashA },
			{ evidenceId: evidenceB, sourceRevision: `sha256:${hashB}`, sha256: hashB }
		], reviewedObservations: [],
		actors: [{ actorId: 'ACTOR-01', label: 'Unidentified person', appearance: 'Neutral placeholder', evidenceIds: [evidenceA] }],
		primitives: [{ objectId: 'OBJECT-01', registryId: 'cone' }], assets: [],
		placements: [
			{ placementId: 'PLACEMENT-ACTOR', targetKind: 'actor', targetId: 'ACTOR-01', positionMeters: [-1, 0, 0], rotationQuaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
			{ placementId: 'PLACEMENT-PROP', targetKind: 'primitive', targetId: 'OBJECT-01', positionMeters: [2, 0, 1], ...propTransform }
		],
		events: [
			{ eventId: 'EVENT-MOVE-01', cueType: 'move', label: 'Illustrative movement path', status: 'hypothesis', reviewStatus: 'unreviewed', evidenceIds: [evidenceA], actorIds: ['ACTOR-01'], targetRefs: [{ kind: 'actor', targetId: 'ACTOR-01' }],
				action: { type: 'move_during_interval', fromMeters: [-1, 0, 0], toMeters: [3, 0, 0] },
				clock: { evidenceId: evidenceA, clockId: `camera:${evidenceA}`, startMs: 1_000, endMs: 3_000, uncertaintyMs: 250 } },
			{ eventId: 'EVENT-PROP-01', cueType: 'timed_prop', label: 'Timed prop hypothesis', status: 'hypothesis', reviewStatus: 'unreviewed', evidenceIds: [evidenceB], actorIds: [], targetRefs: [{ kind: 'primitive', targetId: 'OBJECT-01' }],
				action: { type: 'visible_during_interval', visible: true },
				clock: { evidenceId: evidenceB, clockId: `camera:${evidenceB}`, startMs: 5_000, endMs: 7_000, uncertaintyMs: 500 } },
			{ eventId: 'EVENT-ALARM-01', cueType: 'alarm', label: 'Illustrative alarm light', status: 'hypothesis', reviewStatus: 'unreviewed', evidenceIds: [evidenceB], actorIds: [], targetRefs: [{ kind: 'primitive', targetId: 'OBJECT-01' }],
				action: { type: 'pulse_light_during_interval', colorHex: '#ffb347', minIntensity: 0.15, maxIntensity: 2.5, periodMs: 1_000 },
				clock: { evidenceId: evidenceB, clockId: `camera:${evidenceB}`, startMs: 6_000, endMs: 9_000, uncertaintyMs: 500 } },
			...[90, ...(withRotationConflict ? [-90] : [])].map((degrees, index) => ({
				eventId: `EVENT-ROTATE-0${index + 1}`, cueType: 'interact' as const, label: 'Illustrative prop rotation',
				status: 'hypothesis' as const, reviewStatus: 'unreviewed' as const, evidenceIds: [evidenceB], actorIds: [],
				targetRefs: [{ kind: 'primitive' as const, targetId: 'OBJECT-01' }],
				action: { type: 'rotate_prop_during_interval' as const, degrees },
				clock: { evidenceId: evidenceB, clockId: `camera:${evidenceB}`, startMs: 5_000, endMs: 7_000, uncertaintyMs: 500 }
			})),
			...(withMovementConflict ? [{
				eventId: 'EVENT-MOVE-02', cueType: 'move' as const, label: 'Conflicting alternate movement', status: 'hypothesis' as const, reviewStatus: 'unreviewed' as const,
				evidenceIds: [evidenceA], actorIds: ['ACTOR-01'], targetRefs: [{ kind: 'actor' as const, targetId: 'ACTOR-01' }],
				action: { type: 'move_during_interval' as const, fromMeters: [-1, 0, 0] as [number, number, number], toMeters: [-1, 0, 4] as [number, number, number] },
				clock: { evidenceId: evidenceA, clockId: `camera:${evidenceA}`, startMs: 1_000, endMs: 3_000, uncertaintyMs: 250 }
			}] : [])
		],
		environment: { kind, seed: 42, cellSizeMeters: 32, extentMeters: { x: 320, z: 320 },
			coordinateStatus: calibrated ? 'calibrated_metric' : 'illustrative_uncalibrated',
			calibrationEvidenceIds: calibrated ? [evidenceA] : [] },
		quality: { profile: 'retro', maxTextureDimension: 128, maxTriangles: 100_000, maxInstances: 20_000, activeSceneMemoryMiB: 8 },
		provenance: { intakeStatus: 'USER_INTAKE_UNVERIFIED', clockPolicy: 'source_local_unaligned', identityPolicy: 'pseudonymous_visual_handles', motivePolicy: 'unknown_or_cited_hypothesis' }
	});
	return createSceneRuntimeThreeV1(compileSceneRuntimeRecipeV1(plan));
}

describe('SceneRuntimeThreeV1', () => {
	it('composes a placement as translation, then rotation, then scale (MAT-01)', () => {
		// +90 degrees about Y with a different scale per axis, so any other order gives another matrix.
		const runtime = makeRuntime('beach', false, false, false, { rotationQuaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 3, 4] });
		try {
			const prop = runtime.targetNodes.get('primitive:OBJECT-01')!;
			const expected = [0, 0, -2, 0, 0, 3, 0, 0, 4, 0, 0, 0, 2, 0, 1, 1]; // column-major
			const check = () => prop.matrix.elements.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 6));
			expect(prop.matrix.elements).toHaveLength(16);
			check();
			// Local (1,1,1): scale (2,3,4), rotate (4,3,-2), translate (6,3,-1).
			const moved = new Vector3(1, 1, 1).applyMatrix4(prop.matrix);
			[6, 3, -1].forEach((value, axis) => expect(moved.getComponent(axis)).toBeCloseTo(value, 6));
			runtime.setSourceTime(`camera:${evidenceB}`, 6_000);
			runtime.setSourceTime(`camera:${evidenceB}`, 7_000);
			prop.updateMatrix();
			check();
		} finally { runtime.dispose(); }
	});

	it('seeks local prop rotation alongside visibility and restores placement outside its clock and interval', () => {
		const runtime = makeRuntime();
		try {
			const prop = runtime.targetNodes.get('primitive:OBJECT-01')!;
			const base = prop.quaternion.clone();
			runtime.setSourceTime(`camera:${evidenceB}`, 6_000);
			expect(prop.visible).toBe(true);
			expect(prop.quaternion.angleTo(base)).toBeCloseTo(Math.PI / 4);
			runtime.setSourceTime(`camera:${evidenceB}`, 7_000);
			expect(prop.quaternion.equals(base)).toBe(true);
			runtime.setSourceTime(`camera:${evidenceB}`, 6_000);
			expect(prop.quaternion.angleTo(base)).toBeCloseTo(Math.PI / 4);
			runtime.setSourceTime(`camera:${evidenceA}`, 6_000);
			expect(prop.quaternion.equals(base)).toBe(true);
		} finally { runtime.dispose(); }
	});

	it('reports when a move cue, not the planned position, places an object', () => {
		const runtime = makeRuntime();
		try {
			const clock = `camera:${evidenceA}`;
			expect(runtime.isPositionCueDriven('ACTOR-01')).toBe(false);
			// The cue starts at the planned position, so comparing positions would miss it.
			runtime.setSourceTime(clock, 1_000);
			expect(runtime.isPositionCueDriven('ACTOR-01')).toBe(true);
			expect(runtime.isPositionCueDriven('OBJECT-01')).toBe(false);
			runtime.setSourceTime(clock, 3_000);
			expect(runtime.isPositionCueDriven('ACTOR-01')).toBe(false);
			// A rotation cue keeps the planned position.
			runtime.setSourceTime(`camera:${evidenceB}`, 6_000);
			expect(runtime.isPositionCueDriven('OBJECT-01')).toBe(false);
		} finally { runtime.dispose(); }
	});

	it('keeps the planned position in charge when move cues conflict', () => {
		const runtime = makeRuntime('beach', false, true);
		try {
			runtime.setSourceTime(`camera:${evidenceA}`, 2_000);
			expect(runtime.isPositionCueDriven('ACTOR-01')).toBe(false);
		} finally { runtime.dispose(); }
	});

	it('keeps base rotation when incompatible proposals overlap', () => {
		const runtime = makeRuntime('beach', false, false, true);
		try {
			const prop = runtime.targetNodes.get('primitive:OBJECT-01')!;
			const base = prop.quaternion.clone();
			runtime.setSourceTime(`camera:${evidenceB}`, 6_000);
			expect(prop.quaternion.equals(base)).toBe(true);
			expect(prop.userData.conflictEventIds).toEqual(['EVENT-ROTATE-01', 'EVENT-ROTATE-02']);
		} finally { runtime.dispose(); }
	});
	it('pulses an illustrative alarm light deterministically only on its bound source clock and interval', () => {
		const runtime = makeRuntime();
		try {
			const target = runtime.targetNodes.get('primitive:OBJECT-01')!;
			const light = target.getObjectByName('event-pulse:EVENT-ALARM-01') as import('three').PointLight;
			expect(light).toBeDefined();
			runtime.setSourceTime(`camera:${evidenceA}`, 6_250);
			expect(light.visible).toBe(false);
			runtime.setSourceTime(`camera:${evidenceB}`, 6_000);
			const midpointIntensity = light.intensity;
			expect(light.visible).toBe(true);
			runtime.setSourceTime(`camera:${evidenceB}`, 6_250);
			const peakIntensity = light.intensity;
			expect(peakIntensity).toBeGreaterThan(midpointIntensity);
			expect(target.visible).toBe(true);
			runtime.setSourceTime(`camera:${evidenceB}`, 9_000);
			expect(light.visible).toBe(false);
			runtime.setSourceTime(`camera:${evidenceB}`, 6_250);
			expect(target.visible).toBe(true);
			expect(light.visible).toBe(true);
			expect(light.intensity).toBe(peakIntensity);
		} finally {
			runtime.dispose();
		}
	});

	it('renders four connected bedrooms and stable furniture IDs from the house plan while preserving event targets', () => {
		const runtime = makeRuntime('four-bedroom-house');
		try {
			const house = runtime.root.getObjectByName('four-bedroom-house-v1')!;
			const rooms = house.children.filter((child) => /^bedroom-[1-4]$/.test(child.name));
			expect(rooms).toHaveLength(4);
			for (const room of rooms) expect(room.userData.connectsTo).toEqual(['hallway']);
			expect(house.getObjectByName('bedroom-1-desk')?.userData.houseObject).toEqual({
				id: 'bedroom-1-desk', label: 'Desk', room: 'Bedroom 1'
			});
			expect(runtime.selectEvent('EVENT-MOVE-01')?.targets[0]).toBe(runtime.targetNodes.get('actor:ACTOR-01'));
		} finally {
			runtime.dispose();
		}
	});

	it('rejects attempts to assign metric status to the generated house even with an evidence ID', () => {
		expect(() => makeRuntime('four-bedroom-house', true)).toThrow('The procedural house layout is illustrative');
	});
	it('renders the recipe environment, generated actors, and registry primitives with stable targets', () => {
		const runtime = makeRuntime();
		expect(runtime.root.userData).toMatchObject({ caseId, sceneId, coordinateStatus: 'illustrative_uncalibrated', illustrative: true });
		expect(runtime.environmentInstanceCount).toBe(36);
		expect(runtime.actors.has('ACTOR-01')).toBe(true);
		expect(runtime.targetNodes.get('primitive:OBJECT-01')?.position.toArray()).toEqual([2, 0, 1]);
		expect(runtime.selectEvent('EVENT-MOVE-01')?.targets[0]).toBe(runtime.targetNodes.get('actor:ACTOR-01'));
		runtime.dispose();
	});

	it('streams bounded environment cells by activity while retaining event targets', () => {
		const runtime = makeRuntime();
		try {
			expect(runtime.getResidencyMetrics()).toMatchObject({ loadedCells: 1, residentLimit: 9, mode: 'navigation' });
			expect(runtime.getEventFocusPosition('EVENT-MOVE-01')).toEqual([-1, 0, 0]);
			runtime.updateEnvironmentFocus([320, 0, 0], 'video-scrub', 2000);
			expect(runtime.getResidencyMetrics()).toMatchObject({ mode: 'video-scrub', queuedCells: 9 });
			runtime.drainEnvironmentCellQueue(1);
			expect(runtime.getResidencyMetrics()).toMatchObject({ loadedCells: 1, queuedCells: 8 });
			expect(runtime.targetNodes.get('actor:ACTOR-01')).toBeTruthy();
			runtime.updateEnvironmentFocus([320, 0, 0], 'editing', 2600);
			expect(runtime.getResidencyMetrics()).toMatchObject({ mode: 'editing', loadedCells: 1, queuedCells: 8 });
		} finally {
			runtime.dispose();
		}
	});

	it('counts builds, evictions and cache releases for the performance dialog (LIVE-05)', () => {
		const runtime = makeRuntime();
		try {
			const start = runtime.getResidencyMetrics();
			expect(start).toMatchObject({ cellBuilds: 0, cellHits: 0, cellEvictions: 0, cacheReleases: 0 });
			runtime.updateEnvironmentFocus([320, 0, 0], 'video-scrub', 2000);
			runtime.drainEnvironmentCellQueue(1);
			const built = runtime.getResidencyMetrics();
			expect(built.cellBuilds).toBe(1);
			// A release is counted.
			const released = runtime.releasePreviewCache();
			expect(released.releasedCells).toBeGreaterThanOrEqual(0);
			expect(runtime.getResidencyMetrics().cacheReleases).toBe(1);
		} finally {
			runtime.dispose();
		}
	});

	it('evicts cells when focus sweeps past the resident limit (LIVE-05 eviction counter)', () => {
		const runtime = makeRuntime();
		try {
			// Walk focus across distant tiles, spaced beyond the unload grace period, and build cells as we go.
			for (let step = 1; step <= 16; step++) {
				runtime.updateEnvironmentFocus([step * 400, 0, 0], 'video-scrub', 10_000 * step);
				runtime.drainEnvironmentCellQueue(4);
			}
			const counters = runtime.getResidencyMetrics();
			expect(counters.cellBuilds).toBeGreaterThan(9);
			expect(counters.cellEvictions).toBeGreaterThanOrEqual(1);
			expect(counters.loadedCells).toBeLessThanOrEqual(counters.residentLimit);
		} finally {
			runtime.dispose();
		}
	});

	it('scrubs one absolute source clock at a time and applies visibility and movement actions', () => {
		const runtime = makeRuntime();
		const actor = runtime.targetNodes.get('actor:ACTOR-01')!;
		const prop = runtime.targetNodes.get('primitive:OBJECT-01')!;
		expect(prop.visible).toBe(false);
		runtime.setSourceTime(`camera:${evidenceB}`, 5_000);
		expect(prop.visible).toBe(true);
		expect(actor.position.toArray()).toEqual([-1, 0, 0]);
		runtime.setSourceTime(`camera:${evidenceB}`, 7_000);
		expect(prop.visible).toBe(false);
		runtime.setSourceTime(`camera:${evidenceA}`, 2_000);
		expect(actor.position.toArray()).toEqual([1, 0, 0]);
		expect(runtime.activeSourceTime).toEqual({ clockId: `camera:${evidenceA}`, sourceTimeMs: 2_000 });
		runtime.dispose();
	});

	it('holds actor transform and animation at baseline while movement cues conflict', () => {
		const runtime = makeRuntime('beach', false, true);
		try {
			const actor = runtime.targetNodes.get('actor:ACTOR-01')!;
			runtime.setSourceTime(`camera:${evidenceA}`, 2_000);
			expect(actor.position.toArray()).toEqual([-1, 0, 0]);
			expect(actor.userData.conflictEventIds).toEqual(['EVENT-MOVE-01', 'EVENT-MOVE-02']);
		} finally {
			runtime.dispose();
		}
	});

	it('requires registered custom-environment and asset resolvers instead of loading arbitrary URLs', () => {
		const runtime = makeRuntime();
		const recipe = { ...runtime.recipe, environment: { ...runtime.recipe.environment, kind: 'custom' as const } };
		runtime.dispose();
		expect(() => createSceneRuntimeThreeV1(recipe)).toThrow('SCENE_CUSTOM_RECIPE_RESOLVER_REQUIRED');
		const assetRecipe = { ...runtime.recipe, assets: [{ assetId: '66666666-6666-4666-8666-666666666666', assetRevision: 1, sha256: hashA }] };
		expect(() => createSceneRuntimeThreeV1(assetRecipe)).toThrow('SCENE_ASSET_RESOLVER_REQUIRED');
	});
});
