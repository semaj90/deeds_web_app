import { createHash } from 'node:crypto';
import { HyperedgeV1Schema, type HyperedgeV1 } from '../../graph/hyperedge-contract.js';
import {
  indexWorkstationTraversalBySourceRefV1,
  traverseManifold4MultiHop,
  type Manifold4Adjacency,
  type Manifold4MultiHopResult,
  type Manifold4Node,
  type Manifold4TraversalOptions,
  type WorkstationSourceRefGroup,
} from '../topology/manifold4-traversal-v1.js';

export const KAG_QUICK_HOP_LIMITS_V1 = {
  maxDepth: 3,
  maxFrontier: 64,
  maxHyperedges: 32,
  maxSourceSpans: 12,
} as const;

export interface KagQuickHopInputV1 {
  seedCanonicalIds: readonly string[];
  hyperedges: readonly HyperedgeV1[];
  workspaceRevision: string;
  graphRevision: string;
  maxDepth?: number;
  maxFrontier?: number;
  maxHyperedges?: number;
  maxSourceSpans?: number;
}

export interface KagQuickHopPathV1 {
  hyperedgeId: string;
  predicate: string;
  fromCanonicalId: string;
  toCanonicalId: string;
  fromRole: string;
  toRole: string;
  depth: number;
  score: number;
}

export interface KagQuickHopReceiptV1 {
  schema: 'atlas.hypergraph-quick-hop-receipt.v1';
  seedCanonicalIds: string[];
  visitedCanonicalIds: string[];
  visitedHyperedgeIds: string[];
  visitedMemberIds: string[];
  paths: KagQuickHopPathV1[];
  depthReached: number;
  frontierPeak: number;
  budgetExhausted: boolean;
  workspaceRevision: string;
  graphRevision: string;
  evidenceRefs: string[];
  checksum: string;
}

export function quickHopEvidenceByTargetV1(paths: readonly KagQuickHopPathV1[]): Map<string, string[]> {
  const evidenceByTarget = new Map<string, Set<string>>();
  for (const path of paths) {
    if (!path.toCanonicalId.trim() || !path.hyperedgeId.trim()) continue;
    const evidence = evidenceByTarget.get(path.toCanonicalId) ?? new Set<string>();
    evidence.add(path.hyperedgeId);
    evidenceByTarget.set(path.toCanonicalId, evidence);
  }
  return new Map([...evidenceByTarget.entries()]
    .sort(([left], [right]) => compare(left, right))
    .map(([target, evidence]) => [target, [...evidence].sort(compare)]));
}

export interface KagQuickHopReaderV1 {
  readHyperedges(canonicalIds: readonly string[], snapshot: { workspaceRevision: string; graphRevision: string }): Promise<HyperedgeV1[]>;
}

/** Production composition point. Construction is side-effect free; the caller
 * still supplies the revision pair and decides when a governed traversal runs. */
export async function createPostgresKagQuickHopReaderV1(): Promise<KagQuickHopReaderV1> {
  const { readKagCodeHyperedgesStrictV1 } = await import('./kag-hypergraph-reader-v1.js');
  return { readHyperedges: readKagCodeHyperedgesStrictV1 };
}

