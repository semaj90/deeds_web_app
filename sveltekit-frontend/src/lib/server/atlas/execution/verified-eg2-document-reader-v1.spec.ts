import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVerifiedEg2DocumentReaderV1 } from './verified-eg2-document-reader-v1.js';

const digest = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'atlas-eg2-reader-'));
  roots.push(root);
  const content = 'export const café = 1;';
  writeFileSync(join(root, 'example.ts'), content + '\n');
  const revision = digest(content + '\n');
  const workspaceRevision = digest('workspace');
  const row = { repo_id: 'repo', chunk_row_id: 'row', canonical_chunk_id: 'chunk',
    packet_key: 'packet', source_ref: 'example.ts', source_revision: revision,
    workspace_revision: workspaceRevision, representation_revision: digest('representation'),
    content_hash: digest(content), line_start: 1, line_end: 1, content };
  const query = vi.fn(async () => ({ rows: [row] }));
  const readLineage = vi.fn(async () => [{ status: 'CHUNK_REVISION_QUALIFIED', packetKey: 'packet', canonicalChunkId: 'chunk' }]);
  const readCanonical = vi.fn(async () => [{ chunkRowId: 'row', representationRevision: digest('representation'), modelArtifactSha256: digest('model'),
    tokenizerSha256: digest('tokenizer'), inputRecipeSha256: digest('recipe') }]);
  const reader = createVerifiedEg2DocumentReaderV1({
    pool: { query } as never, rootsByRepositoryId: new Map([['repo', root]]),
    readLineage: readLineage as never, readCanonical: readCanonical as never,
  });
  const args = { scope: { workspaceRevision, repositoryIds: ['repo'], allowedSourceRefs: ['example.ts'],
    repositorySourceBindings: [{ repositoryId: 'repo', sourceRef: 'example.ts' }] },
    ordinalMap: { workspaceRevision, candidates: [{ canonicalId: 'chunk', packetKey: 'packet',
      sourceRef: 'example.ts', sourceRevision: revision }] } };
  return { reader, args: args as never, row, query, readLineage, readCanonical, root };
}

describe('verified EG2 document reader', () => {
  it('rejects a source assigned to another repository even when both occur in the scope', async () => {
    const f = fixture();
    const args = f.args as { scope: { repositoryIds: string[]; repositorySourceBindings: { repositoryId: string; sourceRef: string }[] } };
    args.scope.repositorySourceBindings = [{ repositoryId: 'other', sourceRef: 'example.ts' }];
    args.scope.repositoryIds.push('other');
    expect(await f.reader(f.args)).toBeNull();
    expect(f.readCanonical).not.toHaveBeenCalled();
  });
  it('stops before database reads when cancelled', async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();
    expect(await f.reader({ ...f.args, signal: controller.signal })).toBeNull();
    expect(f.query).not.toHaveBeenCalled();
    expect(f.readCanonical).not.toHaveBeenCalled();
  });
  it('binds qualified lineage, exact UTF-8 bytes and canonical proof', async () => {
    const f = fixture();
    const result = await f.reader(f.args);
    expect(result?.chunks[0]?.sourceSpan).toEqual({ unit: 'bytes', start: 0, end: Buffer.byteLength(f.row.content) });
    expect(result?.proofs.has('row')).toBe(true);
    expect(f.readLineage).toHaveBeenCalledOnce();
  });
  it('preserves the physical embedding stamp under a separately authorized workspace binding', async () => {
    const f = fixture();
    const historical = digest('historical workspace');
    f.query.mockResolvedValueOnce({ rows: [{ ...f.row, embedding_workspace_revision: historical }] });
    const result = await f.reader(f.args);
    expect(result?.chunks[0]).toMatchObject({ workspaceRevision: f.row.workspace_revision,
      embeddingWorkspaceRevision: historical, repositoryId: 'repo' });
    expect(f.readCanonical).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining([
      expect.objectContaining({ embeddingWorkspaceRevision: historical, repositoryId: 'repo' }),
    ]));
  });
  it('resolves a missing chunk representation from the verified receipt and rejects conflicting revisions', async () => {
    const f = fixture();
    f.query.mockResolvedValueOnce({ rows: [{ ...f.row, representation_revision: null }] });
    const result = await f.reader(f.args);
    expect(result?.representationRevision).toBe(f.row.representation_revision);
    expect(result?.chunks[0]?.representationRevision).toBe(f.row.representation_revision);
    f.readCanonical.mockResolvedValueOnce([{ chunkRowId: 'row', representationRevision: digest('other'),
      modelArtifactSha256: digest('model'), tokenizerSha256: digest('tokenizer'), inputRecipeSha256: digest('recipe') }]);
    expect(await f.reader(f.args)).toBeNull();
  });
  it('refuses ambiguity and stale source bytes before reading vectors', async () => {
    const f = fixture();
    f.query.mockResolvedValueOnce({ rows: [f.row, f.row] });
    expect(await f.reader(f.args)).toBeNull();
    writeFileSync(join(f.root, 'example.ts'), 'changed');
    expect(await f.reader(f.args)).toBeNull();
    expect(f.readCanonical).not.toHaveBeenCalled();
  });
  it('refuses a substituted packet and unqualified lineage', async () => {
    const f = fixture();
    f.query.mockResolvedValueOnce({ rows: [{ ...f.row, packet_key: 'other' }] });
    expect(await f.reader(f.args)).toBeNull();
    f.readLineage.mockResolvedValueOnce([{ status: 'REJECTED', packetKey: 'packet', canonicalChunkId: 'chunk' }]);
    expect(await f.reader(f.args)).toBeNull();
    expect(f.readCanonical).not.toHaveBeenCalled();
  });
});
