import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const sha = b => createHash('sha256').update(b).digest('hex');
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const apiMode = process.argv.includes('--diagnostic-api-calls');
const bidirectional = process.argv.includes('--diagnostic-bidirectional');
const ontology = process.argv.includes('--diagnostic-ontology');
const taskPpr = process.argv.includes('--diagnostic-task-ppr');
const bitmap = process.argv.includes('--diagnostic-bitmap');
const raw = readFileSync(dir + (bitmap ? '/ace-bitmap-replay-v8.json' : taskPpr ? '/ace-task-ppr-replay-v7.json' : ontology ? '/ace-ontology-replay-v6.json' : bidirectional ? '/ace-bidirectional-replay-v5.json' : apiMode ? '/ace-api-calls-replay-v4.json' : '/ace-import-graph-replay-v3.json'));
const ace = JSON.parse(raw), proposal = JSON.parse(readFileSync(dir + '/receipt.json'));
const graph = JSON.parse(readFileSync('.tmp/review/wave35-triage-import-graph-readback-v1.json'));
if (ace.taskKey !== proposal.taskKey || ace.tokens.tokens > 4096 || ace.executionAuthorized !== false ||
    ace.graphEvidence !== (bidirectional ? 'SOURCE_BOUND_BIDIRECTIONAL_PPR_DIAGNOSTIC_ONLY' : 'SOURCE_BOUND_STATIC_IMPORT_PPR_DIAGNOSTIC_ONLY') ||
    sha(readFileSync(dir + '/repair.patch')) !== proposal.patchSha256) throw Error('ACE_BINDING_INVALID');
for (const e of ace.evidence) if ('sha256:' + sha(readFileSync(e.path)) !== e.sourceRevision) throw Error('EVIDENCE_STALE');
if (apiMode && !bitmap) {
  const api = readFileSync('.tmp/review/wave35-triage-api-calls-v1.json');
  const readback = JSON.parse(readFileSync('.tmp/review/wave35-triage-api-calls-readback-v1.json'));
  if (readback.proposalSha256 !== sha(api) || !readback.verifiedCalls ||
      !ace.evidence.some(e => e.path === '.tmp/review/wave35-triage-api-calls-v1.json')) throw Error('API_READBACK_INVALID');
}
if (bidirectional && !taskPpr && !bitmap) {
  const ppr = readFileSync('.tmp/review/wave35-bidirectional-ppr-v1.json');
  const graphRaw = readFileSync('.tmp/review/wave35-bidirectional-source-graph-v1.json');
  const check = JSON.parse(readFileSync('.tmp/review/wave35-bidirectional-source-graph-readback-v1.json'));
  if (JSON.parse(ppr).inputSha256 !== sha(graphRaw) || check.inputSha256 !== sha(graphRaw) ||
      check.reverseSteps < 1 || !ace.evidence.some(e => e.path === '.tmp/review/wave35-bidirectional-ppr-v1.json'))
    throw Error('BIDIRECTIONAL_READBACK_INVALID');
}
if (bitmap) {
  const path = '.tmp/review/wave35-bitmap-graph-ppr-v2.json';
  const ppr = JSON.parse(readFileSync(path));
  const graphRaw = readFileSync('.tmp/review/wave35-bitmap-source-graph-v2.json');
  const check = JSON.parse(readFileSync('.tmp/review/wave35-bitmap-graph-readback-v2.json'));
  if (ppr.graphSha256 !== sha(graphRaw) || check.graphSha256 !== ppr.graphSha256 ||
      ppr.querySha256 !== JSON.parse(graphRaw).querySha256 || !check.bitmapRoundtrip ||
      !check.exclusionNegativeControl || ppr.graphAdmission || !ace.evidence.some(e => e.path === path))
    throw Error('BITMAP_GRAPH_READBACK_INVALID');
}
if (ontology) {
  const path = '.tmp/review/wave35-triage-ontology-proposal-v1.json';
  const raw = readFileSync(path);
  const check = JSON.parse(readFileSync('.tmp/review/wave35-triage-ontology-readback-v1.json'));
  if (check.proposalSha256 !== 'sha256:' + sha(raw) || !check.sourceSpanVerified ||
      check.mappingReviewed || !ace.evidence.some(e => e.path === path)) throw Error('ONTOLOGY_READBACK_INVALID');
}
if (taskPpr) {
  const path = '.tmp/review/wave35-task-reverse-ppr-v1.json';
  const graph = JSON.parse(readFileSync(path));
  const check = JSON.parse(readFileSync('.tmp/review/wave35-task-reverse-ppr-readback-v1.json'));
  if (graph.taskKey !== ace.taskKey || check.taskKey !== ace.taskKey || !check.reversePaths ||
      check.networkxMaxAbsError > 1e-8 || !ace.evidence.some(e => e.path === path)) throw Error('TASK_PPR_READBACK_INVALID');
}
const target = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const before = sha(readFileSync(target));
const tests = spawnSync(process.execPath, ['--test', dir + '/applied.test.mjs'], { encoding: 'utf8', timeout: 60000 });
if (tests.status !== 0 || !/# fail 0\b/.test(tests.stdout) || sha(readFileSync(target)) !== before) throw Error('ISOLATED_REPLAY_INVALID');
const patch = readFileSync(dir + '/repair.patch', 'utf8');
const patchFiles = [...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)/gm)].map(m => [m[1], m[2]]);
if (patchFiles.length !== 1 || patchFiles[0].some(p => p !== target)) throw Error('PATCH_SCOPE_INVALID');
const scoped = ace.output.targetCandidates.length === 1 && ace.output.targetCandidates[0] === target;
const testOnlyStatement = /\btest.only\b|\btest-only\b|\bonly (?:the )?test\b|\bconfined to the test\b/i.test(
  ace.output.diagnosis + ' ' + ace.output.patchPlan);
if (!scoped || !testOnlyStatement) throw Error('MODEL_PATCH_SCOPE_UNVERIFIED');
const report = { schema: 'atlas.wave35.triage-import-ace-readback.v1', taskKey: ace.taskKey,
  aceSha256: sha(raw), patchSha256: proposal.patchSha256, graphReadbackSha256: sha(readFileSync('.tmp/review/wave35-triage-import-graph-readback-v1.json')),
  graphVerifiedEdges: graph.verifiedEdges, tokens: ace.tokens.tokens,
  tests: tests.stdout.match(/^# (?:tests|pass|fail) .*$/gm), patchFiles: patchFiles.map(p => p[1]),
  sourceUnchanged: true, semanticReview: 'HUMAN_REVIEW_REQUIRED', modelPatchScopeMatches: scoped && testOnlyStatement,
  reviewFinding: 'Model describes the test-only patch. Independent human review and graph admission remain pending.',
  executionAuthorized: false, taskClosed: false, canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
const bytes = JSON.stringify(report, null, 2) + '\n';
writeFileSync(bitmap ? '.tmp/review/wave35-triage-bitmap-ace-readback-v1.json' : taskPpr ? '.tmp/review/wave35-triage-task-ppr-ace-readback-v1.json' : ontology ? '.tmp/review/wave35-triage-ontology-ace-readback-v1.json' : bidirectional ? '.tmp/review/wave35-triage-bidirectional-ace-readback-v1.json' : apiMode ? '.tmp/review/wave35-triage-api-ace-readback-v1.json' : '.tmp/review/wave35-triage-import-ace-readback-v2.json', bytes);
console.log(JSON.stringify({ tests: report.tests, tokens: report.tokens, review: report.semanticReview, sha256: sha(bytes) }));
