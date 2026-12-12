import { describe, expect, it } from 'vitest';

import { createSearchRuntimeAceResolverV1 } from './search-runtime-ace-resolver-v1.js';
import {
  SEARCH_RUNTIME_ACE_FIXTURE_ONLY_V1,
  buildFixtureOnlySourcesV1,
  type FixtureSourcesInputV1,
} from './search-runtime-ace-fixture-sources-v1.js';

const WS = `sha256:${'e'.repeat(64)}`;
const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;

const input: FixtureSourcesInputV1 = {
  workspaceRevision: WS,
  requestId: 'request:fx1',
  candidates: [
    { canonicalId: 'chunk:1', packetKey: 'packet:1', sourceRef: 'src/one.ts', sourceRevision: REV_A },
    { canonicalId: 'chunk:2', packetKey: 'packet:2', sourceRef: 'src/two.ts', sourceRevision: REV_B },
  ],
  // chunk:2 has no measured cosine on purpose: it must stay null, not 0.
  cosineByCanonicalId: { 'chunk:1': 0 },
};

const resolve = (sources = buildFixtureOnlySourcesV1(input), workspaceRevision = WS, requestId = 'request:fx1') =>
  createSearchRuntimeAceResolverV1(async () => sources).resolve({ query: 'q', requestId, workspaceRevision });

describe('FIXTURE_ONLY resolveSources provider', () => {
  it('is labelled fixture-only in its producer revision', () => {
    expect(buildFixtureOnlySourcesV1(input).producerRevision).toContain(SEARCH_RUNTIME_ACE_FIXTURE_ONLY_V1);
  });

  it('passes the resolver with exact identity and a null graph revision', async () => {
    const out = await resolve();
    expect(out.ordinalMap.rowCount).toBe(2);
    expect(out.rows).toHaveLength(2);
    expect(out.graphRevision).toBeNull();
  });

  it('keeps zero as measured and a missing cosine as null with an empty lane mask', () => {
    const s = buildFixtureOnlySourcesV1(input);
    expect(s.rows[0].semantic.cosine).toBe(0);
    expect(s.rows[1].semantic.cosine).toBeNull();
    expect(s.laneMaskByOrdinal['0']).toEqual(['semantic']);
    expect(s.laneMaskByOrdinal['1']).toEqual([]);
  });

  it('rejects a workspace revision different from the request', async () => {
    await expect(resolve(undefined, `sha256:${'d'.repeat(64)}`)).rejects.toThrow('ACE_RESOLVER_WORKSPACE_REVISION_MISMATCH');
  });

  it('rejects a request id mismatch', async () => {
    await expect(resolve(undefined, WS, 'request:other')).rejects.toThrow('ACE_RESOLVER_REQUEST_MISMATCH');
  });

  it('rejects a missing feature row', async () => {
    const s = buildFixtureOnlySourcesV1(input);
    await expect(resolve({ ...s, rows: s.rows.slice(0, 1) })).rejects.toThrow('ACE_RESOLVER_FEATURE_ROWS_MISSING');
  });

  it('rejects a feature row whose source revision differs from the map', async () => {
    const s = buildFixtureOnlySourcesV1(input);
    const rows = [{ ...s.rows[0], sourceRevision: REV_B }, s.rows[1]];
    await expect(resolve({ ...s, rows })).rejects.toThrow('ACE_RESOLVER_CANDIDATE_FEATURE_MISMATCH:0');
  });

  it('rejects a runtime candidate whose packet key differs from the map', async () => {
    const s = buildFixtureOnlySourcesV1(input);
    const candidates = [{ ...s.candidates[0], packetKey: 'packet:wrong' }, s.candidates[1]];
    await expect(resolve({ ...s, candidates })).rejects.toThrow('ACE_RESOLVER_CANDIDATE_FEATURE_MISMATCH:0');
  });

  it('rejects a missing representation revision', async () => {
    const s = buildFixtureOnlySourcesV1({ ...input, representationRevision: null });
    await expect(resolve(s)).rejects.toThrow('ACE_RESOLVER_REPRESENTATION_REVISION_MISSING');
  });

  it('rejects an empty producer revision', async () => {
    const s = buildFixtureOnlySourcesV1(input);
    await expect(resolve({ ...s, producerRevision: ' ' })).rejects.toThrow('ACE_RESOLVER_PRODUCER_REVISION_MISSING');
  });
});
