import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildAgentActionEvent, temporalActionChecksum } from '../../packages/parent-atlas/src/core/temporal-action-ledger.js';
import { compileTemporalEventFeaturesV1 } from '../../packages/parent-atlas/src/core/temporal-event-feature-compiler-v1.js';

// Synthetic transport fixture only. No training labels or production admission.
const at = '2026-12-17T12:00:00.000Z';
const descriptor = { opcode: 'RG_SEARCH', query_class: 'EXACT_SYMBOL',
  target: { canonical_id: 'fixture:symbol', target_class: 'symbol' },
  input_hash: temporalActionChecksum('fixture'), implementation_revision: 'fixture:v1', parameter_revision: 'fixture:v1',
  applicability: { observed_at: at,
    workspace_revision: { value: 'fixture:w', authority: 'PROVEN', evidence_refs: ['fixture:e'] },
    source_revision: { value: 'fixture:s', authority: 'PROVEN', evidence_refs: ['fixture:e'] },
    graph_revision: { value: null, authority: 'NOT_APPLICABLE', evidence_refs: [] }, relevant_dimensions: ['workspace', 'source'] } };
const common = { workflow_action: { workflow_id: 'fixture:wf', workflow_revision: 1, action_id: 'fixture:a', sequence: 1 },
  descriptor, observed_at: at, producer_revision: 'fixture:v1' };
const events = [buildAgentActionEvent({ ...common, event_id: 'fixture:1', ledger_sequence: 1, state: 'STARTED' }),
  buildAgentActionEvent({ ...common, event_id: 'fixture:2', ledger_sequence: 3, state: 'FINALIZED', outcome: 'SUCCESS_EXACT', result_ref: 'fixture:r' })];
const snapshot = compileTemporalEventFeaturesV1(events, 3);
const python = process.env.ATLAS_TEST_PYTHON ?? '.venv/Scripts/python.exe';
const result = spawnSync(python, ['-c', `import json,sys
sys.path.insert(0,'scripts/atlas')
from atlas_task_policy_gru_v1 import temporal_observations_to_tensor
s=json.load(sys.stdin)
t=temporal_observations_to_tensor(s,feature_names=tuple(s['featureNames']),feature_revision=s['featureRevision'])
print(json.dumps(t.tolist()))`], { input: JSON.stringify(snapshot), encoding: 'utf8' });
assert.equal(result.status, 0, result.stderr || String(result.error));
const actual = JSON.parse(result.stdout);
const expected = snapshot.observations.map(row => [
  ...snapshot.featureNames.map(name => row.features[name] ?? 0), ...row.presence,
]);
assert.deepEqual(actual, expected);
console.log(`PASS ${actual.length} x 64 TypeScript/Python temporal feature parity`);
