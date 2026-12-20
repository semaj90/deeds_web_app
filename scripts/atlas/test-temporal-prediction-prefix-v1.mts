import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildAgentActionEvent, temporalActionChecksum } from '../../packages/parent-atlas/src/core/temporal-action-ledger.js';
import { compileTemporalPredictionPrefixV1, proposeTemporalPolicyEpisodeV1, exportTemporalPolicyProposalsV1 } from '../../packages/parent-atlas/src/core/temporal-event-feature-compiler-v1.js';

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

const receipt = { schema: 'atlas.recommendation-outcome-receipt.v1', recommendation_id: 'fixture:rec',
  selected_action_id: 'fixture:a', followed_recommendation: true, resulting_execution_key: started.execution_key,
  outcome: 'SUCCESS_EXACT', downstream_success: true, evidence_refs: ['fixture:verified-result'],
  observed_at: at, producer_revision: 'fixture:v1' };
const recommendation = { schema: 'atlas.next-action-recommendation.v1', recommendation_id: 'fixture:rec',
  workflow_id: common.workflow_action.workflow_id, workflow_revision: 1, policy_family: 'DETERMINISTIC_FULL_SCAN',
  feature_revision: 'fixture:v1', candidates: [{ candidate_action_id: 'fixture:a', rank: 1, score: 1,
    execution_key: started.execution_key, evidence_refs: ['fixture:e'] }], created_at: at, producer_revision: 'fixture:v1' };
test('episode proposal binds the terminal receipt while retaining only prefix features', () => {
  const episode = proposeTemporalPolicyEpisodeV1({ events: [started, success], predictionCutoffSequence: 1,
    outcomeReceipt: receipt, recommendation, sourceFamilyId: 'fixture:family' });
  assert.equal(episode.featureSnapshot.observations.length, 1);
  assert.equal(episode.outcomeReceiptChecksum, temporalActionChecksum(receipt));
  assert.equal(episode.downstreamSuccess, true);
  assert.equal(episode.trainingEligible, false);
});
test('episode rejects mismatched execution, missing evidence and conflicting outcome', () => {
  for (const patch of [{ resulting_execution_key: 'a'.repeat(64) }, { evidence_refs: [] },
    { outcome: 'TOOL_ERROR' }, { downstream_success: null }]) {
    assert.throws(() => proposeTemporalPolicyEpisodeV1({ events: [started, success], predictionCutoffSequence: 1,
      outcomeReceipt: { ...receipt, ...patch }, recommendation, sourceFamilyId: 'fixture:family' }), /OUTCOME_BINDING_INVALID/);
  }
  assert.throws(() => proposeTemporalPolicyEpisodeV1({ events: [started, success], predictionCutoffSequence: 1,
    outcomeReceipt: receipt, recommendation: { ...recommendation, recommendation_id: 'other' },
    sourceFamilyId: 'fixture:family' }), /OUTCOME_BINDING_INVALID/);
});

test('uses explicit rank one regardless of candidate array order and rejects duplicate action IDs', () => {
  const first = recommendation.candidates[0];
  const second = { ...first, candidate_action_id: 'fixture:b', rank: 2 };
  const make = (candidates: typeof recommendation.candidates) => proposeTemporalPolicyEpisodeV1({
    events: [started, success], predictionCutoffSequence: 1, outcomeReceipt: receipt,
    recommendation: { ...recommendation, candidates }, sourceFamilyId: 'fixture:family',
  });
  assert.equal(make([second, first]).downstreamSuccess, true);
  assert.throws(() => make([{ ...first, rank: 2 }, first]));
  assert.throws(() => make([{ ...first, rank: 3 }, second]), /OUTCOME_BINDING_INVALID/);
});
test('proposal export preserves null features and rejects tampering and duplicate executions', () => {
  const proposal = proposeTemporalPolicyEpisodeV1({ events: [started, success], predictionCutoffSequence: 1,
    outcomeReceipt: receipt, recommendation, sourceFamilyId: 'fixture:family' });
  const out = exportTemporalPolicyProposalsV1([proposal]);
  assert.equal(out.rows[0].observations[0].outcome_success_exact, null);
  assert.equal(out.rows[0].success_label, 1);
  assert.equal(out.trainingEligible, false);
  assert.deepEqual(out, exportTemporalPolicyProposalsV1([proposal]));
  assert.throws(() => exportTemporalPolicyProposalsV1([proposal, proposal]), /PROPOSAL_INVALID/);
  assert.throws(() => exportTemporalPolicyProposalsV1([{ ...proposal, downstreamSuccess: false }]), /PROPOSAL_INVALID/);
});
test('outcome receipts cannot predate terminal events or recommendations follow prediction', () => {
  assert.throws(() => proposeTemporalPolicyEpisodeV1({ events: [started, success], predictionCutoffSequence: 1,
    outcomeReceipt: { ...receipt, observed_at: '2026-12-16T12:00:00.000Z' }, recommendation,
    sourceFamilyId: 'fixture:family' }), /OUTCOME_BINDING_INVALID/);
  assert.throws(() => proposeTemporalPolicyEpisodeV1({ events: [started, success], predictionCutoffSequence: 1,
    outcomeReceipt: receipt, recommendation: { ...recommendation, created_at: '2026-12-18T12:00:00.000Z' },
    sourceFamilyId: 'fixture:family' }), /OUTCOME_BINDING_INVALID/);
});

test('offline GRU reader consumes proposal rows with isolated families', () => {
  const proposals = Array.from({ length: 40 }, (_, i) => {
    const descriptor = { ...common.descriptor, input_hash: temporalActionChecksum(`fixture:${i}`) };
    const start = buildAgentActionEvent({ ...common, descriptor, event_id: `start:${i}`, ledger_sequence: 1, state: 'STARTED' });
    const outcome = i % 2 ? 'SUCCESS_EXACT' : 'TOOL_ERROR';
    const end = buildAgentActionEvent({ ...common, descriptor, event_id: `end:${i}`, ledger_sequence: 2,
      state: 'FINALIZED', outcome, result_ref: i % 2 ? 'fixture:r' : null });
    return proposeTemporalPolicyEpisodeV1({ events: [start, end], predictionCutoffSequence: 1,
      recommendation: { ...recommendation, candidates: [{ ...recommendation.candidates[0], execution_key: start.execution_key }] },
      outcomeReceipt: { ...receipt, resulting_execution_key: start.execution_key, outcome, downstream_success: Boolean(i % 2) },
      sourceFamilyId: `fixture:family:${i}` });
  });
  const exported = exportTemporalPolicyProposalsV1(proposals);
  const raw = exported.rows.map(row => JSON.stringify(row)).join('\n');
  const python = process.env.ATLAS_TEST_PYTHON ?? '.venv/Scripts/python.exe';
  const result = spawnSync(python, ['-c', `import sys,json
sys.path.insert(0,'scripts/atlas')
from atlas_task_policy_gru_v1 import parse_episodes
p=json.load(sys.stdin)
s=parse_episodes(p['raw'].encode(),tuple(p['names']),8)
print(json.dumps({k:len(v) for k,v in s.items()}))`],
  { input: JSON.stringify({ raw, names: exported.featureNames }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  const counts = JSON.parse(result.stdout);
  assert.equal(counts.TRAIN + counts.HELD_OUT, 40);
  assert.ok(counts.TRAIN > 0 && counts.HELD_OUT > 0);
});
