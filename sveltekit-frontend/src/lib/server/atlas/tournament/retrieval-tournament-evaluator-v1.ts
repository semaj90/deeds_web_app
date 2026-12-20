/**
 * retrieval-tournament-evaluator-v1.ts
 *
 * Parent Atlas: Unified Binary Retrieval, GraphRAG, and AI Tournament Architecture.
 * Implements the 5-Competitor "Street Fighter / SNES" evaluation framework:
 *
 *   - Fighter A: PostgreSQL 18 Lexical + GIN/B-tree Prefilter
 *   - Fighter B: Canonical Dense Vector (Qdrant / pgvector 768-D)
 *   - Fighter C: Aligned Bitset + Hardware AVX2 POPCNT Hamming Scan
 *   - Fighter D: GraphRAG Traversal (CSR BFS cursor + PageRank / PPR)
 *   - Fighter E: SearchRuntime Production Hybrid (Dual-Lane + Bounded Min-Heap Top-K + RRF Fusion)
 *
 * Deterministic FSM:
 *   REGISTERED -> VALIDATED -> CPU_VS_CPU -> EVALUATED -> SHADOW_CHALLENGER -> HUMAN_REVIEW
 *
 * Invariants:
 *   - writesPerformed: false
 *   - canonicalStoreMutated: false
 *   - Strict immutable SHA-256 receipt generation
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assessCandidateFeatureCoverageV1, materializeCandidateFeatureColumnar } from '../features/candidate-feature-columnar-v1.js';
import { type CandidateFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
import { verifyQueryFingerprintV1, type QueryFingerprintV1 } from '../agentic-file-compiler/query-fingerprint-v1.js';

export const RETRIEVAL_TOURNAMENT_RECEIPT_SCHEMA = 'atlas.retrieval-tournament-receipt.v1' as const;

export const FighterIdSchema = z.enum([
  'fighter_a_pg_lexical',
  'fighter_b_dense_vector',
  'fighter_c_avx2_hamming',
  'fighter_d_graphrag_csr',
  'fighter_e_hybrid_rrf',
]);
export type FighterId = z.infer<typeof FighterIdSchema>;

export const TournamentFsmStateSchema = z.enum([
  'REGISTERED',
  'VALIDATED',
  'CPU_VS_CPU',
  'EVALUATED',
  'SHADOW_CHALLENGER',
  'HUMAN_REVIEW',
  'PROMOTED',
  'REJECTED',
]);
export type TournamentFsmState = z.infer<typeof TournamentFsmStateSchema>;

export const CompetitorClassSchema = z.enum([
  'LEXICAL_BTREE',
  'DENSE_VECTOR',
  'AVX2_HAMMING',
  'GRAPHRAG_CSR',
  'HYBRID_RRF',
]);
export type CompetitorClass = z.infer<typeof CompetitorClassSchema>;

export const HardwareRequirementSchema = z.enum(['CPU', 'SIMD_AVX2', 'GPU_OPTIONAL']);
export type HardwareRequirement = z.infer<typeof HardwareRequirementSchema>;

export const CompetitorProfileSchema = z
  .object({
    id: FighterIdSchema,
    name: z.string().min(1),
    fighterClass: CompetitorClassSchema,
    hardwareRequirement: HardwareRequirementSchema,
    description: z.string().min(1),
    laneWeight: z.number().nonnegative().default(1.0),
  })
  .strict();
export type CompetitorProfile = z.infer<typeof CompetitorProfileSchema>;

export const RetrievalBenchmarkQuerySchema = z
  .object({
    queryId: z.string().min(1),
    queryText: z.string().min(1),
    domain: z.string().min(1),
    groundTruthCandidateIds: z.array(z.string().min(1)),
    /** No-answer queries require an explicit independent answerability label. */
    shouldAbstain: z.boolean().optional(),
    relevanceGrades: z.record(z.string(), z.number().int().min(0).max(3)).optional(),
  })
  .strict().refine((q) => q.groundTruthCandidateIds.length > 0 || q.shouldAbstain === true,
    'EMPTY_GROUND_TRUTH_REQUIRES_ABSTENTION_LABEL');
export type RetrievalBenchmarkQuery = z.infer<typeof RetrievalBenchmarkQuerySchema>;

export const CompetitorQueryResultSchema = z
  .object({
    queryId: z.string().min(1),
    retrievedCandidateIds: z.array(z.string()),
    scores: z.array(z.number()),
    latencyMs: z.number().nonnegative(),
    memoryBytesEstimate: z.number().int().nonnegative(),
  })
  .strict();
export type CompetitorQueryResult = z.infer<typeof CompetitorQueryResultSchema>;

export const CompetitorBenchmarkMetricsSchema = z
  .object({
    fighterId: FighterIdSchema,
    recallAt10: z.number().min(0).max(1),
    ndcgAt10: z.number().min(0).max(1),
    p95LatencyMs: z.number().nonnegative(),
    avgLatencyMs: z.number().nonnegative(),
    peakMemoryBytes: z.number().int().nonnegative(),
    compositeScore: z.number().finite(),
    passedSla: z.boolean(),
  })
  .strict();
export type CompetitorBenchmarkMetrics = z.infer<typeof CompetitorBenchmarkMetricsSchema>;

const TournamentEvaluationDetailsV1Schema = z.object({
  fighterId: FighterIdSchema,
  answerableQueryCount: z.number().int().nonnegative(),
  abstentionQueryCount: z.number().int().nonnegative(),
  judgedHitCount: z.number().int().nonnegative(),
  unjudgedHitCount: z.number().int().nonnegative(),
  meanReciprocalRankAt10: z.number().min(0).max(1).nullable(),
  meanAveragePrecisionAt10: z.number().min(0).max(1).nullable(),
  meanPrecisionAt10: z.number().min(0).max(1).nullable(),
  latencyP50Ms: z.number().nonnegative(),
  latencyP95Ms: z.number().nonnegative(),
  latencyP99Ms: z.number().nonnegative(),
  peakMemoryBytesEstimate: z.number().int().nonnegative(),
}).strict();

