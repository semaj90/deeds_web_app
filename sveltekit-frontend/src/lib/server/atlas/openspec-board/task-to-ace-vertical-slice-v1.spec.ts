// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as taskReceiptView from './task-receipt-view-v1.js';
import * as candidateFeatures from '../features/candidate-feature-snapshot-v1.js';
import * as aceAdmission from '../context/ace-context-manifest-admission-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import {
  bindTaskGraphAdmissionV1,
  matchesCurrentTaskSourceIndexRowV1,
  qualifyCanonicalEg2ReadbacksV1,
  resolveExactChunkByteSpanV1,
  resolveCurrentGraphRevisionForWorkspaceV1,
  runTaskToAceVerticalSliceV1,
  type TaskToAceVerticalSliceInputV1,
} from './task-to-ace-vertical-slice-v1.js';

describe('task graph cohort binding', () => {
  const candidate = (id: string) => ({
    canonicalId: id, packetKey: `packet:${id}`, sourceRef: `src/${id}.ts`,
    treeNodeId: null, symbolVersionId: null, workspaceRevision: 'ws:r1', sourceRevision: 'src:r1',
    graphRevision: 'graph:r1', semanticRevision: null, degradedIdentity: false, evidenceRefs: [],
  });
  const makeMap = (ids: string[], revision: string) => materializeCandidateOrdinalMap({
    candidates: ids.map(candidate), workspaceRevision: 'ws:r1',
    candidateSnapshotRevision: revision, producerRevision: 'test:r1',
  });
  const parentOrdinalMap = makeMap(['a', 'b'], 'parent:r1');
  const ordinalMap = makeMap(['b'], 'selected:r1');
  const supplied = {
    schema: 'atlas.graph-feature-snapshot-admission.v1' as const, status: 'ADMITTED' as const,
    workspaceRevision: 'ws:r1', graphRevision: 'graph:r1', ordinalMapChecksum: parentOrdinalMap.ordinalMapChecksum,
    projectionBinding: { projectionRevision: 'projection:r1', nodeTableHash: 'nodes:r1', edgeTableHash: 'edges:r1' },
    rows: parentOrdinalMap.candidates.map(c => ({
      packetKey: c.packetKey!, sourceRef: c.sourceRef!, sourceRevision: c.sourceRevision,
      graphNodeKey: `node:${c.canonicalId}`, graphRevision: 'graph:r1', pagerank: 0.5,
      personalizedPageRank: null, communityId: null, algorithmRevisions: ['pr:r1'],
    })),
    rowCount: 2, canonicalAuthority: false as const, writesPerformed: false as const, reason: null,
  };
  const bind = (graph = supplied) => bindTaskGraphAdmissionV1({
    supplied: graph, parentOrdinalMap, ordinalMap, workspaceRevision: 'ws:r1', graphRevision: 'graph:r1',
  });
  it('rebinds selected rows to the selected ordinal map', () => {
    const result = bind();
    expect(result.ordinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(result.rows.map(row => row.packetKey)).toEqual(['packet:b']);
  });
  it('rejects stale maps, substituted sources and incomplete selected cohorts', () => {
    expect(() => bind({ ...supplied, ordinalMapChecksum: 'stale' })).toThrow('SCOPE_MISMATCH');
    expect(() => bind({ ...supplied, rows: supplied.rows.map(row => ({ ...row, sourceRevision: 'stale' })) }))
      .toThrow('SOURCE_BINDING_MISMATCH');
    expect(() => bind({ ...supplied, rows: supplied.rows.slice(0, 1), rowCount: 1 })).toThrow('COHORT_MISMATCH');
  });
});

describe('canonical EG2 readback qualification', () => {
  const vectorBytes = new Uint8Array(768 * 4);
  new DataView(vectorBytes.buffer).setFloat32(0, 1, true);
  const sha = (value: Uint8Array | string) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
  const chunk = {
    chunkRowId: 'chunk-row-1', packetKey: 'packet-1', sourceRef: 'src/example.ts',
    canonicalChunkId: 'chunk-1', sourceRevision: sha('source'), workspaceRevision: sha('workspace'),
    representationRevision: sha('representation'), contentHash: sha('chunk'), diskSha256Matched: true,
  };
  const proof = {
    chunkRowId: chunk.chunkRowId, packetKey: chunk.packetKey, sourceRef: chunk.sourceRef,
    sourceRevision: chunk.sourceRevision, workspaceRevision: chunk.workspaceRevision,
    representationRevision: chunk.representationRevision,
    modelId: 'google/embeddinggemma-2' as const,
    modelArtifactSha256: sha('model'), tokenizerSha256: sha('tokenizer'),
    inputRecipeSha256: sha('recipe'), inputSha256: sha('input'),
    vectorSha256: sha(vectorBytes), vectorBytes,
    executionReceiptSha256: sha('receipt'), receiptVerified: true as const,
  };

  it('accepts exact EG2 bytes, model lineage, source identity and unit norm', () => {
    expect(qualifyCanonicalEg2ReadbacksV1([chunk], [proof])?.get(chunk.chunkRowId)).toBe(proof);
  });

  it('rejects missing, stale, fabricated, and non-unit vector readbacks', () => {
    expect(qualifyCanonicalEg2ReadbacksV1([chunk], [])).toBeNull();
    expect(qualifyCanonicalEg2ReadbacksV1([chunk], [{ ...proof, sourceRevision: sha('stale') }])).toBeNull();
    expect(qualifyCanonicalEg2ReadbacksV1([chunk], [{ ...proof, receiptVerified: false as never }])).toBeNull();
    expect(qualifyCanonicalEg2ReadbacksV1([chunk], [{ ...proof, vectorSha256: sha('wrong') }])).toBeNull();
    const nonUnit = new Uint8Array(768 * 4);
    new DataView(nonUnit.buffer).setFloat32(0, 2, true);
    expect(qualifyCanonicalEg2ReadbacksV1([chunk], [{ ...proof, vectorBytes: nonUnit, vectorSha256: sha(nonUnit) }])).toBeNull();
  });
});

describe('matchesCurrentTaskSourceIndexRowV1', () => {
  const expected = {
    sourceRef: 'openspec/changes/sample/tasks.md#L12',
    changeId: 'sample',
    sourceLine: 12,
    taskRevision: `sha256:${'f'.repeat(64)}`,
  };
  const row = {
    source_ref: expected.sourceRef,
    change_id: expected.changeId,
    source_line: expected.sourceLine,
    task_hash: expected.taskRevision,
    identity_status: 'DECLARED_ID',
  };

  it('requires exact source, change, line, revision, and resolved identity', () => {
    expect(matchesCurrentTaskSourceIndexRowV1(row, expected)).toBe(true);
    expect(matchesCurrentTaskSourceIndexRowV1(null, expected)).toBe(false);
    expect(matchesCurrentTaskSourceIndexRowV1({ ...row, task_hash: `sha256:${'0'.repeat(64)}` }, expected)).toBe(false);
    expect(matchesCurrentTaskSourceIndexRowV1({ ...row, identity_status: 'AMBIGUOUS' }, expected)).toBe(false);
  });

  it('carries the anchored task reference from the workboard through index readback', async () => {
    const view = vi.spyOn(taskReceiptView, 'readOpenSpecTaskReceiptView');
    const taskKey = 'sample:DOC-14';
    view.mockResolvedValue({
      status: 'FOUND',
      task: { key: taskKey, text: 'Review documentation', sourceRef: expected.sourceRef, revision: expected.taskRevision, checkboxState: 'Open' },
      identity: {
        workboardTaskId: taskKey,
        logicalTaskKey: taskKey,
        stableKey: taskKey,
        sourceRef: 'openspec/changes/sample/tasks.md',
        sourceFileSha256: expected.taskRevision,
        workboardSnapshotSha256: expected.taskRevision,
      },
      current: null,
      staleCount: 0,
    });

    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...row, source_ref: 'openspec/changes/sample/tasks.md#L13' }] });
    const pool = { query };
    try {
      const result = await runTaskToAceVerticalSliceV1({ taskKey, pool });
      expect(query).toHaveBeenNthCalledWith(1, expect.any(String), [expected.sourceRef]);
      expect(result.status).toBe('BLOCKED_NO_ADMITTED_SOURCE_CHUNKS');

      const substituted = await runTaskToAceVerticalSliceV1({ taskKey, pool });
      expect(substituted.status).toBe('BLOCKED_TASK_SOURCE_INDEX_MISMATCH');
      expect(substituted.contextManifest).toBeNull();
      expect(query).toHaveBeenCalledTimes(3);

      const targetSourceRef = 'src/lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.ts';
      const sourceBytes = await fs.readFile(path.resolve(targetSourceRef));
      query.mockResolvedValueOnce({ rows: [row] })
        .mockResolvedValueOnce({ rows: [{
          source_ref: targetSourceRef,
          source_revision: `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`,
          workspace_revision: expected.taskRevision,
        }] })
        .mockRejectedValueOnce(new Error('simulated graph query failure'));
      const unavailable = await runTaskToAceVerticalSliceV1({
        taskKey,
        pool,
        targetSourceRef,
        repoRoot: process.cwd(),
        authorizeSourceRead: async () => true,
      });
      expect(unavailable.status).toBe('BLOCKED_GRAPH_SNAPSHOT_READBACK_FAILED');
      expect(unavailable.blocker).toBe('GRAPH_SNAPSHOT_QUERY_FAILED');
      expect(unavailable.contextManifest).toBeNull();
      expect(query).toHaveBeenCalledTimes(6);
    } finally {
      view.mockRestore();
    }
  });

  it('refuses to read candidate source bytes without an affirmative task-scoped authorization result', async () => {
    const view = vi.spyOn(taskReceiptView, 'readOpenSpecTaskReceiptView');
    const taskKey = 'sample:DOC-14';
    view.mockResolvedValue({
      status: 'FOUND',
      task: { key: taskKey, text: 'Review documentation', sourceRef: expected.sourceRef, revision: expected.taskRevision, checkboxState: 'Open' },
      identity: {
        workboardTaskId: taskKey,
        logicalTaskKey: taskKey,
        stableKey: taskKey,
        sourceRef: 'openspec/changes/sample/tasks.md',
        sourceFileSha256: expected.taskRevision,
        workboardSnapshotSha256: expected.taskRevision,
      },
      current: null,
      staleCount: 0,
    });
    const targetSourceRef = 'src/lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.ts';
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{
        source_ref: targetSourceRef,
        source_revision: expected.taskRevision,
        workspace_revision: expected.taskRevision,
      }] });
    const authorizeSourceRead = vi.fn().mockResolvedValue(false);
    try {
      const result = await runTaskToAceVerticalSliceV1({
        taskKey,
        pool: { query },
        targetSourceRef,
        authorizeSourceRead,
      });
      expect(authorizeSourceRead).toHaveBeenCalledWith({
        taskId: taskKey,
        sourceRef: targetSourceRef,
        sourceRevision: expected.taskRevision,
        workspaceRevision: expected.taskRevision,
      });
      expect(result.status).toBe('BLOCKED_SOURCE_READ_AUTHORIZATION');
      expect(result.provenChunks).toHaveLength(0);
      expect(query).toHaveBeenCalledTimes(2);
    } finally {
      view.mockRestore();
    }
  });

  it('blocks ACE after graph readback when canonical EG2 evidence has no server-side provider', async () => {
    const view = vi.spyOn(taskReceiptView, 'readOpenSpecTaskReceiptView');
    const taskKey = 'sample:DOC-14';
    view.mockResolvedValue({
      status: 'FOUND',
      task: { key: taskKey, text: 'Review documentation', sourceRef: expected.sourceRef, revision: expected.taskRevision, checkboxState: 'Open' },
      identity: {
        workboardTaskId: taskKey, logicalTaskKey: taskKey, stableKey: taskKey,
        sourceRef: 'openspec/changes/sample/tasks.md', sourceFileSha256: expected.taskRevision,
        workboardSnapshotSha256: expected.taskRevision,
      },
      current: null, staleCount: 0,
    });
    const targetSourceRef = 'src/lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.ts';
    const sourceBytes = await fs.readFile(path.resolve(targetSourceRef));
    const sourceRevision = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
    const workspaceRevision = `sha256:${'a'.repeat(64)}`;
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{
        source_ref: targetSourceRef, packet_key: 'packet-1', canonical_chunk_id: 'chunk-1',
        chunk_row_id: 'chunk-row-1', source_revision: sourceRevision,
        workspace_revision: workspaceRevision, representation_revision: `sha256:${'b'.repeat(64)}`,
        content_hash: `sha256:${'c'.repeat(64)}`,
      }] })
      .mockResolvedValueOnce({ rows: [{
        status: 'VALIDATED', workspace_revision: workspaceRevision,
        source_inventory_revision: `sha256:${'d'.repeat(64)}`,
        graph_revision: 'e'.repeat(64), revision_checksum: 'f'.repeat(64),
        node_count: 2, edge_count: 1,
      }] });
    try {
      const result = await runTaskToAceVerticalSliceV1({
        taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
        authorizeSourceRead: async () => true,
      });
      expect(result.status).toBe('BLOCKED_NUMERICAL_ARTIFACT');
      expect(result.blocker).toBe('CANONICAL_EG2_READBACK_PROVIDER_NOT_CONFIGURED');
      expect(result.numericalArtifactGap).toBe('PROVIDER_NOT_CONFIGURED');
      expect(result.provenChunks).toHaveLength(1);
      expect(result.contextManifest).toBeNull();
      expect(result.canonicalAuthority).toBe(false);
      expect(query).toHaveBeenCalledTimes(3);

      const resetReadbackPrerequisites = () => query.mockReset()
        .mockResolvedValueOnce({ rows: [row] })
        .mockResolvedValueOnce({ rows: [{
          source_ref: targetSourceRef, packet_key: 'packet-1', canonical_chunk_id: 'chunk-1',
          chunk_row_id: 'chunk-row-1', source_revision: sourceRevision,
          workspace_revision: workspaceRevision, representation_revision: `sha256:${'b'.repeat(64)}`,
          content_hash: `sha256:${'c'.repeat(64)}`,
        }] })
        .mockResolvedValueOnce({ rows: [{
          status: 'VALIDATED', workspace_revision: workspaceRevision,
          source_inventory_revision: `sha256:${'d'.repeat(64)}`,
          graph_revision: 'e'.repeat(64), revision_checksum: 'f'.repeat(64),
          node_count: 2, edge_count: 1,
        }] });

      resetReadbackPrerequisites();
      const readbackFailure = await runTaskToAceVerticalSliceV1({
        taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
        authorizeSourceRead: async () => true,
        readCanonicalEg2Evidence: async () => { throw new Error('readback unavailable'); },
      });
      expect(readbackFailure.status).toBe('BLOCKED_NUMERICAL_ARTIFACT');
      expect(readbackFailure.blocker).toBe('CANONICAL_EG2_READBACK_FAILED');
      expect(readbackFailure.numericalArtifactGap).toBe('READBACK_FAILED');
      expect(readbackFailure.contextManifest).toBeNull();

      resetReadbackPrerequisites();
      const digestFailure = await runTaskToAceVerticalSliceV1({
        taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
        authorizeSourceRead: async () => true,
        readCanonicalEg2Evidence: async () => { throw new Error('EG2_CANONICAL_READBACK_FP32_DIGEST_MISMATCH'); },
      });
      expect(digestFailure.blocker).toBe('CANONICAL_EG2_FP32_DIGEST_MISMATCH');
      expect(digestFailure.numericalArtifactGap).toBe('FP32_DIGEST_MISMATCH');
      expect(digestFailure.contextManifest).toBeNull();

      resetReadbackPrerequisites();
      const invalidReadback = await runTaskToAceVerticalSliceV1({
        taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
        authorizeSourceRead: async () => true,
        readCanonicalEg2Evidence: async () => [],
      });
      expect(invalidReadback.status).toBe('BLOCKED_NUMERICAL_ARTIFACT');
      expect(invalidReadback.blocker).toBe('CANONICAL_EG2_READBACK_QUALIFICATION_FAILED');
      expect(invalidReadback.numericalArtifactGap).toBe('QUALIFICATION_FAILED');
      expect(invalidReadback.contextManifest).toBeNull();

      // Exercise the actual vertical-slice → retrieval callback using qualified
      // fixture evidence; do not invoke retrieval or persist an ACE packet.
      resetReadbackPrerequisites();
      const vectorBytes = new Uint8Array(768 * 4);
      new DataView(vectorBytes.buffer).setFloat32(0, 1, true);
      const digest = (value: Uint8Array | string) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
      const retrieveBeforeAce = vi.fn(async (_input: Parameters<NonNullable<TaskToAceVerticalSliceInputV1['retrieveBeforeAce']>>[0]) => {
        throw new Error('FIXTURE_STOP_AFTER_BINDING');
      });
      const bindingProbe = await runTaskToAceVerticalSliceV1({
        taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
        authorizeSourceRead: async () => true,
        readCanonicalEg2Evidence: async (chunks) => chunks.map((chunk) => ({
          chunkRowId: chunk.chunkRowId, packetKey: chunk.packetKey, sourceRef: chunk.sourceRef,
          sourceRevision: chunk.sourceRevision, workspaceRevision: chunk.workspaceRevision,
          representationRevision: chunk.representationRevision!,
          modelId: 'google/embeddinggemma-2' as const,
          modelArtifactSha256: digest('model'), tokenizerSha256: digest('tokenizer'),
          inputRecipeSha256: digest('recipe'), inputSha256: digest('input'),
          vectorSha256: digest(vectorBytes), vectorBytes,
          executionReceiptSha256: digest('receipt'), receiptVerified: true as const,
        })),
        retrieveBeforeAce,
      });
      expect(retrieveBeforeAce).toHaveBeenCalledOnce();
      expect(retrieveBeforeAce.mock.calls[0]![0].modelArtifactSha256).toBe(digest('model'));
      expect(retrieveBeforeAce.mock.calls[0]![0].representationRevision).not.toBe(digest('model'));
      const ordinalMap = retrieveBeforeAce.mock.calls[0]![0].ordinalMap;
      expect(ordinalMap.candidates).toHaveLength(1);
      expect(ordinalMap.candidates[0]!.representationBindings).toEqual([
        expect.objectContaining({
          representationId: 'semantic_768_eg2_trt_rtx_v1',
          modelRevision: digest('model'), available: true,
        }),
      ]);
      expect(bindingProbe.status).toBe('BLOCKED_RETRIEVAL');

      resetReadbackPrerequisites();
      const substitutedQuery = await runTaskToAceVerticalSliceV1({
        taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
        authorizeSourceRead: async () => true,
        resolveQualifiedEg2Query: async (revision) => ({
          query: 'fixture query', vector: Array.from({ length: 768 }, (_, i) => Number(i === 0)),
          representation: { representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision: 'fixture-model',
            recipeRevision: 'fixture-recipe', queryDigest: digest('fixture query').slice(7),
            vectorDigest: digest(vectorBytes).slice(7), dimensions: 768 },
          documentModelArtifactSha256: digest('model'), documentTokenizerSha256: digest('tokenizer'), documentRepresentationRevision: revision,
        }),
        readCanonicalEg2Evidence: async (chunks) => chunks.map((chunk) => ({
          chunkRowId: chunk.chunkRowId, packetKey: chunk.packetKey, sourceRef: chunk.sourceRef,
          sourceRevision: chunk.sourceRevision, workspaceRevision: chunk.workspaceRevision,
          representationRevision: chunk.representationRevision!, modelId: 'google/embeddinggemma-2' as const,
          modelRevision: 'fixture-model', modelArtifactSha256: digest('model'), tokenizerSha256: digest('tokenizer'),
          inputRecipeSha256: digest('recipe'), inputSha256: digest('input'), vectorSha256: digest(vectorBytes), vectorBytes,
          executionReceiptSha256: digest('receipt'), receiptVerified: true as const,
        })),
        retrieveBeforeAce: async () => ({ selectedCanonicalChunkIds: ['chunk-1'],
          featureLanesByCanonicalId: { 'chunk-1': ['semantic'] }, verifiedQueryVectorSha256: digest('substituted'), receipt: {} }),
      });
      expect(substitutedQuery.status).toBe('BLOCKED_RETRIEVAL');
      expect(substitutedQuery.contextManifest).toBeNull();

      // The database and retrieval may return a different order than the
      // ordinal owner. Exercise the real feature admission using both lanes.
      const chunkRow = (id: string) => ({
        source_ref: targetSourceRef, packet_key: `packet-${id}`, canonical_chunk_id: `chunk-${id}`,
        chunk_row_id: `chunk-row-${id}`, source_revision: sourceRevision,
        workspace_revision: workspaceRevision, representation_revision: `sha256:${'b'.repeat(64)}`,
        content_hash: `sha256:${'c'.repeat(64)}`,
      });
      query.mockReset()
        .mockResolvedValueOnce({ rows: [row] })
        .mockResolvedValueOnce({ rows: [chunkRow('z'), chunkRow('a')] })
        .mockResolvedValueOnce({ rows: [{
          status: 'VALIDATED', workspace_revision: workspaceRevision,
          source_inventory_revision: `sha256:${'d'.repeat(64)}`,
          graph_revision: 'e'.repeat(64), revision_checksum: 'f'.repeat(64), node_count: 2, edge_count: 1,
        }] });
      const realAdmit = candidateFeatures.admitCurrentCandidateFeatureSnapshotV1;
      const realAceAdmit = aceAdmission.admitCurrentAceContextManifestV1;
      const observed: { admitted: ReturnType<typeof realAdmit> | null; ace: ReturnType<typeof realAceAdmit> | null } = { admitted: null, ace: null };
      const admissionSpy = vi.spyOn(candidateFeatures, 'admitCurrentCandidateFeatureSnapshotV1')
        .mockImplementation((args) => {
          observed.admitted = realAdmit(args);
          return observed.admitted;
        });
      const aceSpy = vi.spyOn(aceAdmission, 'admitCurrentAceContextManifestV1').mockImplementation((args) => {
        observed.ace = realAceAdmit(args);
        throw new Error('FIXTURE_STOP_AFTER_ACE_ADMISSION');
      });
      try {
        await expect(runTaskToAceVerticalSliceV1({
          taskKey, targetSourceRef, repoRoot: process.cwd(), pool: { query },
          authorizeSourceRead: async () => true,
          resolveQualifiedEg2Query: async (revision) => ({
            query: 'fixture query', vector: Array.from({ length: 768 }, (_, i) => Number(i === 0)),
            representation: { representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision: 'fixture-model',
              recipeRevision: 'fixture-recipe', queryDigest: digest('fixture query').slice(7),
              vectorDigest: digest(vectorBytes).slice(7), dimensions: 768 },
            documentModelArtifactSha256: digest('model'), documentTokenizerSha256: digest('tokenizer'), documentRepresentationRevision: revision,
          }),
          readCanonicalEg2Evidence: async (chunks) => chunks.map((chunk) => ({
            chunkRowId: chunk.chunkRowId, packetKey: chunk.packetKey, sourceRef: chunk.sourceRef,
            sourceRevision: chunk.sourceRevision, workspaceRevision: chunk.workspaceRevision,
            representationRevision: chunk.representationRevision!, modelId: 'google/embeddinggemma-2' as const, modelRevision: 'fixture-model',
            modelArtifactSha256: digest('model'), tokenizerSha256: digest('tokenizer'),
            inputRecipeSha256: digest('recipe'), inputSha256: digest('input'),
            vectorSha256: digest(vectorBytes), vectorBytes,
            executionReceiptSha256: digest('receipt'), receiptVerified: true as const,
          })),
          retrieveBeforeAce: async ({ ordinalMap, graphRevision, expectedQueryVectorSha256 }) => {
            expect(expectedQueryVectorSha256).toBe(digest(vectorBytes));
            return ({
            verifiedQueryVectorSha256: expectedQueryVectorSha256,
            selectedCanonicalChunkIds: ['chunk-z', 'chunk-a'],
            featureLanesByCanonicalId: { 'chunk-z': ['lexical'], 'chunk-a': ['semantic'] },
            graphAdmission: {
              schema: 'atlas.graph-feature-snapshot-admission.v1', status: 'ADMITTED',
              workspaceRevision, graphRevision: graphRevision!, ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
              projectionBinding: { projectionRevision: 'fixture:r1', nodeTableHash: 'nodes:r1', edgeTableHash: 'edges:r1' },
              rows: ordinalMap.candidates.map(candidate => ({
                packetKey: candidate.packetKey!, graphNodeKey: `node:${candidate.packetKey}`,
                sourceRef: candidate.sourceRef!, sourceRevision: candidate.sourceRevision,
                graphRevision: graphRevision!, pagerank: 0.25, personalizedPageRank: null,
                communityId: null, algorithmRevisions: ['fixture-pagerank:r1'],
              })),
              rowCount: ordinalMap.rowCount, canonicalAuthority: false, writesPerformed: false, reason: null,
            },
            receipt: { fixture: true },
          }); },
        })).rejects.toThrow('FIXTURE_STOP_AFTER_ACE_ADMISSION');
        expect(admissionSpy).toHaveBeenCalledOnce();
        expect(aceSpy).toHaveBeenCalledOnce();
        expect(observed.admitted?.status).toBe('ADMITTED');
        expect(observed.admitted?.snapshot?.rows.map((feature) => ({
          id: feature.canonicalId, ordinal: feature.candidateOrdinal, lanes: feature.laneMask,
          representation: feature.representationBindings[0]?.representationId,
        }))).toEqual([
          { id: 'chunk-a', ordinal: 0, lanes: ['semantic', 'graph'], representation: 'semantic_768_eg2_trt_rtx_v1' },
          { id: 'chunk-z', ordinal: 1, lanes: ['lexical', 'graph', 'semantic'], representation: 'semantic_768_eg2_trt_rtx_v1' },
        ]);
        expect(observed.admitted?.snapshot?.rows.map(feature => feature.semanticRelevance)).toEqual([1, 1]);
        expect(observed.admitted?.snapshot?.rows.map(feature => feature.graphAuthority)).toEqual([0.25, 0.25]);
        expect(observed.ace?.status).toBe('ADMITTED');
        expect(observed.ace?.manifest?.v1.selectedNodeKeys).toEqual(['chunk-a', 'chunk-z']);
        expect(observed.ace?.manifest?.v1.evidenceRefs).toContain(targetSourceRef);
        expect(observed.ace?.manifest?.identityInput.sourceRevisionBindings).toEqual([
          { sourceRef: targetSourceRef, sourceRevision },
        ]);
        expect(observed.ace?.manifest?.identityInput.ordinalMapChecksum).toBe(observed.admitted?.snapshot?.ordinalMapChecksum);
      } finally {
        admissionSpy.mockRestore();
        aceSpy.mockRestore();
      }
    } finally {
      view.mockRestore();
    }
  });
});

