/**
 * GRPO Exporter
 *
 * Converts Redis reward-event observations into a diagnostic row shape:
 *   { prompt, chosen_chunks, rejected_chunks, reward, features, error_labels }
 *
 * Exported rows remain NOT_ADMITTED until source binding and reviewed outcome
 * receipts are present. JSONL output is not training authorization.
 *
 * Downstream use:
 *   - Fine-tuning pipeline reads JSONL from logs/grpo/
 *   - /api/admin/grpo/flush triggers a manual export
 */

import { peekRewardQueue, type RewardEvent } from './reward-events.js';
import type { RankingFeatureRow } from '$lib/server/retrieval/ranking-features.js';
import type { HmmErrorClass } from '$lib/server/ace/ace-payload-selector.js';

// ── Training row shape ────────────────────────────────────────────────────────

export interface GrpoTrainRow {
  schema:            'atlas.grpo-export-row.v2';
  prompt:           string;           // the original query
  chosen_chunks:    string[];         // chunk_ids that received positive reward
  rejected_chunks:  string[];         // chunk_ids that received negative / zero reward
  reward:           number;           // scalar from RewardEvent
  /** Sparse feature snapshot — only fields populated from the event snapshot */
  features:         Partial<RankingFeatureRow>;
  error_labels:     HmmErrorClass[];  // labels that were active at retrieval time
  signal:           string;           // thumbs_up / thumbs_down / etc.
  pipeline:         string;
  session_id:       string;
  timestamp:        number;
  /** Queue observations lack reviewed outcomes and canonical source lineage. */
  label_evidence_status: 'WEAK_BEHAVIORAL_PROXY' | 'UNREVIEWED_USER_FEEDBACK';
  training_eligibility: {
    eligible: false;
    status: 'NOT_ADMITTED';
    blockers: readonly ['SOURCE_BINDING_MISSING', 'REVIEWED_LABEL_RECEIPT_MISSING'];
  };
}

// ── Conversion ────────────────────────────────────────────────────────────────

export function mapRewardEventToExportRowV1(ev: RewardEvent): GrpoTrainRow {
  const features: Partial<RankingFeatureRow> = {};
  if (ev.weight_snapshot) {
    for (const [k, v] of Object.entries(ev.weight_snapshot)) {
      (features as Record<string, number>)[k] = v;
    }
  }

  return {
    schema:          'atlas.grpo-export-row.v2',
    prompt:          ev.query,
    chosen_chunks:   ev.reward > 0 ? ev.selected_chunk_ids : [],
    rejected_chunks: ev.reward <= 0 ? ev.selected_chunk_ids : ev.rejected_chunk_ids,
    reward:          ev.reward,
    features,
    error_labels:    [],   // caller can hydrate from ACE cache if needed
    signal:          ev.signal,
    pipeline:        ev.pipeline ?? 'ace',
    session_id:      ev.session_id ?? '',
    timestamp:       ev.timestamp,
    label_evidence_status: ev.signal === 'answer_served' ? 'WEAK_BEHAVIORAL_PROXY' : 'UNREVIEWED_USER_FEEDBACK',
    training_eligibility: {
      eligible: false,
      status: 'NOT_ADMITTED',
      blockers: ['SOURCE_BINDING_MISSING', 'REVIEWED_LABEL_RECEIPT_MISSING'],
    },
  };
}

// ── Serialization ─────────────────────────────────────────────────────────────

export function exportToJsonl(rows: GrpoTrainRow[]): string {
  return rows.map(r => JSON.stringify(r)).join('\n');
}

// ── Selective, non-destructive positive proposal inspection ──────────────────

/**
 * Read positive reward events as non-destructive, non-admitted proposals.
 * A positive reward is not a reviewed label or training authorization.
 */
export async function peekPositiveRewardProposalsV1(limit = 500): Promise<GrpoTrainRow[]> {
  const events = await peekRewardQueue(limit);
  return events
    .filter(e => e.reward > 0)
    .map(mapRewardEventToExportRowV1);
}

/** @deprecated Use peekPositiveRewardProposalsV1; this function no longer drains the queue. */
export async function exportPositiveRows(limit = 500): Promise<GrpoTrainRow[]> {
  return peekPositiveRewardProposalsV1(limit);
}
