#!/usr/bin/env node
/**
 * Open OpenSpec tasks -> candidate functions, as PROPOSAL_ONLY relational tuples (JSONL).
 * Reads tasks.md files, the symbol registry, and Python/C++ files via ast-grep. Writes only the output file.
 *
 *   node scripts/atlas/build-task-function-candidates-v1.mjs [--top=5] [--out=.tmp/atlas/task-function-candidates-v1.jsonl]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

/** Keyword labels only; a label is a routing hint, not a reviewed classification. */
export const DOMAINS = {
  cuvs: /\bcuvs\b|\bcagra\b/i,
  napi: /\bn-?api\b|\.node\b|native addon/i,
  simdjson: /simdjson/i,
  cuda: /\bcuda\b|\brtx\b|cublas|libtorch/i,
  encoding: /bytea|bitset|bitmask|nibble|bit[- ]?pack/i,
  hypergraph: /hypergraph|\bdag\b|\bkag\b/i,
};
const STOP = new Set(('the and for with from that this into not only run use get set test tests add new per all one two ' +
  'data file files path value values type result results check build create read write load make list count index ' +
  'main init name string number object array json error log config').split(' '));

export const tokens = (text) =>
  [...new Set(String(text).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t)))];

/**
 * A function is a candidate when the task names it exactly (an identifier of 6+ characters)
 * or shares at least two informative name words. Words are weighted by rarity across names.
 */
export function rankFunctionsV1(taskText, index, top = 5) {
  const words = tokens(taskText);
  const identifiers = new Set(String(taskText).match(/[A-Za-z_][A-Za-z0-9_]{5,}/g) ?? []);
  const scores = new Map();
  for (const word of words) {
    const posting = index.postings.get(word);
    if (!posting) continue;
    const idf = Math.log(index.symbols.length / posting.length);
    for (const i of posting) {
      const hit = scores.get(i) ?? { matched: [], sum: 0 };
      hit.matched.push(word);
      hit.sum += idf;
      scores.set(i, hit);
    }
  }
  const out = [];
  for (const [i, hit] of scores) {
    const s = index.symbols[i];
    const exact = identifiers.has(s.canonical_name) && /[A-Z_]/.test(s.canonical_name);
    if (!exact && hit.matched.length < 2) continue;
    // Coverage of the symbol's own words stops long names winning on two common words.
    const coverage = hit.matched.length / s.words.length;
    out.push({ symbol: s, evidence: exact ? 'EXACT_IDENTIFIER' : 'NAME_WORDS', matched: hit.matched,
      score: Number((hit.sum * coverage + (exact ? 100 : 0)).toFixed(4)) });
  }
  return out
    .sort((a, b) => b.score - a.score || a.symbol.created_from_source_ref.localeCompare(b.symbol.created_from_source_ref)
      || a.symbol.canonical_name.localeCompare(b.symbol.canonical_name))
    .slice(0, top);
}

export function buildIndex(rows) {
  const symbols = rows.map((r) => ({ ...r, words: tokens(r.canonical_name) })).filter((s) => s.words.length);
  const postings = new Map();
  symbols.forEach((s, i) => s.words.forEach((w) => (postings.get(w) ?? postings.set(w, []).get(w)).push(i)));
  return { symbols, postings };
}

const NATIVE_RULES = {
  python: `id: fn
language: Python
rule: {kind: identifier, inside: {kind: function_definition, field: name}}`,
  cpp: `id: fn
language: Cpp
rule:
  any: [{kind: identifier}, {kind: field_identifier}, {kind: qualified_identifier}]
  inside: {kind: function_declarator, field: declarator, inside: {kind: function_definition, stopBy: {kind: function_definition}}}`,
};
const NATIVE_GLOBS = { python: ['*.py'], cpp: ['*.cc', '*.cpp', '*.cxx', '*.cu', '*.hpp'] };

/**
 * Python and C++ function definitions from the worktree. These are not registry symbols:
 * stableSymbolId stays null and the revision is the hash of the bytes read now. `.h` files are not parsed.
 */
export function extractNativeFunctionsV1(files, language, cwd = REPO_ROOT) {
  const exe = process.platform === 'win32'
    ? path.join(process.env.APPDATA ?? '', 'npm/node_modules/@ast-grep/cli/ast-grep.exe') : 'ast-grep';
  const revisions = new Map();
  const revisionOf = (ref) => {
    if (!revisions.has(ref)) revisions.set(ref, 'sha256:' + createHash('sha256').update(fs.readFileSync(path.join(cwd, ref))).digest('hex'));
    return revisions.get(ref);
  };
  const rows = [];
  for (let i = 0; i < files.length; i += 100) {
    const stdout = execFileSync(exe, ['scan', '--inline-rules', NATIVE_RULES[language], '--json=stream', ...files.slice(i, i + 100)],
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      const ref = m.file.replace(/\\/g, '/');
      rows.push({ stable_symbol_id: null, canonical_name: m.text.split('::').pop(), symbol_kind: 'function', language,
        created_from_source_ref: ref, created_from_source_revision: revisionOf(ref), line: m.range.start.line + 1 });
    }
  }
  return rows;
}

