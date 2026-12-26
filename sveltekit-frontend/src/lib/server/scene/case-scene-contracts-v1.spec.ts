// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildSceneGenerationPlanV1 } from '$lib/server/reconstruction/scene-generation-plan-v1.js';
import {
	compileCaseSceneActorRegistryV1,
	directCaseSceneActorLinksV1,
	findUnregisteredPlanActorsV1,
	type CaseSceneActorRegistryInputV1
} from './case-scene-actor-registry-v1.js';
import {
	compileCaseSceneEventTracksV1,
	evaluateCaseSceneEventTracksAtV1,
	type CaseSceneEventTracksInputV1
} from './case-scene-event-tracks-v1.js';
import { auditCaseScenePlanV1 } from './case-scene-plan-audit-v1.js';
import { compileCaseSceneSourceTimelineV1, type CaseSceneSourceTimelineInputV1 } from './case-scene-source-timeline-v1.js';

const uuid = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const caseId = uuid('4');
const sceneId = uuid('3');
const otherSceneId = uuid('6');
const thirdSceneId = uuid('7');
const evidenceId = uuid('1');
const hash = 'a'.repeat(64);
const revision = `sha256:${hash}`;

const plan = (over: Record<string, unknown> = {}) => buildSceneGenerationPlanV1({
	schema: 'parent-atlas.scene-generation-plan/v1', caseId, sceneId, expectedSceneRevision: 0,
	generator: 'procedural-three-scene-v1', caseIntake: null,
	narrative: { why: { status: 'unknown' }, how: { status: 'unknown' } },
	sources: [{ evidenceId, sourceRevision: revision, sha256: hash }],
	actors: [{ actorId: 'ACTOR-01', label: 'Unidentified person A' }],
	primitives: [{ objectId: 'OBJECT-01', registryId: 'box' }],
	placements: [],
	events: [
		{ eventId: 'EVENT-01', cueType: 'enter', label: 'Cited', status: 'hypothesis', reviewStatus: 'unreviewed', evidenceIds: [evidenceId], clock: { evidenceId, clockId: 'CAM-A', startMs: 0, endMs: 10, uncertaintyMs: 0 } },
		{ eventId: 'EVENT-02', cueType: 'custom', label: 'Blockout', status: 'hypothesis', reviewStatus: 'unreviewed', evidenceIds: [], clock: { evidenceId: null, clockId: `scene:${sceneId}`, startMs: 0, endMs: 10, uncertaintyMs: 0 } }
	],
	environment: { kind: 'urban', seed: 1, cellSizeMeters: 16, extentMeters: { x: 320, z: 320 }, coordinateStatus: 'illustrative_uncalibrated' },
	quality: { profile: 'retro', maxTextureDimension: 128, maxTriangles: 50_000, maxInstances: 100, activeSceneMemoryMiB: 8 },
	provenance: { intakeStatus: 'USER_INTAKE_UNVERIFIED', clockPolicy: 'source_local_unaligned', identityPolicy: 'pseudonymous_visual_handles', motivePolicy: 'unknown_or_cited_hypothesis' },
	...over
});

describe('auditCaseScenePlanV1', () => {
	it('separates cited hypotheses from blockout and reports layout streaming', () => {
		const audit = auditCaseScenePlanV1(plan());
		expect(audit.blockers).toEqual([]);
		expect(audit.epistemic.citedHypothesisEventIds).toEqual(['EVENT-01']);
		expect(audit.epistemic.userBlockoutEventIds).toEqual(['EVENT-02']);
		expect(audit.epistemic.sourceBackedEventIds).toEqual([]);
		expect(audit.epistemic.unknownNarrative).toEqual(['how', 'why']);
		expect(audit.warnings).toContain('LAYOUT_REQUIRES_CELL_STREAMING');
	});

	it('blocks unsupported registry entries and exceeded budgets', () => {
		const audit = auditCaseScenePlanV1(plan({
			primitives: [{ objectId: 'OBJECT-01', registryId: 'box' }, { objectId: 'OBJECT-02', registryId: 'car' }],
			quality: { profile: 'retro', maxTextureDimension: 128, maxTriangles: 1, maxInstances: 1, activeSceneMemoryMiB: 8 }
		}));
		expect(audit.blockers).toEqual(['INSTANCE_BUDGET_EXCEEDED', 'PRIMITIVE_REGISTRY_ENTRY_UNSUPPORTED:OBJECT-02:car', 'TRIANGLE_BUDGET_EXCEEDED']);
	});
});

