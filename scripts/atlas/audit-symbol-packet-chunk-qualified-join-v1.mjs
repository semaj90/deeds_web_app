#!/usr/bin/env node
/** Read-only audit of the existing symbol -> packet -> lineage -> chunk join. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { verifyChunkSourceSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argValue = (name) => {
  const index = process.argv.findIndex((value) => value === name || value.startsWith(`${name}=`));
  if (index < 0) return undefined;
  return process.argv[index].includes('=') ? process.argv[index].slice(name.length + 1) : process.argv[index + 1];
};
const requestedLimit = Number.parseInt(argValue('--limit') ?? '50', 10);
if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 250) {
  throw new Error('LIMIT_MUST_BE_INTEGER_1_TO_250');
}
const timestamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
const reportPath = path.resolve(root, argValue('--output') ?? `.tmp/review/symbol-packet-chunk-join-${timestamp}.json`);
const scratchRoot = `${path.resolve(root, '.tmp', 'review')}${path.sep}`;
if (!reportPath.startsWith(scratchRoot)) throw new Error('OUTPUT_MUST_REMAIN_UNDER_TMP_REVIEW');
if (fs.existsSync(reportPath)) throw new Error('REFUSE_TO_OVERWRITE_EXISTING_REPORT');

const pool = new Pool({
  connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  max: 1,
  statement_timeout: 20000,
  application_name: 'atlas-symbol-packet-chunk-qualified-join-v1-readonly',
});
const client = await pool.connect();
let counts;
let samples;
let sourceBytesChecked = 0;
let sourceDigestMatches = 0;
let sourceSpanValid = 0;
let uniqueContainingChunk = 0;
let ambiguousContainingChunk = 0;
let lineContainingChunkCandidates = 0;
let storedChunkContentPresent = 0;
let storedChunkContentMissing = 0;
let chunkSourceSpanDescriptorsPresent = 0;
let chunkSourceSpanReadbacksVerified = 0;
let chunkSourceSpanReadbackFailures = 0;
let symbolSpansContainedByVerifiedChunkSourceSpan = 0;
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '18000ms'");
  // The full-table EXISTS aggregate plans dozens of JIT functions; keep this
  // one-shot read-only diagnostic from spending its short budget compiling.
  await client.query('SET LOCAL jit = off');
  counts = (await client.query(`
    WITH v AS (
      SELECT sv.*, sr.status AS registry_status
      FROM public.atlas_symbol_versions sv
      JOIN public.atlas_symbol_registry sr ON sr.stable_symbol_id = sv.stable_symbol_id
    )
    SELECT
      count(*)::int AS symbol_versions_with_registry,
      count(*) FILTER (WHERE v.packet_key IS NOT NULL)::int AS with_packet_key,
      count(*) FILTER (WHERE v.registry_status = 'active')::int AS active_registry_versions,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM public.atlas_workspace_source_bindings b
        WHERE b.repo_id = 'deeds-web-app'
          AND b.canonical_source_ref = v.source_ref
          AND b.source_revision = v.source_revision
          AND b.workspace_revision = v.workspace_revision
          AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) =
              lower(regexp_replace(v.source_revision, '^sha256:', '', 'i'))
          AND nullif(b.binding_checksum, '') IS NOT NULL
      ))::int AS exact_binding_and_digest,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM public.atlas_packets p
        WHERE p.packet_key = v.packet_key
          AND p.source_ref = v.source_ref
          AND p.source_revision = v.source_revision
          AND p.workspace_revision_key = v.workspace_revision
      ))::int AS exact_packet_identity,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1
        FROM public.atlas_workspace_source_bindings b
        JOIN public.atlas_packet_chunk_lineage l
          ON l.source_ref = b.canonical_source_ref
         AND l.source_revision = b.source_revision
         AND l.packet_key = v.packet_key
         AND l.revision_status = 'PROVEN'
        JOIN public.atlas_packets p
          ON p.packet_key = l.packet_key
         AND p.source_ref = v.source_ref
         AND p.source_revision = v.source_revision
         AND p.workspace_revision_key = v.workspace_revision
        WHERE b.repo_id = 'deeds-web-app'
          AND b.canonical_source_ref = v.source_ref
          AND b.source_revision = v.source_revision
          AND b.workspace_revision = v.workspace_revision
          AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) =
              lower(regexp_replace(v.source_revision, '^sha256:', '', 'i'))
          AND nullif(b.binding_checksum, '') IS NOT NULL
      ))::int AS joined_binding_packet_proven_lineage,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1
        FROM public.atlas_workspace_source_bindings b
        JOIN public.atlas_packet_chunk_lineage l
          ON l.source_ref = b.canonical_source_ref
         AND l.source_revision = b.source_revision
         AND l.packet_key = v.packet_key
         AND l.revision_status = 'PROVEN'
        JOIN public.codebase_chunk_index c
          ON c.id = l.chunk_row_id
         AND c.chunk_id = l.canonical_chunk_id
         AND c.source_ref = v.source_ref
         AND c.source_revision = v.source_revision
         AND c.workspace_revision = v.workspace_revision
        JOIN public.atlas_packets p
          ON p.packet_key = l.packet_key
         AND p.source_ref = v.source_ref
         AND p.source_revision = v.source_revision
         AND p.workspace_revision_key = v.workspace_revision
        WHERE b.repo_id = 'deeds-web-app'
          AND b.canonical_source_ref = v.source_ref
          AND b.source_revision = v.source_revision
          AND b.workspace_revision = v.workspace_revision
          AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) =
              lower(regexp_replace(v.source_revision, '^sha256:', '', 'i'))
          AND nullif(b.binding_checksum, '') IS NOT NULL
      ))::int AS versions_with_identity_matched_lineage_chunks_not_span_verified,
      count(*) FILTER (WHERE v.packet_key IS NOT NULL AND v.byte_end > v.byte_start)::int AS versions_with_nonempty_symbol_spans
    FROM v
  `)).rows[0];

  samples = (await client.query(`
    SELECT v.packet_key, v.source_ref, v.source_revision, v.workspace_revision,
           v.symbol_version_id, v.stable_symbol_id, v.qualified_name,
           v.byte_start, v.byte_end, r.status AS registry_status,
           b.content_digest AS binding_content_digest,
           b.binding_checksum,
           p.packet_key IS NOT NULL AS exact_packet_match,
           coalesce(jsonb_agg(DISTINCT jsonb_build_object(
             'lineageId', l.id::text,
             'chunkRowId', c.id::text,
             'canonicalChunkId', l.canonical_chunk_id,
             'physicalChunkId', c.chunk_id,
             'relativePath', c.relative_path,
             'lineStart', c.line_start,
             'lineEnd', c.line_end,
             'chunkSourceRef', c.source_ref,
             'chunkSourceRevision', c.source_revision,
             'chunkWorkspaceRevision', c.workspace_revision,
             'contentHash', c.content_hash,
             'content', c.content,
             'sourceSpan', c.metadata->'source_span'
           )) FILTER (WHERE c.id IS NOT NULL), '[]'::jsonb) AS chunks
    FROM public.atlas_symbol_versions v
    JOIN public.atlas_symbol_registry r ON r.stable_symbol_id = v.stable_symbol_id
    LEFT JOIN public.atlas_workspace_source_bindings b
      ON b.repo_id = 'deeds-web-app'
     AND b.canonical_source_ref = v.source_ref
     AND b.source_revision = v.source_revision
     AND b.workspace_revision = v.workspace_revision
     AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) =
         lower(regexp_replace(v.source_revision, '^sha256:', '', 'i'))
     AND nullif(b.binding_checksum, '') IS NOT NULL
    LEFT JOIN public.atlas_packet_chunk_lineage l
      ON b.canonical_source_ref IS NOT NULL
     AND l.packet_key = v.packet_key
     AND l.source_ref = v.source_ref
     AND l.source_revision = v.source_revision
     AND l.revision_status = 'PROVEN'
    LEFT JOIN public.codebase_chunk_index c
      ON c.id = l.chunk_row_id
     AND c.chunk_id = l.canonical_chunk_id
     AND c.source_ref = v.source_ref
     AND c.source_revision = v.source_revision
     AND c.workspace_revision = v.workspace_revision
    LEFT JOIN public.atlas_packets p
      ON p.packet_key = l.packet_key
     AND p.source_ref = v.source_ref
     AND p.source_revision = v.source_revision
     AND p.workspace_revision_key = v.workspace_revision
    WHERE v.packet_key IS NOT NULL
    GROUP BY v.packet_key, v.source_ref, v.source_revision, v.workspace_revision,
             v.symbol_version_id, v.stable_symbol_id, v.qualified_name,
             v.byte_start, v.byte_end, r.status, b.canonical_source_ref,
             b.content_digest, b.binding_checksum, p.packet_key
    ORDER BY (b.canonical_source_ref IS NOT NULL) DESC,
             (count(DISTINCT c.id) > 0) DESC,
             v.source_ref, v.byte_start, v.symbol_version_id
    LIMIT $1
  `, [requestedLimit])).rows;

  const hash = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
  const normalizeDigest = (value) => String(value ?? '').toLowerCase().replace(/^sha256:/, '');
  const lineAt = (bytes, offset) => {
    let line = 1;
    for (let index = 0; index < offset; index += 1) if (bytes[index] === 0x0a) line += 1;
    return line;
  };
  for (const sample of samples) {
    const relativePaths = [...new Set((sample.chunks ?? []).map((chunk) => chunk.relativePath).filter(Boolean))];
    sample.localReadback = { status: 'NOT_CHECKED', relativePath: relativePaths[0] ?? null };
    if (relativePaths.length !== 1) {
      sample.localReadback.status = relativePaths.length === 0 ? 'CHUNK_LOCATOR_MISSING' : 'CHUNK_LOCATOR_AMBIGUOUS';
      continue;
    }
    const sourcePath = path.resolve(root, relativePaths[0]);
    if (sourcePath !== root && !sourcePath.startsWith(`${root}${path.sep}`)) {
      sample.localReadback.status = 'CHUNK_LOCATOR_ESCAPES_REPOSITORY';
      continue;
    }
    try {
      const realPath = fs.realpathSync(sourcePath);
      if (realPath !== root && !realPath.startsWith(`${root}${path.sep}`)) {
        sample.localReadback.status = 'SOURCE_REALPATH_ESCAPES_REPOSITORY';
        continue;
      }
      const bytes = fs.readFileSync(realPath);
      sourceBytesChecked += 1;
      const localDigest = hash(bytes);
      const sourceDigestMatchesRow = localDigest === sample.source_revision
        && normalizeDigest(localDigest) === normalizeDigest(sample.binding_content_digest);
      sample.localReadback = {
        status: sourceDigestMatchesRow ? 'SOURCE_BYTES_MATCH_BINDING_AND_REVISION' : 'SOURCE_BYTES_MISMATCH',
        relativePath: relativePaths[0],
        localFileSha256: localDigest,
      };
      if (!sourceDigestMatchesRow) continue;
      sourceDigestMatches += 1;
      const start = Number(sample.byte_start);
      const end = Number(sample.byte_end);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length) {
        sample.localReadback.spanStatus = 'INVALID_BYTE_SPAN';
        continue;
      }
      let spanText;
      try {
        spanText = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, end));
      } catch {
        sample.localReadback.spanStatus = 'INVALID_UTF8_SPAN';
        continue;
      }
      sourceSpanValid += 1;
      const startLine = lineAt(bytes, start);
      const endLine = lineAt(bytes, end - 1);
      const containingChunks = (sample.chunks ?? []).filter((chunk) => Number.isInteger(chunk.lineStart)
        && Number.isInteger(chunk.lineEnd)
        && chunk.lineStart <= startLine && chunk.lineEnd >= endLine);
      lineContainingChunkCandidates += containingChunks.length;
      if (containingChunks.length === 1) uniqueContainingChunk += 1;
      else if (containingChunks.length > 1) ambiguousContainingChunk += 1;
      storedChunkContentPresent += containingChunks.filter((chunk) => typeof chunk.content === 'string' && chunk.content.length > 0).length;
      storedChunkContentMissing += containingChunks.filter((chunk) => typeof chunk.content !== 'string' || chunk.content.length === 0).length;
      const verifiedChunkSpans = containingChunks.flatMap((chunk) => {
        if (!chunk.sourceSpan || typeof chunk.content !== 'string' || !chunk.content.length) return [];
        chunkSourceSpanDescriptorsPresent += 1;
        const result = verifyChunkSourceSpanReadbackV1({
          descriptor: chunk.sourceSpan,
          sourceBytes: bytes,
          chunkBytes: Buffer.from(chunk.content, 'utf8'),
          expectedSourceRef: sample.source_ref,
          expectedSourceRevision: sample.source_revision,
        });
        if (!result.verified) {
          chunkSourceSpanReadbackFailures += 1;
          return [];
        }
        chunkSourceSpanReadbacksVerified += 1;
        return [{ chunk, verifiedSpan: result }];
      });
      const verifiedContainingChunkSpans = verifiedChunkSpans.filter(({ verifiedSpan }) =>
        verifiedSpan.startByte <= start && verifiedSpan.endByte >= end);
      if (verifiedContainingChunkSpans.length === 1) symbolSpansContainedByVerifiedChunkSourceSpan += 1;
      sample.localReadback.spanStatus = 'UTF8_SPAN_VERIFIED';
      sample.localReadback.spanLines = [startLine, endLine];
      sample.localReadback.qualifiedNamePresentInSpan = spanText.includes(String(sample.qualified_name).split('.').at(-1));
      sample.localReadback.fullContainingChunkRowIds = containingChunks.map((chunk) => chunk.chunkRowId);
      sample.localReadback.fullContainingChunkCount = containingChunks.length;
      sample.localReadback.chunkSourceSpanDescriptorCount = containingChunks.filter((chunk) => Boolean(chunk.sourceSpan)).length;
      sample.localReadback.chunkSourceSpanReadbackVerifiedCount = verifiedChunkSpans.length;
      sample.localReadback.symbolSpanContainedByVerifiedChunkSourceSpanCount = verifiedContainingChunkSpans.length;
    } catch (error) {
      sample.localReadback.status = error?.code === 'ENOENT' ? 'SOURCE_FILE_MISSING' : 'LOCAL_READBACK_ERROR';
    }
  }
  await client.query('ROLLBACK');
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}

const report = {
  schema: 'atlas.symbol-packet-chunk-join-audit.v1',
  generatedAt: new Date().toISOString(),
  databaseScope: 'PG18 repeatable-read read-only transaction; rolled back',
  repositoryScope: 'deeds-web-app',
  sampleLimit: requestedLimit,
  counts,
  sampleVerification: {
    symbolVersionsSampled: samples.length,
    sourceBytesRead: sourceBytesChecked,
    sourceDigestMatchesBindingAndRevision: sourceDigestMatches,
    validUtf8SymbolSpans: sourceSpanValid,
    spansContainedByExactlyOneChunk: uniqueContainingChunk,
    spansContainedByMultipleChunks: ambiguousContainingChunk,
    lineContainingChunkCandidates,
    storedChunkContentPresent,
    storedChunkContentMissing,
    chunkSourceSpanDescriptorsPresent,
    chunkSourceSpanReadbacksVerified,
    chunkSourceSpanReadbackFailures,
    symbolSpansContainedByExactlyOneVerifiedChunkSourceSpan: symbolSpansContainedByVerifiedChunkSourceSpan,
  },
  // Chunk source bodies are used for equality checks but never persisted in the report.
  sampleRows: samples.map((sample) => ({
    ...sample,
    chunks: (sample.chunks ?? []).map(({ content, ...chunk }) => chunk),
  })),
  authority: {
    sourceBytesReadbackPerformedForSample: sourceBytesChecked > 0,
    currentWorkspaceAdmissionProven: false,
    tupleQualificationProven: false,
    canonicalWritesPerformed: false,
  },
  interpretation: 'The full-corpus lineage count means a symbol version has at least one identity-matched PROVEN chunk row under its packet key; it does not mean that chunk contains the symbol span. Sample readback verifies local whole-source bytes against sourceRevision and binding digest, validates UTF-8 symbol spans, and verifies stored chunk bytes only through the existing source_span descriptor and verifyChunkSourceSpanReadbackV1 owner. Missing or invalid descriptors do not qualify a chunk. Current workspace admission and tuple qualification are not proven.',
};
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ ...report, sampleRows: `[${samples.length} sample rows]`, reportPath: path.relative(root, reportPath).replaceAll('\\', '/') }, null, 2));