describe('resolveCurrentGraphRevisionForWorkspaceV1', () => {
  const workspaceRevision = `sha256:${'a'.repeat(64)}`;
  const validRow = {
    status: 'VALIDATED',
    workspace_revision: workspaceRevision,
    source_inventory_revision: `sha256:${'b'.repeat(64)}`,
    graph_revision: 'c'.repeat(64),
    revision_checksum: 'd'.repeat(64),
    node_count: 2,
    edge_count: 1,
  };

  it('returns only a sealed validated graph revision for the exact workspace', () => {
    expect(resolveCurrentGraphRevisionForWorkspaceV1([validRow], workspaceRevision)).toBe(`sha256:${'c'.repeat(64)}`);
    expect(resolveCurrentGraphRevisionForWorkspaceV1([{ ...validRow, status: 'SUPERSEDED' }], workspaceRevision)).toBeNull();
    expect(resolveCurrentGraphRevisionForWorkspaceV1([{ ...validRow, workspace_revision: `sha256:${'e'.repeat(64)}` }], workspaceRevision)).toBeNull();
    expect(resolveCurrentGraphRevisionForWorkspaceV1([{ ...validRow, source_inventory_revision: null }], workspaceRevision)).toBeNull();
    expect(resolveCurrentGraphRevisionForWorkspaceV1([{ ...validRow, edge_count: 0 }], workspaceRevision)).toBeNull();
  });
});

