import { z } from 'zod';

import {
  assertCandidateOrdinalMapIntegrityV1,
  candidateOrdinalMapV1Schema,
  materializeCandidateOrdinalMap,
  type CandidateOrdinalMapV1,
} from './canonical-candidate-v1.js';
import {
  materializeCandidateFeatureSnapshot,
  type CandidateFeatureRowV1,
  type CandidateFeatureSnapshotV1,
} from './candidate-feature-snapshot-v1.js';
import {
  RetrievalRouterFeatureRowV1Schema,
  type RetrievalRouterFeatureRowV1,
} from '../contracts/retrieval-router-feature-row-v1.js';
import {
  QueryAdaptiveFeatureRowV1Schema,
  type QueryAdaptiveFeatureRowV1,
} from '../retrieval/query-adaptive-feature-compiler.js';
import {
  graphFeatureSnapshotAdmissionV1Schema,
  type GraphFeatureSnapshotAdmissionV1,
} from '../graph/graph-feature-snapshot-contract-v1.js';
import type { AtlasPageRankReceiptV1 } from '../graph/atlas-rapids-pagerank-client.js';

const lane = z.enum([
  'semantic', 'lexical', 'ast', 'graph', 'manifold4', 'cross_encoder', 'domain', 'execution', 'memory',
]);
export type CandidateFeatureLaneV1 = z.infer<typeof lane>;

/**
 * Converts the existing retrieval-router rows into the ACE snapshot contract.
 * Identity and revisions come from the already validated ordinal map; feature
 * values come only from the corresponding router row. No lineage is inferred.
 */
