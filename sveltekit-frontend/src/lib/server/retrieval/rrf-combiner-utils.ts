/**
 * RRF Combiner Utils: Merge ranked hits from multiple lanes into unified final score
 *
 * Algorithm:
 * 1. Deduplicate hits by ID across all lanes
 * 2. Sum RRF contributions for each hit across lanes
 * 3. Sort by final score descending
 * 4. Use metadata from highest-contributing lane for each hit
 */

import { fuseContributionsV1 } from './fusion-core-v1.js';
import { hasCompleteFusionIdentityEnvelope, type FusionContributionV1, type FusionIdentityEnvelopeV1 } from './fusion-contribution-v1.js';

/**
 * RF6/RF7: `combineRRFLanes` receives PRE-COMPUTED `rrfContribution` values per hit (this
 * caller, unlike rrf-fuse.ts, never sees raw rank+weight -- the contribution arithmetic already
 * happened upstream). `fuseContributionsV1` instead recomputes `weight / (k + rank)` from a
 * (weight, rank) pair internally. To delegate the cross-lane one-vote-per-lane + sum step to it
 * without re-deriving upstream's original k (which this module never knew and does not need to),
 * each hit's already-computed contribution is losslessly re-encoded as
 * `weight := contribution * (k + rank)` for THIS constant -- the algebra cancels for any chosen
 * k, so `fuseContributionsV1` recomputing `weight / (k + rank)` reproduces the original
 * `rrfContribution` bit-for-bit regardless of what k upstream actually used.
 */
const COMBINER_PSEUDO_K = 60;

export interface LaneContribution {
  lane: string;
  laneWeight: number;
  rank: number;
  rrfContribution: number;
}

export interface HitWithContributions {
  id: string;
  sourceId?: string;
  fusionKey?: string;
  executorId?: string;
  identityEnvelope?: FusionIdentityEnvelopeV1;
  identityStatus?: 'REVISION_QUALIFIED' | 'LANE_LOCAL_UNQUALIFIED';
  finalScore: number;
  contributions: LaneContribution[];
  primaryLane: string;
  primaryLaneContribution: number;
  metadata?: Record<string, unknown>;
  text?: string;
}

export interface CombinedRRFResult {
  id: string;
  /** Internal grouping key; unlike `id`, this is safe for map keys across lanes. */
  fusionKey: string;
  /** Original executor-local id, retained for source lookup and diagnostics. */
  sourceId?: string;
  executorId?: string;
  identityEnvelope?: FusionIdentityEnvelopeV1;
  identityStatus?: 'REVISION_QUALIFIED' | 'LANE_LOCAL_UNQUALIFIED';
  finalScore: number;
  sourceCount: number;
  sources: string[];
  metadata?: Record<string, unknown>;
  text?: string;
  rrfBreakdown: {
    lane: string;
    contribution: number;
  }[];
}

/**
 * Merge ranked hits from multiple lanes into unified final score via RRF
 *
 * @param lanedHits - Map of lane name → ranked hits with contributions
 * @returns Sorted array of combined results with final RRF scores
 */