const text = (value: string, name: string) => {
  const result = value.trim();
  if (!result) throw new Error(`KAG_QUICK_HOP_${name.toUpperCase()}_REQUIRED`);
  return result;
};

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const uniqueSorted = (values: readonly string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort(compare);
const checksum = (value: Omit<KagQuickHopReceiptV1, 'checksum'>) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Pure bounded incidence traversal. It accepts already-qualified HyperedgeV1
 * values and never hydrates source text, writes data, or creates pairwise cliques. */
export function runKagQuickHopV1(input: KagQuickHopInputV1): KagQuickHopReceiptV1 {
  const workspaceRevision = text(input.workspaceRevision, 'workspace_revision');
  const graphRevision = text(input.graphRevision, 'graph_revision');
  const seeds = uniqueSorted(input.seedCanonicalIds);
  if (seeds.length === 0) throw new Error('KAG_QUICK_HOP_SEEDS_REQUIRED');

  const limits = {
    maxDepth: input.maxDepth ?? KAG_QUICK_HOP_LIMITS_V1.maxDepth,
    maxFrontier: input.maxFrontier ?? KAG_QUICK_HOP_LIMITS_V1.maxFrontier,
    maxHyperedges: input.maxHyperedges ?? KAG_QUICK_HOP_LIMITS_V1.maxHyperedges,
    maxSourceSpans: input.maxSourceSpans ?? KAG_QUICK_HOP_LIMITS_V1.maxSourceSpans,
  };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value < 1) throw new Error(`KAG_QUICK_HOP_${name.toUpperCase()}_INVALID`);
  }
  const edges = input.hyperedges.map((edge) => HyperedgeV1Schema.parse(edge))
    .filter((edge) => edge.workspaceRevision === workspaceRevision && edge.graphRevision === graphRevision)
    .sort((a, b) => compare(a.hyperedgeId, b.hyperedgeId));
  const edgeByMember = new Map<string, HyperedgeV1[]>();
  for (const edge of edges) for (const participant of edge.participants) {
    const list = edgeByMember.get(participant.canonicalId) ?? [];
    list.push(edge);
    edgeByMember.set(participant.canonicalId, list);
  }

  const visitedIds = new Set(seeds);
  const visitedEdges = new Set<string>();
  const paths: KagQuickHopPathV1[] = [];
  const evidence = new Set<string>();
  let frontier = seeds.slice(0, limits.maxFrontier);
  let frontierPeak = frontier.length;
  let depthReached = 0;
  let budgetExhausted = seeds.length > limits.maxFrontier;

  for (let depth = 1; depth <= limits.maxDepth && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const from of frontier) {
      for (const edge of edgeByMember.get(from) ?? []) {
        if (visitedEdges.size >= limits.maxHyperedges && !visitedEdges.has(edge.hyperedgeId)) {
          budgetExhausted = true;
          break;
        }
        if (visitedEdges.has(edge.hyperedgeId)) continue;
        visitedEdges.add(edge.hyperedgeId);
        for (const ref of edge.evidenceRefs) {
          if (evidence.size < limits.maxSourceSpans) evidence.add(ref);
        }
        const origin = edge.participants.find((participant) => participant.canonicalId === from);
        for (const participant of edge.participants) {
          if (participant.canonicalId === from) continue;
          paths.push({
            hyperedgeId: edge.hyperedgeId, predicate: edge.predicate,
            fromCanonicalId: from, toCanonicalId: participant.canonicalId,
            fromRole: origin?.role ?? 'unknown', toRole: participant.role,
            depth, score: 1 / depth,
          });
          if (!visitedIds.has(participant.canonicalId)) {
            visitedIds.add(participant.canonicalId);
            next.push(participant.canonicalId);
          }
        }
      }
    }
    depthReached = depth;
    next.sort(compare);
    if (next.length > limits.maxFrontier) budgetExhausted = true;
    frontier = next.slice(0, limits.maxFrontier);
    frontierPeak = Math.max(frontierPeak, frontier.length);
  }
  const body = {
    schema: 'atlas.hypergraph-quick-hop-receipt.v1' as const,
    seedCanonicalIds: seeds,
    visitedCanonicalIds: [...visitedIds].sort(compare),
    visitedHyperedgeIds: [...visitedEdges].sort(compare),
    visitedMemberIds: [...visitedIds].sort(compare),
    paths: paths.sort((a, b) => a.depth - b.depth || compare(a.hyperedgeId, b.hyperedgeId) || compare(a.toCanonicalId, b.toCanonicalId)),
    depthReached, frontierPeak, budgetExhausted, workspaceRevision, graphRevision,
    evidenceRefs: [...evidence].sort(compare),
  };
  return { ...body, checksum: checksum(body) };
}

/** Coordinator seam for a future governed DB caller. The reader is injected so
 * this function is testable without a database and cannot silently select a
 * different revision. It collects bounded incidence pages, then delegates all
 * identity/path semantics to the pure engine above. */
