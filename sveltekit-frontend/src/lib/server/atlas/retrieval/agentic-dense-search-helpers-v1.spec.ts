import { describe, expect, it } from 'vitest';
import {
	SymbolRegistryRecordV1Schema,
	computeGrpoGroupAdvantagesV1,
	createAgenticDenseSearchToolsetV1,
	type AgenticSearchBudgetV1,
} from './agentic-dense-search-helpers-v1';

describe('agentic-dense-search-helpers-v1', () => {
	const budget: AgenticSearchBudgetV1 = {
		taskId: 'task-1',
		deadlineMs: 5000,
		candidateLimit: 10,
		authorized: true,
	};

	it('validates SymbolRegistryRecordV1 and computes GRPO group advantages', () => {
		const rec = SymbolRegistryRecordV1Schema.parse({
			symbol_id: 'sym-1',
			symbol: 'batchCosineTopKMasked',
			language: 'cpp',
			kind: 'function',
			source_ref: 'simd-bridge/cpp/binding.cc',
			source_revision: 'sha256:' + 'a'.repeat(64),
			feature_label: 'masked_cosine_topk',
			concept_ids: ['ATLASDOM:retrieval'],
			representation_id: 'embeddinggemma2_768',
			vector_ref: 'vec-1',
			relationships: ['CALLS:batch_cosine_dot_norm_avx2_tu'],
		});
		expect(rec.symbol).toBe('batchCosineTopKMasked');

		const adv = computeGrpoGroupAdvantagesV1([0.82, 0.94, 0.41]);
		expect(adv[1]).toBeGreaterThan(adv[0]);
		expect(adv[0]).toBeGreaterThan(adv[2]);
	});

	it('enforces authorization, EG2 code prefix, and citation verification across toolset', async () => {
		let seenEncodedQuery = '';
		const tools = createAgenticDenseSearchToolsetV1({
			lookupSymbol: async () => [],
			searchLexicalAst: async () => [],
			searchDenseBackend: async (q) => {
				seenEncodedQuery = q;
				return [{
					id: '1',
					sourceRef: 'a.ts',
					sourceRevision: 'sha256:' + 'a'.repeat(64),
					startByte: 0,
					endByte: 2,
					score: 0.9,
				}];
			},
			scoreHamming: async () => [],
			expandGraphBounded: async () => [],
			rescoreExactTopK: async () => [],
			readVerifiedSpan: async (sourceRef, startByte, _endByte, workspaceRevision, sourceRevision) => ({
				sourceRef,
				text: 'fn',
				workspaceRevision,
				sourceRevision,
				startByte,
				endByte: 2,
				spanSha256: 'sha256:' + '0'.repeat(64),
			}),
			synthesizeRecommendation: async () => ({ recommendation: 'use a.ts', citedRefs: ['a.ts'] }),
		});

		await tools.search_dense(budget, 'fuseRrf', 'eg2_768');
		expect(seenEncodedQuery).toBe('task: code retrieval | query: fuseRrf');

		expect(tools.verify_recommendation(budget, ['a.ts'], ['a.ts']).verified).toBe(true);
		expect(tools.verify_recommendation(budget, ['hallucinated.ts'], ['a.ts']).verified).toBe(false);

		await expect(
			tools.search_dense({ ...budget, authorized: false }, 'fuseRrf', 'eg2_768'),
		).rejects.toThrow('AGENTIC_SEARCH_UNAUTHORIZED');
	});
});
