import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from './canonical-candidate-v1.js';
import {
  materializeCandidateFeatureSnapshotFromQasRowsV1,
  materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1,
  materializeCandidateFeatureSnapshotFromRetrievalRowsV1,
} from './retrieval-router-to-candidate-feature-snapshot-v1.js';
import { produceAceFeatureSnapshotV1 } from '../context/ace-feature-snapshot-producer-v1.js';
import { admitCurrentGraphFeatureSnapshotV1 } from '../graph/graph-feature-snapshot-contract-v1.js';
import type { AtlasPageRankReceiptV1 } from '../graph/atlas-rapids-pagerank-client.js';

const bits = Array.from({ length: 32 }, () => 0 as const);

const ordinalMap = materializeCandidateOrdinalMap({
  candidateSnapshotRevision: 'snapshot:r1',
  workspaceRevision: '1',
  producerRevision: 'ordinal-producer:r1',
  candidates: [{
    canonicalId: 'canonical:1',
    packetKey: 'packet:1',
    sourceRef: 'src/file.ts',
    treeNodeId: 'tree:1',
    symbolVersionId: 'symbol:1',
    workspaceRevision: '1',
    sourceRevision: 'source:r1',
    graphRevision: 'graph:r1',
    semanticRevision: 'semantic:r1',
    degradedIdentity: false,
    evidenceRefs: ['evidence:1'],
    representationBindings: [],
  }],
});

const routerRow = {
  schema: 'atlas.retrieval-router-feature-row.v1' as const,
  candidateOrdinal: 0,
  canonicalId: 'canonical:1',
  packetKey: 'packet:1',
  sourceRef: 'src/file.ts',
  sourceRevision: 'source:r1',
  treeNodeId: 'tree:1',
  sourceVersionReceiptId: null,
  reconciliationReceiptId: null,
  workspaceRevision: 1,
  featureRevision: 'feature:r1',
  graphRevision: 'graph:r1',
  semantic: { representationId: 'semantic_768' as const, representationRevision: 'semantic:r1', dimension: 768 as const, cosine: 0.9 },
  latent: null,
  structure: { hasFunction: true, hasCall: false, hasDatabaseAccess: false, hasNetworkCall: false, hasTest: false, hasErrorHandler: false, astPatternMask: bits },
  ontology: { mask: bits, classes: [] },
  lexical: { nounDensity: null, verbDensity: null, identifierOverlap: null, bm25Score: 0.4, bm42ChallengerScore: null },
  graph: { pageRank: 0.2, personalizedPageRank: null, degree: 1, communityId: null, hopDistance: null },
  cluster: { kmeansClusterId: null, kmeansProbability: null, somRow: null, somCol: null, somDistance: null },
  temporal: { recency: null, changeFrequency: null, mutationStatus: 'FRESH' as const },
  evidence: { groundingExact: true, validatorPassed: true, authorityWeight: 0.8, evidenceRefs: ['evidence:1'] },
  flattenedTags: [],
  rowDigest: 'a'.repeat(64),
};

