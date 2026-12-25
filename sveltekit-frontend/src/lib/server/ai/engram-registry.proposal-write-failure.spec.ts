// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db/client', () => ({
  db: {
    insert: () => ({ values: () => Promise.reject(new Error('timeline down')) }),
    select: () => ({
      from: () => ({ where: () => ({ limit: () => Promise.reject(new Error('relation "memory_registry" does not exist')) }) }),
    }),
  },
}));
vi.mock('$lib/server/db/schema.js', () => ({
  contextTimeline: {},
  engramCards: {},
  memoryRegistry: {},
  intentEvalRuns: {},
}));

describe('recordAgenticProposalEngram with failing writes', () => {
  it('resolves and logs both failures', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { recordAgenticProposalEngram } = await import('./engram-registry.js');

    await expect(
      recordAgenticProposalEngram({
        sessionId: 's1',
        query: 'q',
        filePath: null,
        clusterId: null,
        observedStates: {},
        laneOrder: [],
        suggestionCount: 0,
        proposalSummary: 'p',
      }),
    ).resolves.toBeUndefined();

    expect(error.mock.calls.map((call) => String(call[0]))).toEqual([
      'Failed to record agentic proposal agentic-proposal:s1 in context_timeline',
      'Failed to persist agentic proposal agentic-proposal:s1 to the engram registry',
    ]);
    error.mockRestore();
  });
});
