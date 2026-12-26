import { describe, expect, it, vi } from 'vitest';
import { SceneControllerV1 } from '../scene/scene-controller-v1.js';
import { buildSceneGenerationPlanV1 } from '$lib/server/reconstruction/scene-generation-plan-v1.js';
import { compileSceneRuntimeRecipeV1 } from './scene-runtime-recipe-v1.js';
import { createSceneRuntimeThreeV1 } from './scene-runtime-three-v1.js';
import { scenePreviewDraftV1Schema } from './scene-preview-draft-v1.js';
import { SceneTransformEditContextV1, yawTransformV1, type SceneObjectTransformEditV1 } from './scene-object-transform-edits-v1.js';

const caseId = '44444444-4444-4444-8444-444444444444';
const sceneId = '33333333-3333-4333-8333-333333333333';

function setup() {
	const plan = buildSceneGenerationPlanV1({
		schema: 'parent-atlas.scene-generation-plan/v1', caseId, sceneId, expectedSceneRevision: 0, generator: 'procedural-three-scene-v1',
		caseIntake: null, narrative: { why: { status: 'unknown' }, how: { status: 'unknown' } }, sources: [], reviewedObservations: [],
		environment: { kind: 'beach', seed: 1, cellSizeMeters: 32, extentMeters: { x: 320, z: 320 }, coordinateStatus: 'illustrative_uncalibrated', calibrationEvidenceIds: [] },
		actors: [{ actorId: 'ACTOR-01', label: 'Person 01', appearance: 'Unidentified proxy', evidenceIds: [] }],
		primitives: [{ objectId: 'OBJECT-01', registryId: 'cone' }], assets: [],
		placements: [{ placementId: 'PLACEMENT-PROP', targetKind: 'primitive', targetId: 'OBJECT-01', positionMeters: [2, 0, 3], rotationQuaternion: [0, 0, 0, 1], scale: [1, 1, 1] }],
		events: [{ eventId: 'EVENT-01', cueType: 'timed_prop', label: 'Cone shown', status: 'hypothesis', reviewStatus: 'unreviewed', evidenceIds: [], actorIds: [],
			targetRefs: [{ kind: 'primitive', targetId: 'OBJECT-01' }],
			clock: { evidenceId: null, clockId: `scene:${sceneId}`, startMs: 1_000, endMs: 4_000, uncertaintyMs: 0 }, action: { type: 'visible_during_interval', visible: true } }],
		quality: { profile: 'retro', maxTextureDimension: 128, maxTriangles: 100_000, maxInstances: 20_000, activeSceneMemoryMiB: 8 },
		provenance: { intakeStatus: 'USER_INTAKE_UNVERIFIED', clockPolicy: 'source_local_unaligned', identityPolicy: 'pseudonymous_visual_handles', motivePolicy: 'unknown_or_cited_hypothesis' }
	} as never);
	return { plan, runtime: createSceneRuntimeThreeV1(compileSceneRuntimeRecipeV1(plan)) };
}

describe('local object transform edits', () => {
	it('moves, undoes and redoes locally, survives scrubbing, and drops an edit undone to the plan', () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const { runtime } = setup();
		let edits: SceneObjectTransformEditV1[] = [];
		const context = new SceneTransformEditContextV1((next) => { edits = next; });
		const controller = new SceneControllerV1(context);
		context.attach(runtime);
		const node = runtime.targetNodes.get('primitive:OBJECT-01')!;
		const planned = context.getObject('OBJECT-01')!.transform;
		expect(planned.position).toEqual([2, 0, 3]);

		controller.transformObject('OBJECT-01', { ...planned, position: [5, 0, 1] });
		controller.transformObject('OBJECT-01', yawTransformV1(context.getObject('OBJECT-01')!.transform, 90));
		runtime.setSourceTime(`scene:${sceneId}`, 2000);
		expect(node.position.toArray()).toEqual([5, 0, 1]);
		expect(node.quaternion.y).toBeCloseTo(Math.SQRT1_2);
		expect(edits).toHaveLength(1);

		controller.undo();
		controller.undo();
		expect(node.position.toArray()).toEqual([2, 0, 3]);
		expect(edits).toEqual([]);
		controller.redo();
		expect(edits).toEqual([{ objectId: 'OBJECT-01', position: [5, 0, 1], rotation: planned.rotation, scale: planned.scale }]);
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
		runtime.dispose();
	});

	it('round-trips through the saved draft and reopens on a fresh runtime', () => {
		const { plan, runtime } = setup();
		const context = new SceneTransformEditContextV1();
		context.attach(runtime);
		context.setObjectTransform('ACTOR-01', yawTransformV1({ position: [1, 0, -4], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, 15));
		const draft = scenePreviewDraftV1Schema.parse(JSON.parse(JSON.stringify({
			schema: 'parent-atlas.scene-preview-draft/v1', plan, annotations: [], transformEdits: context.serialize()
		})));
		const fresh = setup().runtime;
		const reopened = new SceneTransformEditContextV1();
		reopened.attach(fresh, draft.transformEdits);
		expect(reopened.serialize()).toEqual(context.serialize());
		expect(fresh.targetNodes.get('actor:ACTOR-01')!.position.toArray()).toEqual([1, 0, -4]);
		runtime.dispose();
		fresh.dispose();
	});

	it('rejects unknown, duplicate and out-of-range edits', () => {
		const { plan, runtime } = setup();
		const edit = { objectId: 'OBJECT-01', position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
		const parse = (transformEdits: unknown[]) => scenePreviewDraftV1Schema.safeParse({ schema: 'parent-atlas.scene-preview-draft/v1', plan, annotations: [], transformEdits }).success;
		expect(parse([edit])).toBe(true);
		expect(parse([edit, edit])).toBe(false);
		expect(parse([{ ...edit, objectId: 'NOT-IN-PLAN' }])).toBe(false);
		expect(parse([{ ...edit, rotation: [0, 0, 0, 0.5] }])).toBe(false);
		expect(parse([{ ...edit, scale: [0, 1, 1] }])).toBe(false);
		const context = new SceneTransformEditContextV1();
		expect(() => context.attach(runtime, [{ ...edit, objectId: 'GONE' } as SceneObjectTransformEditV1])).toThrow('SCENE_TRANSFORM_EDIT_TARGET_MISSING');
		expect(runtime.getObjectTransform('GONE')).toBeNull();
		runtime.dispose();
	});
});
