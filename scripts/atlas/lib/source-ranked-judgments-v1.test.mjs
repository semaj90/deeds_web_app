import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath as fromUrl } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validateSourceJudgmentsV1, scoreSourceRankingV1 } from './source-ranked-judgments-v1.mjs';

const sources = new Map(['a', 'b', 'c'].map(s => [s, { file: { sourceRevision: 'rev-' + s } }]));
const query = { id: 'q', query: 'parse', reviewerRef: 'review:1', rubricRef: 'rubric:1', judgments: [
  { sourceRef: 'a', sourceRevision: 'rev-a', grade: 3 }, { sourceRef: 'b', sourceRevision: 'rev-b', grade: 0 }
] };
const encode = q => Buffer.from(JSON.stringify({ schema: 'atlas.source-ranked-judgments.v1', queries: q }));
const hash = b => createHash('sha256').update(b).digest('hex');
test('binds judgments to frozen source revisions and digest', () => {
  const bytes = encode([query]);
  assert.deepEqual(validateSourceJudgmentsV1(bytes, hash(bytes), sources), [query]);
  assert.throws(() => validateSourceJudgmentsV1(bytes, 'bad', sources), /DIGEST_MISMATCH/);
  const stale = encode([{ ...query, judgments: [{ ...query.judgments[0], sourceRevision: 'old' }] }]);
  assert.throws(() => validateSourceJudgmentsV1(stale, hash(stale), sources), /SOURCE_INVALID/);
});
test('rejects duplicate queries, duplicate sources and missing positive judgments', () => {
  for (const queries of [[query, query], [{ ...query, judgments: [query.judgments[0], query.judgments[0]] }],
    [{ ...query, judgments: [query.judgments[1]] }]]) {
    const bytes = encode(queries);
    assert.throws(() => validateSourceJudgmentsV1(bytes, hash(bytes), sources));
  }
});
test('collapses chunks and reports unjudged separately from relevance', () => {
  const score = scoreSourceRankingV1(['c', 'c', 'b', 'a'], query.judgments, 3);
  assert.equal(score.recallAtK, 1);
  assert.equal(score.reciprocalRank, 1 / 3);
  assert.equal(score.unjudgedAtK, 1);
  assert.equal(score.ndcgAtK, 0.5);
  assert.equal(scoreSourceRankingV1([], query.judgments).ndcgAtK, 0);
});

test('existing evaluator scores independently supplied judgments end to end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-judgments-'));
  try {
    mkdirSync(join(dir, '.tmp', 'review'), { recursive: true });
    const content = Buffer.from('function parse() { return 1; }');
    writeFileSync(join(dir, 'parse.ts'), content);
    const report = Buffer.from(JSON.stringify({ schema: 'atlas.eg2-structural-window-evaluation.v1',
      writesPerformed: false, productionAdmission: false, files: [{ path: 'parse.ts', sourceBytes: content.length,
        sourceRevision: 'sha256:' + hash(content), windows: [], structuralSelections: [] }] }));
    writeFileSync(join(dir, 'report.json'), report);
    const judgments = Buffer.from(JSON.stringify({ schema: 'atlas.source-ranked-judgments.v1', queries: [{
      id: 'q', query: 'parse', reviewerRef: 'review:fixture', rubricRef: 'rubric:fixture', judgments: [
        { sourceRef: 'parse.ts', sourceRevision: 'sha256:' + hash(content), grade: 2 }] }] }));
    writeFileSync(join(dir, 'judgments.json'), judgments);
    const script = fromUrl(new URL('../evaluate-eg2-structural-window-bm25-readonly-v1.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script, 'report.json', hash(report), '.tmp/review/out.json',
      'judgments.json', hash(judgments)], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const out = JSON.parse(readFileSync(join(dir, '.tmp/review/out.json')));
    assert.equal(out.results[0].judgedSourceRanking.aggregate.ndcgAtK, 1);
    assert.equal(out.results[0].judgedSourceRanking.aggregate.unjudgedAtK, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
