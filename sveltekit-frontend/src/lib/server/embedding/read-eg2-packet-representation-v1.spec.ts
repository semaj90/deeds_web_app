import { describe, expect, it, vi } from 'vitest';
import { readEg2PacketRepresentationV1 } from './read-eg2-packet-representation-v1.js';

const chunk = {
  chunkRowId: '00000000-0000-0000-0000-000000000001', canonicalChunkId: 'chunk',
  packetKey: 'packet', sourceRef: 'src/a.ts', sourceRevision: 'source',
  workspaceRevision: 'workspace', repositoryId: 'deeds-web-app', representationRevision: null,
  contentHash: 'hash', diskSha256Matched: true,
};
const input = { chunk, packetKey: chunk.packetKey, sourceRef: chunk.sourceRef,
  sourceRevision: chunk.sourceRevision, workspaceRevision: chunk.workspaceRevision, bindingChecksum: 'binding', vector: [] };

describe('read-only EG2 packet lineage resolution', () => {
  it('refuses missing membership and always releases the snapshot', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] }));
    const release = vi.fn();
    const pool = { connect: async () => ({ query, release }) } as never;
    await expect(readEg2PacketRepresentationV1(pool, input)).rejects.toThrow('EG2_PACKET_LINEAGE_NOT_PROVEN');
    expect(query.mock.calls.map(([sql]) => String(sql))).toEqual([
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', "SET LOCAL statement_timeout = '15s'",
      expect.stringContaining('JOIN public.atlas_packet_chunk_lineage'), 'ROLLBACK',
    ]);
    expect(release).toHaveBeenCalledOnce();
  });

  it('rejects ambiguous membership and mismatched caller identity', async () => {
    for (const [rows, packetKey] of [[[{ packet_key: 'packet' }, { packet_key: 'packet' }], 'packet'],
      [[{ packet_key: 'packet' }], 'other']] as const) {
      const query = vi.fn(async (sql: string) => ({ rows: sql.includes('JOIN public.atlas_packet_chunk_lineage') ? rows : [] }));
      const release = vi.fn();
      await expect(readEg2PacketRepresentationV1({ connect: async () => ({ query, release }) } as never,
        { ...input, packetKey })).rejects.toThrow('EG2_PACKET_LINEAGE_NOT_PROVEN');
      expect(release).toHaveBeenCalledOnce();
    }
  });
});
