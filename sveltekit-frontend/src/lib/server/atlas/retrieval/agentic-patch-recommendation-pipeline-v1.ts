/**
 * End-to-End Semantic + AST Symbol-Aware + Bounded Graph (BFS/DFS) + OBO/OpenSpec/.okf
 * Keyword Ranker & Generative Agentic Error-Patch Recommendation Pipeline (v1).
 *
 * Composes existing Parent Atlas owners without creating a duplicate canonical store,
 * duplicate RRF owner, or unauthorized mutation path:
 *  - `createAgenticDenseSearchToolsetV1` (bounded 10-op dense/AST/graph/span toolset)
 *  - `classifyCodebaseLandingAreaV1` (gold codebase landing area classification)
 *  - `selectCompressionAwareContextItemsV1` (token-budgeted context packing)
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `hiddenStatePersisted: false`
 *  - Graph candidates (Neo4j / CSR BFS or DFS) provide advisory context/features only
	 *    (`graphAddedRetrievalVote: false`) and never invent identity or bypass the server-resolved source bindings.
 *  - Dense queries remain strictly isolated to the caller's `IsolatedRepresentationFamilyV1`.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
	selectCompressionAwareContextItemsV1,
	type CompressionAwareContextCandidateV1,
	type CompressionAwareContextSelectionV1,
} from '../context/task-evidence-brief-v1.js';
import {
	classifyCodebaseLandingAreaV1,
	type CodebaseLandingAreaV1,
} from '../routing/task-routing-okf-kag-prefill-v1.js';
import type { IsolatedRepresentationFamilyV1 } from '../tensors/codebase-semantic-mlp-context-v1.js';
import type { HyperRelationV1 } from '../graph/hyper-relation-v1.js';
import {
	retrieveHypergraphContextV1,
	type HypergraphRetrievalResultV1,
} from './hypergraph-retrieval-v1.js';
import type {
	CanonicalEg2EvidenceV1,
	ProvenChunkReadbackV1,
} from '../openspec-board/task-to-ace-vertical-slice-v1.js';
import {
	assertAgenticBudgetV1,
	createAgenticDenseSearchToolsetV1,
	verifyAgenticRecommendationRefsV1,
	type AgenticDenseSearchDepsV1,
	type AgenticSearchBudgetV1,
	type SymbolRegistryRecordV1,
} from './agentic-dense-search-helpers-v1.js';
import {
	type SearchRuntimeLaneNameV1,
} from './four-lane-weight-renormalizer-v1.js';

export const AGENTIC_PATCH_RECOMMENDATION_SCHEMA_V1 =
	'atlas.agentic-patch-recommendation.v1' as const;

const SHA256_REV_RE = /^sha256:[a-f0-9]{64}$/;

/** Server-owned SearchRuntime adapter response; this pipeline never re-fuses it. */
export const AgenticSearchRuntimeFusedResultV1Schema = z.object({
	hits: z.array(z.object({
		id: z.string().min(1),
		candidateOrdinal: z.number().int().nonnegative(),
		candidateSnapshotRevision: z.string().min(1),
		ordinalMapChecksum: z.string().regex(/^[a-f0-9]{64}$/),
		sourceRef: z.string().min(1),
		sourceRevision: z.string().regex(SHA256_REV_RE),
		startByte: z.number().int().nonnegative(),
		endByte: z.number().int().positive(),
		score: z.number().finite(),
		rank: z.number().int().positive(),
		lanes: z.array(z.enum(['bm25', 'postgres_fts', 'bm42', 'eg2', 'ast_vec'])).min(1),
	}).strict().refine((hit) => hit.endByte > hit.startByte, 'SEARCH_RUNTIME_SPAN_INVALID')).max(100),
	qualifiedLanes: z.array(z.enum(['bm25', 'postgres_fts', 'bm42', 'eg2', 'ast_vec'])),
	degradedLanes: z.array(z.string().min(1)),
	verifiedQueryVectorSha256: z.string().regex(SHA256_REV_RE).optional(),
}).strict().superRefine((result, ctx) => {
	const ranks = new Set<number>();
	const ids = new Set<string>();
	const ordinals = new Set<number>();
	const candidateSnapshotRevisions = new Set<string>();
	const ordinalMapChecksums = new Set<string>();
	for (const [index, hit] of result.hits.entries()) {
		if (ranks.has(hit.rank) || ids.has(hit.id) || ordinals.has(hit.candidateOrdinal)) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['hits', index], message: 'SEARCH_RUNTIME_CANDIDATE_DUPLICATE' });
		}
		ranks.add(hit.rank);
		ids.add(hit.id);
		ordinals.add(hit.candidateOrdinal);
		candidateSnapshotRevisions.add(hit.candidateSnapshotRevision);
		ordinalMapChecksums.add(hit.ordinalMapChecksum);
		if (index > 0 && hit.rank <= result.hits[index - 1]!.rank) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['hits', index, 'rank'], message: 'SEARCH_RUNTIME_ORDER_INVALID' });
		}
	}
	if (candidateSnapshotRevisions.size > 1) {
		ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['hits'], message: 'SEARCH_RUNTIME_SNAPSHOT_MIXED' });
	}
	if (ordinalMapChecksums.size > 1) {
		ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['hits'], message: 'SEARCH_RUNTIME_ORDINAL_MAP_MIXED' });
	}
});

