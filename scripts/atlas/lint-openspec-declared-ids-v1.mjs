#!/usr/bin/env node
/**
 * Read-only OpenSpec declared_id uniqueness lint (v1).
 *
 * Detects same-file duplicate checkbox declared_ids inside `openspec/changes/**\/tasks.md`.
 * Zero writes. Supports ratchet mode via `--baseline <audit.json>` so new duplicates fail CI
 * while the known historical pairs remain tracked in duplicate-declared-id-audit.json.
 *
 * Usage:
 *   node scripts/atlas/lint-openspec-declared-ids-v1.mjs [--json] [--strict] [--baseline <path>] [--root <dir>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DECLARED_ID_RE =
  /^\s*-\s*\[[ xX]\]\s*(?:\*\*)?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+|\d+(?:\.\d+)+)\b/;

export function scanTasksMarkdownForDuplicates(relativePath, content) {
  const normalized = relativePath.replace(/\\/g, '/');
  const changeMatch = normalized.match(/openspec\/changes\/([^/]+)\/tasks\.md$/);
  const changeId = changeMatch ? changeMatch[1] : normalized;
  const byId = new Map();
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = (lines[i] ?? '').match(DECLARED_ID_RE);
    if (!m) continue;
    const declaredId = m[1];
    const list = byId.get(declaredId) ?? [];
    list.push(i + 1);
    byId.set(declaredId, list);
  }
  const duplicates = [];
  for (const [declaredId, lineNumbers] of byId.entries()) {
    if (lineNumbers.length > 1) {
      duplicates.push({
        file: normalized,
        change_id: changeId,
        declared_id: declaredId,
        count: lineNumbers.length,
        lines: lineNumbers,
      });
    }
  }
  return duplicates.sort((a, b) => a.declared_id.localeCompare(b.declared_id));
}

function findTasksFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'archive') continue;
      findTasksFiles(full, out);
    } else if (entry.name === 'tasks.md') {
      out.push(full);
    }
  }
  return out;
}

export function loadBaselineKeys(baselinePath) {
  if (!baselinePath || !fs.existsSync(baselinePath)) return new Set();
  const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const keys = new Set();
  for (const pair of parsed.pairs ?? []) {
    const c = pair.change_id ?? pair.changeId;
    const d = pair.declared_id ?? pair.declaredId;
    if (c && d) keys.add(`${c}::${d}`);
  }
  return keys;
}

export function runLint({ rootDir = process.cwd(), baselinePath = null, strict = false } = {}) {
  const changesDir = path.join(rootDir, 'openspec', 'changes');
  const files = findTasksFiles(changesDir).sort();
  const allDuplicates = [];
  for (const full of files) {
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    allDuplicates.push(...scanTasksMarkdownForDuplicates(rel, fs.readFileSync(full, 'utf8')));
  }

  const baselineKeys = strict ? new Set() : loadBaselineKeys(baselinePath);
  const newDuplicates = allDuplicates.filter((d) => !baselineKeys.has(`${d.change_id}::${d.declared_id}`));
  const currentKeys = new Set(allDuplicates.map((d) => `${d.change_id}::${d.declared_id}`));
  const resolvedBaselineCount = [...baselineKeys].filter((k) => !currentKeys.has(k)).length;

  return {
    schema: 'atlas.declared-id-uniqueness-lint.v1',
    readOnly: true,
    scannedFiles: files.length,
    totalDuplicatePairs: allDuplicates.length,
    baselinePairs: baselineKeys.size,
    newDuplicatePairs: newDuplicates.length,
    resolvedBaselinePairs: resolvedBaselineCount,
    newDuplicates,
    allDuplicates,
    ok: strict ? allDuplicates.length === 0 : newDuplicates.length === 0,
  };
}

function parseArgs(argv) {
  const opts = { json: false, strict: false, rootDir: process.cwd(), baselinePath: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--root' && argv[i + 1]) opts.rootDir = path.resolve(argv[++i]);
    else if (arg === '--baseline' && argv[i + 1]) opts.baselinePath = path.resolve(argv[++i]);
  }
  if (!opts.strict && !opts.baselinePath) {
    const defaultBaseline = path.join(opts.rootDir, '.tmp/atlas/wave53-som-v2-loader-dryrun-v1/duplicate-declared-id-audit.json');
    if (fs.existsSync(defaultBaseline)) opts.baselinePath = defaultBaseline;
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const result = runLint(opts);
  if (opts.json) {
    console.log(JSON.stringify({ ...result, allDuplicates: undefined }, null, 2));
  } else {
    console.log(
      `declared_id lint: scanned=${result.scannedFiles} files, totalDupPairs=${result.totalDuplicatePairs}, baseline=${result.baselinePairs}, new=${result.newDuplicatePairs}, resolved=${result.resolvedBaselinePairs}`
    );
    for (const d of result.newDuplicates.slice(0, 25)) {
      console.log(`  NEW DUP ${d.change_id}::${d.declared_id} (${d.file} lines ${d.lines.join(',')})`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}
