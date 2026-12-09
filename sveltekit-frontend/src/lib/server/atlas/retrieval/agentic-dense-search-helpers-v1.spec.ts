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
			start_byte: 0,
			end_byte: 42,
			feature_label: 'masked_cosine_topk',
			concept_ids: ['ATLASDOM:retrieval'],
			representation_id: 'embeddinggemma2_768',
			vector_ref: 'vec-1',
			relationships: ['CALLS:batch_cosine_dot_norm_avx2_tu'],
		});
		expect(rec.symbol).toBe('batchCosineTopKMasked');
		const { start_byte: _startByte, end_byte: _endByte, ...withoutSpan } = rec;
		expect(() => SymbolRegistryRecordV1Schema.parse(withoutSpan)).toThrow();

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

	it('bounds dense backend calls and propagates timeout and cancellation', async () => {
		let backendSignal: AbortSignal | undefined;
		let backendCalls = 0;
		const tools = createAgenticDenseSearchToolsetV1({
			lookupSymbol: async () => [], searchLexicalAst: async () => [],
			searchDenseBackend: async (_query, _representation, _limit, signal) => {
				backendCalls++;
				backendSignal = signal;
				return new Promise(() => {});
			},
			scoreHamming: async () => [], expandGraphBounded: async () => [], rescoreExactTopK: async () => [],
			readVerifiedSpan: async () => { throw new Error('unused'); },
			synthesizeRecommendation: async () => ({ recommendation: '', citedRefs: [] }),
		});
		await expect(tools.search_dense({ ...budget, deadlineMs: 5 }, 'query', 'eg2_768')).rejects.toThrow('AGENTIC_SEARCH_TIMEOUT');
		expect(backendSignal?.aborted).toBe(true);
		const controller = new AbortController();
		const pending = tools.search_dense(budget, 'query', 'eg2_768', controller.signal);
		await Promise.resolve();
		controller.abort();
		await expect(pending).rejects.toThrow('AGENTIC_SEARCH_CANCELLED');
		expect(backendSignal?.aborted).toBe(true);
		await expect(tools.search_dense(budget, 'query', 'eg2_768', controller.signal)).rejects.toThrow('AGENTIC_SEARCH_CANCELLED');
		expect(backendCalls).toBe(2);
	});

	it('rejects dense results beyond the authorized candidate limit', async () => {
		const hit = { id: '1', sourceRef: 'a.ts', sourceRevision: 'sha256:' + 'a'.repeat(64), startByte: 0, endByte: 1, score: 0.5 };
		const tools = createAgenticDenseSearchToolsetV1({
			lookupSymbol: async () => [], searchLexicalAst: async () => [], searchDenseBackend: async () => [hit, hit],
			scoreHamming: async () => [], expandGraphBounded: async () => [], rescoreExactTopK: async () => [],
			readVerifiedSpan: async () => { throw new Error('unused'); },
			synthesizeRecommendation: async () => ({ recommendation: '', citedRefs: [] }),
		});
		await expect(tools.search_dense({ ...budget, candidateLimit: 1 }, 'query', 'eg2_768')).rejects.toThrow('AGENTIC_DENSE_RESULT_LIMIT_EXCEEDED');
	});
});
