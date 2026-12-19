// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/env.server.js', async (importOriginal) => {
  const original = await importOriginal<{ ENV: Record<string, unknown> }>();
  return { ...original, ENV: { ...original.ENV, GO_RETRIEVAL_HTTP_URL: 'http://retrieval.test', SERVICE_AUTH_TOKEN: 'fixture-token' } };
});
import { retrieveQualifiedGoFtsV1 } from './retrieve-candidates.js';

const workspace = `sha256:${'a'.repeat(64)}`;
const source = `sha256:${'b'.repeat(64)}`;
const scope = { workspaceRevision: workspace, sourceRevisionByRef: { 'src/a': source } };
const row = { id: 'chunk', packet_key: 'packet', canonical_chunk_id: 'chunk', source_ref: 'src/a',
  workspace_revision: workspace, source_revision: source, content_hash: workspace,
  content_hash_recipe: 'fullrepo-source-ordinal-content-sha256-v1',
  lineage_binding_checksum: source, lineage_producer_revision: 'producer', identity_status: 'PASS', score: 0.5 };
afterEach(() => vi.unstubAllGlobals());

describe('qualified Go lexical executor', () => {
  it('sends authenticated scoped requests and preserves source identity', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ qualified_only: true,
      qualified_workspace_revision: workspace, lane: 'postgres_fts', identity_status: 'PASS', results: [row] }) });
    vi.stubGlobal('fetch', fetch);
    const hits = await retrieveQualifiedGoFtsV1('query', 12, scope);
    expect(hits).toMatchObject([{ packetKey: 'packet', sourceRef: 'src/a', sourceRevision: source,
      workspaceRevision: workspace, scoreSource: 'postgres_fts', canonicalChunkId: 'chunk',
      lineageBindingChecksum: source, lineageProducerRevision: 'producer' }]);
    const [, request] = fetch.mock.calls[0];
    expect(request.headers.authorization).toBe('Bearer fixture-token');
    expect(JSON.parse(request.body)).toMatchObject({ qualified_only: true, source_revision_by_ref: scope.sourceRevisionByRef });
  });
  it('propagates service refusals and rejects legacy responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [row] }) }));
    await expect(retrieveQualifiedGoFtsV1('query', 12, scope)).rejects.toThrow('QUALIFIED_FTS_HTTP_503');
    await expect(retrieveQualifiedGoFtsV1('query', 12, scope)).rejects.toThrow('QUALIFIED_FTS_CONTRACT_UNSUPPORTED');
  });
});