export const MatchupResultSchema = z
  .object({
    fighterA: FighterIdSchema,
    fighterB: FighterIdSchema,
    winnerId: FighterIdSchema,
    scoreDiff: z.number().finite(),
    reasoning: z.string(),
  })
  .strict();
export type MatchupResult = z.infer<typeof MatchupResultSchema>;

export const RetrievalTournamentReceiptV1Schema = z
  .object({
    schema: z.literal(RETRIEVAL_TOURNAMENT_RECEIPT_SCHEMA),
    tournamentId: z.string().min(1),
    receiptChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    workspaceRevision: z.string().min(1),
    fsmFinalState: TournamentFsmStateSchema,
    fsmHistory: z.array(
      z.object({
        from: TournamentFsmStateSchema,
        to: TournamentFsmStateSchema,
        timestamp: z.string().datetime(),
      })
    ),
    competitors: z.array(CompetitorProfileSchema).min(2),
    metrics: z.array(CompetitorBenchmarkMetricsSchema).min(2),
    matchups: z.array(MatchupResultSchema),
    winnerFighterId: FighterIdSchema,
    winnerMetrics: CompetitorBenchmarkMetricsSchema,
    slaTargetMs: z.number().positive(),
    canPromote: z.boolean(),
    featureCoverage: z.array(z.object({ fighterId: FighterIdSchema, eligible: z.boolean(),
      minimum: z.number().min(0).max(1), rowCount: z.number().int().nonnegative(),
      minimumObserved: z.number().min(0).max(1).nullable() }).strict()).optional(),
    evaluationDetails: z.array(TournamentEvaluationDetailsV1Schema).optional(),
    reviewStatus: z.enum(['PENDING_APPROVAL', 'APPROVED', 'REJECTED']),
    reviewedBy: z.string().nullable(),
    writesPerformed: z.literal(false),
    canonicalStoreMutated: z.literal(false),
  })
  .strict();
export type RetrievalTournamentReceiptV1 = z.infer<typeof RetrievalTournamentReceiptV1Schema>;

export const STANDARD_FIGHTERS: readonly CompetitorProfile[] = [
  {
    id: 'fighter_a_pg_lexical',
    name: 'PostgreSQL 18 Lexical + GIN/B-tree',
    fighterClass: 'LEXICAL_BTREE',
    hardwareRequirement: 'CPU',
    description: 'PostgreSQL 18 canonical GIN tsvector and B-tree prefilter lane',
    laneWeight: 1.0,
  },
  {
    id: 'fighter_b_dense_vector',
    name: 'Canonical Dense Vector (Qdrant 768-D)',
    fighterClass: 'DENSE_VECTOR',
    hardwareRequirement: 'CPU',
    description: 'Canonical semantic_768 EmbeddingGemma vector projection',
    laneWeight: 1.2,
  },
  {
    id: 'fighter_c_avx2_hamming',
    name: 'Aligned Bitset + AVX2 POPCNT',
    fighterClass: 'AVX2_HAMMING',
    hardwareRequirement: 'SIMD_AVX2',
    description: 'Hardware-accelerated aligned bitset scan with AVX2 Hamming distance',
    laneWeight: 1.1,
  },
  {
    id: 'fighter_d_graphrag_csr',
    name: 'GraphRAG CSR BFS + PageRank',
    fighterClass: 'GRAPHRAG_CSR',
    hardwareRequirement: 'CPU',
    description: 'Compressed Sparse Row graph traversal with personalized PageRank',
    laneWeight: 1.15,
  },
  {
    id: 'fighter_e_hybrid_rrf',
    name: 'SearchRuntime Production Hybrid (RRF)',
    fighterClass: 'HYBRID_RRF',
    hardwareRequirement: 'CPU',
    description: 'Production dual-lane RRF fusion with bounded min-heap Top-K paginator',
    laneWeight: 1.3,
  },
];

/**
 * Valid transitions for Tournament FSM.
 */
const VALID_TRANSITIONS: Record<TournamentFsmState, readonly TournamentFsmState[]> = {
  REGISTERED: ['VALIDATED', 'REJECTED'],
  VALIDATED: ['CPU_VS_CPU', 'REJECTED'],
  CPU_VS_CPU: ['EVALUATED', 'REJECTED'],
  EVALUATED: ['SHADOW_CHALLENGER', 'REJECTED'],
  SHADOW_CHALLENGER: ['HUMAN_REVIEW', 'REJECTED'],
  HUMAN_REVIEW: ['PROMOTED', 'REJECTED'],
  PROMOTED: [],
  REJECTED: [],
};

export class TournamentFsm {
  private _state: TournamentFsmState = 'REGISTERED';
  private _history: Array<{
    from: TournamentFsmState;
    to: TournamentFsmState;
    timestamp: string;
  }> = [];

  get state(): TournamentFsmState {
    return this._state;
  }

  get history(): ReadonlyArray<{
    from: TournamentFsmState;
    to: TournamentFsmState;
    timestamp: string;
  }> {
    return this._history;
  }

  transitionTo(next: TournamentFsmState, nowIso = new Date().toISOString()): void {
    const allowed = VALID_TRANSITIONS[this._state];
    if (!allowed.includes(next)) {
      throw new Error(
        `INVALID_FSM_TRANSITION: Cannot transition from '${this._state}' to '${next}'. Allowed: [${allowed.join(', ')}]`
      );
    }
    this._history.push({
      from: this._state,
      to: next,
      timestamp: nowIso,
    });
    this._state = next;
  }
}

/**
 * Computes Recall@K:
 * Proportion of relevant documents (groundTruth) retrieved in top K.
 */
export function calculateRecallAtK(
  retrieved: readonly string[],
  groundTruth: readonly string[],
  k = 10
): number {
  if (groundTruth.length === 0) return 1.0;
  const topKRetrieved = new Set(retrieved.slice(0, k));
  let hits = 0;
  for (const id of groundTruth) {
    if (topKRetrieved.has(id)) hits += 1;
  }
  return Math.min(1.0, hits / groundTruth.length);
}

