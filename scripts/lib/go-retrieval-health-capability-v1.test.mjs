import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyGoRetrievalHealth, capabilityNote } from './go-retrieval-health-capability-v1.mjs';

// Exact contradictory shape observed on :8100/health, 2026-12-09.
const contradictory = {
  status: 'healthy',
  readiness_state: 'READY_EG2',
  embeddingServiceUp: true, pgvectorConnected: true, qdrantConnected: true, redisConnected: true,
  codebase_search: { ready: false, reason: 'EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED', representation: 'semantic_768' },
  eg2_search: { ready: true, reason: 'READY' },
  representations: {
    semantic_768: { lane: 'EG1', ready: false, reason: 'EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED' },
    'embeddinggemma2-trt-rtx-code-retrieval-doc-v1': { lane: 'EG2', production_ready: false, gpu_execution_proven: null },
  },
};

test('healthy + READY_EG2 is dependency-healthy but not capability-qualified', () => {
  const r = classifyGoRetrievalHealth(contradictory);
  assert.equal(r.dependencyHealth, true);
  assert.equal(r.capability.semantic768, false);
  assert.equal(r.capability.eg2Reachable, true);
  assert.equal(r.capability.eg2Production, false);
  assert.match(capabilityNote(r), /UNQUALIFIED/);
});

test('qualified EG1 lane yields no warning', () => {
  const r = classifyGoRetrievalHealth({
    ...contradictory,
    codebase_search: { ready: true },
    representations: { ...contradictory.representations, semantic_768: { ready: true } },
  });
  assert.equal(r.capability.semantic768, true);
  assert.equal(capabilityNote(r), '');
});

test('qualified EG2 production lane yields no warning', () => {
  const r = classifyGoRetrievalHealth({
    ...contradictory,
    representations: {
      ...contradictory.representations,
      'embeddinggemma2-trt-rtx-code-retrieval-doc-v1': { production_ready: true },
    },
  });
  assert.equal(r.capability.eg2Production, true);
  assert.equal(capabilityNote(r), '');
});

test('missing dependency is not dependency-healthy; malformed input never throws', () => {
  assert.equal(classifyGoRetrievalHealth({ ...contradictory, qdrantConnected: false }).dependencyHealth, false);
  assert.equal(classifyGoRetrievalHealth(null).dependencyHealth, false);
  assert.equal(classifyGoRetrievalHealth(undefined).capability.eg2Production, false);
});
