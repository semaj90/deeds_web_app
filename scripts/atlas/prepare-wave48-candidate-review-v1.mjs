import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const input = fs.readFileSync(path.join(root, '.tmp/review/wave48-task-function-integrity-v2.json'));
const report = JSON.parse(input);
const sha = b => createHash('sha256').update(b).digest('hex');
// Every occurrence of a source family stays in one split. These are review queues only.
const candidates = report.results.filter(r => r.classification === 'SOURCE_BOUND_PROPOSAL').map(r => {
  const family = r.sourceRef.replace(/\\/g, '/');
  const bucket = parseInt(sha(family).slice(0, 8), 16) % 10;
  return { taskKey: r.taskKey, taskRef: r.taskRef, sourceRef: family, sourceRevision: r.sourceRevision,
    symbolName: r.symbolName, stableSymbolId: r.stableSymbolId, declaration: r.declaration,
    evidence: r.evidence, split: bucket < 2 ? 'HOLDOUT_REVIEW' : bucket < 4 ? 'VALIDATION_REVIEW' : 'TRAIN_REVIEW',
    relevanceLabel: null, reviewedBy: null, trainingEligible: false, status: 'PROPOSAL_ONLY' };
});
const seen = new Map();
for (const r of candidates) {
  const previous = seen.get(r.sourceRef);
  if (previous && previous !== r.split) throw Error('SOURCE_SPLIT_LEAKAGE');
  seen.set(r.sourceRef, r.split);
}
const counts = Object.fromEntries(['TRAIN_REVIEW','VALIDATION_REVIEW','HOLDOUT_REVIEW'].map(s => [s,candidates.filter(r => r.split === s).length]));
const out = path.join(root, '.tmp/review/wave48-candidate-review-v1.jsonl');
const payload = candidates.map(r => JSON.stringify(r)).join('\n')+'\n';
fs.writeFileSync(out, payload, { flag: 'wx' });
console.log(JSON.stringify({ candidates: candidates.length, sourceFamilies: seen.size, counts, sha256: sha(payload), trainingEligible: false }));
