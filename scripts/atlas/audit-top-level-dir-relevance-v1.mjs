#!/usr/bin/env node
// Read-only relevance comparison for top-level folders that are archive candidates.
// Signals per folder:
//   - git: tracked files, last commit date
//   - references from OTHER tracked files, split into live (docs/code), config, and receipts
//   - AST registry (graphify_symbols via legal-ai-postgres, read-only): how many of the folder's
//     functions/classes are exact AST duplicates of live code, same-name-different-body, or unique
// Writes docs/reports/top-level-dir-relevance-v1.{json,md} (pass --out-dir to change). No DB or file writes otherwise.
// The AST registry spans several workspace revisions: treat it as a relevance hint, not current truth.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LIVE_TOPS = ['sveltekit-frontend', 'scripts', 'packages', 'python', 'services'];
const KEEP_TOPS = new Set([...LIVE_TOPS, 'docs', 'openspec', 'legal', 'next_steps', 'memory', '.claude', '.okf', 'drizzle',
  'docker', 'proto', 'crates', 'simd-bridge', 'models', 'tests', 'fixtures', 'frozen_corpus', 'datasets', 'colab_atlas_gpu_analysis',
  '.github', '.vscode', '.opencode', '.codex', '.agents', '.planning', '.archive', 'archive', 'openwiki', 'native', 'llm',
  'reports', 'configs', 'infra', 'sidecars', 'skills', 'claude-mem', 'turbovec', 'granite-docling-258M', 'deeds_labs', 'atlas-native-core']);

const outDir = (process.argv.find((a) => a.startsWith('--out-dir=')) ?? '--out-dir=docs/reports').split('=')[1];
const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });

const tops = git(['ls-tree', '-d', '--name-only', 'HEAD']).split('\n').filter(Boolean);
const candidates = tops.filter((t) => !KEEP_TOPS.has(t));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One git grep pass for every candidate name used as a path segment.
const pattern = `(^|[^A-Za-z0-9_./-])(${candidates.map(esc).join('|')})/`;
let hits = '';
try { hits = git(['grep', '-oE', pattern, '--', '.']); } catch (e) { hits = e.stdout ?? ''; }

const isReceipt = (f) => /^docs\/reports\/|\/archive\/|\.(json|ndjson|jsonl|html)$/.test(f);
const isConfig = (f) => /(^|\/)(package\.json|tsconfig[^/]*\.json|vite\.config\.[jt]s|docker-compose[^/]*)$|^\.vscode\/|^\.github\/|\.code-workspace$/.test(f);
const refs = Object.fromEntries(candidates.map((c) => [c, { live: new Set(), config: new Set(), receipt: new Set() }]));
for (const line of hits.split('\n')) {
  const i = line.indexOf(':');
  if (i < 0) continue;
  const file = line.slice(0, i);
  const m = line.slice(i + 1).match(new RegExp(pattern));
  if (!m) continue;
  const name = m[2];
  if (file.startsWith(`${name}/`)) continue; // self-reference
  const bucket = isConfig(file) ? 'config' : isReceipt(file) ? 'receipt' : 'live';
  refs[name][bucket].add(file);
}

// AST registry comparison (read-only transaction).
const sql = `SET default_transaction_read_only=on;
WITH s AS (SELECT split_part(f.source_ref,'/',1) top, s.qualified_name q, s.ast_fingerprint fp
  FROM graphify_symbols s JOIN graphify_files f USING (file_id)
  WHERE s.symbol_kind ILIKE ANY (ARRAY['%function%','%method%','%class%'])),
live AS (SELECT DISTINCT fp, q FROM s WHERE top IN (${LIVE_TOPS.map((t) => `'${t}'`).join(',')}))
SELECT top, count(*),
  count(*) FILTER (WHERE fp IN (SELECT fp FROM live WHERE fp IS NOT NULL)),
  count(*) FILTER (WHERE (fp IS NULL OR fp NOT IN (SELECT fp FROM live WHERE fp IS NOT NULL)) AND q IN (SELECT q FROM live)),
  count(*) FILTER (WHERE q NOT IN (SELECT q FROM live) AND (fp IS NULL OR fp NOT IN (SELECT fp FROM live WHERE fp IS NOT NULL)))
FROM s GROUP BY top;`;
const ast = {};
let astError = null;
try {
  const out = execFileSync('docker', ['exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-At', '-F|'],
    { input: sql, encoding: 'utf8' });
  for (const row of out.split('\n')) {
    const [top, fns, same, diff, uniq] = row.split('|');
    if (uniq !== undefined) ast[top] = { fns: +fns, sameAst: +same, sameNameDiffBody: +diff, unique: +uniq };
  }
} catch (e) { astError = String(e.message).split('\n')[0]; }

const rows = candidates.map((dir) => {
  const files = git(['ls-files', dir]).split('\n').filter(Boolean).length;
  const last = git(['log', '-1', '--format=%cs', '--', dir]).trim();
  const r = refs[dir];
  const a = ast[dir] ?? { fns: 0, sameAst: 0, sameNameDiffBody: 0, unique: 0 };
  let verdict;
  if (r.config.size > 0) verdict = 'KEEP_WIRED';
  else if (a.unique > 0) verdict = 'REVIEW_UNIQUE_LOGIC';
  else if (a.sameNameDiffBody > 0) verdict = 'REVIEW_DIVERGED_COPY';
  else if (r.live.size > 0) verdict = 'ARCHIVE_AFTER_REF_UPDATE';
  else verdict = 'ARCHIVE_CANDIDATE';
  return { dir, files, lastCommit: last, refs: { live: r.live.size, config: r.config.size, receipt: r.receipt.size },
    liveRefFiles: [...r.live].slice(0, 8), configRefFiles: [...r.config], ast: a, verdict };
}).sort((x, y) => x.verdict.localeCompare(y.verdict) || y.files - x.files);

const report = { schema: 'top-level-dir-relevance-v1', generatedAt: new Date().toISOString(),
  head: git(['rev-parse', 'HEAD']).trim(), liveTops: LIVE_TOPS, astError,
  astNote: 'graphify_symbols spans several workspace revisions; relevance hint only', writesPerformed: [`${outDir}/top-level-dir-relevance-v1.json`, `${outDir}/top-level-dir-relevance-v1.md`], rows };

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'top-level-dir-relevance-v1.json'), JSON.stringify(report, null, 2) + '\n');
const md = ['# Top-level folder relevance (v1)', '',
  `Generated ${report.generatedAt} at \`${report.head.slice(0, 11)}\`. Read-only. AST counts are a hint (multi-revision registry).`, '',
  '| Verdict | Folder | Files | Last commit | Live refs | Config refs | Receipt refs | Fns | Same AST | Diverged | Unique |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.verdict} | \`${r.dir}\` | ${r.files} | ${r.lastCommit} | ${r.refs.live} | ${r.refs.config} | ${r.refs.receipt} | ${r.ast.fns} | ${r.ast.sameAst} | ${r.ast.sameNameDiffBody} | ${r.ast.unique} |`),
  '', 'Verdicts: KEEP_WIRED = referenced by config; REVIEW_UNIQUE_LOGIC = has functions not found in live code (library candidate or real loss);',
  'REVIEW_DIVERGED_COPY = same names, different bodies; ARCHIVE_AFTER_REF_UPDATE = duplicate or no code, but live docs cite it;',
  'ARCHIVE_CANDIDATE = nothing cites it and nothing unique. Archive means move to .archive/ with a SHA-256 manifest, never delete.', ''].join('\n');
writeFileSync(join(outDir, 'top-level-dir-relevance-v1.md'), md);
console.log(md);
