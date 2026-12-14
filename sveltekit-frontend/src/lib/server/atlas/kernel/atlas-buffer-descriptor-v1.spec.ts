import { describe, expect, it } from 'vitest';
import {
  AtlasBufferDescriptorV1Schema,
  AtlasBufferRegistryV1,
} from './atlas-buffer-descriptor-v1.js';

describe('P0: AtlasBufferDescriptorV1 & Content-Addressed Buffer Registry', () => {
  const baseDesc = {
    schema: 'atlas.buffer-descriptor.v1' as const,
    bufferId: 'eg2-corpus-768-v1',
    generation: 42,
    device: 'cuda:0' as const,
    dtype: 'float32' as const,
    shape: [4096, 768],
    layout: 'row-major' as const,
    byteLength: 12_582_912,
    normalized: true,
    readOnly: true,
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    corpusRevision: `sha256:${'a'.repeat(64)}`,
    ordinalDictionaryRevision: `sha256:${'b'.repeat(64)}`,
    contentSha256: `sha256:${'c'.repeat(64)}`,
    leaseGeneration: 76,
    ownership: 'GOVERNED_COMPUTE_CONTEXT' as const,
  };

  it('validates descriptors and enforces generation, digest, revision, and lease gates on acquire', () => {
    const reg = new AtlasBufferRegistryV1();
    const registered = reg.register(AtlasBufferDescriptorV1Schema.parse(baseDesc));
    expect(registered.bufferId).toBe('eg2-corpus-768-v1');

    const acquired = reg.acquire({
      bufferId: 'eg2-corpus-768-v1',
      expectedGeneration: 42,
      expectedContentSha256: `sha256:${'c'.repeat(64)}`,
      expectedCorpusRevision: `sha256:${'a'.repeat(64)}`,
      expectedLeaseGeneration: 76,
    });
    expect(acquired.byteLength).toBe(12_582_912);

    // Cannot evict while in-flight
    expect(() => reg.evict('eg2-corpus-768-v1')).toThrow(/BUFFER_IN_FLIGHT_CANNOT_EVICT/);

    // Release and evict cleanly
    expect(reg.release('eg2-corpus-768-v1')).toBe(0);
    reg.evict('eg2-corpus-768-v1');
  });

  it('rejects stale generation, content digest mismatch, and expired lease generation', () => {
    const reg = new AtlasBufferRegistryV1();
    reg.register(baseDesc);

    expect(() =>
      reg.acquire({
        bufferId: 'eg2-corpus-768-v1',
        expectedGeneration: 41,
        expectedContentSha256: `sha256:${'c'.repeat(64)}`,
        expectedCorpusRevision: `sha256:${'a'.repeat(64)}`,
        expectedLeaseGeneration: 76,
      }),
    ).toThrow(/BUFFER_GENERATION_MISMATCH/);

    expect(() =>
      reg.acquire({
        bufferId: 'eg2-corpus-768-v1',
        expectedGeneration: 42,
        expectedContentSha256: `sha256:${'d'.repeat(64)}`,
        expectedCorpusRevision: `sha256:${'a'.repeat(64)}`,
        expectedLeaseGeneration: 76,
      }),
    ).toThrow(/BUFFER_CONTENT_DIGEST_MISMATCH/);

    expect(() =>
      reg.acquire({
        bufferId: 'eg2-corpus-768-v1',
        expectedGeneration: 42,
        expectedContentSha256: `sha256:${'c'.repeat(64)}`,
        expectedCorpusRevision: `sha256:${'a'.repeat(64)}`,
        expectedLeaseGeneration: 77,
      }),
    ).toThrow(/BUFFER_LEASE_GENERATION_EXPIRED/);
  });
});
