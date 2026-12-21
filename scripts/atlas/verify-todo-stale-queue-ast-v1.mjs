#!/usr/bin/env node
/**
 * Attach AST/CST evidence from the :8095 treesitter-chunker (CPU) to the AST_CST_VERIFY rows of
 * docs/reports/todo-stale-queue-v1.json. Read-only against source; sequential; PROPOSAL_ONLY.
 *
 * Per task: for each cited, existing code path, POST /ast/chunk, then check whether identifiers
 * named in the task text appear among chunk names, calls or imports. Hints only: a missing symbol
 * suggests stale, a present symbol suggests live. Neither closes or edits a task.
 *
 * Usage: node scripts/atlas/verify-todo-stale-queue-ast-v1.mjs [--url=http://127.0.0.1:8095]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const urlArg = process.argv.find((a) => a.startsWith('--url='));
const base = (urlArg ? urlArg.slice(6) : 'http://127.0.0.1:8095').replace(/\/$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('LOOPBACK_ONLY');
const reportPath = join(root, 'docs/reports/todo-stale-queue-v1.json');
const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const LANG = { ts: 'typescript', mts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', py: 'python', go: 'go', rs: 'rust', svelte: 'svelte', sql: 'sql' };
const resolve = (p) => [p, `sveltekit-frontend/${p}`].find((c) => existsSync(join(root, c)));

async function chunk(path) {
  const ext = path.split('.').pop();
  const language = LANG[ext];
  if (!language) return { path, status: 'LANGUAGE_UNSUPPORTED' };
  const buf = readFileSync(join(root, path));
  if (!buf.length || buf.length > 900_000) return { path, status: buf.length ? 'TOO_LARGE_FOR_SIDECAR' : 'EMPTY' };
  const body = { source: buf.toString('utf8'), language, filePath: path, sourceRevision: `sha256:${createHash('sha256').update(buf).digest('hex')}` };
  try {
    const res = await fetch(`${base}/ast/chunk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return { path, status: `HTTP_${res.status}` };
    const j = await res.json();
    const names = new Set();
    for (const c of j.chunks ?? []) {
      if (c.name) names.add(c.name);
      for (const x of c.calls ?? []) names.add(x);
      for (const x of c.imports ?? []) names.add(x);
    }
    return { path, status: 'PARSED', chunkCount: (j.chunks ?? []).length, names, text: buf.toString('utf8') };
  } catch (e) {
    return { path, status: 'SIDECAR_ERROR', error: String(e.message ?? e).slice(0, 80) };
  }
}

const idsOf = (text) => [...new Set((text.match(/`([A-Za-z_][\w.]{3,60})`/g) ?? []).map((s) => s.slice(1, -1)).filter((s) => !s.includes('/') && !/\.(json|ts|mjs|py|md|js|svelte)$/.test(s)))];
const cache = new Map();
let parsed = 0, withSymbols = 0;
for (const row of report.queue) {
  if (row.analysisRoute !== 'AST_CST_VERIFY') continue;
  const paths = row.citedPaths.filter((p) => LANG[p.split('.').pop()]).map(resolve).filter(Boolean);
  if (!paths.length) { row.astCstEvidence = { verdict: 'NO_RESOLVABLE_CODE_PATH' }; continue; }
  const files = [];
  for (const p of paths) {
    if (!cache.has(p)) cache.set(p, await chunk(p));
    files.push(cache.get(p));
  }
  const ok = files.filter((f) => f.status === 'PARSED');
  const ids = idsOf(row.text);
  const found = [], missing = [];
  for (const id of ids) {
    const tail = id.split('.').pop();
    (ok.some((f) => f.names.has(id) || f.names.has(tail) || f.text.includes(tail)) ? found : missing).push(id);
  }
  parsed += ok.length ? 1 : 0;
  if (ids.length) withSymbols++;
  row.astCstEvidence = {
    engine: 'treesitter-chunker@:8095(cpu)',
    files: files.map((f) => ({ path: f.path, status: f.status, chunks: f.chunkCount ?? null })),
    symbolsChecked: ids.length,
    symbolsFound: found.slice(0, 6),
    symbolsMissing: missing.slice(0, 6),
    verdict: !ok.length ? 'NOT_PARSED' : !ids.length ? 'PARSES_NO_SYMBOLS_TO_CHECK' : missing.length === ids.length ? 'ALL_SYMBOLS_MISSING_STALE_HINT' : missing.length ? 'PARTIAL_SYMBOLS' : 'SYMBOLS_PRESENT_LIVE_HINT',
  };
}
const verdicts = {};
for (const r of report.queue) if (r.astCstEvidence && typeof r.astCstEvidence === 'object') verdicts[r.astCstEvidence.verdict] = (verdicts[r.astCstEvidence.verdict] ?? 0) + 1;
report.summary.astCstEvidence = { status: 'RUN', engine: 'treesitter-chunker@:8095(cpu)', verifiedAt: new Date().toISOString(), tasksParsed: parsed, tasksWithSymbols: withSymbols, verdicts };
writeFileSync(reportPath, `${JSON.stringify(report)}\n`, 'utf8');
console.log(JSON.stringify(report.summary.astCstEvidence));
