#!/usr/bin/env node
/**
 * Dry-run smoke test for the daily Graphify embedding alignment chain.
 *
 * Usage: node scripts/atlas/test-graphify-embedding-alignment.mjs --workspace-revision=sha256:<64 hex>
 * The revision must be the admitted one and is never inferred. Reports not rewritten by this run fail.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT } from './connection-config.mjs';

export const REPORT_PATHS = Object.freeze({
  canonical: 'docs/reports/graphify-file-embedding-backfill-v3.json',
  rff: 'docs/reports/graphify-rff-embedding-backfill-v1.json',
  content: 'docs/reports/test-graphify-content-projection.json',
  signature: 'docs/reports/test-graphify-signature-projection.json',
  alignment: 'docs/reports/graphify-daily-feature-alignment-v1.json',
  lexical: 'docs/reports/test-graphify-lexical-owner.json',
});

export function buildChecks(workspaceRevision) {
  return [
    ['canonical embedding plan', 'backfill-graphify-file-embeddings-768.mjs', ['--limit=4', '--since-hours=24', `--workspace-revision=${workspaceRevision}`, `--out=${REPORT_PATHS.canonical}`]],
    ['signature RFF plan', 'backfill-graphify-rff-embeddings-768.mjs', ['--signature-only', '--limit=4', '--since-hours=24']],
    ['content Qdrant projection plan', 'project-graphify-embeddings-qdrant.mjs', ['--vector-name=content', '--limit=4', '--since-hours=24', `--out=${REPORT_PATHS.content}`]],
    ['signature Qdrant projection plan', 'project-graphify-embeddings-qdrant.mjs', ['--vector-name=signature', '--limit=4', '--since-hours=24', `--out=${REPORT_PATHS.signature}`]],
    ['feature alignment receipt', 'build-graphify-daily-feature-alignment.mjs', ['--limit=16', '--since-hours=24']],
    ['lexical owner receipt', 'audit-graphify-lexical-owner.mjs', [`--out=${REPORT_PATHS.lexical}`]],
  ];
}

export function parseWorkspaceRevision(argv) {
  const value = argv.find((arg) => arg.startsWith('--workspace-revision='))?.slice('--workspace-revision='.length) ?? '';
  if (!/^sha256:[a-f0-9]{64}$/.test(value)) throw new Error('ALIGNMENT_REQUIRES_ADMITTED_WORKSPACE_REVISION');
  return value;
}

/** Pure evaluation. `reports` holds { data, mtimeMs } or null per REPORT_PATHS key. */
export function evaluateReports(reports, { workspaceRevision, startedAtMs }) {
  const failures = [];
  const read = (key) => {
    const report = reports[key];
    if (!report) { failures.push(`${REPORT_PATHS[key]}: report missing or invalid`); return null; }
    if (report.mtimeMs < startedAtMs) { failures.push(`${REPORT_PATHS[key]}: stale report, not written by this run`); return null; }
    return report.data;
  };
  const canonical = read('canonical');
  if (canonical) {
    if (!['DRY_RUN_CANONICAL_LINEAGE_READY', 'DRY_RUN_CANONICAL_LINEAGE_EMPTY'].includes(canonical.status)) failures.push(`canonical plan status: ${canonical.status}`);
    if (canonical.apply !== false) failures.push('canonical plan is not a dry run');
    if (canonical.scope?.workspaceRevision !== workspaceRevision) failures.push(`canonical plan workspace revision: ${canonical.scope?.workspaceRevision ?? 'missing'}`);
    // The producer owns content_embedding halfvec(768); the retired v1 report described content_embedding_768.
    if (canonical.scope?.declaredType !== 'halfvec(768)') failures.push(`canonical vector type: ${canonical.scope?.declaredType ?? 'missing'}`);
  }
  const rff = read('rff');
  if (rff && !['DRY_RUN', 'BLOCKED_DIMENSION_CONTRACT'].includes(rff.status)) failures.push(`RFF plan status: ${rff.status}`);
  for (const [key, column] of [['content', 'content_embedding_768'], ['signature', 'signature_embedding']]) {
    const projection = read(key);
    if (!projection) continue;
    if (projection.qdrant?.vectorName !== key) failures.push(`${key} projection vector name mismatch`);
    if (projection.sourceColumn !== column) failures.push(`${key} projection source column mismatch`);
    if (!projection.qdrant?.projectionRevision) failures.push(`${key} projection revision missing`);
    if (key === 'content' && !projection.payloadFields?.includes('canonical_id')) failures.push('content canonical payload field missing');
  }
  const alignment = read('alignment');
  if (alignment) {
    if (alignment.readOnly !== true) failures.push('alignment receipt is not read-only');
    for (const lane of ['semantic_768', 'bm25', 'ast', 'error_embedding', 'signature_embedding', 'pagerank', 'feature_pagerank', 'centroid', 'latent_64', 'qdrant']) {
      if (!alignment.coverage?.[lane]) failures.push(`alignment lane missing: ${lane}`);
    }
  }
  const lexical = read('lexical');
  if (lexical) {
    if (lexical.readOnly !== true) failures.push('lexical owner receipt is not read-only');
    if (lexical.owner !== 'POSTGRES_FTS_TSVECTOR_TS_RANK_CD') failures.push(`lexical owner mismatch: ${lexical.owner ?? 'missing'}`);
  }
  return failures;
}

function loadReport(relativePath) {
  const absolutePath = path.join(REPO_ROOT, relativePath);
  try {
    return { data: JSON.parse(fs.readFileSync(absolutePath, 'utf8')), mtimeMs: fs.statSync(absolutePath).mtimeMs };
  } catch { return null; }
}

function main() {
  const workspaceRevision = parseWorkspaceRevision(process.argv.slice(2));
  const startedAtMs = Date.now();
  const checks = buildChecks(workspaceRevision);
  const failures = [];
  for (const [label, script, args] of checks) {
    const result = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts/atlas', script), ...args], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (result.status !== 0) failures.push(`${label}: process exit ${result.status}: ${(result.stderr || result.stdout || '').slice(-300)}`);
  }
  const reports = Object.fromEntries(Object.entries(REPORT_PATHS).map(([key, relativePath]) => [key, loadReport(relativePath)]));
  failures.push(...evaluateReports(reports, { workspaceRevision, startedAtMs }));
  if (failures.length) {
    console.error(JSON.stringify({ status: 'FAIL', workspaceRevision, failures }, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify({ status: 'PASS', workspaceRevision, checks: checks.map(([label]) => label), canonicalPlan: { status: reports.canonical.data.status, selected: reports.canonical.data.selected }, dryRunOnly: true }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', failures: [error.message] }, null, 2));
    process.exit(1);
  }
}