/**
 * Computes nDCG@K (Normalized Discounted Cumulative Gain):
 * Evaluates ranking order relevance.
 */
export function calculateNdcgAtK(
  retrieved: readonly string[],
  groundTruth: readonly string[],
  k = 10
): number {
  if (groundTruth.length === 0) return 1.0;
  const groundTruthSet = new Set(groundTruth);
  const topK = retrieved.slice(0, k);

  let dcg = 0;
  for (let i = 0; i < topK.length; i++) {
    const isRel = groundTruthSet.has(topK[i]) ? 1 : 0;
    if (isRel > 0) {
      dcg += isRel / Math.log2(i + 2); // i=0 => log2(2) = 1
    }
  }

  // Calculate ideal DCG (IDCG)
  const idealCount = Math.min(k, groundTruth.length);
  let idcg = 0;
  for (let i = 0; i < idealCount; i++) {
    idcg += 1 / Math.log2(i + 2);
  }

  if (idcg === 0) return 0.0;
  return Math.min(1.0, dcg / idcg);
}

/**
 * Computes percentile from an array of numbers.
 */
export function calculatePercentile(values: number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((percentile / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(index, sorted.length - 1))];
}

/** Report measured latency and memory separately from relevance or promotion. */
export function summarizeTournamentResourcesV1(rows: readonly CompetitorQueryResult[]) {
  if (!rows.length || new Set(rows.map(row => row.queryId)).size !== rows.length ||
      rows.some(row => !row.queryId || !Number.isFinite(row.latencyMs) || row.latencyMs < 0 ||
        !Number.isSafeInteger(row.memoryBytesEstimate) || row.memoryBytesEstimate < 0))
    throw new Error('TOURNAMENT_RESOURCE_INPUT_INVALID');
  const latency = rows.map(row => row.latencyMs);
  return { queryCount: rows.length, p50Ms: calculatePercentile(latency, 50),
    p95Ms: calculatePercentile(latency, 95), p99Ms: calculatePercentile(latency, 99),
    meanMs: latency.reduce((a, b) => a + b, 0) / latency.length,
    peakMemoryBytesEstimate: Math.max(...rows.map(row => row.memoryBytesEstimate)) };
}

/** Graded, query-local metrics. Unjudged hits are reported separately. */
export function calculateGradedRetrievalMetricsV1(input: {
  retrieved: readonly string[];
  grades: Readonly<Record<string, number>>;
  k?: number;
  relevantGrade?: number;
}) {
  const k = input.k ?? 10;
  const threshold = input.relevantGrade ?? 1;
  const grades = Object.values(input.grades);
  if (!Number.isSafeInteger(k) || k < 1 || !Number.isInteger(threshold) || threshold < 1 || threshold > 3 ||
      !grades.length || grades.some((grade) => !Number.isInteger(grade) || grade < 0 || grade > 3) ||
      new Set(input.retrieved).size !== input.retrieved.length)
    throw new Error('TOURNAMENT_GRADED_INPUT_INVALID');
  const top = input.retrieved.slice(0, k);
  const relevantCount = grades.filter((grade) => grade >= threshold).length;
  let dcg = 0, hits = 0, precisionSum = 0, firstRank = 0, unjudged = 0;
  for (const [index, id] of top.entries()) {
    if (!Object.hasOwn(input.grades, id)) { unjudged++; continue; }
    const grade = input.grades[id];
    dcg += (2 ** grade - 1) / Math.log2(index + 2);
    if (grade >= threshold) {
      hits++; precisionSum += hits / (index + 1);
      if (!firstRank) firstRank = index + 1;
    }
  }
  const ideal = [...grades].sort((a, b) => b - a).slice(0, k)
    .reduce((sum, grade, index) => sum + (2 ** grade - 1) / Math.log2(index + 2), 0);
  return { k, judgedCount: top.length - unjudged, unjudgedCount: unjudged, relevantCount,
    ndcg: ideal ? dcg / ideal : null, recall: relevantCount ? hits / relevantCount : null,
    reciprocalRank: relevantCount ? (firstRank ? 1 / firstRank : 0) : null,
    averagePrecision: relevantCount ? precisionSum / Math.min(relevantCount, k) : null,
    precision: hits / k };
}

/** Evaluate abstention only against independently supplied answerability labels. */
export function evaluateAbstentionCalibrationV1(rows: readonly { queryId: string; abstainProbability: number; shouldAbstain: boolean }[], bins = 10) {
  if (!rows.length || !Number.isSafeInteger(bins) || bins < 1 || bins > 100 ||
      new Set(rows.map((r) => r.queryId)).size !== rows.length || rows.some((r) => !r.queryId ||
        !Number.isFinite(r.abstainProbability) || r.abstainProbability < 0 || r.abstainProbability > 1 || typeof r.shouldAbstain !== 'boolean'))
    throw new Error('TOURNAMENT_ABSTENTION_INPUT_INVALID');
  const buckets = Array.from({ length: bins }, () => ({ count: 0, probabilitySum: 0, positives: 0 }));
  let squaredError = 0;
  for (const row of rows) {
    const p = row.abstainProbability, y = Number(row.shouldAbstain);
    squaredError += (p - y) ** 2;
    const bucket = buckets[Math.min(bins - 1, Math.floor(p * bins))];
    bucket.count++; bucket.probabilitySum += p; bucket.positives += y;
  }
  const reliability = buckets.map((b) => ({ count: b.count, meanProbability: b.count ? b.probabilitySum / b.count : null,
    observedFrequency: b.count ? b.positives / b.count : null }));
  const ece = reliability.reduce((sum, b) => sum + (b.count ? b.count / rows.length * Math.abs(b.meanProbability! - b.observedFrequency!) : 0), 0);
  return { count: rows.length, brier: squaredError / rows.length, ece, reliability };
}

