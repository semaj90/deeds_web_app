import { describe, expect, it } from 'vitest';
import { fuseSearchRuntimeCandidates, type Candidate } from '../search-runtime.js';

const c = (key: string, scoreSource: Candidate['scoreSource'], score: number): Candidate =>
  ({ id: key, packetKey: key, sourceRef: `src/${key}.ts`, summary: '', content: '', score, scoreSource }) as Candidate;
const input = [c('a', 'qdrant', 0.9), c('b', 'qdrant', 0.5), c('b', 'bm42', 12), c('d', 'bm42', 3)];

describe('fuseSearchRuntimeCandidates method option', () => {
  it('defaults to RRF', () => {
    expect(fuseSearchRuntimeCandidates(input)).toEqual(fuseSearchRuntimeCandidates(input, { method: 'rrf' }));
  });
  it('dbsf sums mean +/- 3 sigma normalised scores, one vote per lane', () => {
    const out = new Map(fuseSearchRuntimeCandidates(input, { method: 'dbsf' }).map((x) => [x.packetKey, x.fusionScore]));
    expect(out.get('a')).toBeCloseTo(2 / 3, 10);
    expect(out.get('d')).toBeCloseTo(1 / 3, 10);
    expect(out.get('b')).toBeCloseTo(1 / 3 + 2 / 3, 10);
  });
  it('dbsf gives 0.5 for a lane with no spread', () => {
    expect(fuseSearchRuntimeCandidates([c('a', 'qdrant', 0.7)], { method: 'dbsf' })[0]?.fusionScore).toBe(0.5);
  });
  it('dbsf refuses a non-finite score', () => {
    expect(() => fuseSearchRuntimeCandidates([c('a', 'qdrant', NaN), c('b', 'qdrant', 1)], { method: 'dbsf' }))
      .toThrow('DBSF_NON_FINITE_LANE_SCORE');
  });
});
