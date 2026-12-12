import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
	runAgenticPatchRecommendationPipelineV1,
	traverseBoundedGraphEdgesV1,
} from './agentic-patch-recommendation-pipeline-v1.js';
import type {
	AgenticSearchBudgetV1,
} from './agentic-dense-search-helpers-v1.js';
import type { AgenticPatchRecommendationDepsV1 } from './agentic-patch-recommendation-pipeline-v1.js';

const WORKSPACE_REV = `sha256:${'a'.repeat(64)}`;
const SOURCE_REV = `sha256:${'b'.repeat(64)}`;
const CANDIDATE_SNAPSHOT_REV = `sha256:${'c'.repeat(64)}`;
const ORDINAL_MAP_CHECKSUM = 'd'.repeat(64);
const evidenceTextFor = (sourceRef: string) => `export function patchTarget() { /* ${sourceRef} */ }`;
const hitFor = (id: string, sourceRef: string, score: number) => ({
	id,
	sourceRef,
	sourceRevision: SOURCE_REV,
	startByte: 0,
	endByte: Buffer.byteLength(evidenceTextFor(sourceRef), 'utf8'),
	score,
});
const fusedResultFor = (hits: ReturnType<typeof hitFor>[], qualifiedLanes: Array<'bm25' | 'postgres_fts' | 'bm42' | 'eg2' | 'ast_vec'> = ['eg2']) => ({
	hits: hits.map((hit, index) => ({
		...hit,
		candidateOrdinal: index,
		candidateSnapshotRevision: CANDIDATE_SNAPSHOT_REV,
		ordinalMapChecksum: ORDINAL_MAP_CHECKSUM,
		rank: index + 1,
		lanes: [...qualifiedLanes],
	})),
	qualifiedLanes: [...qualifiedLanes],
	degradedLanes: ['bm25', 'bm42', 'ast_vec'].filter((lane) => !qualifiedLanes.includes(lane as never)),
});

function makeBudget(overrides: Partial<AgenticSearchBudgetV1> = {}): AgenticSearchBudgetV1 {
	return {
		taskId: 'task-error-fix-42',
		deadlineMs: 5000,
		candidateLimit: 20,
		authorized: true,
		...overrides,
	};
}