/** Compare scores only for shared identities within one query. */
export function compareRankedCandidatesV1(a: CompetitorQueryResult, b: CompetitorQueryResult, k = 10) {
  if (a.queryId !== b.queryId || !Number.isSafeInteger(k) || k < 1)
    throw new Error('TOURNAMENT_COMPARISON_IDENTITY_INVALID');
  const index = (row: CompetitorQueryResult) => {
    if (row.retrievedCandidateIds.length !== row.scores.length || new Set(row.retrievedCandidateIds).size !== row.scores.length ||
        row.scores.some((s) => !Number.isFinite(s))) throw new Error('TOURNAMENT_COMPARISON_SCORES_INVALID');
    return new Map(row.retrievedCandidateIds.map((id, i) => [id, row.scores[i]]));
  };
  const left = index(a), right = index(b);
  const topA = new Set(a.retrievedCandidateIds.slice(0, k)), topB = new Set(b.retrievedCandidateIds.slice(0, k));
  const intersection = [...topA].filter((id) => topB.has(id)).length;
  const shared = [...left.keys()].filter((id) => right.has(id));
  const meanA = shared.reduce((sum, id) => sum + left.get(id)!, 0) / (shared.length || 1);
  const meanB = shared.reduce((sum, id) => sum + right.get(id)!, 0) / (shared.length || 1);
  let covariance = 0, varianceA = 0, varianceB = 0;
  for (const id of shared) {
    const x = left.get(id)! - meanA, y = right.get(id)! - meanB;
    covariance += x * y; varianceA += x * x; varianceB += y * y;
  }
  const denominator = Math.sqrt(varianceA * varianceB);
  return { queryId: a.queryId, k, intersection, union: topA.size + topB.size - intersection,
    jaccard: topA.size + topB.size - intersection ? intersection / (topA.size + topB.size - intersection) : null,
    sharedScoreCount: shared.length, pearson: shared.length >= 2 && denominator > 0 ? covariance / denominator : null };
}

/** Paired query-level bootstrap; each stratum retains its own sample size. */
export function comparePairedTournamentRunsV1(input: {
  queries: readonly RetrievalBenchmarkQuery[];
  baseline: readonly CompetitorQueryResult[];
  challenger: readonly CompetitorQueryResult[];
  iterations?: number;
  seed?: number;
  k?: number;
  /** Immutable source-family identity for each query, when cluster resampling is required. */
  sourceGroupByQuery?: Readonly<Record<string, string>>;
}) {
  const iterations = input.iterations ?? 2000;
  const k = input.k ?? 10;
  if (!Number.isSafeInteger(k) || k < 1 || k > 1000) throw new Error('TOURNAMENT_BOOTSTRAP_K_INVALID');
  if (!Number.isSafeInteger(iterations) || iterations < 100 || iterations > 100000)
    throw new Error('TOURNAMENT_BOOTSTRAP_ITERATIONS_INVALID');
  const ids = new Set(input.queries.map((q) => q.queryId));
  if (!ids.size || ids.size !== input.queries.length) throw new Error('TOURNAMENT_BOOTSTRAP_QUERIES_INVALID');
  if (input.sourceGroupByQuery && (Object.keys(input.sourceGroupByQuery).length !== ids.size ||
      [...ids].some(id => !Object.hasOwn(input.sourceGroupByQuery!, id) || !input.sourceGroupByQuery![id]?.trim())))
    throw new Error('TOURNAMENT_BOOTSTRAP_SOURCE_GROUP_INVALID');
  const index = (results: readonly CompetitorQueryResult[]) => {
    const map = new Map(results.map((r) => [r.queryId, r]));
    if (map.size !== results.length || map.size !== ids.size || [...map.keys()].some((id) => !ids.has(id)))
      throw new Error('TOURNAMENT_BOOTSTRAP_COHORT_MISMATCH');
    for (const r of results) {
      if (new Set(r.retrievedCandidateIds).size !== r.retrievedCandidateIds.length)
        throw new Error('TOURNAMENT_BOOTSTRAP_DUPLICATE_CANDIDATE');
      if (r.scores.length !== r.retrievedCandidateIds.length || r.scores.some(s => !Number.isFinite(s)) ||
          r.retrievedCandidateIds.some(id => !id.trim())) throw new Error('TOURNAMENT_BOOTSTRAP_RESULT_INVALID');
    }
    return map;
  };
  const baseline = index(input.baseline), challenger = index(input.challenger);
  const groups = new Map<string, number[]>();
  const sourceGroups = new Map<string, Map<string, number[]>>();
  let abstentionQueryCount = 0;
  for (const q of input.queries) {
    if (!RetrievalBenchmarkQuerySchema.safeParse(q).success ||
        (q.shouldAbstain === true && (q.groundTruthCandidateIds.length > 0 ||
          Object.values(q.relevanceGrades ?? {}).some((grade) => grade > 0))))
      throw new Error('TOURNAMENT_BOOTSTRAP_LABEL_INVALID');
    if (q.shouldAbstain === true) { abstentionQueryCount++; continue; }
    const metric = (result: CompetitorQueryResult) => q.relevanceGrades
      ? calculateGradedRetrievalMetricsV1({ retrieved: result.retrievedCandidateIds, grades: q.relevanceGrades, k }).ndcg
      : calculateNdcgAtK(result.retrievedCandidateIds, q.groundTruthCandidateIds, k);
    const challengerScore = metric(challenger.get(q.queryId)!);
    const baselineScore = metric(baseline.get(q.queryId)!);
    if (challengerScore === null || baselineScore === null) throw new Error('TOURNAMENT_BOOTSTRAP_UNDEFINED_METRIC');
    const delta = challengerScore - baselineScore;
    const group = groups.get(q.domain) ?? [];
    group.push(delta);
    groups.set(q.domain, group);
    if (input.sourceGroupByQuery) {
      const domainSources = sourceGroups.get(q.domain) ?? new Map<string, number[]>();
      const source = input.sourceGroupByQuery[q.queryId];
      const values = domainSources.get(source) ?? [];
      values.push(delta);
      domainSources.set(source, values);
      sourceGroups.set(q.domain, domainSources);
    }
  }
  if (!groups.size) throw new Error('TOURNAMENT_BOOTSTRAP_NO_ANSWERABLE_QUERIES');
  let state = (input.seed ?? 42) >>> 0;
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
  const summarize = (values: number[]) => {
    const samples: number[] = [];
    for (let i = 0; i < iterations; i++) {
      let total = 0;
      for (let j = 0; j < values.length; j++) total += values[Math.floor(random() * values.length)];
      samples.push(total / values.length);
    }
    return { queryCount: values.length, meanDelta: values.reduce((a, b) => a + b, 0) / values.length,
      confidence95: [calculatePercentile(samples, 2.5), calculatePercentile(samples, 97.5)] };
  };
  // Resample whole source families. A source spanning domains is sampled once
  // for the aggregate, preserving its cross-domain correlation.
  if (input.sourceGroupByQuery) {
    const summarizeSources = (sources: number[][]) => {
      const samples: number[] = [];
      const count = sources.reduce((n, s) => n + s.length, 0);
      const sum = sources.reduce((n, s) => n + s.reduce((a, b) => a + b, 0), 0);
      for (let i = 0; i < iterations; i++) {
        let total = 0, size = 0;
        for (let j = 0; j < sources.length; j++) {
          const selected = sources[Math.floor(random() * sources.length)];
          total += selected.reduce((a, b) => a + b, 0); size += selected.length;
        }
        samples.push(total / size);
      }
      return { queryCount: count, sourceGroupCount: sources.length, meanDelta: sum / count,
        confidence95: [calculatePercentile(samples, 2.5), calculatePercentile(samples, 97.5)] };
    };
    const allSources = new Map<string, number[]>();
    for (const domain of sourceGroups.values()) for (const [source, values] of domain)
      allSources.set(source, [...(allSources.get(source) ?? []), ...values]);
    const aggregate = summarizeSources([...allSources.values()]);
    const byDomain = Object.fromEntries([...sourceGroups].map(([domain, sources]) => [domain, summarizeSources([...sources.values()])]));
    return { metric: `ndcg@${k}`, resamplingUnit: 'SOURCE_GROUP' as const, abstentionQueryCount, iterations,
      seed: (input.seed ?? 42) >>> 0, aggregate, byDomain,
      worstDomain: Object.entries(byDomain).sort((a, b) => a[1].meanDelta - b[1].meanDelta || a[0].localeCompare(b[0]))[0][0] };
  }
  // Resample within each domain for the aggregate interval.
  const all = [...groups.values()].flat();
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let total = 0;
    for (const group of groups.values()) for (let j = 0; j < group.length; j++) total += group[Math.floor(random() * group.length)];
    samples.push(total / all.length);
  }
  const byDomain = Object.fromEntries([...groups].map(([domain, values]) => [domain, summarize(values)]));
  return { metric: `ndcg@${k}`, abstentionQueryCount, iterations, seed: (input.seed ?? 42) >>> 0,
    aggregate: { queryCount: all.length, meanDelta: all.reduce((a, b) => a + b, 0) / all.length,
      confidence95: [calculatePercentile(samples, 2.5), calculatePercentile(samples, 97.5)] },
    byDomain, worstDomain: Object.entries(byDomain).sort((a, b) => a[1].meanDelta - b[1].meanDelta || a[0].localeCompare(b[0]))[0][0] };
}

