import { describe, expect, it, vi } from 'vitest';
import {
  buildNesChromPacketKey,
  DEFAULT_NES_CHROM_MODEL,
  persistNesChromPacket,
  persistNesChromPacketWithHits,
} from './nes-chrom-packet-service.js';

describe('nes-chrom-packet-service (PASS 1)', () => {
  it('avoids truncation collisions across revisions, representations, models, and generations', () => {
    const base = {
      featureId: 'ace.context.pack',
      queryHash: 'a'.repeat(64),
      chunkId: 'chunk-prefix-' + 'x'.repeat(80),
      sourceRevision: 'sha256:' + '1'.repeat(64),
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      model: DEFAULT_NES_CHROM_MODEL,
      packetGeneration: 1,
    };
    const kBase = buildNesChromPacketKey(base);
    expect(kBase).toMatch(/^nes:ace\.context\.pack:[0-9a-f]{24}$/);
    expect(buildNesChromPacketKey({ ...base, queryHash: 'a'.repeat(32) + 'b'.repeat(32) })).not.toBe(kBase);
    expect(buildNesChromPacketKey({ ...base, chunkId: 'chunk-prefix-' + 'x'.repeat(79) + 'y' })).not.toBe(kBase);
    expect(buildNesChromPacketKey({ ...base, sourceRevision: 'sha256:' + '2'.repeat(64) })).not.toBe(kBase);
    expect(buildNesChromPacketKey({ ...base, representationId: 'lexical_bm25_v1' })).not.toBe(kBase);
    expect(buildNesChromPacketKey({ ...base, packetGeneration: 2 })).not.toBe(kBase);
  });

  it('updates embedding, model, and lane on packetKey conflict and uses DEFAULT_NES_CHROM_MODEL', async () => {
    let conflictSet: Record<string, unknown> | null = null;
    const mockExecutor = {
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          onConflictDoUpdate: vi.fn((cfg: { set: Record<string, unknown> }) => {
            conflictSet = cfg.set;
            return {
              returning: vi.fn(async () => [{ id: 'pkt-uuid-1', packetKey: 'nes:ace.context.pack:abc' }]),
            };
          }),
        })),
      })),
    } as any;

    const res = await persistNesChromPacket(
      {
        queryHash: 'q1',
        chunkId: 'c1',
        sourceRef: 'src/a.ts',
        sourceRevision: 'sha256:' + '1'.repeat(64),
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        packetGeneration: 3,
        featureId: 'ace.context.pack',
        embedding: [0.1, 0.2],
      },
      mockExecutor,
    );

    expect(res).toEqual({ packetId: 'pkt-uuid-1', packetKey: 'nes:ace.context.pack:abc' });
    expect(conflictSet).toBeTruthy();
    expect(conflictSet?.model).toBe(DEFAULT_NES_CHROM_MODEL);
    expect(conflictSet?.embedding).toEqual([0.1, 0.2]);
    expect(conflictSet?.lane).toBe('semantic_packet');
    expect((conflictSet?.payload as Record<string, unknown>)?.packetGeneration).toBe(3);
  });

  it('wraps packet + KAG/DAG hits in a transaction and surfaces hit insert failures instead of swallowing them', async () => {
    let callCount = 0;
    const tx = {
      insert: vi.fn(() => {
        callCount += 1;
        if (callCount === 1) {
          return {
            values: vi.fn(() => ({
              onConflictDoUpdate: vi.fn(() => ({
                returning: vi.fn(async () => [{ id: 'pkt-uuid-2', packetKey: 'nes:ace.context.pack:def' }]),
              })),
            })),
          };
        }
        return {
          values: vi.fn(async () => {
            throw new Error('KAG_DAG_HIT_CONSTRAINT_VIOLATION');
          }),
        };
      }),
    };
    const mockDb = {
      transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as any;

    await expect(
      persistNesChromPacketWithHits(
        {
          queryHash: 'q2',
          chunkId: 'c2',
          sourceRef: 'src/b.ts',
          featureId: 'ace.context.pack',
        },
        [{ chunkId: 'c2', sourceRef: 'src/b.ts', hitType: 'kag', score: 0.9 }],
        mockDb,
      ),
    ).rejects.toThrow('KAG_DAG_HIT_CONSTRAINT_VIOLATION');
    expect(mockDb.transaction).toHaveBeenCalledTimes(1);
  });
});
