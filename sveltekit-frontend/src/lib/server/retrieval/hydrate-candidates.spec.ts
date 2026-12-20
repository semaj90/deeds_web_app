import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createHash } from 'node:crypto';

const { mockExecute } = vi.hoisted(() => ({
  mockExecute: vi.fn(),
}));

vi.mock('$lib/server/db/client.js', () => ({
  db: { execute: mockExecute },
}));

import { hydrateCandidatesWithProof } from './hydrate-candidates.js';
import type { FusedCandidate } from './fuse-candidates.js';

function baseCandidate(overrides: Partial<FusedCandidate> = {}): FusedCandidate {
  return {
    id: 'row-a',
    packetKey: 'packet-a',
    sourceRef: 'src/foo.ts',
    summary: 'a summary',
    content: 'content',
    score: 0.75,
    scoreSource: 'postgres_fts',
    fusionScore: 0.5,
    rankBefore: 1,
    sourceCount: 1,
    ...overrides,
  } as FusedCandidate;
}

function mockRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'packet-a',
    qdrant_id: null,
    relative_path: 'src/foo.ts',
    source_ref: 'src/foo.ts',
    symbol: 'fooFn',
    summary: 'a summary',
    content: 'content',
    semantic_tags: [],
    metadata: {},
    domain: 'general',
    som_cluster: null,
    page_rank_score: null,
    community_id: null,
    content_hash: 'abc123',
    updated_at: new Date('2026-01-01T00:00:00Z'),
    language: 'ts',
    kind: 'function',
    output_meta: {},
    ...overrides,
  };
}