export function combineRRFLanes(
  lanedHits: Map<string, Array<{
    id: string;
    rrfContribution: number;
    rank: number;
    metadata?: Record<string, unknown>;
    text?: string;
    logicalLane?: string;
    executorId?: string;
    identityEnvelope?: FusionIdentityEnvelopeV1;
  }>>
): CombinedRRFResult[] {
  // Backend ids are coordinates, not identity. Cross-lane fusion requires a complete,
  // revision-qualified envelope. Without one, isolate the hit by logical lane, executor,
  // and local id so equal-looking projection ids cannot merge distinct chunks.
  const hitAccumulator = new Map<string, HitWithContributions>();
  const contributions: FusionContributionV1[] = [];

  lanedHits.forEach((hits, laneName) => {
    hits.forEach(rawHit => {
      // Lane producers (Qdrant point ids, TurboVec) may emit numeric or missing ids at runtime
      // despite the string typing; fuseContributionsV1 requires a string canonicalId.
      if (rawHit.id === null || rawHit.id === undefined || String(rawHit.id).trim() === '') return;
      const hit = { ...rawHit, id: String(rawHit.id) };
      const logicalLane = (hit.logicalLane ?? laneName).trim() || laneName;
      const executorId = (hit.executorId ?? laneName).trim() || laneName;
      const envelope = hasCompleteFusionIdentityEnvelope(hit.identityEnvelope) ? hit.identityEnvelope : undefined;
      const identityKey = envelope
        ? `qualified:${JSON.stringify([
            envelope.canonicalId,
            envelope.symbolVersionId ?? null,
            envelope.packetKey ?? null,
            envelope.chunkId ?? null,
            envelope.sourceRef,
            envelope.sourceRevision,
            envelope.workspaceRevision,
            envelope.representationId,
            String(envelope.representationRevision),
          ])}`
        : `local:${JSON.stringify([logicalLane, executorId, hit.id])}`;
      const outputId = hit.id;
      const clampedRank = Math.max(1, hit.rank);
      contributions.push({
        canonicalId: identityKey,
        logicalLane,
        rank: clampedRank,
        weight: hit.rrfContribution * (COMBINER_PSEUDO_K + clampedRank),
        executorId,
        provenanceRefs: [executorId],
        ...(envelope ? { identityEnvelope: envelope } : {}),
      });

      if (!hitAccumulator.has(identityKey)) {
        hitAccumulator.set(identityKey, {
          id: outputId,
          sourceId: hit.id,
          fusionKey: identityKey,
          executorId,
          ...(envelope ? { identityEnvelope: envelope } : {}),
          identityStatus: envelope ? 'REVISION_QUALIFIED' : 'LANE_LOCAL_UNQUALIFIED',
          finalScore: 0, // filled in from fuseContributionsV1's result below
          contributions: [],
          primaryLane: logicalLane,
          primaryLaneContribution: hit.rrfContribution,
          metadata: hit.metadata,
          text: hit.text
        });
      }

      const accumulated = hitAccumulator.get(identityKey)!;
      const existingLaneIndex = accumulated.contributions.findIndex(
        (contribution) => contribution.lane === logicalLane,
      );
      if (existingLaneIndex >= 0) {
        const existingLane = accumulated.contributions[existingLaneIndex]!;
        // A repeated projection from one logical lane is one vote. Keep the
        // strongest contribution so a worse duplicate cannot inflate or
        // replace the lane's evidence. (fuseContributionsV1 enforces the same
        // invariant independently on `contributions` above -- this loop's own
        // dedup is for the metadata/support bookkeeping it still owns.)
        if (hit.rrfContribution <= existingLane.rrfContribution) return;
        accumulated.contributions[existingLaneIndex] = {
          lane: logicalLane,
          laneWeight: 1.0,
          rank: hit.rank,
          rrfContribution: hit.rrfContribution,
        };
        if (hit.rrfContribution > accumulated.primaryLaneContribution) {
          accumulated.primaryLane = logicalLane;
          accumulated.primaryLaneContribution = hit.rrfContribution;
          accumulated.sourceId = hit.id;
          accumulated.executorId = executorId;
          if (envelope) accumulated.identityEnvelope = envelope;
          accumulated.metadata = hit.metadata;
        }
        return;
      }

      accumulated.contributions.push({
        lane: logicalLane,
        laneWeight: 1.0, // Will be set by caller if needed
        rank: hit.rank,
        rrfContribution: hit.rrfContribution
      });

      // Update primary lane if this contribution is larger
      if (hit.rrfContribution > accumulated.primaryLaneContribution) {
        accumulated.primaryLane = logicalLane;
        accumulated.primaryLaneContribution = hit.rrfContribution;
        accumulated.sourceId = hit.id;
        accumulated.executorId = executorId;
        if (envelope) accumulated.identityEnvelope = envelope;
        accumulated.metadata = hit.metadata;
      }
    });
  });

  const fusedFinalScoreById = new Map(
    fuseContributionsV1(contributions, { k: COMBINER_PSEUDO_K }).map((c) => [c.canonicalId, c.fusionScore])
  );
  for (const [identityKey, hit] of hitAccumulator) {
    hit.finalScore = fusedFinalScoreById.get(identityKey) ?? 0;
  }

  // Sort by final score descending
  const sorted = Array.from(hitAccumulator.values()).sort(
    (a, b) => b.finalScore - a.finalScore
  );

  // Convert to output format with breakdown
  return sorted.map(hit => ({
    id: hit.id,
    fusionKey: hit.fusionKey!,
    sourceId: hit.sourceId,
    executorId: hit.executorId,
    identityEnvelope: hit.identityEnvelope,
    identityStatus: hit.identityStatus,
    finalScore: hit.finalScore,
    sourceCount: hit.contributions.length,
    sources: [...new Set(hit.contributions.map(c => c.lane))],
    metadata: hit.metadata,
    text: hit.text,
    rrfBreakdown: hit.contributions
      .map(c => ({ lane: c.lane, contribution: c.rrfContribution }))
      .sort((a, b) => b.contribution - a.contribution)
  }));
}

