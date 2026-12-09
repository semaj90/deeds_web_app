#!/usr/bin/env node
/**
 * Read-only inventory of the chunk rows already present in PG18.
 *
 * This does not crawl the filesystem, create embeddings, or authorize a write.
 * It checks source_id + target representation across model revisions and writes
 * every pending row's descriptive name and grouping fields to a local NDJSON file.
 *
 * Content-hash matches are review hints, never permission to reuse a vector.
 * The apply builder separately checks the exact recipe key. This inventory is not
 * an apply manifest and proves neither source admission nor filesystem coverage.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'sveltekit-frontend/package.json'));
const dotenv = require('dotenv');
for (const envFile of ['.env', '.env.local', 'sveltekit-frontend/.env', 'sveltekit-frontend/.env.local']) {
  dotenv.config({ path: path.resolve(ROOT, envFile), override: false, quiet: true });
}
const { Pool } = require('pg');

const DB_URL = process.env.DATABASE_URL;
const TARGET_REP_ID = 'semantic_768_eg2_trt_rtx_v1';
const FILE_ARG = process.argv.find((a) => a.startsWith('--file='));
const CHECK_FILE = FILE_ARG ? FILE_ARG.slice('--file='.length).replace(/\\/g, '/').replace(/^\.\//, '') : null;

function printHelp() {
  console.log(`Read-only PG18 chunk inventory for the EG2 challenger.\n\n` +
    `Reads rows already in public.codebase_chunk_index and checks for an EG2 row\n` +
    `with the same source_id and representation_id. It does not crawl files, run\n` +
    `CPU/GPU inference, write PG18, or create an apply-ready batch manifest.\n\n` +
    `Requires DATABASE_URL from the environment or the repo's existing .env files.\n` +
    `Writes a summary JSON and complete chunk-name NDJSON under .tmp/atlas/.\n` +
    `No admin grant or GPU lease is needed for this read-only inventory.\n\n` +
    `Usage: node scripts/atlas/build-eg2-dedup-chunk-manifest-v1.mjs [--help]`);
}

async function writeChunkInventory(filePath, rows) {
  const stream = createWriteStream(filePath, { encoding: 'utf8', flags: 'w' });
  const hash = createHash('sha256');
  for (const row of rows) {
    const record = {
      sourceId: row.source_id,
      chunkId: row.chunk_id ?? null,
      chunkName: buildDeterministicChunkName(row),
      chunkNameIsDisplayOnly: true,
      relativePath: String(row.relative_path ?? '').replace(/\\/g, '/'),
      lineStart: row.line_start == null ? null : Number(row.line_start),
      lineEnd: row.line_end == null ? null : Number(row.line_end),
      symbol: row.symbol ?? null,
      language: row.language || 'unknown',
      domain: row.domain || 'unassigned',
      contentHash: row.content_hash ?? null,
      alreadyPresentForTargetRepresentation: false,
      sameContentHashPresentInTargetRepresentation: Boolean(row.same_content_hash_present),
      contentHashMatchAuthorizesReuse: false,
    };
    const line = `${JSON.stringify(record)}\n`;
    hash.update(line, 'utf8');
    if (!stream.write(line)) await once(stream, 'drain');
  }
  const done = finished(stream);
  stream.end();
  await done;
  return hash.digest('hex');
}

function buildDeterministicChunkName(row) {
  const rel = String(row.relative_path || 'unknown').replace(/\\/g, '/');
  const lines = `L${Number.isInteger(row.line_start) ? row.line_start : 0}-${Number.isInteger(row.line_end) ? row.line_end : 0}`;
  const sym = String(row.symbol || 'chunk').trim().replace(/\s+/g, '_').slice(0, 48);
  const hash12 = String(row.content_hash || '').slice(0, 12) || 'nohash';
  return `${rel}#${lines}:${sym}:${hash12}`;
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printHelp();
    return;
  }
  if (!DB_URL?.trim()) throw new Error('DATABASE_URL_REQUIRED: set it in the environment or an existing .env file');

  const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 10_000 });
  const client = await pool.connect();
  try {
    // Keep the census, representation totals, and missing-row export on one
    // database snapshot even if an indexer is adding rows concurrently.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    if (CHECK_FILE) {
      const fileChunks = await client.query(
        `SELECT
           c.id::text AS source_id,
           c.relative_path,
           c.line_start,
           c.line_end,
           c.symbol,
           (c.content_embedding_768 IS NOT NULL) AS has_eg1,
           EXISTS (
             SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
             WHERE e.source_id = c.id AND e.representation_id = $1
           ) AS has_eg2_rtx
         FROM public.codebase_chunk_index c
         WHERE replace(c.relative_path, '\\', '/') = $2
            OR replace(c.relative_path, '\\', '/') = $3
         ORDER BY c.line_start NULLS LAST`,
        [TARGET_REP_ID, CHECK_FILE, CHECK_FILE.replace(/^sveltekit-frontend\//, '')],
      );
      const symbolsRes = await client.query(
        `SELECT count(*)::int AS symbol_count
         FROM public.atlas_symbol_registry
         WHERE replace(created_from_source_ref, '\\', '/') = ANY($1::text[])`,
        [[CHECK_FILE, `sveltekit-frontend/${CHECK_FILE}`, CHECK_FILE.replace(/^sveltekit-frontend\//, '')]],
      );
      const packetsRes = await client.query(
        `SELECT count(*)::int AS packet_count
         FROM public.atlas_packets
         WHERE replace(source_ref, '\\', '/') = ANY($1::text[])`,
        [[CHECK_FILE, `sveltekit-frontend/${CHECK_FILE}`, CHECK_FILE.replace(/^sveltekit-frontend\//, '')]],
      );
      await client.query('COMMIT');
      const totalChunks = fileChunks.rows.length;
      const eg1Count = fileChunks.rows.filter((r) => r.has_eg1).length;
      const eg2Count = fileChunks.rows.filter((r) => r.has_eg2_rtx).length;
      console.log(JSON.stringify({
        schema: 'atlas.eg2-file-index-status.v1',
        file: CHECK_FILE,
        targetRepresentationId: TARGET_REP_ID,
        totalChunks,
        eg1EmbeddedChunks: eg1Count,
        eg2RtxEmbeddedChunks: eg2Count,
        missingEg2RtxChunks: totalChunks - eg2Count,
        symbolRegistryRows: symbolsRes.rows[0]?.symbol_count ?? 0,
        atlasPacketRows: packetsRes.rows[0]?.packet_count ?? 0,
        fullyEg2Indexed: totalChunks > 0 && eg2Count === totalChunks,
        chunks: fileChunks.rows.slice(0, 20),
      }, null, 2));
      return;
    }

    const censusRes = await client.query(
      `SELECT
         count(*)::bigint AS total_nonempty_chunks,
         count(*) FILTER (
           WHERE EXISTS (
             SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
             WHERE e.source_id = c.id AND e.representation_id = $1
           )
         )::bigint AS already_embedded_by_source_id,
         count(*) FILTER (
           WHERE NOT EXISTS (
             SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
             WHERE e.source_id = c.id AND e.representation_id = $1
           )
         )::bigint AS missing_by_source_id
       FROM public.codebase_chunk_index c
       WHERE length(trim(coalesce(c.content, ''))) > 0`,
      [TARGET_REP_ID],
    );

    const modelRevisionRes = await client.query(
      `SELECT model_revision, count(*)::bigint AS rows,
              count(*) FILTER (WHERE embedding IS NOT NULL)::bigint AS embedded_rows
         FROM public.codebase_chunk_eg2_embeddings
        WHERE representation_id = $1
        GROUP BY model_revision
        ORDER BY model_revision`,
      [TARGET_REP_ID],
    );

    const missingRes = await client.query(
      `WITH embedded_hashes AS (
         SELECT DISTINCT content_hash
         FROM public.codebase_chunk_eg2_embeddings
         WHERE representation_id = $1 AND content_hash IS NOT NULL
       )
       SELECT
         c.id::text AS source_id,
         c.chunk_id,
         c.relative_path,
         c.line_start,
         c.line_end,
         c.symbol,
         c.language,
         c.domain,
         c.content_hash,
         EXISTS (SELECT 1 FROM embedded_hashes eh WHERE eh.content_hash = c.content_hash) AS same_content_hash_present
       FROM public.codebase_chunk_index c
       WHERE length(trim(coalesce(c.content, ''))) > 0
         AND NOT EXISTS (
           SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
           WHERE e.source_id = c.id AND e.representation_id = $1
         )
       ORDER BY c.domain NULLS LAST, c.language NULLS LAST, c.relative_path, c.line_start NULLS LAST, c.id`,
      [TARGET_REP_ID],
    );
    await client.query('COMMIT');

    const byDomain = {};
    const byLanguage = {};
    let sameHashReviewHints = 0;
    const namedSample = [];

    for (const row of missingRes.rows) {
      const domainKey = row.domain || 'unassigned';
      const langKey = row.language || 'unknown';
      byDomain[domainKey] = (byDomain[domainKey] || 0) + 1;
      byLanguage[langKey] = (byLanguage[langKey] || 0) + 1;

      if (row.same_content_hash_present) sameHashReviewHints++;

      if (namedSample.length < 15) {
        namedSample.push({
          sourceId: row.source_id,
          chunkName: buildDeterministicChunkName(row),
          domain: domainKey,
          language: langKey,
          sameContentHashPresentInTargetRepresentation: Boolean(row.same_content_hash_present),
          contentHashMatchAuthorizesReuse: false,
        });
      }
    }

    const generatedAt = new Date().toISOString();
    const runId = generatedAt.replace(/[:.]/g, '-');
    const outDir = path.join(ROOT, '.tmp', 'atlas', 'eg2-dedup-chunk-inventory', runId);
    mkdirSync(outDir, { recursive: true });
    const chunksPath = path.join(outDir, 'chunks.ndjson');
    const chunksSha256 = await writeChunkInventory(chunksPath, missingRes.rows);

    const manifest = {
      schema: 'atlas.eg2-dedup-chunk-inventory.v2',
      generatedAt,
      purpose: 'READ_ONLY_PG18_CHUNK_INVENTORY',
      scope: 'nonempty chunk rows already stored in public.codebase_chunk_index; not a filesystem crawl',
      transactionMode: 'REPEATABLE READ READ ONLY',
      targetRepresentationId: TARGET_REP_ID,
      modelRevisionScope: 'any model revision for this representation; exact recipe key is checked by the apply builder',
      observedTargetModelRevisions: modelRevisionRes.rows.map((row) => ({
        modelRevision: row.model_revision,
        rows: Number(row.rows),
        embeddedRows: Number(row.embedded_rows),
      })),
      databaseWritesPerformed: false,
      embeddingInferencePerformed: false,
      localReportFilesWritten: true,
      adminGrantRequiredForThisAudit: false,
      gpuLeaseRequiredForThisAudit: false,
      sourceAdmissionProven: false,
      applyReady: false,
      canonicalAuthority: false,
      census: {
        totalNonemptyChunks: Number(censusRes.rows[0].total_nonempty_chunks),
        alreadyPresentForSourceAndRepresentation: Number(censusRes.rows[0].already_embedded_by_source_id),
        missingForSourceAndRepresentation: Number(censusRes.rows[0].missing_by_source_id),
        sameHashReviewHints,
        contentHashMatchAuthorizesReuse: false,
      },
      chunkInventory: {
        format: 'NDJSON',
        path: path.relative(ROOT, chunksPath).replace(/\\/g, '/'),
        rowCount: missingRes.rows.length,
        sha256: `sha256:${chunksSha256}`,
        includesSourceText: false,
        chunkNameIsDisplayOnly: true,
      },
      byDomain,
      byLanguage,
      namedSample,
    };

    const outPath = path.join(outDir, 'summary.json');
    const serialized = JSON.stringify(manifest, null, 2) + '\n';
    writeFileSync(outPath, serialized, 'utf8');

    console.log(JSON.stringify({
      ...manifest,
      manifestSha256: 'sha256:' + createHash('sha256').update(serialized, 'utf8').digest('hex'),
      reportPath: outPath,
    }, null, 2));
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
