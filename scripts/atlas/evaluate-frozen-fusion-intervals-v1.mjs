import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pairedQueryBootstrapV1 } from './lib/paired-query-bootstrap-v1.mjs';

const [input, expectedSha, output] = process.argv.slice(2);
if (!input || !/^[a-f0-9]{64}$/.test(expectedSha ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_SHA_OUTPUT');
const bytes = readFileSync(input);
if (createHash('sha256').update(bytes).digest('hex') !== expectedSha) throw Error('INPUT_DIGEST_MISMATCH');
const report = JSON.parse(bytes);
if (report.schema !== 'atlas.frozen-search-runtime-fusion-diagnostic.v1' || report.productionAdmission !== false || report.writesPerformed !== false) throw Error('DIAGNOSTIC_REPORT_REQUIRED');
const answer = report.results.filter(r => r.expectedOutcome === 'ANSWER_FOUND');
const pairs = (base, fused) => answer.map(r => ({ caseId: r.caseId, baseline: Number(r[base]), challenger: Number(r[fused]) }));
const result = { schema: 'atlas.frozen-fusion-paired-intervals.v1', inputSha256: expectedSha,
  releaseManifestSha256: report.releaseManifestSha256, authority: 'MANUAL_FIXTURE_DIAGNOSTIC_ONLY',
  top1: pairedQueryBootstrapV1(pairs('baselineTopPositive', 'fusedTopPositive')),
  mrrAt5: pairedQueryBootstrapV1(pairs('baselineReciprocalRankAt5', 'fusedReciprocalRankAt5')),
  noAnswerCount: report.results.filter(r => r.expectedOutcome === 'NO_ANSWER').length,
  productionAdmission: false, writesPerformed: false,
  limitations: ['Query-resampled intervals on a small manual fixture do not establish production relevance.'] };
const data = JSON.stringify(result, null, 2);
writeFileSync(output, data, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: createHash('sha256').update(data).digest('hex'), top1: result.top1, mrrAt5: result.mrrAt5 }));
