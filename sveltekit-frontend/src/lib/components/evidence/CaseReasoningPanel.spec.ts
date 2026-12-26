import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import {
	fictionalBankObservationRegistryV1,
	fictionalPoi02InquiriesV1,
	fictionalPoi02TheoryV1 as theory,
	fictionalRobberyRuleV1,
} from '$lib/server/reconstruction/fixtures/fictional-bank-character-theory-v1.js';
import { recommendNextInquiryV1 } from '$lib/server/reconstruction/case-reasoning/next-best-inquiry-v1.js';
import { buildElementMatrixV1, type ElementMatrixV1 } from '$lib/server/reconstruction/case-reasoning/offense-element-matrix-v1.js';
import CaseReasoningPanel from './CaseReasoningPanel.svelte';

const recommendation = recommendNextInquiryV1(theory, fictionalPoi02InquiriesV1);
const matrix = buildElementMatrixV1(fictionalRobberyRuleV1, theory, fictionalBankObservationRegistryV1());
let panel: ReturnType<typeof mount> | undefined;

function render(shown: ElementMatrixV1) {
	document.body.replaceChildren();
	panel = mount(CaseReasoningPanel, { target: document.body, props: { theory, matrix: shown, recommendation } });
	flushSync();
	return document.body.textContent ?? '';
}
afterEach(async () => {
	if (panel) await unmount(panel);
	panel = undefined;
});

describe('CaseReasoningPanel', () => {
	it('shows the notice, every explanation, every element row and every deferral reason', () => {
		const text = render(matrix);
		expect(text).toContain(recommendation.notice);
		for (const hypothesis of theory.hypotheses) expect(text).toContain(hypothesis.proposition);
		if (matrix.ok !== true) throw new Error('fixture matrix must build');
		expect(document.querySelectorAll('tbody tr')).toHaveLength(matrix.rows.length);
		for (const row of matrix.rows) expect(text).toContain(row.statusReason);
		expect(recommendation.deferred.length).toBeGreaterThan(0);
		for (const inquiry of recommendation.deferred) expect(text).toContain(`${inquiry.inquiryId}:`);
	});

	it('keeps the notice and says why when the elements cannot be assessed', () => {
		const text = render({ ok: false, reason: 'RULE_THEORY_MISMATCH: test' });
		expect(text).toContain(recommendation.notice);
		expect(text).toContain('Elements not assessed: RULE_THEORY_MISMATCH');
		expect(document.querySelector('table')).toBeNull();
	});
});
