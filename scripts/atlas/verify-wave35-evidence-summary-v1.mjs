import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';
const sha = b => createHash('sha256').update(b).digest('hex');
const path = '.tmp/review/wave35-evidence-summary-v3.json';
const raw = readFileSync(path), report = JSON.parse(raw);
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== report.head || report.canonicalAuthority || report.productionAdmission ||
    report.trainingEligible || report.writesPerformed) throw Error('SUMMARY_AUTHORITY_OR_HEAD');
for (const group of [report.artifacts, report.reviewedLocalFiles]) {
  const seen = new Set();
  for (const item of group) {
    const rel = relative(resolve('.'), resolve(item.path));
    if (rel.startsWith('..') || isAbsolute(rel) || seen.has(item.path) ||
        sha(readFileSync(item.path)) !== item.sha256) throw Error('SUMMARY_FILE_INVALID:' + item.path);
    seen.add(item.path);
  }
}
const ppr = report.witnessPprFeatures;
if (ppr.afterAvailableCells - ppr.beforeAvailableCells !== ppr.verifiedPprCells ||
    report.taskPpr.readback.graphAdmission || report.taskPpr.ace.taskClosed ||
    report.lineageCanaryFunnel.productionAdmission || report.symbolJoinFunnel.counts.active !== 0)
  throw Error('SUMMARY_GATE_INVALID');
const result = { schema: 'atlas.wave35.evidence-summary-readback.v1', summarySha256: sha(raw),
  head, artifactsVerified: report.artifacts.length, localFilesVerified: report.reviewedLocalFiles.length,
  workspaceAuthority: 'UNVERIFIED', productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-evidence-summary-readback-v1.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
