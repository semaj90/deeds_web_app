import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn(), connect: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ pool: { connect: db.connect } }));
import { readRetrievedChunkLineageV1 } from './retrieved-chunk-lineage-reader-v1.js';

const sourceRevision = 'sha256:' + 'a'.repeat(64);
const workspaceRevision = 'sha256:' + 'b'.repeat(64);
const request = { chunkRowId: '11111111-1111-1111-1111-111111111111', sourceRef: 'src/a.ts',
  sourceRevision, workspaceRevision };
const row = {
  chunk_row_id: request.chunkRowId, canonical_chunk_id: 'chunk:1', source_ref: request.sourceRef,
  source_revision: sourceRevision, workspace_revision: workspaceRevision, file_content_hash: 'a'.repeat(64),
  packet_key: 'packet:1', packet_source_ref: request.sourceRef, packet_source_revision: sourceRevision,
  packet_workspace_revision: workspaceRevision, membership_status: 'EXACT_MULTI_MEMBER', revision_status: 'PROVEN',
  lineage_binding_checksum: 'c'.repeat(64), packet_binding_checksum: 'c'.repeat(64),
  source_binding_checksum: 'd'.repeat(64), authorized_workspace_revision: workspaceRevision,
  lineage_producer_revision: 'producer:1', repo_id: 'repo', canonical_source_ref: request.sourceRef,
  content_digest: 'a'.repeat(64), binding_checksum: 'c'.repeat(64),
};
beforeEach(() => {
  vi.resetAllMocks();
  db.connect.mockResolvedValue({ query: db.query, release: db.release });
  db.query.mockImplementation(async (sql: string) => ({ rows: sql.includes('SELECT c.id') ? [row] : [] }));
});
describe('retrieved chunk lineage', () => {
  it('qualifies exact physical membership and rolls back the read-only transaction', async () => {
    expect(await readRetrievedChunkLineageV1([request], 'repo')).toMatchObject([
      { status: 'CHUNK_REVISION_QUALIFIED', packetKey: 'packet:1', canonicalChunkId: 'chunk:1' },
    ]);
    expect(db.query.mock.calls[0]?.[0]).toContain('READ ONLY');
    expect(db.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(db.release).toHaveBeenCalledOnce();
  });
  it('rejects stale or conflicting packet binding', async () => {
    db.query.mockImplementation(async (sql: string) => ({ rows: sql.includes('SELECT c.id')
      ? [{ ...row, packet_binding_checksum: 'd'.repeat(64) }] : [] }));
    expect(await readRetrievedChunkLineageV1([request], 'repo')).toMatchObject([{ status: 'REJECTED' }]);
  });
  it('uses the requested source binding while retaining the historical chunk mirror', async () => {
    db.query.mockImplementation(async (sql: string) => ({ rows: sql.includes('SELECT c.id')
      ? [{ ...row, workspace_revision: 'sha256:' + 'e'.repeat(64) }] : [] }));
    expect(await readRetrievedChunkLineageV1([request], 'repo')).toMatchObject([{ status: 'CHUNK_REVISION_QUALIFIED' }]);
    const sql = db.query.mock.calls.find(([statement]) => String(statement).includes('SELECT c.id'))?.[0];
    expect(sql).toContain('AS requested(chunk_row_id, workspace_revision)');
    expect(sql).toContain('requested.chunk_row_id = c.id');
    expect(sql).toContain('b.workspace_revision = requested.workspace_revision');
    expect(sql).toContain('p.workspace_revision_key = c.workspace_revision');
  });
  it('rejects an unauthorized workspace and invalid source binding checksum', async () => {
    for (const patch of [{ authorized_workspace_revision: 'sha256:' + 'e'.repeat(64) }, { source_binding_checksum: 'invalid' }]) {
      db.query.mockImplementation(async (sql: string) => ({ rows: sql.includes('SELECT c.id') ? [{ ...row, ...patch }] : [] }));
      expect(await readRetrievedChunkLineageV1([request], 'repo')).toMatchObject([{ status: 'REJECTED' }]);
    }
  });
  it('rejects duplicate requests before connecting', async () => {
    await expect(readRetrievedChunkLineageV1([request, request], 'repo')).rejects.toThrow('SCOPE_INVALID');
    expect(db.connect).not.toHaveBeenCalled();
  });
  it('rejects ambiguous membership and missing rows', async () => {
    db.query.mockImplementation(async (sql: string) => ({ rows: sql.includes('SELECT c.id') ? [row, row] : [] }));
    expect(await readRetrievedChunkLineageV1([request], 'repo')).toMatchObject([{ status: 'AMBIGUOUS' }]);
    db.query.mockResolvedValue({ rows: [] });
    expect(await readRetrievedChunkLineageV1([request], 'repo')).toMatchObject([{ status: 'MISSING' }]);
  });
});
