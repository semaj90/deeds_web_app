import { describe, expect, it, vi } from 'vitest';
import type { RewardEvent } from '$lib/server/features/cases/reward-events.js';

vi.mock('./reward-events.js', () => ({ drainRewardQueue: vi.fn(), peekRewardQueue: vi.fn() }));

import { drainRewardQueue, peekRewardQueue } from './reward-events.js';
import { exportPositiveRows, mapRewardEventToExportRowV1, peekPositiveRewardProposalsV1 } from './grpo-exporter.js';

function event(signal: RewardEvent['signal']): RewardEvent {
  return {
    query: 'How does this API work?',
    selected_chunk_ids: ['chunk-a'],
    rejected_chunk_ids: ['chunk-b'],
    signal,
    reward: signal === 'answer_served' ? 0.1 : 1,
    session_id: 'fixture-session',
    pipeline: 'fixture',
    timestamp: 1_765_000_000_000,
  };
}

describe('GRPO reward export provenance gate', () => {
  it('labels answer-served reward as a weak proxy and never training eligible', () => {
    const row = mapRewardEventToExportRowV1(event('answer_served'));

    expect(row.schema).toBe('atlas.grpo-export-row.v2');
    expect(row.label_evidence_status).toBe('WEAK_BEHAVIORAL_PROXY');
    expect(row.training_eligibility).toEqual({
      eligible: false,
      status: 'NOT_ADMITTED',
      blockers: ['SOURCE_BINDING_MISSING', 'REVIEWED_LABEL_RECEIPT_MISSING'],
    });
  });

  it('keeps explicit feedback unreviewed and non-trainable without lineage', () => {
    const row = mapRewardEventToExportRowV1(event('thumbs_up'));

    expect(row.label_evidence_status).toBe('UNREVIEWED_USER_FEEDBACK');
    expect(row.training_eligibility.eligible).toBe(false);
    expect(row.training_eligibility.blockers).toContain('SOURCE_BINDING_MISSING');
  });

  it('inspects positive events without draining and keeps proposals unadmitted', async () => {
    vi.mocked(peekRewardQueue).mockResolvedValue([
      event('thumbs_up'),
      { ...event('thumbs_down'), reward: -1 },
    ]);

    const rows = await peekPositiveRewardProposalsV1(12);

    expect(peekRewardQueue).toHaveBeenCalledWith(12);
    expect(drainRewardQueue).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.training_eligibility.eligible).toBe(false);
    expect(rows[0]?.training_eligibility.status).toBe('NOT_ADMITTED');
  });

  it('keeps the legacy positive-export name non-destructive', async () => {
    vi.mocked(peekRewardQueue).mockResolvedValue([event('thumbs_up')]);

    await exportPositiveRows(7);

    expect(peekRewardQueue).toHaveBeenCalledWith(7);
    expect(drainRewardQueue).not.toHaveBeenCalled();
  });
});