describe('resolveExactChunkByteSpanV1', () => {
  it('returns raw UTF-8 offsets for exact CRLF and Unicode chunk bytes', () => {
    const source = Buffer.from('header\r\nconst café = 1;\r\nfooter\r\n', 'utf8');
    const content = 'const café = 1;';
    const start = source.indexOf(Buffer.from(content, 'utf8'));
    expect(resolveExactChunkByteSpanV1({ sourceBytes: source, lineStart: 2, lineEnd: 2, chunkContent: content }))
      .toEqual({ unit: 'bytes', start, end: start + Buffer.byteLength(content, 'utf8') });
  });

  it('rejects missing, out-of-range, and text-mismatched anchors', () => {
    const source = Buffer.from('one\r\ntwo\r\n', 'utf8');
    expect(resolveExactChunkByteSpanV1({ sourceBytes: source, lineStart: null, lineEnd: 2, chunkContent: 'two' })).toBeNull();
    expect(resolveExactChunkByteSpanV1({ sourceBytes: source, lineStart: 4, lineEnd: 4, chunkContent: 'two' })).toBeNull();
    expect(resolveExactChunkByteSpanV1({ sourceBytes: source, lineStart: 2, lineEnd: 2, chunkContent: 'not two' })).toBeNull();
  });
});

