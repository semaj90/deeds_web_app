import { describe, expect, it } from 'vitest';
import {
  ACE_PROMPT_TOKEN_BUDGET_V1,
  MAX_VALKEY_DESCRIPTOR_BYTES_V1,
  measureAndValidateValkeyDescriptorV1,
  writeAuthorizedValkeyDescriptorWithReadbackV1,
} from './valkey-descriptor-alignment-v1.js';

describe('ACEPKT-12 Valkey 4096-byte descriptor & centroid alignment', () => {
  it('measures compact descriptors within 4096 UTF-8 bytes and separates byte cap from token budget', () => {
    expect(MAX_VALKEY_DESCRIPTOR_BYTES_V1).toBe(4096);
    expect(ACE_PROMPT_TOKEN_BUDGET_V1).toBe(4096);
    const res = measureAndValidateValkeyDescriptorV1({
      namespace: 'PACKET_DIGEST',
      centroidId: 'centroid:12',
      workspaceRevision: 'sha256:' + 'a'.repeat(64),
      artifactChecksum: 'b'.repeat(64),
    });
    expect(res.within4096Bytes).toBe(true);
    expect(res.utf8Bytes).toBeLessThanOrEqual(4096);
    expect(res.headroomBytes).toBe(4096 - res.utf8Bytes);
  });

  it('rejects descriptors > 4096 UTF-8 bytes, KV cache, token state, hidden thoughts, and raw vectors', () => {
    expect(() => measureAndValidateValkeyDescriptorV1({ note: 'x'.repeat(4097) })).toThrow(
      /VALKEY_DESCRIPTOR_EXCEEDS_4096_BYTES/,
    );
    expect(() => measureAndValidateValkeyDescriptorV1({ kv_cache: 'slot0' })).toThrow(/VALKEY_FORBIDDEN_FIELD.*kv_cache/);
    expect(() => measureAndValidateValkeyDescriptorV1({ token_state: [1, 2] })).toThrow(
      /VALKEY_FORBIDDEN_FIELD.*token_state/,
    );
    expect(() => measureAndValidateValkeyDescriptorV1({ hiddenThoughts: 'secret' })).toThrow(
      /VALKEY_FORBIDDEN_FIELD.*hiddenThoughts/,
    );
    expect(() =>
      measureAndValidateValkeyDescriptorV1({ disguisedCentroid: Array.from({ length: 16 }, (_, i) => i * 0.01) }),
    ).toThrow(/VALKEY_FORBIDDEN_RAW_VECTOR_ARRAY/);
  });

  it('requires write authorization and verifies independent readback checksum', async () => {
    const mem = new Map<string, string>();
    await expect(
      writeAuthorizedValkeyDescriptorWithReadbackV1({
        key: 'atlas:centroid:1',
        payload: { centroidId: 'c1', workspaceRevision: 'r1' },
        ttlSeconds: 300,
        authorization: { authorized: false, authorizedBy: '', scope: '' },
        writeFn: async (k, v) => {
          mem.set(k, v);
        },
        readFn: async (k) => mem.get(k) ?? null,
      }),
    ).rejects.toThrow('VALKEY_WRITE_UNAUTHORIZED');

    const ok = await writeAuthorizedValkeyDescriptorWithReadbackV1({
      key: 'atlas:centroid:1',
      payload: { centroidId: 'c1', workspaceRevision: 'r1' },
      ttlSeconds: 300,
      authorization: { authorized: true, authorizedBy: 'operator:test', scope: 'centroid_descriptor' },
      writeFn: async (k, v) => {
        mem.set(k, v);
      },
      readFn: async (k) => mem.get(k) ?? null,
    });
    expect(ok.status).toBe('WRITTEN_AND_VERIFIED');
    expect(ok.readbackVerified).toBe(true);

    // Corrupted readback fails closed
    await expect(
      writeAuthorizedValkeyDescriptorWithReadbackV1({
        key: 'atlas:centroid:2',
        payload: { centroidId: 'c2', workspaceRevision: 'r1' },
        ttlSeconds: 300,
        authorization: { authorized: true, authorizedBy: 'operator:test', scope: 'centroid_descriptor' },
        writeFn: async (k) => {
          mem.set(k, '{"centroidId":"corrupted"}');
        },
        readFn: async (k) => mem.get(k) ?? null,
      }),
    ).rejects.toThrow('VALKEY_READBACK_CHECKSUM_MISMATCH');
  });
});