const cite = [{ evidenceId, sourceRevision: revision, referenceId: 'seg-1' }];
const caseItem = (itemId: string, startMs: number, endMs: number, clockId = 'CAM-A') => ({ itemId, clockId, startMs, endMs, caseEventId: 'EV-1', citations: cite });
const target = (targetId: string, capability: 'actor' | 'prop') => ({ targetId, capability, visible: false, position: [0, 0, 0] as [number, number, number], hingeRad: 0, lightIntensity: 0, materialStateId: 'base' });
const tracks = (): CaseSceneEventTracksInputV1 => ({
	schema: 'atlas.case-scene-event-tracks.v1', sceneId, sceneRevision: 2,
	targets: [target('actor-a', 'actor'), target('fire', 'prop')],
	tracks: [
		{ trackId: 'motion', kind: 'actor_motion', origin: 'case_event', items: [{ ...caseItem('m1', 0, 100), effect: { type: 'move_to', targetId: 'actor-a', from: [0, 0, 0], to: [10, 0, 0] } }] },
		{ trackId: 'props', kind: 'prop_environment', origin: 'case_event', items: [{ ...caseItem('p1', 20, 60), effect: { type: 'set_visibility', targetId: 'fire', visible: true } }] },
		{ trackId: 'sim', kind: 'actor_motion', origin: 'goap_simulation', items: [{ itemId: 's1', clockId: 'CAM-A', startMs: 0, endMs: 100, simulationRunId: 'run-1', effect: { type: 'move_to', targetId: 'actor-a', from: [0, 0, 0], to: [0, 0, 99] } }] },
		{ trackId: 'sound', kind: 'effects_audio', origin: 'case_event', items: [{ ...caseItem('a1', 0, 100), effectKind: 'audio', assetId: 'alarm-loop' }] },
		{ trackId: 'talk', kind: 'cited_dialogue', origin: 'case_event', items: [{ ...caseItem('d1', 30, 40), speakerActorId: 'actor-a', text: 'Quoted line' }] },
		{ trackId: 'cam', kind: 'camera', origin: 'case_event', items: [{ ...caseItem('c1', 0, 50), cameraPreset: 'top-down' }] }
	]
});
const current = { sceneId, sceneRevision: 2 };