export function materializeCandidateFeatureSnapshotFromRetrievalRowsV1(input: {
  ordinalMap: z.input<typeof candidateOrdinalMapV1Schema>;
  rows: readonly z.input<typeof RetrievalRouterFeatureRowV1Schema>[];
  laneMaskByOrdinal: Readonly<Record<string, readonly CandidateFeatureLaneV1[]>>;
  producerRevision: string;
  graphAdmission?: GraphFeatureSnapshotAdmissionV1;
  personalizedPageRank?: {
    receipt: AtlasPageRankReceiptV1;
    expectedSeedChecksum: string;
    expectedProjectionRevision: string;
    expectedNodeTableHash: string;
    expectedEdgeTableHash: string;
  };
}): CandidateFeatureSnapshotV1 {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  const rows = input.rows.map((row) => RetrievalRouterFeatureRowV1Schema.parse(row));
  if (rows.length !== ordinalMap.rowCount) {
    throw new Error(`ACE_FEATURE_SNAPSHOT_ROW_COUNT_MISMATCH:${rows.length}:${ordinalMap.rowCount}`);
  }
  const graph = input.graphAdmission ? graphFeatureSnapshotAdmissionV1Schema.parse(input.graphAdmission) : null;
  if (graph && (graph.status !== 'ADMITTED' || graph.workspaceRevision !== ordinalMap.workspaceRevision ||
      graph.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum)) {
    throw new Error('ACE_GRAPH_ADMISSION_SCOPE_MISMATCH');
  }
  const graphRows = new Map(graph?.rows.map(row => [row.packetKey, row]) ?? []);
  const ppr = input.personalizedPageRank;
  const pprScores = new Map<string, number>();
  if (ppr) {
    const r = ppr.receipt;
    if (!graph?.projectionBinding || r.schema !== 'atlas.graph-pagerank-receipt.v1' ||
        r.operation !== 'personalized_pagerank' || r.backend !== 'cugraph.pagerank' ||
        !r.didConverge || !r.algorithmRevision || !ppr.expectedSeedChecksum ||
        r.seedChecksum !== ppr.expectedSeedChecksum ||
        !ppr.expectedProjectionRevision || r.projectionRevision !== ppr.expectedProjectionRevision ||
        !ppr.expectedNodeTableHash || r.nodeTableHash !== ppr.expectedNodeTableHash ||
        !ppr.expectedEdgeTableHash || r.edgeTableHash !== ppr.expectedEdgeTableHash ||
        r.graphRevision !== graph.graphRevision || r.projectionRevision !== graph.projectionBinding.projectionRevision ||
        r.nodeTableHash !== graph.projectionBinding.nodeTableHash || r.edgeTableHash !== graph.projectionBinding.edgeTableHash)
      throw new Error('ACE_GRAPH_PPR_RECEIPT_MISMATCH');
    const nodeKeys = new Set<string>();
    for (const result of r.results) {
      if (!result.packetKey || !graphRows.has(result.packetKey) || pprScores.has(result.packetKey) ||
          !result.nodeKey || graphRows.get(result.packetKey)?.graphNodeKey !== result.nodeKey || nodeKeys.has(result.nodeKey) ||
          !Number.isFinite(result.score) || result.score < 0) throw new Error('ACE_GRAPH_PPR_RESULT_MISMATCH');
      nodeKeys.add(result.nodeKey);
      pprScores.set(result.packetKey, result.score);
    }
  }
  if (graph && (graphRows.size !== ordinalMap.rowCount || graph.rows.length !== ordinalMap.rowCount)) {
    throw new Error('ACE_GRAPH_ADMISSION_COHORT_MISMATCH');
  }

  const seen = new Set<number>();
  const featureRows = rows.map((row): CandidateFeatureRowV1 => {
    if (seen.has(row.candidateOrdinal)) throw new Error(`ACE_FEATURE_ROW_DUPLICATE_ORDINAL:${row.candidateOrdinal}`);
    seen.add(row.candidateOrdinal);
    const candidate = ordinalMap.candidates[row.candidateOrdinal];
    if (!candidate) throw new Error(`ACE_FEATURE_ROW_ORDINAL_NOT_IN_MAP:${row.candidateOrdinal}`);
    if (row.canonicalId !== candidate.canonicalId || row.packetKey !== candidate.packetKey) {
      throw new Error(`ACE_FEATURE_ROW_IDENTITY_MISMATCH:${row.candidateOrdinal}`);
    }
    if (row.sourceRef !== candidate.sourceRef) {
      throw new Error(`ACE_FEATURE_ROW_SOURCE_REF_MISMATCH:${row.candidateOrdinal}`);
    }
    if (row.sourceRevision === null || row.sourceRevision !== candidate.sourceRevision) {
      throw new Error(`ACE_FEATURE_ROW_SOURCE_REVISION_MISMATCH:${row.candidateOrdinal}`);
    }
    if (row.treeNodeId !== null && row.treeNodeId !== candidate.treeNodeId) {
      throw new Error(`ACE_FEATURE_ROW_TREE_IDENTITY_MISMATCH:${row.candidateOrdinal}`);
    }
    if (row.workspaceRevision === null || String(row.workspaceRevision) !== candidate.workspaceRevision) {
      throw new Error(`ACE_FEATURE_ROW_WORKSPACE_REVISION_MISMATCH:${row.candidateOrdinal}`);
    }
    if (row.graphRevision !== candidate.graphRevision) {
      throw new Error(`ACE_FEATURE_ROW_GRAPH_REVISION_MISMATCH:${row.candidateOrdinal}`);
    }
    if (row.semantic.representationRevision !== candidate.semanticRevision) {
      throw new Error(`ACE_FEATURE_ROW_SEMANTIC_REVISION_MISMATCH:${row.candidateOrdinal}`);
    }
    const graphRow = graphRows.get(row.packetKey);
    if (graphRow && (graphRow.pagerank !== null || graphRow.personalizedPageRank !== null) &&
        (!candidate.sourceRef || graphRow.sourceRef !== candidate.sourceRef ||
         !candidate.sourceRevision || graphRow.sourceRevision !== candidate.sourceRevision)) {
      throw new Error('ACE_GRAPH_FEATURE_SOURCE_IDENTITY_MISMATCH');
    }
    if (graph && (!graphRow || graph.graphRevision !== candidate.graphRevision ||
        graphRow.graphRevision !== candidate.graphRevision ||
        ((graphRow.pagerank !== null || graphRow.personalizedPageRank !== null) && !graphRow.algorithmRevisions.length))) {
      throw new Error(`ACE_GRAPH_ADMISSION_IDENTITY_MISMATCH:${row.candidateOrdinal}`);
    }

    const laneMask = lane.array().parse(input.laneMaskByOrdinal[String(row.candidateOrdinal)] ?? []);
    if (laneMask.length === 0) throw new Error(`ACE_FEATURE_ROW_LANE_MASK_MISSING:${row.candidateOrdinal}`);
    return {
      schema: 'atlas.candidate-feature-row.v1',
      candidateOrdinal: row.candidateOrdinal,
      canonicalId: row.canonicalId,
      packetKey: row.packetKey,
      sourceRef: candidate.sourceRef,
      treeNodeId: candidate.treeNodeId,
      symbolVersionId: candidate.symbolVersionId,
      workspaceRevision: candidate.workspaceRevision,
      sourceRevision: candidate.sourceRevision,
      graphRevision: row.graphRevision,
      semanticRevision: row.semantic.representationRevision,
      featureRevision: row.featureRevision,
      representationBindings: candidate.representationBindings,
      semanticRelevance: row.semantic.cosine,
      lexicalRelevance: row.lexical.bm25Score,
      astAffinity: null,
      graphAuthority: graph ? graphRow!.pagerank : null,
      personalizedPageRank: pprScores.get(row.packetKey) ?? null,
      communityAffinity: null,
      manifold4OrientationSimilarity: null,
      crossEncoderRawScore: null,
      crossEncoderCalibratedScore: null,
      crossEncoderAvailable: false,
      domainAffinity: row.ontology.classes.length > 0 ? row.evidence.authorityWeight : null,
      executionUtility: null,
      memoryUtility: null,
      laneMask,
      degradedIdentity: false,
      evidenceRefs: row.evidence.evidenceRefs,
    };
  });

  return materializeCandidateFeatureSnapshot({
    ordinalMap,
    rows: featureRows,
    featureRevision: rows[0]?.featureRevision ?? `${input.producerRevision}:empty`,
    producerRevision: input.producerRevision,
  });
}

