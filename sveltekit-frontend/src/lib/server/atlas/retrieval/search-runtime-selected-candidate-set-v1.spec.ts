import { describe, expect, it } from 'vitest';
import { createSearchRuntime } from '../../retrieval/search-runtime.js';
import {
  candidateOrdinalMapChecksum,
  materializeCandidateOrdinalMap,
  materializeOpenSpecTaskOrdinalMapV1,
  ordinalUniverseMapV1Schema,
} from '../features/canonical-candidate-v1.js';
import { candidateFeatureSnapshotChecksum, materializeCandidateFeatureSnapshot } from '../features/candidate-feature-snapshot-v1.js';
import { buildAceContextManifestAdmissionV1 } from '../context/ace-context-manifest-admission-v1.js';
import {
  buildExternalDocContextManifestV1,
  buildExternalDocLexicalOrdinalMapV1,
} from '../docs/external-doc-context-manifest-v1.js';
import {
  buildSearchRuntimeSelectedCandidateSetV1,
  buildSearchRuntimeSelectedFeatureRowsV1,
  buildSearchRuntimeUniverseSelectedCandidateSetV1,
  fuseCrossCorpusUniverseSelectionsV1,
  verifySearchRuntimeSelectedCandidateSetV1,
  verifySearchRuntimeSelectedFeatureRowsV1,
  verifySearchRuntimeUniverseSelectedCandidateSetV1,
} from './search-runtime-selected-candidate-set-v1.js';

const WORKSPACE = `sha256:${'e'.repeat(64)}`;
const SOURCE_A = `sha256:${'a'.repeat(64)}`;
const SOURCE_B = `sha256:${'b'.repeat(64)}`;
const QUERY = '1'.repeat(64);

