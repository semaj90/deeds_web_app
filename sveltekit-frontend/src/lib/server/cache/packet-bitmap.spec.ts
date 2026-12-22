import { describe, expect, it } from 'vitest';
import type Redis from 'ioredis';
import { PacketBitmapCache } from './packet-bitmap.js';

const gates = ['featureIdPresent', 'sourceRefTrusted', 'aceCacheHit', 'kagNeighborAvailable',
  'dagEdgeExists', 'summaryExists', 'embeddingExists', 'allMirrorsSynced'] as const;

describe('packet bitmap Valkey bit order', () => {
  it.each([-1, 8, 0.5, NaN])('rejects invalid gate offset %s', async index => {
    const cache = new PacketBitmapCache({} as Redis);
    await expect(cache.setGate('test', index, true)).rejects.toThrow('Gate index');
  });
  it.each(gates.map((gate, index) => ({ gate, index })))(
    'reads SETBIT offset $index as $gate', async ({ gate, index }) => {
      let byte = 0;
      const redis = {
        setbit: async (_key: string, offset: number, value: number) => {
          const mask = 1 << (7 - offset);
          byte = value ? byte | mask : byte & ~mask;
        },
        getBuffer: async () => Buffer.from([byte])
      };
      const cache = new PacketBitmapCache(redis as unknown as Redis);
      await cache.setGate('test', index, true);
      const observed = await cache.getGates('test');
      expect(byte).toBe(1 << (7 - index));
      expect(gates.filter(key => observed[key])).toEqual([gate]);
      await cache.setGate('test', index, false);
      expect(Object.values(await cache.getGates('test')).some(Boolean)).toBe(false);
    });
});
