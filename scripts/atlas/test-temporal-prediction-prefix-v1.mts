import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentActionEvent, temporalActionChecksum } from '../../packages/parent-atlas/src/core/temporal-action-ledger.js';
import { compileTemporalPredictionPrefixV1 } from '../../packages/parent-atlas/src/core/temporal-event-feature-compiler-v1.js';

const at = '2026-12-17T12:00:00.000Z';
const common = { workflow_action: { workflow_id: 'fixture:wf', workflow_revision: 1, action_id: 'fixture:a', sequence: 1 },
  descriptor: { opcode: 'RG_SEARCH', query_class: 'EXACT_SYMBOL', target: { canonical_id: 'fixture:symbol', target_class: 'symbol' },
    input_hash: temporalActionChecksum('fixture'), implementation_revision: 'fixture:v1', parameter_revision: 'fixture:v1',
    applicability: { observed_at: at, workspace_revision: { value: 'fixture:w', authority: 'PROVEN', evidence_refs: ['fixture:e'] },
      source_revision: { value: 'fixture:s', authority: 'PROVEN', evidence_refs: ['fixture:e'] },
      graph_revision: { value: null, authority: 'NOT_APPLICABLE', evidence_refs: [] }, relevant_dimensions: ['workspace', 'source'] } },
  observed_at: at, producer_revision: 'fixture:v1' } as const;
const started = buildAgentActionEvent({ ...common, event_id: 'fixture:1', ledger_sequence: 1, state: 'STARTED' });
const success = buildAgentActionEvent({ ...common, event_id: 'fixture:2', ledger_sequence: 3,
  state: 'FINALIZED', outcome: 'SUCCESS_EXACT', result_ref: 'fixture:r' });
const failure = buildAgentActionEvent({ ...common, event_id: 'fixture:3', ledger_sequence: 3,
  state: 'FINALIZED', outcome: 'TOOL_ERROR' });

test('prediction features and checksum exclude future outcome', () => {
  const snapshot = compileTemporalPredictionPrefixV1([started, success], 1);
  assert.deepEqual(snapshot, compileTemporalPredictionPrefixV1([failure, started], 1));
  assert.equal(snapshot.observations.length, 1);
  assert.equal(snapshot.observations[0].features.outcome_success_exact, null);
  assert.equal(snapshot.trainingEligible, false);
});
test('rejects terminal, invalidated, empty and invalid cutoff prefixes', () => {
  assert.throws(() => compileTemporalPredictionPrefixV1([started, success], 3), /PREFIX_CONTAINS/);
  assert.throws(() => compileTemporalPredictionPrefixV1([success], 1), /PREFIX_CONTAINS/);
  assert.throws(() => compileTemporalPredictionPrefixV1([started], 0), /CUTOFF_INVALID/);
});