describe('case scene event tracks', () => {
	it('gives identical state for forward and reverse seeks with half-open intervals', () => {
		const compiled = compileCaseSceneEventTracksV1(tracks());
		const times = [0, 19, 20, 30, 59, 60, 99, 100];
		const read = (time: number) => evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-A', time, { current });
		const forward = times.map(read);
		expect([...times].reverse().map(read).reverse()).toEqual(forward);
		const fire = (index: number) => forward[index]!.targets.find((state) => state.targetId === 'fire')!.visible;
		expect([fire(1), fire(2), fire(4), fire(5)]).toEqual([false, true, true, false]);
		expect(forward[3]!.camera.preset).toBe('top-down');
		expect(forward[3]!.dialogue.map((line) => line.itemId)).toEqual(['d1']);
		expect(forward[0]!.missingAssetItemIds).toEqual(['a1']);
	});

	it('isolates clocks, hides simulation by default and never lets it override a case event', () => {
		const compiled = compileCaseSceneEventTracksV1(tracks());
		expect(evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-B', 30, { current }).activeItems).toEqual([]);
		const frame = evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-A', 50, { current, includeSimulation: true, availableAssetIds: new Set(['alarm-loop']) });
		expect(frame.overriddenItemIds).toEqual(['s1']);
		expect(frame.targets.find((state) => state.targetId === 'actor-a')!.position).toEqual([5, 0, 0]);
		expect(frame.effects.map((effect) => effect.itemId)).toEqual(['a1']);
		expect(evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-A', 50, { current }).overriddenItemIds).toEqual([]);
	});

	it('leaves a conflicting channel at baseline and hashes independently of input order', () => {
		const input = tracks();
		input.tracks.push({ trackId: 'motion-2', kind: 'actor_motion', origin: 'case_event', items: [{ ...caseItem('m2', 0, 100), effect: { type: 'move_to', targetId: 'actor-a', from: [0, 0, 0], to: [0, 5, 0] } }] });
		const compiled = compileCaseSceneEventTracksV1(input);
		const frame = evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-A', 50, { current });
		expect(frame.conflictItemIds).toEqual(['m1', 'm2']);
		expect(frame.targets.find((state) => state.targetId === 'actor-a')!.position).toEqual([0, 0, 0]);
		expect(compileCaseSceneEventTracksV1({ ...input, tracks: [...input.tracks].reverse() }).contentSha256).toBe(compiled.contentSha256);
	});

	it('rejects stale, cancelled and tampered reads and simulation promotion', () => {
		const compiled = compileCaseSceneEventTracksV1(tracks());
		expect(() => evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-A', 1, { current: { sceneId, sceneRevision: 3 } })).toThrow('STALE_REVISION');
		const controller = new AbortController();
		controller.abort();
		expect(() => evaluateCaseSceneEventTracksAtV1(compiled, 'CAM-A', 1, { current, signal: controller.signal })).toThrow('CANCELLED');
		expect(() => evaluateCaseSceneEventTracksAtV1({ ...compiled, targets: [] }, 'CAM-A', 1, { current })).toThrow('HASH_MISMATCH');
		const promoted = tracks();
		(promoted.tracks[2]!.items[0] as { caseEventId?: string }).caseEventId = 'EV-1';
		expect(() => compileCaseSceneEventTracksV1(promoted)).toThrow('ORIGIN_CASE_EVENT_MISMATCH');
		const uncited = tracks();
		(uncited.tracks[4]!.items[0] as { citations: unknown[] }).citations = [];
		expect(() => compileCaseSceneEventTracksV1(uncited)).toThrow('DIALOGUE_REQUIRES_CITATION');
	});
});

const lane = (laneId: string, startMs: number, uncertaintyMs: number | null = 100) => ({
	laneId, sourceKind: 'camera' as const, evidenceId, sourceRevision: revision, clockId: laneId,
	timeBasis: 'SOURCE_WALL_CLOCK' as const, uncertaintyMs,
	events: [{ eventId: 'e1', startMs, endMs: startMs + 10, label: 'Door' }]
});
const proposal = (proposalId: string, from: string, to: string, statedOffsetMs: number | null = null) => ({
	proposalId, from: { laneId: from, eventId: 'e1', edge: 'start' as const }, to: { laneId: to, eventId: 'e1', edge: 'start' as const },
	fromSourceRevision: revision, toSourceRevision: revision, statedOffsetMs, matchUncertaintyMs: 50, rationale: 'Same door slam', proposedBy: 7
});
const accept = (proposalId: string, sequence = 1, decision: 'ACCEPTED' | 'REJECTED' = 'ACCEPTED') => ({
	decisionId: uuid('5'), proposalId, sequence, decision, reviewerId: 9
});
const timeline = (over: Partial<CaseSceneSourceTimelineInputV1> = {}) => compileCaseSceneSourceTimelineV1({
	caseId, lanes: [lane('alarm', 1_000), lane('camera', 5_000), lane('dispatch', 9_000)], ...over
});

describe('case scene source timeline', () => {
	it('keeps unreviewed and rejected clocks unaligned', () => {
		const result = timeline({ proposals: [proposal('p1', 'alarm', 'camera')] });
		expect(result.alignedGroups).toEqual([]);
		expect(result.unalignedLaneIds).toEqual(['alarm', 'camera', 'dispatch']);
		expect(result.offsets[0]).toMatchObject({ state: 'PROPOSED', offsetMs: 4_000, uncertaintyMs: 250 });
		const rejected = timeline({ proposals: [proposal('p1', 'alarm', 'camera')], decisions: [accept('p1'), accept('p1', 2, 'REJECTED')] });
		expect(rejected.alignedGroups).toEqual([]);
	});

	it('aligns only accepted lanes, preserves source times and flags ambiguous order', () => {
		const result = timeline({ proposals: [proposal('p1', 'alarm', 'camera')], decisions: [accept('p1')] });
		expect(result.unalignedLaneIds).toEqual(['dispatch']);
		expect(result.alignedGroups[0]!.events.map((event) => [event.laneId, event.startMs, event.orderAmbiguousWithPrevious]))
			.toEqual([['alarm', 1_000, false], ['camera', 1_000, true]]);
		expect(result.lanes.find((entry) => entry.laneId === 'camera')!.events[0]!.startMs).toBe(5_000);
	});

	it('keeps unknown uncertainty unknown and fails closed on contradiction or stale revision', () => {
		const unknown = timeline({ lanes: [lane('alarm', 1_000, null), lane('camera', 5_000)], proposals: [proposal('p1', 'alarm', 'camera', 3_000)], decisions: [accept('p1')] });
		expect(unknown.offsets[0]).toMatchObject({ uncertaintyMs: null, offsetOrigin: 'REVIEWER_STATED', offsetMs: 3_000 });
		const contradiction = timeline({
			proposals: [proposal('p1', 'alarm', 'camera'), proposal('p2', 'camera', 'dispatch'), proposal('p3', 'alarm', 'dispatch', 60_000)],
			decisions: [accept('p1'), accept('p2'), accept('p3')]
		});
		expect(contradiction.alignedGroups).toEqual([]);
		expect(contradiction.offsets.map((offset) => offset.state)).toEqual(['CONFLICTING', 'CONFLICTING', 'CONFLICTING']);
		const stale = timeline({ proposals: [{ ...proposal('p1', 'alarm', 'camera'), toSourceRevision: `sha256:${'b'.repeat(64)}` }], decisions: [accept('p1')] });
		expect(stale.offsets[0]!.state).toBe('STALE_SOURCE_REVISION');
		expect(stale.alignedGroups).toEqual([]);
	});
});

const actor = (scene: string, label = 'Unidentified person A') => ({ sceneId: scene, actorId: 'ACTOR-01', label, placeholder: { meshKey: 'person-neutral', illustrative: true as const, isEvidence: false as const } });
const link = (from: string, to: string, sequence = 1, decision: 'LINKED' | 'WITHDRAWN' = 'LINKED') => ({
	from: { sceneId: from, actorId: 'ACTOR-01' }, to: { sceneId: to, actorId: 'ACTOR-01' }, decision, sequence,
	reviewDecisionId: uuid('5'), reviewerId: 9, rationale: 'Same jacket in both recordings',
	citations: [{ evidenceId, sourceRevision: revision, locator: 'frame 12' }]
});
const registry = (over: Partial<CaseSceneActorRegistryInputV1> = {}) => compileCaseSceneActorRegistryV1({
	caseId, sources: [{ evidenceId, sourceRevision: revision }], actors: [actor(sceneId), actor(otherSceneId), actor(thirdSceneId)], ...over
});

describe('case scene actor registry', () => {
	it('keeps scenes separate by default and never closes links transitively', () => {
		const ref = { sceneId, actorId: 'ACTOR-01' };
		expect(directCaseSceneActorLinksV1(registry(), ref)).toEqual([]);
		const linked = registry({ linkDecisions: [link(sceneId, otherSceneId), link(otherSceneId, thirdSceneId)] });
		expect(directCaseSceneActorLinksV1(linked, ref).map((entry) => entry.sceneId)).toEqual([otherSceneId]);
		const withdrawn = registry({ linkDecisions: [link(sceneId, otherSceneId), link(otherSceneId, sceneId, 2, 'WITHDRAWN')] });
		expect(directCaseSceneActorLinksV1(withdrawn, ref)).toEqual([]);
	});

	it('rejects names, uncited or out-of-case links, and marks stale citations', () => {
		expect(() => registry({ actors: [actor(sceneId, 'John Smith')] })).toThrow('generic pseudonym');
		expect(() => registry({ linkDecisions: [{ ...link(sceneId, otherSceneId), citations: [] }] })).toThrow();
		expect(() => registry({ sources: [], linkDecisions: [link(sceneId, otherSceneId)] })).toThrow('CITATION_NOT_AUTHORIZED');
		expect(() => registry({ linkDecisions: [link(sceneId, sceneId)] })).toThrow('CROSS_SCENE');
		const stale = registry({ sources: [{ evidenceId, sourceRevision: `sha256:${'b'.repeat(64)}` }], linkDecisions: [link(sceneId, otherSceneId)] });
		expect(stale.links[0]!.state).toBe('STALE_CITATION');
		expect(directCaseSceneActorLinksV1(stale, { sceneId, actorId: 'ACTOR-01' })).toEqual([]);
	});

	it('reports plan actors missing from the registry', () => {
		expect(findUnregisteredPlanActorsV1(registry(), plan())).toEqual([]);
		expect(findUnregisteredPlanActorsV1(registry({ actors: [actor(otherSceneId)] }), plan())).toEqual(['ACTOR-01']);
	});
});