const ordinalMap = materializeCandidateOrdinalMap({
  candidates: [
    { canonicalId: 'packet:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null, workspaceRevision: WORKSPACE, sourceRevision: SOURCE_A },
    { canonicalId: 'packet:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null, workspaceRevision: WORKSPACE, sourceRevision: SOURCE_B },
  ],
  candidateSnapshotRevision: 'snapshot:r1',
  workspaceRevision: WORKSPACE,
  producerRevision: 'ordinal-owner:r1',
});

const selectedB = {
  candidateOrdinal: 1,
  canonicalId: 'packet:b',
  packetKey: 'packet:b',
  sourceRef: 'src/b.ts',
  sourceRevision: SOURCE_B,
  workspaceRevision: WORKSPACE,
  score: 0.91,
  evidenceRefs: ['ast:ref-b', 'semantic:ref-b'],
};

const featureSnapshot = materializeCandidateFeatureSnapshot({
  ordinalMap,
  featureRevision: 'features:r1',
  producerRevision: 'feature-owner:r1',
  rows: ordinalMap.candidates.map((candidate) => ({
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
    semanticRevision: candidate.semanticRevision,
    featureRevision: 'features:r1',
    laneMask: ['semantic'] as ('semantic')[],
    evidenceRefs: [`feature:${candidate.candidateOrdinal}`],
  })),
});

describe('SearchRuntimeSelectedCandidateSetV1', () => {
  it('rejects a re-checksummed feature row with substituted embedding provenance', () => {
    const selection = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap, requestId: 'request:r1', queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1', selectedCandidates: [selectedB],
    });
    const changed = structuredClone(featureSnapshot);
    changed.rows[1].representationBindings = [{ representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL',
      dimensions: 768, modelRevision: 'different-model', projectionKind: 'NONE', sourceRepresentationId: null,
      projectionRevision: null, normalized: true, available: true, availabilityReason: null }];
    changed.snapshotChecksum = candidateFeatureSnapshotChecksum({
      candidateSnapshotRevision: changed.candidateSnapshotRevision, ordinalMapChecksum: changed.ordinalMapChecksum,
      workspaceRevision: changed.workspaceRevision, featureRevision: changed.featureRevision, rows: changed.rows,
    });
    expect(() => buildSearchRuntimeSelectedFeatureRowsV1({ selection, ordinalMap, featureSnapshot: changed }))
      .toThrow('SELECTED_FEATURE_ROW_IDENTITY_REVISION_MISMATCH:1');
  });
  it.each(['graphRevision', 'semanticRevision', 'degradedIdentity'] as const)(
    'rejects a re-checksummed selected feature with mismatched %s', (field) => {
      const selection = buildSearchRuntimeSelectedCandidateSetV1({
        ordinalMap, requestId: 'request:r1', queryDigest: QUERY,
        retrievalPolicyRevision: 'search-policy:r1', selectedCandidates: [selectedB],
      });
      const changed = structuredClone(featureSnapshot);
      if (field === 'degradedIdentity') changed.rows[1].degradedIdentity = true;
      else changed.rows[1][field] = 'revision:other';
      changed.snapshotChecksum = candidateFeatureSnapshotChecksum({
        candidateSnapshotRevision: changed.candidateSnapshotRevision,
        ordinalMapChecksum: changed.ordinalMapChecksum,
        workspaceRevision: changed.workspaceRevision,
        featureRevision: changed.featureRevision,
        rows: changed.rows,
      });
      expect(() => buildSearchRuntimeSelectedFeatureRowsV1({ selection, ordinalMap, featureSnapshot: changed }))
        .toThrow('SELECTED_FEATURE_ROW_IDENTITY_REVISION_MISMATCH:1');
    },
  );
  it('binds a request-scoped hit to its original parent ordinal and map checksum', () => {
    const receipt = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap,
      requestId: 'request:r1',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [selectedB],
    });

    expect(receipt.selectedCandidates[0].candidateOrdinal).toBe(1);
    expect(receipt.parentOrdinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(receipt.selectedCount).toBe(1);
    expect(receipt.identityAuthority).toBe(false);
    expect(receipt.writesPerformed).toBe(false);
    expect(() => verifySearchRuntimeSelectedCandidateSetV1(receipt, ordinalMap)).not.toThrow();
    const changedParentMap = materializeCandidateOrdinalMap({
      candidates: [
        { canonicalId: 'packet:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null, workspaceRevision: WORKSPACE, sourceRevision: SOURCE_A },
        { canonicalId: 'packet:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null, workspaceRevision: WORKSPACE, sourceRevision: `sha256:${'c'.repeat(64)}` },
      ],
      candidateSnapshotRevision: 'snapshot:r1',
      workspaceRevision: WORKSPACE,
      producerRevision: 'ordinal-owner:r1',
    });
    expect(() => verifySearchRuntimeSelectedCandidateSetV1(receipt, changedParentMap))
      .toThrow('SELECTED_CANDIDATE_PARENT_MAP_BINDING_MISMATCH');
  });

  it('canonicalizes selection ordering and evidence refs for deterministic checksums', () => {
    const first = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap,
      requestId: 'request:r1',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [{ ...selectedB, evidenceRefs: ['semantic:ref-b', 'ast:ref-b', 'ast:ref-b'] }],
    });
    const second = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap,
      requestId: 'request:r1',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [{ ...selectedB, evidenceRefs: ['ast:ref-b', 'semantic:ref-b'] }],
    });
    expect(first.selectionChecksum).toBe(second.selectionChecksum);
  });

  it('rejects guessed or remapped ordinals and mismatched exact source identity', () => {
    expect(() => buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap, requestId: 'request:r1', queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [{ ...selectedB, candidateOrdinal: 0 }],
    })).toThrow('SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:0');

    expect(() => buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap, requestId: 'request:r1', queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [{ ...selectedB, sourceRevision: SOURCE_A }],
    })).toThrow('SELECTED_CANDIDATE_PARENT_IDENTITY_MISMATCH:1');
  });

  it('rejects duplicate candidates, empty selections, and tampered receipts', () => {
    const input = {
      ordinalMap, requestId: 'request:r1', queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1', selectedCandidates: [selectedB],
    };
    expect(() => buildSearchRuntimeSelectedCandidateSetV1({
      ...input, selectedCandidates: [selectedB, selectedB],
    })).toThrow('SELECTED_CANDIDATE_SET_DUPLICATE_IDENTITY');
    expect(() => buildSearchRuntimeSelectedCandidateSetV1({
      ...input, selectedCandidates: [],
    })).toThrow('SELECTED_CANDIDATE_SET_EMPTY');

    const receipt = buildSearchRuntimeSelectedCandidateSetV1(input);
    expect(() => verifySearchRuntimeSelectedCandidateSetV1({
      ...receipt, retrievalPolicyRevision: 'search-policy:tampered',
    }, ordinalMap)).toThrow('SELECTED_CANDIDATE_SELECTION_CHECKSUM_MISMATCH');
  });

  it('joins sparse request hits to the full feature snapshot without changing parent ordinals', () => {
    const selection = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap,
      requestId: 'request:r1',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [selectedB],
    });
    const selected = buildSearchRuntimeSelectedFeatureRowsV1({
      selection,
      ordinalMap,
      featureSnapshot,
    });

    expect(featureSnapshot.rowCount).toBe(ordinalMap.rowCount);
    expect(selected.selectedOrdinals).toEqual([1]);
    expect(selected.rows).toHaveLength(1);
    expect(selected.rows[0].candidateOrdinal).toBe(1);
    expect(selected.parentOrdinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(selected.selectionChecksum).toBe(selection.selectionChecksum);
    expect(selected.canonicalAuthority).toBe(false);
    expect(selected.writesPerformed).toBe(false);
    expect(() => verifySearchRuntimeSelectedFeatureRowsV1({
      receipt: selected, selection, ordinalMap, featureSnapshot,
    })).not.toThrow();
    expect(() => verifySearchRuntimeSelectedFeatureRowsV1({
      receipt: { ...selected, selectedRowsChecksum: '0'.repeat(64) },
      selection, ordinalMap, featureSnapshot,
    })).toThrow('SELECTED_FEATURE_ROWS_RECEIPT_BINDING_MISMATCH');
  });

  it('rejects feature snapshots from another parent map or with a changed row/checksum', () => {
    const selection = buildSearchRuntimeSelectedCandidateSetV1({
      ordinalMap,
      requestId: 'request:r1',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [selectedB],
    });
    const changedSnapshot = { ...featureSnapshot, snapshotChecksum: '0'.repeat(64) };
    expect(() => buildSearchRuntimeSelectedFeatureRowsV1({
      selection, ordinalMap, featureSnapshot: changedSnapshot,
    })).toThrow('SELECTED_FEATURE_SNAPSHOT_CHECKSUM_MISMATCH');

    const changedMap = materializeCandidateOrdinalMap({
      candidates: [
        { canonicalId: 'packet:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null, workspaceRevision: WORKSPACE, sourceRevision: SOURCE_A },
        { canonicalId: 'packet:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null, workspaceRevision: WORKSPACE, sourceRevision: `sha256:${'c'.repeat(64)}` },
      ],
      candidateSnapshotRevision: 'snapshot:r1',
      workspaceRevision: WORKSPACE,
      producerRevision: 'ordinal-owner:r1',
    });
    expect(() => buildSearchRuntimeSelectedFeatureRowsV1({
      selection, ordinalMap: changedMap, featureSnapshot,
    })).toThrow('SELECTED_CANDIDATE_PARENT_MAP_BINDING_MISMATCH');
  });

  it('supports corpus-aware OrdinalUniverseMapV1 selection for PACKET_CANDIDATE and EXTERNAL_DOC_CHUNK without packetKey coercion', () => {
    const packetUniverse = ordinalUniverseMapV1Schema.parse({
      universeKind: 'PACKET_CANDIDATE',
      ordinalMap,
    });
    if (packetUniverse.universeKind !== 'PACKET_CANDIDATE') throw new Error('expected PACKET_CANDIDATE');
    const packetSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: packetUniverse,
      requestId: 'request:universe-packet',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [selectedB],
    });
    expect(packetSelection.universeKind).toBe('PACKET_CANDIDATE');
    expect(() => verifySearchRuntimeUniverseSelectedCandidateSetV1(packetSelection, packetUniverse)).not.toThrow();

    const docRowIdentity = {
      schema: 'atlas.external-doc-verified-citation.v1' as const,
      chunkId: 'doc-chunk:1',
      pageId: 'doc-page:1',
      documentChunkOrdinal: 0,
      url: 'https://svelte.dev/docs/kit/routing',
      provider: 'svelte',
      product: 'sveltekit',
      productVersion: '2',
      sourceRevision: SOURCE_A,
      chunkEvidenceRevision: SOURCE_B,
      startByte: 0,
      endByte: 128,
      chunkChecksum: 'c'.repeat(64),
      sourceAuthority: 'OFFICIAL' as const,
      canonicalAuthority: false as const,
    };
    const docOrdinalMapChecksum = candidateOrdinalMapChecksum([docRowIdentity]);
    const docUniverse = ordinalUniverseMapV1Schema.parse({
      universeKind: 'EXTERNAL_DOC_CHUNK',
      ordinalMap: {
        schema: 'atlas.external-doc-lexical-ordinal-map.v1',
        universeKind: 'EXTERNAL_DOC_CHUNK',
        candidateSnapshotRevision: `sha256:${'f'.repeat(64)}`,
        queryChecksum: `sha256:${'1'.repeat(64)}`,
        rankingOwner: 'POSTGRES_FTS_ORDER_ONLY',
        candidates: [{ ...docRowIdentity, candidateOrdinal: 0, retrievalRank: 1 }],
        rowCount: 1,
        ordinalMapChecksum: docOrdinalMapChecksum,
        identityAuthority: false,
        canonicalAuthority: false,
      },
    });
    if (docUniverse.universeKind !== 'EXTERNAL_DOC_CHUNK') throw new Error('expected EXTERNAL_DOC_CHUNK');

    const docSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: docUniverse,
      requestId: 'request:universe-doc',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [{
        candidateOrdinal: 0,
        universeKind: 'EXTERNAL_DOC_CHUNK',
        chunkId: 'doc-chunk:1',
        pageId: 'doc-page:1',
        sourceRevision: SOURCE_A,
        chunkEvidenceRevision: SOURCE_B,
        chunkChecksum: 'c'.repeat(64),
        score: 0.87,
        evidenceRefs: ['fts:doc-chunk:1'],
      }],
    });
    expect(docSelection.universeKind).toBe('EXTERNAL_DOC_CHUNK');
    expect(docSelection.selection.selectedCandidates[0].chunkId).toBe('doc-chunk:1');
    expect(() => verifySearchRuntimeUniverseSelectedCandidateSetV1(docSelection, docUniverse)).not.toThrow();

    expect(() => buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: docUniverse,
      requestId: 'request:universe-doc-coerced',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [{
        candidateOrdinal: 0,
        universeKind: 'EXTERNAL_DOC_CHUNK',
        chunkId: 'doc-chunk:1',
        pageId: 'doc-page:1',
        sourceRevision: SOURCE_A,
        chunkEvidenceRevision: SOURCE_B,
        chunkChecksum: 'c'.repeat(64),
        score: 0.87,
        evidenceRefs: ['fts:doc-chunk:1'],
        packetKey: 'packet:coerced',
      } as never],
    })).toThrow();

    expect(() => verifySearchRuntimeUniverseSelectedCandidateSetV1(docSelection, packetUniverse))
      .toThrow('SELECTED_CANDIDATE_UNIVERSE_MISMATCH');
  });

  it('replays a mixed-corpus lexical-only SearchRuntime + ACE manifest pair without EG2 GPU inference', () => {
    const queryText = 'sveltekit load function error handling';
    const packetUniverse = ordinalUniverseMapV1Schema.parse({
      universeKind: 'PACKET_CANDIDATE',
      ordinalMap,
    });
    if (packetUniverse.universeKind !== 'PACKET_CANDIDATE') throw new Error('expected PACKET_CANDIDATE');
    const codeSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: packetUniverse,
      requestId: 'request:mixed-lexical-code',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'lexical-only-policy:v1',
      selectedCandidates: [selectedB],
    });
    const codeAce = buildAceContextManifestAdmissionV1({
      snapshot: featureSnapshot,
      requestId: 'request:mixed-lexical-code',
      selectedOrdinals: codeSelection.selection.selectedCandidates.map((c) => c.candidateOrdinal),
      tokenBudget: 2048,
      retrievalPolicyRevision: 'lexical-only-policy:v1',
      acePlaybookRevision: 'ace-playbook:v1',
      representationRevision: null,
      graphRevision: null,
    });
    expect(codeAce.manifest.v1.selectedNodeKeys).toEqual(['packet:b']);
    expect(codeAce.manifest.identityInput.evidenceRevisions.representationRevision).toBeNull();

    const readback = {
      schema: 'atlas.external-doc-citation-readback.v1' as const,
      status: 'VERIFIED' as const,
      blockers: [] as [],
      citations: [
        {
          schema: 'atlas.external-doc-verified-citation.v1' as const,
          chunkId: 'doc-chunk:svelte-load-1',
          pageId: 'doc-page:svelte-load',
          documentChunkOrdinal: 0,
          url: 'https://svelte.dev/docs/kit/load',
          provider: 'svelte',
          product: 'sveltekit',
          productVersion: '2',
          sourceRevision: SOURCE_A,
          chunkEvidenceRevision: SOURCE_B,
          startByte: 0,
          endByte: 64,
          chunkChecksum: 'c'.repeat(64),
          sourceAuthority: 'OFFICIAL' as const,
          canonicalAuthority: false as const,
          verifiedText: 'export async function load() { return {}; }',
        },
      ],
    };
    const docLexicalMap = buildExternalDocLexicalOrdinalMapV1({ readback, query: queryText });
    if (!docLexicalMap) throw new Error('expected external-doc lexical ordinal map');
    const docUniverse = ordinalUniverseMapV1Schema.parse({
      universeKind: 'EXTERNAL_DOC_CHUNK',
      ordinalMap: docLexicalMap,
    });
    if (docUniverse.universeKind !== 'EXTERNAL_DOC_CHUNK') throw new Error('expected EXTERNAL_DOC_CHUNK');
    const docSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: docUniverse,
      requestId: 'request:mixed-lexical-doc',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'lexical-only-policy:v1',
      selectedCandidates: [
        {
          candidateOrdinal: 0,
          universeKind: 'EXTERNAL_DOC_CHUNK',
          chunkId: 'doc-chunk:svelte-load-1',
          pageId: 'doc-page:svelte-load',
          sourceRevision: SOURCE_A,
          chunkEvidenceRevision: SOURCE_B,
          chunkChecksum: 'c'.repeat(64),
          score: 0.78,
          evidenceRefs: ['pg_fts:doc-chunk:svelte-load-1'],
        },
      ],
    });
    const docAce = buildExternalDocContextManifestV1({
      requestId: 'request:mixed-lexical-doc',
      query: queryText,
      tokenBudget: 2048,
      readback,
      candidateOrdinalMap: docLexicalMap,
    });
    if (!docAce) throw new Error('expected external-doc ContextManifestV2');
    expect(docAce.v1.selectedNodeKeys).toEqual(['doc-chunk:svelte-load-1']);
    expect(docAce.identityInput.evidenceRevisions.representationRevision).toBeNull();
    expect(docSelection.selection.selectedCandidates[0]).not.toHaveProperty('packetKey');
  });

  it('supports OPENSPEC_TASKCARD in OrdinalUniverseMapV1 selection without packetKey or chunkId coercion', async () => {
    const taskPath = 'openspec/changes/parent-atlas-governed-compute-fabric/tasks.md';
    const taskOrdinalMap = materializeOpenSpecTaskOrdinalMapV1({
      taskCards: [
        {
          stableKey: 'governed-compute:4.9',
          taskRevision: SOURCE_A,
          sourcePath: taskPath,
          sourceLine: 232,
          retrievalState: 'CURRENT',
        },
      ],
      taskFileHashes: { [taskPath]: SOURCE_B },
      workspaceRevision: WORKSPACE,
      sourcePopulationChecksum: `sha256:${'e'.repeat(64)}`,
      producerRevision: 'openspec-ordinal-owner:v1',
    });
    const taskUniverse = ordinalUniverseMapV1Schema.parse({
      universeKind: 'OPENSPEC_TASKCARD',
      ordinalMap: taskOrdinalMap,
    });
    if (taskUniverse.universeKind !== 'OPENSPEC_TASKCARD') throw new Error('expected OPENSPEC_TASKCARD');
    const row0 = taskOrdinalMap.candidates[0];

    const taskSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: taskUniverse,
      requestId: 'request:cross-corpus-rrf',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [
        {
          candidateOrdinal: 0,
          universeKind: 'OPENSPEC_TASKCARD',
          taskStableKey: row0.taskStableKey,
          taskRevision: row0.taskRevision,
          sourcePath: row0.sourcePath,
          sourceFileRevision: row0.sourceFileRevision,
          workspaceRevision: row0.workspaceRevision,
          taskCardChecksum: row0.taskCardChecksum,
          score: 0.94,
          evidenceRefs: ['openspec:governed-compute:4.9'],
        },
      ],
    });
    expect(taskSelection.universeKind).toBe('OPENSPEC_TASKCARD');
    expect(taskSelection.selection.selectedCandidates[0].taskStableKey).toBe('governed-compute:4.9');
    expect(() => verifySearchRuntimeUniverseSelectedCandidateSetV1(taskSelection, taskUniverse)).not.toThrow();

    expect(() =>
      buildSearchRuntimeUniverseSelectedCandidateSetV1({
        universeMap: taskUniverse,
        requestId: 'request:universe-openspec-coerced',
        queryDigest: QUERY,
        retrievalPolicyRevision: 'search-policy:r1',
        selectedCandidates: [
          {
            candidateOrdinal: 0,
            universeKind: 'OPENSPEC_TASKCARD',
            taskStableKey: row0.taskStableKey,
            taskRevision: row0.taskRevision,
            sourcePath: row0.sourcePath,
            sourceFileRevision: row0.sourceFileRevision,
            workspaceRevision: row0.workspaceRevision,
            taskCardChecksum: row0.taskCardChecksum,
            score: 0.94,
            evidenceRefs: ['openspec:governed-compute:4.9'],
            packetKey: 'packet:coerced',
          } as never,
        ],
      }),
    ).toThrow();

    // Cross-corpus RRF fusion across PACKET_CANDIDATE + OPENSPEC_TASKCARD without key coercion
    const packetUniverse = ordinalUniverseMapV1Schema.parse({ universeKind: 'PACKET_CANDIDATE', ordinalMap });
    if (packetUniverse.universeKind !== 'PACKET_CANDIDATE') throw new Error('expected PACKET_CANDIDATE');
    const packetSel = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: packetUniverse,
      requestId: 'request:cross-corpus-rrf',
      queryDigest: QUERY,
      retrievalPolicyRevision: 'search-policy:r1',
      selectedCandidates: [selectedB],
    });
    const fused = fuseCrossCorpusUniverseSelectionsV1({
      requestId: 'request:cross-corpus-rrf',
      lanes: [packetSel, taskSelection],
    });
    expect(fused.fused).toHaveLength(2);
    expect(fused.fused.map((r) => r.universeKey).sort()).toEqual([
      'OPENSPEC_TASKCARD:governed-compute:4.9',
      'PACKET_CANDIDATE:packet:b',
    ]);
    expect(fused.canonicalAuthority).toBe(false);
    expect(fused.writesPerformed).toBe(false);

    const runtimeFused = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({
      requestId: 'request:cross-corpus-rrf',
      lanes: [packetSel, taskSelection],
    });
    expect(runtimeFused.fused.map((r) => r.universeKey)).toEqual(fused.fused.map((r) => r.universeKey));
    expect(() => fuseCrossCorpusUniverseSelectionsV1({
      requestId: 'request:other', lanes: [packetSel, taskSelection],
    })).toThrow('CROSS_CORPUS_REQUEST_MISMATCH');
    expect(() => fuseCrossCorpusUniverseSelectionsV1({
      requestId: 'request:cross-corpus-rrf', lanes: [packetSel, packetSel],
    })).toThrow('CROSS_CORPUS_DUPLICATE_SELECTION');
    const otherQuery = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: packetUniverse, requestId: 'request:cross-corpus-rrf',
      queryDigest: 'f'.repeat(64), retrievalPolicyRevision: 'search-policy:r1', selectedCandidates: [selectedB],
    });
    expect(() => fuseCrossCorpusUniverseSelectionsV1({
      requestId: 'request:cross-corpus-rrf', lanes: [packetSel, otherQuery],
    })).toThrow('CROSS_CORPUS_QUERY_MISMATCH');
    const tampered = structuredClone(packetSel);
    tampered.selection.selectedCandidates[0].score = 0.123;
    expect(() => fuseCrossCorpusUniverseSelectionsV1({
      requestId: 'request:cross-corpus-rrf', lanes: [tampered],
    })).toThrow('CROSS_CORPUS_SELECTION_INTEGRITY_MISMATCH');
  });
});
