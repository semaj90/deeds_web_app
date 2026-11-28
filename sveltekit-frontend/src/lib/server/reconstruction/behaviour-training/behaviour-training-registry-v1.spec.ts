// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	BEHAVIOUR_ACTION_LABELS_V1,
	behaviourSplitForSourceV1,
	buildBehaviourTrainingRegistryV1,
	type BehaviourTrainingExampleV1,
} from './behaviour-training-registry-v1.js';

const evidenceId = '77777777-7777-4777-8777-777777777777';
const source = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`;

function pose(i: number, sourceSha256: string, offset: number) {
	return {
		schema: 'atlas.pose-observation.v1', evidenceId, sourceSha256, sourceRevision: sourceSha256, analysisRevision: 'a1',
		framePtsUs: i * 33_333, frameIndex: i, frameWidth: 640, frameHeight: 480, skeletonSchemaId: 'human.coco17.v1',
		trackId: 't1', trackScopeId: 'scope-1', origin: 'manual', modelRevision: null, reviewState: 'REVIEWED',
		keypoints: Array.from({ length: 17 }, (_, index) => ({ index, x: offset + i + index, y: 100 + index, confidence: 1, visibility: 'visible' })),
	};
}

function example(n: number, overrides: Partial<BehaviourTrainingExampleV1> = {}): BehaviourTrainingExampleV1 {
	const sourceSha256 = overrides.sourceSha256 ?? source(n);
	return {
		schema: 'atlas.behaviour-training-example.v1', exampleId: `ex-${n}`, provenanceClass: 'SYNTHETIC_FIXTURE', datasetArtifactId: null,
		label: 'WALK', evidenceId, sourceSha256, trackId: 't1', poses: Array.from({ length: 8 }, (_, i) => pose(i, sourceSha256, n)),
		labelerId: 'labeler', reviewerId: 'reviewer', reviewState: 'REVIEWED', ...overrides,
	};
}

const codeFor = (input: unknown) => buildBehaviourTrainingRegistryV1([input], 'seed').rejected[0]?.code;

describe('behaviour training registry v1', () => {
	it('offers only observable motion labels', () => {
		expect(BEHAVIOUR_ACTION_LABELS_V1).toEqual(['IDLE', 'WALK', 'INSPECT', 'REACH']);
		expect(codeFor({ ...example(1), label: 'SUSPICIOUS' })).toBe('SCHEMA_INVALID');
		expect(codeFor({ ...example(1), intent: 'flee' })).toBe('SCHEMA_INVALID');
	});

	it('never admits case evidence or non-commercial and unregistered datasets', () => {
		expect(codeFor(example(1, { provenanceClass: 'CASE_EVIDENCE' }))).toBe('CASE_EVIDENCE_NOT_TRAINABLE');
		for (const datasetArtifactId of [null, 'nv-tlabs/kimodo', 'unregistered/dataset']) {
			expect(codeFor(example(1, { provenanceClass: 'LICENSED_DATASET', datasetArtifactId }))).toBe('LICENSE_BLOCKED');
		}
	});

	it('requires an independent label review and reviewed poses', () => {
		expect(codeFor(example(1, { reviewState: 'UNREVIEWED' }))).toBe('LABEL_NOT_REVIEWED');
		expect(codeFor(example(1, { reviewerId: 'labeler' }))).toBe('SELF_REVIEW');
		const unreviewed = example(1);
		(unreviewed.poses[3] as { reviewState: string }).reviewState = 'UNREVIEWED';
		expect(codeFor(unreviewed)).toBe('POSE_NOT_REVIEWED');
	});

	it('rejects mixed recordings, unordered frames and short sequences', () => {
		const mixed = example(1);
		(mixed.poses[2] as { sourceSha256: string }).sourceSha256 = source(999);
		expect(codeFor(mixed)).toBe('POSE_SOURCE_MISMATCH');
		const unordered = example(1);
		(unordered.poses[2] as { framePtsUs: number }).framePtsUs = 0;
		expect(codeFor(unordered)).toBe('FRAMES_NOT_STRICTLY_ORDERED');
		expect(codeFor(example(1, { poses: example(1).poses.slice(0, 7) }))).toBe('SCHEMA_INVALID');
	});

	it('keeps every example from one recording in the same split', () => {
		const shared = source(5);
		const registry = buildBehaviourTrainingRegistryV1(
			[1, 2, 3].map((n) => example(n, { sourceSha256: shared, poses: Array.from({ length: 8 }, (_, i) => pose(i, shared, n * 20)) })),
			'seed',
		);
		expect(registry.examples).toHaveLength(3);
		expect(new Set(registry.examples.map((e) => e.split))).toEqual(new Set([behaviourSplitForSourceV1(shared, 'seed')]));
	});

	it('drops duplicate motion and rejects every copy when labels disagree', () => {
		const copy = (exampleId: string, label: 'WALK' | 'REACH') => ({ ...example(1, { label }), exampleId });
		const same = buildBehaviourTrainingRegistryV1([copy('a', 'WALK'), copy('b', 'WALK')], 'seed');
		expect([same.examples.length, same.rejected[0]?.code]).toEqual([1, 'DUPLICATE_SEQUENCE']);
		const conflict = buildBehaviourTrainingRegistryV1([copy('a', 'WALK'), copy('b', 'REACH')], 'seed');
		expect(conflict.examples).toHaveLength(0);
		expect(conflict.rejected.map((r) => r.code)).toEqual(['CONFLICTING_LABEL', 'CONFLICTING_LABEL']);
		const repeatedId = buildBehaviourTrainingRegistryV1([example(1), example(1)], 'seed');
		expect(repeatedId.examples).toHaveLength(0);
	});

	it('is order independent, and synthetic rows alone never meet the readiness floor', () => {
		const inputs = Array.from({ length: 400 }, (_, n) => example(n + 1, { label: BEHAVIOUR_ACTION_LABELS_V1[n % 4]! }));
		const forward = buildBehaviourTrainingRegistryV1(inputs, 'seed');
		expect(buildBehaviourTrainingRegistryV1([...inputs].reverse(), 'seed')).toEqual(forward);
		expect(forward.examples).toHaveLength(400);
		expect(forward.readiness).toMatchObject({ status: 'BELOW_FLOOR', reviewedNonSynthetic: 0 });
		expect(forward.manifestSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
	});
});