describe('hydrateCandidatesWithProof — BM25/lexical signal wiring', () => {
  it('requires the exact granted repository/source pair for scoped lineage', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const contentHash = createHash('sha256').update('src/foo.ts:1:content').digest('hex');
    const candidate = baseCandidate({ physicalChunkRowId: id, canonicalChunkId: 'fullrepo:src/foo.ts:1',
      lineageBindingChecksum: 'binding', lineageProducerRevision: 'producer', content_hash: `sha256:${contentHash}`,
      contentHashRecipe: 'fullrepo-source-ordinal-content-sha256-v1', sourceRevision: 'source:r1', workspaceRevision: 'workspace:r1' });
    const row = mockRow({ id, chunk_id: 'fullrepo:src/foo.ts:1', content_hash: contentHash,
      content_hash_scope: 'chunk', content_hash_algorithm: 'sha256', content_hash_version: 1,
      lineage_binding_checksum: 'binding', source_revision: 'source:r1', workspace_revision: 'workspace:r1' });
    const membership = { row_id: id, packet_key: 'packet-a', canonical_chunk_id: 'fullrepo:src/foo.ts:1',
      source_ref: 'src/foo.ts', source_revision: 'source:r1', workspace_revision: 'workspace:r1',
      lineage_binding_checksum: 'binding', lineage_producer_revision: 'producer', repo_id: 'repo-a' };
    const read = async (repositoryId: string) => {
      mockExecute.mockReset();
      mockExecute.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [membership] }).mockResolvedValue({ rows: [] });
      return hydrateCandidatesWithProof([candidate], { repositorySourceBindings: [{ repositoryId, sourceRef: 'src/foo.ts' }] });
    };
    expect((await read('repo-a')).envelopes).toHaveLength(1);
    expect((await read('repo-b')).envelopes).toHaveLength(0);
  });
  it('independently reads back qualified lexical chunk identity and rejects substituted lineage', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const contentHash = createHash('sha256').update('src/foo.ts:1:content').digest('hex');
    const candidate = baseCandidate({ physicalChunkRowId: id, canonicalChunkId: 'fullrepo:src/foo.ts:1',
      lineageBindingChecksum: 'sha256:binding', lineageProducerRevision: 'producer-1',
      content_hash: `sha256:${contentHash}`, contentHashRecipe: 'fullrepo-source-ordinal-content-sha256-v1',
      sourceRevision: 'source:r1', workspaceRevision: 'workspace:r1' });
    const row = mockRow({ id, chunk_id: 'fullrepo:src/foo.ts:1', content_hash: contentHash,
      content_hash_scope: 'chunk', content_hash_algorithm: 'sha256', content_hash_version: 1, lineage_binding_checksum: 'sha256:binding',
      source_revision: 'source:r1', workspace_revision: 'workspace:r1' });
    const execute = async (record: Record<string, unknown>) => {
      mockExecute.mockReset();
      mockExecute.mockResolvedValueOnce({ rows: [record] });
      mockExecute.mockResolvedValueOnce({ rows: [{ row_id: id, packet_key: 'packet-a', canonical_chunk_id: 'fullrepo:src/foo.ts:1',
        source_ref: 'src/foo.ts', source_revision: 'source:r1', workspace_revision: 'workspace:r1',
        lineage_binding_checksum: 'sha256:binding', lineage_producer_revision: 'producer-1' }] });
      mockExecute.mockResolvedValue({ rows: [] });
      return hydrateCandidatesWithProof([candidate]);
    };
    expect((await execute(row)).envelopes).toHaveLength(1);
    for (const change of [{ chunk_id: 'other' }, { lineage_binding_checksum: 'other' },
      { source_revision: 'source:r2' }, { workspace_revision: 'workspace:r2' }, { source_ref: 'src/other.ts' }, { content_hash: 'other' }]) {
      const result = await execute({ ...row, ...change });
      expect(result.envelopes).toHaveLength(0);
      expect(result.proof.validationReasons.qualified_lineage_readback_mismatch).toBe(1);
    }
  });
  it('rejects a qualified row when independent packet membership is absent', async () => {
    const id = '22222222-2222-4222-8222-222222222222';
    mockExecute.mockReset();
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({ id, chunk_id: 'c', lineage_binding_checksum: 'binding',
      source_revision: 'source:r1', workspace_revision: 'workspace:r1' })] });
    mockExecute.mockResolvedValue({ rows: [] });
    const result = await hydrateCandidatesWithProof([baseCandidate({ physicalChunkRowId: id, canonicalChunkId: 'c',
      lineageBindingChecksum: 'binding', lineageProducerRevision: 'producer', sourceRevision: 'source:r1', workspaceRevision: 'workspace:r1' })]);
    expect(result.envelopes).toHaveLength(0);
    expect(result.proof.validationReasons.qualified_lineage_readback_mismatch).toBe(1);
  });
  it('resolves physical UUIDs before attempting metadata lookup', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    mockExecute.mockReset();
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({ id, source_revision: 'source:r1', workspace_revision: 'workspace:r1' })] });
    const result = await hydrateCandidatesWithProof([baseCandidate({ packetKey: id })]);
    expect(result.envelopes).toHaveLength(1);
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });
  it('looks up non-UUID identities with index-backed branches only', async () => {
    mockExecute.mockClear();
    mockExecute.mockResolvedValueOnce({ rows: [mockRow()] });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    await hydrateCandidatesWithProof([baseCandidate()]);
    const text = new PgDialect().sqlToQuery(mockExecute.mock.calls[0]![0]).sql.replace(/\s+/g, ' ');
    // One unindexed OR branch turns this into a ~17 s scan of the whole chunk table.
    expect(text).not.toMatch(/ OR /);
    expect(text).not.toContain('id::text');
    expect(text).not.toContain("output_meta->>'packet_key'");
    expect(text).not.toContain("output_meta->>'symbol_version_id'");
    expect(text).toContain("metadata->>'packet_key'");
    expect(text).toContain("metadata->>'tree_node_id'");
    expect(text).toContain("output_meta->>'tree_node_id'");
    expect(text).toContain("jsonb_build_object('symbol_version_id'");
  });
  it('reads physical chunk revisions when legacy metadata is empty', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({ source_revision: 'source:r1', workspace_revision: 'workspace:r1' })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    const { envelopes } = await hydrateCandidatesWithProof([baseCandidate()]);
    expect(envelopes[0]).toMatchObject({ source_revision: 'source:r1', workspace_revision: 'workspace:r1' });
  });

  it('rejects conflicting physical and mirrored revisions', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      source_revision: 'source:r1', workspace_revision: 'workspace:r1', metadata: { source_revision: 'source:r2' },
    })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    const { envelopes, proof } = await hydrateCandidatesWithProof([baseCandidate()]);
    expect(envelopes).toHaveLength(0);
    expect(proof.validationReasons.physical_revision_mirror_mismatch).toBe(1);
  });
  it('hydrates a canonical lexical row without inventing a missing tree node', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({ metadata: { tree_node_id: null } })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    const { envelopes, proof } = await hydrateCandidatesWithProof([baseCandidate()]);
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.tree_node_id).toBeUndefined();
    expect(envelopes[0]?.tree_node_ids).toEqual([]);
    expect(proof.validationReasons.envelope_build_failed).toBeUndefined();
  });
  it('preserves qualified candidate identities over null metadata fields', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      metadata: { packet_key: null, symbol_version_id: null, tree_node_id: null },
    })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes, proof } = await hydrateCandidatesWithProof([
      baseCandidate({
        scoreSource: 'ast_tree',
        symbolVersionId: 'symbol-version:qualified',
        treeNodeId: 'tree-node:qualified',
        workspaceRevision: 'sha256:workspace',
        sourceRevision: 'sha256:source',
      }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]).toMatchObject({
      packet_key: 'packet-a',
      symbol_version_id: 'symbol-version:qualified',
      tree_node_id: 'tree-node:qualified',
      workspace_revision: 'sha256:workspace',
      source_revision: 'sha256:source',
    });
    expect(proof.validationReasons).toEqual({});
  });

  it('keeps descriptive semantic tags separate from explicitly stored tree-node identities', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      semantic_tags: ['retrieval', 'candidate'],
      metadata: { tree_node_id: 'tree-node:qualified' },
    })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([baseCandidate()]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.keywords).toEqual(['retrieval', 'candidate']);
    expect(envelopes[0]?.tree_node_ids).toEqual(['tree-node:qualified']);
  });

  it('does not let registry candidate metadata stand in for a PostgreSQL symbol identity readback', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({ metadata: {
      source_revision: 'sha256:source-confirmed',
      workspace_revision: 'sha256:workspace-confirmed',
    } })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([
      baseCandidate({
        symbolVersionId: 'symbol-version:candidate-only',
        treeNodeId: 'tree-node:candidate-only',
        sourceRevision: 'sha256:source-confirmed',
        workspaceRevision: 'sha256:workspace-confirmed',
        functionRegistryEvidence: {
          snapshotChecksum: 'a'.repeat(64),
          canonicalId: 'function:candidate-only',
          symbolVersionId: 'symbol-version:candidate-only',
          treeNodeId: 'tree-node:candidate-only',
          sourceContentHash: 'b'.repeat(64),
          startByte: 0,
          endByte: 1,
          evidenceChecksum: 'c'.repeat(64),
        },
      }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.symbol_version_id).toBeUndefined();
    expect(envelopes[0]?.tree_node_id).toBeUndefined();
    expect(envelopes[0]?.tree_node_ids).toEqual([]);
  });

  it('retains registry symbol identity when the joined PostgreSQL row independently confirms it', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      metadata: {
        source_revision: 'sha256:source-confirmed',
        workspace_revision: 'sha256:workspace-confirmed',
        symbol_version_id: 'symbol-version:row-confirmed',
        tree_node_id: 'tree-node:row-confirmed',
      },
    })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([
      baseCandidate({
        symbolVersionId: 'symbol-version:row-confirmed',
        treeNodeId: 'tree-node:row-confirmed',
        sourceRevision: 'sha256:source-confirmed',
        workspaceRevision: 'sha256:workspace-confirmed',
        functionRegistryEvidence: {
          snapshotChecksum: 'a'.repeat(64),
          canonicalId: 'function:row-confirmed',
          symbolVersionId: 'symbol-version:row-confirmed',
          treeNodeId: 'tree-node:row-confirmed',
          sourceContentHash: 'b'.repeat(64),
          startByte: 0,
          endByte: 1,
          evidenceChecksum: 'c'.repeat(64),
        },
      }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.symbol_version_id).toBe('symbol-version:row-confirmed');
    expect(envelopes[0]?.tree_node_id).toBe('tree-node:row-confirmed');
    expect(envelopes[0]?.tree_node_ids).toEqual(['tree-node:row-confirmed']);
  });

  it('rejects registry hydration when the authority row does not confirm current source/workspace revisions', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({ metadata: { packet_key: 'packet-a' } })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes, proof } = await hydrateCandidatesWithProof([
      baseCandidate({
        sourceRevision: 'sha256:claimed-source',
        workspaceRevision: 'sha256:claimed-workspace',
        symbolVersionId: 'symbol-version:claimed',
        treeNodeId: 'tree-node:claimed',
        functionRegistryEvidence: {
          snapshotChecksum: 'a'.repeat(64),
          canonicalId: 'function:claimed',
          symbolVersionId: 'symbol-version:claimed',
          treeNodeId: 'tree-node:claimed',
          sourceContentHash: 'b'.repeat(64),
          startByte: 0,
          endByte: 1,
          evidenceChecksum: 'c'.repeat(64),
        },
      }),
    ]);

    expect(envelopes).toHaveLength(0);
    expect(proof.workspaceRevisionRejectedCount).toBe(1);
    expect(proof.candidateResolutions[0]).toMatchObject({
      status: 'REVISION_REJECTED',
      reason: 'REGISTRY_WORKSPACE_REVISION_UNCONFIRMED',
    });
  });

  it('does not invent a symbol-version identity from a packet key', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      metadata: { packet_key: 'packet-a', symbol_version_id: null },
    })] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([baseCandidate()]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.packet_key).toBe('packet-a');
    expect(envelopes[0]?.symbol_version_id).toBeUndefined();
  });

  it('prefers exact identity and rejects another candidate through an ambiguous source path', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      id: 'row-exact',
      source_ref: 'src/shared.ts',
      relative_path: 'src/shared.ts',
      metadata: { packet_key: 'packet-exact' },
    })] });
    mockExecute.mockResolvedValueOnce({ rows: [mockRow({
      id: 'row-newest-but-ambiguous',
      source_ref: 'src/shared.ts',
      relative_path: 'src/shared.ts',
      match_count: 2,
    })] });

    const { envelopes, proof } = await hydrateCandidatesWithProof([
      baseCandidate({ packetKey: 'packet-exact', sourceRef: 'src/shared.ts' }),
      baseCandidate({ packetKey: 'packet-other', sourceRef: 'src/shared.ts' }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.packet_key).toBe('packet-exact');
    expect(proof.candidateResolutions).toEqual([
      expect.objectContaining({
        packetKey: 'packet-exact',
        status: 'HYDRATED',
        matchedBy: 'EXACT_IDENTITY',
        rowId: 'row-exact',
      }),
      expect.objectContaining({
        packetKey: 'packet-other',
        status: 'AMBIGUOUS_SOURCE_REF',
        reason: 'SOURCE_REF_MATCHES_MULTIPLE_ROWS',
      }),
    ]);
    expect(warning).not.toHaveBeenCalled();
    warning.mockRestore();
  });

  it('populates envelope.lexical from a postgres_trigram (real ts_rank BM25) candidate', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow()] }); // exact-match query
    mockExecute.mockResolvedValueOnce({ rows: [] }); // source_ref fallback query (unused here)

    const { envelopes } = await hydrateCandidatesWithProof([
      baseCandidate({ score: 0.82, scoreSource: 'postgres_fts' }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].lexical).toBeDefined();
    expect(envelopes[0].lexical).toMatchObject({
      name: 'lexical',
      score: 0.82,
      query_coverage: 0.82,
      confidence: 0.82,
      matched_terms: [],
    });
  });

  it('bounds BM25 for the lexical feature while preserving its executor provenance', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow()] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([
      baseCandidate({ score: 0.82, scoreSource: 'postgres_bm25', contributingLanes: ['postgres_bm25'] }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]?.retrieval_source).toBe('postgres_bm25');
    expect(envelopes[0]?.retrieval_sources).toEqual(['postgres_bm25']);
    expect(envelopes[0]?.lexical?.score).toBeCloseTo(0.82 / 1.82);
  });

  it.each([NaN, Infinity, -1])('rejects invalid BM25 score %s', async (score) => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow()] });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    const { envelopes } = await hydrateCandidatesWithProof([baseCandidate({ score, scoreSource: 'postgres_bm25' })]);
    expect(envelopes[0]?.lexical).toBeUndefined();
  });

  it('does not populate envelope.lexical for a non-lexical candidate (e.g. qdrant dense)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow()] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([
      baseCandidate({ scoreSource: 'qdrant', embeddingLane: 'dense_768' }),
    ]);

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].lexical).toBeUndefined();
  });

  it('clamps an out-of-range lexical score defensively to [0, 1]', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [mockRow()] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { envelopes } = await hydrateCandidatesWithProof([
      baseCandidate({ score: 1.4, scoreSource: 'postgres_fts' }),
    ]);

    expect(envelopes[0].lexical?.score).toBe(1);
  });
});
