import { describe, it, expect } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { materializeCandidateFeatureSnapshot } from '../features/candidate-feature-snapshot-v1.js';
import { buildQueryFingerprintV1 } from '../agentic-file-compiler/query-fingerprint-v1.js';
import {
  calculateRecallAtK,
  calculateNdcgAtK,
  calculatePercentile,
  summarizeTournamentResourcesV1,
  summarizeTournamentEvaluationV1,
  comparePairedTournamentRunsV1,
  evaluateLaneAblationV1,
  calculateGradedRetrievalMetricsV1,
  evaluateAbstentionCalibrationV1,
  compareRankedCandidatesV1,
  TournamentFsm,
  runRetrievalTournamentV1,
  STANDARD_FIGHTERS,
  type RetrievalBenchmarkQuery,
  type CompetitorQueryResult,
  type FighterId,
} from './retrieval-tournament-evaluator-v1.js';

describe('retrieval-tournament-evaluator-v1', () => {
  it('reports ranked quality, unjudged hits and abstention separately', () => {
    const details = summarizeTournamentEvaluationV1('fighter_a_pg_lexical', [
      { queryId: 'q', retrievedCandidateIds: ['unknown', 'right'], scores: [2, 1], latencyMs: 2, memoryBytesEstimate: 10 },
      { queryId: 'none', retrievedCandidateIds: [], scores: [], latencyMs: 100, memoryBytesEstimate: 20 },
    ], [
      { queryId: 'q', queryText: 'find', domain: 'test', groundTruthCandidateIds: ['right'] },
      { queryId: 'none', queryText: 'missing', domain: 'test', groundTruthCandidateIds: [], shouldAbstain: true },
    ]);
    expect(details).toMatchObject({ answerableQueryCount: 1, abstentionQueryCount: 1, judgedHitCount: 1,
      unjudgedHitCount: 1, meanReciprocalRankAt10: 0.5, meanAveragePrecisionAt10: 0.5,
      meanPrecisionAt10: 0.1, latencyP95Ms: 100, peakMemoryBytesEstimate: 20 });
  });
  it('reports resource tails without interpreting them as relevance', () => {
    const rows = [1, 2, 3, 100].map((latencyMs, i) => ({ queryId: `q${i}`,
      retrievedCandidateIds: [], scores: [], latencyMs, memoryBytesEstimate: i * 10 }));
    expect(summarizeTournamentResourcesV1(rows)).toMatchObject({ p50Ms: 2, p95Ms: 100, p99Ms: 100,
      peakMemoryBytesEstimate: 30 });
    expect(() => summarizeTournamentResourcesV1([rows[0], rows[0]])).toThrow('RESOURCE_INPUT_INVALID');
  });
  describe('metrics calculations', () => {
    it('calculates recall@k correctly', () => {
      const retrieved = ['doc1', 'doc2', 'doc3', 'doc4', 'doc5'];
      const groundTruth = ['doc2', 'doc5', 'doc9'];

      // In top 3: only doc2 is present => 1 / 3 = 0.333...
      const r3 = calculateRecallAtK(retrieved, groundTruth, 3);
      expect(r3).toBeCloseTo(0.333, 2);

      // In top 5: doc2 and doc5 are present => 2 / 3 = 0.666...
      const r5 = calculateRecallAtK(retrieved, groundTruth, 5);
      expect(r5).toBeCloseTo(0.667, 2);
    });

    it('calculates nDCG@k correctly', () => {
      const groundTruth = ['doc1', 'doc2'];
      // Perfect order
      const perfect = ['doc1', 'doc2', 'doc3'];
      expect(calculateNdcgAtK(perfect, groundTruth, 3)).toBe(1.0);

      // Reversed order
      const reversed = ['doc2', 'doc1', 'doc3'];
      expect(calculateNdcgAtK(reversed, groundTruth, 3)).toBe(1.0);

      // Slower retrieval (rank 2 and 3)
      const subOptimal = ['docX', 'doc1', 'doc2'];
      const ndcg = calculateNdcgAtK(subOptimal, groundTruth, 3);
      expect(ndcg).toBeGreaterThan(0);
      expect(ndcg).toBeLessThan(1.0);
    });

    it('calculates percentiles accurately', () => {
      const latencies = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
      expect(calculatePercentile(latencies, 50)).toBe(50);
      expect(calculatePercentile(latencies, 90)).toBe(90);
      expect(calculatePercentile(latencies, 95)).toBe(100);
    });
  });

  describe('TournamentFsm', () => {
    it('enforces deterministic lifecycle transitions', () => {
      const fsm = new TournamentFsm();
      expect(fsm.state).toBe('REGISTERED');

      fsm.transitionTo('VALIDATED');
      expect(fsm.state).toBe('VALIDATED');

      fsm.transitionTo('CPU_VS_CPU');
      expect(fsm.state).toBe('CPU_VS_CPU');

      fsm.transitionTo('EVALUATED');
      expect(fsm.state).toBe('EVALUATED');

      fsm.transitionTo('SHADOW_CHALLENGER');
      expect(fsm.state).toBe('SHADOW_CHALLENGER');

      fsm.transitionTo('HUMAN_REVIEW');
      expect(fsm.state).toBe('HUMAN_REVIEW');

      fsm.transitionTo('PROMOTED');
      expect(fsm.state).toBe('PROMOTED');

      expect(fsm.history.length).toBe(6);
    });

    it('rejects invalid state transitions', () => {
      const fsm = new TournamentFsm();
      expect(() => fsm.transitionTo('CPU_VS_CPU')).toThrowError(/INVALID_FSM_TRANSITION/);
    });
  });

  describe('runRetrievalTournamentV1', () => {
    const queries: RetrievalBenchmarkQuery[] = [
      {
        queryId: 'q1',
        queryText: 'fourth amendment exclusionary rule',
        domain: 'constitutional_criminal',
        groundTruthCandidateIds: ['cand_c1', 'cand_c2'],
      },
      {
        queryId: 'q2',
        queryText: 'contractual indemnity breach of warranty',
        domain: 'commercial_contracts',
        groundTruthCandidateIds: ['cand_k1', 'cand_k2', 'cand_k3'],
      },
    ];

    const generateMockResults = (
      qualityMultiplier: number,
      baseLatency: number
    ): CompetitorQueryResult[] => [
      {
        queryId: 'q1',
        retrievedCandidateIds: qualityMultiplier > 0.8 ? ['cand_c1', 'cand_c2', 'other'] : ['other', 'cand_c1'],
        scores: qualityMultiplier > 0.8 ? [0.95, 0.88, 0.4] : [0.95, 0.88],
        latencyMs: baseLatency,
        memoryBytesEstimate: 1024 * 64,
      },
      {
        queryId: 'q2',
        retrievedCandidateIds: qualityMultiplier > 0.8 ? ['cand_k1', 'cand_k2', 'cand_k3'] : ['cand_k1', 'other'],
        scores: qualityMultiplier > 0.8 ? [0.91, 0.89, 0.85] : [0.91, 0.89],
        latencyMs: baseLatency * 1.1,
        memoryBytesEstimate: 1024 * 64,
      },
    ];

    it('compares overlap and shared scores by candidate identity', () => {
      const a = { queryId: 'q', retrievedCandidateIds: ['a', 'b'], scores: [3, 2], latencyMs: 1, memoryBytesEstimate: 0 };
      const b = { ...a, retrievedCandidateIds: ['b', 'a'], scores: [4, 6] };
      expect(compareRankedCandidatesV1(a, b, 2)).toMatchObject({ intersection: 2, jaccard: 1, pearson: 1 });
      expect(() => compareRankedCandidatesV1(a, { ...b, queryId: 'other' })).toThrow('IDENTITY_INVALID');
    });

    it('measures abstention calibration against explicit labels', () => {
      const report = evaluateAbstentionCalibrationV1([{ queryId: 'a', abstainProbability: 0, shouldAbstain: false },
        { queryId: 'b', abstainProbability: 1, shouldAbstain: true }]);
      expect(report.brier).toBe(0);
      expect(report.ece).toBe(0);
      expect(() => evaluateAbstentionCalibrationV1([{ queryId: 'a', abstainProbability: NaN, shouldAbstain: true }])).toThrow('ABSTENTION_INPUT_INVALID');
    });

    it('uses graded relevance and exposes unjudged hits', () => {
      const grades = { a: 3, b: 1, c: 0 };
      const ideal = calculateGradedRetrievalMetricsV1({ retrieved: ['a', 'b'], grades, k: 2 });
      const mixed = calculateGradedRetrievalMetricsV1({ retrieved: ['unknown', 'b'], grades, k: 2 });
      expect(ideal.ndcg).toBeCloseTo(1);
      expect(mixed).toMatchObject({ judgedCount: 1, unjudgedCount: 1, recall: 0.5, reciprocalRank: 0.5 });
      expect(mixed.ndcg).toBeLessThan(ideal.ndcg!);
      expect(calculateGradedRetrievalMetricsV1({ retrieved: [], grades: { c: 0 } }).recall).toBeNull();
      expect(() => calculateGradedRetrievalMetricsV1({ retrieved: ['a', 'a'], grades })).toThrow('GRADED_INPUT_INVALID');
    });

    it('separates added judged evidence from unknown hits in lane ablation', () => {
      const query = { ...queries[0], relevanceGrades: { a: 3, b: 2, c: 0 } };
      const row = { queryId: query.queryId, retrievedCandidateIds: ['a'], scores: [1], latencyMs: 1, memoryBytesEstimate: 0 };
      const input = { lane: 'graph', queries: [query], baseline: [row],
        withLane: [{ ...row, retrievedCandidateIds: ['a', 'b', 'c', 'unknown'], scores: [4, 3, 2, 1] }], iterations: 100 };
      const report = evaluateLaneAblationV1(input);
      expect(report.totals).toMatchObject({ addedCount: 3, addedRelevant: 1, addedNonRelevant: 1, addedUnjudged: 1 });
      const atOne = evaluateLaneAblationV1({ ...input, k: 1 });
      expect(atOne.pairedNdcgAtK.metric).toBe('ndcg@1');
      expect(atOne.totals.addedCount).toBe(0);
      expect(atOne.pairedNdcgAt10).toBeUndefined();
      expect(() => evaluateLaneAblationV1({ ...input, withLane: [] })).toThrow('COHORT_MISMATCH');
      expect(() => evaluateLaneAblationV1({ ...input, queries: [{ ...query, relevanceGrades: undefined }] })).toThrow('ABLATION_INPUT_INVALID');
    });

    it('reports relevant evidence displaced by an added lane', () => {
      const query = { ...queries[0], relevanceGrades: { a: 3, b: 2, c: 0 } };
      const row = { queryId: query.queryId, retrievedCandidateIds: ['a', 'b', 'unknown'],
        scores: [3, 2, 1], latencyMs: 1, memoryBytesEstimate: 0 };
      const result = evaluateLaneAblationV1({ lane: 'graph', queries: [query], baseline: [row],
        withLane: [{ ...row, retrievedCandidateIds: ['c', 'other', 'a'] }], k: 3, iterations: 100 });
      expect(result.totals).toMatchObject({ removedRelevant: 1, removedUnjudged: 1,
        baselineUnjudged: 1, withLaneUnjudged: 1, addedNonRelevant: 1 });
      expect(result.pairedNdcgAtK.aggregate.meanDelta).toBeLessThan(0);
    });

    it('reports reproducible paired intervals and worst domain without mixing query cohorts', () => {
      const baseline = generateMockResults(0.7, 10);
      const challenger = generateMockResults(0.9, 10);
      const input = { queries, baseline, challenger, iterations: 200, seed: 7 };
      const result = comparePairedTournamentRunsV1(input);
      expect(result).toEqual(comparePairedTournamentRunsV1(input));
      expect(result.aggregate.queryCount).toBe(2);
      expect(result.aggregate.meanDelta).toBeGreaterThan(0);
      expect(result.aggregate.confidence95).toHaveLength(2);
      expect(Object.keys(result.byDomain)).toHaveLength(2);
      expect(() => comparePairedTournamentRunsV1({ ...input, challenger: challenger.slice(1) })).toThrow('COHORT_MISMATCH');
    });

    it('resamples whole source groups across domains and rejects incomplete bindings', () => {
      const baseline = generateMockResults(0.7, 10);
      const challenger = generateMockResults(0.9, 10);
      const input = { queries, baseline, challenger, iterations: 100, seed: 7,
        sourceGroupByQuery: Object.fromEntries(queries.map(q => [q.queryId, 'same-source'])) };
      const result = comparePairedTournamentRunsV1(input);
      expect(result).toMatchObject({ resamplingUnit: 'SOURCE_GROUP', aggregate: { sourceGroupCount: 1, queryCount: 2 } });
      expect(result.aggregate.confidence95[0]).toBeCloseTo(result.aggregate.meanDelta);
      expect(result.aggregate.confidence95[1]).toBeCloseTo(result.aggregate.meanDelta);
      expect(() => comparePairedTournamentRunsV1({ ...input, sourceGroupByQuery: {} })).toThrow('SOURCE_GROUP_INVALID');
      expect(() => comparePairedTournamentRunsV1({ ...input, challenger: [{ ...challenger[0], scores: [NaN] }, ...challenger.slice(1)] }))
        .toThrow('BOOTSTRAP_RESULT_INVALID');
    });

    it('rejects partial, duplicate, foreign and invalid cohort results', () => {
      const results = Object.fromEntries(STANDARD_FIGHTERS.map((f) => [f.id, generateMockResults(0.9, 10)])) as Record<FighterId, CompetitorQueryResult[]>;
      const run = (rows: CompetitorQueryResult[]) => runRetrievalTournamentV1({ tournamentId: 'test', workspaceRevision: 'ws', benchmarkQueries: queries,
        fighterQueryResults: { ...results, fighter_a_pg_lexical: rows } });
      const [a, b] = results.fighter_a_pg_lexical;
      expect(() => run([a])).toThrow('QUERY_COVERAGE_MISMATCH');
      expect(() => run([a, a])).toThrow('QUERY_ID_INVALID');
      expect(() => run([a, { ...b, queryId: 'foreign' }])).toThrow('QUERY_ID_INVALID');
      expect(() => run([{ ...a, scores: [NaN, 0, 0] }, b])).toThrow('RESULT_INVALID');
      expect(() => run([{ ...a, scores: [] }, b])).toThrow('RESULT_INVALID');
    });

    it('keeps independently labeled no-answer queries out of retrieval quality averages', () => {
      const results = Object.fromEntries(STANDARD_FIGHTERS.map((f) => [f.id, generateMockResults(0.9, 10)])) as Record<FighterId, CompetitorQueryResult[]>;
      const input = { tournamentId: 'no-answer', workspaceRevision: 'ws', benchmarkQueries: queries, fighterQueryResults: results };
      const baseline = runRetrievalTournamentV1(input);
      const extra = { queryId: 'none', queryText: 'missing', domain: 'unknown', groundTruthCandidateIds: [], shouldAbstain: true };
      const expanded = Object.fromEntries(STANDARD_FIGHTERS.map((f) => [f.id, [...results[f.id], {
        queryId: 'none', retrievedCandidateIds: ['unrelated'], scores: [0.1], latencyMs: 10, memoryBytesEstimate: 0,
      }]])) as Record<FighterId, CompetitorQueryResult[]>;
      const receipt = runRetrievalTournamentV1({ ...input, benchmarkQueries: [...queries, extra], fighterQueryResults: expanded });
      expect(receipt.metrics.map((m) => m.recallAt10)).toEqual(baseline.metrics.map((m) => m.recallAt10));
      expect(() => runRetrievalTournamentV1({ ...input, benchmarkQueries: [...queries, { ...extra, shouldAbstain: false }], fighterQueryResults: expanded })).toThrow('QUERY_LABEL_INVALID');
      expect(() => runRetrievalTournamentV1({ ...input, benchmarkQueries: [...queries, { ...extra, groundTruthCandidateIds: ['conflict'] }], fighterQueryResults: expanded })).toThrow('QUERY_LABEL_INVALID');
    });

    it('reports absent feature evidence as ineligible and rejects a stale workspace', () => {
      const results = Object.fromEntries(STANDARD_FIGHTERS.map((f) => [f.id, generateMockResults(0.9, 10)])) as Record<FighterId, CompetitorQueryResult[]>;
      const input = { tournamentId: 'coverage', workspaceRevision: 'ws', benchmarkQueries: queries, fighterQueryResults: results };
      const receipt = runRetrievalTournamentV1(input);
      expect(receipt.featureCoverage).toHaveLength(5);
      expect(receipt.featureCoverage?.every((row) => !row.eligible && row.minimumObserved === null)).toBe(true);
      expect(receipt.winnerFighterId).toBe('fighter_a_pg_lexical');
      expect(() => runRetrievalTournamentV1({ ...input, customFighters: STANDARD_FIGHTERS.filter((f) => f.id !== 'fighter_a_pg_lexical') }))
        .toThrow('NO_ELIGIBLE_COMPETITOR');
      expect(() => runRetrievalTournamentV1({ ...input, featureSnapshotsByFighterAndQuery: {
        fighter_a_pg_lexical: { q1: { snapshot: { workspaceRevision: 'stale' }, queryFingerprint: buildQueryFingerprintV1({ requestId: 'q1', query: queries[0].queryText, normalizerRevision: 'test' }) } as never },
      } })).toThrow('TOURNAMENT_FEATURE_WORKSPACE_MISMATCH');
    });

    it('requires candidate-bound feature evidence before selecting a challenger', () => {
      const workspaceRevision = 'ws';
      const ids = ['cand_c1', 'cand_c2', 'cand_k1', 'cand_k2', 'cand_k3', 'other'];
      const ordinalMap = materializeCandidateOrdinalMap({ candidateSnapshotRevision: 'snapshot', workspaceRevision,
        producerRevision: 'fixture', candidates: ids.map((canonicalId) => ({ canonicalId, workspaceRevision,
          packetKey: `packet:${canonicalId}`, sourceRevision: 'source', treeNodeId: null, symbolVersionId: null,
          graphRevision: null, semanticRevision: 'semantic', degradedIdentity: false, evidenceRefs: ['fixture'] })) });
      const snapshot = materializeCandidateFeatureSnapshot({ ordinalMap, featureRevision: 'features', producerRevision: 'fixture',
        rows: ordinalMap.candidates.map((c) => ({ schema: 'atlas.candidate-feature-row.v1' as const,
          candidateOrdinal: c.candidateOrdinal, canonicalId: c.canonicalId, packetKey: c.packetKey,
          treeNodeId: c.treeNodeId, symbolVersionId: c.symbolVersionId, workspaceRevision, sourceRevision: c.sourceRevision,
          graphRevision: c.graphRevision, semanticRevision: c.semanticRevision, degradedIdentity: false,
          featureRevision: 'features', semanticRelevance: 1, lexicalRelevance: 1, astAffinity: 1, graphAuthority: 1,
          personalizedPageRank: 1, communityAffinity: 1, manifold4OrientationSimilarity: 1, crossEncoderRawScore: 1,
          crossEncoderCalibratedScore: 1, crossEncoderAvailable: true, domainAffinity: 1, executionUtility: null,
          memoryUtility: null, laneMask: ['semantic', 'lexical', 'ast', 'graph', 'manifold4', 'cross_encoder', 'domain'],
          evidenceRefs: ['fixture'] })) });
      const bindings = Object.fromEntries(queries.map((query) => {
        const queryFingerprint = buildQueryFingerprintV1({ requestId: query.queryId, query: query.queryText, normalizerRevision: 'fixture' });
        const boundSnapshot = materializeCandidateFeatureSnapshot({ ordinalMap, featureRevision: 'features', producerRevision: 'fixture',
          rows: snapshot.rows.map((row) => ({ ...row, evidenceRefs: [...row.evidenceRefs, `query-fingerprint:${queryFingerprint.checksum}`] })) });
        return [query.queryId, { snapshot: boundSnapshot, queryFingerprint }];
      }));
      const results = Object.fromEntries(STANDARD_FIGHTERS.map((f) => [f.id, generateMockResults(0.9, 10)])) as Record<FighterId, CompetitorQueryResult[]>;
      const input = { tournamentId: 'coverage', workspaceRevision, benchmarkQueries: queries, fighterQueryResults: results,
        featureSnapshotsByFighterAndQuery: { fighter_e_hybrid_rrf: bindings } };
      const receipt = runRetrievalTournamentV1(input);
      expect(receipt.winnerFighterId).toBe('fighter_e_hybrid_rrf');
      expect(receipt.featureCoverage?.find((r) => r.fighterId === 'fighter_e_hybrid_rrf')?.eligible).toBe(true);
      const missing = runRetrievalTournamentV1({ ...input, featureSnapshotsByFighterAndQuery: { fighter_e_hybrid_rrf: { q1: bindings.q1 } } });
      expect(missing.featureCoverage?.find((r) => r.fighterId === 'fighter_e_hybrid_rrf')?.eligible).toBe(false);
      expect(() => runRetrievalTournamentV1({ ...input, featureSnapshotsByFighterAndQuery: {
        fighter_e_hybrid_rrf: { ...bindings, q1: bindings.q2 },
      } })).toThrow('FEATURE_QUERY_MISMATCH');
      expect(() => runRetrievalTournamentV1({ ...input, featureSnapshotsByFighterAndQuery: {
        fighter_e_hybrid_rrf: { ...bindings, q1: { ...bindings.q1, snapshot } },
      } })).toThrow('FEATURE_QUERY_EVIDENCE_MISSING');
      expect(() => runRetrievalTournamentV1({ ...input, fighterQueryResults: { ...results,
        fighter_e_hybrid_rrf: [{ ...results.fighter_e_hybrid_rrf[0], retrievedCandidateIds: ['foreign'], scores: [1] }, results.fighter_e_hybrid_rrf[1]] } }))
        .toThrow('FEATURE_CANDIDATE_MISMATCH');
    });

    it('excludes no-answer labels from paired ranking intervals', () => {
      const rows = generateMockResults(0.9, 10);
      const extra = { queryId: 'none', queryText: 'missing', domain: 'unknown', groundTruthCandidateIds: [], shouldAbstain: true };
      const augmented = [...rows, { queryId: 'none', retrievedCandidateIds: [], scores: [], latencyMs: 1, memoryBytesEstimate: 0 }];
      const result = comparePairedTournamentRunsV1({ queries: [...queries, extra], baseline: augmented, challenger: augmented, iterations: 100 });
      expect(result.abstentionQueryCount).toBe(1);
      expect(result.aggregate.queryCount).toBe(2);
      expect(result.byDomain.unknown).toBeUndefined();
    });

    it('evaluates all 5 competitors and selects the tournament winner', () => {
      const fighterQueryResults: Record<FighterId, CompetitorQueryResult[]> = {
        fighter_a_pg_lexical: generateMockResults(0.7, 12.0),
        fighter_b_dense_vector: generateMockResults(0.85, 25.0),
        fighter_c_avx2_hamming: generateMockResults(0.6, 1.5),
        fighter_d_graphrag_csr: generateMockResults(0.75, 18.0),
        fighter_e_hybrid_rrf: generateMockResults(0.95, 28.0),
      };

      const receipt = runRetrievalTournamentV1({
        tournamentId: 'tourn_parent_atlas_2026_01',
        workspaceRevision: 'git_rev_abc123',
        benchmarkQueries: queries,
        fighterQueryResults,
        slaTargetMs: 50.0,
        approvalDecision: {
          approved: true,
          approvedBy: 'operator@deeds-atlas.internal',
        },
      });

      expect(receipt.schema).toBe('atlas.retrieval-tournament-receipt.v1');
      expect(receipt.receiptChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
      expect(receipt.competitors.length).toBe(5);
      expect(receipt.metrics.length).toBe(5);
      expect(receipt.matchups.length).toBe(10); // 5 choose 2 = 10 matchups

      // Unqualified challengers remain ineligible even when their score is higher.
      expect(receipt.winnerFighterId).toBe('fighter_a_pg_lexical');
      expect(receipt.winnerMetrics.passedSla).toBe(true);
      expect(receipt.canPromote).toBe(false);
      expect(receipt.reviewStatus).toBe('APPROVED');
      expect(receipt.reviewedBy).toBe('operator@deeds-atlas.internal');
      expect(receipt.fsmFinalState).toBe('REJECTED');

      // Check Parent Atlas invariants
      expect(receipt.writesPerformed).toBe(false);
      expect(receipt.canonicalStoreMutated).toBe(false);
    });

    it('rejects promotion if winner breaches SLA', () => {
      const fighterQueryResults: Record<FighterId, CompetitorQueryResult[]> = {
        fighter_a_pg_lexical: generateMockResults(0.5, 80.0),
        fighter_b_dense_vector: generateMockResults(0.5, 90.0),
        fighter_c_avx2_hamming: generateMockResults(0.5, 70.0),
        fighter_d_graphrag_csr: generateMockResults(0.5, 85.0),
        fighter_e_hybrid_rrf: generateMockResults(0.5, 95.0),
      };

      const receipt = runRetrievalTournamentV1({
        tournamentId: 'tourn_parent_atlas_sla_fail',
        workspaceRevision: 'git_rev_xyz789',
        benchmarkQueries: queries,
        fighterQueryResults,
        slaTargetMs: 20.0, // Strict SLA
        approvalDecision: {
          approved: true,
          approvedBy: 'operator@deeds-atlas.internal',
        },
      });

      expect(receipt.winnerMetrics.passedSla).toBe(false);
      expect(receipt.canPromote).toBe(false);
      expect(receipt.fsmFinalState).toBe('REJECTED');
    });
  });
});
