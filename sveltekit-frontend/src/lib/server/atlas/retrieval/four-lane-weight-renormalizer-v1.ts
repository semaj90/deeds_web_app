/**
 * SearchRuntime 4-Lane Retrieval Weight Re-Normalizer & P0 Gate Tracker (v1).
 *
 * Aligns strictly with `.okf/manifest.yaml` & `.okf/indexes/feature-intelligence.yaml`:
 *   - `bm25` (PG18 _fts GIN / BM25): 0.50 votes
 *   - `bm42` (CPU ONNX sparse):      0.50 votes
 *   - `eg2`  (semantic_768 / MRL):   1.00 votes
 *   - `ast_vec` (AST symbol sparse): 1.00 votes
 *
 * Architectural invariant:
 *   - KAG, PageRank, OBO taxonomy, and KMeans are downstream recommendation
 *     features (`graphAddedRetrievalVote: false`); they never alter SearchRuntime
 *     RRF percentages.
 *   - If all 4 retrieval lanes are unqualified (`activeRawVoteSum === 0`), returns
 *     `status: 'BLOCKED_NO_QUALIFIED_LANES'` rather than dividing by zero.
 */

export const FOUR_LANE_RENORMALIZER_SCHEMA_V1 =
	'atlas.four-lane-weight-renormalizer.v1' as const;

export const BASE_FOUR_LANE_VOTES_V1 = Object.freeze({
	bm25: 0.5,
	bm42: 0.5,
	eg2: 1.0,
	ast_vec: 1.0,
} as const);

export type SearchRuntimeLaneNameV1 = keyof typeof BASE_FOUR_LANE_VOTES_V1;

export interface FourLaneAdmissionStateV1 {
	bm25Admitted: boolean;
	bm42Admitted: boolean;
	eg2Admitted: boolean;
	astVecAdmitted: boolean;
	graphSnapshotAdmitted?: boolean;
	oboTaxonomyAdmitted?: boolean;
}

export interface FourLaneCandidateRankInputV1 {
	sourceRef: string;
	rankBm25?: number | null;
	rankBm42?: number | null;
	rankEg2?: number | null;
	rankAstVec?: number | null;
}

export interface RankedFourLaneCandidateV1 {
	sourceRef: string;
	rrfScore: number;
	recommendationSharePct: number;
	qualifiedLanes: SearchRuntimeLaneNameV1[];
}

export interface FourLaneRenormalizationResultV1 {
	schema: typeof FOUR_LANE_RENORMALIZER_SCHEMA_V1;
	status: 'QUALIFIED' | 'BLOCKED_NO_QUALIFIED_LANES' | 'BLOCKED_INVALID_INPUT';
	error: string | null;
	effectiveWeights: Record<SearchRuntimeLaneNameV1, number>;
	activeLaneCount: number;
	totalLanes: 4;
	activeRawVoteSum: number;
	degradedSignals: string[];
	topContributingLane: { lane: SearchRuntimeLaneNameV1; normalizedWeightPct: number } | null;
	rankedCandidates: RankedFourLaneCandidateV1[];
	graphAddedRetrievalVote: false;
	canonicalAuthority: false;
	writesPerformed: false;
}

function isValidRank(r: unknown): r is number {
	return typeof r === 'number' && Number.isInteger(r) && r >= 1;
}

