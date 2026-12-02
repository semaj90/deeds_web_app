import { describe, expect, it, vi } from 'vitest';
import { PostgresActorWorkspaceGrantProviderV1 } from './postgres-actor-workspace-grant-provider-v1.js';

const row = {
  actor_id: 'actor-1', actor_type: 'USER', tenant_id: null,
  workspace_id: 'workspace-1', workspace_revision: `sha256:${'a'.repeat(64)}`,
  repository_id: 'repo-1', permitted_source_refs: ['src/a.ts'],
  grant_revision: 'grant-1', status: 'GRANTED', issued_at: '2026-12-01T00:00:00Z',
  expires_at: '2026-12-03T00:00:00Z', revoked_at: null,
  task_id: null, operation_scope: null,
};
const now = () => Date.parse('2026-12-02T00:00:00Z');
function provider(rows: unknown[]) {
  const query = vi.fn(async (_text: string, _values?: unknown[]) => ({ rows }));
  return { query, grants: new PostgresActorWorkspaceGrantProviderV1({ query }, now) };
}
const lookup = (g: PostgresActorWorkspaceGrantProviderV1) => g.getGrant('actor-1', 'workspace-1', 'repo-1');
const list = (g: PostgresActorWorkspaceGrantProviderV1) => g.getGrantsForWorkspaceRevision('actor-1', 'workspace-1', row.workspace_revision);
const latest = (g: PostgresActorWorkspaceGrantProviderV1) => g.getLatestGrantRevision('actor-1', 'workspace-1', 'repo-1');
const revoked = (g: PostgresActorWorkspaceGrantProviderV1) => g.isRevoked('grant-1', 'actor-1');

describe('general grant provider operation-scope isolation', () => {
  it('filters both scope columns before choosing latest grant on all four read paths', async () => {
    const { grants, query } = provider([]);
    expect(await lookup(grants)).toBeNull();
    expect(await list(grants)).toEqual([]);
    expect(await latest(grants)).toBeNull();
    expect(await revoked(grants)).toBe(true);
    expect(query).toHaveBeenCalledTimes(4);
    for (const [sql] of query.mock.calls) {
      expect(sql).toMatch(/AND task_id IS NULL AND operation_scope IS NULL/);
    }
  });
  it('preserves a valid unscoped grant across all reads', async () => {
    const { grants } = provider([row]);
    expect((await lookup(grants))?.status).toBe('GRANTED');
    expect((await list(grants))[0]?.grantRevision).toBe('grant-1');
    expect(await latest(grants)).toBe('grant-1');
    expect(await revoked(grants)).toBe(false);
  });
  it.each([
    { task_id: 'GAP-P5', operation_scope: 'EG2_CANONICAL_EMBEDDING_WRITE' },
    { task_id: null, operation_scope: 'EG2_CANONICAL_EMBEDDING_WRITE' },
    { task_id: 'GAP-P5', operation_scope: null },
    { task_id: undefined, operation_scope: undefined },
  ])('rejects unexpected scope metadata even if a provider returns it: %j', async (scope) => {
    const { grants } = provider([{ ...row, ...scope }]);
    for (const read of [lookup, list, latest, revoked]) {
      await expect(read(grants)).rejects.toThrow('GRANT_SCOPE_NOT_GENERAL');
    }
  });
  it('rejects an unknown status rather than promoting it to GRANTED', async () => {
    const { grants } = provider([{ ...row, status: 'UNRECOGNIZED' }]);
    await expect(lookup(grants)).rejects.toThrow('GRANT_ROW_INVALID:status');
    await expect(list(grants)).rejects.toThrow('GRANT_ROW_INVALID:status');
  });
  it('preserves revoked and expired general grant refusal', async () => {
    const revokedProvider = provider([{ ...row, revoked_at: '2026-12-01T12:00:00Z' }]).grants;
    expect((await lookup(revokedProvider))?.status).toBe('DENIED');
    expect(await revoked(revokedProvider)).toBe(true);
    const expired = provider([{ ...row, expires_at: '2026-12-01T12:00:00Z' }]).grants;
    expect((await lookup(expired))?.status).toBe('DENIED');
  });
  it('does not fall back on missing scope columns or a failed query', async () => {
    const grants = new PostgresActorWorkspaceGrantProviderV1({
      query: async () => { throw new Error('undefined column task_id'); },
    }, now);
    for (const read of [lookup, list, latest, revoked]) {
      await expect(read(grants)).rejects.toThrow('undefined column');
    }
  });
});