describe('retrieval-router to candidate feature snapshot adapter', () => {
  it('joins admitted graph scores by packet and preserves nulls', () => {
    const graphAdmission = admitCurrentGraphFeatureSnapshotV1({
      workspaceRevision: '1', graphRevision: 'graph:r1', ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
      projectionBinding: { projectionRevision: 'projection:r1', nodeTableHash: 'nodes', edgeTableHash: 'edges' },
      graphManifestStatus: 'SEALED_CURRENT', expectedPacketKeys: ['packet:1'],
      rows: [{ packetKey: 'packet:1', graphNodeKey: 'node:1', sourceRef: 'src/file.ts', sourceRevision: 'source:r1', graphRevision: 'graph:r1', pagerank: null,
        personalizedPageRank: 0.37, communityId: null, algorithmRevisions: ['ppr:r1'] }],
    });
    const receipt: AtlasPageRankReceiptV1 = {
      schema: 'atlas.graph-pagerank-receipt.v1', operation: 'personalized_pagerank',
      backend: 'cugraph.pagerank', algorithmRevision: 'ppr:r1', graphRevision: 'graph:r1',
      projectionRevision: 'projection:r1', nodeTableHash: 'nodes', edgeTableHash: 'edges',
      seedChecksum: 'seed', seedCount: 1, candidateFilterCount: 1, alpha: 0.85, tol: 1e-6,
      maxIter: 100, didConverge: true, precomputedOutWeight: false, cacheHit: false,
      nodeCount: 1, edgeCount: 1, timings: { kernelMs: 1, resultSelectMs: 1 },
      results: [{ rank: 1, gpuNodeId: 0, nodeKey: 'node:1', packetKey: 'packet:1', score: 0.37 }],
    };
    const personalizedPageRank = { receipt, expectedSeedChecksum: 'seed', expectedProjectionRevision: 'projection:r1',
      expectedNodeTableHash: 'nodes', expectedEdgeTableHash: 'edges' };
    for (const patch of [{ sourceRef: 'other.ts' }, { sourceRevision: 'stale' }, { sourceRevision: undefined }]) {
      expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
        ordinalMap, rows: [routerRow], laneMaskByOrdinal: { '0': ['graph'] },
        producerRevision: 'snapshot:r1',
        graphAdmission: { ...graphAdmission, rows: graphAdmission.rows.map(row => ({ ...row, ...patch })) },
      })).toThrow(patch.sourceRevision === undefined && 'sourceRevision' in patch
        ? 'GRAPH_FEATURE_PROVENANCE_REQUIRED' : 'ACE_GRAPH_FEATURE_SOURCE_IDENTITY_MISMATCH');
    }
    const base = {
      ordinalMap, rows: [routerRow], laneMaskByOrdinal: { '0': ['semantic', 'graph'] },
      producerRevision: 'snapshot:r1', graphAdmission,
    } satisfies Parameters<typeof materializeCandidateFeatureSnapshotFromRetrievalRowsV1>[0];
    expect(materializeCandidateFeatureSnapshotFromRetrievalRowsV1(base).rows[0]?.personalizedPageRank).toBeNull();
    const snapshot = materializeCandidateFeatureSnapshotFromRetrievalRowsV1({ ...base, personalizedPageRank });
    expect(snapshot.rows[0]?.personalizedPageRank).toBe(0.37);
    expect(snapshot.rows[0]?.graphAuthority).toBeNull();
    const aceInput = {
      ...base, requestId: 'request:1', tokenBudget: 1024, retrievalPolicyRevision: 'policy:r1',
      acePlaybookRevision: 'playbook:r1', representationRevision: 'semantic:r1', graphRevision: 'graph:r1',
      personalizedPageRank,
    };
    expect(produceAceFeatureSnapshotV1(aceInput).snapshot.rows[0]?.personalizedPageRank).toBe(0.37);
    expect(() => produceAceFeatureSnapshotV1({ ...aceInput, graphRevision: 'stale' }))
      .toThrow('ACE_FEATURE_GRAPH_REVISION_MISMATCH');
    for (const invalid of [
      { ...personalizedPageRank, expectedSeedChecksum: 'stale' },
      { ...personalizedPageRank, receipt: { ...receipt, nodeTableHash: 'other-nodes' }, expectedNodeTableHash: 'other-nodes' },
      { ...personalizedPageRank, receipt: { ...receipt, didConverge: false } },
      { ...personalizedPageRank, receipt: { ...receipt, results: [{ ...receipt.results[0]!, nodeKey: 'foreign' }] } },
      { ...personalizedPageRank, receipt: { ...receipt, results: [...receipt.results, ...receipt.results] } },
      { ...personalizedPageRank, receipt: { ...receipt, results: [{ ...receipt.results[0]!, score: NaN }] } },
    ]) expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({ ...base, personalizedPageRank: invalid }))
      .toThrow('ACE_GRAPH_PPR');
    for (const invalid of [
      { ...graphAdmission, status: 'BLOCKED_CURRENT_GRAPH' as const, reason: 'historical' },
      { ...graphAdmission, workspaceRevision: 'stale' },
      { ...graphAdmission, ordinalMapChecksum: 'stale' },
      { ...graphAdmission, graphRevision: 'stale' },
      { ...graphAdmission, rows: [{ ...graphAdmission.rows[0]!, packetKey: 'foreign' }] },
      { ...graphAdmission, rows: [{ ...graphAdmission.rows[0]!, algorithmRevisions: [] }] },
    ]) {
      expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
        ordinalMap, rows: [routerRow], laneMaskByOrdinal: { '0': ['graph'] },
        producerRevision: 'snapshot:r1', graphAdmission: invalid,
      })).toThrow(/ACE_GRAPH_ADMISSION|GRAPH_FEATURE_IDENTITY_MISMATCH|GRAPH_FEATURE_PROVENANCE_REQUIRED/);
    }
    const missingNode = { ...graphAdmission, rows: [{ ...graphAdmission.rows[0]!, graphNodeKey: undefined }] };
    expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({ ...base, graphAdmission: missingNode, personalizedPageRank }))
      .toThrow('GRAPH_FEATURE_PROVENANCE_REQUIRED');
  });

  it('does not promote router-only PageRank without a graph admission', () => {
    const snapshot = materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap, rows: [routerRow], laneMaskByOrdinal: { '0': ['semantic'] },
      producerRevision: 'snapshot:r1',
    });
    expect(snapshot.rows[0]?.graphAuthority).toBeNull();
    expect(snapshot.rows[0]?.personalizedPageRank).toBeNull();
  });
  it('preserves ordinal-map identity and explicit revisions', () => {
    const snapshot = materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap,
      rows: [routerRow],
      laneMaskByOrdinal: { '0': ['semantic', 'lexical', 'graph'] },
      producerRevision: 'snapshot-producer:r1',
    });

    expect(snapshot.rows[0]).toMatchObject({
      candidateOrdinal: 0,
      canonicalId: 'canonical:1',
      sourceRevision: 'source:r1',
      workspaceRevision: '1',
      featureRevision: 'feature:r1',
    });
    expect(snapshot.identityAuthority).toBe(false);
  });

  it('keeps unbound historical personalized scores unavailable', () => {
    const snapshot = materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap, rows: [{ ...routerRow, graph: { ...routerRow.graph, personalizedPageRank: 0.91 } }],
      laneMaskByOrdinal: { '0': ['graph'] }, producerRevision: 'snapshot:r1',
    });
    expect(snapshot.rows[0]?.personalizedPageRank).toBeNull();
  });

  it('rejects nullable workspace lineage instead of coercing it', () => {
    expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap,
      rows: [{ ...routerRow, workspaceRevision: null }],
      laneMaskByOrdinal: { '0': ['semantic'] },
      producerRevision: 'snapshot-producer:r1',
    })).toThrow('ACE_FEATURE_ROW_WORKSPACE_REVISION_MISMATCH:0');
  });

  it('rejects source identity and semantic representation revision drift', () => {
    expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap,
      rows: [{ ...routerRow, sourceRef: 'src/other.ts' }],
      laneMaskByOrdinal: { '0': ['semantic'] },
      producerRevision: 'snapshot-producer:r1',
    })).toThrow('ACE_FEATURE_ROW_SOURCE_REF_MISMATCH:0');

    expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap,
      rows: [{
        ...routerRow,
        semantic: { ...routerRow.semantic, representationRevision: 'semantic:r2' },
      }],
      laneMaskByOrdinal: { '0': ['semantic'] },
      producerRevision: 'snapshot-producer:r1',
    })).toThrow('ACE_FEATURE_ROW_SEMANTIC_REVISION_MISMATCH:0');
  });

  it('rejects source revision drift against the ordinal map', () => {
    expect(() => materializeCandidateFeatureSnapshotFromRetrievalRowsV1({
      ordinalMap,
      rows: [{ ...routerRow, sourceRevision: 'source:stale' }],
      laneMaskByOrdinal: { '0': ['semantic'] },
      producerRevision: 'producer:r1',
    })).toThrow('ACE_FEATURE_ROW_SOURCE_REVISION_MISMATCH:0');
  });

  it('builds a deterministic snapshot from revision-qualified QAS rows', () => {
    const qasInput: Parameters<typeof materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1>[0] = {
      candidateSnapshotRevision: 'snapshot:qas:r1',
      producerRevision: 'qas-snapshot-producer:r1',
      laneMaskByCanonicalId: { 'symbol:qas:1': ['semantic', 'lexical', 'graph'] },
      rows: [{
        schema: 'atlas.qas.candidate-feature.v1',
        requestId: 'request:qas:1',
        canonicalId: 'symbol:qas:1',
        packetKey: 'packet:qas:1',
        symbolVersionId: 'symbol:qas:1',
        sourceRef: 'src/qas.ts',
        workspaceRevision: 'workspace:qas:r1',
        sourceRevision: 'source:qas:r1',
        graphRevision: 'graph:qas:r1',
        featureRevision: 'feature:qas:r1',
        representationRevision: 'semantic:qas:r1',
        policyRevision: 'policy:qas:r1',
        taskKind: 'retrieval',
        domainClass: null,
        somRevision: null,
        features: {
          semanticAffinity: 0.9,
          lexicalAffinity: 0.5,
          graphAuthority: 0.2,
          astAffinity: 0.1,
          processAffinity: 0.2,
          domainAffinity: 0.3,
          priorExecutionSuccess: 0.4,
          reuseProbability: 0.5,
          recency: 0.6,
        },
        logicalLanes: ['semantic'],
        fusedRank: 1,
        rerankScore: 0.9,
        evidenceRefs: ['evidence:qas:1'],
      }],
    };
    const snapshot = materializeCandidateFeatureSnapshotFromQasRowsV1(qasInput);
    const generated = materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1(qasInput);
    const preserved = materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1({
      ...qasInput, ordinalMap: generated.ordinalMap,
    });
    expect(preserved.ordinalMap).toBe(generated.ordinalMap);
    expect(() => materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1({
      ...qasInput, ordinalMap: { ...generated.ordinalMap, candidateSnapshotRevision: 'stale' },
    })).toThrow();
    const substituted = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: generated.ordinalMap.candidateSnapshotRevision,
      workspaceRevision: generated.ordinalMap.workspaceRevision,
      producerRevision: 'fixture:substitution',
      candidates: [{
        canonicalId: 'symbol:qas:1', packetKey: 'packet:qas:1', sourceRef: 'src/qas.ts',
        treeNodeId: null, symbolVersionId: 'symbol:qas:1', workspaceRevision: 'workspace:qas:r1',
        sourceRevision: 'source:other', graphRevision: 'graph:qas:r1', semanticRevision: 'semantic:qas:r1',
        degradedIdentity: false, evidenceRefs: ['evidence:qas:1'], representationBindings: [],
      }],
    });
    expect(() => materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1({
      ...qasInput, ordinalMap: substituted,
    })).toThrow('ACE_QAS_ORDINAL_IDENTITY_MISMATCH');
    const graph = admitCurrentGraphFeatureSnapshotV1({
      workspaceRevision: generated.ordinalMap.workspaceRevision, graphRevision: 'graph:qas:r1',
      ordinalMapChecksum: generated.ordinalMap.ordinalMapChecksum, graphManifestStatus: 'SEALED_CURRENT',
      projectionBinding: { projectionRevision: 'projection:r1', nodeTableHash: 'nodes:r1', edgeTableHash: 'edges:r1' },
      expectedPacketKeys: ['packet:qas:1'],
      rows: [{ packetKey: 'packet:qas:1', graphNodeKey: 'node:qas:1', sourceRef: 'src/qas.ts',
        sourceRevision: 'source:qas:r1', graphRevision: 'graph:qas:r1', pagerank: 0.37,
        personalizedPageRank: null, communityId: null, algorithmRevisions: ['pagerank:r1'] }],
    });
    const graphInput = { ...qasInput, ordinalMap: generated.ordinalMap, graphAdmission: graph };
    const graphRow = materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1({
      ...graphInput, laneMaskByCanonicalId: { 'symbol:qas:1': ['semantic', 'lexical'] },
    }).snapshot.rows[0];
    expect(graphRow?.graphAuthority).toBe(0.37);
    expect(graphRow?.laneMask).toContain('graph');
    expect(graphRow?.personalizedPageRank).toBeNull();
    expect(() => materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1({
      ...graphInput, graphAdmission: { ...graph, ordinalMapChecksum: 'stale' },
    })).toThrow('ACE_GRAPH_ADMISSION_SCOPE_MISMATCH');
    expect(() => materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1({
      ...graphInput, graphAdmission: { ...graph, rows: [{ ...graph.rows[0]!, sourceRevision: 'stale' }] },
    })).toThrow('ACE_GRAPH_FEATURE_SOURCE_IDENTITY_MISMATCH');

    expect(snapshot.rows[0]).toMatchObject({
      canonicalId: 'symbol:qas:1',
      sourceRevision: 'source:qas:r1',
      workspaceRevision: 'workspace:qas:r1',
      semanticRelevance: 0.9,
    });
  });

  it('composes the server-owned snapshot into ACE admission without writes', () => {
    const result = produceAceFeatureSnapshotV1({
      ordinalMap,
      rows: [routerRow],
      laneMaskByOrdinal: { '0': ['semantic', 'lexical', 'graph'] },
      producerRevision: 'snapshot-producer:r1',
      requestId: 'request:ace:1',
      tokenBudget: 1024,
      retrievalPolicyRevision: 'retrieval-policy:r1',
      acePlaybookRevision: 'ace-playbook:r1',
      representationRevision: 'semantic:r1',
      graphRevision: 'graph:r1',
    });

    expect(result.snapshot.ordinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(result.admission.manifest.v1.snapshotId).toBe('snapshot:r1');
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);
  });
});
