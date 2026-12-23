import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const root = '.tmp/review/';
const input = readFileSync(root + 'wave35-eg2-projection-input-v1.json');
const cohort = JSON.parse(readFileSync(root + 'lineage-query-replay-v10.json', 'utf8').replace(/^\uFEFF/, ''));
const task = JSON.parse(readFileSync(root + 'wave35-current-program-v2.json')).tasks
  .find(t => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
const q = task && { taskKey: task.taskKey, query: task.text, querySha256: sha(task.text) };
const same = JSON.parse(readFileSync(root + 'wave35-eg2-same-model-diagnostic-v1.json'));
const rows = JSON.parse(input).rows, byId = new Map(cohort.corpusManifest.map(r => [r.canonicalId, r]));
if (!q || sha(q.query) !== q.querySha256 || q.querySha256 !== same.querySha256 ||
    q.taskKey !== same.taskKey || rows.length !== 64 || byId.size !== 64) throw Error('INPUT_INVALID');
const absoluteRoot = realpathSync('.');
const docs = rows.map(r => {
  const m = byId.get(r.canonicalId);
  if (!m || m.sourceRevision !== r.sourceRevision || m.workspaceRevision !== r.workspaceRevision) throw Error('IDENTITY');
  const path = realpathSync(resolve(absoluteRoot, m.sourceRef)), rel = relative(absoluteRoot, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const sourceBytes = readFileSync(path);
  if ('sha256:' + sha(sourceBytes) !== m.sourceRevision ||
      !sourceBytes.subarray(m.byteStart, m.byteEnd).equals(Buffer.from(r.text)) || sha(r.text) !== m.contentSha256)
    throw Error('SOURCE_BYTES');
  return { candidateId: m.canonicalId, canonicalId: m.canonicalId, ordinal: m.ordinal,
    sourceRef: m.sourceRef, sourceRevision: m.sourceRevision, workspaceRevision: m.workspaceRevision,
    byteStart: m.byteStart, byteEnd: m.byteEnd, contentSha256: m.contentSha256, sourceBytes, text: r.text };
});
const index = buildBm25CorpusReferenceV1(docs);
const scores = scoreBm25QueryV1(index, q.query).scores.map(s => ({ canonicalId: s.candidateId, score: s.score }));
const report = { schema: 'atlas.wave35.task-lexical-canary.v1', taskKey: q.taskKey, querySha256: q.querySha256,
  sourceInputSha256: sha(input), indexRevision: index.weightingRevision, ordinalChecksum: cohort.ordinalChecksum,
  scores, productionAdmission: false };
writeFileSync(root + 'wave35-triage-same-model-lexical-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ rows: scores.length, nonzero: scores.filter(s => s.score > 0).length }));
