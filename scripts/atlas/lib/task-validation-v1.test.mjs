import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { latestPassReceipts, parseUnittestOutput, passFreshness, reusablePass } from './task-validation-v1.mjs';

const line = (name, tail) => `${name} (m.C.${name}) ... ${tail}`;

test('a status printed after warnings still belongs to its test', () => {
  const output = [line('test_a', 'ok'), line('test_b', 'C:\\site\\umap.py:9: ImportWarning: missing'), '  warn(', 'ok', line('test_c', 'FAIL'), '', 'Ran 3 tests in 1.0s'].join('\n');
  assert.deepEqual(parseUnittestOutput(output), {
    tests: [{ name: 'test_a', status: 'passed' }, { name: 'test_b', status: 'passed' }, { name: 'test_c', status: 'fail' }],
    complete: true,
  });
});

test('a count that differs from unittest is incomplete', () => {
  assert.equal(parseUnittestOutput(`${line('test_a', 'ok')}\nRan 2 tests in 1.0s`).complete, false);
  assert.equal(parseUnittestOutput('Ran 0 tests in 0.0s').complete, false);
});

test('only the newest receipt per task counts', () => {
  const row = (task_hash, result, day) => ({ task_hash, result, validated_at: `2026-12-${day}T00:00:00Z` });
  const rows = [row('a', 'PASS', '01'), row('a', 'FAIL', '02'), row('b', 'FAIL', '01'), row('b', 'PASS', '02'), row('c', 'PASS', '01')];
  assert.deepEqual(latestPassReceipts(rows).map((r) => r.task_hash).sort(), ['b', 'c']);
});

test('a PASS goes stale when a tested file or the receipt changes', () => {
  const sha = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
  const receipt = JSON.stringify({ implementation: [{ path: 'code.py', sha256: sha('v1') }] });
  const row = { task_hash: 'a', result: 'PASS', validated_at: '2026-12-01T00:00:00Z', receipt_path: 'r.json', receipt_sha256: sha(receipt) };
  const run = (files) => passFreshness([row], (p) => files[p] ?? null);
  assert.deepEqual([...run({ 'r.json': receipt, 'code.py': 'v1' }).current], ['a']);
  for (const files of [{ 'r.json': receipt, 'code.py': 'v2' }, { 'r.json': receipt }, { 'r.json': `${receipt} `, 'code.py': 'v1' }, {}]) {
    assert.deepEqual([...run(files).stale], ['a']);
  }
});

test('a PASS is reused only while the task, commands and files are the same', () => {
  const sha = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
  const make = (extra) => JSON.stringify({ fingerprint: 'f', implementation: [{ path: 'code', sha256: sha('v1') }], testInputs: [{ path: 'spec', sha256: sha('t1') }], ...extra });
  const row = (receipt, extra) => ({ task_hash: 'a', result: 'PASS', validated_at: '2026-12-01T00:00:00Z', receipt_path: 'r', receipt_sha256: sha(receipt), ...extra });
  const good = { r: make(), code: 'v1', spec: 't1' };
  const run = (files, key = {}, rows = [row(files.r)]) => reusablePass(rows, { taskHash: 'a', fingerprint: 'f', ...key }, (p) => files[p] ?? null);
  assert.equal(run(good)?.receipt_path, 'r');
  assert.equal(run({ ...good, spec: 't2' }), null);
  assert.equal(run({ ...good, code: 'v2' }), null);
  assert.equal(run(good, { taskHash: 'b' }), null);
  assert.equal(run(good, { fingerprint: 'g' }), null);
  assert.equal(run({ ...good, r: make({ testInputs: undefined }) }), null);
  assert.equal(run({ ...good, r: make({ testInputs: [{ path: 'gone', sha256: null }] }) }), null);
  assert.equal(run(good, {}, [row(good.r), row(good.r, { result: 'BLOCKED', validated_at: '2026-12-02T00:00:00Z' })]), null);
});
