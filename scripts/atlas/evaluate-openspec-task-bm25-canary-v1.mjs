import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = realpathSync(process.cwd());
const dir = '.tmp/review/openspec-task-clusters-v2';
const raw = readFileSync('docs/reports/openspec-all-tasks-export-v1.ndjson');
const assignments = readFileSync(`${dir}/assignments.ndjson`);
const summary = JSON.parse(readFileSync(`${dir}/summary.json`, 'utf8'));
if (sha(raw) !== summary.inputSha256 || sha(assignments) !== summary.assignmentsSha256) throw Error('INPUT_DIGEST_MISMATCH');
const tasks = new Map(raw.toString('utf8').trim().split(/\r?\n/).map(JSON.parse).map(r => [r.taskId, r]));
const selected = JSON.parse(readFileSync(`${dir}/classification-canary.json`, 'utf8')).results;
const workspaceRevision = `sha256:${sha(raw)}`; // Diagnostic export identity only.
const docs = [];
const rejected = [];
const files = new Map();
for (const item of selected) {
  const task = tasks.get(item.taskId);
  try {
    if (!task || task.taskRevision !== item.taskRevision || task.sourceSha256 !== item.sourceSha256 || task.sourceRef !== item.sourceRef) throw Error('TASK_IDENTITY_MISMATCH');
    const filename = realpathSync(path.resolve(root, task.sourceRef));
    if (!filename.startsWith(root + path.sep)) throw Error('SOURCE_PATH_OUTSIDE_ROOT');
    if (!files.has(filename)) files.set(filename, readFileSync(filename));
    const bytes = files.get(filename);
    if (`sha256:${sha(bytes)}` !== task.sourceSha256) throw Error('SOURCE_REVISION_STALE');
    const lines = bytes.toString('utf8').split('\n');
    const line = lines[task.line - 1]?.replace(/\r$/, '');
    const match = line?.match(/^\s*-\s+\[[ xX]\]\s+(.+)$/);
    if (!match || match[1].trim().slice(0, 320) !== task.text) throw Error('TASK_LINE_MISMATCH');
    const prefix = lines.slice(0, task.line - 1).join('\n');
    const lineOffset = Buffer.byteLength(prefix + (task.line > 1 ? '\n' : ''));
    const within = line.indexOf(task.text);
    if (within < 0) throw Error('TASK_TEXT_NOT_EXACT');
    const start = lineOffset + Buffer.byteLength(line.slice(0, within));
    const end = start + Buffer.byteLength(task.text);
    docs.push({ candidateId: task.taskId, ordinal: docs.length, sourceRef: task.sourceRef,
      sourceRevision: task.sourceSha256, workspaceRevision, byteStart: start, byteEnd: end,
      text: task.text, sourceBytes: bytes, contentSha256: sha(task.text) });
  } catch (e) { rejected.push({ taskId: item.taskId, reason: e.message }); }
}
const corpus = buildBm25CorpusReferenceV1(docs);
const queries = ['EG2 embedding source revision', 'PostgreSQL migration foreign key', 'AST Tree-sitter symbol', 'GPU CUDA lease'];
const rankings = queries.map(query => {
  const scores = scoreBm25QueryV1(corpus, query).scores;
  return { query, hits: scores.filter(r => r.score > 0).slice(0, 5), allScores: scores };
});
const report = { schema: 'atlas.openspec-task-bm25-canary.v1', inputSha256: sha(raw), assignmentsSha256: sha(assignments),
  workspaceRevision, workspaceAuthority: false, rows: docs.length, rejected, vocabularyRevision: corpus.vocabularyRevision,
  orderedRowChecksum: corpus.orderedRowChecksum, candidateOrdinalMapChecksum: corpus.candidateOrdinalMapChecksum,
  documents: docs.map(({ candidateId, ordinal, sourceRef, sourceRevision, byteStart, byteEnd, contentSha256 }) =>
    ({ candidateId, ordinal, sourceRef, sourceRevision, byteStart, byteEnd, contentSha256 })),
  rankings, relevanceJudgments: false, canonicalAuthority: false, writesPerformed: false };
const output = `${dir}/bm25-canary-v2.json`;
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ rows: docs.length, rejected: rejected.length, queries: rankings.length, output, sha256: sha(readFileSync(output)) }));