function makeDeps(overrides: Partial<AgenticPatchRecommendationDepsV1> = {}): AgenticPatchRecommendationDepsV1 {
	return {
		lookupSymbol: vi.fn(async (symbol) => [
			{
				symbol_id: `sym:${symbol}`,
				symbol,
				language: 'typescript',
				kind: 'function',
				source_ref: 'src/lib/server/atlas/retrieval/search-runtime.ts',
				source_revision: SOURCE_REV,
				start_byte: 0,
				end_byte: Buffer.byteLength(evidenceTextFor('src/lib/server/atlas/retrieval/search-runtime.ts'), 'utf8'),
				feature_label: 'retrieval',
				concept_ids: ['ATLAS:0001'],
				representation_id: 'eg2_768',
				vector_ref: 'vec:1',
				relationships: ['CALLS'],
			},
		]),
		searchLexicalAst: vi.fn(async () => [
			hitFor('ast-1', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.92),
			hitFor('ast-2', 'src/lib/server/atlas/unauthorized-secret.ts', 0.99),
		]),
		searchDenseBackend: vi.fn(async () => [
			hitFor('den-1', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.95),
			hitFor('den-2', 'src/lib/server/atlas/retrieval/graph-retriever.ts', 0.88),
		]),
		searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([
			hitFor('den-1', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.95),
			hitFor('den-2', 'src/lib/server/atlas/retrieval/graph-retriever.ts', 0.88),
		])),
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
		readVerifiedSpan: vi.fn(async (sourceRef, startByte, endByte, workspaceRevision, sourceRevision) => {
			const text = evidenceTextFor(sourceRef);
			return {
				sourceRef,
				text,
				workspaceRevision,
				sourceRevision,
				startByte,
				endByte: Buffer.byteLength(text, 'utf8'),
				spanSha256: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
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
	it('does not send or admit a verified span that exceeds the evidence token budget', async () => {
		const deps = makeDeps();
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(), deps,
			countTokens: (text) => text.includes('#bytes=') ? 100 : 1,
			request: {
				workspaceRevision: WORKSPACE_REV, query: 'Fix error', representationId: 'semantic_768',
				symbolQueries: [], traversalStrategy: 'dfs', maxHops: 1, okfCorpusKeywords: [],
				admittedSourceBindings: [{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV }],
				tokenBudget: 2, maxVerifiedSpans: 1, spanByteLength: 256,
			},
		});
		expect(deps.synthesizeRecommendation).not.toHaveBeenCalled();
		expect(result.verifiedSpans).toEqual([]);
		expect(result.recommendation.text).toBe('NO_EVIDENCE_WITHIN_TOKEN_BUDGET');
		expect(result.recommendation.verified).toBe(false);
	});
	it('runs end-to-end semantic EG2 + AST symbol + Neo4j BFS + OBO/OpenSpec/.okf ranking and verifies citations', async () => {
		const deps = makeDeps({
			hypergraphRelations: {
				sourceRevision: SOURCE_REV,
				graphRevision: 'graph:r1',
				relations: [{
					schema: 'atlas.hyper-relation.v1', relationId: 'relation:1', relationType: 'CALLS',
					workspaceRevision: WORKSPACE_REV, sourceRevision: SOURCE_REV,
					graphRevision: 'graph:r1', producerRevision: 'fixture:r1',
					participants: [
						{ canonicalId: 'den-1', role: 'caller', ordinal: 0 },
						{ canonicalId: 'den-2', role: 'callee', ordinal: 1 },
					], evidenceRefs: ['evidence:relation-1'],
				}],
			},
		});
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
				admittedSourceBindings: [
					{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV },
					{ sourceRef: 'src/lib/server/atlas/retrieval/graph-retriever.ts', sourceRevision: SOURCE_REV },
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
		expect(result.hypergraphAdvisory?.seedIds).toContain('den-1');
		expect(result.hypergraphAdvisory?.relations.map((relation) => relation.relationId)).toEqual(['relation:1']);
		const synthesisCall = vi.mocked(deps.synthesizeRecommendation).mock.calls[0];
		expect(synthesisCall?.[2]).toMatchObject({
			status: 'ADVISORY_ONLY',
			hypergraph: {
				workspaceRevision: WORKSPACE_REV,
				sourceRevision: SOURCE_REV,
				graphRevision: 'graph:r1',
				relations: [{ relationId: 'relation:1', evidenceRefs: ['evidence:relation-1'] }],
			},
		});
		expect(synthesisCall?.[1]?.[0]).toContain('span=sha256:');
		expect(result.rankedCandidates.map((candidate) => candidate.canonicalId)).toEqual(['den-1', 'den-2']);
		expect(result.representationId).toBe('eg2_768');
		expect(result.rejectedUnauthorizedRefs).toEqual(['src/lib/server/atlas/unauthorized-secret.ts']);
		expect(result.rankedCandidates[0].sourceRef).toBe(
			'src/lib/server/atlas/retrieval/search-runtime.ts',
		);
		expect(result.rankedCandidates[0].lanes).toEqual(['eg2', 'ast_lexical', 'symbol']);
		expect(result.rankedCandidates[0].matchedSymbolIds).toEqual(['sym:runSearchRuntime']);
		expect(result.rankedCandidates[0].searchRuntimeRank).toBe(1);
		expect(result.rankedCandidates[0].candidateOrdinal).toBe(0);
		expect(result.rankedCandidates[0].candidateSnapshotRevision).toBe(CANDIDATE_SNAPSHOT_REV);
		expect(result.rankedCandidates[0].ordinalMapChecksum).toBe(ORDINAL_MAP_CHECKSUM);
		expect(result.rrfProvenance.qualifiedLanes).toEqual(['eg2']);
		expect(result.rrfProvenance.advisoryOnlySignals).toEqual(['ast_lexical', 'symbol']);
		expect(result.rrfProvenance.degradedLanes).toEqual(['bm25', 'bm42', 'ast_vec']);
		expect(result.rankedCandidates[0].matchedOboConceptIds).toEqual(['ATLAS:0001']);
		expect(result.graphCandidates.map((n) => n.nodeId)).toContain('concept:ATLAS:0001');
		expect(result.packedContext.selected.map((s) => s.item.id)).toContain('den-1');
		expect(result.recommendation.verified).toBe(true);
		expect(result.recommendation.unsupportedRefs).toEqual([]);
		expect(result.recommendation.citedSpans).toHaveLength(1);
		expect(result.recommendation.citedSpans[0]).toMatchObject({
			sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts',
			workspaceRevision: WORKSPACE_REV,
			sourceRevision: SOURCE_REV,
			startByte: 0,
		});
		expect(deps.readVerifiedSpan).toHaveBeenCalledWith(
			'src/lib/server/atlas/retrieval/search-runtime.ts',
			0,
			Buffer.byteLength(evidenceTextFor('src/lib/server/atlas/retrieval/search-runtime.ts'), 'utf8'),
			WORKSPACE_REV,
			SOURCE_REV,
		);
		expect(result.envelopeChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it.each([undefined, null, '   '])('withholds graph advisory when the graph revision is missing (%s)', async (graphRevision) => {
		const sourceRef = 'src/lib/server/atlas/retrieval/search-runtime.ts';
		const deps = makeDeps({ hypergraphRelations: {
			sourceRevision: SOURCE_REV, graphRevision,
			relations: [{ schema: 'atlas.hyper-relation.v1', relationId: 'unqualified', relationType: 'CALLS',
				workspaceRevision: WORKSPACE_REV, sourceRevision: SOURCE_REV, producerRevision: 'fixture:r1',
				participants: [{ canonicalId: 'den-1', role: 'caller', ordinal: 0 }, { canonicalId: 'den-2', role: 'callee', ordinal: 1 }],
				evidenceRefs: ['evidence:unqualified'] }],
		} });
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(), deps, countTokens,
			request: { workspaceRevision: WORKSPACE_REV, query: 'trace retrieval', representationId: 'eg2_768',
				admittedSourceBindings: [{ sourceRef, sourceRevision: SOURCE_REV }] },
		});
		expect(result.hypergraphAdvisory).toBeNull();
		expect(vi.mocked(deps.synthesizeRecommendation).mock.calls[0]?.[2]).toMatchObject({ hypergraph: null });
	});

	it('seeds graph traversal only with ordinals whose spans were verified at the graph source revision', async () => {
		const sourceRef = 'src/lib/server/atlas/retrieval/search-runtime.ts';
		const deps = makeDeps({
			searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([hitFor('chunk:first', sourceRef, 0.91), hitFor('chunk:second', sourceRef, 0.88)])),
			hypergraphRelations: { sourceRevision: SOURCE_REV, graphRevision: 'graph:r1', relations: [] },
		});
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(), deps, countTokens,
			request: { workspaceRevision: WORKSPACE_REV, query: 'trace retrieval', representationId: 'eg2_768',
				admittedSourceBindings: [{ sourceRef, sourceRevision: SOURCE_REV }], maxVerifiedSpans: 1 },
		});
		expect(result.rankedCandidates).toHaveLength(2);
		expect(result.hypergraphAdvisory?.seedIds).toEqual(['chunk:first']);
	});

	it('keeps multiple chunks from one source distinct by candidate ordinal', async () => {
		const sourceRef = 'src/lib/server/atlas/retrieval/search-runtime.ts';
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps: makeDeps({
				searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([
					hitFor('chunk:first', sourceRef, 0.91),
					hitFor('chunk:second', sourceRef, 0.88),
				])),
				hypergraphRelations: {
					sourceRevision: SOURCE_REV, graphRevision: 'graph:r1',
					relations: [{
						schema: 'atlas.hyper-relation.v1', relationId: 'relation:chunk', relationType: 'CALLS',
						workspaceRevision: WORKSPACE_REV, sourceRevision: SOURCE_REV,
						graphRevision: 'graph:r1', producerRevision: 'fixture:r1',
						participants: [
							{ canonicalId: 'chunk:first', role: 'caller', ordinal: 0 },
							{ canonicalId: 'chunk:second', role: 'callee', ordinal: 1 },
						], evidenceRefs: ['evidence:chunk-relation'],
					}],
				},
			}),
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'trace the retrieval caller',
				representationId: 'eg2_768',
				admittedSourceBindings: [{ sourceRef, sourceRevision: SOURCE_REV }],
			},
		});
		expect(result.rankedCandidates).toHaveLength(2);
		expect(result.rankedCandidates.map((candidate) => candidate.candidateOrdinal)).toEqual([0, 1]);
		expect(result.rankedCandidates.map((candidate) => candidate.canonicalId)).toEqual(['chunk:first', 'chunk:second']);
		expect(result.hypergraphAdvisory?.seedIds).toEqual(['chunk:first', 'chunk:second']);
		expect(result.hypergraphAdvisory?.relations[0]).toMatchObject({
			relationId: 'relation:chunk', participantIds: ['chunk:first', 'chunk:second'],
			evidenceRefs: ['evidence:chunk-relation'],
		});
		expect(result.hypergraphAdvisory).toMatchObject({ workspaceRevision: WORKSPACE_REV, sourceRevision: SOURCE_REV, graphRevision: 'graph:r1' });
		expect(result.graphAddedRetrievalVote).toBe(false);
	});

	it('rejects a fused SearchRuntime response that mixes candidate ordinal snapshots', async () => {
		const sourceRef = 'src/lib/server/atlas/retrieval/search-runtime.ts';
		const hits = fusedResultFor([
			hitFor('chunk:first', sourceRef, 0.91),
			hitFor('chunk:second', sourceRef, 0.88),
		]);
		hits.hits[1]!.candidateSnapshotRevision = `sha256:${'e'.repeat(64)}`;
		await expect(runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps: makeDeps({ searchRuntimeFusedCandidates: vi.fn(async () => hits) }),
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'trace the retrieval caller',
				representationId: 'eg2_768',
				admittedSourceBindings: [{ sourceRef, sourceRevision: SOURCE_REV }],
			},
		})).rejects.toThrow('SEARCH_RUNTIME_SNAPSHOT_MIXED');
	});

	it('refuses duplicate relative-path bindings that cannot distinguish repositories', async () => {
		const sourceRef = 'src/shared.ts';
		await expect(runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(), deps: makeDeps(), countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV, query: 'trace shared source', representationId: 'eg2_768',
				admittedSourceBindings: [
					{ sourceRef, sourceRevision: SOURCE_REV },
					{ sourceRef, sourceRevision: `sha256:${'f'.repeat(64)}` },
				],
			},
		})).rejects.toThrow('AGENTIC_SOURCE_BINDING_DUPLICATE');
	});

	it('binds a symbol annotation only to the overlapping SearchRuntime chunk span', async () => {
		const sourceRef = 'src/lib/server/atlas/retrieval/search-runtime.ts';
		const sourceText = evidenceTextFor(sourceRef);
		const sourceBytes = Buffer.from(sourceText, 'utf8');
		const firstEnd = Math.min(24, sourceBytes.length);
		const secondStart = firstEnd + 1;
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps: makeDeps({
				lookupSymbol: vi.fn(async () => [{
					symbol_id: 'sym:bounded',
					symbol: 'bounded',
					language: 'typescript',
					kind: 'function',
					source_ref: sourceRef,
					source_revision: SOURCE_REV,
					start_byte: 2,
					end_byte: 10,
					feature_label: 'retrieval',
					concept_ids: [],
					representation_id: 'eg2_768',
					vector_ref: 'vec:1',
					relationships: [],
				}]),
				searchLexicalAst: vi.fn(async () => []),
				searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([
					{ ...hitFor('chunk:first', sourceRef, 0.91), startByte: 0, endByte: firstEnd },
					{ ...hitFor('chunk:second', sourceRef, 0.88), startByte: secondStart, endByte: sourceBytes.length },
				])),
				readVerifiedSpan: vi.fn(async (ref, startByte, endByte, workspaceRevision, sourceRevision) => {
					const text = sourceBytes.subarray(startByte, endByte).toString('utf8');
					return {
						sourceRef: ref,
						text,
						workspaceRevision,
						sourceRevision,
						startByte,
						endByte,
						spanSha256: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
					};
				}),
			}),
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'trace the retrieval caller',
				representationId: 'eg2_768',
				symbolQueries: ['bounded'],
				admittedSourceBindings: [{ sourceRef, sourceRevision: SOURCE_REV }],
				maxVerifiedSpans: 1,
			},
		});
		expect(result.rankedCandidates.map((candidate) => candidate.matchedSymbolIds)).toEqual([['sym:bounded'], []]);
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
				admittedSourceBindings: [{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV }],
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
					admittedSourceBindings: [{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV }],
					tokenBudget: 1024,
					maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		}),
		).rejects.toThrow('AGENTIC_SEARCH_UNAUTHORIZED');
	});

	it('does not verify citations for an admitted source that was not actually read back', async () => {
		const unreadRef = 'src/lib/server/atlas/retrieval/graph-retriever.ts';
		const deps = makeDeps({
			searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([
				hitFor('den-1', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.95),
			])),
			searchLexicalAst: vi.fn(async () => []),
			synthesizeRecommendation: vi.fn(async () => ({ recommendation: 'Use graph retriever.', citedRefs: [unreadRef] })),
		});
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Review retrieval routing',
				representationId: 'eg2_768',
				symbolQueries: [],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceBindings: [
					{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV },
					{ sourceRef: unreadRef, sourceRevision: SOURCE_REV },
				],
				tokenBudget: 1024,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		});

		expect(result.recommendation.verified).toBe(false);
		expect(result.recommendation.unsupportedRefs).toEqual([unreadRef]);
		expect(result.recommendation.citedSpans).toEqual([]);
		expect(deps.readVerifiedSpan).toHaveBeenCalledTimes(1);
	});

	it('rejects source-span readback with a mismatched workspace revision or digest', async () => {
		const deps = makeDeps({
			readVerifiedSpan: vi.fn(async (sourceRef, startByte, _endByte, _workspaceRevision, sourceRevision) => {
			const text = evidenceTextFor(sourceRef);
				return {
					sourceRef,
					text,
					workspaceRevision: `sha256:${'f'.repeat(64)}`,
					sourceRevision,
					startByte,
					endByte: Buffer.byteLength(text, 'utf8'),
					spanSha256: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
				};
			}),
		});
		await expect(runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Review source binding',
				representationId: 'eg2_768',
				symbolQueries: [],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceBindings: [{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV }],
				tokenBudget: 1024,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		})).rejects.toThrow('AGENTIC_SOURCE_SPAN_READBACK_MISMATCH');
	});

	it('refuses stale retrieval hits before reading source bytes', async () => {
		const staleHit = {
			...hitFor('dense-stale', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.95),
			sourceRevision: `sha256:${'c'.repeat(64)}`,
		};
		const deps = makeDeps({
			searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([staleHit])),
			searchLexicalAst: vi.fn(async () => []),
		});
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Review current source',
				representationId: 'eg2_768',
				symbolQueries: [],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceBindings: [{ sourceRef: staleHit.sourceRef, sourceRevision: SOURCE_REV }],
				tokenBudget: 512,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		});

		expect(result.rankedCandidates).toEqual([]);
		expect(result.rejectedStaleSourceRefs).toEqual([staleHit.sourceRef]);
		expect(result.recommendation.verified).toBe(false);
		expect(deps.readVerifiedSpan).not.toHaveBeenCalled();
	});

	it('preserves SearchRuntime fusion while treating local AST and symbol hits as annotations', async () => {
		const deps = makeDeps({
			searchRuntimeFusedCandidates: vi.fn(async () => fusedResultFor([
				hitFor('den-1', 'src/lib/server/atlas/retrieval/graph-retriever.ts', 0.91),
				hitFor('den-2', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.84),
			], ['postgres_fts', 'eg2'])),
			searchLexicalAst: vi.fn(async () => [
				hitFor('ast-1', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.99),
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
				admittedSourceBindings: [
					{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV },
					{ sourceRef: 'src/lib/server/atlas/retrieval/graph-retriever.ts', sourceRevision: SOURCE_REV },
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
		expect(result.rrfProvenance.qualifiedLanes).toEqual(['postgres_fts', 'eg2']);
		expect(result.rrfProvenance.advisoryOnlySignals).toEqual(['ast_lexical', 'symbol']);
		expect(denseCandidate?.rrfScore).toBeGreaterThan(0);
		expect(advisoryOnlyCandidate?.rrfScore).toBe(0.84);
		expect(result.rankedCandidates[0].sourceRef).toBe(
			'src/lib/server/atlas/retrieval/graph-retriever.ts',
		);
		expect(result.rankedCandidates.map((candidate) => candidate.searchRuntimeRank)).toEqual([1, 2]);
	});

	it('rejects malformed or duplicate SearchRuntime rankings instead of repairing their order locally', async () => {
		const deps = makeDeps({
			searchRuntimeFusedCandidates: vi.fn(async () => ({
				hits: [
					{ ...hitFor('dup', 'src/lib/server/atlas/retrieval/search-runtime.ts', 0.9), rank: 1, lanes: ['eg2' as const] },
					{ ...hitFor('dup', 'src/lib/server/atlas/retrieval/graph-retriever.ts', 0.8), rank: 2, lanes: ['eg2' as const] },
				],
				qualifiedLanes: ['eg2' as const],
				degradedLanes: ['bm25', 'bm42', 'ast_vec'],
			})),
		});
		await expect(runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps,
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Review retrieval ranking',
				representationId: 'eg2_768',
				symbolQueries: [],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceBindings: [
					{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV },
					{ sourceRef: 'src/lib/server/atlas/retrieval/graph-retriever.ts', sourceRevision: SOURCE_REV },
				],
				tokenBudget: 512,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		})).rejects.toThrow();
	});

	it('verifies bounded canonical EG2 evidence readback (<=8 chunks) and strips raw vector bytes from the manifest', async () => {
		const chunk = {
			sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts',
			packetKey: 'pkt:search-runtime:1',
			canonicalChunkId: 'chunk-uuid-1',
			chunkRowId: 'row-uuid-1',
			sourceRevision: SOURCE_REV,
			workspaceRevision: WORKSPACE_REV,
			representationRevision: 'sha256:' + 'c'.repeat(64),
			contentHash: 'sha256:' + 'd'.repeat(64),
			diskSha256Matched: true,
		};
		const reader = vi.fn(async () => [
			{
				chunkRowId: chunk.chunkRowId,
				packetKey: chunk.packetKey,
				sourceRef: chunk.sourceRef,
				sourceRevision: chunk.sourceRevision,
				workspaceRevision: chunk.workspaceRevision,
				representationRevision: chunk.representationRevision,
				modelId: 'google/embeddinggemma-2' as const,
				modelArtifactSha256: `sha256:${'1'.repeat(64)}`,
				tokenizerSha256: `sha256:${'2'.repeat(64)}`,
				inputRecipeSha256: `sha256:${'3'.repeat(64)}`,
				inputSha256: `sha256:${'4'.repeat(64)}`,
				vectorSha256: `sha256:${'5'.repeat(64)}`,
				vectorBytes: new Uint8Array([1, 2, 3, 4]),
				executionReceiptSha256: `sha256:${'6'.repeat(64)}`,
				receiptVerified: true as const,
			},
		]);
		const result = await runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps: makeDeps({ readCanonicalEg2Evidence: { chunks: [chunk], reader } }),
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Verify canonical EG2 readback provenance',
				representationId: 'eg2_768',
				symbolQueries: [],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceBindings: [
					{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV },
				],
				tokenBudget: 512,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		});
		expect(reader).toHaveBeenCalledTimes(1);
		expect(result.canonicalEg2Evidence).toHaveLength(1);
		expect(result.canonicalEg2Evidence[0]?.receiptVerified).toBe(true);
		expect('vectorBytes' in (result.canonicalEg2Evidence[0] as unknown as Record<string, unknown>)).toBe(false);

		// Enforce >8 chunk fail-closed cap
		const nineChunks = Array.from({ length: 9 }, (_, i) => ({ ...chunk, chunkRowId: `row-${i}` }));
		await expect(runAgenticPatchRecommendationPipelineV1({
			budget: makeBudget(),
			deps: makeDeps({ readCanonicalEg2Evidence: { chunks: nineChunks, reader } }),
			countTokens,
			request: {
				workspaceRevision: WORKSPACE_REV,
				query: 'Exceed 8-chunk readback bound',
				representationId: 'eg2_768',
				symbolQueries: [],
				traversalStrategy: 'bfs',
				maxHops: 1,
				okfCorpusKeywords: [],
				admittedSourceBindings: [
					{ sourceRef: 'src/lib/server/atlas/retrieval/search-runtime.ts', sourceRevision: SOURCE_REV },
				],
				tokenBudget: 512,
				maxVerifiedSpans: 1,
				spanByteLength: 256,
			},
		})).rejects.toThrow('AGENTIC_EG2_READBACK_LIMIT_EXCEEDED');
	});
});