/**
 * Handle hit deduplication by ID
 * When same hit appears in multiple lanes, use metadata from highest-contributing lane
 *
 * Lane priority (by default): dense_vector > graph_authority > lexical > cache > temporal
 */
export function deduplicateByIdWithMetadata(
  laneName: string,
  laneIndex: number,
  hit: { id: string; rrfContribution: number; metadata?: Record<string, unknown> },
  existing: HitWithContributions
): HitWithContributions {
  // If current contribution is higher, promote metadata from this lane
  if (hit.rrfContribution > existing.primaryLaneContribution) {
    return {
      ...existing,
      primaryLane: laneName,
      primaryLaneContribution: hit.rrfContribution,
      metadata: hit.metadata || existing.metadata
    };
  }

  // Otherwise keep existing
  return existing;
}

/**
 * Sort results by final RRF score descending
 */
export function sortByRRFScoreDescending(
  results: CombinedRRFResult[]
): CombinedRRFResult[] {
  return [...results].sort((a, b) => b.finalScore - a.finalScore);
}

/**
 * Filter results by minimum RRF score threshold
 */
export function filterByMinScore(
  results: CombinedRRFResult[],
  minScore: number = 0.001
): CombinedRRFResult[] {
  return results.filter(r => r.finalScore >= minScore);
}

/**
 * Preserve original signal metadata for transparency
 * Returns hits with both signals (from original retrieval) and rrfBreakdown (from RRF fusion)
 */
export function attachSignalMetadata(
  result: CombinedRRFResult,
  originalSignals: Record<string, unknown>
): CombinedRRFResult & { signals: Record<string, unknown> } {
  return {
    ...result,
    signals: originalSignals
  };
}

/**
 * Unit test: verify hit deduplication and score summation
 */