export type AgenticPatchRecommendationDepsV1 = AgenticDenseSearchDepsV1 & {
	searchRuntimeFusedCandidates: (input: {
		taskId: string;
		query: string;
		limit: number;
		workspaceRevision: string;
		representationId: IsolatedRepresentationFamilyV1;
		admittedSourceBindings: readonly { sourceRef: string; sourceRevision: string }[];
		signal?: AbortSignal;
		expectedQueryVectorSha256?: string;
	}) => Promise<z.input<typeof AgenticSearchRuntimeFusedResultV1Schema>>;
	/** Optional revision-bound n-ary hypergraph relations for strictly advisory post-SearchRuntime enrichment. */
	hypergraphRelations?: {
		sourceRevision: string;
		graphRevision?: string | null;
		relations: readonly HyperRelationV1[];
	};
	/**
	 * Optional server-owned canonical PG18 EG2 readback (e.g. `readCanonicalEg2EvidenceV1`).
	 * Strictly bounded to `<= 8` chunks per call; verifies `halfvec` wire bytes and
	 * immutable `atlas_algorithm_execution_receipts` without persisting raw vector bytes.
	 */
	readCanonicalEg2Evidence?: {
		chunks: readonly ProvenChunkReadbackV1[];
		reader: (chunks: readonly ProvenChunkReadbackV1[]) => Promise<readonly CanonicalEg2EvidenceV1[]>;
	};
};

export const GraphTraversalStrategyV1Schema = z.enum(['bfs', 'dfs']);
export type GraphTraversalStrategyV1 = z.infer<typeof GraphTraversalStrategyV1Schema>;

export const OpenSpecSummaryContextV1Schema = z.object({
	changeId: z.string().min(1),
	taskId: z.string().min(1),
	summary: z.string().min(1),
	keywords: z.array(z.string().min(1)).max(64).default([]),
}).strict();
export type OpenSpecSummaryContextV1 = z.infer<typeof OpenSpecSummaryContextV1Schema>;

export const OboTaxonomyContextV1Schema = z.object({
	ontologyRevision: z.string().min(1),
	conceptIds: z.array(z.string().min(1)).max(32).default([]),
	domainLabels: z.array(z.string().min(1)).max(32).default([]),
}).strict();
export type OboTaxonomyContextV1 = z.infer<typeof OboTaxonomyContextV1Schema>;

export const AgenticPatchRecommendationRequestV1Schema = z.object({
	workspaceRevision: z.string().regex(SHA256_REV_RE),
	query: z.string().min(1).max(4096),
	representationId: z.enum(['semantic_768', 'eg2_768']),
	symbolQueries: z.array(z.string().min(1)).max(16).default([]),
	traversalStrategy: GraphTraversalStrategyV1Schema.default('bfs'),
	maxHops: z.union([z.literal(1), z.literal(2)]).default(2),
	openspecSummary: OpenSpecSummaryContextV1Schema.optional(),
	oboTaxonomy: OboTaxonomyContextV1Schema.optional(),
	okfCorpusKeywords: z.array(z.string().min(1)).max(64).default([]),
	/** Server-resolved bindings from the authenticated task/workspace scope; never copied from request JSON. */
	admittedSourceBindings: z.array(z.object({
		sourceRef: z.string().min(1),
		sourceRevision: z.string().regex(SHA256_REV_RE),
	}).strict()).min(1).max(256),
	tokenBudget: z.number().int().positive().max(32768).default(2048),
	maxVerifiedSpans: z.number().int().min(1).max(8).default(3),
	spanByteLength: z.number().int().min(64).max(8192).default(1024),
}).strict();

