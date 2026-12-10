#!/usr/bin/env node

/**
 * Read-only, manifest-scoped census of EG2 candidate chunk and source-binding revisions.
 * Reports revision distributions only; it does not admit a workspace or authorize writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { parseManifestV1 } from './lib/eg2-reembed-batch-v1.mjs';

const require = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend', 'package.json'));
const { Client } = require('pg');
const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=') || true];
}));
for (const key of args.keys()) {
  if (!['manifest', 'manifest-sha256', 'output'].includes(key)) throw new Error(`UNSUPPORTED_ARGUMENT:${key}`);
}
const manifestArg = args.get('manifest');
const expectedSha = String(args.get('manifest-sha256') ?? '').replace(/^sha256:/i, '');
if (typeof manifestArg !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha)) {
  throw new Error('PINNED_MANIFEST_AND_SHA256_REQUIRED');
}
const manifestPath = path.resolve(REPO_ROOT, manifestArg);
const manifestBytes = fs.readFileSync(manifestPath);
const manifest = parseManifestV1(manifestBytes, { expectedSha256: expectedSha, limit: 1_000_000 });
const outputArg = String(args.get('output') ?? '.tmp/review/eg2-manifest-binding-revisions-v1.json');
const outputPath = path.resolve(REPO_ROOT, outputArg);
const relativeOutput = path.relative(REPO_ROOT, outputPath);
if (relativeOutput.startsWith('..') || path.isAbsolute(relativeOutput) || !relativeOutput.replaceAll('\\', '/').startsWith('.tmp/review/')) {
  throw new Error('REPORT_PATH_MUST_BE_UNDER_TMP_REVIEW');
}

const client = new Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  query_timeout: 35000,
  application_name: 'atlas-eg2-manifest-binding-revision-audit-v1',
});
const pathCounts = new Map();
const workspaceCounts = new Map();
const sourceCounts = new Map();
const exactBindingWorkspaceCounts = new Map();
const exactBindingPairCounts = new Map();
const counters = {
  manifestRows: manifest.entries.length,
  rowsPresent: 0,
  exactRelativePathAndChunkHash: 0,
  withSourceRef: 0,
  sha256SourceRevision: 0,
  sha256WorkspaceRevision: 0,
  incidentRevisionRows: 0,
  exactSourceBindings: 0,
  rowsWithBindingAcrossAnyWorkspace: 0,
  rowsWithBindingMatchingChunkWorkspaceRevision: 0,
  ambiguousBindingRows: 0,
};
const add = (map, key) => map.set(key ?? '<null>', (map.get(key ?? '<null>') ?? 0) + 1);
const INCIDENT_REVISION = 'sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc';

try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const tx = await client.query("SELECT current_setting('transaction_read_only') AS read_only, version() AS version");
  if (tx.rows[0]?.read_only !== 'on') throw new Error('READ_ONLY_TRANSACTION_NOT_CONFIRMED');

  for (let offset = 0; offset < manifest.entries.length; offset += 500) {
    const entries = manifest.entries.slice(offset, offset + 500);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const result = await client.query(`
      SELECT i.id::text AS id, i.relative_path, i.content_hash,
             i.source_ref, i.source_revision, i.workspace_revision, i.file_content_hash,
             b.workspace_revision AS binding_workspace_revision
        FROM public.codebase_chunk_index i
        LEFT JOIN public.atlas_workspace_source_bindings b
          ON b.repo_id = 'deeds-web-app'
         AND b.canonical_source_ref = i.source_ref
         AND b.source_revision = i.source_revision
         AND b.content_digest = i.file_content_hash
         AND b.binding_checksum ~ '^[0-9a-f]{64}$'
       WHERE i.id = ANY($1::uuid[])
       ORDER BY i.id, b.workspace_revision
    `, [entries.map((entry) => entry.id)]);
    const grouped = new Map();
    for (const row of result.rows) {
      const entry = byId.get(row.id);
      if (!entry) continue;
      let item = grouped.get(row.id);
      if (!item) {
        item = { row, bindingRevisions: new Set() };
        grouped.set(row.id, item);
      }
      if (row.binding_workspace_revision) item.bindingRevisions.add(String(row.binding_workspace_revision));
    }
    for (const [id, { row, bindingRevisions }] of grouped) {
      const entry = byId.get(id);
      counters.rowsPresent += 1;
      if (row.relative_path === entry.relativePath && row.content_hash === entry.chunkContentHash) counters.exactRelativePathAndChunkHash += 1;
      if (row.source_ref) counters.withSourceRef += 1;
      if (/^sha256:[a-f0-9]{64}$/i.test(row.source_revision ?? '')) counters.sha256SourceRevision += 1;
      if (/^sha256:[a-f0-9]{64}$/i.test(row.workspace_revision ?? '')) counters.sha256WorkspaceRevision += 1;
      if (row.workspace_revision === INCIDENT_REVISION) counters.incidentRevisionRows += 1;
      add(pathCounts, row.relative_path);
      add(workspaceCounts, row.workspace_revision);
      add(sourceCounts, row.source_revision);
      if (bindingRevisions.size > 0) counters.rowsWithBindingAcrossAnyWorkspace += 1;
      if (bindingRevisions.size > 1) counters.ambiguousBindingRows += 1;
      if (bindingRevisions.has(String(row.workspace_revision ?? ''))) counters.rowsWithBindingMatchingChunkWorkspaceRevision += 1;
      if (bindingRevisions.size > 0) counters.exactSourceBindings += bindingRevisions.size;
      for (const revision of bindingRevisions) {
        add(exactBindingWorkspaceCounts, revision);
        add(exactBindingPairCounts, `${row.workspace_revision ?? '<null>'} -> ${revision}`);
      }
    }
  }
  await client.query('COMMIT');
} catch (error) {
  try { await client.query('ROLLBACK'); } catch { /* preserve primary failure */ }
  throw error;
} finally {
  await client.end();
}

