// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateCharacterTheoryV1, type CharacterTheoryV1 } from './character-theory-v1.js';
import { buildElementMatrixV1 } from './offense-element-matrix-v1.js';
import { recommendNextInquiryV1 } from './next-best-inquiry-v1.js';
import {
	fictionalBankObservationRegistryV1,
	fictionalPoi02InquiriesV1,
	fictionalPoi02TheoryV1,
	fictionalRobberyRuleV1,
} from '../fixtures/fictional-bank-character-theory-v1.js';

const registry = fictionalBankObservationRegistryV1();
const clone = (): CharacterTheoryV1 => structuredClone(fictionalPoi02TheoryV1);
const codes = (input: unknown) => validateCharacterTheoryV1(input, registry).issues.map((issue) => issue.code);

describe('CharacterTheoryV1 validation', () => {
	it('accepts the synthetic fixture and warns that intent rests on movement alone', () => {
		const result = validateCharacterTheoryV1(fictionalPoi02TheoryV1, registry);
		expect(result.ok).toBe(true);
		expect(result.issues).toEqual([expect.objectContaining({ code: 'MENTAL_STATE_FROM_APPEARANCE_ONLY', severity: 'warning' })]);
	});

	it('rejects any global guilt or intent score key', () => {
		expect(codes({ ...clone(), guiltProbability: 0.9 })).toContain('SCHEMA_INVALID');
		expect(codes({ ...clone(), criminalIntentScore: 0.7 })).toContain('SCHEMA_INVALID');
	});

	it('blocks a reviewed intent hypothesis supported only by movement', () => {
		const theory = clone();
		theory.hypotheses.find((h) => h.id === 'H-INTENT')!.reviewStatus = 'REVIEWED';
		expect(codes(theory)).toContain('MENTAL_STATE_FROM_APPEARANCE_ONLY');
		expect(validateCharacterTheoryV1(theory, registry).ok).toBe(false);
	});

	it('allows a reviewed intent hypothesis once a non-visual source supports it', () => {
		const theory = clone();
		const intent = theory.hypotheses.find((h) => h.id === 'H-INTENT')!;
		intent.reviewStatus = 'REVIEWED';
		intent.supportingObservationIds.push('WIT-002');
		expect(validateCharacterTheoryV1(theory, registry).ok).toBe(true);
	});

	it('fails closed on unknown observations, reviewed-without-support and both-sided citations', () => {
		const theory = clone();
		theory.hypotheses[0]!.supportingObservationIds.push('NOT-A-REAL-OBS');
		theory.hypotheses[1]!.reviewStatus = 'REVIEWED';
		theory.hypotheses[2]!.contradictingObservationIds.push('CAD-FIXTURE-ALARM-01');
		expect(codes(theory)).toEqual(expect.arrayContaining(['UNKNOWN_OBSERVATION', 'REVIEWED_WITHOUT_SUPPORT', 'OBSERVATION_BOTH_SUPPORTS_AND_CONTRADICTS']));
	});

	it('keeps synthetic and real-case material isolated', () => {
		const theory = { ...clone(), scenarioMode: 'REAL_CASE_HYPOTHESIS' as const };
		expect(codes(theory)).toContain('SCENARIO_PROVENANCE_MIXED');
	});

	it('refuses an identity link without identity observations and self-approval', () => {
		const theory = { ...clone(), linkedPersonId: 'DET-02', reviewerApproved: true, reviewerId: 'analyst-fixture-1' };
		expect(codes(theory)).toEqual(expect.arrayContaining(['IDENTITY_LINK_UNGROUNDED', 'SELF_REVIEW']));
	});

	it('refuses approval without a named reviewer, and always carries the notice', () => {
		expect(codes({ ...clone(), reviewerApproved: true })).toContain('APPROVAL_WITHOUT_REVIEWER');
		expect(codes({ ...clone(), notice: 'Findings are proven.' })).toContain('SCHEMA_INVALID');
	});

	it('requires jurisdiction, citation and rule revision together', () => {
		const theory = clone();
		theory.legalAssessment.legalRuleRevision = null;
		expect(codes(theory)).toContain('LEGAL_ASSESSMENT_INCOMPLETE');
	});
});

