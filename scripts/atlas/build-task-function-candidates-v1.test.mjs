import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildIndex, extractNativeFunctionsV1, rankFunctionsV1 } from './build-task-function-candidates-v1.mjs';

const index = buildIndex(['packNibbleBitset', 'loadUserProfile', 'searchCagraIndex', 'packets'].map((n) => ({
  canonical_name: n, created_from_source_ref: `${n}.ts`,
})));

test('a function named in the task ranks first as an exact identifier', () => {
  const [r] = rankFunctionsV1('Verify packNibbleBitset against the CAGRA search index', index);
  assert.equal(r.symbol.canonical_name, 'packNibbleBitset');
  assert.equal(r.evidence, 'EXACT_IDENTIFIER');
});

test('one shared word is not enough to be a candidate', () => {
  assert.deepEqual(rankFunctionsV1('rebuild the profile page', index), []);
});

test('Python and C++ definitions are parsed with their line, without a registry id', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-fn-'));
  fs.writeFileSync(path.join(dir, 'a.py'), 'x = 1\ndef build_cagra_index(v):\n    return v\n');
  fs.writeFileSync(path.join(dir, 'b.cc'), 'static int* PackNibbleBlock(int a) { return 0; }\nvoid Widget::Run() {}\n');
  const py = extractNativeFunctionsV1(['a.py'], 'python', dir);
  assert.deepEqual(py.map((r) => [r.canonical_name, r.line, r.stable_symbol_id]), [['build_cagra_index', 2, null]]);
  assert.deepEqual(extractNativeFunctionsV1(['b.cc'], 'cpp', dir).map((r) => r.canonical_name), ['PackNibbleBlock', 'Run']);
});
