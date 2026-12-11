import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareIdentity, cosine, parsePgRows } from './eg2-qdrant-projection-parity-v1.mjs';

const R = 'semantic_768_eg2_trt_rtx_v1';
const pgTsv = ['a\t' + R + '\trev\th1\ti1', 'b\t' + R + '\trev\th2\ti2', 'c\tembeddinggemma2-q8-challenger\tq8\th3\ti3'].join('\n');
const pt = (chunk, over = {}) => ({ id: `p-${chunk}`, payload: { chunk_id: chunk, representation_id: R, embedding_revision: 'rev', chunk_hash: `h${chunk === 'a' ? 1 : 2}`, input_sha256: `i${chunk === 'a' ? 1 : 2}`, ...over } });

test('clean projection matches; unprojected representation is not counted missing', () => {
  const { rows, dup } = parsePgRows(pgTsv);
  assert.equal(dup.length, 0);
  const r = compareIdentity(rows, [pt('a'), pt('b')], new Set([R]));
  assert.equal(r.matched, 2);
  assert.equal(r.missingInQdrant, 0);
  assert.equal(r.pgRowsInProjectedReps, 2);
});

test('detects missing, orphan, duplicate and field drift', () => {
  const { rows } = parsePgRows(pgTsv);
  const r = compareIdentity(rows, [pt('a', { chunk_hash: 'stale' }), pt('z'), pt('z')], new Set([R]));
  assert.equal(r.missingInQdrant, 1);
  assert.equal(r.orphanInQdrant, 1);
  assert.equal(r.duplicatePoints, 1);
  assert.equal(r.fieldMismatch.contentHash, 1);
});

test('\\N is read as null and duplicate PG keys are reported', () => {
  const { rows, dup } = parsePgRows(`a\t${R}\trev\t\\N\ti1\na\t${R}\trev\th\ti1`);
  assert.equal(dup.length, 1);
  assert.equal(rows.get(`a|${R}`).contentHash, 'h');
});

test('cosine', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.ok(Math.abs(cosine([1, 0], [0, 1])) < 1e-12);
});
