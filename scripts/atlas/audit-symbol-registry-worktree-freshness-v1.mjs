#!/usr/bin/env node
/**
 * FG-PASS-1 (openspec/changes/parent-atlas-document-governance-master-index/tasks.md):
 * read-only freshness census of the existing symbol registry (atlas_symbol_versions)
 * against the current worktree bytes. It does not extract, nominate or write symbols.
 *
 * Per registered source_ref: hash the current file bytes (sha256 over exact bytes,
 * BOM included) and compare with the stored source_revision. Namespace is never
 * guessed: a `src/...` ref is checked at the repo root and under sveltekit-frontend/,
 * and is CURRENT only if exactly one candidate's bytes match.
 *
 * Writes only a JSON report under .tmp/review/ (exclusive create). No DB writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'atlas.symbol-registry-worktree-freshness.v1';
export const CODE_EXT = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx|svelte|py|go|rs)$/i;

/** Candidate on-disk paths for a stored source_ref (repo-relative, forward slashes). */
export function candidatePaths(sourceRef) {
  const ref = String(sourceRef).replaceAll('\\', '/');
  const out = [ref];
  if (!ref.startsWith('sveltekit-frontend/')) out.push(`sveltekit-frontend/${ref}`);
  return out;
}

/**
 * Classify one registered file.
 * @param {{revision: string, maxByteEnd: number, candidates: {path: string, exists: boolean, revision?: string, byteLength?: number}[]}} input
 */
export function classifyRegisteredFile({ revision, maxByteEnd, candidates }) {
  const existing = candidates.filter((c) => c.exists);
  if (existing.length === 0) return { status: 'MISSING_FILE', resolvedPath: null };
  const matches = existing.filter((c) => c.revision === revision);
  if (matches.length > 1) return { status: 'AMBIGUOUS_NAMESPACE', resolvedPath: null };
  if (matches.length === 1) {
    const m = matches[0];
    if (Number.isFinite(maxByteEnd) && maxByteEnd > m.byteLength) {
      return { status: 'SPAN_OUT_OF_RANGE', resolvedPath: m.path };
    }
    return { status: 'CURRENT', resolvedPath: m.path };
  }
  if (existing.length > 1) return { status: 'AMBIGUOUS_STALE', resolvedPath: null };
  return { status: 'STALE', resolvedPath: existing[0].path };
}

const sha256File = (abs) => {
  const bytes = fs.readFileSync(abs);
  return { revision: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`, byteLength: bytes.length };
};

async function main() {
  const { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } = await import('./connection-config.mjs');
  const pg = (await import('pg')).default;
  const argValue = (name) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const scratch = path.resolve(REPO_ROOT, '.tmp', 'review');
  const outPath = path.resolve(REPO_ROOT, argValue('--output') ?? `.tmp/review/symbol-registry-worktree-freshness-v1-${stamp}.json`);
  if (!outPath.startsWith(scratch + path.sep)) throw new Error('OUTPUT_MUST_REMAIN_UNDER_TMP_REVIEW');

  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, statement_timeout: 120000 });
  let fingerprint, rows, registryOnly;
  try {
    fingerprint = (await pool.query(`SELECT current_database() AS database, version() AS version, inet_server_port() AS server_port`)).rows[0];
    rows = (await pool.query(`
      SELECT source_ref, source_revision, count(*)::int AS versions, max(byte_end)::bigint AS max_byte_end,
             count(DISTINCT stable_symbol_id)::int AS symbols
      FROM atlas_symbol_versions GROUP BY source_ref, source_revision`)).rows;
    registryOnly = (await pool.query(`
      SELECT count(*)::int AS symbols, count(DISTINCT r.created_from_source_ref)::int AS files
      FROM atlas_symbol_registry r
      WHERE r.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM atlas_symbol_versions v WHERE v.stable_symbol_id = r.stable_symbol_id)`)).rows[0];
  } finally {
    await pool.end();
  }

  const hashCache = new Map();
  const probe = (rel) => {
    if (hashCache.has(rel)) return hashCache.get(rel);
    const abs = path.join(REPO_ROOT, rel);
    let result = { path: rel, exists: false };
    try {
      if (fs.statSync(abs).isFile()) result = { path: rel, exists: true, ...sha256File(abs) };
    } catch { /* missing */ }
    hashCache.set(rel, result);
    return result;
  };

  const counts = {};
  const symbolCounts = {};
  const samples = {};
  const registeredPaths = new Set();
  const perFile = [];
  for (const row of rows) {
    const candidates = candidatePaths(row.source_ref).map(probe);
    const { status, resolvedPath } = classifyRegisteredFile({
      revision: row.source_revision,
      maxByteEnd: Number(row.max_byte_end),
      candidates,
    });
    counts[status] = (counts[status] ?? 0) + 1;
    symbolCounts[status] = (symbolCounts[status] ?? 0) + row.symbols;
    (samples[status] ??= []).length < 5 && samples[status].push(row.source_ref);
    for (const c of candidates) if (c.exists) registeredPaths.add(c.path);
    perFile.push({ sourceRef: row.source_ref, storedRevision: row.source_revision, status, resolvedPath, symbols: row.symbols });
  }

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, maxBuffer: 256 * 1024 * 1024 })
    .toString('utf8').split('\0').filter((f) => f && CODE_EXT.test(f));
  const unregistered = tracked.filter((f) => !registeredPaths.has(f));
  const unregisteredByTop = {};
  for (const f of unregistered) {
    const top = f.split('/')[0];
    unregisteredByTop[top] = (unregisteredByTop[top] ?? 0) + 1;
  }

  const report = {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    readOnly: true,
    writesPerformed: { database: false, files: [path.relative(REPO_ROOT, outPath).replaceAll('\\', '/')] },
    database: fingerprint,
    registeredFiles: rows.length,
    registeredSymbolsWithVersions: rows.reduce((n, r) => n + r.symbols, 0),
    activeRegistrySymbolsWithoutVersions: registryOnly,
    fileStatusCounts: counts,
    symbolStatusCounts: symbolCounts,
    statusSamples: samples,
    trackedCodeFiles: tracked.length,
    trackedCodeFilesUnregistered: unregistered.length,
    unregisteredByTopDirectory: Object.fromEntries(Object.entries(unregisteredByTop).sort((a, b) => b[1] - a[1])),
    notes: [
      'CURRENT = stored source_revision equals sha256 of current worktree bytes at exactly one candidate path.',
      'Worktree bytes are not an admitted workspace snapshot; CURRENT is byte identity, not source authority.',
      'Unregistered = tracked code file with no registry version under either namespace form.',
    ],
    perFile,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  const { perFile: _omit, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack ?? err);
    process.exit(1);
  });
}