export function computeFourLaneRrfV1(
	candidates: readonly FourLaneCandidateRankInputV1[],
	admission: FourLaneAdmissionStateV1,
	options: { rrfK?: number; topK?: number } = {},
): FourLaneRenormalizationResultV1 {
	const rrfK = options.rrfK ?? 60;
	const requestedTopK = options.topK ?? 4;
	if (!Number.isFinite(rrfK) || rrfK < 0 || !Number.isInteger(requestedTopK) || requestedTopK < 1 || requestedTopK > 20) {
		return {
			schema: FOUR_LANE_RENORMALIZER_SCHEMA_V1,
			status: 'BLOCKED_INVALID_INPUT',
			error: 'INVALID_RRF_OPTIONS',
			effectiveWeights: { bm25: 0, bm42: 0, eg2: 0, ast_vec: 0 },
			activeLaneCount: 0,
			totalLanes: 4,
			activeRawVoteSum: 0,
			degradedSignals: ['invalid_options'],
			topContributingLane: null,
			rankedCandidates: [],
			graphAddedRetrievalVote: false,
			canonicalAuthority: false,
			writesPerformed: false,
		};
	}
	const topK = requestedTopK;

	const degradedSignals: string[] = [];
	if (!admission.bm25Admitted) degradedSignals.push('bm25');
	if (!admission.bm42Admitted) degradedSignals.push('bm42');
	if (!admission.eg2Admitted) degradedSignals.push('eg2');
	if (!admission.astVecAdmitted) degradedSignals.push('ast_vec');
	if (!admission.graphSnapshotAdmitted) degradedSignals.push('graph_snapshot');
	if (!admission.oboTaxonomyAdmitted) degradedSignals.push('obo_taxonomy');

	const activeVotes: Record<SearchRuntimeLaneNameV1, number> = {
		bm25: admission.bm25Admitted ? BASE_FOUR_LANE_VOTES_V1.bm25 : 0,
		bm42: admission.bm42Admitted ? BASE_FOUR_LANE_VOTES_V1.bm42 : 0,
		eg2: admission.eg2Admitted ? BASE_FOUR_LANE_VOTES_V1.eg2 : 0,
		ast_vec: admission.astVecAdmitted ? BASE_FOUR_LANE_VOTES_V1.ast_vec : 0,
	};

	const activeRawVoteSum = Object.values(activeVotes).reduce((s, v) => s + v, 0);
	if (activeRawVoteSum <= 0) {
		return {
			schema: FOUR_LANE_RENORMALIZER_SCHEMA_V1,
			status: 'BLOCKED_NO_QUALIFIED_LANES',
			error: 'ALL_FOUR_LANES_UNQUALIFIED',
			effectiveWeights: { bm25: 0, bm42: 0, eg2: 0, ast_vec: 0 },
			activeLaneCount: 0,
			totalLanes: 4,
			activeRawVoteSum: 0,
			degradedSignals,
			topContributingLane: null,
			rankedCandidates: [],
			graphAddedRetrievalVote: false,
			canonicalAuthority: false,
			writesPerformed: false,
		};
	}

	const effectiveWeights: Record<SearchRuntimeLaneNameV1, number> = {
		bm25: Number((activeVotes.bm25 / activeRawVoteSum).toFixed(6)),
		bm42: Number((activeVotes.bm42 / activeRawVoteSum).toFixed(6)),
		eg2: Number((activeVotes.eg2 / activeRawVoteSum).toFixed(6)),
		ast_vec: Number((activeVotes.ast_vec / activeRawVoteSum).toFixed(6)),
	};

	const activeEntries = (Object.entries(effectiveWeights) as Array<[SearchRuntimeLaneNameV1, number]>)
		.filter(([, w]) => w > 0)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

	const seenRefs = new Set<string>();
	for (const c of candidates) {
		if (!c.sourceRef || !c.sourceRef.trim()) {
			return {
				schema: FOUR_LANE_RENORMALIZER_SCHEMA_V1,
				status: 'BLOCKED_INVALID_INPUT',
				error: 'EMPTY_SOURCE_REF',
				effectiveWeights,
				activeLaneCount: activeEntries.length,
				totalLanes: 4,
				activeRawVoteSum: Number(activeRawVoteSum.toFixed(2)),
				degradedSignals,
				topContributingLane: {
					lane: activeEntries[0]![0],
					normalizedWeightPct: Number((activeEntries[0]![1] * 100).toFixed(1)),
				},
				rankedCandidates: [],
				graphAddedRetrievalVote: false,
				canonicalAuthority: false,
				writesPerformed: false,
			};
		}
		if (seenRefs.has(c.sourceRef)) {
			return {
				schema: FOUR_LANE_RENORMALIZER_SCHEMA_V1,
				status: 'BLOCKED_INVALID_INPUT',
				error: `DUPLICATE_CANDIDATE:${c.sourceRef}`,
				effectiveWeights,
				activeLaneCount: activeEntries.length,
				totalLanes: 4,
				activeRawVoteSum: Number(activeRawVoteSum.toFixed(2)),
				degradedSignals,
				topContributingLane: {
					lane: activeEntries[0]![0],
					normalizedWeightPct: Number((activeEntries[0]![1] * 100).toFixed(1)),
				},
				rankedCandidates: [],
				graphAddedRetrievalVote: false,
				canonicalAuthority: false,
				writesPerformed: false,
			};
		}
		seenRefs.add(c.sourceRef);
		for (const rankVal of [c.rankBm25, c.rankBm42, c.rankEg2, c.rankAstVec]) {
			if (rankVal !== undefined && rankVal !== null && !isValidRank(rankVal)) {
				return {
					schema: FOUR_LANE_RENORMALIZER_SCHEMA_V1,
					status: 'BLOCKED_INVALID_INPUT',
					error: `MALFORMED_RANK:${String(rankVal)}`,
					effectiveWeights,
					activeLaneCount: activeEntries.length,
					totalLanes: 4,
					activeRawVoteSum: Number(activeRawVoteSum.toFixed(2)),
					degradedSignals,
					topContributingLane: {
						lane: activeEntries[0]![0],
						normalizedWeightPct: Number((activeEntries[0]![1] * 100).toFixed(1)),
					},
					rankedCandidates: [],
					graphAddedRetrievalVote: false,
					canonicalAuthority: false,
					writesPerformed: false,
				};
			}
		}
	}

	const scored: RankedFourLaneCandidateV1[] = candidates
		.map((c) => {
			let rrfScore = 0;
			const qualifiedLanes: SearchRuntimeLaneNameV1[] = [];
			if (admission.bm25Admitted && isValidRank(c.rankBm25)) {
				rrfScore += effectiveWeights.bm25 / (rrfK + c.rankBm25);
				qualifiedLanes.push('bm25');
			}
			if (admission.bm42Admitted && isValidRank(c.rankBm42)) {
				rrfScore += effectiveWeights.bm42 / (rrfK + c.rankBm42);
				qualifiedLanes.push('bm42');
			}
			if (admission.eg2Admitted && isValidRank(c.rankEg2)) {
				rrfScore += effectiveWeights.eg2 / (rrfK + c.rankEg2);
				qualifiedLanes.push('eg2');
			}
			if (admission.astVecAdmitted && isValidRank(c.rankAstVec)) {
				rrfScore += effectiveWeights.ast_vec / (rrfK + c.rankAstVec);
				qualifiedLanes.push('ast_vec');
			}
			return {
				sourceRef: c.sourceRef,
				rrfScore: Number(rrfScore.toFixed(8)),
				recommendationSharePct: 0,
				qualifiedLanes,
			};
		})
		.sort((a, b) => b.rrfScore - a.rrfScore || a.sourceRef.localeCompare(b.sourceRef))
		.slice(0, topK);

	const denom = scored.reduce((s, item) => s + item.rrfScore, 0);
	for (const item of scored) {
		item.recommendationSharePct =
			denom > 0 ? Number(((item.rrfScore / denom) * 100).toFixed(1)) : 0;
	}

	return {
		schema: FOUR_LANE_RENORMALIZER_SCHEMA_V1,
		status: 'QUALIFIED',
		error: null,
		effectiveWeights,
		activeLaneCount: activeEntries.length,
		totalLanes: 4,
		activeRawVoteSum: Number(activeRawVoteSum.toFixed(2)),
		degradedSignals,
		topContributingLane: {
			lane: activeEntries[0]![0],
			normalizedWeightPct: Number((activeEntries[0]![1] * 100).toFixed(1)),
		},
		rankedCandidates: scored,
		graphAddedRetrievalVote: false,
		canonicalAuthority: false,
		writesPerformed: false,
	};
}

