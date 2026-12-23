import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), release: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ pool: { connect: db.connect } }));
import { readGraphV2TraversalSeedsV1 } from './graph-v2-retrieval-fanout-v1.js';

describe('graph read connection boundary', () => {
  it('cancels a queued checkout and releases a late connection without querying', async () => {
    const controller = new AbortController();
    let grant: (connection: unknown) => void = () => {};
    db.connect.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
    db.query.mockClear();
    db.release.mockClear();
    const read = readGraphV2TraversalSeedsV1({ packetKeys: ['p1'], repoId: 'test-repo',
      workspaceRevision: `sha256:${'a'.repeat(64)}`, signal: controller.signal });
    controller.abort();
    await expect(read).rejects.toThrow('GRAPH_V2_TRAVERSAL_ABORTED');
    grant({ query: db.query, release: db.release });
    await Promise.resolve();
    expect(db.release).toHaveBeenCalledOnce();
    expect(db.query).not.toHaveBeenCalled();
  });
  it('destroys the checked-out connection when a query is cancelled', async () => {
    const controller = new AbortController();
    let rejectQuery: (error: Error) => void = () => {};
    db.connect.mockResolvedValue({ query: db.query, release: db.release });
    db.query.mockImplementation((sql: string) => sql.startsWith('SELECT')
      ? new Promise((_, reject) => { rejectQuery = reject; controller.abort(); }) : Promise.resolve({ rows: [] }));
    db.release.mockImplementation((destroy: boolean) => { if (destroy) rejectQuery(Error('connection closed')); });
    await expect(readGraphV2TraversalSeedsV1({ packetKeys: ['p1'], repoId: 'test-repo', workspaceRevision: `sha256:${'a'.repeat(64)}`,
      signal: controller.signal })).rejects.toThrow('connection closed');
    expect(db.release).toHaveBeenCalledTimes(1);
    expect(db.release).toHaveBeenCalledWith(true);
    expect(db.query.mock.calls.map(([sql]) => String(sql).split(' ')[0])).toEqual(['BEGIN', 'SET', 'SELECT']);
  });
});
