// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildCaseEvidenceChecklistV1 } from './evidence-checklist-v1.js';

const complete = { id: 'e1', hash: 'abc', verified: true, collectedAt: new Date(0), collectedBy: 'officer', type: 'photo' };

describe('case evidence checklist v1', () => {
	it('asks for an upload and marks everything open when the case has no evidence', () => {
		const result = buildCaseEvidenceChecklistV1([]);
		expect(result.completed).toBe(0);
		expect(result.checks[0]).toMatchObject({ checkId: 'upload', status: 'MISSING', action: 'Request evidence upload' });
	});

	it('names the records that fail a check and never closes the human review items', () => {
		const result = buildCaseEvidenceChecklistV1([complete, { ...complete, id: 'e2', verified: false, type: 'video' }]);
		expect(result.checks.find((c) => c.checkId === 'integrity')).toMatchObject({ status: 'MISSING', evidenceIds: ['e2'] });
		expect(result.checks.find((c) => c.checkId === 'statement')).toMatchObject({ status: 'REVIEW_REQUIRED', evidenceIds: ['e2'] });
		expect(result.completed).toBe(4);
		expect(result.total).toBe(8);
	});

	it('surfaces contradiction links between records still in the case', () => {
		const rows = [complete, { ...complete, id: 'e2' }];
		const pick = (links: { fromEvidenceId: string; toEvidenceId: string }[]) =>
			buildCaseEvidenceChecklistV1(rows, links).checks.find((c) => c.checkId === 'contradictions')!;
		expect(pick([{ fromEvidenceId: 'e1', toEvidenceId: 'e2' }])).toMatchObject({ status: 'CONTRADICTED', evidenceIds: ['e1', 'e2'] });
		expect(pick([{ fromEvidenceId: 'e1', toEvidenceId: 'deleted' }])).toMatchObject({ status: 'REVIEW_REQUIRED', evidenceIds: [] });
	});
});
