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
 *    (`graphAddedRetrievalVote: false`) and never invent identity or bypass `admittedSourceRefs`.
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
import {
	assertAgenticBudgetV1,
	createAgenticDenseSearchToolsetV1,
	type AgenticDenseSearchDepsV1,
	type AgenticSearchBudgetV1,
	type SymbolRegistryRecordV1,
} from './agentic-dense-search-helpers-v1.js';
import {
	computeFourLaneRrfV1,
	type SearchRuntimeLaneNameV1,
} from './four-lane-weight-renormalizer-v1.js';

export const AGENTIC_PATCH_RECOMMENDATION_SCHEMA_V1 =
	'atlas.agentic-patch-recommendation.v1' as const;

const SHA256_REV_RE = /^sha256:[a-f0-9]{64}$/;
const RRF_K = 60;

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
	admittedSourceRefs: z.array(z.string().min(1)).min(1).max(256),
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
	sourceRef: string;
	rrfScore: number;
	keywordOverlapScore: number;
	combinedAdvisoryScore: number;
	lanes: Array<'dense' | 'ast_lexical' | 'symbol'>;
	matchedSymbols: string[];
	matchedKeywords: string[];
	matchedOboConceptIds: string[];
	graphReachable: boolean;
	graphDepth: number | null;
	mandatoryEvidence: boolean;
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
		qualifiedLanes: SearchRuntimeLaneNameV1[];
		advisoryOnlySignals: Array<'ast_lexical' | 'symbol'>;
		degradedLanes: string[];
	};
	rejectedUnauthorizedRefs: string[];
	graphCandidates: BoundedGraphNodeVisitV1[];
	packedContext: CompressionAwareContextSelectionV1<CompressionAwareContextCandidateV1>;
	verifiedSpans: Array<{ sourceRef: string; sha256: string; byteLength: number }>;
	recommendation: {
		text: string;
		citedRefs: string[];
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
	deps: AgenticDenseSearchDepsV1;
	countTokens: (text: string) => number;
}): Promise<AgenticPatchRecommendationResultV1> {
	assertAgenticBudgetV1(input.budget);
	const req = AgenticPatchRecommendationRequestV1Schema.parse(input.request);
	const toolset = createAgenticDenseSearchToolsetV1(input.deps);
	const admittedSet = new Set(req.admittedSourceRefs);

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

	// Stage 2: AST symbol lookup + AST lexical + isolated EG2 dense retrieval
	const symbolRecords: SymbolRegistryRecordV1[] = [];
	for (const sym of req.symbolQueries) {
		const found = await toolset.resolve_symbol(input.budget, sym);
		symbolRecords.push(...found);
	}

	const enrichedQuery = rankerKeywords.length
		? `${req.query} | keywords: ${rankerKeywords.slice(0, 12).join(', ')}`
		: req.query;

	const [astLexicalHits, denseHits] = await Promise.all([
		toolset.search_symbols(input.budget, enrichedQuery),
		toolset.search_dense(input.budget, enrichedQuery, req.representationId),
	]);

	// Deduplicate within each logical lane (one vote per logical lane)
	const laneRanks = new Map<
		string,
		{
			denseRank?: number;
			astRank?: number;
			symbolRank?: number;
			symbols: Set<string>;
			symbolConceptIds: Set<string>;
		}
	>();
	const rejectedUnauthorized = new Set<string>();

	const recordLaneHit = (
		sourceRef: string,
		lane: 'dense' | 'ast_lexical' | 'symbol',
		rank: number,
		symbol?: string,
		conceptIds?: readonly string[],
	) => {
		if (!admittedSet.has(sourceRef)) {
			rejectedUnauthorized.add(sourceRef);
			return;
		}
		let entry = laneRanks.get(sourceRef);
		if (!entry) {
			entry = { symbols: new Set(), symbolConceptIds: new Set() };
			laneRanks.set(sourceRef, entry);
		}
		if (lane === 'dense' && entry.denseRank === undefined) entry.denseRank = rank;
		if (lane === 'ast_lexical' && entry.astRank === undefined) entry.astRank = rank;
		if (lane === 'symbol' && entry.symbolRank === undefined) entry.symbolRank = rank;
		if (symbol) entry.symbols.add(symbol);
		if (conceptIds) {
			for (const cid of conceptIds) entry.symbolConceptIds.add(cid);
		}
	};

	denseHits.forEach((hit, idx) => recordLaneHit(hit.sourceRef, 'dense', idx + 1));
	astLexicalHits.forEach((hit, idx) => recordLaneHit(hit.sourceRef, 'ast_lexical', idx + 1));
	symbolRecords.forEach((rec, idx) =>
		recordLaneHit(rec.source_ref, 'symbol', idx + 1, rec.symbol, rec.concept_ids),
	);

	// Stage 3: Bounded Neo4j / graph BFS or DFS expansion (advisory only; no extra retrieval vote)
	const seedIds = [...laneRanks.keys()].slice(0, Math.min(8, input.budget.candidateLimit));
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

	// Stage 4: Single-owner 4-lane RRF fusion (only verified scorer provenance maps to canonical lanes).
	// `search_dense` is bound to `IsolatedRepresentationFamilyV1` ('semantic_768' | 'eg2_768') -> `rankEg2`.
	// `search_symbols` (`searchLexicalAst`) and `resolve_symbol` (`lookupSymbol`) are NOT PG18 BM25,
	// ONNX BM42, or AST-vector scorers, so they remain strictly advisory and never fabricate lane votes.
	const rrfByCandidate = new Map<string, number>();
	const qualifiedRrfLanes: SearchRuntimeLaneNameV1[] = [];
	const advisoryOnlySignals: Array<'ast_lexical' | 'symbol'> = [];
	let degradedRrfLanes: string[] = ['bm25', 'bm42', 'eg2', 'ast_vec'];
	if (laneRanks.size > 0) {
		const hasDense = [...laneRanks.values()].some((s) => s.denseRank !== undefined);
		const hasAstLexical = [...laneRanks.values()].some((s) => s.astRank !== undefined);
		const hasSymbolLookup = [...laneRanks.values()].some((s) => s.symbolRank !== undefined);
		if (hasDense) qualifiedRrfLanes.push('eg2');
		if (hasAstLexical) advisoryOnlySignals.push('ast_lexical');
		if (hasSymbolLookup) advisoryOnlySignals.push('symbol');

		const rrfInputs = [...laneRanks.entries()].map(([sourceRef, s]) => ({
			sourceRef,
			rankBm25: null,
			rankBm42: null,
			rankEg2: s.denseRank ?? null,
			rankAstVec: null,
		}));
		const rrfResult = computeFourLaneRrfV1(
			rrfInputs,
			{
				bm25Admitted: false,
				bm42Admitted: false,
				eg2Admitted: hasDense,
				astVecAdmitted: false,
			},
			{ rrfK: RRF_K, topK: Math.min(20, Math.max(1, rrfInputs.length)) },
		);
		degradedRrfLanes = rrfResult.degradedSignals.filter(
			(s) => s === 'bm25' || s === 'bm42' || s === 'eg2' || s === 'ast_vec',
		);
		if (rrfResult.status === 'QUALIFIED') {
			for (const row of rrfResult.rankedCandidates) {
				rrfByCandidate.set(row.sourceRef, row.rrfScore);
			}
		}
	}

	const rankedCandidates: RankedPatchCandidateV1[] = [];
	for (const [sourceRef, state] of laneRanks.entries()) {
		const lanes: Array<'dense' | 'ast_lexical' | 'symbol'> = [];
		if (state.denseRank !== undefined) lanes.push('dense');
		if (state.astRank !== undefined) lanes.push('ast_lexical');
		if (state.symbolRank !== undefined) lanes.push('symbol');
		const rrfScore = rrfByCandidate.get(sourceRef) ?? 0;

		const lowerHaystack = `${sourceRef} ${[...state.symbols].join(' ')}`.toLowerCase();
		const matchedKeywords = rankerKeywords.filter((kw) => lowerHaystack.includes(kw));
		const matchedOboConceptIds = oboConcepts.filter((cid) => state.symbolConceptIds.has(cid));
		const keywordOverlapScore =
			rankerKeywords.length > 0 ? matchedKeywords.length / rankerKeywords.length : 0;

		// Advisory feature bonus is strictly bounded (< 0.005) so canonical RRF lane fusion stays primary
		const combinedAdvisoryScore = Number(
			(rrfScore + keywordOverlapScore * 0.004 + matchedOboConceptIds.length * 0.0005).toFixed(6),
		);
		const graphDepth = graphDepthByNode.get(sourceRef) ?? null;

		rankedCandidates.push({
			sourceRef,
			rrfScore: Number(rrfScore.toFixed(6)),
			keywordOverlapScore: Number(keywordOverlapScore.toFixed(4)),
			combinedAdvisoryScore,
			lanes,
			matchedSymbols: [...state.symbols].sort(),
			matchedKeywords,
			matchedOboConceptIds,
			graphReachable: graphDepth !== null,
			graphDepth,
			mandatoryEvidence: state.symbolRank !== undefined,
		});
	}

	rankedCandidates.sort(
		(a, b) =>
			b.combinedAdvisoryScore - a.combinedAdvisoryScore ||
			b.rrfScore - a.rrfScore ||
			a.sourceRef.localeCompare(b.sourceRef),
	);

	// Compression-aware context packing via existing owner (explicit tokenizer callback)
	const packedContext = selectCompressionAwareContextItemsV1({
		tokenBudget: req.tokenBudget,
		countTokens: input.countTokens,
		items: rankedCandidates.map((cand) => {
			const text = `${cand.sourceRef} symbols=[${cand.matchedSymbols.join(',')}] kw=[${cand.matchedKeywords.join(',')}] obo=[${cand.matchedOboConceptIds.join(',')}]`;
			return {
				id: cand.sourceRef,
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
	const verifiedSpans: Array<{ sourceRef: string; sha256: string; byteLength: number }> = [];
	const spanTexts: string[] = [];
	for (const cand of topForSpans) {
		const span = await toolset.read_source_span(
			input.budget,
			cand.sourceRef,
			0,
			req.spanByteLength,
		);
		verifiedSpans.push({
			sourceRef: span.sourceRef,
			sha256: span.sha256,
			byteLength: Buffer.byteLength(span.text, 'utf8'),
		});
		spanTexts.push(`${span.sourceRef}: ${span.text}`);
	}

	const synthesized =
		spanTexts.length > 0
			? await toolset.recommend_functions(input.budget, enrichedQuery, spanTexts)
			: { recommendation: 'NO_AUTHORIZED_CANDIDATES_FOR_PATCH', citedRefs: [] };

	const verification = toolset.verify_recommendation(
		input.budget,
		synthesized.citedRefs,
		req.admittedSourceRefs,
	);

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
		graphCandidates,
		packedContext,
		verifiedSpans,
		recommendation: {
			text: synthesized.recommendation,
			citedRefs: synthesized.citedRefs,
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