describe('offense element matrix', () => {
	it('evaluates each element separately and leaves every element unresolved on unreviewed support', () => {
		const matrix = buildElementMatrixV1(fictionalRobberyRuleV1, fictionalPoi02TheoryV1, registry);
		if (!matrix.ok) throw new Error(matrix.reason);
		expect(matrix.rows.map((row) => [row.elementId, row.proofStatus])).toEqual([
			['E-CONDUCT', 'UNKNOWN'],
			['E-CIRCUMSTANCE', 'UNKNOWN'],
			['E-INTENT', 'UNKNOWN'],
		]);
		expect(matrix.unresolvedElementIds).toHaveLength(3);
		expect(matrix).not.toHaveProperty('score');
	});

	it('marks an element DISPUTED when support and contradiction coexist, and keeps visual-only intent UNKNOWN', () => {
		const theory = clone();
		const moved = theory.hypotheses.find((h) => h.id === 'H-MOVED')!;
		moved.reviewStatus = 'REVIEWED';
		theory.hypotheses.find((h) => h.id === 'H-ALT-EXIT')!.contradictingObservationIds.push('INT-B-001');
		const matrix = buildElementMatrixV1(fictionalRobberyRuleV1, theory, registry);
		if (!matrix.ok) throw new Error(matrix.reason);
		expect(matrix.rows.find((row) => row.elementId === 'E-CONDUCT')!.proofStatus).toBe('DISPUTED');
		expect(matrix.rows.find((row) => row.elementId === 'E-INTENT')!.proofStatus).toBe('UNKNOWN');
	});

	it('fails closed on a rule mismatch, a scenario mismatch, or MPC levels on a real rule', () => {
		const theory = clone();
		theory.legalAssessment.legalRuleRevision = `sha256:${'b'.repeat(64)}`;
		expect(buildElementMatrixV1(fictionalRobberyRuleV1, theory, registry)).toMatchObject({ ok: false, reason: expect.stringContaining('RULE_THEORY_MISMATCH') });

		const realRule = { ...fictionalRobberyRuleV1, authorityStatus: 'ADMITTED_AUTHORITY' };
		expect(buildElementMatrixV1(realRule, fictionalPoi02TheoryV1, registry)).toMatchObject({ ok: false, reason: expect.stringContaining('RULE_INVALID') });
	});
});

describe('offense element matrix, remaining outcomes (CR-02)', () => {
	const conduct = (change: (moved: CharacterTheoryV1['hypotheses'][number]) => void) => {
		const theory = clone();
		change(theory.hypotheses.find((h) => h.id === 'H-MOVED')!);
		const matrix = buildElementMatrixV1(fictionalRobberyRuleV1, theory, registry);
		if (!matrix.ok) throw new Error(matrix.reason);
		return matrix.rows.find((row) => row.elementId === 'E-CONDUCT')!.proofStatus;
	};

	it('marks reviewed support SUPPORTED and contradiction alone CONTRADICTED', () => {
		expect(conduct((moved) => { moved.reviewStatus = 'REVIEWED'; })).toBe('SUPPORTED');
		expect(conduct((moved) => { moved.supportingObservationIds = []; moved.contradictingObservationIds = ['INT-B-001']; })).toBe('CONTRADICTED');
	});

	it('fails closed on an element the rule does not define, and on a fictional rule in a real case', () => {
		const unknown = clone();
		unknown.hypotheses[0]!.bearsOnElementIds.push('E-GHOST');
		expect(buildElementMatrixV1(fictionalRobberyRuleV1, unknown, registry)).toEqual({ ok: false, reason: 'UNKNOWN_ELEMENT: E-GHOST' });
		const real = { ...clone(), scenarioMode: 'REAL_CASE_HYPOTHESIS' as const };
		expect(buildElementMatrixV1(fictionalRobberyRuleV1, real, registry)).toMatchObject({ ok: false, reason: expect.stringContaining('RULE_SCENARIO_MISMATCH') });
	});

	it('accepts a real rule only when its mental state quotes a source with a span', () => {
		const real = { ...clone(), scenarioMode: 'REAL_CASE_HYPOTHESIS' as const };
		const rule = (mentalState: unknown) => ({
			...fictionalRobberyRuleV1, authorityStatus: 'ADMITTED_AUTHORITY',
			elements: fictionalRobberyRuleV1.elements.map((element) => (element.elementType === 'MENTAL_STATE' ? { ...element, mentalState } : element))
		});
		const quoted = { framework: 'STATUTORY_TEXT', quotedText: 'Made-up test wording.', sourceSpan: 'fixture:0-21' };
		expect(buildElementMatrixV1(rule(quoted), real, registry).ok).toBe(true);
		expect(buildElementMatrixV1(rule({ ...quoted, sourceSpan: '' }), real, registry)).toMatchObject({ ok: false, reason: expect.stringContaining('RULE_INVALID') });
	});
});