const toRows = (map) => [...map.entries()].map(([revision, rows]) => ({ revision, rows })).sort((a, b) => b.rows - a.rows || a.revision.localeCompare(b.revision));
const report = {
  schema: 'atlas.eg2-manifest-binding-revisions.v1',
  generatedAt: new Date().toISOString(),
  mode: 'READ_ONLY_REPEATABLE_READ',
  manifestPath: path.relative(REPO_ROOT, manifestPath).replaceAll('\\', '/'),
  manifestSha256: `sha256:${manifest.manifestSha256}`,
  canonicalAuthority: false,
  workspaceAdmission: false,
  writeAuthorization: false,
  writesPerformed: false,
  embeddingsPerformed: false,
  counters,
  chunkRowsByRelativePath: toRows(pathCounts),
  chunkRowsByWorkspaceRevision: toRows(workspaceCounts),
  chunkRowsBySourceRevision: toRows(sourceCounts),
  exactBindingsByBindingWorkspaceRevision: toRows(exactBindingWorkspaceCounts),
  exactBindingPairsChunkWorkspaceToBindingWorkspace: toRows(exactBindingPairCounts),
  nextGate: 'RECONCILE_CURRENT_SOURCE_AUTHORITY_WITHOUT_REUSING_HISTORICAL_ADMISSION_AS_AUTHORITY',
};
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({
  schema: report.schema,
  manifestRows: counters.manifestRows,
  rowsPresent: counters.rowsPresent,
  exactRelativePathAndChunkHash: counters.exactRelativePathAndChunkHash,
  rowsWithBindingAcrossAnyWorkspace: counters.rowsWithBindingAcrossAnyWorkspace,
  rowsWithBindingMatchingChunkWorkspaceRevision: counters.rowsWithBindingMatchingChunkWorkspaceRevision,
  ambiguousBindingRows: counters.ambiguousBindingRows,
  workspaceRevisionTop: report.chunkRowsByWorkspaceRevision.slice(0, 8),
  bindingWorkspaceRevisionTop: report.exactBindingsByBindingWorkspaceRevision.slice(0, 8),
  reportPath: path.relative(REPO_ROOT, outputPath).replaceAll('\\', '/'),
  writesPerformed: false,
}, null, 2));
