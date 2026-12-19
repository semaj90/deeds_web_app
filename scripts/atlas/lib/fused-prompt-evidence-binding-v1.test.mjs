import test from 'node:test';
import assert from 'node:assert/strict';
import { bindFusedPromptEvidenceV1 } from './fused-prompt-evidence-binding-v1.mjs';

test('binds scores by namespaced identity across reordered evidence', () => {
  const fused = [{universeKey:'PACKET_CANDIDATE:x',rrfScore:0.03}, {universeKey:'EXTERNAL_DOC_CHUNK:x',rrfScore:0.01}];
  const rows = bindFusedPromptEvidenceV1([{key:'EXTERNAL_DOC_CHUNK:x',text:'doc'}, {key:'PACKET_CANDIDATE:x',text:'code'}], fused);
  assert.deepEqual(rows.map(r => r.relevanceScore), [0.01,0.03]);
  assert.ok(rows.every(r => r.graphScore === 0 && r.evidenceQuality === 0));
});

test('rejects unknown, duplicate and nonfinite identities and empty bodies', () => {
  const fused = [{universeKey:'K:x',rrfScore:0.1}];
  for (const items of [[{key:'K:y',text:'x'}], [{key:'K:x',text:''}],
    [{key:'K:x',text:'x'},{key:'K:x',text:'x'}]]) {
    assert.throws(() => bindFusedPromptEvidenceV1(items,fused), /PROMPT_EVIDENCE_BINDING_INVALID/);
  }
  for (const rows of [[...fused,...fused], [{universeKey:'K:x',rrfScore:NaN}]]) {
    assert.throws(() => bindFusedPromptEvidenceV1([],rows), /PROMPT_FUSION_IDENTITY_INVALID/);
  }
});