export type AgenticPatchRecommendationRequestV1 = z.infer<
	typeof AgenticPatchRecommendationRequestV1Schema
>;

export interface BoundedGraphNodeVisitV1 {
	nodeId: string;
	depth: number;
	path: string[];
	relations: string[];
	strategy: GraphTraversalStrategyV1;
}

export interface RankedPatchCandidateV1 {
	candidateOrdinal: number;
	canonicalId: string;
	candidateSnapshotRevision: string;
	ordinalMapChecksum: string;
	sourceRef: string;
	searchRuntimeRank: number;
	rrfScore: number;
	keywordOverlapScore: number;
	combinedAdvisoryScore: number;
	lanes: Array<SearchRuntimeLaneNameV1 | 'postgres_fts' | 'ast_lexical' | 'symbol'>;
	matchedSymbols: string[];
	/** Advisory registry IDs; these do not establish canonical feature or task identity. */
	matchedSymbolIds: string[];
	matchedKeywords: string[];
	matchedOboConceptIds: string[];
	graphReachable: boolean;
	graphDepth: number | null;
	mandatoryEvidence: boolean;
}

export interface CanonicalEg2EvidenceSummaryV1 {
	chunkRowId: string;
	packetKey: string;
	sourceRef: string;
	sourceRevision: string;
	workspaceRevision: string;
	representationRevision: string;
	modelId: 'google/embeddinggemma-2';
	vectorSha256: string;
	executionReceiptSha256: string;
	receiptVerified: true;
}

export interface AgenticPatchRecommendationResultV1 {
	schema: typeof AGENTIC_PATCH_RECOMMENDATION_SCHEMA_V1;
	taskId: string;
	workspaceRevision: string;
	representationId: IsolatedRepresentationFamilyV1;
	landingArea: { label: CodebaseLandingAreaV1; isGold: boolean };
	rankerKeywords: string[];
	oboOntologyRevision: string | null;
	openspecChangeId: string | null;
	traversalStrategy: GraphTraversalStrategyV1;
	rankedCandidates: RankedPatchCandidateV1[];
	rrfProvenance: {
		qualifiedLanes: Array<SearchRuntimeLaneNameV1 | 'postgres_fts'>;
		advisoryOnlySignals: Array<'ast_lexical' | 'symbol'>;
		degradedLanes: string[];
	};
	rejectedUnauthorizedRefs: string[];
	rejectedStaleSourceRefs: string[];
	rejectedInvalidSpanRefs: string[];
	graphCandidates: BoundedGraphNodeVisitV1[];
	hypergraphAdvisory: HypergraphRetrievalResultV1 | null;
	canonicalEg2Evidence: CanonicalEg2EvidenceSummaryV1[];
	packedContext: CompressionAwareContextSelectionV1<CompressionAwareContextCandidateV1>;
	verifiedSpans: Array<{
		sourceRef: string;
		workspaceRevision: string;
		sourceRevision: string;
		startByte: number;
		endByte: number;
		spanSha256: string;
		byteLength: number;
	}>;
	recommendation: {
		text: string;
		citedRefs: string[];
		citedSpans: AgenticPatchRecommendationResultV1['verifiedSpans'];
		verified: boolean;
		unsupportedRefs: string[];
	};
	canonicalAuthority: false;
	writesPerformed: false;
	hiddenStatePersisted: false;
	graphAddedRetrievalVote: false;
	envelopeChecksum: string;
}

function normalizeKeywords(groups: readonly (readonly string[] | undefined)[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const group of groups) {
		if (!group) continue;
		for (const raw of group) {
			const token = raw.trim().toLowerCase();
			if (!token || seen.has(token)) continue;
			seen.add(token);
			out.push(token);
			if (out.length >= 64) return out;
		}
	}
	return out;
}

/**
 * Deterministic bounded BFS or DFS over pre-fetched Neo4j / graph edges.
 * Enforces `maxHops <= 2`, cycle protection via visited set, and `limit` cap.
 */
