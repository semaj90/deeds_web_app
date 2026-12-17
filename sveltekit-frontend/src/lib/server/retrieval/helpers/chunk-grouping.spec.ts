import { describe, expect, it } from 'vitest';
import { postProcessCandidates, type PostProcessDecision } from '../post-process-reranker.js';
import { capByKey, directoryKey, fileKey } from './chunk-grouping.js';

describe('fileKey', () => {
  it.each([
    'sveltekit-frontend/src/lib/a.ts',
    'src/lib/a.ts',
    './src/lib/a.ts',
    'src\\lib\\a.ts',
    'src//lib/a.ts#function:foo',
  ])('treats %s as the same file', (ref) => {
    expect(fileKey(ref)).toBe('src/lib/a.ts');
  });
  it.each(['', '   ', null, undefined])('has no key for %j', (ref) => {
    expect(fileKey(ref)).toBeNull();
  });
});

describe('directoryKey', () => {
  it('uses the full parent directory', () => {
    expect(directoryKey('src/lib/server/auth/session.ts')).toBe('src/lib/server/auth');
    expect(directoryKey('package.json')).toBe('.');
    expect(directoryKey('')).toBeNull();
  });
});

describe('capByKey', () => {
  const refs = ['a/1.ts', 'a/1.ts', 'a/2.ts', '', ''];
  it('keeps the first N per key in input order and never drops unkeyed items', () => {
    expect(capByKey(refs, fileKey, 1).kept).toEqual(['a/1.ts', 'a/2.ts', '', '']);
  });
  it.each([0, -1, NaN])('is disabled for max=%s', (max) => {
    expect(capByKey(refs, fileKey, max).kept).toEqual(refs);
  });
});

describe('postProcessCandidates grouping', () => {
  const make = (refs: string[]) => refs.map((sourceRef, i) => ({
    packetKey: `p${i}`, sourceRef, blendedScore: 1 - i / 100,
  })) as unknown as Parameters<typeof postProcessCandidates>[0];
  const run = (refs: string[], config = {}) =>
    postProcessCandidates(make(refs), config).map((c) => c.packetKey);

  it('keeps different files that share their first two folders, in rank order', () => {
    const refs = ['auth.ts', 'db.ts', 'cache.ts', 'queue.ts', 'log.ts'].map((f) => `sveltekit-frontend/src/lib/${f}`);
    expect(run(refs)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
  });
  it('keeps at most three chunks of one file by default', () => {
    expect(run(Array(5).fill('src/a.ts'))).toEqual(['p0', 'p1', 'p2']);
  });
  it('caps per directory only when asked', () => {
    expect(run(['src/x/a.ts', 'src/x/b.ts', 'src/y/c.ts'], { maxPerDirectory: 1 })).toEqual(['p0', 'p2']);
  });
  it('records one audit decision per input, naming the cap that dropped it', () => {
    const audit = { requestId: 't', decisions: [] as PostProcessDecision[] };
    postProcessCandidates(make(Array(4).fill('src/a.ts')), {}, new Map(), new Map(), audit);
    expect(audit.decisions).toHaveLength(4);
    expect(audit.decisions.filter((d) => d.decision === 'DROP')).toMatchObject([{ detail: 'maxPerFile=3 key=src/a.ts' }]);
  });
  it('still applies maxPerCluster to candidates with a real cluster', () => {
    const clusters = new Map([['p0', 'k'], ['p1', 'k'], ['p2', 'other']]);
    expect(postProcessCandidates(make(['a.ts', 'b.ts', 'c.ts']), { maxPerCluster: 1 }, new Map(), clusters)
      .map((c) => c.packetKey)).toEqual(['p0', 'p2', 'p1']);
  });
});
