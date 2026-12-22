import { createHash } from 'node:crypto';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { describe, expect, it } from 'vitest';
import { materializeCandidateFeatureSnapshot, buildExternalDocLexicalFeatureSnapshotV1, buildExternalDocDenseFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
import { materializeCandidateOrdinalMap, materializeOpenSpecTaskOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import { buildSearchRuntimeUniverseSelectedCandidateSetV1, fuseCrossCorpusUniverseSelectionsV1 } from './search-runtime-selected-candidate-set-v1.js';
import { buildCrossCorpusContextManifestV1 } from './cross-corpus-context-manifest-v1.js';
import { verifyContextManifestV2Selection } from '../graph/context-manifest-v2.js';
import { buildExternalDocLexicalOrdinalMapV1, buildExternalDocCandidateOrdinalMapV1 } from '../docs/external-doc-context-manifest-v1.js';

const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const query = 'index';
function fixture() {
  const map = materializeOpenSpecTaskOrdinalMapV1({
    taskCards: [{ stableKey: 'task:a', taskRevision: sha('block'), sourcePath: 'openspec/a/tasks.md',
      sourceLine: 4, retrievalState: 'CURRENT' }],
    taskFileHashes: { 'openspec/a/tasks.md': sha('file') }, workspaceRevision: sha('workspace'),
    sourcePopulationChecksum: sha('population'), producerRevision: 'test',
  });
  const universe = { universeKind: 'OPENSPEC_TASKCARD' as const, ordinalMap: map };
  const row = map.candidates[0];
  const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
    universeMap: universe, requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
    selectedCandidates: [{ candidateOrdinal: row.candidateOrdinal, universeKind: 'OPENSPEC_TASKCARD',
      taskStableKey: row.taskStableKey, taskRevision: row.taskRevision, sourcePath: row.sourcePath,
      sourceFileRevision: row.sourceFileRevision, workspaceRevision: row.workspaceRevision,
      taskCardChecksum: row.taskCardChecksum, score: 1, evidenceRefs: [row.sourceFileRevision] }],
  });
  const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: [selection] });
  return { query, requestId: 'r', tokenBudget: 100, lanes: [{ selection, universe }], fusion,
    retrievalPolicyRevision: 'p', acePlaybookRevision: 'a' };
}

