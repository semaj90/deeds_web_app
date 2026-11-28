/**
 * Behaviour-recognition training-example registry (pure, no I/O, no training).
 *
 * Labels are OBSERVABLE ACTIONS only, taken from the character FSM states. There is no
 * label for intent, emotion, threat, suspicion or guilt, and the strict schema rejects
 * extra fields. An example points at reviewed pose observations by frame; it never copies
 * pixels or evidence text.
 *
 * Live case evidence is never admitted. Licensed datasets must pass the existing licence
 * gate. A second person must review each label. Splits are assigned per source recording
 * so frames from one video cannot appear in both training and test.
 *
 * The registry says nothing about which model consumes it. A skeleton-sequence
 * classifier is the natural consumer; a QLoRA adapter is an LLM technique and would need
 * its own text or vision-language formatting step on top of these records.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CHARACTER_FSM_STATES_V1 } from '$lib/characters/character-behavior-haircard-v1.js';
import { validateArtifactLicenseForQloraMergeV1 } from '$lib/reconstruction/video-clip-motion-classifier-v1.js';
import { parsePoseObservationV1, humanCoco17PoseSchemaV1, type PoseObservationV1 } from '$lib/shared/pose-skeleton-schema-v1.js';
import { stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';

/** DIALOGUE is excluded: skeleton motion alone cannot show that speech occurred. */
export const BEHAVIOUR_ACTION_LABELS_V1 = CHARACTER_FSM_STATES_V1.filter(
	(state): state is Exclude<(typeof CHARACTER_FSM_STATES_V1)[number], 'DIALOGUE'> => state !== 'DIALOGUE',
);
export type BehaviourActionLabelV1 = (typeof BEHAVIOUR_ACTION_LABELS_V1)[number];

export const BEHAVIOUR_MIN_FRAMES_V1 = 8;
/** Mirrors the project's classifier trust floor: 200 reviewed rows and 30 per class. */
export const BEHAVIOUR_READINESS_FLOOR_V1 = { total: 200, perClass: 30 } as const;

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().min(1).max(160);

export const behaviourTrainingExampleV1Schema = z.object({
	schema: z.literal('atlas.behaviour-training-example.v1'),
	exampleId: id,
	provenanceClass: z.enum(['SYNTHETIC_FIXTURE', 'LICENSED_DATASET', 'CASE_EVIDENCE']),
	/** Key into the artifact licence registry; required for licensed datasets. */
	datasetArtifactId: z.string().min(1).max(200).nullable(),
	label: z.enum(BEHAVIOUR_ACTION_LABELS_V1 as [BehaviourActionLabelV1, ...BehaviourActionLabelV1[]]),
	/** One recording and one tracked subject. */
	evidenceId: z.string().uuid(),
	sourceSha256: sha256,
	trackId: id,
	poses: z.array(z.unknown()).min(BEHAVIOUR_MIN_FRAMES_V1).max(600),
	labelerId: id,
	reviewerId: id.nullable(),
	reviewState: z.enum(['UNREVIEWED', 'REVIEWED', 'REJECTED']),
}).strict();
export type BehaviourTrainingExampleV1 = z.infer<typeof behaviourTrainingExampleV1Schema>;

export type BehaviourRejectionCodeV1 =
	| 'SCHEMA_INVALID'
	| 'CASE_EVIDENCE_NOT_TRAINABLE'
	| 'LICENSE_BLOCKED'
	| 'LABEL_NOT_REVIEWED'
	| 'SELF_REVIEW'
	| 'POSE_INVALID'
	| 'POSE_NOT_REVIEWED'
	| 'POSE_SOURCE_MISMATCH'
	| 'FRAMES_NOT_STRICTLY_ORDERED'
	| 'DUPLICATE_EXAMPLE_ID'
	| 'DUPLICATE_SEQUENCE'
	| 'CONFLICTING_LABEL';

export type BehaviourSplitV1 = 'train' | 'validation' | 'test';

export type AdmittedBehaviourExampleV1 = {
	exampleId: string;
	label: BehaviourActionLabelV1;
	provenanceClass: 'SYNTHETIC_FIXTURE' | 'LICENSED_DATASET';
	sourceSha256: string;
	trackId: string;
	frameCount: number;
	sequenceSha256: string;
	split: BehaviourSplitV1;
};