const repoRoot = path.resolve(process.cwd(), '..');
const dbUrl = process.env.DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';

describe('Task-to-ACE Vertical Slice (P0 Canonical Readback + P1 Error-Agent Receipt)', () => {
  let pool: pg.Pool;
  let dbReachable = false;

  beforeAll(async () => {
    pool = new pg.Pool({
      connectionString: dbUrl,
      max: 1,
      connectionTimeoutMillis: 3000,
      options: '-c default_transaction_read_only=on',
    });
    try {
      await pool.query('SELECT 1');
      dbReachable = true;
    } catch {
      dbReachable = false;
    }
  });

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  it('fails closed without fabricating rows when a task ledger has zero PROVEN chunks in codebase_chunk_index', async (ctx) => {
    if (!dbReachable) return ctx.skip();
    const res = await runTaskToAceVerticalSliceV1({
      taskKey: 'parent-atlas-candidate-feature-execution-fabric:QUEUE-01A',
      targetSourceRef: 'nonexistent/unindexed-ledger-file.md',
      onlyTargetSourceRef: true,
      repoRoot,
      authorizeSourceRead: async () => true, // Test-only injection; route uses the PostgreSQL grant owner.
      pool,
    });
    console.info('Live missing-source probe:', res.status);
    if (res.status === 'BLOCKED_TASK_SOURCE_INDEX_MISMATCH' || res.status === 'BLOCKED_TASK_NOT_CURRENT') {
      expect(res.provenChunks).toHaveLength(0);
      expect(res.contextManifest).toBeNull();
      expect(res.canonicalAuthority).toBe(false);
      expect(res.writesPerformed).toBe(false);
      return;
    }
    expect(res.status).toBe('BLOCKED_NO_ADMITTED_SOURCE_CHUNKS');
    expect(res.provenChunks).toHaveLength(0);
    expect(res.contextManifest).toBeNull();
    expect(res.canonicalAuthority).toBe(false);
    expect(res.writesPerformed).toBe(false);
  });

  it('uses a real graph snapshot and otherwise blocks the live task-to-ACE slice', async (ctx) => {
    if (!dbReachable) return ctx.skip();
    const result = await runTaskToAceVerticalSliceV1({
      taskKey: 'parent-atlas-ml-graph-retrieval-convergence:ML-CPU-01',
      targetSourceRef: 'scripts/atlas/train-policy-reranker.py',
      tokenBudget: 512,
      errorSignature: 'TS2345: vertical slice verified proof',
      repoRoot,
      authorizeSourceRead: async () => true, // Test-only injection; route uses the PostgreSQL grant owner.
      pool,
    });
    console.info('Live graph-dependent probe:', result.status);

    if (result.status === 'BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT') {
      const workspaceRevision = result.provenChunks[0]!.workspaceRevision;
      const { rows } = await pool.query(
        `SELECT status, count(*)::int AS total,
                (count(*) FILTER (WHERE workspace_revision = $1))::int AS workspace_matches
           FROM public.atlas_graph_snapshots_v2 GROUP BY status ORDER BY status`,
        [workspaceRevision],
      );
      console.info('Live graph snapshot inventory:', JSON.stringify({ workspaceRevision, statuses: rows }));
    }

    if (result.status === 'BLOCKED_TASK_NOT_CURRENT'
      || result.status === 'BLOCKED_TASK_SOURCE_INDEX_MISMATCH'
      || result.status === 'BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT'
      || result.status === 'BLOCKED_REPRESENTATION_REVISION_UNQUALIFIED'
      || result.status === 'BLOCKED_NUMERICAL_ARTIFACT'
      || result.status === 'BLOCKED_WORKSPACE_REVISION_MISMATCH') {
      expect(result.blocker).toBeTruthy();
      expect(result.contextManifest).toBeNull();
      expect(result.errorAgentReplay).toBeNull();
      expect(result.canonicalAuthority).toBe(false);
      expect(result.writesPerformed).toBe(false);
      return;
    }

    expect(result.status).toBe('ADMITTED_AND_REPLAYED');
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);

    // P0: Task source index + disk-verified PROVEN codebase_chunk_index readback
    expect(result.task?.key).toBe('parent-atlas-ml-graph-retrieval-convergence:ML-CPU-01');
    expect(result.taskSourceIndexRow?.source_ref).toBe('openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md#L23');
    expect(result.provenChunks.length).toBeGreaterThanOrEqual(1);
    expect(result.ordinalMap?.candidates.every((candidate) =>
      candidate.representationBindings.some((binding) =>
        binding.representationId === 'semantic_768_eg2_trt_rtx_v1' && binding.available,
      ),
    )).toBe(true);
    const primaryChunk = result.provenChunks[0]!;
    expect(primaryChunk.sourceRef).toBe('scripts/atlas/train-policy-reranker.py');
    expect(primaryChunk.diskSha256Matched).toBe(true);

    // Verify independent disk sha256 matches the admitted chunk's sourceRevision
    const diskBytes = await fs.readFile(path.join(repoRoot, primaryChunk.sourceRef));
    const expectedSha = `sha256:${createHash('sha256').update(diskBytes).digest('hex')}`;
    expect(primaryChunk.sourceRevision).toBe(expectedSha);

    // P0: Domain proposal & ACE ContextManifest admission within token budget
    expect(result.domainTupleProposal.status).toBe('PROPOSAL_ONLY');
    expect(result.domainTupleProposal.rows[0]?.sourceRevision).toBe(result.task?.revision);
    expect(result.contextManifest).not.toBeNull();
    expect(result.contextManifest!.v1.tokenBudget).toBe(512);
    expect(result.contextManifest!.v1.evidenceRefs.length).toBeGreaterThanOrEqual(1);

    // P1: Error-Agent execution spine closed with matching receipt checksum + ACP proposal
    expect(result.errorAgentReplay?.closedStatus).toBe('COMPLETE');
    expect(result.errorAgentReplay?.completedSteps).toBe(1);
    expect(result.errorAgentReplay?.receiptOutputChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(result.errorAgentReplay?.receiptEnvelopeChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(result.acpProposal).toMatchObject({
      admission: 'PROPOSAL_ONLY',
      canonicalAuthority: false,
      writesPerformed: false,
    });
  });
});
