import test from 'node:test';
import assert from 'node:assert/strict';
import { runAdaptiveFsmAceStageV1 } from './run-e2e-adaptive-kag-ace-pipeline-v1.mts';

test('runAdaptiveFsmAceStageV1 wires adaptive weights, OrdinalMap/RevisionFence, ACE envelope, LearningOutcomeV1, and GEPA gate', () => {
  const res = runAdaptiveFsmAceStageV1({
    query: 'Verify AST-to-EG2 bindings and ParadeDB BM25 retrieval',
    preferences: [{ id: 'pref-eg2', instruction: 'Use EG2', boostLanes: { eg2_semantic: 0.05 }, nonDecaying: true }],
    episodes: [],
    candidates: [
      {
        chunkId: 'chunk-1',
        sourceId: 'src-1',
        relativePath: 'sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts',
        bm25Score: 0.9,
        eg2Score: null,
        astScore: 0.85,
        okfScore: 0.7,
        graphPprScore: null,
        engramScore: null,
      },
    ],
    workspaceRevision: `sha256:${'a'.repeat(64)}`,
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    representationRevision: 'eg2-512-v1',
  });

  assert.equal(res.aceEnvelope.fsmState, 'PROPOSAL_EVIDENCE_ASSEMBLED');
  assert.equal(res.aceEnvelope.dispatchAuthorized, false);
  assert.equal(res.aceEnvelope.canonicalAuthority, false);
  assert.equal(res.aceEnvelope.routingVector16D.length, 16);
  assert.match(res.aceEnvelope.ordinalMapChecksum ?? '', /^sha256:[a-f0-9]{64}$/);
  assert.equal(res.aceEnvelope.selectedCandidates[0].availabilityMask.eg2_semantic, 0);
  assert.equal(res.learningOutcome.rewardStatus, 'UNDERIVED_NO_VALIDATOR');
  assert.equal(res.gepaHeldOutIsolationVerified, true);
});
