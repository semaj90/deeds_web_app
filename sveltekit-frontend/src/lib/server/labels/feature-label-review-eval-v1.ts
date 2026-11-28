/**
 * Scores feature_label proposals against blind human review (pure, no I/O).
 *
 * The integrity checks reject files that look machine-stamped: shared timestamps, a
 * second review without its own label, or a prediction column in a blind export. They
 * cannot PROVE a human did the review. They only block known fabrication shapes.
 */
import { z } from 'zod';
import { FEATURE_CLASS_KEYS_V1 } from './feature-label-classifier-v1.js';

export const FEATURE_LABEL_TRUST_FLOOR_V1 = { total: 200, perClass: 30, doubleReviewShare: 0.1 } as const;
/** More rows than this with one identical millisecond timestamp is not hand labelling. */
export const MAX_ROWS_PER_TIMESTAMP_V1 = 3;
/** A reviewer may decline: these are counted, never scored as a class. */
export const REVIEW_ABSTENTIONS_V1 = ['NONE_OF_THESE', 'AMBIGUOUS', 'SKIP'] as const;

const reviewedKey = z.enum([...FEATURE_CLASS_KEYS_V1, ...REVIEW_ABSTENTIONS_V1]);

export const featureLabelReviewRowV1Schema = z.object({
	schema: z.literal('atlas.feature-label-review.v1'),
	sampleManifestSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	sourceRef: z.string().min(1),
	reviewedKey,
	reviewer: z.string().min(1).max(120),
	reviewedAt: z.string().datetime(),
	secondReviewedKey: reviewedKey.nullable(),
	secondReviewer: z.string().min(1).max(120).nullable(),
	secondReviewedAt: z.string().datetime().nullable(),
}).strict();
export type FeatureLabelReviewRowV1 = z.infer<typeof featureLabelReviewRowV1Schema>;

export type SamplePredictionV1 = { sourceRef: string; predictedKey: string | null; stratum: string };

export type FeatureLabelEvalV1 = {
	schema: 'atlas.feature-label-eval.v1';
	status: 'REVIEW_REJECTED' | 'BELOW_TRUST_FLOOR' | 'MEASURED';
	integrityFailures: string[];
	counts: { rows: number; scored: number; abstainedByReviewer: number; doubleReviewed: number; secondReviewDisagreements: number };
	/** Over rows where the classifier proposed a key. */
	answeredAccuracy: number | null;
	/** Share of scored rows where the classifier proposed a key. */
	coverage: number | null;
	/** answeredAccuracy reweighted by each stratum's share of the real corpus. */
	populationWeightedAccuracy: number | null;
	perClass: Record<string, { reviewed: number; proposed: number; correct: number; precision: number | null; recall: number | null }>;
	shortfalls: string[];
};

const ratio = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 10_000) / 10_000);

