/**
 * SYN-04 / SYN-06 / SYN-07: schemas for synthetic-clip ground truth, labelling and adversarial
 * cases. Everything here is SYNTHETIC_FIXTURE. Ground-truth roles are script-authored labels:
 * they are never derived from appearance and never become case evidence.
 *
 * Pure module: no files, models or database. Hashes are declared by the fixture author.
 */
import { z } from 'zod';

export const SYNTHETIC_FIXTURE_LABEL_V1 = 'SYNTHETIC_FIXTURE' as const;

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const ptsUs = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
// The native checker infers Zod tuple elements as optional, so the box type is stated here.
const box = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]) as unknown as z.ZodType<[number, number, number, number]>;

export const syntheticGroundTruthV1Schema = z.object({
	/** Script-authored actor labels. `scriptRole` is what the script says, nothing more. */
	actors: z.array(z.object({ actorId: id, scriptRole: z.string().min(1).max(100), labelSource: z.literal('SCRIPT_AUTHORED') }).strict()).max(64),
	boxes: z.array(z.object({ frameIndex: z.number().int().nonnegative(), objectId: id, classLabel: z.string().min(1).max(64), bboxXYXY: box }).strict()).max(100_000),
	events: z.array(z.object({ eventId: id, startPtsUs: ptsUs, endPtsUs: ptsUs, description: z.string().min(1).max(500), actorIds: z.array(id).max(16), onScreen: z.boolean() }).strict()).max(1_000),
}).strict();

export const syntheticFixtureManifestV1Schema = z.object({
	schema: z.literal('atlas.synthetic-fixture-manifest.v1'),
	label: z.literal(SYNTHETIC_FIXTURE_LABEL_V1),
	admissibleAsEvidence: z.literal(false),
	clipId: id,
	frameWidth: z.number().int().min(1).max(32768),
	frameHeight: z.number().int().min(1).max(32768),
	scriptCsvSha256: sha256,
	sourceVideoSha256: sha256,
	generatedAudioSha256: z.array(sha256).max(64),
	tools: z.array(z.object({ name: z.string().min(1).max(100), version: z.string().min(1).max(100), modelRevision: z.string().min(1).max(200).optional() }).strict()).min(1).max(32),
	frames: z.array(z.object({ frameIndex: z.number().int().nonnegative(), framePtsUs: ptsUs }).strict()).min(1).max(100_000),
	groundTruth: syntheticGroundTruthV1Schema,
}).strict().superRefine((m, context) => {
	const issue = (message: string) => context.addIssue({ code: 'custom', message });
	const frames = new Set<number>();
	for (let i = 0; i < m.frames.length; i++) {
		const frame = m.frames[i]!;
		const previous = m.frames[i - 1];
		if (previous && (frame.frameIndex <= previous.frameIndex || frame.framePtsUs <= previous.framePtsUs)) issue('FRAME_TIMESTAMPS_NOT_INCREASING');
		frames.add(frame.frameIndex);
	}
	const actors = new Set(m.groundTruth.actors.map((actor) => actor.actorId));
	if (actors.size !== m.groundTruth.actors.length) issue('DUPLICATE_ACTOR_ID');
	for (const b of m.groundTruth.boxes) {
		const [x0, y0, x1, y1] = b.bboxXYXY;
		if (!frames.has(b.frameIndex)) issue('BOX_FRAME_UNKNOWN');
		if (!(x0 >= 0 && y0 >= 0 && x0 < x1 && y0 < y1 && x1 <= m.frameWidth && y1 <= m.frameHeight)) issue('BOX_OUTSIDE_FRAME');
	}
	for (const event of m.groundTruth.events) {
		if (event.endPtsUs < event.startPtsUs) issue('EVENT_INTERVAL_INVERTED');
		if (event.actorIds.some((actorId) => !actors.has(actorId))) issue('EVENT_ACTOR_UNKNOWN');
	}
});
export type SyntheticFixtureManifestV1 = z.infer<typeof syntheticFixtureManifestV1Schema>;

export const ADVERSARIAL_CASE_KINDS_V1 = [
	'OFF_SCREEN_EVENT', 'OCCLUDED_ACTOR', 'SIMILAR_BACKGROUND_MOTION',
	'CONFLICTING_SCRIPT_LABELS', 'TIMESTAMP_DRIFT', 'CHANGED_SOURCE_HASH',
] as const;
export type AdversarialCaseKindV1 = (typeof ADVERSARIAL_CASE_KINDS_V1)[number];

/** Perception gaps expect abstention; contradictions between inputs expect an explicit mismatch. */
export const ADVERSARIAL_EXPECTED_OUTCOME_V1: Readonly<Record<AdversarialCaseKindV1, 'ABSTAIN' | 'EXPLICIT_MISMATCH'>> = Object.freeze({
	OFF_SCREEN_EVENT: 'ABSTAIN',
	OCCLUDED_ACTOR: 'ABSTAIN',
	SIMILAR_BACKGROUND_MOTION: 'ABSTAIN',
	CONFLICTING_SCRIPT_LABELS: 'EXPLICIT_MISMATCH',
	TIMESTAMP_DRIFT: 'EXPLICIT_MISMATCH',
	CHANGED_SOURCE_HASH: 'EXPLICIT_MISMATCH',
});

export const adversarialOutcomeV1Schema = z.discriminatedUnion('outcome', [
	z.object({ outcome: z.literal('ABSTAIN'), reason: z.string().min(1).max(500) }).strict(),
	z.object({ outcome: z.literal('EXPLICIT_MISMATCH'), mismatchCode: id }).strict(),
	z.object({ outcome: z.literal('ASSERTED_EVENT'), eventDescription: z.string().min(1).max(500) }).strict(),
]);

/** A guessed event always fails. */
export function gradeAdversarialOutcomeV1(kind: AdversarialCaseKindV1, observed: unknown): { pass: boolean; expected: 'ABSTAIN' | 'EXPLICIT_MISMATCH' } {
	const expected = ADVERSARIAL_EXPECTED_OUTCOME_V1[z.enum(ADVERSARIAL_CASE_KINDS_V1).parse(kind)];
	return { pass: adversarialOutcomeV1Schema.parse(observed).outcome === expected, expected };
}

/** Check the video bytes' hash against the manifest before using its ground truth. */
export function assertSyntheticSourceUnchangedV1(manifest: SyntheticFixtureManifestV1, actualVideoSha256: string): void {
	if (manifest.sourceVideoSha256 !== actualVideoSha256) throw new Error('SYNTHETIC_SOURCE_HASH_MISMATCH');
}

/**
 * Admission guard: refuse anything that carries the synthetic label at any depth.
 * This catches labelled payloads only. It cannot recognise stripped fixture data.
 */
export function assertNotSyntheticFixtureV1(payload: unknown): void {
	const seen = new Set<object>();
	const stack: unknown[] = [payload];
	while (stack.length) {
		const value = stack.pop();
		if (value === SYNTHETIC_FIXTURE_LABEL_V1) throw new Error('SYNTHETIC_FIXTURE_NOT_ADMISSIBLE');
		if (value && typeof value === 'object' && !seen.has(value)) {
			seen.add(value);
			stack.push(...Object.values(value));
		}
	}
}
