import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyEg2Fp32Reference } from './eg2-fp32-reference-contract-v1.mjs';

const REV = 'eg2-trt-epcontext@sha256:aaa';
const good = () => ({
  database: 'legal_ai_db',
  columns: [{ column_name: 'embedding_fp32', format_type: 'vector(768)' }],
  rowStats: { representationRows: 10, fp32NonNull: 10, distinctModelRevisions: [REV], staleBindingRows: 0 },
  registryRow: { upstream_revision: REV },
});
const verdict = (mutate) => {
  const i = good();
  mutate(i);
  return classifyEg2Fp32Reference(i).verdict;
};

test('qualified FP32 reference is ready', () => {
  const r = classifyEg2Fp32Reference(good());
  assert.equal(r.ready, true);
  assert.equal(r.verdict, 'READY_FP32_REFERENCE_QUALIFIED');
});

test('missing column blocks', () => {
  assert.equal(verdict((i) => { i.columns = [{ column_name: 'embedding', format_type: 'halfvec(768)' }]; }), 'BLOCKED_CANONICAL_FP32_COLUMN_MISSING');
});

test('halfvec typed embedding_fp32 is not FP32', () => {
  assert.equal(verdict((i) => { i.columns[0].format_type = 'halfvec(768)'; }), 'BLOCKED_FP32_COLUMN_WRONG_TYPE');
});

test('wrong dimensions block', () => {
  assert.equal(verdict((i) => { i.columns[0].format_type = 'vector(512)'; }), 'BLOCKED_FP32_COLUMN_WRONG_DIMENSIONS');
});

test('column generated from halfvec embedding is rejected as provenance', () => {
  assert.equal(verdict((i) => { i.columns[0].generation_expression = '(embedding)::vector(768)'; }), 'BLOCKED_FP32_DERIVED_FROM_HALFVEC');
});

test('null values block', () => {
  assert.equal(verdict((i) => { i.rowStats.fp32NonNull = 9; }), 'BLOCKED_FP32_NULL_VALUES');
});

test('no representation rows block', () => {
  assert.equal(verdict((i) => { i.rowStats.representationRows = 0; i.rowStats.fp32NonNull = 0; }), 'BLOCKED_NO_REPRESENTATION_ROWS');
});

test('mixed or unpinned model revisions block', () => {
  assert.equal(verdict((i) => { i.rowStats.distinctModelRevisions = [REV, 'other']; }), 'BLOCKED_MODEL_REVISION_INCOMPATIBLE');
  assert.equal(verdict((i) => { i.registryRow = { upstream_revision: 'different' }; }), 'BLOCKED_MODEL_REVISION_INCOMPATIBLE');
  assert.equal(verdict((i) => { i.registryRow = null; }), 'BLOCKED_MODEL_REVISION_INCOMPATIBLE');
});

test('stale source bindings block', () => {
  assert.equal(verdict((i) => { i.rowStats.staleBindingRows = 3; }), 'BLOCKED_STALE_SOURCE_BINDING');
});

test('wrong database profile blocks before anything else', () => {
  assert.equal(verdict((i) => { i.database = 'legal_ai_live_integration_scratch'; i.columns = []; }), 'BLOCKED_WRONG_DATABASE_PROFILE');
});
