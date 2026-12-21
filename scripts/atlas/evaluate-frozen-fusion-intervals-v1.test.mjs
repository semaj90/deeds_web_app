import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('fusion intervals preserve source groups and report legacy missing witnesses', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-fusion-intervals-'));
  const input = path.join(dir, 'input.json');
  const output = path.resolve('.tmp/review', `fusion-interval-test-${randomUUID()}.json`);
  const metrics = n => Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank'].map(k => [k, n]));
  const row = (caseId, source) => ({ caseId, expectedOutcome: 'ANSWER_FOUND', positiveSourceRefs: [source],
    baselineTopPositive: false, fusedTopPositive: true, baselineReciprocalRankAt5: 0.5, fusedReciprocalRankAt5: 1,
    baselineMetricsAt5: metrics(0.5), fusedMetricsAt5: metrics(1), baselineMetricsAt10: metrics(0.5), fusedMetricsAt10: metrics(1) });
  try {
    for (const legacy of [false, true]) {
      const results = [row('a', 'same'), row('b', 'same'), row('c', 'other')];
      if (legacy) for (const r of results) { delete r.positiveSourceRefs; delete r.baselineMetricsAt5; }
      const bytes = JSON.stringify({ schema: 'atlas.frozen-search-runtime-fusion-diagnostic.v1',
        productionAdmission: false, writesPerformed: false, results });
      writeFileSync(input, bytes);
      const digest = createHash('sha256').update(bytes).digest('hex');
      execFileSync(process.execPath, ['scripts/atlas/evaluate-frozen-fusion-intervals-v1.mjs',
        input, digest, path.relative(process.cwd(), output).replaceAll('\\', '/')]);
      const report = JSON.parse(readFileSync(output, 'utf8'));
      assert.equal(report.sourceIntervalStatus, legacy ? 'SOURCE_WITNESSES_UNAVAILABLE' : 'COMPUTED');
      if (!legacy) {
        assert.equal(report.rankingIntervals.at10.ndcg.source.sourceGroupCount, 2);
        assert.equal(report.rankingIntervals.at10.ndcg.source.meanDelta, 0.5);
      }
      rmSync(output);
    }
  } finally {
    rmSync(output, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