export function traverseBoundedGraphEdgesV1(input: {
	seedIds: readonly string[];
	edges: readonly { fromId: string; toId: string; relation: string }[];
	strategy: GraphTraversalStrategyV1;
	maxHops: 1 | 2;
	limit: number;
}): BoundedGraphNodeVisitV1[] {
	const adjacency = new Map<string, Array<{ toId: string; relation: string }>>();
	for (const edge of input.edges) {
		const list = adjacency.get(edge.fromId) ?? [];
		list.push({ toId: edge.toId, relation: edge.relation });
		adjacency.set(edge.fromId, list);
	}
	for (const list of adjacency.values()) {
		list.sort((a, b) => a.toId.localeCompare(b.toId) || a.relation.localeCompare(b.relation));
	}

	const visited = new Set<string>(input.seedIds);
	const results: BoundedGraphNodeVisitV1[] = [];
	const maxHops = Math.min(2, Math.max(1, input.maxHops));

	interface Frame {
		nodeId: string;
		depth: number;
		path: string[];
		relations: string[];
	}

	const frontier: Frame[] = input.seedIds.map((seed) => ({
		nodeId: seed,
		depth: 0,
		path: [seed],
		relations: [],
	}));

	while (frontier.length > 0 && results.length < input.limit) {
		const current = input.strategy === 'bfs' ? frontier.shift()! : frontier.pop()!;
		if (current.depth > 0) {
			results.push({
				nodeId: current.nodeId,
				depth: current.depth,
				path: current.path,
				relations: current.relations,
				strategy: input.strategy,
			});
		}
		if (current.depth >= maxHops) continue;

		const neighbors = adjacency.get(current.nodeId) ?? [];
		const ordered = input.strategy === 'dfs' ? [...neighbors].reverse() : neighbors;
		for (const next of ordered) {
			if (visited.has(next.toId)) continue;
			visited.add(next.toId);
			frontier.push({
				nodeId: next.toId,
				depth: current.depth + 1,
				path: [...current.path, next.toId],
				relations: [...current.relations, next.relation],
			});
		}
	}

	return results;
}

function canonicalSha256(value: unknown): string {
	const json = JSON.stringify(value);
	return `sha256:${createHash('sha256').update(json, 'utf8').digest('hex')}`;
}

