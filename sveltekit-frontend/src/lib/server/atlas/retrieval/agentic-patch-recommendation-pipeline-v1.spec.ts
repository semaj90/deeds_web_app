import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
	runAgenticPatchRecommendationPipelineV1,
	traverseBoundedGraphEdgesV1,
} from './agentic-patch-recommendation-pipeline-v1.js';
import type {
	AgenticDenseSearchDepsV1,
	AgenticSearchBudgetV1,
} from './agentic-dense-search-helpers-v1.js';

const WORKSPACE_REV = `sha256:${'a'.repeat(64)}`;
const SOURCE_REV = `sha256:${'b'.repeat(64)}`;

function makeBudget(overrides: Partial<AgenticSearchBudgetV1> = {}): AgenticSearchBudgetV1 {
	return {
		taskId: 'task-error-fix-42',
		deadlineMs: 5000,
		candidateLimit: 20,
		authorized: true,
		...overrides,
	};
}

function makeDeps(overrides: Partial<AgenticDenseSearchDepsV1> = {}): AgenticDenseSearchDepsV1 {
	return {
		lookupSymbol: vi.fn(async (symbol) => [
			{
				symbol_id: `sym:${symbol}`,
				symbol,
				language: 'typescript',
				kind: 'function',
				source_ref: 'src/lib/server/atlas/retrieval/search-runtime.ts',
				source_revision: SOURCE_REV,
				feature_label: 'retrieval',
				concept_ids: ['ATLAS:0001'],
				representation_id: 'eg2_768',
				vector_ref: 'vec:1',
				relationships: ['CALLS'],
			},
		]),
		searchLexicalAst: vi.fn(async () => [
			{ id: 'ast-1', sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', score: 0.92 },
			{ id: 'ast-2', sourceRef: 'src/lib/server/atlas/unauthorized-secret.ts', score: 0.99 },
		]),
		searchDenseBackend: vi.fn(async () => [
			{ id: 'den-1', sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', score: 0.95 },
			{ id: 'den-2', sourceRef: 'src/lib/server/atlas/retrieval/graph-retriever.ts', score: 0.88 },
		]),
		scoreHamming: vi.fn(async () => []),
		expandGraphBounded: vi.fn(async () => [
			{
				fromId: 'src/lib/server/atlas/retrieval/search-runtime.ts',
				toId: 'src/lib/server/atlas/retrieval/graph-retriever.ts',
				relation: 'CALLS',
			},
			{
				fromId: 'src/lib/server/atlas/retrieval/graph-retriever.ts',
				toId: 'concept:ATLAS:0001',
				relation: 'USES_CONCEPT',
			},
		]),
		rescoreExactTopK: vi.fn(async () => []),
		readVerifiedSpan: vi.fn(async (sourceRef) => {
			const text = `export function patchTarget() { /* ${sourceRef} */ }`;
			return {
				sourceRef,
				text,
				sha256: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
			};
		}),
		synthesizeRecommendation: vi.fn(async (_query, _spans) => ({
			recommendation: 'Guard null workspaceRevision before invoking SearchRuntime.',
			citedRefs: ['src/lib/server/atlas/retrieval/search-runtime.ts'],
		})),
		...overrides,
	};
}

const countTokens = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

describe('agentic-patch-recommendation-pipeline-v1', () => {
	it('runs end-to-end semantic EG2 + AST symbol + Neo4j BFS + OBO/OpenSpec/.okf ranking and verifies citations', async () => {
		const deps = makeDeps();
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Fix null workspaceRevision in SearchRuntime retrieval fusion',
				representationId: 'eg2_768',
				symbolQueries: ['runSearchRuntime'],
				traversalStrategy: 'bfs',
				maxHops: 2,
				openspecSummary: {
					changeId: 'parent-atlas-retrieval-fusion-reachability',
					taskId: 'task-error-fix-42',
					summary: 'Verify retrieval fusion and graph retriever workspace revision binding.',
					keywords: ['search-runtime', 'fusion'],
				},
				oboTaxonomy: {
					ontologyRevision: 'atlas-domain-and-language-terms-v1',
					conceptIds: ['ATLAS:0001'],
					domainLabels: ['retrieval'],
				},
				okfCorpusKeywords: ['workspaceRevision', 'graph-retriever'],
				admittedSourceRefs: [
					'src/lib/server/atlas/retrieval/search-runtime.ts',
					'src/lib/server/atlas/retrieval/graph-retriever.ts',
				],
				tokenBudget: 1024,
				maxVerifiedSpans: 2,
				spanByteLength: 512,
			},
		});

		expect(result.canonicalAuthority).toBe(false);
		expect(result.writesPerformed).toBe(false);
		expect(result.hiddenStatePersisted).toBe(false);
		expect(result.graphAddedRetrievalVote).toBe(false);
		expect(result.representationId).toBe('eg2_768');
		expect(result.rejectedUnauthorizedRefs).toEqual(['src/lib/server/atlas/unauthorized-secret.ts']);
		expect(result.rankedCandidates[0].sourceRef).toBe(
			'src/lib/server/atlas/retrieval/search-runtime.ts',
		);
		expect(result.rankedCandidates[0].lanes).toEqual(['dense', 'ast_lexical', 'symbol']);
		expect(result.rrfProvenance.qualifiedLanes).toEqual(['eg2']);
		expect(result.rrfProvenance.advisoryOnlySignals).toEqual(['ast_lexical', 'symbol']);
		expect(result.rrfProvenance.degradedLanes).toEqual(['bm25', 'bm42', 'ast_vec']);
		expect(result.rankedCandidates[0].matchedOboConceptIds).toEqual(['ATLAS:0001']);
		expect(result.graphCandidates.map((n) => n.nodeId)).toContain('concept:ATLAS:0001');
		expect(result.packedContext.selected.map((s) => s.item.id)).toContain(
			'src/lib/server/atlas/retrieval/search-runtime.ts',
		);
		expect(result.recommendation.verified).toBe(true);
		expect(result.recommendation.unsupportedRefs).toEqual([]);
		expect(result.envelopeChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it('distinguishes bounded BFS vs DFS traversal order and prevents cycles', () => {
		const edges = [
			{ fromId: 'A', toId: 'B', relation: 'CALLS' },
			{ fromId: 'A', toId: 'C', relation: 'IMPORTS' },
			{ fromId: 'B', toId: 'D', relation: 'USES_CONCEPT' },
			{ fromId: 'C', toId: 'E', relation: 'USES_CONCEPT' },
			{ fromId: 'D', toId: 'A', relation: 'CALLS' },
		];
		const bfs = traverseBoundedGraphEdgesV1({
			seedIds: ['A'],
			edges,
			strategy: 'bfs',
			maxHops: 2,
			limit: 10,
		});
		const dfs = traverseBoundedGraphEdgesV1({
			seedIds: ['A'],
			edges,
			strategy: 'dfs',
			maxHops: 2,
			limit: 10,
		});

		expect(bfs.map((n) => n.nodeId)).toEqual(['B', 'C', 'D', 'E']);
		expect(dfs.map((n) => n.nodeId)).toEqual(['B', 'D', 'C', 'E']);
		expect(bfs.every((n) => n.depth <= 2)).toBe(true);
	});

	it('fails closed when recommendation cites an unauthorized file or budget is unauthorized', async () => {
		const deps = makeDeps({
			synthesizeRecommendation: vi.fn(async () => ({
				recommendation: 'Edit unauthorized file.',
				citedRefs: ['src/lib/server/atlas/unauthorized-secret.ts'],
			})),
		});
		const res = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Fix error',
				representationId: 'semantic_768',
				symbolQueries: [],
				traversalStrategy: 'dfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceRefs: ['src/lib/server/atlas/retrieval/search-runtime.ts'],
				tokenBudget: 1024,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		});
		expect(res.recommendation.verified).toBe(false);
		expect(res.recommendation.unsupportedRefs).toEqual([
			'src/lib/server/atlas/unauthorized-secret.ts',
		]);

		await expect(
			runAgenticPatchRecommendationPipelineV1({
				budget: makeBudget({ authorized: false }),
				deps,
				countTokens,
				request: {
					workspaceRevision: WORKSPACE_REV,
					query: 'Fix error',
					representationId: 'semantic_768',
					symbolQueries: [],
					traversalStrategy: 'bfs',
					maxHops: 1,
					okfCorpusKeywords: [],
					admittedSourceRefs: ['src/lib/server/atlas/retrieval/search-runtime.ts'],
					tokenBudget: 1024,
					maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		}),
		).rejects.toThrow('AGENTIC_SEARCH_UNAUTHORIZED');
	});

	it('never relabels searchLexicalAst or lookupSymbol hits as BM25 or AST-vector RRF votes', async () => {
		const deps = makeDeps({
			searchDenseBackend: vi.fn(async () => [
				{ id: 'den-1', sourceRef: 'src/lib/server/atlas/retrieval/graph-retriever.ts', score: 0.91 },
			]),
			searchLexicalAst: vi.fn(async () => [
				{ id: 'ast-1', sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', score: 0.99 },
			]),
		});
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Audit four-lane RRF provenance',
				representationId: 'eg2_768',
				symbolQueries: ['runSearchRuntime'],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceRefs: [
					'src/lib/server/atlas/retrieval/search-runtime.ts',
					'src/lib/server/atlas/retrieval/graph-retriever.ts',
				],
				tokenBudget: 1024,
				maxVerifiedSpans: 2,
				spanByteLength: 256,
			},
		});

		const denseCandidate = result.rankedCandidates.find(
			(c) => c.sourceRef === 'src/lib/server/atlas/retrieval/graph-retriever.ts',
		);
		const advisoryOnlyCandidate = result.rankedCandidates.find(
			(c) => c.sourceRef === 'src/lib/server/atlas/retrieval/search-runtime.ts',
		);
		expect(result.rrfProvenance.qualifiedLanes).toEqual(['eg2']);
		expect(result.rrfProvenance.advisoryOnlySignals).toEqual(['ast_lexical', 'symbol']);
		expect(denseCandidate?.rrfScore).toBeGreaterThan(0);
		expect(advisoryOnlyCandidate?.rrfScore).toBe(0);
		expect(result.rankedCandidates[0].sourceRef).toBe(
			'src/lib/server/atlas/retrieval/graph-retriever.ts',
		);
	});
});
