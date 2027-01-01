import { describe, expect, it } from 'vitest';
import { recommendPoiLeadChecksV1 } from './poi-lead-analysis-recommendation-v1.js';

const request = { candidates: [{ poiId: 'p1' }], findings: [], seed: 3 };

describe('POI lead analysis recommendation adapter', () => {
	it('keeps optional case identity explicit and proposal-only', () => {
		expect(recommendPoiLeadChecksV1(request)).toMatchObject({ authority: 'PROPOSAL_ONLY', caseId: null });
		expect(recommendPoiLeadChecksV1({ ...request, caseId: 'case-a' })).toMatchObject({ authority: 'PROPOSAL_ONLY', caseId: 'case-a' });
	});
});