export function testRRFCombiner(): {
  pass: boolean;
  tests: Array<{ name: string; pass: boolean }>;
} {
  const tests: Array<{ name: string; pass: boolean }> = [];
  const qualified = (id: string): FusionIdentityEnvelopeV1 => ({
    canonicalId: id,
    packetKey: id,
    chunkId: `chunk:${id}`,
    sourceRef: `src/${id}.ts`,
    sourceRevision: `sha256:${'a'.repeat(64)}`,
    workspaceRevision: `sha256:${'b'.repeat(64)}`,
    representationId: 'semantic_768',
    representationRevision: 'eg2-v1',
    identityResolutionSource: 'fixture-canonical-binding',
  });

  // Test 1: Hit appears in multiple lanes
  const test1Lanes = new Map([
    ['dense_vector', [
      { id: 'auth:session:validator', rrfContribution: 0.015, rank: 3, metadata: { source: 'dense' }, identityEnvelope: qualified('auth:session:validator') }
    ]],
    ['graph_authority', [
      { id: 'auth:session:validator', rrfContribution: 0.012, rank: 5, metadata: { source: 'graph' }, identityEnvelope: qualified('auth:session:validator') }
    ]]
  ]);
  const test1Result = combineRRFLanes(test1Lanes);
  tests.push({
    name: 'Hit appears in multiple lanes: scores sum to 0.027',
    pass: test1Result.length === 1 && Math.abs(test1Result[0].finalScore - 0.027) < 1e-10 && test1Result[0].sourceCount === 2
  });

  // Test 2: Hit appears in one lane only
  const test2Lanes = new Map([
    ['cache', [
      { id: 'cache:hit:acme', rrfContribution: 0.025, rank: 2, metadata: { source: 'cache' } }
    ]],
    ['lexical', []]
  ]);
  const test2Result = combineRRFLanes(test2Lanes);
  tests.push({
    name: 'Hit appears in one lane only: score is 0.025',
    pass: test2Result.length === 1 && Math.abs(test2Result[0].finalScore - 0.025) < 1e-10 && test2Result[0].sourceCount === 1
  });

  // Test 3: All lanes contribute
  const test3Lanes = new Map([
    ['dense_vector', [{ id: 'consensus:hit', rrfContribution: 0.015, rank: 1, identityEnvelope: qualified('consensus:hit') }]],
    ['graph_authority', [{ id: 'consensus:hit', rrfContribution: 0.012, rank: 2, identityEnvelope: qualified('consensus:hit') }]],
    ['lexical', [{ id: 'consensus:hit', rrfContribution: 0.008, rank: 3, identityEnvelope: qualified('consensus:hit') }]],
    ['cache', [{ id: 'consensus:hit', rrfContribution: 0.010, rank: 4, identityEnvelope: qualified('consensus:hit') }]],
    ['temporal', [{ id: 'consensus:hit', rrfContribution: 0.006, rank: 5, identityEnvelope: qualified('consensus:hit') }]]
  ]);
  const test3Result = combineRRFLanes(test3Lanes);
  tests.push({
    name: 'All lanes contribute: score is 0.051',
    pass: test3Result.length === 1 && Math.abs(test3Result[0].finalScore - 0.051) < 1e-10 && test3Result[0].sourceCount === 5
  });

  // Test 4: Sorted output
  const test4Lanes = new Map([
    ['dense_vector', [
      { id: 'a', rrfContribution: 0.051, rank: 1 },
      { id: 'b', rrfContribution: 0.027, rank: 2 },
      { id: 'c', rrfContribution: 0.025, rank: 3 },
      { id: 'd', rrfContribution: 0.012, rank: 4 },
      { id: 'e', rrfContribution: 0.008, rank: 5 }
    ]]
  ]);
  const test4Result = combineRRFLanes(test4Lanes);
  const isSorted = test4Result[0].finalScore >= test4Result[1].finalScore && test4Result[1].finalScore >= test4Result[2].finalScore;
  tests.push({
    name: 'Sorted output: highest score first',
    pass: test4Result.length === 5 && isSorted
  });

  // Test 5: Empty lanes
  const test5Lanes = new Map([
    ['dense_vector', [] as any[]],
    ['graph_authority', [] as any[]]
  ]);
  const test5Result = combineRRFLanes(test5Lanes);
  tests.push({
    name: 'Empty lanes return empty result',
    pass: test5Result.length === 0
  });

  // Test 6: Metadata from highest-contributing lane
  const test6Lanes = new Map([
    ['dense_vector', [{ id: 'x', rrfContribution: 0.02, rank: 1, metadata: { high: true }, identityEnvelope: qualified('x') }]],
    ['lexical', [{ id: 'x', rrfContribution: 0.005, rank: 10, metadata: { high: false }, identityEnvelope: qualified('x') }]]
  ]);
  const test6Result = combineRRFLanes(test6Lanes);
  tests.push({
    name: 'Metadata from highest-contributing lane',
    pass: test6Result.length === 1 && (test6Result[0].metadata as any)?.high === true
  });

  const allPass = tests.every(t => t.pass);
  return { pass: allPass, tests };
}
