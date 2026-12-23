import {
  readGraphV2RetrievalFanoutStrictV1,
  type GraphV2FanoutCandidateV1,
  type GraphV2FanoutSeedV1,
} from './graph-v2-retrieval-fanout-v1.js';
import type { CandidateReverseIndexV1 } from '../features/canonical-candidate-v1.js';
import type { CompiledCandidateOrdinalBitsetGateV1 } from '../features/candidate-ordinal-bitset-selection-v1.js';

const SHA256_REVISION = /^sha256:[0-9a-f]{64}$/i;
const MAX_DEPTH = 3;
const MAX_FRONTIER = 64;
const MAX_CANDIDATES = 64;
const MAX_BOUNDED_CANDIDATES = 512;
const MAX_BOUNDED_SEEDS = 100;
const READ_CONCURRENCY = 4;

export type GraphV2TraversalCandidateV1 = GraphV2FanoutCandidateV1 & {
  traversalDepth: number;
  relationPathIds: string[];
};

export interface GraphV2TraversalReaderV1 {
  read(input: {
    seeds: readonly GraphV2FanoutSeedV1[];
    repoId?: string;
    workspaceRevision: string;
    graphRevision: string;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<GraphV2FanoutCandidateV1[]>;
}

export interface GraphV2TraversalBudgetV1 {
  maxVisitedNodes: number;
  maxExpandedEdges: number;
  signal?: AbortSignal;
}

interface GraphV2TraversalInputV1 {
  seeds: readonly GraphV2FanoutSeedV1[];
  repoId?: string;
  workspaceRevision: string;
  graphRevision: string;
  maxDepth?: number;
  limit?: number;
  fanoutPerNode?: number;
  budget?: GraphV2TraversalBudgetV1;
  eligibility?: { index: CandidateReverseIndexV1; gate: CompiledCandidateOrdinalBitsetGateV1 };
}

export async function executeGraphV2BoundedTraversalV1(input: GraphV2TraversalInputV1,
  reader: GraphV2TraversalReaderV1 = { read: readGraphV2RetrievalFanoutStrictV1 }): Promise<GraphV2TraversalCandidateV1[]> {
  return (await executeGraphV2TraversalWithUsageV1(input, reader)).candidates;
}

export async function executeGraphV2TraversalWithUsageV1(input: GraphV2TraversalInputV1,
  reader: GraphV2TraversalReaderV1 = { read: readGraphV2RetrievalFanoutStrictV1 }) {
  const usage = { graphHops: 0, visitedNodes: 0, expandedEdges: 0, readerCalls: 0, budgetExhausted: false };
  const finish = (candidates: GraphV2TraversalCandidateV1[]) => ({ candidates, usage });
  const budget = input.budget ?? { maxVisitedNodes: MAX_FRONTIER * MAX_DEPTH + MAX_FRONTIER,
    maxExpandedEdges: MAX_FRONTIER * MAX_CANDIDATES * MAX_DEPTH };
  if (!Number.isSafeInteger(budget.maxVisitedNodes) || budget.maxVisitedNodes < 0 ||
      !Number.isSafeInteger(budget.maxExpandedEdges) || budget.maxExpandedEdges < 0)
    throw Error('GRAPH_V2_TRAVERSAL_BUDGET_INVALID');
  if ((input.maxDepth !== undefined && (!Number.isSafeInteger(input.maxDepth) || input.maxDepth < 0)) ||
      (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1)) ||
      (input.fanoutPerNode !== undefined && (!Number.isSafeInteger(input.fanoutPerNode) || input.fanoutPerNode < 1 || input.fanoutPerNode > MAX_CANDIDATES)))
    throw Error('GRAPH_V2_TRAVERSAL_LIMIT_INVALID');
  const checkAbort = () => { if (budget.signal?.aborted) throw Error('GRAPH_V2_TRAVERSAL_ABORTED'); };
  checkAbort();
  if (input.eligibility && (input.eligibility.index.ordinalMapChecksum !== input.eligibility.gate.ordinalMapChecksum ||
      input.eligibility.index.workspaceRevision !== input.workspaceRevision || input.eligibility.gate.workspaceRevision !== input.workspaceRevision))
    throw Error('GRAPH_V2_ELIGIBILITY_SCOPE_MISMATCH');
  const eligible = (seed: GraphV2FanoutSeedV1) => {
    if (!input.eligibility) return true;
    const match = input.eligibility.index.lookupExact(seed);
    return match.status === 'UNIQUE' && input.eligibility.gate.filterTileOrdinals([match.candidateOrdinal], 1).length === 1;
  };
  if (!SHA256_REVISION.test(input.workspaceRevision) || !/^[a-f0-9]{64}$/i.test(input.graphRevision)) return finish([]);
  const maxDepth = Math.max(0, Math.min(MAX_DEPTH, Math.trunc(input.maxDepth ?? MAX_DEPTH)));
  const limit = Math.max(1, Math.min(input.budget ? MAX_BOUNDED_CANDIDATES : MAX_CANDIDATES, Math.trunc(input.limit ?? MAX_CANDIDATES)));
  const frontierLimit = input.budget ? MAX_BOUNDED_SEEDS : MAX_FRONTIER;
  const allSeeds = uniqueSeeds(input.seeds, !!input.budget).filter(eligible);
  const seeds = allSeeds.slice(0, Math.min(frontierLimit, budget.maxVisitedNodes));
  usage.visitedNodes = seeds.length;
  usage.budgetExhausted = seeds.length < allSeeds.length;
  let frontier = seeds.map((seed) => ({ seed, relationPathIds: [] as string[], confidence: 1 }));
  const bestPaths = new Map(seeds.map((seed) => [identityKey(seed), { depth: 0, confidence: 1, relationPathIds: [] as string[] }]));
  const candidates = new Map<string, GraphV2TraversalCandidateV1>();

  for (let depth = 1; depth <= maxDepth && frontier.length && candidates.size < limit; depth += 1) {
    const next = new Map<string, (typeof frontier)[number]>();
    for (let offset = 0; offset < frontier.length;) {
      checkAbort();
      if (usage.expandedEdges >= budget.maxExpandedEdges || usage.visitedNodes >= budget.maxVisitedNodes) {
        usage.budgetExhausted = true;
        return finish([...candidates.values()].sort((a,b) => a.traversalDepth-b.traversalDepth ||
          b.relationConfidence-a.relationConfidence || a.packetKey.localeCompare(b.packetKey)).slice(0,limit));
      }
      const parentBatch = frontier.slice(offset, offset + Math.min(READ_CONCURRENCY,
        input.budget ? budget.maxExpandedEdges - usage.expandedEdges : READ_CONCURRENCY));
      offset += parentBatch.length;
      usage.graphHops = depth;
      usage.readerCalls += parentBatch.length;
      const pageLimit = input.budget
        ? Math.max(1, Math.min(input.fanoutPerNode ?? MAX_CANDIDATES, Math.floor((budget.maxExpandedEdges - usage.expandedEdges) / parentBatch.length)))
        : limit;
      const pages = await Promise.all(parentBatch.map(async (parent) => ({
        parent,
        hits: await reader.read({
          seeds: [parent.seed],
          repoId: input.repoId,
          workspaceRevision: input.workspaceRevision,
          graphRevision: input.graphRevision,
          limit: pageLimit,
          signal: input.budget?.signal,
        }),
      })));
      checkAbort();
      for (const { parent, hits } of pages) {
        if (input.budget && hits.length > pageLimit) throw Error('GRAPH_V2_READER_LIMIT_EXCEEDED');
        for (const hit of hits) {
          if (usage.expandedEdges >= budget.maxExpandedEdges) { usage.budgetExhausted = true; break; }
          usage.expandedEdges++;
          if (!eligible(hit)) continue;
          if (hit.workspaceRevision !== input.workspaceRevision || hit.graphRevision !== input.graphRevision
            || !SHA256_REVISION.test(hit.sourceRevision) || !hit.packetKey.trim() || !hit.sourceRef.trim()
            || !hit.relationId.trim() || !Number.isFinite(hit.relationConfidence)
            || hit.relationConfidence < 0 || hit.relationConfidence > 1) continue;
          const key = identityKey(hit);
          const relationPathIds = [...parent.relationPathIds, hit.relationId];
          const confidence = parent.confidence * hit.relationConfidence;
          const prior = bestPaths.get(key);
          if (prior && !isBetterPath(depth, confidence, relationPathIds, prior)) continue;
          if (!prior) {
            if (usage.visitedNodes >= budget.maxVisitedNodes) { usage.budgetExhausted = true; continue; }
            usage.visitedNodes++;
          }
          const path = { depth, confidence, relationPathIds };
          bestPaths.set(key, path);
          const candidate: GraphV2TraversalCandidateV1 = {
            ...hit,
            relationConfidence: confidence,
            traversalDepth: depth,
            relationPathIds,
          };
          candidates.set(key, candidate);
          const nextPrior = next.get(key);
          if (!nextPrior || isBetterPath(depth, confidence, relationPathIds, {
            depth,
            confidence: nextPrior.confidence,
            relationPathIds: nextPrior.relationPathIds,
          })) next.set(key, { seed: hit, relationPathIds, confidence });
        }
      }
    }
    frontier = [...next.values()].slice(0, frontierLimit);
  }

  return finish([...candidates.values()].sort((a, b) => a.traversalDepth - b.traversalDepth
    || b.relationConfidence - a.relationConfidence || a.packetKey.localeCompare(b.packetKey)).slice(0, limit));
}

function isBetterPath(
  depth: number,
  confidence: number,
  relationPathIds: readonly string[],
  previous: { depth: number; confidence: number; relationPathIds: readonly string[] },
): boolean {
  if (depth !== previous.depth) return depth < previous.depth;
  if (confidence !== previous.confidence) return confidence > previous.confidence;
  return relationPathIds.join('\u0000').localeCompare(previous.relationPathIds.join('\u0000')) < 0;
}

function uniqueSeeds(seeds: readonly GraphV2FanoutSeedV1[], preserveRank: boolean): GraphV2FanoutSeedV1[] {
  const unique = new Map<string, GraphV2FanoutSeedV1>();
  for (const seed of seeds) {
    if (!seed.packetKey.trim() || !seed.sourceRef.trim() || !SHA256_REVISION.test(seed.sourceRevision)) continue;
    unique.set(identityKey(seed), seed);
  }
  const result = [...unique.values()];
  return preserveRank ? result : result.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
}

function identityKey(value: Pick<GraphV2FanoutSeedV1, 'packetKey' | 'sourceRef' | 'sourceRevision'>): string {
  return `${value.packetKey}\u0000${value.sourceRef}\u0000${value.sourceRevision}`;
}
