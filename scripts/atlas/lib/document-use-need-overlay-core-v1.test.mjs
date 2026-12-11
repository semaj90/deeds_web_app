import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runReferenceGrep, makeResolver, normalizeRefToken, referenceBucket, GREP_PATHSPEC, MD_TOKEN_PATTERN,
  isInstruction, isGeneratedOrCorpus,
} from './document-use-need-overlay-core-v1.mjs';

const docs = ['AGENTS.md', 'docs/a/README.md', 'docs/b/README.md', 'docs/guide.md', 'sveltekit-frontend/src/lib/LLMS.md'];

test('empty search results fail loudly instead of marking everything unreferenced', () => {
  assert.throws(() => runReferenceGrep(() => ''), /REFERENCE_GREP_EMPTY/);
  const noMatch = Object.assign(new Error('no match'), { status: 1 });
  assert.throws(() => runReferenceGrep(() => { throw noMatch; }), /REFERENCE_GREP_EMPTY/);
});

test('truncated output (maxBuffer) fails loudly', () => {
  const enobufs = Object.assign(new Error('spawnSync git ENOBUFS'), { code: 'ENOBUFS', status: null });
  assert.throws(() => runReferenceGrep(() => { throw enobufs; }), /REFERENCE_GREP_FAILED:ENOBUFS/);
});

test('large receipt files are excluded from the reference grep and bucketed as receipts', () => {
  for (const spec of [':!*.json', ':!*.ndjson', ':!*.jsonl', ':!*.html', ':!*.csv', ':!docs/reports', ':!reports']) {
    assert.ok(GREP_PATHSPEC.includes(spec), spec);
  }
  assert.equal(referenceBucket('docs/reports/big-receipt.md'), 'receipts');
  assert.equal(referenceBucket('data/x.ndjson'), 'receipts');
  assert.equal(referenceBucket('openspec/changes/c/tasks.md'), 'taskLedgers');
  assert.equal(referenceBucket('scripts/atlas/x.mjs'), 'code');
});

test('Windows paths resolve', () => {
  assert.ok(new RegExp(MD_TOKEN_PATTERN).test('see docs\\guide.md'));
  assert.equal(normalizeRefToken('docs\\guide.md'), 'docs/guide.md');
  const resolve = makeResolver(docs);
  assert.deepEqual(resolve('docs\\guide.md', 'scripts\\x.mjs'), ['docs/guide.md']);
  assert.deepEqual(resolve('..\\guide.md', 'docs\\a\\README.md'), ['docs/guide.md']);
});

test('dynamic instruction references (@include, ./) resolve; ambiguous basenames stay ambiguous', () => {
  const resolve = makeResolver(docs);
  assert.deepEqual(resolve('@AGENTS.md', 'CLAUDE.md'), ['AGENTS.md']);
  assert.deepEqual(resolve('./docs/guide.md', 'x.md'), ['docs/guide.md']);
  assert.equal(resolve('README.md', 'x.md').length, 2);
  assert.deepEqual(resolve('a/README.md', 'x.md'), ['docs/a/README.md']);
  assert.ok(isInstruction('.claude/skills/x/SKILL.md'));
  assert.ok(isGeneratedOrCorpus('sveltekit-frontend/src/lib/LLMS.md'));
});
