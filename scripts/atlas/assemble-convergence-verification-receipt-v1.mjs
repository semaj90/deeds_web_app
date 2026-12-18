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
  'openspec-program-convergence-20261218.json',
  'dspy-350-eg2-bm25-mrl-hash64-20261218.json',
  'source-token-windows-structural-20261218.json',
  'source-bm25-cross-language-20261218.json',
  'live-classification-crosswalk-verified-20261218.json',
  'eg2-population-20261218.json',
  'eg2-serving-registry-20261218.json',
  'go-eg2-binding-20261218.json',
  'mixed-lexical-ace-20261218.json',
];
const evidence = files.map(name => {
  const path = '.tmp/review/' + name, bytes = readFileSync(path);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
});
const report = {
  schema: 'atlas.convergence-verification-receipt.v1',
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  workspaceRevision: null,
  workspaceRevisionStatus: 'NOT_INDEPENDENTLY_ADMITTED',
  evidence, productionReplay: 'UNPROVEN', productionPromotion: false,
  firstServingBlocker: 'EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED',
  otherBlockers: ['CURRENT_GRAPHIFY_EXECUTION_OWNER_UNPROVEN', 'GPU_LEASE_EXPIRED_AND_VRAM_BUSY',
    'FRONTEND_5173_UNAVAILABLE', 'REVIEWED_TRAINING_OUTCOMES_UNQUALIFIED'],
  nextOperation: 'Review the existing Turbo8 projection binding against the requested workspace and FP32 lineage.',
  writesPerformed: false,
};
writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ output, evidenceFiles: evidence.length, productionReplay: report.productionReplay }));
