import { describe, expect, it } from 'vitest';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';
import { buildXgboostSidecarFeatureProjectionV1 } from './xgboost-sidecar-feature-projection-v1.js';
import { buildXgboostScoreRowsV1 } from './xgboost-score-rows-v1.js';

const manifest = buildXgboostSidecarFeatureProjectionV1({
  projectionRevision: 'proj.test.v1',
  sourceFeatureRevision: 'feat.test.v1',
  mappings: XGBOOST_SIDECAR_FEATURES.map((name) => ({
    targetName: name,
    sourceName: `src_${name}`,
    derivationRevision: 'deriv.v1',
    evidenceRefs: ['fixture'],
  })),
});

const full = (offset = 0): Record<string, number> =>
  Object.fromEntries(XGBOOST_SIDECAR_FEATURES.map((n, i) => [`src_${n}`, i + offset]));

describe('buildXgboostScoreRowsV1', () => {
  it('admits row-aligned rows; zero is a valid measured value', () => {
    const r = buildXgboostScoreRowsV1({
      manifest,
      candidates: [
        { packetKey: 'a', sourceValues: full(0) },
        { packetKey: 'b', sourceValues: full(10) },
      ],
    });
    expect(r.status).toBe('ADMITTED');
    if (r.status !== 'ADMITTED') return;
    expect(r.scoreRows).toHaveLength(2);
    expect(r.scoreRows[0].cosine_score).toBe(0);
    expect(r.scoreRows[1].cosine_score).toBe(10);
    expect(Object.keys(r.scoreRows[0])).toEqual([...XGBOOST_SIDECAR_FEATURES]);
  });

  it('blocks the whole batch on one missing value; never imputes', () => {
    const missing = full(0);
    delete missing.src_pagerank_score;
    const r = buildXgboostScoreRowsV1({
      manifest,
      candidates: [
        { packetKey: 'a', sourceValues: full(0) },
        { packetKey: 'b', sourceValues: missing },
      ],
    });
    expect(r).toMatchObject({ status: 'BLOCKED', scoreRows: null, reason: 'CANDIDATE_REJECTED' });
    if (r.status === 'BLOCKED') {
      expect(r.rejections).toEqual([{ packetKey: 'b', reason: 'SOURCE_FEATURE_MISSING:src_pagerank_score' }]);
    }
  });

  it('blocks without a manifest, without candidates, and on duplicate packet keys', () => {
    expect(buildXgboostScoreRowsV1({ manifest: null, candidates: [{ packetKey: 'a', sourceValues: full() }] }))
      .toMatchObject({ status: 'BLOCKED', reason: 'NO_PROJECTION_MANIFEST' });
    expect(buildXgboostScoreRowsV1({ manifest, candidates: [] }))
      .toMatchObject({ status: 'BLOCKED', reason: 'NO_CANDIDATES' });
    expect(buildXgboostScoreRowsV1({
      manifest,
      candidates: [{ packetKey: 'a', sourceValues: full() }, { packetKey: 'a', sourceValues: full() }],
    })).toMatchObject({ status: 'BLOCKED', reason: 'DUPLICATE_PACKET_KEY' });
  });

  it('blocks on a tampered manifest checksum', () => {
    const tampered = { ...manifest, projectionRevision: 'proj.other' };
    const r = buildXgboostScoreRowsV1({ manifest: tampered, candidates: [{ packetKey: 'a', sourceValues: full() }] });
    expect(r).toMatchObject({ status: 'BLOCKED', reason: 'CANDIDATE_REJECTED' });
  });
});
