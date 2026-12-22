/**
 * Bounded, read-only audit of manifest rows against admitted source bindings and exact bytes.
 * This emits qualification evidence only; it does not authorize writes or accept GPU provenance.
 *
 * Usage:
 * node --import tsx scripts/atlas/audit-eg2-binding-derived-provenance-readonly-v1.mjs \
 *   --manifest=.tmp/review/eg2-reembed-manifest-.../eligible.ndjson \
 *   --manifest-sha256=<hex> --workspace-revision=sha256:<hex> [--offset=0] [--limit=500] [--retitle-relative-path]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { eg2EntrySourceRefV1, parseManifestV1 } from './lib/eg2-reembed-batch-v1.mjs';
import { eg2BindingSourceRefSqlV1, readContainedSourceBytesV1, resolveEg2BoundSourceRefV1, verifyEg2BindingDerivedChunkProvenanceV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { bindingCountsByChunkFromLeftJoinV1 } from './lib/eg2-binding-audit-counts-v1.mjs';

const require = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend', 'package.json'));
require('tsx/cjs/api').register();
const { encodeRetrievalDocument } = require(path.join(REPO_ROOT,
  'sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts'));
const { Client } = require('pg');
const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=') || true];
}));
for (const key of args.keys()) {
  if (!['manifest', 'manifest-sha256', 'workspace-revision', 'offset', 'limit', 'output', 'retitle-relative-path'].includes(key)) {
    throw new Error(`UNSUPPORTED_ARGUMENT:${key}`);
  }
}
const retitle = args.has('retitle-relative-path');
const manifestArg = args.get('manifest');
const manifestShaArg = String(args.get('manifest-sha256') ?? '').replace(/^sha256:/i, '');
const workspaceRevision = String(args.get('workspace-revision') ?? '');
if (typeof manifestArg !== 'string' || !/^[a-f0-9]{64}$/i.test(manifestShaArg)
  || !/^sha256:[a-f0-9]{64}$/i.test(workspaceRevision)) {
  throw new Error('MANIFEST_HASH_AND_WORKSPACE_REVISION_REQUIRED');
}
const limit = Number(args.get('limit') ?? 500);
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) throw new Error('LIMIT_MUST_BE_1_TO_1000000');
const offset = Number(args.get('offset') ?? 0);
if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('OFFSET_MUST_BE_NON_NEGATIVE_INTEGER');
const manifestPath = path.resolve(REPO_ROOT, manifestArg);
const manifestBytes = readFileSync(manifestPath);
const parsedManifest = parseManifestV1(manifestBytes, { expectedSha256: manifestShaArg, limit: Math.max(1, offset + limit) });
const selectedEntries = parsedManifest.entries.slice(offset, offset + limit);
if (!selectedEntries.length) throw new Error('MANIFEST_OFFSET_HAS_NO_ENTRIES');
const manifest = { ...parsedManifest, entries: selectedEntries };
const manifestDigest = `sha256:${manifest.manifestSha256}`;
const outputPath = path.resolve(REPO_ROOT, String(args.get('output') ??
  `.tmp/review/eg2-binding-derived-provenance-${Date.now()}.json`));
const client = new Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000,
  statement_timeout: 60000,
  query_timeout: 65000,
  application_name: 'atlas-eg2-binding-derived-provenance-readonly-v1',
});
const summary = {
  schema: 'atlas.eg2-binding-derived-provenance-audit.v1',
  generatedAt: new Date().toISOString(),
  mode: 'READ_ONLY_REPEATABLE_READ',
  writesPerformed: false,
  embeddingsPerformed: false,
  gpuUsed: false,
  authorityGranted: false,
  admissionUsedAsAuthority: false,
  workspaceRevision,
  titleRecipe: retitle ? 'PLAIN_RELATIVE_PATH' : 'BOUND_SOURCE_REF',
  manifestPath: path.relative(REPO_ROOT, manifestPath).replaceAll('\\', '/'),
  manifestSha256: manifestDigest,
  manifestOffset: offset,
  manifestEntriesSelected: manifest.entries.length,
  checkedRows: 0,
  exactBindingDerivedProofs: 0,
  duplicateBindingRows: 0,
  refusedRows: 0,
  refusalReasons: {},
  sampleVerifiedIds: [],
  sampleRefused: [],
  reportPath: path.relative(REPO_ROOT, outputPath).replaceAll('\\', '/'),
};
const MAX_REFUSED_SAMPLES = 20;

function currentFile(relativePath, id, cache) {
  if (typeof relativePath !== 'string' || !relativePath) throw new Error(`SOURCE_PATH_MISSING:${id}`);
  const absolute = path.resolve(REPO_ROOT, relativePath);
  const relative = path.relative(REPO_ROOT, absolute);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`SOURCE_PATH_OUTSIDE_WORKSPACE:${id}`);
  }
  if (!cache.has(absolute)) {
    cache.set(absolute, readContainedSourceBytesV1(REPO_ROOT, relativePath));
    if (cache.size > 64) cache.delete(cache.keys().next().value);
  }
  return cache.get(absolute);
}

let transactionOpen = false;
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  transactionOpen = true;
  const identity = await client.query('SELECT current_database() AS database, current_setting(\'transaction_read_only\') AS read_only');
  if (identity.rows[0]?.read_only !== 'on') throw new Error('READ_ONLY_TRANSACTION_NOT_CONFIRMED');

  for (let offset = 0; offset < manifest.entries.length; offset += 250) {
    const entries = manifest.entries.slice(offset, offset + 250);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const ids = entries.map((entry) => entry.id);
    const sourceCache = new Map();
    const result = await client.query(`
      SELECT c.id::text AS id, c.chunk_id, c.relative_path, c.source_ref,
             c.content_hash, c.content, c.file_content_hash,
             c.content_hash_scope, c.content_hash_algorithm, c.content_hash_length,
             c.content_hash_version, c.line_start, c.line_end,
             c.workspace_revision, c.source_revision,
             c.metadata->'source_span' AS stored_source_span,
             b.canonical_source_ref AS binding_source_ref,
             b.repo_id AS binding_repo_id, b.producer_revision AS binding_producer_revision,
             b.source_revision AS binding_source_revision, b.workspace_revision AS binding_workspace_revision,
             b.content_digest AS binding_content_digest, b.byte_length AS binding_byte_length,
             b.binding_checksum,
             count(b.canonical_source_ref) OVER (PARTITION BY c.id) AS binding_row_count
        FROM public.codebase_chunk_index c
        LEFT JOIN public.atlas_workspace_source_bindings b
          ON b.repo_id = 'deeds-web-app'
         AND b.workspace_revision = $2
         AND b.canonical_source_ref = ${eg2BindingSourceRefSqlV1('$2')}
       WHERE c.id = ANY($1::uuid[])
    `, [ids, workspaceRevision]);
    const rowCounts = bindingCountsByChunkFromLeftJoinV1(result.rows);
    const uniqueRows = new Map(result.rows.map((row) => [String(row.id), row]));
    for (const [id, entry] of byId) {
      const row = uniqueRows.get(id);
      summary.checkedRows += 1;
      if (!row) {
        summary.refusedRows += 1;
        summary.refusalReasons.CHUNK_ROW_MISSING = (summary.refusalReasons.CHUNK_ROW_MISSING ?? 0) + 1;
        if (summary.sampleRefused.length < MAX_REFUSED_SAMPLES) summary.sampleRefused.push({ id, reason: 'CHUNK_ROW_MISSING' });
        continue;
      }
      const bindingCount = rowCounts.get(id) ?? 0;
      if (bindingCount > 1) summary.duplicateBindingRows += 1;
      const boundSourceRef = eg2EntrySourceRefV1(entry);
      let sourceBytes;
      try {
        sourceBytes = currentFile(boundSourceRef, id, sourceCache);
      } catch (error) {
        summary.refusedRows += 1;
        const reason = error instanceof Error ? error.message.split(':')[0] : 'SOURCE_READ_FAILED';
        summary.refusalReasons[reason] = (summary.refusalReasons[reason] ?? 0) + 1;
        if (summary.sampleRefused.length < MAX_REFUSED_SAMPLES) summary.sampleRefused.push({ id, reason });
        continue;
      }
      const formatted = encodeRetrievalDocument(String(row.content ?? ''), retitle ? entry.relativePath : boundSourceRef);
      const actualInputSha256 = createHash('sha256').update(formatted.formattedText, 'utf8').digest('hex');
      const proof = bindingCount === 1 ? verifyEg2BindingDerivedChunkProvenanceV1({
        row: {
          relativePath: boundSourceRef,
          sourceRef: row.source_ref == null ? null : row.source_ref === row.relative_path ? boundSourceRef : String(row.source_ref),
          bindingSourceRef: row.binding_source_ref == null ? null : String(row.binding_source_ref),
          content: String(row.content ?? ''),
          storedSourceSpan: row.stored_source_span ?? null,
          chunkId: row.chunk_id == null ? null : String(row.chunk_id),
          contentHash: row.content_hash == null ? null : String(row.content_hash),
          contentHashScope: row.content_hash_scope,
          contentHashAlgorithm: row.content_hash_algorithm,
          contentHashLength: row.content_hash_length,
          contentHashVersion: row.content_hash_version,
          fileContentHash: row.file_content_hash,
          lineStart: row.line_start == null ? null : Number(row.line_start),
          lineEnd: row.line_end == null ? null : Number(row.line_end),
          workspaceRevision: row.workspace_revision ?? null,
          sourceRevision: row.source_revision ?? null,
          bindingSourceRevision: row.binding_source_revision ?? null,
          bindingWorkspaceRevision: row.binding_workspace_revision ?? null,
          bindingContentDigest: row.binding_content_digest ?? null,
          bindingByteLength: row.binding_byte_length == null ? null : Number(row.binding_byte_length),
          bindingRepoId: row.binding_repo_id == null ? null : String(row.binding_repo_id),
          bindingProducerRevision: row.binding_producer_revision ?? null,
          bindingChecksum: row.binding_checksum ?? null,
          bindingPresent: bindingCount === 1,
        },
        sourceBytes,
        trustedWorkspaceRevision: workspaceRevision,
        manifestSha256: manifestDigest,
        expectedInputSha256: entry.inputSha256,
        actualInputSha256,
      }) : { verified: false, reasons: [bindingCount === 0 ? 'SOURCE_BINDING_MISSING' : 'SOURCE_BINDING_AMBIGUOUS'] };
      const proofReasons = [...(proof.verified ? [] : proof.reasons)];
      if (row.relative_path !== entry.relativePath) proofReasons.push('MANIFEST_SOURCE_PATH_MISMATCH');
      if (bindingCount === 1 && resolveEg2BoundSourceRefV1({
        chunkId: row.chunk_id, relativePath: String(row.relative_path ?? ''), bindingSourceRef: row.binding_source_ref,
      }) !== boundSourceRef) proofReasons.push('MANIFEST_BOUND_SOURCE_REF_MISMATCH');
      if (row.content_hash !== entry.chunkContentHash) proofReasons.push('MANIFEST_CHUNK_HASH_MISMATCH');
      const verified = proof.verified && proofReasons.length === 0;
      if (verified) {
        summary.exactBindingDerivedProofs += 1;
        if (summary.sampleVerifiedIds.length < 20) summary.sampleVerifiedIds.push(id);
      } else {
        summary.refusedRows += 1;
        for (const reason of new Set(proofReasons)) {
          summary.refusalReasons[reason] = (summary.refusalReasons[reason] ?? 0) + 1;
        }
        if (summary.sampleRefused.length < MAX_REFUSED_SAMPLES) summary.sampleRefused.push({ id, reasons: proofReasons });
      }
    }
  }
  await client.query('COMMIT');
  transactionOpen = false;
} catch (error) {
  if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end().catch(() => {});
}

mkdirSync(path.dirname(outputPath), { recursive: true });
if (existsSync(outputPath)) throw new Error(`REPORT_ALREADY_EXISTS:${outputPath}`);
writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