describe('next-best inquiry', () => {
	it('ranks observation-layer inquiries first and defers intent questions until the observation is settled', () => {
		const result = recommendNextInquiryV1(fictionalPoi02TheoryV1, fictionalPoi02InquiriesV1);
		expect(result.status).toBe('PROPOSAL_ONLY');
		expect(result.observationLayerOpen).toBe(true);
		expect(result.ranked.map((r) => r.inquiryId)).toEqual(['Q-CAMERA-POSE', 'Q-LAYOUT', 'Q-CLOCK-ALIGN']);
		expect(result.ranked[0]!.score).toBeCloseTo(2 / 1.2, 6);
		expect(result.deferred).toEqual([{ inquiryId: 'Q-PURPOSE-INTERVIEW', reason: 'OBSERVATION_LAYER_UNRESOLVED' }]);
	});

	it('releases the intent inquiry once the observation hypotheses are resolved, and is deterministic', () => {
		const theory = clone();
		theory.hypotheses.find((h) => h.id === 'H-MOVED')!.reviewStatus = 'REVIEWED';
		theory.hypotheses.find((h) => h.id === 'H-CAMERA')!.reviewStatus = 'REJECTED';
		const first = recommendNextInquiryV1(theory, fictionalPoi02InquiriesV1);
		expect(first.ranked.some((r) => r.inquiryId === 'Q-PURPOSE-INTERVIEW' && r.requiresHumanApproval)).toBe(true);
		expect(first.deferred).toEqual([{ inquiryId: 'Q-CAMERA-POSE', reason: 'NOTHING_UNRESOLVED' }]);
		expect(recommendNextInquiryV1(theory, [...fictionalPoi02InquiriesV1].reverse())).toEqual(first);
	});

	it('forces approval for high-privacy inquiries and defers unknown hypothesis references', () => {
		const result = recommendNextInquiryV1(fictionalPoi02TheoryV1, [
			{ inquiryId: 'Q-PHONE', description: 'Request device location records.', discriminatesHypothesisIds: ['H-OPPORTUNITY'], cost: 0.5, privacyImpact: 'HIGH', requiresHumanApproval: false },
			{ inquiryId: 'Q-GHOST', description: 'Unknown target.', discriminatesHypothesisIds: ['H-NOPE'], cost: 0, privacyImpact: 'LOW', requiresHumanApproval: false },
		]);
		expect(result.ranked[0]).toMatchObject({ inquiryId: 'Q-PHONE', requiresHumanApproval: true });
		expect(result.deferred).toEqual([{ inquiryId: 'Q-GHOST', reason: 'UNKNOWN_HYPOTHESIS' }]);
	});
});