/** Measure incremental judged evidence in a paired lane ablation. Unjudged hits remain unknown. */
export function evaluateLaneAblationV1(input: {
  lane: string;
  queries: readonly RetrievalBenchmarkQuery[];
  baseline: readonly CompetitorQueryResult[];
  withLane: readonly CompetitorQueryResult[];
  k?: number;
  iterations?: number;
  seed?: number;
}) {
  const k = input.k ?? 10;
  if (!input.lane.trim() || !Number.isSafeInteger(k) || k < 1 || k > 1000 ||
      input.queries.some((q) => !q.relevanceGrades)) throw new Error('TOURNAMENT_ABLATION_INPUT_INVALID');
  const paired = comparePairedTournamentRunsV1({ queries: input.queries, baseline: input.baseline,
    challenger: input.withLane, iterations: input.iterations, seed: input.seed, k });
  const baseline = new Map(input.baseline.map((r) => [r.queryId, r]));
  const withLane = new Map(input.withLane.map((r) => [r.queryId, r]));
  const perQuery = input.queries.map((q) => {
    const previous = new Set(baseline.get(q.queryId)!.retrievedCandidateIds.slice(0, k));
    const next = new Set(withLane.get(q.queryId)!.retrievedCandidateIds.slice(0, k));
    const added = [...next].filter((id) => !previous.has(id));
    const removed = [...previous].filter((id) => !next.has(id));
    const grades = q.relevanceGrades!;
    if (Object.values(grades).some((g) => !Number.isInteger(g) || g < 0 || g > 3))
      throw new Error('TOURNAMENT_ABLATION_GRADES_INVALID');
    const judged = added.filter((id) => Object.hasOwn(grades, id));
    return { queryId: q.queryId, domain: q.domain, addedCount: added.length,
      addedRelevant: judged.filter((id) => grades[id] >= 1).length,
      addedNonRelevant: judged.filter((id) => grades[id] === 0).length,
      addedUnjudged: added.length - judged.length,
      removedRelevant: removed.filter((id) => Object.hasOwn(grades, id) && grades[id] >= 1).length,
      removedUnjudged: removed.filter((id) => !Object.hasOwn(grades, id)).length,
      baselineUnjudged: [...previous].filter((id) => !Object.hasOwn(grades, id)).length,
      withLaneUnjudged: [...next].filter((id) => !Object.hasOwn(grades, id)).length };
  });
  const totals = perQuery.reduce((a, r) => ({ addedCount: a.addedCount + r.addedCount,
    addedRelevant: a.addedRelevant + r.addedRelevant, addedNonRelevant: a.addedNonRelevant + r.addedNonRelevant,
    addedUnjudged: a.addedUnjudged + r.addedUnjudged,
    removedRelevant: a.removedRelevant + r.removedRelevant, removedUnjudged: a.removedUnjudged + r.removedUnjudged,
    baselineUnjudged: a.baselineUnjudged + r.baselineUnjudged, withLaneUnjudged: a.withLaneUnjudged + r.withLaneUnjudged }),
  { addedCount: 0, addedRelevant: 0, addedNonRelevant: 0, addedUnjudged: 0,
    removedRelevant: 0, removedUnjudged: 0, baselineUnjudged: 0, withLaneUnjudged: 0 });
  return { lane: input.lane, k, pairedNdcgAtK: paired, ...(k === 10 ? { pairedNdcgAt10: paired } : {}), totals, perQuery };
}