export interface P0GateStageV1 {
	id: 'P0-1' | 'P0-2' | 'P0-3' | 'P0-4';
	task: string;
	owner: string;
	status: 'PROVEN' | 'WIRED' | 'GATED';
}

export function getP0MetadataAdmissionChecklistV1(input: {
	grantDdlApplied: boolean;
	snapshotAdmitted: boolean;
	doctabGap02WritersVerified: boolean;
	kmeansCohortBuilderVerified: boolean;
}): P0GateStageV1[] {
	return [
		{
			id: 'P0-1',
			task: 'PG18 Schema Inspection & DDL Grant',
			owner: 'drizzle/manual/20261202_actor_workspace_grants_evidence_read_scope.sql',
			status: input.grantDdlApplied ? 'PROVEN' : 'WIRED',
		},
		{
			id: 'P0-2',
			task: 'Tournament Preflight & Admission Write',
			owner: 'scripts/atlas/audit-workspace-revision-tournament-source-authority-v1.mts',
			status: input.snapshotAdmitted ? 'PROVEN' : 'GATED',
		},
		{
			id: 'P0-3',
			task: 'DOCTAB-GAP-02 PG18 Tuple & Receipt Writers',
			owner: 'sveltekit-frontend/src/lib/server/atlas/ontology-linked-tuple-postgres.ts',
			status: input.doctabGap02WritersVerified ? 'PROVEN' : 'GATED',
		},
		{
			id: 'P0-4',
			task: 'Task-to-KMeans Cohort Builder',
			owner: 'sveltekit-frontend/src/lib/server/atlas/agentic/kmeans-batch-cohort-planner-v1.ts',
			status: input.kmeansCohortBuilderVerified ? 'PROVEN' : 'WIRED',
		},
	];
}
