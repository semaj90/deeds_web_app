#!/usr/bin/env node
/** Read-only PG18 crosswalk for EG2 inventory and existing source/symbol/AST owners. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import {
  EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1,
  EG2_DEFAULT_TARGET_REPRESENTATION_V1,
  reviewEg2InventoryAlignmentV1,
} from './lib/eg2-inventory-alignment-v1.mjs';

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=') || true];
}));
for (const key of args.keys()) if (key !== 'output') throw new Error(`UNSUPPORTED_ARGUMENT:${key}`);

const defaultName = `eg2-inventory-alignment-v2-${new Date().toISOString().replaceAll(':', '-')}.json`;
const requestedOutput = String(args.get('output') ?? path.join('.tmp/review', defaultName));
const outputPath = path.resolve(REPO_ROOT, requestedOutput);
const reviewRoot = path.resolve(REPO_ROOT, '.tmp/review');
const relativeOutput = path.relative(reviewRoot, outputPath);
if (!relativeOutput || relativeOutput.startsWith('..') || path.isAbsolute(relativeOutput)) {
  throw new Error('OUTPUT_MUST_BE_UNDER_TMP_REVIEW');
}
if (fs.existsSync(outputPath)) throw new Error('OUTPUT_ALREADY_EXISTS');

const client = new pg.Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000,
  statement_timeout: 60000,
  query_timeout: 65000,
  application_name: 'atlas-eg2-inventory-alignment-v2-readonly',
});
let transactionOpen = false;
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  transactionOpen = true;
  await client.query("SET LOCAL statement_timeout = '60000ms'");
  const alignment = await reviewEg2InventoryAlignmentV1(client, {
    representationId: EG2_DEFAULT_TARGET_REPRESENTATION_V1,
    sourceAuthorityRepoId: EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1,
  });
  // The alignment module intentionally scopes its source/symbol screen to chunks
  // that already have canonical semantic vectors. Record the separate nonempty
  // vectorless population so new chunks are not silently folded into that count.
  const vectorlessResult = await client.query(`
    SELECT c.id::text AS source_id,
           c.relative_path,
           c.source_ref,
           c.source_revision,
           c.workspace_revision,
           c.content_hash,
           c.file_content_hash,
           c.content_hash_scope,
           c.content_hash_algorithm,
           c.content_hash_version,
           c.embedding_version,
           c.embedding_model,
           (
             SELECT count(*)::int
               FROM public.atlas_workspace_source_bindings b
              WHERE b.repo_id = $1
                AND b.canonical_source_ref = c.source_ref
                AND b.source_revision = c.source_revision
                AND b.workspace_revision = c.workspace_revision
                AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) =
                    lower(regexp_replace(c.file_content_hash, '^sha256:', '', 'i'))
                AND lower(regexp_replace(b.source_revision, '^sha256:', '', 'i')) =
                    lower(regexp_replace(b.content_digest, '^sha256:', '', 'i'))
                AND b.binding_checksum ~ '^[0-9a-f]{64}$'
           ) AS exact_source_binding_count,
           COALESCE((
             SELECT json_agg(json_build_object(
               'representation_id', e.representation_id,
               'model_revision', e.model_revision,
               'input_sha256', e.input_sha256,
               'input_truncated', e.input_truncated
             ) ORDER BY e.representation_id, e.model_revision)
               FROM public.codebase_chunk_eg2_embeddings e
              WHERE e.source_id = c.id
           ), '[]'::json) AS eg2_representations
      FROM public.codebase_chunk_index c
     WHERE c.content IS NOT NULL AND btrim(c.content) <> ''
       AND c.content_embedding_768 IS NULL
     ORDER BY c.relative_path, c.id
  `, [EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1]);
  const vectorlessRows = vectorlessResult.rows.map((row) => ({
    sourceId: row.source_id,
    relativePath: row.relative_path,
    sourceRef: row.source_ref,
    sourceRevision: row.source_revision,
    workspaceRevision: row.workspace_revision,
    chunkContentHash: row.content_hash,
    wholeFileContentHash: row.file_content_hash,
    contentHashScope: row.content_hash_scope,
    contentHashAlgorithm: row.content_hash_algorithm,
    contentHashVersion: row.content_hash_version,
    embeddingVersion: row.embedding_version,
    embeddingModel: row.embedding_model,
    exactSourceBindingCount: Number(row.exact_source_binding_count),
    eg2Representations: row.eg2_representations,
  }));
  const vectorlessManifestSha256 = createHash('sha256')
    .update(JSON.stringify(vectorlessRows))
    .digest('hex');
  await client.query('ROLLBACK');
  transactionOpen = false;

  const report = {
    ...alignment,
    nonemptyWithoutCanonicalSemanticVector: {
      count: vectorlessRows.length,
      sourceRevisionPresent: vectorlessRows.filter((row) => row.sourceRevision).length,
      workspaceRevisionPresent: vectorlessRows.filter((row) => row.workspaceRevision).length,
      wholeFileDigestPresent: vectorlessRows.filter((row) => row.wholeFileContentHash).length,
      uniqueExactSourceBinding: vectorlessRows.filter((row) => row.exactSourceBindingCount === 1).length,
      ambiguousExactSourceBinding: vectorlessRows.filter((row) => row.exactSourceBindingCount > 1).length,
      noExactSourceBinding: vectorlessRows.filter((row) => row.exactSourceBindingCount === 0).length,
      rowsWithAnyEg2Representation: vectorlessRows.filter((row) => row.eg2Representations.length > 0).length,
      targetRepresentationRows: vectorlessRows.filter((row) => row.eg2Representations.some(
        (entry) => entry.representation_id === EG2_DEFAULT_TARGET_REPRESENTATION_V1,
      )).length,
      manifestSha256: `sha256:${vectorlessManifestSha256}`,
      identityRows: vectorlessRows,
      countsAsEmbeddingAdmission: false,
    },
    generatedAt: new Date().toISOString(),
    transaction: 'REPEATABLE READ READ ONLY / ROLLBACK',
    sourceBytesIndependentlyRead: false,
    currentWorkspaceAdmissionProven: false,
    writesPerformedToPg18: false,
    reportPath: path.relative(REPO_ROOT, outputPath).replaceAll('\\', '/'),
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  const { identityRows, ...identitySummary } = report.nonemptyWithoutCanonicalSemanticVector;
  console.log(JSON.stringify({
    ...report,
    nonemptyWithoutCanonicalSemanticVector: {
      ...identitySummary,
      identityRowsWrittenTo: report.reportPath,
    },
  }, null, 2));
} finally {
  if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
  await client.end().catch(() => {});
}
