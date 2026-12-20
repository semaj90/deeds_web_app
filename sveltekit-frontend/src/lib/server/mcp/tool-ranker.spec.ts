import { describe, expect, it } from 'vitest';
import { observedToolSuccessRateV1, rankTools, scoreToolForContext, type TraceToolProfile } from './tool-ranker.js';

const baseProfile: TraceToolProfile = {
  name: 'spec.read_tool',
  kind: 'search',
  accepts: ['query'],
  produces: ['chunks'],
  bestForHmmSections: ['FACTS'],
  avgLatencyMs: 50,
  avgGainScore: 0.8,
  risk: 'read_only',
};

describe('MCP tool ranking eligibility and independent features', () => {
  it('derives observed success from counts independently of gain', () => {
    expect(observedToolSuccessRateV1('3', '1')).toBe(0.75);
    expect(observedToolSuccessRateV1(0, 4)).toBe(0);
    expect(observedToolSuccessRateV1(0, 0)).toBeNull();
    expect(observedToolSuccessRateV1('-1', '4')).toBeNull();
    expect(observedToolSuccessRateV1('9007199254740992', '0')).toBeNull();
  });
  it('uses neutral success when no receipt-backed success rate is present', () => {
    const scored = scoreToolForContext(baseProfile, 'FACTS', 1);

    expect(scored.score).toBeCloseTo(0.65, 8);
    expect(scored.why).toContain('prior_success_unknown');
  });

  it('uses a separately supplied success rate rather than expected gain', () => {
    const scored = scoreToolForContext(
      { ...baseProfile, priorSuccessRate: 0.25 },
      'FACTS',
      1,
    );

    expect(scored.score).toBeCloseTo(0.6, 8);
    expect(scored.why).not.toContain('prior_success_unknown');
  });

  it('filters write-capable tools unless the caller explicitly authorizes their exact names', () => {
    const withoutAuthorization = rankTools({ hmmSection: 'UNKNOWN', confidence: 1, limit: 20 });
    const withAuthorization = rankTools({
      hmmSection: 'UNKNOWN',
      confidence: 1,
      limit: 20,
      authorizedToolNames: ['ops.run_targeted_test'],
    });

    expect(withoutAuthorization.map(({ profile }) => profile.name)).not.toContain('ops.run_targeted_test');
    expect(withAuthorization.map(({ profile }) => profile.name)).toContain('ops.run_targeted_test');
  });

  it('requires authorization for read-only tools as well', () => {
    const denied = rankTools({ hmmSection: 'FACTS', confidence: 1, limit: 20 });
    const admitted = rankTools({ hmmSection: 'FACTS', confidence: 1, limit: 20, authorizedToolNames: ['trace.kag_search'] });
    expect(denied).toEqual([]);
    expect(admitted.map(({ profile }) => profile.name)).toEqual(['trace.kag_search']);
  });
});