export async function executeKagQuickHopV1(input: Omit<KagQuickHopInputV1, 'hyperedges'>, reader: KagQuickHopReaderV1): Promise<KagQuickHopReceiptV1> {
  const maxDepth = input.maxDepth ?? KAG_QUICK_HOP_LIMITS_V1.maxDepth;
  const maxFrontier = input.maxFrontier ?? KAG_QUICK_HOP_LIMITS_V1.maxFrontier;
  const maxHyperedges = input.maxHyperedges ?? KAG_QUICK_HOP_LIMITS_V1.maxHyperedges;
  let frontier = uniqueSorted(input.seedCanonicalIds).slice(0, maxFrontier);
  const collected = new Map<string, HyperedgeV1>();
  const seen = new Set(frontier);
  for (let depth = 0; depth < maxDepth && frontier.length > 0 && collected.size < maxHyperedges; depth++) {
    const page = await reader.readHyperedges(frontier, { workspaceRevision: input.workspaceRevision, graphRevision: input.graphRevision });
    const next: string[] = [];
    for (const edge of page) {
      if (edge.workspaceRevision !== input.workspaceRevision || edge.graphRevision !== input.graphRevision) {
        throw new Error('KAG_QUICK_HOP_READER_REVISION_MISMATCH');
      }
      if (collected.size >= maxHyperedges && !collected.has(edge.hyperedgeId)) break;
      collected.set(edge.hyperedgeId, edge);
      for (const participant of edge.participants) if (!seen.has(participant.canonicalId)) {
        seen.add(participant.canonicalId);
        next.push(participant.canonicalId);
      }
    }
    frontier = uniqueSorted(next).slice(0, maxFrontier);
  }
  return runKagQuickHopV1({ ...input, hyperedges: [...collected.values()] });
}

export interface KagQuickHopManifold4AlignedResultV1 {
  schema: 'atlas.kag-quick-hop-manifold4-aligned.v1';
  quickHopChecksum: string;
  workspaceRevision: string;
  graphRevision: string;
  manifoldTraversal: Manifold4MultiHopResult;
  sourceRefGroups: WorkstationSourceRefGroup[];
  evidenceByTarget: Record<string, string[]>;
  canonicalAuthority: false;
  writesPerformed: false;
}

/**
 * Align a bounded KAG quick-hop receipt with 4D topology manifold coordinates
 * (`x, y` 20x20 SOM, `z` centroid cosine depth, `w` GRPO reward) and group
 * discovered candidates by normalized workstation `(file_path, source_ref, source_revision)`.
 */
export function alignKagQuickHopWithManifold4V1(
  receipt: KagQuickHopReceiptV1,
  manifoldNodesByCanonicalId: ReadonlyMap<string, Manifold4Node> | Record<string, Manifold4Node>,
  options: Manifold4TraversalOptions = {},
): KagQuickHopManifold4AlignedResultV1 {
  const adjacencySets = new Map<string, Set<string>>();
  for (const path of receipt.paths) {
    let targets = adjacencySets.get(path.fromCanonicalId);
    if (!targets) {
      targets = new Set<string>();
      adjacencySets.set(path.fromCanonicalId, targets);
    }
    targets.add(path.toCanonicalId);
  }
  const adjacency: Manifold4Adjacency = {};
  for (const [from, targets] of adjacencySets.entries()) {
    adjacency[from] = [...targets].sort(compare);
  }

  const manifoldTraversal = traverseManifold4MultiHop(
    receipt.seedCanonicalIds,
    manifoldNodesByCanonicalId,
    adjacency,
    {
      maxHops: Math.max(1, receipt.depthReached),
      expectedWorkspaceRevision: receipt.workspaceRevision,
      ...options,
    },
  );
  const sourceRefGroups = indexWorkstationTraversalBySourceRefV1(manifoldTraversal.candidates);
  const evidenceMap = quickHopEvidenceByTargetV1(receipt.paths);

  return {
    schema: 'atlas.kag-quick-hop-manifold4-aligned.v1',
    quickHopChecksum: receipt.checksum,
    workspaceRevision: receipt.workspaceRevision,
    graphRevision: receipt.graphRevision,
    manifoldTraversal,
    sourceRefGroups,
    evidenceByTarget: Object.fromEntries(evidenceMap.entries()),
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
