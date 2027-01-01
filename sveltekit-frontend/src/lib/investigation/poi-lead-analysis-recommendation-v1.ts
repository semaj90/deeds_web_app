import { searchPoiLeadsV1, type PoiLeadSearchRequestV1 } from './poi-lead-search-v1.js';

/** Case-analysis adapter. Inputs must already be case-authorized and investigator reviewed. */
export function recommendPoiLeadChecksV1(input: PoiLeadSearchRequestV1 & { caseId?: string }) {
	const { caseId, ...request } = input;
	const result = searchPoiLeadsV1(request);
	return {
		schema: 'atlas.poi-lead-analysis-recommendation.v1' as const,
		authority: 'PROPOSAL_ONLY' as const,
		caseId: caseId ?? null,
		notice: 'Investigative leads and suggested checks only. This does not identify guilt, establish probable cause, or admit evidence.',
		ranked: result.ranked,
		nextChecks: result.nextChecks,
		drawnLead: result.drawn
	};
}
