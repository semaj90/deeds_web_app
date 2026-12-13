#!/usr/bin/env node
/**
 * Read-only PG18 preflight for a pinned EmbeddingGemma 2 ONNX challenger cohort.
 * This intentionally does not embed, write vectors, or alter the existing GGUF index.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { parseManifestV1 } from './lib/eg2-reembed-batch-v1.mjs';

const require = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend', 'package.json'));
const { Client } = require('pg');
const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=') || true];
}));
for (const key of args.keys()) {
  if (key === 'apply' || key === 'embed') throw new Error('READ_ONLY_PREFLIGHT_DOES_NOT_ACCEPT_APPLY_OR_EMBED');
  if (key !== 'output' && key !== 'catalog-only' && key !== 'manifest' && key !== 'manifest-sha256' && key !== 'frame-receipt') {
    throw new Error(`UNSUPPORTED_ARGUMENT:${key}`);
  }
}
if (args.has('catalog-only') && args.get('catalog-only') !== true) {
  throw new Error('CATALOG_ONLY_IS_A_FLAG');
}
const catalogOnly = args.has('catalog-only');
const manifestArg = args.get('manifest');
const manifestShaArg = args.get('manifest-sha256');
if (Boolean(manifestArg) !== Boolean(manifestShaArg)) throw new Error('MANIFEST_AND_SHA256_MUST_BE_SUPPLIED_TOGETHER');
if (catalogOnly && manifestArg) throw new Error('CATALOG_ONLY_CANNOT_INCLUDE_MANIFEST_CROSSWALK');
const manifestPath = manifestArg ? path.resolve(REPO_ROOT, String(manifestArg)) : null;
const manifestBytes = manifestPath ? fs.readFileSync(manifestPath) : null;
const manifest = manifestBytes ? parseManifestV1(manifestBytes, {
  expectedSha256: String(manifestShaArg),
  limit: 201587,
}) : null;

const OUT = String(args.get('output') ?? '.tmp/review/eg2-onnx-cohort-preflight-v1.json');
const HISTORICAL_REVISION = 'sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc';
const frameReceiptArg = args.get('frame-receipt');
const FRAME_RECEIPT = path.resolve(REPO_ROOT, String(frameReceiptArg ?? '.tmp/review/current-workspace-frame-admission-v1.json'));
const frameReceiptRelative = path.relative(path.join(REPO_ROOT, '.tmp', 'review'), FRAME_RECEIPT);
if (frameReceiptRelative === '..' || frameReceiptRelative.startsWith(`..${path.sep}`) || path.isAbsolute(frameReceiptRelative) || !FRAME_RECEIPT.toLowerCase().endsWith('.json')) {
  throw new Error('FRAME_RECEIPT_MUST_BE_JSON_UNDER_TMP_REVIEW');
}
const client = new Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000,
  statement_timeout: 60000,
  query_timeout: 65000,
  application_name: 'atlas-eg2-onnx-cohort-preflight-v1',
});

function readWorkspaceFrameDiagnostic() {
  try {
    const frame = JSON.parse(fs.readFileSync(FRAME_RECEIPT, 'utf8'));
    return {
      path: path.relative(REPO_ROOT, FRAME_RECEIPT).replaceAll('\\', '/'),
      generatedAt: frame.generatedAt ?? null,
      admittedWorkspaceRevision: frame.admittedWorkspaceRevision ?? null,
      admittedAuthority: frame.admittedAuthority === true,
      canonicalAuthority: frame.canonicalAuthority === true,
      promotionEligible: frame.promotionEligible === true,
      currentWorkspaceMatches: frame.currentWorkspaceMatches ?? null,
      sourceAuthorityStatus: frame.sourceAuthority?.status ?? null,
      sourceAuthoritySafeToPromote: frame.sourceAuthority?.safeToPromote === true,
      nextGate: frame.nextGate ?? null,
      usedAsAuthorization: false,
    };
  } catch {
    return { path: path.relative(REPO_ROOT, FRAME_RECEIPT).replaceAll('\\', '/'), readable: false, usedAsAuthorization: false };
  }
}

let transactionOpen = false;
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  transactionOpen = true;
  await client.query('SET LOCAL jit = off');
  await client.query("SET LOCAL statement_timeout = '120s'");

  const identity = await client.query(`
    SELECT current_database() AS database,
           current_setting('transaction_read_only')::boolean AS read_only,
           version() AS server_version
  `);
  if (identity.rows[0]?.read_only !== true) throw new Error('READ_ONLY_TRANSACTION_NOT_CONFIRMED');
  const frame = readWorkspaceFrameDiagnostic();

  const source = catalogOnly ? null : await client.query(`
    SELECT count(*)::bigint AS total_rows,
           count(*) FILTER (WHERE content IS NOT NULL AND length(content) > 0)::bigint AS nonempty_content_rows,
           count(*) FILTER (WHERE content_hash ~* '^([0-9a-f]{64}|sha256:[0-9a-f]{64})$')::bigint AS hash_shaped_rows,
           count(*) FILTER (WHERE source_revision ~* '^sha256:[0-9a-f]{64}$')::bigint AS sha256_source_revision_rows,
           count(*) FILTER (WHERE workspace_revision ~* '^sha256:[0-9a-f]{64}$')::bigint AS sha256_workspace_revision_rows,
           count(*) FILTER (WHERE representation_revision IS NOT NULL AND btrim(representation_revision) <> '')::bigint AS representation_revision_rows,
           count(*) FILTER (WHERE workspace_revision = $1)::bigint AS historical_incident_revision_rows
      FROM public.codebase_chunk_index
  `, [HISTORICAL_REVISION]);

  const existing = catalogOnly ? null : await client.query(`
    SELECT representation_id, model_revision, count(*)::bigint AS rows,
           count(*) FILTER (WHERE embedding IS NOT NULL)::bigint AS embedded_rows,
           count(*) FILTER (WHERE vector_dims(embedding) = 768)::bigint AS dimension_768_rows
      FROM public.codebase_chunk_eg2_embeddings
     GROUP BY representation_id, model_revision
     ORDER BY representation_id, model_revision
  `);
  const key = await client.query(`
    SELECT c.conname, pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public' AND t.relname = 'codebase_chunk_eg2_embeddings' AND c.contype = 'p'
  `);
  const schema = await client.query(`
    SELECT table_name, column_name, data_type, udt_name, is_nullable
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name IN ('codebase_chunk_index', 'atlas_workspace_source_bindings', 'atlas_packet_chunk_lineage', 'codebase_chunk_eg2_embeddings')
     ORDER BY table_name, ordinal_position
  `);
  const authorityCounts = await client.query(`
    SELECT
      (SELECT count(*)::bigint FROM public.atlas_workspace_source_bindings) AS source_binding_rows,
      (SELECT count(*)::bigint FROM public.atlas_actor_workspace_source_grants_v1) AS grant_rows,
      (SELECT count(*)::bigint FROM public.atlas_actor_workspace_source_grants_v1
        WHERE status = 'GRANTED' AND revoked_at IS NULL
          AND issued_at <= CURRENT_TIMESTAMP
          AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)) AS active_grant_rows
  `);
  const reusableOwners = await client.query(`
    WITH table_contracts AS (
      SELECT c.oid, n.nspname, c.relname,
             bool_or(a.attname = 'representation_id') AS has_representation_id,
             bool_or(a.attname = 'model_revision') AS has_model_revision,
             bool_or(a.attname IN ('source_id', 'source_ref', 'packet_key', 'chunk_id')) AS has_source_key,
             string_agg(format('%I %s', a.attname, t.typname), ', ' ORDER BY a.attnum)
               FILTER (WHERE t.typname IN ('vector', 'halfvec', 'sparsevec')) AS vector_columns
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        JOIN pg_type t ON t.oid = a.atttypid
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       GROUP BY c.oid, n.nspname, c.relname
    )
    SELECT nspname AS schema_name, relname AS table_name,
           has_representation_id, has_model_revision, has_source_key, vector_columns,
           (SELECT pg_get_constraintdef(k.oid)
              FROM pg_constraint k WHERE k.conrelid = table_contracts.oid AND k.contype = 'p'
              LIMIT 1) AS primary_key
      FROM table_contracts
     WHERE vector_columns IS NOT NULL AND has_representation_id AND has_model_revision
     ORDER BY relname
  `);
  const lineage = catalogOnly ? null : await client.query(`
    SELECT count(*)::bigint AS total_rows,
           count(*) FILTER (WHERE revision_status = 'PROVEN')::bigint AS proven_revision_rows,
           count(*) FILTER (WHERE source_revision ~* '^sha256:[0-9a-f]{64}$')::bigint AS sha256_source_revision_rows,
           (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
              FROM (SELECT coalesce(membership_status::text, '<null>') AS status, count(*)::bigint AS n
                      FROM public.atlas_packet_chunk_lineage GROUP BY membership_status) membership_counts) AS membership_status_counts,
           (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
              FROM (SELECT coalesce(revision_status::text, '<null>') AS status, count(*)::bigint AS n
                      FROM public.atlas_packet_chunk_lineage GROUP BY revision_status) revision_counts) AS revision_status_counts
      FROM public.atlas_packet_chunk_lineage
  `);

  const manifestCrosswalk = manifest ? {
    manifestPath: path.relative(REPO_ROOT, manifestPath).replaceAll('\\', '/'),
    manifestSha256: manifest.manifestSha256,
    manifestRows: manifest.entries.length,
    presentIds: 0,
    missingIds: 0,
    relativePathMatches: 0,
    chunkHashMatches: 0,
    sourceRefPresent: 0,
    sourceRevisionSha256: 0,
    workspaceRevisionSha256: 0,
    incidentRevisionRows: 0,
    admittedWorkspaceRevisionRows: 0,
    exactSourceBindingRows: 0,
    admittedBindingSourceIdentityRows: 0,
    bindingDerivedChunkHashCandidates: 0,
  } : null;
  if (manifest && manifestCrosswalk) {
    const admittedRevision = frame.admittedWorkspaceRevision;
    for (let offset = 0; offset < manifest.entries.length; offset += 2000) {
      const batch = manifest.entries.slice(offset, offset + 2000);
      const entryById = new Map(batch.map((entry) => [entry.id, entry]));
      const rows = await client.query(`
        SELECT i.id::text AS id, i.relative_path, i.content_hash, i.source_ref,
               i.source_revision, i.workspace_revision,
               EXISTS (
                 SELECT 1 FROM public.atlas_workspace_source_bindings b
                  WHERE b.canonical_source_ref = i.source_ref
                    AND b.source_revision = i.source_revision
                    AND b.workspace_revision = i.workspace_revision
                    AND b.content_digest = i.file_content_hash
               ) AS exact_source_binding,
               EXISTS (
                 SELECT 1 FROM public.atlas_workspace_source_bindings b
                  WHERE b.repo_id = 'deeds-web-app'
                    AND b.canonical_source_ref = i.source_ref
                    AND b.source_revision = i.source_revision
                    AND b.workspace_revision = $2
                    AND b.content_digest = i.file_content_hash
               ) AS admitted_binding_source_identity
          FROM public.codebase_chunk_index i
         WHERE i.id = ANY($1::uuid[])
      `, [batch.map((entry) => entry.id), frame.admittedWorkspaceRevision]);
      manifestCrosswalk.presentIds += rows.rowCount ?? rows.rows.length;
      for (const row of rows.rows) {
        const entry = entryById.get(row.id);
        if (!entry) continue;
        if (row.relative_path === entry.relativePath) manifestCrosswalk.relativePathMatches += 1;
        if (row.content_hash === entry.chunkContentHash) manifestCrosswalk.chunkHashMatches += 1;
        if (row.source_ref) manifestCrosswalk.sourceRefPresent += 1;
        if (/^sha256:[a-f0-9]{64}$/i.test(row.source_revision ?? '')) manifestCrosswalk.sourceRevisionSha256 += 1;
        if (/^sha256:[a-f0-9]{64}$/i.test(row.workspace_revision ?? '')) manifestCrosswalk.workspaceRevisionSha256 += 1;
        if (row.workspace_revision === HISTORICAL_REVISION) manifestCrosswalk.incidentRevisionRows += 1;
        if (admittedRevision && row.workspace_revision === admittedRevision) manifestCrosswalk.admittedWorkspaceRevisionRows += 1;
        if (row.exact_source_binding) manifestCrosswalk.exactSourceBindingRows += 1;
        if (row.admitted_binding_source_identity) {
          manifestCrosswalk.admittedBindingSourceIdentityRows += 1;
          if (row.relative_path === entry.relativePath && row.content_hash === entry.chunkContentHash) {
            manifestCrosswalk.bindingDerivedChunkHashCandidates += 1;
          }
        }
      }
    }
    manifestCrosswalk.missingIds = manifestCrosswalk.manifestRows - manifestCrosswalk.presentIds;
  }

  await client.query('COMMIT');
  transactionOpen = false;
  const sourceCounts = source ? Object.fromEntries(Object.entries(source.rows[0]).map(([k, v]) => [k, String(v)])) : null;
  const existingRows = existing ? existing.rows.map((row) => ({
    representationId: row.representation_id,
    modelRevision: row.model_revision,
    rows: String(row.rows),
    embeddedRows: String(row.embedded_rows),
    dimension768Rows: String(row.dimension_768_rows),
  })) : null;
  const schemaColumns = new Set(schema.rows
    .filter((row) => row.table_name === 'codebase_chunk_eg2_embeddings')
    .map((row) => row.column_name));
  const primaryKey = String(key.rows[0]?.definition ?? '');
  const recipeKeyReady = /PRIMARY KEY\s*\(source_id,\s*representation_id,\s*model_revision\)/i.test(primaryKey);
  const recipeReceiptColumnsReady = schemaColumns.has('input_sha256') && schemaColumns.has('input_truncated');
  const onnxRecipeRowsPresent = (existingRows ?? []).some((row) => row.representationId !== 'embeddinggemma2-q8-challenger');
  const recipeStorageReady = recipeKeyReady && recipeReceiptColumnsReady && onnxRecipeRowsPresent;
  const counts = authorityCounts.rows[0];
  const blockers = [];
  if (frame.sourceAuthorityStatus !== 'CURRENT_SOURCE_AUTHORITY_PROVEN' || frame.currentWorkspaceMatches !== true) {
    blockers.push('WORKSPACE_CURRENTNESS_NOT_PROVEN');
  }
  if (Number(sourceCounts?.sha256_source_revision_rows ?? 0) < Number(sourceCounts?.nonempty_content_rows ?? 0)) {
    blockers.push('HISTORICAL_SOURCE_REVISION_BACKFILL_REQUIRES_ROW_LEVEL_RECOVERY_EVIDENCE');
  }
  if (!recipeKeyReady) blockers.push('EG2_RECIPE_COMPOSITE_PRIMARY_KEY_MISSING');
  if (!recipeStorageReady) blockers.push('PINNED_ONNX_RECIPE_STORAGE_CONTRACT_INCOMPLETE');
  if (Number(counts.active_grant_rows) === 0) blockers.push('NO_ACTIVE_GRANTS_FOR_REVISION');
  if (Number(counts.source_binding_rows) === 0) blockers.push('NO_EXACT_REVISION_SOURCE_BINDINGS');
  blockers.push('NO_SOURCE_QUALIFIED_COHORT_ADMITTED_FOR_EMBEDDING');
  const receipt = {
    schema: 'atlas.eg2-onnx-cohort-preflight.v1',
    generatedAt: new Date().toISOString(),
    mode: 'READ_ONLY_REPEATABLE_READ',
    status: 'BLOCKED_NOT_ADMITTED',
    proofLevel: catalogOnly ? 'LIVE_CATALOG_READBACK_ONLY' : 'LIVE_CATALOG_AND_COUNT_READBACK_ONLY',
    writesPerformed: false,
    embeddingsPerformed: false,
    database: {
      name: identity.rows[0].database,
      version: identity.rows[0].server_version,
      transactionReadOnly: identity.rows[0].read_only,
    },
    currentnessDiagnostic: frame,
    sourceCensus: sourceCounts,
    incidentWorkspaceRevision: HISTORICAL_REVISION,
    lineageCensus: lineage ? {
      totalRows: String(lineage.rows[0].total_rows),
      provenRevisionRows: String(lineage.rows[0].proven_revision_rows),
      sha256SourceRevisionRows: String(lineage.rows[0].sha256_source_revision_rows),
      membershipStatusCounts: lineage.rows[0].membership_status_counts,
      revisionStatusCounts: lineage.rows[0].revision_status_counts,
    } : null,
    eg2ExistingRepresentations: existingRows,
    frozenManifestCrosswalk: manifestCrosswalk,
    eg2PrimaryKey: key.rows[0] ?? null,
    recipeStorageContract: {
      recipeKeyReady,
      recipeReceiptColumnsReady,
      onnxRecipeRowsPresent,
      ready: recipeStorageReady,
    },
    authorityCensus: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, String(v)])),
    reusableVersionedVectorOwners: reusableOwners.rows,
    inspectedColumns: schema.rows,
    admission: {
      selectedForEmbedding: 0,
      inferenceAllowed: false,
      storageWriteAllowed: false,
      reason: 'This report inspects storage and authority counts only. It does not materialize a source-qualified cohort or authorize inference/writes.',
    },
    blockers,
  };
  const outputPath = path.resolve(REPO_ROOT, OUT);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: 'utf8', flag: 'w' });
  console.log(JSON.stringify({ ...receipt, inspectedColumns: `${schema.rows.length} columns`, reportPath: path.relative(REPO_ROOT, outputPath).replaceAll('\\', '/') }, null, 2));
} finally {
  if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
  await client.end().catch(() => {});
}
