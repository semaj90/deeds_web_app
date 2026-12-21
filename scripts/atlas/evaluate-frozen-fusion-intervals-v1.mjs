import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pairedQueryBootstrapV1 } from './lib/paired-query-bootstrap-v1.mjs';
import { pairedSourceIntervalV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';

const [input, expectedSha, output] = process.argv.slice(2);
if (!input || !/^[a-f0-9]{64}$/.test(expectedSha ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_SHA_OUTPUT');
const bytes = readFileSync(input);
if (createHash('sha256').update(bytes).digest('hex') !== expectedSha) throw Error('INPUT_DIGEST_MISMATCH');
const report = JSON.parse(bytes);
if (report.schema !== 'atlas.frozen-search-runtime-fusion-diagnostic.v1' || report.productionAdmission !== false || report.writesPerformed !== false) throw Error('DIAGNOSTIC_REPORT_REQUIRED');
const answer = report.results.filter(r => r.expectedOutcome === 'ANSWER_FOUND');
const pairs = (base, fused) => answer.map(r => ({ caseId: r.caseId, baseline: Number(r[base]), challenger: Number(r[fused]) }));
// Older reports lack source witnesses. Keep that uncertainty explicit.
const sourceIntervals = answer.length && answer.every(r => Array.isArray(r.positiveSourceRefs) && r.positiveSourceRefs.length)
  ? {
      top1: pairedSourceIntervalV1(pairs('baselineTopPositive', 'fusedTopPositive')
        .map((p, i) => ({ ...p, sourceRefs: answer[i].positiveSourceRefs }))),
      mrrAt5: pairedSourceIntervalV1(pairs('baselineReciprocalRankAt5', 'fusedReciprocalRankAt5')
        .map((p, i) => ({ ...p, sourceRefs: answer[i].positiveSourceRefs }))),
    }
  : null;
const rankingAt = k => answer.length && answer.every(r => r['baselineMetricsAt' + k] && r['fusedMetricsAt' + k])
  ? Object.fromEntries(['precision', 'recall', 'averagePrecision', 'ndcg', 'reciprocalRank'].map(metric => {
      const rows = answer.map(r => ({ caseId: r.caseId, sourceRefs: r.positiveSourceRefs,
        baseline: r['baselineMetricsAt' + k][metric], challenger: r['fusedMetricsAt' + k][metric] }));
      return [metric, {
        query: pairedQueryBootstrapV1(rows),
        source: sourceIntervals ? pairedSourceIntervalV1(rows) : null,
      }];
    }))
  : null;
const rankingIntervals = { at5: rankingAt(5), at10: rankingAt(10) };
const strata = {};
for (const name of ['EXACT_SYMBOL_MATCH', 'STRUCTURAL_MATCH', 'HARD_NEGATIVES_DEFINED']) {
  const cases = answer.filter(r => r.observedStrata?.includes(name));
  if (!cases.length || !cases.every(r => r.baselineMetricsAt10 && r.fusedMetricsAt10 && r.positiveSourceRefs?.length)) continue;
  strata[name] = Object.fromEntries(['ndcg', 'reciprocalRank'].map(metric => [metric, pairedSourceIntervalV1(
    cases.map(r => ({ caseId: r.caseId, sourceRefs: r.positiveSourceRefs,
      baseline: r.baselineMetricsAt10[metric], challenger: r.fusedMetricsAt10[metric] }))
  )]));
}
const result = { schema: 'atlas.frozen-fusion-paired-intervals.v1', inputSha256: expectedSha,
  releaseManifestSha256: report.releaseManifestSha256, authority: 'MANUAL_FIXTURE_DIAGNOSTIC_ONLY',
  top1: pairedQueryBootstrapV1(pairs('baselineTopPositive', 'fusedTopPositive')),
  mrrAt5: pairedQueryBootstrapV1(pairs('baselineReciprocalRankAt5', 'fusedReciprocalRankAt5')),
  sourceIntervals, sourceIntervalStatus: sourceIntervals ? 'COMPUTED' : 'SOURCE_WITNESSES_UNAVAILABLE',
  rankingIntervals, rankingIntervalStatus: rankingIntervals.at5 && rankingIntervals.at10 ? 'COMPUTED_AT_5_AND_10' : 'PARTIAL_OR_UNAVAILABLE',
  observedStrataAt10: strata,
  noAnswerCount: report.results.filter(r => r.expectedOutcome === 'NO_ANSWER').length,
  productionAdmission: false, writesPerformed: false,
  limitations: ['Query-resampled intervals on a small manual fixture do not establish production relevance.'] };
const data = JSON.stringify(result, null, 2);
writeFileSync(output, data, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: createHash('sha256').update(data).digest('hex'), top1: result.top1, mrrAt5: result.mrrAt5 }));
