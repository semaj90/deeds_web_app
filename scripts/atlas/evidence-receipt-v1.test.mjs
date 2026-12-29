import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildContext, cite, logPath, record } from './evidence-receipt-v1.mjs';

function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), 'receipts-'));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src/a.mjs'), 'export const a = 1;\n\nexport const b = 2;\n');
  writeFileSync(path.join(root, 'src/a.test.mjs'), 'test a\n');
  return root;
}
const claim = (citations) => ({ taskId: 't1', claimId: 'C1', claim: 'a is exported', needs: ['code', 'test'], citations });
const code = { need: 'code', path: 'src/a.mjs', startLine: 1, endLine: 1 };
const proof = { need: 'test', path: 'src/a.test.mjs', startLine: 1, endLine: 1 };

test('the marker follows verified evidence', () => {
  const root = workspace();
  assert.equal(record(root, claim([])).marker, '[ ]');
  assert.equal(record(root, claim([code])).marker, '[~]');
  assert.equal(record(root, claim([code, proof])).marker, '[x]');
});

test('the same event is logged once', () => {
  const root = workspace();
  assert.equal(record(root, claim([code])).appended, true);
  assert.equal(record(root, claim([code])).appended, false);
  assert.equal(readFileSync(logPath(root, 't1'), 'utf8').trim().split('\n').length, 1);
});

test('a changed source file downgrades the claim and leaves its text out', () => {
  const root = workspace();
  record(root, claim([code, proof]));
  writeFileSync(path.join(root, 'src/a.mjs'), 'export const a = 2;\n');
  const { request, counts } = buildContext(root, 't1');
  assert.deepEqual(counts, { open: 0, partial: 1, finished: 0 });
  assert.match(request.taskContext, /^- \[~\] C1: .*\(missing: code\).*SOURCE_CHANGED/);
  assert.deepEqual(request.allowedEvidenceRefs, ['src/a.test.mjs#L1-L1']);
});

test('excerpts have the DSPy shape and respect the budget', () => {
  const root = workspace();
  record(root, claim([code, proof]));
  const { request, omitted } = buildContext(root, 't1', { maxExcerpts: 1 });
  assert.deepEqual(Object.keys(request.excerpts[0]).sort(), ['endLine', 'path', 'sha256', 'startLine', 'text']);
  assert.equal(request.excerpts.length, 1);
  assert.equal(omitted.length, 1);
});

test('secret files, paths outside the workspace and blank spans are refused', () => {
  const root = workspace();
  writeFileSync(path.join(root, '.env'), 'X=1\n');
  assert.throws(() => cite(root, { need: 'code', path: '.env', startLine: 1, endLine: 1 }), /EVIDENCE_PATH_REFUSED/);
  assert.throws(() => cite(root, { need: 'code', path: '../outside', startLine: 1, endLine: 1 }), /EVIDENCE_(PATH_REFUSED|FILE_MISSING)/);
  assert.throws(() => cite(root, { need: 'code', path: 'src/a.mjs', startLine: 2, endLine: 2 }), /EVIDENCE_EMPTY/);
});