/**
 * Evaluates a single competitor across all benchmark queries.
 */
export function evaluateCompetitorRun(
  fighter: CompetitorProfile,
  queryResults: readonly CompetitorQueryResult[],
  benchmarkQueries: readonly RetrievalBenchmarkQuery[],
  slaTargetMs = 50.0
): CompetitorBenchmarkMetrics {
  const queryMap = new Map(benchmarkQueries.map((q) => [q.queryId, q]));
  const recalls: number[] = [];
  const ndcgs: number[] = [];
  const latencies: number[] = [];
  let peakMemory = 0;

  for (const result of queryResults) {
    const q = queryMap.get(result.queryId);
    if (!q) continue;

    // No-answer cases are evaluated with independently labeled abstention
    // probabilities. They cannot contribute perfect retrieval scores.
    if (q.shouldAbstain === true) {
      if (q.groundTruthCandidateIds.length || Object.values(q.relevanceGrades ?? {}).some((grade) => grade > 0))
        throw new Error(`TOURNAMENT_ABSTENTION_LABEL_CONFLICT:${q.queryId}`);
      latencies.push(result.latencyMs);
      peakMemory = Math.max(peakMemory, result.memoryBytesEstimate);
      continue;
    }
    if (!q.groundTruthCandidateIds.length) throw new Error(`TOURNAMENT_UNDEFINED_RELEVANCE:${q.queryId}`);

    if (q.relevanceGrades) {
      const graded = calculateGradedRetrievalMetricsV1({ retrieved: result.retrievedCandidateIds, grades: q.relevanceGrades });
      if (graded.recall === null || graded.ndcg === null) throw new Error(`TOURNAMENT_UNDEFINED_RELEVANCE:${q.queryId}`);
      recalls.push(graded.recall);
      ndcgs.push(graded.ndcg);
    } else {
      recalls.push(calculateRecallAtK(result.retrievedCandidateIds, q.groundTruthCandidateIds, 10));
      ndcgs.push(calculateNdcgAtK(result.retrievedCandidateIds, q.groundTruthCandidateIds, 10));
    }
    latencies.push(result.latencyMs);
    if (result.memoryBytesEstimate > peakMemory) {
      peakMemory = result.memoryBytesEstimate;
    }
  }

  if (!recalls.length) throw new Error('TOURNAMENT_NO_ANSWERABLE_QUERIES');

  const avgRecall = recalls.length > 0 ? recalls.reduce((a, b) => a + b, 0) / recalls.length : 0;
  const avgNdcg = ndcgs.length > 0 ? ndcgs.reduce((a, b) => a + b, 0) / ndcgs.length : 0;
  const avgLatency = latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const p95Latency = calculatePercentile(latencies, 95);
  const passedSla = p95Latency <= slaTargetMs;

  // Composite Score Formula:
  // 50% nDCG@10 + 30% Recall@10 + 20% Latency Penalty Factor * laneWeight
  const latencyPenaltyFactor = Math.max(0, 1 - p95Latency / (slaTargetMs * 2));
  const qualityScore = (0.5 * avgNdcg + 0.3 * avgRecall + 0.2 * latencyPenaltyFactor) * fighter.laneWeight;
  const compositeScore = Math.round(qualityScore * 1000) / 1000;

  return {
    fighterId: fighter.id,
    recallAt10: Math.round(avgRecall * 1000) / 1000,
    ndcgAt10: Math.round(avgNdcg * 1000) / 1000,
    p95LatencyMs: Math.round(p95Latency * 100) / 100,
    avgLatencyMs: Math.round(avgLatency * 100) / 100,
    peakMemoryBytes: peakMemory,
    compositeScore,
    passedSla,
  };
}

/** Supplemental metrics retain unjudged hits and no-answer queries separately. */
export function summarizeTournamentEvaluationV1(
  fighterId: FighterId,
  results: readonly CompetitorQueryResult[],
  queries: readonly RetrievalBenchmarkQuery[],
) {
  const byId = new Map(queries.map(q => [q.queryId, q]));
  if (!results.length || byId.size !== queries.length || results.length !== queries.length
    || new Set(results.map(r => r.queryId)).size !== results.length) throw new Error('TOURNAMENT_DETAILS_COHORT_INVALID');
  let abstentionQueryCount = 0, judgedHitCount = 0, unjudgedHitCount = 0;
  const reciprocal: number[] = [], ap: number[] = [], precision: number[] = [];
  for (const result of results) {
    const query = byId.get(result.queryId);
    if (!query) throw new Error('TOURNAMENT_DETAILS_QUERY_MISSING');
    if (query.shouldAbstain) {
      if (query.groundTruthCandidateIds.length || Object.values(query.relevanceGrades ?? {}).some(g => g > 0))
        throw new Error('TOURNAMENT_ABSTENTION_LABEL_CONFLICT');
      abstentionQueryCount++;
      continue;
    }
    const grades = query.relevanceGrades ?? Object.fromEntries(query.groundTruthCandidateIds.map(id => [id, 1]));
    const metric = calculateGradedRetrievalMetricsV1({ retrieved: result.retrievedCandidateIds, grades });
    if (metric.reciprocalRank === null || metric.averagePrecision === null)
      throw new Error('TOURNAMENT_DETAILS_RELEVANCE_UNDEFINED');
    judgedHitCount += metric.judgedCount;
    unjudgedHitCount += metric.unjudgedCount;
    reciprocal.push(metric.reciprocalRank);
    ap.push(metric.averagePrecision);
    precision.push(metric.precision);
  }
  const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  const latency = summarizeTournamentResourcesV1(results);
  return TournamentEvaluationDetailsV1Schema.parse({
    fighterId, answerableQueryCount: reciprocal.length, abstentionQueryCount, judgedHitCount, unjudgedHitCount,
    meanReciprocalRankAt10: mean(reciprocal), meanAveragePrecisionAt10: mean(ap), meanPrecisionAt10: mean(precision),
    latencyP50Ms: latency.p50Ms, latencyP95Ms: latency.p95Ms, latencyP99Ms: latency.p99Ms,
    peakMemoryBytesEstimate: latency.peakMemoryBytesEstimate,
  });
}

