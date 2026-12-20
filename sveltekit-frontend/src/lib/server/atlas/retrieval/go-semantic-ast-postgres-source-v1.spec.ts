import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { derivePacketRevisionV1 } from '../identity/packet-revision-v1.js';
import { createPostgresGoSemanticAstSourceV1 } from './go-semantic-ast-postgres-source-v1.js';

const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-ast-')); roots.push(root);
  const bytes = Buffer.from('export interface Foo {\r\n x: string;\r\n}');
  await writeFile(path.join(root, 'a.ts'), bytes);
  const sourceRevision = 'sha256:' + hash(bytes), content = bytes.toString().replaceAll('\r\n', '\n');
  const packetRevision = derivePacketRevisionV1({ packetKey: 'packet', sourceRef: 'a.ts', sourceRevision,
    contentDigest: hash(content), packetSchemaRevision: 'atlas-packet-schema-v1' }).packetRevision;
  const checksum = hash(['repo', 'ws', 'a.ts', sourceRevision, hash(bytes), String(bytes.length), 'producer'].join(':'));
  const row = { packet_key: 'packet', source_ref: 'a.ts', source_revision: sourceRevision, packet_hash: hash(content),
    packet_revision: packetRevision, admitted_workspace: 'ws', authority_scope: 'ADMITTED_EXECUTION_SOURCE_BINDING',
    admitted_checksum: checksum, binding_checksum: checksum, repo_id: 'repo', producer_revision: 'producer', execution_id: 'execution',
    chunk_id: 'chunk', content, content_hash: hash(content), symbol_version_id: 'symbol', upstream_node_id: 'node',
    qualified_symbol: 'Foo', byte_start: 7, byte_end: bytes.length, content_digest: hash(bytes), byte_length: bytes.length,
    source_content_hash: hash(bytes), span: { status: 'BYTE_MATCH_NOT_ADMITTED', sourceRef: 'a.ts', sourceRevision,
      sourceByteLength: bytes.length, startByte: 0, endByte: bytes.length, sourceSpanDigest: 'sha256:' + hash(bytes),
      method: 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH', chunkRecipeRevision: 'crlf_to_lf_v1', chunkContentSha256: 'sha256:' + hash(content) } };
  const query = vi.fn(async (sql: string) => ({ rows: sql.includes('SELECT p.packet_key') ? [row] : [] }));
  const release = vi.fn();
  const fetchPackets = vi.fn(async () => ({ packets: [{ treeNodeId: 'node' }] }));
  const source = createPostgresGoSemanticAstSourceV1({ sourceRoot: root, connect: async () => ({ query, release }), fetchPackets: fetchPackets as never });
  const input = { query: 'Foo', runId: 'run', grant: { status: 'AUTHORIZED' as const, actorId: 'actor',
    workspaceId: '123e4567-e89b-42d3-a456-426614174000', workspaceRevision: 'ws', repositoryIds: ['repo'],
    allowedSourceRefs: ['a.ts'], repositorySourceBindings: [{ repositoryId: 'repo', sourceRef: 'a.ts' }], authorityRef: 'grant' }, sourceRevisionByRef: { 'a.ts': sourceRevision } };
  return { source, input, row, query, release, fetchPackets };
}
describe('read-only PostgreSQL semantic AST source', () => {
  it('rejects repository/source substitutions before fetching Go receipts', async () => {
    const f = await fixture();
    f.row.repo_id = 'other';
    await expect(f.source(f.input)).rejects.toThrow('GO_AST_REPOSITORY_SOURCE_BINDING_MISMATCH');
    expect(f.fetchPackets).not.toHaveBeenCalled();
  });
  it('binds exact bytes and uses a read-only transaction before requesting Go receipts', async () => {
    const f = await fixture(), result = await f.source(f.input);
    expect(result?.bindings[0]).toMatchObject({ packetKey: 'packet', chunkRecipe: 'crlf_to_lf_v1', treeNodeId: 'node' });
    expect(f.query.mock.calls[0][0]).toContain('READ ONLY');
    expect(f.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('rejects stale source, altered admission and altered packet revision', async () => {
    for (const mutate of [ (f: Awaited<ReturnType<typeof fixture>>) => { f.row.admitted_checksum = 'other'; },
      (f: Awaited<ReturnType<typeof fixture>>) => { f.row.packet_revision = 'stale'; },
      (f: Awaited<ReturnType<typeof fixture>>) => { f.row.content_hash = 'bad'; } ]) {
      const f = await fixture(); mutate(f);
      await expect(f.source(f.input)).rejects.toThrow();
      expect(f.fetchPackets).not.toHaveBeenCalled();
      expect(f.release).toHaveBeenCalledOnce();
    }
  });
  it('does not query for unbounded natural-language searches', async () => {
    const f = await fixture();
    expect(await f.source({ ...f.input, query: 'where is Foo defined?' })).toBeNull();
    expect(f.query).not.toHaveBeenCalled();
  });
  it('accepts only the exact historical source-qualified chunk hash recipe', async () => {
    const f = await fixture();
    f.row.chunk_id = 'fullrepo:a.ts:12';
    f.row.content_hash = hash(`a.ts:12:${f.row.content}`);
    expect((await f.source(f.input))?.bindings[0].chunkHashRecipe).toBe('fullrepo_path_ordinal_v1');
    f.row.chunk_id = 'fullrepo:other.ts:12';
    await expect(f.source(f.input)).rejects.toThrow('GO_AST_SOURCE_SPAN_MISMATCH');
  });
});
