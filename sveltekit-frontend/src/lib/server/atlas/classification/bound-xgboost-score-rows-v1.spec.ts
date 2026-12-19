import { describe, expect, it } from 'vitest';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';
import { verifyBoundXgboostScoreRowsV1, type BoundXgboostScoreRowsV1 } from './xgboost-score-rows-v1.js';

function fixture() {
  const candidates = ['a', 'b'].map((key) => ({
    packetKey: key, sourceRef: `src/${key}`, sourceRevision: 'source:1', workspaceRevision: 'ws:1',
  }));
  const payload = {
    requestId: 'request:1', workspaceRevision: 'ws:1', candidateSnapshotRevision: 'snapshot:1',
    ordinalMapChecksum: 'a'.repeat(64), snapshotChecksum: 'b'.repeat(64), projectionRevision: 'projection:1',
    candidates, rows: candidates.map((_, i) => Object.fromEntries(XGBOOST_SIDECAR_FEATURES.map((n, j) => [n, i * 16 + j])) as BoundXgboostScoreRowsV1['rows'][number]),
  };
  return { bound: { ...payload, checksum: canonicalSha256V1(payload) }, candidates,
    workspaceRevision: 'ws:1', candidateSnapshotRevision: 'snapshot:1' };
}

describe('bound score rows', () => {
  it('accepts a complete aligned cohort', () => expect(verifyBoundXgboostScoreRowsV1(fixture())).toBe(true));
  it('rejects partial, duplicate, unexpected and reordered candidates', () => {
    const f = fixture();
    for (const candidates of [f.candidates.slice(0, 1), [f.candidates[0]!, f.candidates[0]!],
      [f.candidates[0]!, { ...f.candidates[1]!, packetKey: 'other' }], [...f.candidates].reverse()]) {
      expect(verifyBoundXgboostScoreRowsV1({ ...f, candidates })).toBe(false);
    }
  });
  it('rejects stale snapshots and workspace revisions', () => {
    const f = fixture();
    expect(verifyBoundXgboostScoreRowsV1({ ...f, candidateSnapshotRevision: 'old' })).toBe(false);
    expect(verifyBoundXgboostScoreRowsV1({ ...f, workspaceRevision: 'old' })).toBe(false);
  });
  it('rejects nonfinite values without throwing', () => {
    const f = fixture();
    f.bound.rows[0]!.cosine_score = NaN;
    expect(verifyBoundXgboostScoreRowsV1(f)).toBe(false);
  });
});