export async function runAgenticPatchRecommendationPipelineV1(input: {
	budget: AgenticSearchBudgetV1;
	request: AgenticPatchRecommendationRequestV1;
	deps: AgenticPatchRecommendationDepsV1;
	countTokens: (text: string) => number;
}): Promise<AgenticPatchRecommendationResultV1> {
	assertAgenticBudgetV1(input.budget);
	const req = AgenticPatchRecommendationRequestV1Schema.parse(input.request);
	const toolset = createAgenticDenseSearchToolsetV1(input.deps);
	const sourceBindingByRef = new Map(req.admittedSourceBindings.map((binding) => [binding.sourceRef, binding]));
	if (sourceBindingByRef.size !== req.admittedSourceBindings.length) {
		throw new Error('AGENTIC_SOURCE_BINDING_DUPLICATE');
	}

	// Stage 1: Gold landing area classification + OpenSpec/OBO/.okf keyword union
	const classificationText = [req.query, req.openspecSummary?.summary ?? ''].join(' ').trim();
	const landingArea = classifyCodebaseLandingAreaV1(classificationText);
	const rankerKeywords = normalizeKeywords([
		req.openspecSummary?.keywords,
		req.oboTaxonomy?.domainLabels,
		req.okfCorpusKeywords,
		landingArea.isGold ? [landingArea.label] : [],
	]);
	const oboConcepts = req.oboTaxonomy?.conceptIds ?? [];

	// Stage 2: SearchRuntime owns retrieval and fusion. AST/OBO/symbol helpers below
	// enrich its candidates but cannot create another ranked population or RRF vote.
	const symbolRecords: SymbolRegistryRecordV1[] = [];
	for (const sym of req.symbolQueries) {
		const found = await toolset.resolve_symbol(input.budget, sym);
		symbolRecords.push(...found);
	}

	const enrichedQuery = rankerKeywords.length
		? `${req.query} | keywords: ${rankerKeywords.slice(0, 12).join(', ')}`
		: req.query;

	const [astLexicalHits, rawSearchRuntimeResult] = await Promise.all([
		toolset.search_symbols(input.budget, enrichedQuery),
		input.deps.searchRuntimeFusedCandidates({
			taskId: input.budget.taskId,
			query: enrichedQuery,
			limit: input.budget.candidateLimit,
			workspaceRevision: req.workspaceRevision,
			representationId: req.representationId,
			admittedSourceBindings: req.admittedSourceBindings,
		}),
	]);
	const searchRuntimeResult = AgenticSearchRuntimeFusedResultV1Schema.parse(rawSearchRuntimeResult);

	// Deduplicate within each logical lane (one vote per logical lane)
	const laneRanks = new Map<
		number,
		{
			candidateOrdinal: number;
			canonicalId: string;
			candidateSnapshotRevision: string;
			ordinalMapChecksum: string;
			sourceRef: string;
			searchRuntimeRank: number;
			lanes: Set<SearchRuntimeLaneNameV1 | 'postgres_fts'>;
			advisoryLanes: Set<'ast_lexical' | 'symbol'>;
			evidenceSpan: { startByte: number; endByte: number };
			symbols: Set<string>;
		symbolIds: Set<string>;
			symbolConceptIds: Set<string>;
		}
	>();
	const rejectedUnauthorized = new Set<string>();
	const rejectedStaleSources = new Set<string>();
	const rejectedInvalidSpans = new Set<string>();

	const recordLaneHit = (
		sourceRef: string,
		lane: 'ast_lexical' | 'symbol',
		sourceRevision: string,
		span: { startByte: number; endByte: number },
		symbol?: string,
		symbolId?: string,
		conceptIds?: readonly string[],
	) => {
		const binding = sourceBindingByRef.get(sourceRef);
		if (!binding) {
			rejectedUnauthorized.add(sourceRef);
			return;
		}
		if (sourceRevision !== binding.sourceRevision) {
			rejectedStaleSources.add(sourceRef);
			return;
		}
		const validSpan = span &&
			Number.isSafeInteger(span.startByte) &&
			Number.isSafeInteger(span.endByte) &&
			span.startByte >= 0 &&
			span.endByte > span.startByte &&
			span.endByte - span.startByte <= req.spanByteLength;
		if (!validSpan) {
			rejectedInvalidSpans.add(sourceRef);
			return;
		}
		const entries = [...laneRanks.values()].filter((candidate) => candidate.sourceRef === sourceRef
			&& span.startByte < candidate.evidenceSpan.endByte && span.endByte > candidate.evidenceSpan.startByte);
		if (entries.length === 0) return; // supplements cannot create a candidate outside SearchRuntime.
		for (const entry of entries) {
			if (lane === 'ast_lexical') entry.advisoryLanes.add('ast_lexical');
			if (symbol) {
				entry.advisoryLanes.add('symbol');
				entry.symbols.add(symbol);
			}
			if (symbolId) entry.symbolIds.add(symbolId);
			if (conceptIds) for (const cid of conceptIds) entry.symbolConceptIds.add(cid);
		}
	};

	const searchRuntimeHitsByOrdinal = new Map<number, typeof searchRuntimeResult.hits[number]>();
	for (const hit of searchRuntimeResult.hits) {
		const binding = sourceBindingByRef.get(hit.sourceRef);
		if (!binding) {
			rejectedUnauthorized.add(hit.sourceRef);
			continue;
		}
		if (hit.sourceRevision !== binding.sourceRevision) {
			rejectedStaleSources.add(hit.sourceRef);
			continue;
		}
		if (hit.endByte - hit.startByte > req.spanByteLength) {
			rejectedInvalidSpans.add(hit.sourceRef);
			continue;
		}
		if (searchRuntimeHitsByOrdinal.has(hit.candidateOrdinal)) continue;
		searchRuntimeHitsByOrdinal.set(hit.candidateOrdinal, hit);
		laneRanks.set(hit.candidateOrdinal, {
			candidateOrdinal: hit.candidateOrdinal,
			canonicalId: hit.id,
			candidateSnapshotRevision: hit.candidateSnapshotRevision,
			ordinalMapChecksum: hit.ordinalMapChecksum,
			sourceRef: hit.sourceRef,
			searchRuntimeRank: hit.rank,
			lanes: new Set(hit.lanes),
			advisoryLanes: new Set(),
			evidenceSpan: { startByte: hit.startByte, endByte: hit.endByte },
			symbols: new Set(),
			symbolIds: new Set(),
			symbolConceptIds: new Set(),
		});
	}
	astLexicalHits.forEach((hit) => recordLaneHit(hit.sourceRef, 'ast_lexical', hit.sourceRevision, {
		startByte: hit.startByte,
		endByte: hit.endByte,
	}));
	symbolRecords.forEach((rec) =>
		recordLaneHit(rec.source_ref, 'symbol', rec.source_revision, {
			startByte: rec.start_byte,
			endByte: rec.end_byte,
		}, rec.symbol, rec.symbol_id, rec.concept_ids),
	);

	// Stage 3: Bounded Neo4j / graph BFS or DFS expansion (advisory only; no extra retrieval vote)
	const seedIds = [...new Set([...searchRuntimeHitsByOrdinal.values()].map((hit) => hit.sourceRef))]
		.slice(0, Math.min(8, input.budget.candidateLimit));
	const rawEdges =
		seedIds.length > 0 ? await toolset.expand_graph(input.budget, seedIds, req.maxHops) : [];
	const graphCandidates = traverseBoundedGraphEdgesV1({
		seedIds,
		edges: rawEdges,
		strategy: req.traversalStrategy,
		maxHops: req.maxHops,
		limit: input.budget.candidateLimit,
	});
	const graphDepthByNode = new Map<string, number>();
	for (const node of graphCandidates) {
		if (!graphDepthByNode.has(node.nodeId)) {
			graphDepthByNode.set(node.nodeId, node.depth);
		}
	}

	// Stage 4: preserve SearchRuntime's fused rank/score exactly. Local feature helpers
	// only annotate candidates and never calculate or alter another retrieval vote.
	const qualifiedRrfLanes = [...searchRuntimeResult.qualifiedLanes];
	const advisoryOnlySignals: Array<'ast_lexical' | 'symbol'> = [];
	if ([...laneRanks.values()].some((state) => state.advisoryLanes.has('ast_lexical'))) advisoryOnlySignals.push('ast_lexical');
	if ([...laneRanks.values()].some((state) => state.advisoryLanes.has('symbol'))) advisoryOnlySignals.push('symbol');
	const degradedRrfLanes = [...searchRuntimeResult.degradedLanes];

	const rankedCandidates: RankedPatchCandidateV1[] = [];
	for (const [candidateOrdinal, state] of laneRanks.entries()) {
		const searchHit = searchRuntimeHitsByOrdinal.get(candidateOrdinal);
		if (!searchHit) continue;
		const lanes: Array<SearchRuntimeLaneNameV1 | 'postgres_fts' | 'ast_lexical' | 'symbol'> = [
			...state.lanes,
			...state.advisoryLanes,
		];
		const rrfScore = searchHit.score;

		const lowerHaystack = `${state.sourceRef} ${[...state.symbols].join(' ')}`.toLowerCase();
		const matchedKeywords = rankerKeywords.filter((kw) => lowerHaystack.includes(kw));
		const matchedOboConceptIds = oboConcepts.filter((cid) => state.symbolConceptIds.has(cid));
		const keywordOverlapScore =
			rankerKeywords.length > 0 ? matchedKeywords.length / rankerKeywords.length : 0;

		// Advisory feature bonus is strictly bounded (< 0.005) so canonical RRF lane fusion stays primary
		const combinedAdvisoryScore = Number(
			(rrfScore + keywordOverlapScore * 0.004 + matchedOboConceptIds.length * 0.0005).toFixed(6),
		);
		const graphDepth = graphDepthByNode.get(state.sourceRef) ?? null;

		rankedCandidates.push({
			candidateOrdinal,
			canonicalId: searchHit.id,
			candidateSnapshotRevision: searchHit.candidateSnapshotRevision,
			ordinalMapChecksum: searchHit.ordinalMapChecksum,
			sourceRef: state.sourceRef,
			searchRuntimeRank: searchHit.rank,
			rrfScore: Number(rrfScore.toFixed(6)),
			keywordOverlapScore: Number(keywordOverlapScore.toFixed(4)),
			combinedAdvisoryScore,
			lanes,
			matchedSymbols: [...state.symbols].sort(),
			matchedSymbolIds: [...state.symbolIds].sort(),
			matchedKeywords,
			matchedOboConceptIds,
			graphReachable: graphDepth !== null,
			graphDepth,
			mandatoryEvidence: state.symbols.size > 0,
		});
	}

	rankedCandidates.sort(
		(a, b) =>
			a.searchRuntimeRank - b.searchRuntimeRank ||
			b.rrfScore - a.rrfScore ||
			a.candidateOrdinal - b.candidateOrdinal,
	);

	// Compression-aware context packing via existing owner (explicit tokenizer callback)
	const packedContext = selectCompressionAwareContextItemsV1({
		tokenBudget: req.tokenBudget,
		countTokens: input.countTokens,
		items: rankedCandidates.map((cand) => {
			const text = `${cand.sourceRef} symbols=[${cand.matchedSymbols.join(',')}] kw=[${cand.matchedKeywords.join(',')}] obo=[${cand.matchedOboConceptIds.join(',')}]`;
			return {
			id: cand.canonicalId,
				text,
				relevanceScore: cand.combinedAdvisoryScore,
				graphScore: cand.graphReachable ? 1 / (1 + (cand.graphDepth ?? 1)) : 0,
				evidenceQuality: cand.matchedOboConceptIds.length > 0 ? 1 : cand.keywordOverlapScore,
				mandatory: cand.mandatoryEvidence,
			};
		}),
	});

	// Stage 5: Verified UTF-8 span readback + grounded error-patch recommendation verification
	const topForSpans = rankedCandidates.slice(0, req.maxVerifiedSpans);
	const verifiedSpans: AgenticPatchRecommendationResultV1['verifiedSpans'] = [];
	const verifiedSpanOrdinalRevisions = new Map<number, string>();
	const spanTexts: string[] = [];
	let evidenceExceededBudget = false;
	for (const cand of topForSpans) {
		const binding = sourceBindingByRef.get(cand.sourceRef);
		const state = laneRanks.get(cand.candidateOrdinal);
		if (!binding || !state?.evidenceSpan) continue;
		const span = await toolset.read_source_span(
			input.budget,
			cand.sourceRef,
			state.evidenceSpan.startByte,
			state.evidenceSpan.endByte,
			req.workspaceRevision,
			binding.sourceRevision,
		);
		const spanByteLength = Buffer.byteLength(span.text, 'utf8');
		const observedSpanSha256 = `sha256:${createHash('sha256').update(span.text, 'utf8').digest('hex')}`;
		if (
			span.sourceRef !== cand.sourceRef ||
			span.workspaceRevision !== req.workspaceRevision ||
			span.sourceRevision !== binding.sourceRevision ||
			span.startByte !== state.evidenceSpan.startByte ||
			!Number.isSafeInteger(span.endByte) ||
			span.endByte <= span.startByte ||
			span.endByte - span.startByte > req.spanByteLength ||
			span.endByte - span.startByte !== spanByteLength ||
			!SHA256_REV_RE.test(span.spanSha256) ||
			span.spanSha256 !== observedSpanSha256
		) {
			throw new Error('AGENTIC_SOURCE_SPAN_READBACK_MISMATCH');
		}
		const spanText = `${span.sourceRef}#bytes=${span.startByte}-${span.endByte} source=${span.sourceRevision} span=${span.spanSha256}: ${span.text}`;
		const evidenceTokens = input.countTokens(JSON.stringify([...spanTexts, spanText]));
		if (!Number.isSafeInteger(evidenceTokens) || evidenceTokens < 0) {
			throw new Error('AGENTIC_EVIDENCE_TOKEN_COUNT_INVALID');
		}
		if (evidenceTokens > req.tokenBudget) {
			evidenceExceededBudget = true;
			continue;
		}
		verifiedSpans.push({
			sourceRef: span.sourceRef,
			workspaceRevision: span.workspaceRevision,
			sourceRevision: span.sourceRevision,
			startByte: span.startByte,
			endByte: span.endByte,
			spanSha256: span.spanSha256,
			byteLength: spanByteLength,
		});
		verifiedSpanOrdinalRevisions.set(cand.candidateOrdinal, span.sourceRevision);
		spanTexts.push(spanText);
	}

	const graphSourceRevision = input.deps.hypergraphRelations?.sourceRevision;
	const graphSeedCandidates = rankedCandidates.filter((candidate) =>
		Boolean(graphSourceRevision) && verifiedSpanOrdinalRevisions.get(candidate.candidateOrdinal) === graphSourceRevision
	).slice(0, 8);
	const hypergraphAdvisory =
		input.deps.hypergraphRelations?.graphRevision?.trim() && graphSeedCandidates.length > 0
			? retrieveHypergraphContextV1({
				workspaceRevision: req.workspaceRevision,
				sourceRevision: input.deps.hypergraphRelations.sourceRevision,
				graphRevision: input.deps.hypergraphRelations.graphRevision,
				queryRevision: canonicalSha256({ query: req.query, workspaceRevision: req.workspaceRevision }),
				mode: 'hybrid',
				seeds: graphSeedCandidates.map((cand) => ({
					canonicalId: cand.canonicalId,
					score: cand.rrfScore,
					source: 'semantic_768' as const,
					evidenceRef: cand.sourceRef,
				})),
				relations: input.deps.hypergraphRelations.relations,
				budget: {
					maxSeeds: 8,
					maxHops: req.maxHops,
					maxRelations: 16,
					maxEntities: 32,
					maxEvidenceRefs: 32,
				},
			})
			: null;

	const synthesized =
		spanTexts.length > 0
			? await toolset.recommend_functions(input.budget, enrichedQuery, spanTexts, {
				status: 'ADVISORY_ONLY',
				hypergraph: hypergraphAdvisory,
			})
			: { recommendation: evidenceExceededBudget ? 'NO_EVIDENCE_WITHIN_TOKEN_BUDGET' : 'NO_AUTHORIZED_CANDIDATES_FOR_PATCH', citedRefs: [] };

	const verification = verifyAgenticRecommendationRefsV1(
		synthesized.citedRefs,
		verifiedSpans.map((span) => span.sourceRef),
	);
	const citedRefSet = new Set(synthesized.citedRefs);
	const citedSpans = verifiedSpans.filter((span) => citedRefSet.has(span.sourceRef));

	const canonicalEg2Evidence: CanonicalEg2EvidenceSummaryV1[] = [];
	if (input.deps.readCanonicalEg2Evidence && input.deps.readCanonicalEg2Evidence.chunks.length > 0) {
		const requestedChunks = input.deps.readCanonicalEg2Evidence.chunks;
		if (requestedChunks.length > 8) {
			throw new Error('AGENTIC_EG2_READBACK_LIMIT_EXCEEDED');
		}
		for (const chunk of requestedChunks) {
			const binding = sourceBindingByRef.get(chunk.sourceRef);
			if (
				!binding ||
				chunk.workspaceRevision !== req.workspaceRevision ||
				chunk.sourceRevision !== binding.sourceRevision
			) {
				throw new Error('AGENTIC_EG2_READBACK_BINDING_MISMATCH');
			}
		}
		const verifiedRows = await input.deps.readCanonicalEg2Evidence.reader(requestedChunks);
		if (verifiedRows.length !== requestedChunks.length) {
			throw new Error('AGENTIC_EG2_READBACK_RECEIPT_INVALID');
		}
		const requestedByChunkRowId = new Map(requestedChunks.map((c) => [c.chunkRowId, c]));
		for (const row of verifiedRows) {
			const expected = requestedByChunkRowId.get(row.chunkRowId);
			if (
				!expected ||
				row.receiptVerified !== true ||
				row.sourceRef !== expected.sourceRef ||
				row.sourceRevision !== expected.sourceRevision ||
				row.workspaceRevision !== req.workspaceRevision ||
				!SHA256_REV_RE.test(row.vectorSha256) ||
				!SHA256_REV_RE.test(row.executionReceiptSha256)
			) {
				throw new Error('AGENTIC_EG2_READBACK_RECEIPT_INVALID');
			}
			canonicalEg2Evidence.push({
				chunkRowId: row.chunkRowId,
				packetKey: row.packetKey,
				sourceRef: row.sourceRef,
				sourceRevision: row.sourceRevision,
				workspaceRevision: row.workspaceRevision,
				representationRevision: row.representationRevision,
				modelId: row.modelId,
				vectorSha256: row.vectorSha256,
				executionReceiptSha256: row.executionReceiptSha256,
				receiptVerified: true,
			});
		}
	}

	const payload = {
		schema: AGENTIC_PATCH_RECOMMENDATION_SCHEMA_V1,
		taskId: input.budget.taskId,
		workspaceRevision: req.workspaceRevision,
		representationId: req.representationId,
		landingArea,
		rankerKeywords,
		oboOntologyRevision: req.oboTaxonomy?.ontologyRevision ?? null,
		openspecChangeId: req.openspecSummary?.changeId ?? null,
		traversalStrategy: req.traversalStrategy,
		rankedCandidates,
		rrfProvenance: {
			qualifiedLanes: qualifiedRrfLanes,
			advisoryOnlySignals,
			degradedLanes: degradedRrfLanes,
		},
		rejectedUnauthorizedRefs: [...rejectedUnauthorized].sort(),
		rejectedStaleSourceRefs: [...rejectedStaleSources].sort(),
		rejectedInvalidSpanRefs: [...rejectedInvalidSpans].sort(),
		graphCandidates,
		hypergraphAdvisory,
		canonicalEg2Evidence,
		packedContext,
		verifiedSpans,
		recommendation: {
			text: synthesized.recommendation,
			citedRefs: synthesized.citedRefs,
			citedSpans,
			verified: verification.verified,
			unsupportedRefs: verification.unsupported,
		},
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		hiddenStatePersisted: false as const,
		graphAddedRetrievalVote: false as const,
	};

	return {
		...payload,
		envelopeChecksum: canonicalSha256(payload),
	};
}
