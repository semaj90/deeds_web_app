// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/vector/qdrant-manager.js', () => ({ qdrant: {} }));

import { isEg2RecommendationProfile, LEGAL_EG2_COLLECTIONS, LEGAL_EG2_REPRESENTATION_ID, searchEg2CaseCandidates } from './recommendation-eg2-lane.js';

const vector = Array.from({ length: 768 }, (_, i) => Math.sin(i + 1));
const embed = vi.fn(async () => ({ vector, modelRevision: 'rev-a' }));
const point = (id: string, score: number, over: Record<string, unknown> = {}) => ({
	id, score, payload: { case_id: 'case-1', representation_id: LEGAL_EG2_REPRESENTATION_ID, model_revision: 'rev-a', title: id, ...over },
});

describe('EG2 recommendation lane', () => {
	it('is off unless the profile is exactly eg2', () => {
		expect([undefined, '', 'current', 'EG2', 'eg2'].map((v) => isEg2RecommendationProfile(v ?? ''))).toEqual([false, false, false, false, true]);
	});

	it('searches both EG2 collections with the case filter and merges by score', async () => {
		const search = vi.fn(async ({ collection }) => ({ results: collection === LEGAL_EG2_COLLECTIONS.documents ? [point('doc', 0.4)] : [point('evidence', 0.8)] }));
		const hits = await searchEg2CaseCandidates('breach', 'case-1', 5, { embed, search });
		expect(hits.map((h) => h.id)).toEqual(['evidence', 'doc']);
		expect(search.mock.calls.map(([p]) => [p.collection, p.vectorName, p.filter])).toEqual(
			Object.values(LEGAL_EG2_COLLECTIONS).map((c) => [c, 'content', { case_id: 'case-1' }]));
		expect(embed.mock.calls[0]).toEqual(['task: search result | query: breach']);
	});

	it('drops hits from another case, representation or model', async () => {
		const search = vi.fn(async () => ({ results: [
			point('other-case', 0.9, { case_id: 'case-2' }),
			point('other-representation', 0.9, { representation_id: 'semantic_768' }),
			point('other-model', 0.9, { model_revision: 'rev-b' }),
		] }));
		await expect(searchEg2CaseCandidates('breach', 'case-1', 5, { embed, search })).resolves.toEqual([]);
	});

	it('does not search without a case or with an unusable query vector', async () => {
		const search = vi.fn();
		await expect(searchEg2CaseCandidates('breach', '', 5, { embed, search })).resolves.toEqual([]);
		await expect(searchEg2CaseCandidates('breach', 'case-1', 5, { embed: async () => ({ vector: new Array(768).fill(0), modelRevision: 'rev-a' }), search })).rejects.toThrow('DOCUMENT_EMBEDDING_INVALID');
		expect(search).not.toHaveBeenCalled();
	});
});
