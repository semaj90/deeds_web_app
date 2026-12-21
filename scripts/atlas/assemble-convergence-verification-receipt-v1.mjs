// Assemble existing local evidence without promoting any gate.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';

const output = process.argv[2];
if (!output) throw new Error('OUTPUT_REQUIRED');
const rel = relative(resolve('.tmp/review'), resolve(output));
if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const files = [
  ['atlas.parent-atlas-readonly-convergence.v1', 'goal-readonly-convergence-20261221-v1.json', '9c3ea5012ea1fc02cf56a08f3bebdcf9ea3c8db174bd8706320dc0b51b07856f'],
  ['atlas.external-doc-qdrant-readback.v1', 'goal-external-doc-readback-20261221-v1.json', '4b622ca56d3bc15792958ca15d1540c25fc71f67242001c2ea347d19310a934d'],
  ['atlas.qualified-go-hydration-replay.v1', 'goal-bm25-postgresql-hydration-20261221-v1.json', '594b192c6a3a1e0c245966899a7a0e1ebe08c63bf2358968ab9e1ee69d993487'],
  ['atlas.mixed-lexical-readonly-replay.v1', 'goal-mixed-fusion-lanes-20261221-v1.json', '2b7985d8e5729189e335e1f32eb0b8c91703721a400117932a6cd4ada3ddaba7'],
  ['atlas.mcp-live-policy-diagnostic.v1', 'goal-mcp-live-policy-20261221-v2.json', '2dd0ce3162862ff5ac722998f7d2b5527821e4573880473bb28ea454ef32840d'],
];
const evidence = files.map(([schema, name, expected]) => {
  const path = '.tmp/review/' + name, bytes = readFileSync(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  if (sha256 !== expected || parsed.schema !== schema) throw new Error('EVIDENCE_MISMATCH:' + name);
  return { path, sha256 };
});
const census = JSON.parse(readFileSync('.tmp/review/' + files[0][1], 'utf8'));
const docs = JSON.parse(readFileSync('.tmp/review/' + files[1][1], 'utf8').replace(/^\uFEFF/, ''));
const report = {
  schema: 'atlas.convergence-verification-receipt.v1',
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  workspaceRevision: null,
  workspaceRevisionStatus: 'NOT_INDEPENDENTLY_ADMITTED',
  evidence, productionReplay: 'UNPROVEN', productionPromotion: false,
  canonicalChunkCounts: census.counts,
  externalDocuments: { canonicalRows: docs.canonicalRows, pointsRead: docs.pointsRead,
    missingEmbeddings: docs.canonicalRowsWithoutPoint, qualification: docs.qualification },
  services: census.services,
  firstServingBlocker: census.services['8100']?.codebaseSearch?.reason ?? 'GO_SERVING_UNVERIFIED',
  otherBlockers: ['CURRENT_WORKSPACE_AUTHORITY_UNPROVEN', 'GPU_EXECUTION_UNPROVEN',
    'REVIEWED_TRAINING_OUTCOMES_UNQUALIFIED', 'AUTHENTICATED_PRODUCTION_REPLAY_UNPROVEN'],
  nextOperation: 'Resolve trusted workspace admission and review the existing scoped Turbo8 binding proposal.',
  writesPerformed: false,
};
writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ output, evidenceFiles: evidence.length, productionReplay: report.productionReplay }));