export type BehaviourRegistryV1 = {
	schema: 'atlas.behaviour-training-registry.v1';
	splitSeed: string;
	examples: AdmittedBehaviourExampleV1[];
	rejected: { exampleId: string; code: BehaviourRejectionCodeV1; detail: string }[];
	coverage: Record<BehaviourActionLabelV1, Record<BehaviourSplitV1, number> & { total: number; nonSynthetic: number }>;
	/** Synthetic rows alone never make the registry ready. */
	readiness: { status: 'BELOW_FLOOR' | 'MEETS_FLOOR'; reviewedNonSynthetic: number; shortfalls: string[] };
	manifestSha256: string;
};

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

/** Deterministic 70/15/15 split keyed by source recording, never by example. */
export function behaviourSplitForSourceV1(sourceSha256: string, splitSeed: string): BehaviourSplitV1 {
	const bucket = parseInt(hash(`${splitSeed}\u0000${sourceSha256}`).slice(0, 8), 16) % 100;
	return bucket < 70 ? 'train' : bucket < 85 ? 'validation' : 'test';
}

/** Hash of the motion itself (not IDs or labels), so a relabelled copy is detected. */
function sequenceSha(poses: PoseObservationV1[]) {
	return `sha256:${hash(stableStringifySceneDocumentV1(poses.map((p) => ({
		w: p.frameWidth, h: p.frameHeight, k: p.keypoints.map((k) => [k.x, k.y, k.visibility]),
	}))))}`;
}

type Checked =
	| { ok: true; example: BehaviourTrainingExampleV1; poses: PoseObservationV1[] }
	| { ok: false; code: BehaviourRejectionCodeV1; detail: string };

function checkExample(input: unknown): Checked {
	const parsed = behaviourTrainingExampleV1Schema.safeParse(input);
	if (!parsed.success) return { ok: false, code: 'SCHEMA_INVALID', detail: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 400) };
	const example = parsed.data;
	const fail = (code: BehaviourRejectionCodeV1, detail: string): Checked => ({ ok: false, code, detail });

	if (example.provenanceClass === 'CASE_EVIDENCE') return fail('CASE_EVIDENCE_NOT_TRAINABLE', 'Live case evidence is never used for training');
	if (example.provenanceClass === 'LICENSED_DATASET') {
		if (!example.datasetArtifactId) return fail('LICENSE_BLOCKED', 'A licensed dataset needs a registered artifact ID');
		const licence = validateArtifactLicenseForQloraMergeV1(example.datasetArtifactId, 'production_merge');
		if (!licence.admitted) return fail('LICENSE_BLOCKED', licence.reason);
	}
	if (example.reviewState !== 'REVIEWED' || example.reviewerId === null) return fail('LABEL_NOT_REVIEWED', 'The label needs a named reviewer');
	if (example.reviewerId === example.labelerId) return fail('SELF_REVIEW', 'The labeler cannot review their own label');

	const poses: PoseObservationV1[] = [];
	for (const raw of example.poses) {
		try {
			poses.push(parsePoseObservationV1(raw, humanCoco17PoseSchemaV1));
		} catch (error) {
			return fail('POSE_INVALID', (error as Error).message.slice(0, 300));
		}
	}
	for (const [index, pose] of poses.entries()) {
		if (pose.reviewState !== 'REVIEWED') return fail('POSE_NOT_REVIEWED', `Frame ${pose.frameIndex} is ${pose.reviewState}`);
		if (pose.evidenceId !== example.evidenceId || pose.sourceSha256 !== example.sourceSha256 || pose.trackId !== example.trackId) {
			return fail('POSE_SOURCE_MISMATCH', `Frame ${pose.frameIndex} belongs to a different recording or track`);
		}
		if (index > 0 && pose.framePtsUs <= poses[index - 1]!.framePtsUs) return fail('FRAMES_NOT_STRICTLY_ORDERED', `Frame ${pose.frameIndex} is out of order`);
	}
	return { ok: true, example, poses };
}

