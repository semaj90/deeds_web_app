import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveLaneConfigV1,
  buildLaneExactQuerySqlV1,
  buildLaneBinaryPrefilterRerankSqlV1,
  fuseSingleVoteRrfV1,
  parseCliArgsV1,
} from './bench-pg18-lane-retrieval-v1.mjs';

test('resolveLaneConfigV1 maps eg2_rtx, eg2_semantic, and eg1_semantic cleanly', () => {
  const rtx = resolveLaneConfigV1('eg2_rtx');
  assert.equal(rtx.vectorCast, 'halfvec(768)');
  assert.equal(rtx.representationId, 'semantic_768_eg2_trt_rtx_v1');

  const eg2Sem = resolveLaneConfigV1('eg2_semantic');
  assert.equal(eg2Sem.vectorCast, 'halfvec(768)');
  assert.equal(eg2Sem.representationId, 'semantic_768_eg2_trt_rtx_v1');

  const eg1 = resolveLaneConfigV1('eg1_semantic');
  assert.equal(eg1.vectorCast, 'vector(768)');
  assert.equal(eg1.representationId, null);

  assert.throws(() => resolveLaneConfigV1('bad_lane'), /UNSUPPORTED_LANE/);
});

test('SQL builders emit representation-scoped exact and binary_quantize queries', () => {
  const rtx = resolveLaneConfigV1('eg2_rtx');
  const exactSql = buildLaneExactQuerySqlV1(rtx, { k: 20 });
  assert.match(exactSql, /e\.representation_id = \$1/);
  assert.match(exactSql, /<=> \$2::halfvec\(768\)/);

  const binSql = buildLaneBinaryPrefilterRerankSqlV1(rtx);
  assert.match(binSql, /binary_quantize\(e\.embedding\)::bit\(768\) <~>/);
  assert.match(binSql, /LIMIT \$4/);
});

test('fuseSingleVoteRrfV1 computes deterministic single-vote RRF fusion', () => {
  const fused = fuseSingleVoteRrfV1(['a', 'b', 'c'], ['b', 'a', 'd'], { kRrf: 60, limit: 3 });
  assert.equal(fused.length, 3);
  assert.equal(fused[0].id, 'a');
  assert.equal(fused[1].id, 'b');
  assert.equal(fused[0].rrfScore, fused[1].rrfScore);
});

test('parseCliArgsV1 validates lane parameters and rejects invalid flags', () => {
  const opts = parseCliArgsV1(['--lane=eg2_rtx', '--iterative-scan=relaxed_order', '--k=10', '--bm25-query=search_runtime']);
  assert.equal(opts.lane, 'eg2_rtx');
  assert.equal(opts.iterativeScan, 'relaxed_order');
  assert.equal(opts.k, 10);
  assert.equal(opts.bm25Query, 'search_runtime');
  assert.throws(() => parseCliArgsV1(['--iterative-scan=bogus']), /UNSUPPORTED_ITERATIVE_SCAN/);
});
