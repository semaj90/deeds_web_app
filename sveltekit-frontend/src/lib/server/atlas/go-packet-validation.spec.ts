import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db/client.js', () => ({ pool: { query } }));

import { createAtlasRuntimeContext } from './atlas-runtime-context.js';
import { validatePacketFromGo } from './go-retrieval-grpc-client.js';

const runtime = createAtlasRuntimeContext({ runId: 'run', threadId: 'thread', resourceId: 'resource',
  workspaceId: 'ws', packetKey: 'packet', workspaceRevision: 'ws-r', packetRevision: 'packet-r' });
const row = { packet_key: 'packet', source_ref: 'src/file.ts', source_revision: 'source-r' };

describe('canonical packet source lookup', () => {
  beforeEach(() => query.mockReset());

  it('checks source identity against the canonical row without issuing a receipt', async () => {
    query.mockResolvedValue({ rows: [row] });
    const result = await validatePacketFromGo(runtime, 'packet', { sourceRef: row.source_ref, sourceRevision: row.source_revision });
    expect(result).toEqual({ valid: true, status: 'PASS', errors: [] });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('LIMIT 2'), ['packet']);
  });

  it('rejects ambiguous, missing and stale canonical sources', async () => {
    for (const rows of [[], [row, row]]) {
      query.mockResolvedValue({ rows });
      expect((await validatePacketFromGo(runtime, 'packet', {})).valid).toBe(false);
    }
    query.mockResolvedValue({ rows: [row] });
    expect((await validatePacketFromGo(runtime, 'packet', { sourceRef: 'other' })).valid).toBe(false);
    expect((await validatePacketFromGo(runtime, 'packet', { sourceRevision: 'stale' })).valid).toBe(false);
  });
});