/**
 * Evaluates head-to-head match between two fighters ("Street Fighter Round").
 */
export function evaluateFighterMatchup(
  mA: CompetitorBenchmarkMetrics,
  mB: CompetitorBenchmarkMetrics
): MatchupResult {
  const diff = Math.round((mA.compositeScore - mB.compositeScore) * 1000) / 1000;
  const winnerId = diff >= 0 ? mA.fighterId : mB.fighterId;
  const winner = diff >= 0 ? mA : mB;
  const loser = diff >= 0 ? mB : mA;

  const reasoning =
    `${winner.fighterId} defeats ${loser.fighterId} (Composite: ${winner.compositeScore} vs ${loser.compositeScore}, ` +
    `nDCG: ${winner.ndcgAt10} vs ${loser.ndcgAt10}, p95: ${winner.p95LatencyMs}ms vs ${loser.p95LatencyMs}ms)`;

  return {
    fighterA: mA.fighterId,
    fighterB: mB.fighterId,
    winnerId,
    scoreDiff: diff,
    reasoning,
  };
}

export interface RunRetrievalTournamentInputV1 {
  tournamentId: string;
  workspaceRevision: string;
  benchmarkQueries: readonly RetrievalBenchmarkQuery[];
  fighterQueryResults: Record<FighterId, readonly CompetitorQueryResult[]>;
  customFighters?: readonly CompetitorProfile[];
  /** Each challenger needs its own query-bound feature snapshot. */
  featureSnapshotsByFighterAndQuery?: Partial<Record<FighterId, Record<string, {
    snapshot: CandidateFeatureSnapshotV1; queryFingerprint: QueryFingerprintV1;
  }>>>;
  slaTargetMs?: number;
  approvalDecision?: {
    approved: boolean;
    approvedBy: string;
  };
}

/** Every competitor must be measured on the same frozen query cohort. */
function assertTournamentCohortV1(input: RunRetrievalTournamentInputV1, competitors: readonly CompetitorProfile[]): void {
  for (const query of input.benchmarkQueries) {
    if (!RetrievalBenchmarkQuerySchema.safeParse(query).success ||
        new Set(query.groundTruthCandidateIds).size !== query.groundTruthCandidateIds.length ||
        (query.shouldAbstain === true && (query.groundTruthCandidateIds.length > 0 ||
          Object.values(query.relevanceGrades ?? {}).some((grade) => grade > 0))))
      throw new Error(`TOURNAMENT_QUERY_LABEL_INVALID:${query.queryId}`);
  }
  const queryIds = new Set(input.benchmarkQueries.map((query) => query.queryId));
  if (queryIds.size !== input.benchmarkQueries.length) throw new Error('TOURNAMENT_DUPLICATE_QUERY');
  if (new Set(competitors.map((fighter) => fighter.id)).size !== competitors.length)
    throw new Error('TOURNAMENT_DUPLICATE_FIGHTER');
  for (const fighter of competitors) {
    const results = input.fighterQueryResults[fighter.id];
    if (!results || results.length === 0) throw new Error(`TOURNAMENT_RESULTS_MISSING:${fighter.id}`);
    const seen = new Set<string>();
    for (const result of results) {
      if (!queryIds.has(result.queryId) || seen.has(result.queryId))
        throw new Error(`TOURNAMENT_QUERY_ID_INVALID:${fighter.id}:${result.queryId}`);
      seen.add(result.queryId);
      if (result.retrievedCandidateIds.length !== result.scores.length ||
          new Set(result.retrievedCandidateIds).size !== result.retrievedCandidateIds.length ||
          result.scores.some((score) => !Number.isFinite(score)) ||
          !Number.isFinite(result.latencyMs) || result.latencyMs < 0 ||
          !Number.isSafeInteger(result.memoryBytesEstimate) || result.memoryBytesEstimate < 0)
        throw new Error(`TOURNAMENT_RESULT_INVALID:${fighter.id}:${result.queryId}`);
    }
    if (seen.size !== queryIds.size) throw new Error(`TOURNAMENT_QUERY_COVERAGE_MISMATCH:${fighter.id}`);
  }
}

/**
 * Executes a full 5-competitor retrieval tournament through the deterministic FSM.
 */
