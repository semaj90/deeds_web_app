#!/usr/bin/env node
/**
 * Build a review-only queue of OPEN OpenSpec tasks with stale/superseded signals,
 * plus a match of the loose root *todo*.txt lists to task IDs.
 *
 * Builds on (does not replace):
 *   docs/reports/openspec-all-tasks-export-v1.ndjson   task inventory (taskId, text, status)
 *   .tmp/review/openspec-task-clusters-v2/taxonomy-bindings.ndjson   source-line/revision status
 *   build-master-feature-todo-openspec-crosswalk-v1.mjs   lexical rare-token matching approach
 *
 * Policy: PROPOSAL_ONLY. canonicalAuthority:false. Never closes, merges or edits a task.
 * Signals are hints; AST/CST evidence (:8095) is a later step and is marked NOT_RUN here.
 *
 * Usage: node scripts/atlas/build-todo-stale-queue-v1.mjs [--out=docs/reports/todo-stale-queue-v1.json]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const outArg = process.argv.find((a) => a.startsWith('--out='));
const outPath = join(root, outArg ? outArg.slice(6) : 'docs/reports/todo-stale-queue-v1.json');
const MAX_BYTES = 9 * 1024 * 1024; // keep the report under the 10 MB repo rule

const exportPath = join(root, 'docs/reports/openspec-all-tasks-export-v1.ndjson');
const bindingsPath = join(root, '.tmp/review/openspec-task-clusters-v2/taxonomy-bindings.ndjson');
if (!existsSync(exportPath)) throw new Error('MISSING_SOURCE:docs/reports/openspec-all-tasks-export-v1.ndjson');

const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const readNdjson = (p) => readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const exportRaw = readFileSync(exportPath);
const tasks = readNdjson(exportPath);
const bindingStatus = new Map();
if (existsSync(bindingsPath)) for (const b of readNdjson(bindingsPath)) bindingStatus.set(b.taskId, b.status);

const stop = new Set('the and for with from into this that task track phase add run use keep existing current after before only not are was has have should will once then lane path file files test tests when each all any also must can does done open work step steps via per new old set get make sure check verify report receipt'.split(' '));
const tokenize = (s) => [...new Set(String(s).toLowerCase().replace(/[^a-z0-9_/.-]+/g, ' ').split(/\s+/).filter((t) => t.length >= 4 && !stop.has(t)))];
const normText = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/[`*_]/g, '').trim().slice(0, 200);

// Longest extensions first so `.json` is not clipped to `.js`.
const PATH_RE = /(?:[\w@.-]+\/)+[\w@.-]+\.(?:jsonl|json|ndjson|mjs|mts|tsx|ts|js|py|svelte|sql|yaml|yml|ps1|go|rs|md|txt|css)\b/g;
const CODE_EXT = /\.(?:mjs|mts|tsx|ts|js|py|svelte|go|rs|sql|ps1)$/;
// Tracked-file basename index so a partial path like ace/foo.ts matches src/lib/server/ace/foo.ts.
const tracked = execFileSync('git', ['ls-files'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\n').filter(Boolean);
const byBase = new Map();
for (const f of tracked) { const b = f.slice(f.lastIndexOf('/') + 1); if (!byBase.has(b)) byBase.set(b, []); byBase.get(b).push(f); }
const exists = (p) => {
  if (existsSync(join(root, p)) || existsSync(join(root, 'sveltekit-frontend', p))) return true;
  const b = p.slice(p.lastIndexOf('/') + 1);
  return (byBase.get(b) ?? []).some((f) => f === p || f.endsWith('/' + p));
};

// Duplicate-text index across all tasks (done or open).
const byText = new Map();
for (const t of tasks) {
  const k = normText(t.text);
  if (k.length < 24) continue;
  if (!byText.has(k)) byText.set(k, []);
  byText.get(k).push(t);
}

const open = tasks.filter((t) => t.status === 'OPEN');
const rows = [];
for (const t of open) {
  const signals = [];
  const bs = bindingStatus.get(t.taskId);
  if (bs === 'SOURCE_REVISION_STALE') signals.push('SOURCE_REVISION_STALE');
  const cited = [...new Set(String(t.text).match(PATH_RE) ?? [])];
  const durable = cited.filter((p) => !p.startsWith('.tmp/'));
  const missing = durable.filter((p) => !exists(p));
  if (durable.length && missing.length === durable.length) signals.push('ALL_CITED_PATHS_MISSING');
  else if (missing.length) signals.push('SOME_CITED_PATHS_MISSING');
  if (cited.length && !durable.length) signals.push('ONLY_TMP_ARTIFACT_PATHS');
  const dups = (byText.get(normText(t.text)) ?? []).filter((d) => d.taskId !== t.taskId);
  if (dups.some((d) => d.status === 'DONE')) signals.push('SAME_TEXT_DONE_ELSEWHERE');
  else if (dups.length) signals.push('DUPLICATE_TEXT_OPEN_ELSEWHERE');
  if (!signals.length) continue;
  const code = durable.filter((p) => CODE_EXT.test(p));
  rows.push({
    taskId: t.taskId,
    change: t.change,
    sourceRef: t.sourceRef,
    line: t.line,
    signals,
    citedPaths: durable.slice(0, 4),
    missingPaths: missing.slice(0, 4),
    duplicateOf: dups.slice(0, 3).map((d) => `${d.taskId}:${d.status}`),
    // NLP for prose; AST/CST verification applies when a code path is named.
    analysisRoute: code.length ? 'AST_CST_VERIFY' : 'NLP_ONLY',
    astCstEvidence: 'NOT_RUN',
    text: String(t.text).slice(0, 160),
    disposition: 'PROPOSAL_ONLY_REVIEW_REQUIRED',
  });
}
const weight = (r) => (r.signals.includes('SAME_TEXT_DONE_ELSEWHERE') ? 4 : 0) + (r.signals.includes('ALL_CITED_PATHS_MISSING') ? 3 : 0)
  + (r.signals.includes('SOME_CITED_PATHS_MISSING') ? 1 : 0) + (r.signals.includes('DUPLICATE_TEXT_OPEN_ELSEWHERE') ? 1 : 0)
  + (r.signals.includes('SOURCE_REVISION_STALE') ? 1 : 0);
rows.sort((a, b) => weight(b) - weight(a) || a.taskId.localeCompare(b.taskId));

// Root todo lists -> task match by rare-token overlap (review-only, like the crosswalk builder).
const df = new Map();
const taskTokens = open.map((t) => tokenize(t.text));
taskTokens.forEach((tk) => { for (const x of tk) df.set(x, (df.get(x) ?? 0) + 1); });
const inverted = new Map();
taskTokens.forEach((tk, i) => { for (const x of tk) if ((df.get(x) ?? 0) <= 40) { if (!inverted.has(x)) inverted.set(x, []); inverted.get(x).push(i); } });
const todoFiles = readdirSync(root).filter((f) => /todo.*\.txt$/i.test(f) && statSync(join(root, f)).isFile()).sort();
const todoSummary = [];
for (const f of todoFiles) {
  const buf = readFileSync(join(root, f));
  const lines = buf.toString('utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 40);
  let matched = 0;
  const examples = [];
  for (const line of lines) {
    const rare = tokenize(line).filter((x) => inverted.has(x));
    if (rare.length < 4) continue;
    const score = new Map();
    for (const x of rare) for (const i of inverted.get(x)) score.set(i, (score.get(i) ?? 0) + 1);
    let best = -1, bs2 = 0;
    for (const [i, s] of score) if (s > bs2) { bs2 = s; best = i; }
    if (best >= 0 && bs2 >= 4 && bs2 / rare.length >= 0.6) {
      matched++;
      if (examples.length < 2) examples.push({ taskId: open[best].taskId, sharedRareTokens: bs2 });
    }
  }
  todoSummary.push({ file: f, sha256: sha256(buf), candidateLines: lines.length, matchedToOpenTask: matched, examples });
}

const count = (k) => rows.filter((r) => r.signals.includes(k)).length;
const result = {
  schema: 'atlas.todo-stale-queue.v1',
  generatedAt: new Date().toISOString(),
  policy: 'PROPOSAL_ONLY_NO_TASK_CLOSURE_OR_MERGE; canonicalAuthority:false; hints not proof',
  canonicalAuthority: false,
  inputs: { exportSha256: `sha256:${sha256(exportRaw)}`, bindingsPresent: bindingStatus.size > 0, rootTodoFiles: todoFiles.length },
  summary: {
    totalTasks: tasks.length,
    openTasks: open.length,
    openWithSignal: rows.length,
    signalCounts: Object.fromEntries(['SOURCE_REVISION_STALE', 'ALL_CITED_PATHS_MISSING', 'SOME_CITED_PATHS_MISSING', 'ONLY_TMP_ARTIFACT_PATHS', 'SAME_TEXT_DONE_ELSEWHERE', 'DUPLICATE_TEXT_OPEN_ELSEWHERE'].map((k) => [k, count(k)])),
    routes: { AST_CST_VERIFY: rows.filter((r) => r.analysisRoute === 'AST_CST_VERIFY').length, NLP_ONLY: rows.filter((r) => r.analysisRoute === 'NLP_ONLY').length },
    todoFilesWithAnyMatch: todoSummary.filter((s) => s.matchedToOpenTask > 0).length,
    todoFilesNoMatch: todoSummary.filter((s) => s.matchedToOpenTask === 0).length,
    astCstEvidence: 'NOT_RUN',
  },
  queue: rows,
  rootTodoFiles: todoSummary,
};
let body = JSON.stringify(result);
while (Buffer.byteLength(body) > MAX_BYTES && result.queue.length > 100) {
  result.queue = result.queue.slice(0, Math.floor(result.queue.length * 0.8));
  result.summary.queueTruncatedTo = result.queue.length;
  body = JSON.stringify(result);
}
writeFileSync(outPath, `${body}\n`, 'utf8');
console.log(`TODO_STALE_QUEUE_BUILT open=${open.length} withSignal=${rows.length} bytes=${Buffer.byteLength(body)}`);
console.log(JSON.stringify(result.summary));
