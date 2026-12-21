import { describe, expect, it } from 'vitest';
import { CandidateFeatureRowV1Schema } from './candidate-feature-row-v1.js';

const base = { schema: 'atlas.candidate-feature-row.v1', candidateOrdinal: 0, canonicalId: 'fixture:1',
  packetKey: 'packet:1', sourceRef: 'src/example.ts', workspaceRevision: 'workspace:1',
  sourceRevision: 'source:1', featureRevision: 'feature:1', laneMask: ['lexical'] };

describe('ACE-FSO-02 nullable observations', () => {
  it('preserves a measured zero and leaves absent observations null', () => {
    const row = CandidateFeatureRowV1Schema.parse({ ...base, lexicalRelevance: 0 });
    expect(row.lexicalRelevance).toBe(0);
    expect(row.semanticRelevance).toBeNull();
    expect(row.crossEncoderAvailable).toBe(false);
  });
  it.each(['PENDING', NaN, Infinity, -Infinity])('rejects a nonnumeric or nonfinite score %s', (value) => {
    expect(CandidateFeatureRowV1Schema.safeParse({ ...base, semanticRelevance: value }).success).toBe(false);
  });
  it('requires an actual score when the cross encoder is available', () => {
    expect(CandidateFeatureRowV1Schema.safeParse({ ...base, crossEncoderAvailable: true }).success).toBe(false);
    expect(CandidateFeatureRowV1Schema.safeParse({ ...base, crossEncoderAvailable: true, crossEncoderRawScore: 0 }).success).toBe(true);
  });
  it('rejects a raw score when its producer is unavailable', () => {
    expect(CandidateFeatureRowV1Schema.safeParse({ ...base, crossEncoderRawScore: 0 }).success).toBe(false);
  });
});
