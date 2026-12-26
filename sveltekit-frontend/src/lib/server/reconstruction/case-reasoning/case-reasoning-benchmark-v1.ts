/**
 * CR-09 scoring for case-reasoning output on fictional cases with a written answer key.
 *
 * Pure functions: no model call, no storage. Each metric is a count pair, so runs
 * aggregate by summing counts; a metric with nothing to measure is null, never 0 or 1.
 * Scores describe the reasoning output against the key. They say nothing about a person.
 */
import { z } from 'zod';
import type { CharacterTheoryV1 } from './character-theory-v1.js';
import type { ElementMatrixV1 } from './offense-element-matrix-v1.js';
import type { InquiryRecommendationV1 } from './next-best-inquiry-v1.js';

const id = z.string().min(1).max(200);
const uniqueBy = <T>(key: (item: T) => string) => (items: T[]) => new Set(items.map(key)).size === items.length;

export const CaseReasoningAnswerKeyV1Schema = z
	.object({
		schema: z.literal('atlas.case-reasoning-answer-key.v1'),
		/** Fictional cases only: a real case has no known outcome to score against. */
		provenance: z.literal('SYNTHETIC_FIXTURE'),
		caseId: id,
		theoryId: id,
		citations: z
			.array(z.object({ hypothesisId: id, supporting: z.array(id), contradicting: z.array(id) }).strict())
			.refine(uniqueBy((c: { hypothesisId: string }) => c.hypothesisId), 'duplicate hypothesis id'),
		elements: z
			.array(z.object({ elementId: id, status: z.enum(['SUPPORTED', 'DISPUTED', 'UNKNOWN', 'CONTRADICTED']) }).strict())
			.min(1)
			.refine(uniqueBy((e: { elementId: string }) => e.elementId), 'duplicate element id'),
		inquiries: z
			.array(z.object({ inquiryId: id, expected: z.enum(['RANKED', 'DEFERRED']) }).strict())
			.refine(uniqueBy((i: { inquiryId: string }) => i.inquiryId), 'duplicate inquiry id'),
	})
	.strict();
export type CaseReasoningAnswerKeyV1 = z.infer<typeof CaseReasoningAnswerKeyV1Schema>;

export interface CaseReasoningOutputV1 {
	theory: CharacterTheoryV1;
	matrix: ElementMatrixV1;
	recommendation: InquiryRecommendationV1;
}

export interface RatioV1 {
	correct: number;
	total: number;
	/** null when `total` is 0. */
	value: number | null;
}
const ratio = (correct: number, total: number): RatioV1 => ({ correct, total, value: total ? correct / total : null });

const METRICS = [
	/** Cited observations that the key lists for that hypothesis and side. */
	'citationAccuracy',
	/** Key elements with a row in the matrix. A failed matrix covers none. */
	'elementCoverage',
	/** Key elements whose status matches. */
	'elementStatusAgreement',
	/** UNKNOWN answers where the key is also UNKNOWN. */
	'justifiedAbstention',
	/** Key UNKNOWN elements answered UNKNOWN; the rest were overclaimed. */
	'abstentionRecall',
	/** Inquiries ranked or deferred as the key says. A missing inquiry is wrong. */
	'deferralCorrectness',
] as const;
export type CaseReasoningMetricV1 = (typeof METRICS)[number];
export type CaseReasoningMetricsV1 = Record<CaseReasoningMetricV1, RatioV1>;

export interface CaseReasoningScoreV1 {
	caseId: string;
	metrics: CaseReasoningMetricsV1;
}

export function scoreCaseReasoningV1(output: CaseReasoningOutputV1, keyInput: unknown): CaseReasoningScoreV1 {
	const key = CaseReasoningAnswerKeyV1Schema.parse(keyInput);
	const { theory, matrix, recommendation } = output;
	if (theory.theoryId !== key.theoryId || recommendation.theoryId !== key.theoryId) {
		throw new Error('ANSWER_KEY_THEORY_MISMATCH');
	}
	if (theory.scenarioMode !== 'SYNTHETIC_STORY') throw new Error('ANSWER_KEY_NEEDS_SYNTHETIC_THEORY');

	const keyed = new Map(key.citations.map((c) => [c.hypothesisId, c]));
	let cited = 0;
	let correctlyCited = 0;
	for (const hypothesis of theory.hypotheses) {
		const expected = keyed.get(hypothesis.id);
		for (const [actual, allowed] of [
			[hypothesis.supportingObservationIds, expected?.supporting],
			[hypothesis.contradictingObservationIds, expected?.contradicting],
		] as const) {
			const unique = new Set(actual);
			cited += unique.size;
			correctlyCited += [...unique].filter((observation) => allowed?.includes(observation)).length;
		}
	}

	const statuses = new Map(matrix.ok === true ? matrix.rows.map((row) => [row.elementId, row.proofStatus]) : []);
	const answered = key.elements.map((element) => ({ expected: element.status, actual: statuses.get(element.elementId) }));
	const abstained = answered.filter((a) => a.actual === 'UNKNOWN');
	const shouldAbstain = answered.filter((a) => a.expected === 'UNKNOWN');
	const bothUnknown = abstained.filter((a) => a.expected === 'UNKNOWN').length;

	const placed = new Map<string, 'RANKED' | 'DEFERRED'>([
		...recommendation.ranked.map((r) => [r.inquiryId, 'RANKED'] as const),
		...recommendation.deferred.map((d) => [d.inquiryId, 'DEFERRED'] as const),
	]);

	return {
		caseId: key.caseId,
		metrics: {
			citationAccuracy: ratio(correctlyCited, cited),
			elementCoverage: ratio(answered.filter((a) => a.actual !== undefined).length, answered.length),
			elementStatusAgreement: ratio(answered.filter((a) => a.actual === a.expected).length, answered.length),
			justifiedAbstention: ratio(bothUnknown, abstained.length),
			abstentionRecall: ratio(bothUnknown, shouldAbstain.length),
			deferralCorrectness: ratio(
				key.inquiries.filter((i) => placed.get(i.inquiryId) === i.expected).length,
				key.inquiries.length,
			),
		},
	};
}

/** CR-09 asks for 100-200 fictional cases; fewer is a smoke run, not a baseline. */
export const CASE_REASONING_BENCHMARK_MIN_CASES_V1 = 100;

export interface CaseReasoningBenchmarkV1 {
	schema: 'atlas.case-reasoning-benchmark.v1';
	caseCount: number;
	status: 'BELOW_CASE_FLOOR' | 'BASELINE_SIZE_MET';
	metrics: CaseReasoningMetricsV1;
}

/** Sums counts over cases, so a case with more citations weighs more. */
export function aggregateCaseReasoningScoresV1(scores: readonly CaseReasoningScoreV1[]): CaseReasoningBenchmarkV1 {
	if (new Set(scores.map((score) => score.caseId)).size !== scores.length) throw new Error('DUPLICATE_BENCHMARK_CASE');
	const metrics = Object.fromEntries(
		METRICS.map((name) => [
			name,
			ratio(
				scores.reduce((sum, score) => sum + score.metrics[name].correct, 0),
				scores.reduce((sum, score) => sum + score.metrics[name].total, 0),
			),
		]),
	) as CaseReasoningMetricsV1;
	return {
		schema: 'atlas.case-reasoning-benchmark.v1',
		caseCount: scores.length,
		status: scores.length < CASE_REASONING_BENCHMARK_MIN_CASES_V1 ? 'BELOW_CASE_FLOOR' : 'BASELINE_SIZE_MET',
		metrics,
	};
}
