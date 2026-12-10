#!/usr/bin/env node

/**
 * Read-only row-level intersection of a pinned EG2 manifest, current scratch
 * workspace snapshot, and historical source bindings. This script never admits
 * a workspace or authorizes/writes embeddings.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { parseManifestV1 } from './lib/eg2-reembed-batch-v1.mjs';

const require = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend', 'package.json'));
const { Client } = require('pg');
const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=') || true];
}));
for (const key of args.keys()) {
  if (!['manifest', 'manifest-sha256', 'snapshot', 'inventory-report', 'output'].includes(key)) throw new Error(`UNSUPPORTED_ARGUMENT:${key}`);
}
const manifestArg = args.get('manifest');
const expectedSha = String(args.get('manifest-sha256') ?? '').replace(/^sha256:/i, '');
const snapshotArg = args.get('snapshot');
if (typeof manifestArg !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha) || typeof snapshotArg !== 'string') {
  throw new Error('PINNED_MANIFEST_SHA256_AND_SNAPSHOT_REQUIRED');
}
const manifestPath = path.resolve(REPO_ROOT, manifestArg);
const manifestBytes = fs.readFileSync(manifestPath);
const manifest = parseManifestV1(manifestBytes, { expectedSha256: expectedSha, limit: 1_000_000 });
const snapshotPath = path.resolve(REPO_ROOT, snapshotArg);
const snapshotBytes = fs.readFileSync(snapshotPath);
const snapshot = JSON.parse(snapshotBytes.toString('utf8'));
if (snapshot.canonicalAuthority !== false || snapshot.datastoreWritesPerformed !== false || !Array.isArray(snapshot.sources)) {
  throw new Error('SCRATCH_READ_ONLY_SNAPSHOT_REQUIRED');
}
const { schema, snapshotRevision, workspaceRevision, status, canonicalAuthority, datastoreWritesPerformed, ...snapshotBody } = snapshot;
const computedSnapshotRevision = `sha256:${createHash('sha256').update(JSON.stringify(snapshotBody)).digest('hex')}`;
if (snapshot.snapshotRevision !== computedSnapshotRevision) throw new Error('SNAPSHOT_REVISION_MISMATCH');
if (snapshot.schema !== 'atlas.workspace-source-snapshot-capture.v1' || snapshot.workspaceRevision !== null
  || snapshot.status !== 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK') throw new Error('UNEXPECTED_SNAPSHOT_CONTRACT');
const inventoryReportPath = args.has('inventory-report')
  ? path.resolve(REPO_ROOT, String(args.get('inventory-report')))
  : null;
const inventoryReport = inventoryReportPath ? JSON.parse(fs.readFileSync(inventoryReportPath, 'utf8')) : null;
if (inventoryReport && (inventoryReport.schema !== 'atlas.eg2-inventory-alignment.v2'
  || !Array.isArray(inventoryReport.nonemptyWithoutCanonicalSemanticVector?.identityRows))) {
  throw new Error('INVENTORY_REPORT_IDENTITY_ROWS_REQUIRED');
}

const outputArg = String(args.get('output') ?? '.tmp/review/eg2-current-snapshot-intersection-v1.json');
const outputPath = path.resolve(REPO_ROOT, outputArg);
const relativeOutput = path.relative(REPO_ROOT, outputPath);
if (relativeOutput.startsWith('..') || path.isAbsolute(relativeOutput) || !relativeOutput.replaceAll('\\', '/').startsWith('.tmp/review/')) {
  throw new Error('REPORT_PATH_MUST_BE_UNDER_TMP_REVIEW');
}

const normalizeDigest = (value) => String(value ?? '').trim().replace(/^sha256:/i, '').toLowerCase();
const snapshotByPath = new Map();
for (const source of snapshot.sources) {
  for (const candidate of [source.sourceRef, source.repositoryRelativePath]) {
    if (!candidate) continue;
    const key = String(candidate).replaceAll('\\', '/').replace(/^\.\//, '');
    if (!snapshotByPath.has(key)) snapshotByPath.set(key, []);
    snapshotByPath.get(key).push(source);
  }
}

const client = new Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  query_timeout: 35000,
  application_name: 'atlas-eg2-current-snapshot-intersection-v1',
});
const counts = {
  manifestRows: manifest.entries.length,
  chunkRowsPresent: 0,
  manifestPathAndChunkHashMatch: 0,
  historicalExactBindingRows: 0,
  historicalPathOnlyRows: 0,
  exactBindingAtStoredWorkspaceRevisionRows: 0,
  exactBindingsAtStoredWorkspaceRevisionAmbiguousRows: 0,
  rowsWithoutSourceRevisionAndExactBinding: 0,
  rowsWithSourceRevisionWithoutExactBinding: 0,
  rowsWithSourceAndWorkspaceRevisionWithoutExactBinding: 0,
  rowsWithNullSourceRef: 0,
  rowsWithExactlyOneHistorical5dPathBinding: 0,
  rowsWithNoHistorical5dPathBinding: 0,
  rowsWithAmbiguousHistorical5dPathBindings: 0,
  rowsWithHistorical12caffPathBinding: 0,
  rowsWithAnyHistoricalPathBinding: 0,
  rowsWithValidHistoricalPathBinding: 0,
  bindingMatchesStoredWorkspaceRevision: 0,
  rowsWithMultipleHistoricalBindingWorkspaceRevisions: 0,
  rowsWithConflictingBindingIdentitiesWithinWorkspaceRevision: 0,
  currentSnapshotPathMatches: 0,
  currentSnapshotPathAndWholeFileDigestMatches: 0,
  currentSnapshotSourceRevisionMatches: 0,
  currentBytesButNoHistoricalExactBinding: 0,
  exactBindingButCurrentBytesDifferOrMissing: 0,
  missingSnapshotPath: 0,
  bareSrcRelativePathRows: 0,
  bareSrcSourceRefRows: 0,
};
const classifications = [];

try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const tx = await client.query("SELECT current_setting('transaction_read_only') AS read_only, version() AS version");
  if (tx.rows[0]?.read_only !== 'on') throw new Error('READ_ONLY_TRANSACTION_NOT_CONFIRMED');

  for (let offset = 0; offset < manifest.entries.length; offset += 500) {
    const entries = manifest.entries.slice(offset, offset + 500);
    const result = await client.query(`
      SELECT i.id::text AS id, i.relative_path, i.content_hash, i.source_ref,
             i.source_revision, i.workspace_revision, i.file_content_hash,
             coalesce(bindings.path_binding_count, 0)::int AS path_binding_count,
             coalesce(bindings.valid_path_binding_count, 0)::int AS valid_path_binding_count,
             coalesce(bindings.exact_binding_count, 0)::int AS exact_binding_count,
             coalesce(bindings.historical_5d_path_binding_count, 0)::int AS historical_5d_path_binding_count,
             coalesce(bindings.historical_12caff_path_binding_count, 0)::int AS historical_12caff_path_binding_count,
             coalesce(bindings.workspace_revisions, ARRAY[]::text[]) AS binding_workspace_revisions
             ,coalesce(bindings.binding_identity_count, 0)::int AS binding_identity_count
             ,coalesce(bindings.binding_workspace_count, 0)::int AS binding_workspace_count
        FROM public.codebase_chunk_index i
        LEFT JOIN LATERAL (
          SELECT count(*) AS path_binding_count,
                 count(*) FILTER (WHERE b.binding_checksum ~ '^[0-9a-f]{64}$') AS valid_path_binding_count,
                 count(*) FILTER (
                   WHERE b.canonical_source_ref = i.source_ref
                     AND b.source_revision = i.source_revision
                     AND b.workspace_revision = i.workspace_revision
                     AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) = lower(regexp_replace(i.file_content_hash, '^sha256:', '', 'i'))
                     AND lower(regexp_replace(b.source_revision, '^sha256:', '', 'i')) = lower(regexp_replace(b.content_digest, '^sha256:', '', 'i'))
                     AND b.binding_checksum ~ '^[0-9a-f]{64}$'
                 ) AS exact_binding_count,
                 count(*) FILTER (
                   WHERE b.workspace_revision = 'sha256:5d9e6bc6741e5ce2b4bd73f8487557e7e7a7a8fd9382f291fa1170240e57f7f3'
                     AND b.binding_checksum ~ '^[0-9a-f]{64}$'
                 ) AS historical_5d_path_binding_count,
                 count(*) FILTER (
                   WHERE b.workspace_revision = 'sha256:12caff5567c1594d479fdefbab4936e8846cbedd9234936ca8a411a1b0a92ecd'
                     AND b.binding_checksum ~ '^[0-9a-f]{64}$'
                 ) AS historical_12caff_path_binding_count,
                 array_agg(DISTINCT b.workspace_revision ORDER BY b.workspace_revision)
                   FILTER (WHERE b.binding_checksum ~ '^[0-9a-f]{64}$') AS workspace_revisions,
                 count(DISTINCT (b.workspace_revision, b.source_revision,
                   lower(regexp_replace(b.content_digest, '^sha256:', '', 'i'))))
                   FILTER (WHERE b.binding_checksum ~ '^[0-9a-f]{64}$') AS binding_identity_count,
                 count(DISTINCT b.workspace_revision)
                   FILTER (WHERE b.binding_checksum ~ '^[0-9a-f]{64}$') AS binding_workspace_count
            FROM public.atlas_workspace_source_bindings b
           WHERE b.repo_id = 'deeds-web-app'
             AND b.canonical_source_ref = ANY (ARRAY[i.source_ref, i.relative_path])
        ) bindings ON true
       WHERE i.id = ANY($1::uuid[])
    `, [entries.map((entry) => entry.id)]);

    const byId = new Map(result.rows.map((row) => [row.id, row]));
    for (const entry of entries) {
      const row = byId.get(entry.id);
      if (!row) continue;
      counts.chunkRowsPresent += 1;
      const pathHashMatch = row.relative_path === entry.relativePath && row.content_hash === entry.chunkContentHash;
      if (pathHashMatch) counts.manifestPathAndChunkHashMatch += 1;
      if (String(entry.relativePath).startsWith('src/')) counts.bareSrcRelativePathRows += 1;
      if (String(row.source_ref ?? '').startsWith('src/')) counts.bareSrcSourceRefRows += 1;
      const pathCandidates = [entry.relativePath, row.source_ref].filter(Boolean)
        .map((value) => String(value).replaceAll('\\', '/').replace(/^\.\//, ''));
      const snapCandidates = pathCandidates.flatMap((key) => snapshotByPath.get(key) ?? []);
      const uniqueSnapshotSources = [...new Map(snapCandidates.map((s) => [`${s.repositoryId}\0${s.sourceRef}`, s])).values()];
      if (uniqueSnapshotSources.length === 0) counts.missingSnapshotPath += 1;
      else counts.currentSnapshotPathMatches += 1;
      const snapshotHashMatch = uniqueSnapshotSources.some((s) => normalizeDigest(s.contentDigest) === normalizeDigest(row.file_content_hash));
      if (snapshotHashMatch) counts.currentSnapshotPathAndWholeFileDigestMatches += 1;
      const snapshotSourceRevisionMatch = uniqueSnapshotSources.some((s) => normalizeDigest(s.sourceRevision) === normalizeDigest(row.source_revision));
      if (snapshotSourceRevisionMatch) counts.currentSnapshotSourceRevisionMatches += 1;
      const exactBindingCount = Number(row.exact_binding_count);
      const pathBindingCount = Number(row.path_binding_count);
      const validPathBindingCount = Number(row.valid_path_binding_count);
      const bindingRevisions = row.binding_workspace_revisions ?? [];
      const storedWorkspaceMatch = bindingRevisions.includes(row.workspace_revision);
      const bindingIdentityCount = Number(row.binding_identity_count);
      const bindingWorkspaceCount = Number(row.binding_workspace_count);
      if (pathBindingCount > 0 && exactBindingCount === 0) counts.historicalPathOnlyRows += 1;
      if (pathBindingCount > 0) counts.rowsWithAnyHistoricalPathBinding += 1;
      if (validPathBindingCount > 0) counts.rowsWithValidHistoricalPathBinding += 1;
      if (exactBindingCount > 0) counts.historicalExactBindingRows += 1;
      if (exactBindingCount === 1) counts.exactBindingAtStoredWorkspaceRevisionRows += 1;
      if (exactBindingCount > 1) counts.exactBindingsAtStoredWorkspaceRevisionAmbiguousRows += 1;
      if (!row.source_revision && exactBindingCount === 0) counts.rowsWithoutSourceRevisionAndExactBinding += 1;
      if (row.source_revision && !row.workspace_revision && exactBindingCount === 0) counts.rowsWithSourceRevisionWithoutExactBinding += 1;
      if (row.source_revision && row.workspace_revision && exactBindingCount === 0) counts.rowsWithSourceAndWorkspaceRevisionWithoutExactBinding += 1;
      if (!row.source_ref) counts.rowsWithNullSourceRef += 1;
      const fiveDPathBindingCount = Number(row.historical_5d_path_binding_count);
      if (fiveDPathBindingCount === 1) counts.rowsWithExactlyOneHistorical5dPathBinding += 1;
      if (fiveDPathBindingCount === 0) counts.rowsWithNoHistorical5dPathBinding += 1;
      if (fiveDPathBindingCount > 1) counts.rowsWithAmbiguousHistorical5dPathBindings += 1;
      const twelveCaffPathBindingCount = Number(row.historical_12caff_path_binding_count);
      if (twelveCaffPathBindingCount > 0) counts.rowsWithHistorical12caffPathBinding += 1;
      if (storedWorkspaceMatch) counts.bindingMatchesStoredWorkspaceRevision += 1;
      if (bindingRevisions.length > 1) counts.rowsWithMultipleHistoricalBindingWorkspaceRevisions += 1;
      if (bindingIdentityCount > bindingWorkspaceCount) counts.rowsWithConflictingBindingIdentitiesWithinWorkspaceRevision += 1;
      if (snapshotHashMatch && exactBindingCount === 0) counts.currentBytesButNoHistoricalExactBinding += 1;
      if (exactBindingCount > 0 && !snapshotHashMatch) counts.exactBindingButCurrentBytesDifferOrMissing += 1;

      classifications.push({
        id: entry.id,
        relativePath: entry.relativePath,
        chunkContentHash: entry.chunkContentHash,
        sourceRef: row.source_ref,
        sourceRevision: row.source_revision,
        storedWorkspaceRevision: row.workspace_revision,
        fileContentHash: row.file_content_hash,
        snapshotSourceRefs: uniqueSnapshotSources.map((s) => s.sourceRef),
        snapshotContentDigestMatch: snapshotHashMatch,
        snapshotSourceRevisionMatch,
        historicalPathBindingCount: pathBindingCount,
        historicalValidPathBindingCount: validPathBindingCount,
        historicalExactBindingCount: exactBindingCount,
        historical5dPathBindingCount: fiveDPathBindingCount,
        historical12caffPathBindingCount: twelveCaffPathBindingCount,
        historicalBindingWorkspaceRevisions: bindingRevisions,
        historicalBindingIdentityCount: bindingIdentityCount,
        historicalBindingWorkspaceCount: bindingWorkspaceCount,
        hasConflictingBindingIdentityWithinWorkspaceRevision: bindingIdentityCount > bindingWorkspaceCount,
        bindingMatchesStoredWorkspaceRevision: storedWorkspaceMatch,
        manifestPathAndChunkHashMatch: pathHashMatch,
      });
    }
  }
  await client.query('COMMIT');
} catch (error) {
  try { await client.query('ROLLBACK'); } catch { /* preserve primary failure */ }
  throw error;
} finally {
  await client.end();
}

