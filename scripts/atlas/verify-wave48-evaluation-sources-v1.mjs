import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const lines = b => b.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const root = realpathSync('.');
const cache = new Map();
function source(ref) {
  if (!cache.has(ref)) {
    const file = realpathSync(path.resolve(root, ref));
    if (!file.startsWith(root + path.sep)) throw Error('SOURCE_SCOPE');
    cache.set(ref, read(file));
  }
  return cache.get(ref);
}
const base = '.tmp/review/wave48-evaluation-cohorts-v4';
const manifest = JSON.parse(read(base + '.json'));
const corpus = lines(read('.tmp/review/wave48-frozen-enriched-v4.ndjson'));
const byId = new Map(corpus.map(r => [r.candidateId, r]));
const original = lines(read('.tmp/atlas/task-function-candidates-v1.jsonl'));
const tasks = new Map(original.map(r => [r.taskKey, r]));
const groups = new Map();
function split(key, value) {
  if (groups.has(key) && groups.get(key) !== value) throw Error('SPLIT_LEAKAGE:' + key);
  groups.set(key, value);
}
const counts = {};
for (const kind of ['domain', 'queries', 'repairs']) {
  const bytes = read(base + '-' + kind + '.ndjson');
  const rows = lines(bytes);
  if (sha(bytes) !== manifest.hashes[kind] || rows.length !== manifest.counts[kind]) throw Error('COHORT_HASH');
  counts[kind] = rows.length;
  for (const r of rows) {
    if (r.trainingEligible || r.reviewedBy || r.reviewer || r.reviewedDomain || r.executionGrant) throw Error('UNREVIEWED_ONLY');
    if (kind === 'domain') {
      const file = source(r.sourceRef);
      if ('sha256:' + sha(file) !== r.sourceRevision || r.byteStart < 0 || r.byteEnd > file.length ||
          r.byteEnd <= r.byteStart || sha(file.subarray(r.byteStart, r.byteEnd)) !== r.contentSha256 ||
          !file.subarray(r.byteStart, r.byteEnd).equals(Buffer.from(r.text))) throw Error('DOMAIN_SOURCE');
      split('family:' + r.sourceRef.split('/').slice(0, r.sourceRef.startsWith('sveltekit-frontend/') ? 4 : 2).join('/'), r.split);
      split('content:' + r.contentSha256, r.split);
    } else if (kind === 'queries') {
      const candidate = byId.get(r.anchorCandidateId);
      if (!candidate || candidate.sourceRef !== r.sourceRef || candidate.sourceRevision !== r.sourceRevision ||
          candidate.split !== r.split || r.expectedCandidateIds.some(id => !byId.has(id))) throw Error('QUERY_SOURCE');
    } else {
      const task = tasks.get(r.taskKey);
      const candidate = byId.get(r.candidateId);
      if (!task || !candidate || task.taskRef.replaceAll('\\','/') !== r.taskRef ||
          sha(source(r.taskRef)) !== r.taskSourceSha256 || candidate.sourceRef !== r.sourceRef ||
          candidate.sourceRevision !== r.sourceRevision || candidate.split !== r.split ||
          sha(task.taskRef + '\n' + task.taskText) !== r.taskKey) throw Error('REPAIR_SOURCE');
      const line = source(r.taskRef).toString('utf8').split(/\r?\n/)[task.taskLine - 1];
      if (!line || !/^\s*- \[ \]\s+/.test(line) || line.trim().replace(/^- \[ \]\s+/, '') !== task.taskText) throw Error('TASK_NOT_OPEN');
    }
  }
}
const report = {schema:'atlas.evaluation-source-readback.v1',counts,verifiedSourceFiles:cache.size,
  cohortManifestSha256:sha(read(base+'.json')),reviewedLabels:0,trainingEligible:false,canonicalAuthority:false};
writeFileSync('.tmp/review/wave48-evaluation-source-readback-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