export function buildBehaviourTrainingRegistryV1(inputs: readonly unknown[], splitSeed: string): BehaviourRegistryV1 {
	if (!splitSeed) throw new Error('BEHAVIOUR_REGISTRY_SPLIT_SEED_REQUIRED');
	const rejected: BehaviourRegistryV1['rejected'] = [];
	const candidates: AdmittedBehaviourExampleV1[] = [];
	const idCounts = new Map<string, number>();
	const rawId = (input: unknown) => String((input as { exampleId?: unknown } | null)?.exampleId ?? '<missing>');
	for (const input of inputs) idCounts.set(rawId(input), (idCounts.get(rawId(input)) ?? 0) + 1);

	for (const input of inputs) {
		// Every copy of a repeated ID is rejected, so the result does not depend on input order.
		if ((idCounts.get(rawId(input)) ?? 0) > 1) {
			rejected.push({ exampleId: rawId(input), code: 'DUPLICATE_EXAMPLE_ID', detail: 'Example ID appears more than once' });
			continue;
		}
		const result = checkExample(input);
		// 'code' in result: the project runs with strict off, where a boolean tag does not narrow.
		if ('code' in result) {
			rejected.push({ exampleId: rawId(input), code: result.code, detail: result.detail });
			continue;
		}
		const { example, poses } = result;
		candidates.push({
			exampleId: example.exampleId,
			label: example.label,
			provenanceClass: example.provenanceClass as AdmittedBehaviourExampleV1['provenanceClass'],
			sourceSha256: example.sourceSha256,
			trackId: example.trackId,
			frameCount: poses.length,
			sequenceSha256: sequenceSha(poses),
			split: behaviourSplitForSourceV1(example.sourceSha256, splitSeed),
		});
	}
	candidates.sort((a, b) => a.exampleId.localeCompare(b.exampleId));

	const bySequence = new Map<string, AdmittedBehaviourExampleV1[]>();
	for (const candidate of candidates) bySequence.set(candidate.sequenceSha256, [...(bySequence.get(candidate.sequenceSha256) ?? []), candidate]);
	const examples: AdmittedBehaviourExampleV1[] = [];
	for (const group of bySequence.values()) {
		if (new Set(group.map((g) => g.label)).size > 1) {
			// Disagreement on identical motion: none of them is gold.
			for (const g of group) rejected.push({ exampleId: g.exampleId, code: 'CONFLICTING_LABEL', detail: 'Identical motion carries different labels' });
			continue;
		}
		examples.push(group[0]!);
		for (const g of group.slice(1)) rejected.push({ exampleId: g.exampleId, code: 'DUPLICATE_SEQUENCE', detail: `Same motion as ${group[0]!.exampleId}` });
	}
	examples.sort((a, b) => a.exampleId.localeCompare(b.exampleId));
	rejected.sort((a, b) => a.exampleId.localeCompare(b.exampleId) || a.code.localeCompare(b.code));

	const coverage = Object.fromEntries(
		BEHAVIOUR_ACTION_LABELS_V1.map((label) => [label, { train: 0, validation: 0, test: 0, total: 0, nonSynthetic: 0 }]),
	) as BehaviourRegistryV1['coverage'];
	for (const example of examples) {
		const row = coverage[example.label];
		row[example.split] += 1;
		row.total += 1;
		if (example.provenanceClass !== 'SYNTHETIC_FIXTURE') row.nonSynthetic += 1;
	}
	const reviewedNonSynthetic = examples.filter((e) => e.provenanceClass !== 'SYNTHETIC_FIXTURE').length;
	const shortfalls: string[] = [];
	if (reviewedNonSynthetic < BEHAVIOUR_READINESS_FLOOR_V1.total) shortfalls.push(`total ${reviewedNonSynthetic}/${BEHAVIOUR_READINESS_FLOOR_V1.total}`);
	for (const label of BEHAVIOUR_ACTION_LABELS_V1) {
		if (coverage[label].nonSynthetic < BEHAVIOUR_READINESS_FLOOR_V1.perClass) shortfalls.push(`${label} ${coverage[label].nonSynthetic}/${BEHAVIOUR_READINESS_FLOOR_V1.perClass}`);
		for (const split of ['train', 'validation', 'test'] as const) {
			if (coverage[label][split] === 0) shortfalls.push(`${label} has no ${split} rows`);
		}
	}

	return {
		schema: 'atlas.behaviour-training-registry.v1',
		splitSeed,
		examples,
		rejected,
		coverage,
		readiness: { status: shortfalls.length ? 'BELOW_FLOOR' : 'MEETS_FLOOR', reviewedNonSynthetic, shortfalls },
		manifestSha256: `sha256:${hash(stableStringifySceneDocumentV1({ splitSeed, examples }))}`,
	};
}
