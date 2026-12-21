import { describe, expect, it } from 'vitest';
import { admitToolResultHeadroomV2 } from './headroom-v2-adapter-v1.js';

const PIN = {
  runId: 'run-headroom-v2-01',
  workspaceRevision: `sha256:${'a'.repeat(64)}`,
  dagNodeId: 'node:retrieve:1',
  sourceRevision: `sha256:${'b'.repeat(64)}`,
  evidenceRefs: ['ev:src/a.ts#L1-L20'],
};

describe('headroom-v2-adapter-v1', () => {
  it('admits a pinned envelope with exact UTF-8 byte accounting and checksum', () => {
    const res = admitToolResultHeadroomV2({
      identity: PIN,
      toolName: 'atlas_retrieve',
      excerpt: 'ok — café', // multi-byte UTF-8
    });
    expect(res.schema).toBe('atlas.headroom-v2-envelope.v1');
    expect(res.truncated).toBe(false);
    expect(res.excerptUtf8Bytes).toBe(Buffer.byteLength('ok — café', 'utf8'));
    expect(res.excerptUtf8Bytes).toBeGreaterThan('ok — café'.length);
    expect(res.envelopeChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(res.canonicalAuthority).toBe(false);
    expect(res.writesPerformed).toBe(false);
  });

  it('fails closed on UTF-8 byte overflow in error mode and truncates on codepoint boundary in truncate mode', () => {
    const multiByte = 'é'.repeat(100); // 100 chars, 200 UTF-8 bytes
    expect(() => admitToolResultHeadroomV2({
      identity: PIN,
      toolName: 'atlas_retrieve',
      excerpt: multiByte,
      config: { maxResultBytes: 128, overflowMode: 'error' },
    })).toThrow(/HEADROOM_V2_RESULT_BYTE_BUDGET_EXCEEDED/);

    const trunc = admitToolResultHeadroomV2({
      identity: PIN,
      toolName: 'atlas_retrieve',
      excerpt: multiByte,
      config: { maxResultBytes: 129, overflowMode: 'truncate_excerpt_only' },
    });
    expect(trunc.truncated).toBe(true);
    expect(trunc.excerptUtf8Bytes).toBe(128); // never splits 2-byte UTF-8 char
    expect(trunc.excerpt).not.toContain('\uFFFD');
    expect(trunc.identity).toEqual(PIN);
  });

  it('rejects forbidden keys and invalid identity pins fail-closed', () => {
    expect(() => admitToolResultHeadroomV2({
      identity: PIN,
      toolName: 'atlas_retrieve',
      excerpt: 'ok',
      metadata: { nested: { kv_cache: 'secret' } },
    })).toThrow(/HEADROOM_V2_FORBIDDEN_KEY/);

    expect(() => admitToolResultHeadroomV2({
      identity: { ...PIN, workspaceRevision: 'bad-rev' },
      toolName: 'atlas_retrieve',
      excerpt: 'ok',
    })).toThrow();
  });
});