function nativeFiles(language) {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', ...NATIVE_GLOBS[language]],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split('\n')
    .filter((f) => f && !/(^|\/)(node_modules|build[^/]*|archive|\.tmp|\.venv[^/]*)\//.test(f) && fs.existsSync(path.join(REPO_ROOT, f)));
}

function openTasks() {
  const tasks = [];
  for (const root of ['openspec/changes', 'sveltekit-frontend/openspec/changes']) {
    const dir = path.join(REPO_ROOT, root);
    if (!fs.existsSync(dir)) continue;
    for (const change of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, change, 'tasks.md');
      if (change === 'archive' || !fs.existsSync(file)) continue;
      fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        const m = /^\s*- \[ \]\s+(.*)$/.exec(line);
        if (!m) return;
        const domains = Object.keys(DOMAINS).filter((d) => DOMAINS[d].test(m[1]));
        if (domains.length) tasks.push({ change, taskRef: `${root}/${change}/tasks.md`, line: i + 1, text: m[1], domains });
      });
    }
  }
  return tasks;
}

async function main() {
  const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
  const top = Math.max(1, Number(arg('top', 5)) || 5);
  const out = path.resolve(REPO_ROOT, arg('out', '.tmp/atlas/task-function-candidates-v1.jsonl'));

  const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
    connectionTimeoutMillis: 5000, statement_timeout: 60000 });
  await client.connect();
  let rows;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    rows = (await client.query(
      `SELECT stable_symbol_id, canonical_name, symbol_kind, language, created_from_source_ref, created_from_source_revision
       FROM atlas_symbol_registry WHERE status = 'active' AND symbol_kind IN ('function','method')`)).rows;
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }

  const nativeCounts = {};
  for (const language of Object.keys(NATIVE_RULES)) {
    const found = extractNativeFunctionsV1(nativeFiles(language), language);
    nativeCounts[language] = found.length;
    for (const row of found) rows.push(row);
  }
  const index = buildIndex(rows);
  const exists = new Map();
  const onDisk = (ref) => {
    if (!exists.has(ref)) exists.set(ref, fs.existsSync(path.join(REPO_ROOT, ref)));
    return exists.get(ref);
  };
  const tasks = openTasks();
  const tuples = [];
  const perDomain = Object.fromEntries(Object.keys(DOMAINS).map((d) => [d, { tasks: 0, withCandidate: 0, exact: 0 }]));
  for (const task of tasks) {
    const ranked = rankFunctionsV1(task.text, index, top);
    for (const d of task.domains) {
      perDomain[d].tasks++;
      if (ranked.length) perDomain[d].withCandidate++;
      if (ranked.some((r) => r.evidence === 'EXACT_IDENTIFIER')) perDomain[d].exact++;
    }
    const gpu = /\bgpu\b|\bcuda\b|\brtx\b|cuvs|cugraph/i.test(task.text);
    const cpu = /\bcpu\b|\bsimd\b|avx/i.test(task.text);
    ranked.forEach((r, i) => tuples.push({
      schema: 'atlas.task-function-candidate.v1',
      taskKey: createHash('sha256').update(`${task.taskRef}\n${task.text}`).digest('hex'),
      taskRef: task.taskRef,
      taskLine: task.line,
      taskText: task.text,
      domains: task.domains,
      executorHint: gpu && cpu ? 'both' : gpu ? 'gpu' : cpu ? 'cpu' : null,
      predicate: 'candidate_function',
      rank: i + 1,
      stableSymbolId: r.symbol.stable_symbol_id,
      symbolName: r.symbol.canonical_name,
      language: r.symbol.language,
      sourceRef: r.symbol.created_from_source_ref,
      symbolOrigin: r.symbol.stable_symbol_id ? 'registry' : 'worktree-parse',
      registrySourceRevision: r.symbol.stable_symbol_id ? r.symbol.created_from_source_revision : null,
      parsedSourceRevision: r.symbol.stable_symbol_id ? null : r.symbol.created_from_source_revision,
      startLine: r.symbol.line ?? null,
      fileOnDisk: onDisk(r.symbol.created_from_source_ref),
      evidence: r.evidence,
      matchedWords: r.matched,
      score: r.score,
      status: 'PROPOSAL_ONLY',
      reviewed: null,
      canonicalAuthority: false,
    }));
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, tuples.map((t) => JSON.stringify(t)).join('\n') + '\n');
  console.log(JSON.stringify({
    openDomainTasks: tasks.length,
    functionsSearched: index.symbols.length,
    nativeFunctionsParsed: nativeCounts,
    tuplesByOrigin: tuples.reduce((a, t) => ({ ...a, [t.symbolOrigin === 'registry' ? 'registry' : t.language]:
      (a[t.symbolOrigin === 'registry' ? 'registry' : t.language] ?? 0) + 1 }), {}),
    tuples: tuples.length,
    exactIdentifierTuples: tuples.filter((t) => t.evidence === 'EXACT_IDENTIFIER').length,
    fileMissing: tuples.filter((t) => !t.fileOnDisk).length,
    perDomain,
    out: path.relative(REPO_ROOT, out),
  }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