const report = {
  schema: 'atlas.eg2-current-snapshot-intersection.v1',
  generatedAt: new Date().toISOString(),
  mode: 'READ_ONLY_REPEATABLE_READ',
  manifestPath: path.relative(REPO_ROOT, manifestPath).replaceAll('\\', '/'),
  manifestSha256: `sha256:${manifest.manifestSha256}`,
  scratchSnapshotPath: path.relative(REPO_ROOT, snapshotPath).replaceAll('\\', '/'),
  scratchSnapshotRevision: snapshot.snapshotRevision,
  scratchSnapshotSourceCount: snapshot.sources.length,
  inventoryReportPath: inventoryReportPath ? path.relative(REPO_ROOT, inventoryReportPath).replaceAll('\\', '/') : null,
  scratchSnapshotAdmitted: false,
  canonicalAuthority: false,
  writeAuthorization: false,
  writesPerformed: false,
  embeddingsPerformed: false,
  counts,
  rows: classifications,
  newChunkInventoryIntersection: inventoryReport ? (() => {
    const rows = inventoryReport.nonemptyWithoutCanonicalSemanticVector.identityRows;
    const byId = new Map(classifications.map((row) => [row.id, row]));
    const matched = rows.map((row) => ({ inventory: row, manifest: byId.get(row.sourceId) })).filter((row) => row.manifest);
    return {
      inventoryRows: rows.length,
      rowsInPinnedManifest: matched.length,
      rowsAbsentFromPinnedManifest: rows.length - matched.length,
      currentSnapshotWholeFileDigestMatches: matched.filter((row) => row.manifest.snapshotContentDigestMatch).length,
      historicalExactBindings: matched.filter((row) => row.manifest.historicalExactBindingCount > 0).length,
      roots: [...matched.reduce((map, row) => {
        const root = row.inventory.relativePath.split('/')[0] || '<empty>';
        map.set(root, (map.get(root) ?? 0) + 1);
        return map;
      }, new Map())].map(([root, count]) => ({ root, count })).sort((a, b) => b.count - a.count || a.root.localeCompare(b.root)),
    };
  })() : null,
  inventoryAlignmentSummary: inventoryReport ? {
    inventoryRows: inventoryReport.inventory,
    exactBoundInventoryRows: inventoryReport.sourceBinding?.exactRepoRefSourceWorkspaceAndDigestMatch ?? null,
    exactBoundManifestRows: counts.exactBindingAtStoredWorkspaceRevisionRows,
    countsAreRowLevel: true,
  } : null,
  interpretation: {
    historicalExactBindingRows: 'Exact source_ref + source_revision + whole-file content digest binding exists in at least one historical workspace revision; not current admission.',
    historicalPathOnlyRows: 'A valid historical binding exists for this source_ref, but its source revision or whole-file digest does not match the chunk row.',
    currentSnapshotPathAndWholeFileDigestMatches: 'Current scratch snapshot bytes match the chunk row file_content_hash; this proves byte continuity only, not workspace admission.',
    bindingMatchesStoredWorkspaceRevision: 'A historical binding revision equals codebase_chunk_index.workspace_revision; this is not current scratch snapshot admission.',
    rowsWithMultipleHistoricalBindingWorkspaceRevisions: 'The same exact source identity was bound in multiple workspace revisions; this is historical recurrence, not itself an identity conflict.',
    rowsWithConflictingBindingIdentitiesWithinWorkspaceRevision: 'A single source path has more than one distinct source revision or content digest inside the same historical workspace revision.',
  },
  nextGate: 'REVIEW_ROW_CLASSIFICATIONS_AND_USE_EXISTING_AUTHORITY_OWNER_TO_PREPARE_CURRENT_BINDINGS; DO_NOT_APPLY',
};
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ ...report, rows: `[${classifications.length} row classifications omitted from console]`, reportPath: path.relative(REPO_ROOT, outputPath).replaceAll('\\', '/') }, null, 2));
