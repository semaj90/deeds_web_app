// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	fictionalBankObservationRegistryV1,
	fictionalPoi02InquiriesV1,
	fictionalPoi02TheoryV1 as theory,
	fictionalRobberyRuleV1,
} from '../fixtures/fictional-bank-character-theory-v1.js';
import {
	aggregateCaseReasoningScoresV1,
	scoreCaseReasoningV1,
	type CaseReasoningAnswerKeyV1,
	type CaseReasoningOutputV1,
} from './case-reasoning-benchmark-v1.js';
import { recommendNextInquiryV1 } from './next-best-inquiry-v1.js';
import { buildElementMatrixV1 } from './offense-element-matrix-v1.js';

const matrix = buildElementMatrixV1(fictionalRobberyRuleV1, theory, fictionalBankObservationRegistryV1());
const recommendation = recommendNextInquiryV1(theory, fictionalPoi02InquiriesV1);
const output: CaseReasoningOutputV1 = { theory, matrix, recommendation };

/** A key that agrees with the current output: checks the arithmetic, not the reasoning. */
function mirrorKey(): CaseReasoningAnswerKeyV1 {
	if (matrix.ok !== true) throw new Error('fixture matrix must build');
	return {
		schema: 'atlas.case-reasoning-answer-key.v1',
		provenance: 'SYNTHETIC_FIXTURE',
		caseId: 'fictional-1',
		theoryId: theory.theoryId,
		citations: theory.hypotheses.map((h) => ({
			hypothesisId: h.id, supporting: [...h.supportingObservationIds], contradicting: [...h.contradictingObservationIds],
		})),
		elements: matrix.rows.map((row) => ({ elementId: row.elementId, status: row.proofStatus })),
		inquiries: [
			...recommendation.ranked.map((r) => ({ inquiryId: r.inquiryId, expected: 'RANKED' as const })),
			...recommendation.deferred.map((d) => ({ inquiryId: d.inquiryId, expected: 'DEFERRED' as const })),
		],
	};
}

describe('CR-09 case reasoning scoring', () => {
	it('gives full marks when output and key agree', () => {
		const { metrics } = scoreCaseReasoningV1(output, mirrorKey());
		for (const metric of Object.values(metrics)) expect(metric.correct).toBe(metric.total);
		expect(metrics.citationAccuracy.total).toBeGreaterThan(0);
		expect(metrics.elementCoverage.value).toBe(1);
	});

	it('counts a citation the key does not list, and one cited on the wrong side', () => {
		const key = mirrorKey();
		const target = key.citations.find((c) => c.supporting.length > 0)!;
		const moved = target.supporting.pop()!;
		target.contradicting.push(moved);
		const { citationAccuracy } = scoreCaseReasoningV1(output, key).metrics;
		expect(citationAccuracy.total - citationAccuracy.correct).toBe(1);
	});

	it('separates an unjustified abstention from an overclaim', () => {
		if (matrix.ok !== true) throw new Error('fixture matrix must build');
		const rows = matrix.rows.slice(0, 2);
		const key = { ...mirrorKey(), elements: [
			{ elementId: rows[0].elementId, status: 'SUPPORTED' as const },
			{ elementId: rows[1].elementId, status: 'UNKNOWN' as const },
		] };
		const answered = { ...matrix, rows: [
			{ ...rows[0], proofStatus: 'UNKNOWN' as const },
			{ ...rows[1], proofStatus: 'SUPPORTED' as const },
		] };
		const { metrics } = scoreCaseReasoningV1({ ...output, matrix: answered }, key);
		expect(metrics.justifiedAbstention).toEqual({ correct: 0, total: 1, value: 0 });
		expect(metrics.abstentionRecall).toEqual({ correct: 0, total: 1, value: 0 });
		expect(metrics.elementCoverage.value).toBe(1);
	});

	it('scores a failed matrix as no coverage, with abstention not measurable', () => {
		const { metrics } = scoreCaseReasoningV1({ ...output, matrix: { ok: false, reason: 'RULE_INVALID' } }, mirrorKey());
		expect(metrics.elementCoverage.value).toBe(0);
		expect(metrics.justifiedAbstention.value).toBeNull();
	});

	it('marks a flipped or missing inquiry as wrong', () => {
		const key = mirrorKey();
		key.inquiries[0].expected = key.inquiries[0].expected === 'RANKED' ? 'DEFERRED' : 'RANKED';
		key.inquiries.push({ inquiryId: 'never-proposed', expected: 'RANKED' });
		const { deferralCorrectness } = scoreCaseReasoningV1(output, key).metrics;
		expect(deferralCorrectness.total - deferralCorrectness.correct).toBe(2);
	});

	it('refuses a key for another theory, a real case, or duplicate ids', () => {
		expect(() => scoreCaseReasoningV1(output, { ...mirrorKey(), theoryId: 'other' })).toThrow('ANSWER_KEY_THEORY_MISMATCH');
		expect(() => scoreCaseReasoningV1(output, { ...mirrorKey(), provenance: 'CASE_EVIDENCE' })).toThrow();
		const key = mirrorKey();
		expect(() => scoreCaseReasoningV1(output, { ...key, elements: [...key.elements, key.elements[0]] })).toThrow();
		expect(() => scoreCaseReasoningV1({ ...output, theory: { ...theory, scenarioMode: 'REAL_CASE_HYPOTHESIS' } }, key))
			.toThrow('ANSWER_KEY_NEEDS_SYNTHETIC_THEORY');
	});

	it('sums counts across cases and reports a run under 100 cases as below the floor', () => {
		const score = scoreCaseReasoningV1(output, mirrorKey());
		const run = aggregateCaseReasoningScoresV1([score, { ...score, caseId: 'fictional-2' }]);
		expect(run.status).toBe('BELOW_CASE_FLOOR');
		expect(run.metrics.citationAccuracy.total).toBe(score.metrics.citationAccuracy.total * 2);
		expect(() => aggregateCaseReasoningScoresV1([score, score])).toThrow('DUPLICATE_BENCHMARK_CASE');
		expect(aggregateCaseReasoningScoresV1([]).metrics.citationAccuracy.value).toBeNull();
	});
});