export function runRetrievalTournamentV1(
  input: RunRetrievalTournamentInputV1
): RetrievalTournamentReceiptV1 {
  const fsm = new TournamentFsm();
  const slaTargetMs = input.slaTargetMs ?? 50.0;
  const competitors = input.customFighters ?? STANDARD_FIGHTERS;

  // 1. REGISTERED -> VALIDATED
  if (input.benchmarkQueries.length === 0) {
    fsm.transitionTo('REJECTED');
    throw new Error('TOURNAMENT_BENCHMARK_EMPTY: At least 1 benchmark query is required');
  }
  assertTournamentCohortV1(input, competitors);
  fsm.transitionTo('VALIDATED');

  // 2. VALIDATED -> CPU_VS_CPU
  fsm.transitionTo('CPU_VS_CPU');

  // Evaluate all competitors
  const evaluatedMetrics: CompetitorBenchmarkMetrics[] = competitors.map((c) =>
    evaluateCompetitorRun(c, input.fighterQueryResults[c.id], input.benchmarkQueries, slaTargetMs)
  );

  // Round-robin matchups
  const matchups: MatchupResult[] = [];
  for (let i = 0; i < evaluatedMetrics.length; i++) {
    for (let j = i + 1; j < evaluatedMetrics.length; j++) {
      matchups.push(evaluateFighterMatchup(evaluatedMetrics[i], evaluatedMetrics[j]));
    }
  }

  // 3. CPU_VS_CPU -> EVALUATED
  fsm.transitionTo('EVALUATED');

  // Find winner: highest composite score among those passing SLA (or highest composite overall)
  const sorted = [...evaluatedMetrics].sort((a, b) => {
    if (a.passedSla !== b.passedSla) return a.passedSla ? -1 : 1;
    return b.compositeScore - a.compositeScore;
  });
  const featureCoverage = competitors.map((fighter) => {
    const bindings = input.featureSnapshotsByFighterAndQuery?.[fighter.id];
    const coverages = input.fighterQueryResults[fighter.id].map((result) => {
      const binding = bindings?.[result.queryId];
      if (!binding) return null;
      const query = input.benchmarkQueries.find((q) => q.queryId === result.queryId)!;
      const fingerprint = verifyQueryFingerprintV1(binding.queryFingerprint);
      if (fingerprint.requestId !== query.queryId || fingerprint.originalQuery !== query.queryText)
        throw new Error(`TOURNAMENT_FEATURE_QUERY_MISMATCH:${fighter.id}:${result.queryId}`);
      if (binding.snapshot.workspaceRevision !== input.workspaceRevision)
        throw new Error(`TOURNAMENT_FEATURE_WORKSPACE_MISMATCH:${fighter.id}`);
      const columnar = materializeCandidateFeatureColumnar({ snapshot: binding.snapshot, producerRevision: 'tournament-coverage:v1' });
      if (binding.snapshot.rows.some((row) => !row.evidenceRefs.includes(`query-fingerprint:${fingerprint.checksum}`)))
        throw new Error(`TOURNAMENT_FEATURE_QUERY_EVIDENCE_MISSING:${fighter.id}:${result.queryId}`);
      const candidates = new Set(columnar.canonicalIds);
      if (result.retrievedCandidateIds.some((id) => !candidates.has(id)))
        throw new Error(`TOURNAMENT_FEATURE_CANDIDATE_MISMATCH:${fighter.id}`);
      return assessCandidateFeatureCoverageV1(columnar, 0.8);
    });
    const rows = coverages.flatMap((coverage) => coverage?.rows ?? []);
    return { fighterId: fighter.id, eligible: coverages.length > 0 && coverages.every((coverage) => coverage?.eligible === true),
      minimum: 0.8, rowCount: rows.length, minimumObserved: rows.length ? Math.min(...rows.map((row) => row.coverage)) : null };
  });
  // The lexical reference is the fixed baseline. Callers cannot exempt a
  // challenger by omitting or changing a classification list.
  const winnerMetrics = sorted.find((metric) => metric.fighterId === 'fighter_a_pg_lexical' ||
    featureCoverage.some((coverage) => coverage.fighterId === metric.fighterId && coverage.eligible));
  if (!winnerMetrics) throw new Error('TOURNAMENT_NO_ELIGIBLE_COMPETITOR');

  // 4. EVALUATED -> SHADOW_CHALLENGER
  fsm.transitionTo('SHADOW_CHALLENGER');

  // 5. SHADOW_CHALLENGER -> HUMAN_REVIEW
  fsm.transitionTo('HUMAN_REVIEW');

  let reviewStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' = 'PENDING_APPROVAL';
  let reviewedBy: string | null = null;
  let canPromote = false;

  if (input.approvalDecision) {
    if (input.approvalDecision.approved && input.approvalDecision.approvedBy.trim()) {
      reviewStatus = 'APPROVED';
      reviewedBy = input.approvalDecision.approvedBy.trim();
      // This evaluator accepts in-memory benchmark rows and an unverified review
      // declaration. Neither establishes the real-trace and reviewed-label gates.
      // Promotion must be authorized by the separate evidence/approval owner.
      canPromote = false;
      if (canPromote) {
        fsm.transitionTo('PROMOTED');
      } else {
        fsm.transitionTo('REJECTED');
      }
    } else {
      reviewStatus = 'REJECTED';
      fsm.transitionTo('REJECTED');
    }
  }

  const receiptPreimage = {
    schema: RETRIEVAL_TOURNAMENT_RECEIPT_SCHEMA,
    tournamentId: input.tournamentId,
    workspaceRevision: input.workspaceRevision,
    fsmFinalState: fsm.state,
    fsmHistory: [...fsm.history],
    competitors: [...competitors],
    metrics: evaluatedMetrics,
    matchups,
    winnerFighterId: winnerMetrics.fighterId,
    winnerMetrics,
    featureCoverage,
    evaluationDetails: competitors.map(fighter => summarizeTournamentEvaluationV1(
      fighter.id, input.fighterQueryResults[fighter.id], input.benchmarkQueries,
    )),
    slaTargetMs,
    canPromote,
    reviewStatus,
    reviewedBy,
    writesPerformed: false as const,
    canonicalStoreMutated: false as const,
  };

  const receiptChecksum =
    'sha256:' +
    createHash('sha256')
      .update(JSON.stringify(receiptPreimage))
      .digest('hex');

  const receipt: RetrievalTournamentReceiptV1 = {
    ...receiptPreimage,
    receiptChecksum,
  };

  return RetrievalTournamentReceiptV1Schema.parse(receipt);
}