/**
 * Converts the existing revision-qualified QAS rows into the same snapshot
 * contract. QAS already owns the feature values and lineage; the ordinal map
 * is rebuilt deterministically from canonical identity and never trusted from
 * query order.
 */
export function materializeCandidateFeatureSnapshotFromQasRowsV1(input: {
  rows: readonly z.input<typeof QueryAdaptiveFeatureRowV1Schema>[];
  candidateSnapshotRevision: string;
  producerRevision: string;
  laneMaskByCanonicalId: Readonly<Record<string, readonly CandidateFeatureLaneV1[]>>;
}): CandidateFeatureSnapshotV1 {
  return materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1(input).snapshot;
}

export function materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1(input: {
  rows: readonly z.input<typeof QueryAdaptiveFeatureRowV1Schema>[];
  candidateSnapshotRevision: string;
  producerRevision: string;
  laneMaskByCanonicalId: Readonly<Record<string, readonly CandidateFeatureLaneV1[]>>;
  ordinalMap?: CandidateOrdinalMapV1;
  graphAdmission?: GraphFeatureSnapshotAdmissionV1;
}): { ordinalMap: CandidateOrdinalMapV1; snapshot: CandidateFeatureSnapshotV1 } {
  const rows = input.rows.map((row) => QueryAdaptiveFeatureRowV1Schema.parse(row));
  if (rows.length === 0) throw new Error('ACE_QAS_SNAPSHOT_EMPTY');
  const workspaceRevision = rows[0]!.workspaceRevision;
  const featureRevision = rows[0]!.featureRevision;
  if (input.ordinalMap) {
    assertCandidateOrdinalMapIntegrityV1(input.ordinalMap);
    if (input.ordinalMap.workspaceRevision !== workspaceRevision ||
        input.ordinalMap.candidateSnapshotRevision !== input.candidateSnapshotRevision ||
        input.ordinalMap.rowCount !== rows.length) throw new Error('ACE_QAS_ORDINAL_MAP_SCOPE_MISMATCH');
  }
  const ordinalMap = input.ordinalMap ?? materializeCandidateOrdinalMap({
    candidateSnapshotRevision: input.candidateSnapshotRevision,
    workspaceRevision,
    producerRevision: input.producerRevision,
    candidates: rows.map((row) => ({
      canonicalId: row.canonicalId,
      packetKey: row.packetKey,
      sourceRef: row.sourceRef,
      treeNodeId: null,
      symbolVersionId: row.symbolVersionId,
      workspaceRevision: row.workspaceRevision,
      sourceRevision: row.sourceRevision,
      graphRevision: row.graphRevision,
      semanticRevision: row.representationRevision,
      degradedIdentity: false,
      evidenceRefs: row.evidenceRefs,
      representationBindings: [],
    })),
  });
  const orderedCandidates = [...ordinalMap.candidates].sort((a, b) => a.canonicalId.localeCompare(b.canonicalId));
  const sourceRows = new Map(rows.map((row) => [row.canonicalId, row]));
  if (sourceRows.size !== rows.length) throw new Error('ACE_QAS_DUPLICATE_CANONICAL_ID');
  const graph = input.graphAdmission ? graphFeatureSnapshotAdmissionV1Schema.parse(input.graphAdmission) : null;
  if (graph && (graph.status !== 'ADMITTED' || graph.workspaceRevision !== workspaceRevision ||
      graph.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum)) throw new Error('ACE_GRAPH_ADMISSION_SCOPE_MISMATCH');
  const graphRows = new Map(graph?.rows.map(row => [row.packetKey, row]) ?? []);
  if (graph && (graphRows.size !== rows.length || graph.rows.length !== rows.length)) {
    throw new Error('ACE_GRAPH_ADMISSION_COHORT_MISMATCH');
  }
  if (graph) {
    const nodeKeys = graph.rows.flatMap(row => row.graphNodeKey ? [row.graphNodeKey] : []);
    if (new Set(nodeKeys).size !== nodeKeys.length) throw new Error('ACE_GRAPH_ADMISSION_DUPLICATE_NODE');
  }
  const mappedRows = orderedCandidates.map((candidate) => {
    const row = sourceRows.get(candidate.canonicalId);
    if (!row) throw new Error(`ACE_QAS_CANONICAL_ID_MISSING:${candidate.canonicalId}`);
    if (row.packetKey !== candidate.packetKey || row.sourceRef !== candidate.sourceRef ||
        row.symbolVersionId !== candidate.symbolVersionId || row.workspaceRevision !== candidate.workspaceRevision ||
        row.sourceRevision !== candidate.sourceRevision || row.graphRevision !== candidate.graphRevision ||
        row.representationRevision !== candidate.semanticRevision) {
      throw new Error(`ACE_QAS_ORDINAL_IDENTITY_MISMATCH:${candidate.candidateOrdinal}`);
    }
    const graphRow = row.packetKey ? graphRows.get(row.packetKey) : undefined;
    if (graph && (!graphRow || graph.graphRevision !== candidate.graphRevision ||
        graphRow.graphRevision !== candidate.graphRevision ||
        ((graphRow.pagerank !== null || graphRow.personalizedPageRank !== null) &&
          (!graph.projectionBinding || !graphRow.graphNodeKey || graphRow.sourceRef !== candidate.sourceRef ||
           graphRow.sourceRevision !== candidate.sourceRevision || !graphRow.algorithmRevisions.length)))) {
      throw new Error('ACE_GRAPH_FEATURE_SOURCE_IDENTITY_MISMATCH');
    }
    const laneMask = lane.array().parse(input.laneMaskByCanonicalId[row.canonicalId] ?? []);
    if (laneMask.length === 0) throw new Error(`ACE_QAS_LANE_MASK_MISSING:${row.canonicalId}`);
    if (graphRow?.pagerank != null && !laneMask.includes('graph')) laneMask.push('graph');
    return {
      schema: 'atlas.candidate-feature-row.v1' as const,
      candidateOrdinal: candidate.candidateOrdinal,
      canonicalId: candidate.canonicalId,
      packetKey: candidate.packetKey,
      sourceRef: candidate.sourceRef,
      treeNodeId: candidate.treeNodeId,
      symbolVersionId: candidate.symbolVersionId,
      workspaceRevision: candidate.workspaceRevision,
      sourceRevision: candidate.sourceRevision,
      graphRevision: candidate.graphRevision,
      semanticRevision: row.representationRevision,
      featureRevision: row.featureRevision,
      representationBindings: candidate.representationBindings,
      semanticRelevance: row.features.semanticAffinity,
      lexicalRelevance: row.features.lexicalAffinity,
      astAffinity: row.features.astAffinity,
      // Unqualified QAS observations cannot supply graph scores.
      graphAuthority: graphRow?.pagerank ?? null,
      personalizedPageRank: null,
      communityAffinity: null,
      manifold4OrientationSimilarity: null,
      crossEncoderRawScore: null,
      crossEncoderCalibratedScore: null,
      crossEncoderAvailable: false,
      domainAffinity: row.features.domainAffinity,
      executionUtility: row.features.priorExecutionSuccess,
      memoryUtility: row.features.reuseProbability,
      laneMask,
      degradedIdentity: false,
      evidenceRefs: row.evidenceRefs,
    };
  });
  const snapshot = materializeCandidateFeatureSnapshot({
    ordinalMap,
    rows: mappedRows,
    featureRevision,
    producerRevision: input.producerRevision,
  });
  return { ordinalMap, snapshot };
}