describe('cross corpus context', () => {
  it('rejects fusion across different retrieval policies', () => {
    const input = fixture();
    const { selection, universe } = input.lanes[0];
    const other = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: 'r', queryDigest: sha(query).slice(7),
      retrievalPolicyRevision: 'different', selectedCandidates: selection.selection.selectedCandidates as never,
    });
    expect(() => fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: [selection, other] }))
      .toThrow('CROSS_CORPUS_POLICY_MISMATCH');
  });
  it('preserves distinct canonical chunks within the same packet', () => {
    const map = materializeCandidateOrdinalMap({
      candidates: ['a', 'b'].map(id => ({
        canonicalId: 'chunk:' + id, packetKey: 'packet:shared', sourceRef: 'src/shared.ts',
        treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null,
        workspaceRevision: sha('workspace'), sourceRevision: sha('source'),
      })),
      candidateSnapshotRevision: 'code:r1', workspaceRevision: sha('workspace'), producerRevision: 'test',
    });
    const universe = { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: map };
    const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
      selectedCandidates: map.candidates.map(row => ({
        candidateOrdinal: row.candidateOrdinal, canonicalId: row.canonicalId, packetKey: row.packetKey!,
        sourceRef: row.sourceRef!, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        score: 1, evidenceRefs: [row.sourceRevision],
      })),
    });
    const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: [selection] });
    expect(fusion.fused.map(row => row.universeKey).sort())
      .toEqual(['PACKET_CANDIDATE:chunk:a', 'PACKET_CANDIDATE:chunk:b']);
    const manifest = buildCrossCorpusContextManifestV1({
      query, requestId: 'r', tokenBudget: 100, lanes: [{ selection, universe }], fusion,
      retrievalPolicyRevision: 'p', acePlaybookRevision: 'a',
    });
    expect(manifest.v1.selectedNodeKeys).toHaveLength(2);
    expect(new Set(manifest.v1.evidenceRefs).size).toBe(manifest.v1.evidenceRefs.length);
  });
  it('rejects conflicting code revisions for the same source in a fused context', () => {
    const input = fixture();
    const map = materializeCandidateOrdinalMap({
      candidates: ['a', 'b'].map(id => ({
        canonicalId: 'packet:' + id, packetKey: 'packet:' + id, sourceRef: 'src/shared.ts',
        treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null,
        workspaceRevision: sha('workspace'), sourceRevision: sha(id),
      })),
      candidateSnapshotRevision: 'code:r1', workspaceRevision: sha('workspace'), producerRevision: 'test',
    });
    const universe = { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: map };
    const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
      selectedCandidates: map.candidates.map(row => ({
        candidateOrdinal: row.candidateOrdinal, canonicalId: row.canonicalId, packetKey: row.packetKey!,
        sourceRef: row.sourceRef!, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        score: 1, evidenceRefs: [row.sourceRevision],
      })),
    });
    const lanes = [...input.lanes, { selection, universe }];
    const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: lanes.map(lane => lane.selection) });
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes, fusion }))
      .toThrow('CROSS_CONTEXT_SOURCE_REVISION_CONFLICT');
  });
  it('binds code, documentation and task sources through the same fusion receipt', () => {
    const input = fixture();
    const map = materializeCandidateOrdinalMap({
      candidates: [{ canonicalId: 'packet:code', packetKey: 'packet:code', sourceRef: 'src/code.ts',
        treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null,
        workspaceRevision: sha('workspace'), sourceRevision: sha('code') }],
      candidateSnapshotRevision: 'code:r1', workspaceRevision: sha('workspace'), producerRevision: 'test',
    });
    const universe = { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: map };
    const row = map.candidates[0];
    const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
      selectedCandidates: [{ candidateOrdinal: 0, canonicalId: row.canonicalId, packetKey: row.packetKey!,
        sourceRef: row.sourceRef!, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        score: 1, evidenceRefs: [row.sourceRevision] }],
    });
    const docReadback = {
      schema: 'atlas.external-doc-citation-readback.v1', status: 'VERIFIED', blockers: [],
      citations: [{ schema: 'atlas.external-doc-verified-citation.v1', chunkId: 'doc:1',
        pageId: 'page:1', documentChunkOrdinal: 0, url: 'https://example.org/docs',
        provider: null, product: null, productVersion: null, sourceRevision: sha('page'),
        chunkEvidenceRevision: sha('chunk'), startByte: 0, endByte: 4,
        chunkChecksum: sha('text').slice(7), sourceAuthority: 'OFFICIAL',
        canonicalAuthority: false, verifiedText: 'text' }],
    } as const;
    const docMap = buildExternalDocLexicalOrdinalMapV1({ query, readback: { ...docReadback, citations: [...docReadback.citations] } });
    const denseMap = buildExternalDocCandidateOrdinalMapV1({ readback: { ...docReadback, citations: [...docReadback.citations] },
      queryVectorChecksum: sha('vector'), queryRecipeRevision: 'eg2-query:r1' });
    if (!denseMap) throw new Error('DENSE_MAP_REQUIRED');
    const dense = buildExternalDocDenseFeatureSnapshotV1({ ordinalMap: denseMap, representationRevision: 'eg2:r1',
      producerRevision: 'cpu:r1', scores: [{ chunkId: 'doc:1', sourceRevision: sha('page'),
        chunkChecksum: sha('text').slice(7), cosine: 0.75 }] });
    if (!dense || dense.universeKind !== 'EXTERNAL_DOC_CHUNK' || dense.snapshot.schema !== 'atlas.external-doc-dense-feature-snapshot.v1') throw Error('DENSE_SNAPSHOT_REQUIRED');
    const denseUniverse = { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: denseMap };
    const denseSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({ universeMap: denseUniverse,
      requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p', selectedCandidates: [{
        candidateOrdinal: 0, universeKind: 'EXTERNAL_DOC_CHUNK', chunkId: 'doc:1', pageId: 'page:1',
        sourceRevision: sha('page'), chunkEvidenceRevision: sha('chunk'), chunkChecksum: sha('text').slice(7),
        score: 0.75, evidenceRefs: [sha('chunk')],
      }] });
    const denseLanes = [...input.lanes, { universe: denseUniverse, selection: denseSelection, logicalLane: 'SEMANTIC' as const }];
    const denseFusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: denseLanes.map(lane => lane.selection),
      logicalLanes: denseLanes.map(lane => 'logicalLane' in lane ? lane.logicalLane : undefined) });
    const denseContext = { ...input, lanes: denseLanes, fusion: denseFusion, externalDocFeatureSnapshots: [dense.snapshot],
      externalDocQueryBindings: [{ ordinalMapChecksum: denseMap.ordinalMapChecksum, requestId: 'r',
        queryDigest: sha(query).slice(7), queryVectorChecksum: sha('vector'), queryRecipeRevision: 'eg2-query:r1', representationRevision: 'eg2:r1' }] };
    expect(buildCrossCorpusContextManifestV1(denseContext).identityInput.evidenceRevisions.featureRevision).toMatch(/^sha256:/);
    expect(() => buildCrossCorpusContextManifestV1({ ...denseContext, externalDocQueryBindings: [] }))
      .toThrow('CROSS_CONTEXT_DOC_FEATURE_BINDING_MISMATCH');
    expect(() => buildCrossCorpusContextManifestV1({ ...denseContext, externalDocFeatureSnapshots: [{ ...dense.snapshot, snapshotChecksum: '0'.repeat(64) }] }))
      .toThrow('CROSS_CONTEXT_DOC_FEATURE_BINDING_MISMATCH');
    if (!docMap) throw new Error('DOC_MAP_REQUIRED');
    const doc = docMap.candidates[0];
    const docUniverse = { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: docMap };
    const docSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: docUniverse, requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
      selectedCandidates: [{ candidateOrdinal: doc.candidateOrdinal, universeKind: 'EXTERNAL_DOC_CHUNK',
        chunkId: doc.chunkId, pageId: doc.pageId, sourceRevision: doc.sourceRevision,
        chunkEvidenceRevision: doc.chunkEvidenceRevision, chunkChecksum: doc.chunkChecksum,
        score: 1, evidenceRefs: [doc.chunkEvidenceRevision] }],
    });
    const hybridLanes = [...denseLanes, { selection: docSelection, universe: docUniverse, logicalLane: 'LEXICAL' as const }];
    const hybridFusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: hybridLanes.map(lane => lane.selection),
      logicalLanes: hybridLanes.map(lane => 'logicalLane' in lane ? lane.logicalLane : undefined) });
    expect(hybridFusion.fused.find(row => row.universeKey === 'EXTERNAL_DOC_CHUNK:doc:1')?.laneCount).toBe(2);
    expect(buildCrossCorpusContextManifestV1({ ...denseContext, lanes: hybridLanes, fusion: hybridFusion,
      externalDocFeatureSnapshots: [dense.snapshot] }).v1.selectedNodeKeys).toContain('EXTERNAL_DOC_CHUNK:doc:1');
    const lanes = [...input.lanes, { selection, universe }, { selection: docSelection, universe: docUniverse }];
    const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: lanes.map(lane => lane.selection) });
    const codeSnapshot = materializeCandidateFeatureSnapshot({ ordinalMap: map, featureRevision: 'test-features-v1',
      producerRevision: 'test-producer-v1', rows: [{
        schema: 'atlas.candidate-feature-row.v1', candidateOrdinal: 0, canonicalId: row.canonicalId,
        packetKey: row.packetKey, sourceRef: row.sourceRef, workspaceRevision: row.workspaceRevision,
        sourceRevision: row.sourceRevision, featureRevision: 'test-features-v1', laneMask: ['lexical'],
        lexicalRelevance: 0.5,
      }] });
    const docSnapshot = buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: docMap, producerRevision: 'test' });
    if (!docSnapshot || docSnapshot.snapshot.schema !== 'atlas.external-doc-candidate-feature-snapshot.v1') throw Error('DOC_SNAPSHOT_REQUIRED');
    const bound = { ...input, lanes, fusion, codeFeatureSnapshots: [codeSnapshot], externalDocFeatureSnapshots: [docSnapshot.snapshot] };
    const manifest = buildCrossCorpusContextManifestV1(bound);
    expect(manifest.identityInput.evidenceRevisions.featureRevision).toMatch(/^sha256:/);
    const diagnostic = materializeCandidateFeatureSnapshot({ ordinalMap: map,
      featureRevision: 'mixed-code-bm25-diagnostic-v1', producerRevision: 'test', rows: [{
        schema: 'atlas.candidate-feature-row.v1', candidateOrdinal: 0, canonicalId: row.canonicalId,
        packetKey: row.packetKey, sourceRef: row.sourceRef, workspaceRevision: row.workspaceRevision,
        sourceRevision: row.sourceRevision, featureRevision: 'mixed-code-bm25-diagnostic-v1',
        laneMask: ['lexical'], lexicalRelevance: 0.5,
        evidenceRefs: ['rank-projection:' + canonicalSha256V1({ canonicalId: row.canonicalId,
          sourceRevision: row.sourceRevision, queryDigest: sha(query).slice(7), lexical: 0.5, recipe: 'bm25_csr_norm' })],
      }] });
    expect(() => buildCrossCorpusContextManifestV1({ ...bound, codeFeatureSnapshots: [diagnostic] })).not.toThrow();
    const altered = materializeCandidateFeatureSnapshot({ ordinalMap: map,
      featureRevision: 'mixed-code-bm25-diagnostic-v1', producerRevision: 'test',
      rows: diagnostic.rows.map(r => ({ ...r, lexicalRelevance: 0.9 })) });
    expect(() => buildCrossCorpusContextManifestV1({ ...bound, codeFeatureSnapshots: [altered] }))
      .toThrow('CROSS_CONTEXT_CODE_FEATURE_QUERY_MISMATCH');
    expect(() => buildCrossCorpusContextManifestV1({ ...bound, codeFeatureSnapshots: [{ ...codeSnapshot, snapshotChecksum: '0'.repeat(64) }] }))
      .toThrow('CROSS_CONTEXT_FEATURE_BINDING');
    expect(() => buildCrossCorpusContextManifestV1({ ...bound, externalDocFeatureSnapshots: [{ ...docSnapshot.snapshot, snapshotChecksum: '0'.repeat(64) }] }))
      .toThrow('CROSS_CONTEXT_DOC_FEATURE_BINDING_MISMATCH');
    expect(manifest.v1.selectedNodeKeys).toContain('PACKET_CANDIDATE:packet:code');
    expect(manifest.identityInput.sourceRevisionBindings).toContainEqual({
      sourceRef: 'src/code.ts', sourceRevision: sha('code'),
    });
    expect(manifest.v1.selectedNodeKeys).toContain('EXTERNAL_DOC_CHUNK:doc:1');
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes: input.lanes, fusion }))
      .toThrow('CROSS_CONTEXT_FUSION_REPLAY_MISMATCH');
  });

  it('accepts distinct retrieval lanes for the same verified parent identity', () => {
    const input = fixture();
    const { selection, universe } = input.lanes[0];
    if (selection.universeKind !== 'OPENSPEC_TASKCARD' || universe.universeKind !== 'OPENSPEC_TASKCARD') throw new Error('TASK_FIXTURE_REQUIRED');
    const second = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: input.requestId, queryDigest: sha(input.query).slice(7),
      retrievalPolicyRevision: 'p',
      selectedCandidates: selection.selection.selectedCandidates.map(row => ({ ...row, score: row.score + 1 })),
    });
    const lanes = [{ selection, universe, logicalLane: 'LEXICAL' as const },
      { selection: second, universe, logicalLane: 'SEMANTIC' as const }];
    const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: input.requestId,
      lanes: lanes.map(lane => lane.selection), logicalLanes: lanes.map(lane => lane.logicalLane) });
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes, fusion })).not.toThrow();
    expect(() => fuseCrossCorpusUniverseSelectionsV1({ requestId: input.requestId,
      lanes: lanes.map(lane => lane.selection), logicalLanes: ['LEXICAL', 'LEXICAL'] }))
      .toThrow('CROSS_CORPUS_DUPLICATE_LOGICAL_VOTE');
    expect(() => fuseCrossCorpusUniverseSelectionsV1({ requestId: input.requestId,
      lanes: lanes.map(lane => lane.selection), logicalLanes: ['LEXICAL'] }))
      .toThrow('CROSS_CORPUS_LOGICAL_LANES_INVALID');
    expect(() => buildCrossCorpusContextManifestV1({ ...input,
      lanes: lanes.map(lane => ({ ...lane, logicalLane: 'LEXICAL' as const })), fusion }))
      .toThrow('CROSS_CORPUS_DUPLICATE_LOGICAL_VOTE');
  });
  it('binds fused ordinals and source revisions without inventing a packet identity', () => {
    const input = fixture();
    const manifest = buildCrossCorpusContextManifestV1(input);
    expect(manifest.v1.selectedNodeKeys).toEqual(['OPENSPEC_TASKCARD:task:a']);
    expect(manifest.identityInput.sourceRevisionBindings).toEqual([{ sourceRef: 'openspec/a/tasks.md', sourceRevision: sha('file') }]);
    expect(() => verifyContextManifestV2Selection(manifest, { snapshotId: input.fusion.fusionChecksum,
      ordinalMapChecksum: input.fusion.fusionChecksum, selectedOrdinals: [0] })).not.toThrow();
  });
  it('binds task prompts to the parent workspace revision', () => {
    const input = fixture();
    const taskBinding = {
      schema: 'atlas.documentation-task-binding.v1' as const, logicalTaskKey: 'task:a',
      taskRevision: sha('block'), sourceRef: 'openspec/a/tasks.md#L4',
      sourceFileSha256: sha('file'), workboardSnapshotSha256: sha('board'),
    };
    const manifest = buildCrossCorpusContextManifestV1({ ...input, taskBinding });
    expect(manifest.identityInput.workspaceRevision).toBe(sha('workspace'));
    expect(manifest.identityInput.taskBinding).toEqual(taskBinding);
  });
  it('binds the workspace revision without requiring a task binding', () => {
    const manifest = buildCrossCorpusContextManifestV1(fixture());
    expect(manifest.identityInput.workspaceRevision).toBe(sha('workspace'));
  });
  it('rejects a task prompt combining different workspace revisions', () => {
    const input = fixture();
    const map = materializeCandidateOrdinalMap({
      candidates: [{ canonicalId: 'packet:code', packetKey: 'packet:code', sourceRef: 'src/code.ts',
        treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null,
        workspaceRevision: sha('other workspace'), sourceRevision: sha('code') }],
      candidateSnapshotRevision: 'code:r1', workspaceRevision: sha('other workspace'), producerRevision: 'test',
    });
    const row = map.candidates[0];
    const universe = { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: map };
    const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: input.requestId, queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
      selectedCandidates: [{ candidateOrdinal: 0, canonicalId: row.canonicalId, packetKey: row.packetKey!,
        sourceRef: row.sourceRef!, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        score: 1, evidenceRefs: [row.sourceRevision] }],
    });
    const lanes = [...input.lanes, { selection, universe }];
    const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: input.requestId, lanes: lanes.map(lane => lane.selection) });
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes, fusion }))
      .toThrow('CROSS_CONTEXT_WORKSPACE_REVISION_MISMATCH');
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes, fusion, taskBinding: {
      schema: 'atlas.documentation-task-binding.v1', logicalTaskKey: 'task:a', taskRevision: sha('block'),
      sourceRef: 'openspec/a/tasks.md#L4', sourceFileSha256: sha('file'), workboardSnapshotSha256: sha('board'),
    } })).toThrow('CROSS_CONTEXT_WORKSPACE_REVISION_MISMATCH');
  });
  it('rejects altered queries, fusion and task bindings', () => {
    const input = fixture();
    expect(() => buildCrossCorpusContextManifestV1({ ...input, query: 'other' })).toThrow('CROSS_CONTEXT_REQUEST_BINDING_MISMATCH');
    const fusion = structuredClone(input.fusion);
    fusion.fused[0].rawScore = 9;
    expect(() => buildCrossCorpusContextManifestV1({ ...input, fusion })).toThrow('CROSS_CONTEXT_FUSION_INVALID');
    expect(() => buildCrossCorpusContextManifestV1({ ...input, taskBinding: {
      schema: 'atlas.documentation-task-binding.v1', logicalTaskKey: 'other', taskRevision: sha('block'),
      sourceRef: 'openspec/a/tasks.md#L4', sourceFileSha256: sha('file'), workboardSnapshotSha256: sha('board'),
    } })).toThrow('CROSS_CONTEXT_TASK_BINDING_MISMATCH');
  });
  it('preserves document and task identities in a single ordered manifest', () => {
    const input = fixture();
    const readback = {
      schema: 'atlas.external-doc-citation-readback.v1' as const, status: 'VERIFIED' as const,
      blockers: [] as [], citations: [{
        schema: 'atlas.external-doc-verified-citation.v1' as const, chunkId: 'task:a',
        pageId: 'page:a', documentChunkOrdinal: 0, url: 'https://example.org/docs',
        provider: null, product: null, productVersion: null, sourceRevision: sha('page'),
        chunkEvidenceRevision: sha('chunk'), startByte: 0, endByte: 4, chunkChecksum: sha('text').slice(7),
        sourceAuthority: 'OFFICIAL' as const, canonicalAuthority: false as const, verifiedText: 'text',
      }],
    };
    const map = buildExternalDocLexicalOrdinalMapV1({ readback, query });
    if (!map) throw new Error('DOC_MAP_REQUIRED');
    const universe = { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: map };
    const row = map.candidates[0];
    const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
      universeMap: universe, requestId: 'r', queryDigest: sha(query).slice(7), retrievalPolicyRevision: 'p',
      selectedCandidates: [{ candidateOrdinal: 0, universeKind: 'EXTERNAL_DOC_CHUNK', chunkId: row.chunkId,
        pageId: row.pageId, sourceRevision: row.sourceRevision, chunkEvidenceRevision: row.chunkEvidenceRevision,
        chunkChecksum: row.chunkChecksum, score: 1, evidenceRefs: [row.chunkEvidenceRevision] }],
    });
    const lanes = [...input.lanes, { selection, universe }];
    const fusion = fuseCrossCorpusUniverseSelectionsV1({ requestId: 'r', lanes: lanes.map(lane => lane.selection) });
    const manifest = buildCrossCorpusContextManifestV1({ ...input, lanes, fusion });
    expect(manifest.v1.selectedNodeKeys).toEqual(['EXTERNAL_DOC_CHUNK:task:a', 'OPENSPEC_TASKCARD:task:a']);
    expect(manifest.identityInput.sourceRevisionBindings).toHaveLength(2);
    const subset = buildCrossCorpusContextManifestV1({ ...input, lanes, fusion,
      selectedUniverseKeys: ['OPENSPEC_TASKCARD:task:a'] });
    expect(subset.v1.selectedNodeKeys).toEqual(['OPENSPEC_TASKCARD:task:a']);
    expect(subset.identityInput.sourceRevisionBindings).toHaveLength(1);
    expect(() => verifyContextManifestV2Selection(subset, { snapshotId: fusion.fusionChecksum,
      ordinalMapChecksum: fusion.fusionChecksum, selectedOrdinals: [1] })).not.toThrow();
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes, fusion,
      selectedUniverseKeys: ['missing'] })).toThrow('CROSS_CONTEXT_SUBSET_INVALID');
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes, fusion,
      selectedUniverseKeys: ['OPENSPEC_TASKCARD:task:a', 'EXTERNAL_DOC_CHUNK:task:a'] })).toThrow('CROSS_CONTEXT_SUBSET_ORDER_INVALID');
    expect(() => buildCrossCorpusContextManifestV1({ ...input, lanes: [input.lanes[0]], fusion }))
      .toThrow('CROSS_CONTEXT_FUSION_REPLAY_MISMATCH');
  });
});