export function evaluateFeatureLabelReviewV1(input: {
	rows: readonly unknown[];
	predictions: readonly SamplePredictionV1[];
	sampleManifestSha256: string;
	/** Unique-source count per stratum in the whole classified corpus. */
	stratumPopulation: Readonly<Record<string, number>>;
}): FeatureLabelEvalV1 {
	const failures: string[] = [];
	const rows: FeatureLabelReviewRowV1[] = [];
	input.rows.forEach((raw, index) => {
		const parsed = featureLabelReviewRowV1Schema.safeParse(raw);
		if ('data' in parsed && parsed.success) rows.push(parsed.data!);
		else failures.push(`ROW_${index}_SCHEMA_INVALID`);
	});

	const predicted = new Map(input.predictions.map((p) => [p.sourceRef, p]));
	const seen = new Set<string>();
	const stamps = new Map<string, number>();
	for (const row of rows) {
		if (row.sampleManifestSha256 !== input.sampleManifestSha256) failures.push(`WRONG_SAMPLE_MANIFEST:${row.sourceRef}`);
		if (!predicted.has(row.sourceRef)) failures.push(`NOT_IN_SAMPLE:${row.sourceRef}`);
		if (seen.has(row.sourceRef)) failures.push(`DUPLICATE_ROW:${row.sourceRef}`);
		seen.add(row.sourceRef);
		stamps.set(row.reviewedAt, (stamps.get(row.reviewedAt) ?? 0) + 1);
		const secondFields = [row.secondReviewedKey, row.secondReviewer, row.secondReviewedAt];
		const present = secondFields.filter((value) => value !== null).length;
		if (present !== 0 && present !== 3) failures.push(`SECOND_REVIEW_INCOMPLETE:${row.sourceRef}`);
		if (row.secondReviewer !== null && row.secondReviewer === row.reviewer) failures.push(`SECOND_REVIEWER_IS_FIRST:${row.sourceRef}`);
	}
	for (const [stamp, count] of stamps) {
		if (count > MAX_ROWS_PER_TIMESTAMP_V1) failures.push(`BULK_TIMESTAMP:${count}_rows_at_${stamp}`);
	}

	const perClass: FeatureLabelEvalV1['perClass'] = Object.fromEntries(
		FEATURE_CLASS_KEYS_V1.map((key) => [key, { reviewed: 0, proposed: 0, correct: 0, precision: null, recall: null }]),
	);
	const doubled = rows.filter((row) => row.secondReviewedKey !== null);
	const disagreements = doubled.filter((row) => row.secondReviewedKey !== row.reviewedKey);
	const disputed = new Set(disagreements.map((row) => row.sourceRef));
	// A row two reviewers disagree on is not gold.
	const scored = rows.filter((row) => !(REVIEW_ABSTENTIONS_V1 as readonly string[]).includes(row.reviewedKey) && !disputed.has(row.sourceRef));

	const strata = new Map<string, { answered: number; correct: number }>();
	let answered = 0;
	let correct = 0;
	for (const row of scored) {
		const prediction = predicted.get(row.sourceRef);
		perClass[row.reviewedKey]!.reviewed += 1;
		if (!prediction?.predictedKey) continue;
		const hit = prediction.predictedKey === row.reviewedKey;
		answered += 1;
		correct += hit ? 1 : 0;
		perClass[prediction.predictedKey]!.proposed += 1;
		if (hit) perClass[prediction.predictedKey]!.correct += 1;
		const stratum = strata.get(prediction.stratum) ?? { answered: 0, correct: 0 };
		stratum.answered += 1;
		stratum.correct += hit ? 1 : 0;
		strata.set(prediction.stratum, stratum);
	}
	for (const value of Object.values(perClass)) {
		value.precision = ratio(value.correct, value.proposed);
		value.recall = ratio(value.correct, value.reviewed);
	}
	let weighted = 0;
	let weight = 0;
	for (const [name, value] of strata) {
		const population = input.stratumPopulation[name] ?? 0;
		weighted += population * (value.correct / value.answered);
		weight += population;
	}

	const shortfalls: string[] = [];
	if (scored.length < FEATURE_LABEL_TRUST_FLOOR_V1.total) shortfalls.push(`scored ${scored.length}/${FEATURE_LABEL_TRUST_FLOOR_V1.total}`);
	for (const key of FEATURE_CLASS_KEYS_V1) {
		if (perClass[key]!.reviewed < FEATURE_LABEL_TRUST_FLOOR_V1.perClass) shortfalls.push(`${key} ${perClass[key]!.reviewed}/${FEATURE_LABEL_TRUST_FLOOR_V1.perClass}`);
	}
	if (rows.length === 0 || doubled.length / rows.length < FEATURE_LABEL_TRUST_FLOOR_V1.doubleReviewShare) {
		shortfalls.push(`double-reviewed ${doubled.length}/${Math.ceil(rows.length * FEATURE_LABEL_TRUST_FLOOR_V1.doubleReviewShare)}`);
	}

	const rejected = failures.length > 0;
	return {
		schema: 'atlas.feature-label-eval.v1',
		status: rejected ? 'REVIEW_REJECTED' : shortfalls.length ? 'BELOW_TRUST_FLOOR' : 'MEASURED',
		integrityFailures: failures.slice(0, 50),
		counts: {
			rows: input.rows.length, scored: rejected ? 0 : scored.length,
			abstainedByReviewer: rows.length - scored.length - disputed.size,
			doubleReviewed: doubled.length, secondReviewDisagreements: disagreements.length,
		},
		// No metric is reported from a rejected file.
		answeredAccuracy: rejected ? null : ratio(correct, answered),
		coverage: rejected ? null : ratio(answered, scored.length),
		populationWeightedAccuracy: rejected || weight === 0 ? null : Math.round((weighted / weight) * 10_000) / 10_000,
		perClass: rejected ? {} : perClass,
		shortfalls,
	};
}
