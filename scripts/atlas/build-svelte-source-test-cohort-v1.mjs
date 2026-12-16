#!/usr/bin/env node
/**
 * Build a bounded, local test corpus from admitted Svelte source bindings.
 * Reads PG18 in a repeatable-read, read-only transaction and invokes the
 * existing AST symbol probe. It never writes canonical rows or source text.
 */
import pg from 'pg';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { analyzeSvelteScripts } from './lib/svelte-script-scope-v1.mjs';
import { verifySpans } from './lib/ast-lexical-scope-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { verifySvelteOccurrenceByteSpanV1 } from './lib/svelte-source-coordinate-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repoId = process.argv.find((arg) => arg.startsWith('--repo-id='))?.slice(10);
const workspaceRevision = process.argv.find((arg) => arg.startsWith('--workspace-revision='))?.slice(21);
const limit = Number(process.argv.find((arg) => arg.startsWith('--limit='))?.slice(8) ?? '16');
if (!repoId) throw new Error('REPO_ID_REQUIRED');
if (!/^sha256:[a-f0-9]{64}$/.test(workspaceRevision ?? '')) throw new Error('WORKSPACE_REVISION_INVALID');
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new Error('LIMIT_OUT_OF_RANGE_1_64');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? 'null' : stable(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
const normalizeDigest = (value) => String(value ?? '').replace(/^sha256:/i, '').toLowerCase();
const toRepoRelativePath = (sourceRef) => {
  const normalized = String(sourceRef ?? '').replaceAll('\\', '/');
  if (!normalized.startsWith('sveltekit-frontend/') || normalized.includes('\0')) return null;
  const absolute = path.resolve(ROOT, normalized);
  const relative = path.relative(ROOT, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return relative;
};
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
let bindings;
let checked;
let rejected;
let selected;
let postgresAlignment;
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '30s'");
  const result = await client.query(`
    SELECT DISTINCT canonical_source_ref, source_revision, workspace_revision, content_digest
    FROM public.atlas_workspace_source_bindings
    WHERE repo_id = $1 AND canonical_source_ref LIKE 'sveltekit-frontend/%.svelte'
      AND workspace_revision = $2
    ORDER BY canonical_source_ref, source_revision, content_digest
    LIMIT 4096`, [repoId, workspaceRevision]);
  bindings = result.rows;
  checked = [];
  rejected = { nonLocalRef: 0, missingFile: 0, revisionDigestMismatch: 0, localDigestMismatch: 0 };
for (const row of bindings) {
  const relativePath = toRepoRelativePath(row.canonical_source_ref);
  if (!relativePath) { rejected.nonLocalRef++; continue; }
  let sourceBytes;
  try { sourceBytes = readFileSync(path.resolve(ROOT, relativePath)); }
  catch { rejected.missingFile++; continue; }
  const sourceDigest = sha256(sourceBytes);
  if (normalizeDigest(row.source_revision) !== normalizeDigest(row.content_digest)) {
    rejected.revisionDigestMismatch++;
    continue;
  }
  if (sourceDigest !== normalizeDigest(row.content_digest)) {
    rejected.localDigestMismatch++;
    continue;
  }
  checked.push({
    sourceRef: String(row.canonical_source_ref),
    sourceRevision: String(row.source_revision),
    workspaceRevision: String(row.workspace_revision),
    contentDigest: `sha256:${sourceDigest}`,
    relativePath: relativePath.replaceAll('\\', '/'),
    _selectionKey: sha256(`${row.canonical_source_ref}\0${row.source_revision}\0${row.workspace_revision}`),
  });
}

selected = checked
  .sort((a, b) => a._selectionKey.localeCompare(b._selectionKey) || a.sourceRef.localeCompare(b.sourceRef))
  .slice(0, limit)
  .sort((a, b) => a.sourceRef.localeCompare(b.sourceRef));
  const alignmentResult = await client.query(`
    WITH input AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
        "sourceRef" text, "sourceRevision" text, "workspaceRevision" text, "relativePath" text, "contentDigest" text
      )
    )
    SELECT i."sourceRef" AS source_ref,
      (SELECT count(*)::int FROM public.codebase_chunk_index c
        WHERE c.source_ref = i."sourceRef" AND c.source_revision = i."sourceRevision") AS chunks_source_revision,
      (SELECT count(*)::int FROM public.codebase_chunk_index c
        WHERE c.source_ref = i."sourceRef" AND c.source_revision = i."sourceRevision"
          AND c.workspace_revision = i."workspaceRevision") AS chunks_source_and_workspace_revision,
      (SELECT count(*)::int FROM public.atlas_packet_chunk_lineage l
        JOIN public.codebase_chunk_index c ON c.id = l.chunk_row_id AND c.chunk_id = l.canonical_chunk_id
        WHERE l.source_ref = i."sourceRef" AND l.source_revision = i."sourceRevision"
          AND l.revision_status = 'PROVEN' AND c.source_ref = i."sourceRef"
          AND c.source_revision = i."sourceRevision") AS proven_packet_chunk_lineage_rows,
      (SELECT count(*)::int FROM public.atlas_symbol_registry s
        WHERE s.created_from_source_ref = i."sourceRef"
          AND s.created_from_source_revision = i."sourceRevision") AS symbol_registry_rows_source_revision,
      (SELECT count(*)::int FROM public.atlas_symbol_registry s
        WHERE lower(replace(s.created_from_source_ref, '\\', '/')) IN (
          lower(i."sourceRef"), regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
        ) AND s.created_from_source_revision = i."sourceRevision") AS symbol_registry_rows_normalized_source_revision,
      (SELECT count(*)::int FROM public.atlas_symbol_versions s
        WHERE s.source_ref = i."sourceRef" AND s.source_revision = i."sourceRevision"
          AND s.workspace_revision = i."workspaceRevision") AS symbol_version_rows_exact,
      (SELECT count(*)::int FROM public.atlas_symbol_versions s
        WHERE lower(replace(s.source_ref, '\\', '/')) IN (
          lower(i."sourceRef"), regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
        ) AND s.source_revision = i."sourceRevision") AS symbol_version_rows_normalized_source_revision,
      (SELECT count(*)::int FROM public.graphify_files gf
        WHERE lower(replace(gf.source_ref, '\\', '/')) IN (
          lower(i."sourceRef"), regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
        ) AND gf.code_source_revision = i."sourceRevision") AS graphify_file_rows_normalized_source_revision,
      (SELECT count(*)::int FROM public.graphify_files gf
        WHERE lower(replace(gf.source_ref, '\\', '/')) IN (
          lower(i."sourceRef"), regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
        ) AND gf.code_source_revision = i."sourceRevision"
          AND gf.workspace_revision::text = i."workspaceRevision"
          AND regexp_replace(lower(gf.content_hash), '^sha256:', '') = regexp_replace(lower(i."contentDigest"), '^sha256:', '')) AS graphify_file_rows_exact_source_workspace_digest,
      (SELECT count(*)::int FROM public.graphify_files gf
        JOIN public.graphify_symbols gs ON gs.file_id = gf.file_id
        WHERE lower(replace(gf.source_ref, '\\', '/')) IN (
          lower(i."sourceRef"), regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
        ) AND gf.code_source_revision = i."sourceRevision") AS graphify_symbol_rows_source_revision,
      (SELECT count(*)::int FROM public.graphify_files gf
        JOIN public.graphify_symbols gs ON gs.file_id = gf.file_id
        WHERE lower(replace(gf.source_ref, '\\', '/')) IN (
          lower(i."sourceRef"), regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
        ) AND gf.code_source_revision = i."sourceRevision"
          AND gf.workspace_revision::text = i."workspaceRevision"
          AND regexp_replace(lower(gf.content_hash), '^sha256:', '') = regexp_replace(lower(i."contentDigest"), '^sha256:', '')) AS graphify_symbol_rows_exact_source_workspace_digest,
      (SELECT count(*)::int FROM public.atlas_packets p
        WHERE p.source_ref = i."sourceRef" AND p.source_revision = i."sourceRevision") AS packet_rows_source_revision,
      (SELECT count(*)::int FROM public.atlas_packets p
        WHERE p.source_ref = i."sourceRef" AND p.source_revision = i."sourceRevision"
          AND p.workspace_revision_key = i."workspaceRevision") AS packet_rows_current_workspace,
      (SELECT count(*)::int FROM public.atlas_packets p
        WHERE p.source_ref = i."sourceRef" AND p.source_revision = i."sourceRevision"
          AND p.tree_node_id IS NOT NULL) AS packet_rows_tree_node,
      (SELECT count(*)::int FROM public.atlas_packets p
        WHERE p.source_ref = i."sourceRef" AND p.source_revision = i."sourceRevision"
          AND p.symbol_id IS NOT NULL) AS packet_rows_symbol_id,
      (SELECT count(*)::int FROM public.atlas_packets p
        WHERE p.source_ref = i."sourceRef" AND p.source_revision = i."sourceRevision"
          AND p.byte_start IS NOT NULL AND p.byte_end IS NOT NULL) AS packet_rows_byte_span,
      (SELECT count(*)::int FROM public.atlas_ast_nodes a
        JOIN public.atlas_repository_identity r ON r.repository_id = a.repo_id
        WHERE r.source_authority_repo_id = $2
          AND lower(replace(a.relative_path, '\\', '/')) = regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
          AND a.parser_language = 'svelte') AS ast_rows_path,
      (SELECT count(*)::int FROM public.atlas_ast_nodes a
        JOIN public.atlas_repository_identity r ON r.repository_id = a.repo_id
        WHERE r.source_authority_repo_id = $2
          AND lower(replace(a.relative_path, '\\', '/')) = regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
          AND a.parser_language = 'svelte' AND a.source_revision = i."sourceRevision") AS ast_rows_source_revision,
      (SELECT count(*)::int FROM public.atlas_ast_nodes a
        JOIN public.atlas_repository_identity r ON r.repository_id = a.repo_id
        WHERE r.source_authority_repo_id = $2
          AND lower(replace(a.relative_path, '\\', '/')) = regexp_replace(lower(i."relativePath"), '^sveltekit-frontend/', '')
          AND a.parser_language = 'svelte' AND a.source_revision = i."sourceRevision"
          AND regexp_replace(lower(a.source_content_hash), '^sha256:', '') = regexp_replace(lower(i."contentDigest"), '^sha256:', '')) AS ast_rows_source_and_digest
    FROM input i ORDER BY i."sourceRef"`, [JSON.stringify(selected), repoId]);
  const rows = alignmentResult.rows;
  const chunkReadbackResult = await client.query(`
    WITH input AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
        "sourceRef" text, "sourceRevision" text, "workspaceRevision" text
      )
    )
    SELECT i."sourceRef" AS input_source_ref, i."sourceRevision" AS input_source_revision,
      c.id::text AS chunk_row_id, c.chunk_id, c.source_ref, c.source_revision,
      c.workspace_revision, c.relative_path, c.chunk_id, c.content_hash, c.content_hash_scope,
      c.content_hash_algorithm, c.content_hash_length, c.content_hash_version,
      c.file_content_hash, c.content, c.metadata->'source_span' AS source_span,
      (SELECT count(*)::int FROM public.atlas_packet_chunk_lineage l
        WHERE l.chunk_row_id = c.id AND l.canonical_chunk_id = c.chunk_id
          AND l.source_ref = i."sourceRef" AND l.source_revision = i."sourceRevision"
          AND l.revision_status = 'PROVEN') AS proven_lineage_count
    FROM input i
    JOIN public.codebase_chunk_index c
      ON c.source_ref = i."sourceRef" AND c.source_revision = i."sourceRevision"
    ORDER BY i."sourceRef", c.id
    LIMIT 513`, [JSON.stringify(selected)]);
  const chunkRows = chunkReadbackResult.rows;
  const chunkReadbackCapExceeded = chunkRows.length > 512;
  let chunkReadback = {
    rowsRead: Math.min(chunkRows.length, 512),
    cap: 512,
    capExceeded: chunkReadbackCapExceeded,
    exactLineageRows: 0,
    wholeFileDigestMatches: 0,
    chunkHashPresent: 0,
    chunkHashMatchesRawBytes: 0,
    chunkHashMatchesNormalizedTrim: 0,
    chunkHashMatchesIndexerRecipe: 0,
    scopedChunkHashMatchesIndexerRecipe: 0,
    unscopedChunkHashMatchesIndexerRecipe: 0,
    declaredChunkHashContracts: {},
    rowsWithSpanDescriptor: 0,
    spansDerivedFromUniqueChunkText: 0,
    byteMatchesNotAdmitted: 0,
    rejectedOrUnverifiable: 0,
    perFile: [],
  };
  if (!chunkReadbackCapExceeded) {
    const sourceBytesByRef = new Map();
    for (const file of selected) {
      const sourceBytes = readFileSync(path.resolve(ROOT, file.relativePath));
      if (sha256(sourceBytes) !== normalizeDigest(file.contentDigest)) throw new Error(`SOURCE_CHANGED_BEFORE_CHUNK_READBACK:${file.sourceRef}`);
      sourceBytesByRef.set(file.sourceRef, sourceBytes);
    }
    const fileStats = new Map(selected.map((file) => [file.sourceRef, {
      sourceRef: file.sourceRef, chunkRows: 0, exactLineageRows: 0,
      wholeFileDigestMatches: 0, chunkHashPresent: 0,
      chunkHashMatchesRawBytes: 0, chunkHashMatchesNormalizedTrim: 0,
      chunkHashMatchesIndexerRecipe: 0,
      rowsWithSpanDescriptor: 0, spansDerivedFromUniqueChunkText: 0,
      byteMatchesNotAdmitted: 0, rejectedOrUnverifiable: 0,
    }]));
    for (const chunk of chunkRows) {
      const stat = fileStats.get(chunk.input_source_ref);
      if (!stat) continue;
      stat.chunkRows++;
      if (Number(chunk.proven_lineage_count) > 0) {
        stat.exactLineageRows++;
        chunkReadback.exactLineageRows++;
      }
      if (normalizeDigest(chunk.file_content_hash) === normalizeDigest(chunk.input_source_revision)) {
        stat.wholeFileDigestMatches++;
        chunkReadback.wholeFileDigestMatches++;
      }
      if (chunk.content_hash != null && String(chunk.content_hash).trim() !== '') {
        stat.chunkHashPresent++;
        chunkReadback.chunkHashPresent++;
        const contract = `${chunk.content_hash_algorithm ?? '<null>'}/${chunk.content_hash_scope ?? '<null>'}/v${chunk.content_hash_version ?? '<null>'}`;
        chunkReadback.declaredChunkHashContracts[contract] = (chunkReadback.declaredChunkHashContracts[contract] ?? 0) + 1;
      }
      const chunkBytes = Buffer.from(String(chunk.content ?? ''), 'utf8');
      if (normalizeDigest(chunk.content_hash) === sha256(chunkBytes)) {
        stat.chunkHashMatchesRawBytes++;
        chunkReadback.chunkHashMatchesRawBytes++;
      }
      const normalizedTrimmedContent = String(chunk.content ?? '').replaceAll('\r\n', '\n').trim();
      if (normalizeDigest(chunk.content_hash) === sha256(Buffer.from(normalizedTrimmedContent, 'utf8'))) {
        stat.chunkHashMatchesNormalizedTrim++;
        chunkReadback.chunkHashMatchesNormalizedTrim++;
      }
      const chunkId = String(chunk.chunk_id ?? '');
      const hashValue = normalizeDigest(chunk.content_hash);
      const hashPathCandidates = [...new Set([String(chunk.relative_path ?? ''), String(chunk.source_ref ?? '')].filter(Boolean))];
      let writerRecipeMatch = false;
      for (const hashPath of hashPathCandidates) {
        const prefix = `fullrepo:${hashPath}:`;
        if (!chunkId.startsWith(prefix)) continue;
        const indexText = chunkId.slice(prefix.length);
        if (!/^\d+$/.test(indexText)) continue;
        if (hashValue === sha256(Buffer.from(`${hashPath}:${indexText}:${String(chunk.content ?? '')}`, 'utf8'))) {
          writerRecipeMatch = true;
          break;
        }
      }
      if (writerRecipeMatch) {
        stat.chunkHashMatchesIndexerRecipe++;
        chunkReadback.chunkHashMatchesIndexerRecipe++;
        if (String(chunk.content_hash_algorithm ?? '').toLowerCase() === 'sha256'
          && String(chunk.content_hash_scope ?? '').toLowerCase() === 'chunk'
          && Number(chunk.content_hash_version) === 1
          && Number(chunk.content_hash_length) === 64) {
          chunkReadback.scopedChunkHashMatchesIndexerRecipe++;
        } else {
          chunkReadback.unscopedChunkHashMatchesIndexerRecipe++;
        }
      }
      let descriptor = chunk.source_span;
      if (descriptor) {
        stat.rowsWithSpanDescriptor++;
        chunkReadback.rowsWithSpanDescriptor++;
      } else {
        descriptor = qualifyNormalizedLineEndingSpanV1({
          sourceBytes: sourceBytesByRef.get(chunk.input_source_ref),
          chunkContent: String(chunk.content ?? ''),
          sourceRef: chunk.input_source_ref,
        });
        if (descriptor.status === 'BYTE_MATCH_NOT_ADMITTED') {
          stat.spansDerivedFromUniqueChunkText++;
          chunkReadback.spansDerivedFromUniqueChunkText++;
        }
      }
      if (!descriptor || descriptor.status !== 'BYTE_MATCH_NOT_ADMITTED') {
        stat.rejectedOrUnverifiable++;
        chunkReadback.rejectedOrUnverifiable++;
        continue;
      }
      const sourceBytes = sourceBytesByRef.get(chunk.input_source_ref);
      const result = verifyNormalizedLineEndingSpanReadbackV1({
        descriptor,
        sourceBytes,
        chunkBytes: Buffer.from(String(chunk.content ?? ''), 'utf8'),
        expectedSourceRef: chunk.input_source_ref,
        expectedSourceRevision: chunk.input_source_revision,
      });
      if (result.verified) {
        stat.byteMatchesNotAdmitted++;
        chunkReadback.byteMatchesNotAdmitted++;
      } else {
        stat.rejectedOrUnverifiable++;
        chunkReadback.rejectedOrUnverifiable++;
      }
    }
    chunkReadback.perFile = [...fileStats.values()];
  }
  postgresAlignment = {
    transactionReadOnly: true,
    sourceBindingAndAlignmentSameSnapshot: true,
    selectedFiles: rows.length,
    filesWithSourceRevisionChunks: rows.filter((row) => row.chunks_source_revision > 0).length,
    sourceRevisionChunkRows: rows.reduce((sum, row) => sum + row.chunks_source_revision, 0),
    provenPacketChunkLineageRows: rows.reduce((sum, row) => sum + row.proven_packet_chunk_lineage_rows, 0),
    filesWithCurrentWorkspaceChunks: rows.filter((row) => row.chunks_source_and_workspace_revision > 0).length,
    currentWorkspaceChunkRows: rows.reduce((sum, row) => sum + row.chunks_source_and_workspace_revision, 0),
    filesWithSymbolRegistryRows: rows.filter((row) => row.symbol_registry_rows_source_revision > 0).length,
    symbolRegistryRows: rows.reduce((sum, row) => sum + row.symbol_registry_rows_source_revision, 0),
    symbolRegistryRowsNormalizedSourceRevision: rows.reduce((sum, row) => sum + row.symbol_registry_rows_normalized_source_revision, 0),
    filesWithSymbolVersionRows: rows.filter((row) => row.symbol_version_rows_exact > 0).length,
    symbolVersionRowsExact: rows.reduce((sum, row) => sum + row.symbol_version_rows_exact, 0),
    symbolVersionRowsNormalizedSourceRevision: rows.reduce((sum, row) => sum + row.symbol_version_rows_normalized_source_revision, 0),
    graphifyFileRowsNormalizedSourceRevision: rows.reduce((sum, row) => sum + row.graphify_file_rows_normalized_source_revision, 0),
    graphifyFileRowsExactSourceWorkspaceDigest: rows.reduce((sum, row) => sum + row.graphify_file_rows_exact_source_workspace_digest, 0),
    filesWithGraphifySymbols: rows.filter((row) => row.graphify_symbol_rows_source_revision > 0).length,
    graphifySymbolRowsSourceRevision: rows.reduce((sum, row) => sum + row.graphify_symbol_rows_source_revision, 0),
    graphifySymbolRowsExactSourceWorkspaceDigest: rows.reduce((sum, row) => sum + row.graphify_symbol_rows_exact_source_workspace_digest, 0),
    filesWithSourceRevisionPackets: rows.filter((row) => row.packet_rows_source_revision > 0).length,
    packetRowsSourceRevision: rows.reduce((sum, row) => sum + row.packet_rows_source_revision, 0),
    packetRowsCurrentWorkspace: rows.reduce((sum, row) => sum + row.packet_rows_current_workspace, 0),
    packetRowsWithTreeNode: rows.reduce((sum, row) => sum + row.packet_rows_tree_node, 0),
    packetRowsWithSymbolId: rows.reduce((sum, row) => sum + row.packet_rows_symbol_id, 0),
    packetRowsWithByteSpan: rows.reduce((sum, row) => sum + row.packet_rows_byte_span, 0),
    filesWithAstPathRows: rows.filter((row) => row.ast_rows_path > 0).length,
    astPathRows: rows.reduce((sum, row) => sum + row.ast_rows_path, 0),
    filesWithAstSourceRevisionRows: rows.filter((row) => row.ast_rows_source_revision > 0).length,
    astSourceRevisionRows: rows.reduce((sum, row) => sum + row.ast_rows_source_revision, 0),
    filesWithAstSourceAndDigestRows: rows.filter((row) => row.ast_rows_source_and_digest > 0).length,
    astSourceAndDigestRows: rows.reduce((sum, row) => sum + row.ast_rows_source_and_digest, 0),
    perFile: rows,
    chunkByteReadback: chunkReadback,
  };
} finally {
  try { await client.query('ROLLBACK'); } catch { /* transaction may already be aborted */ }
  await client.end();
}
const probeScript = path.resolve(ROOT, 'scripts/atlas/backfill-ast-symbols.mjs');
const occurrences = [];
const files = [];
for (let ordinal = 0; ordinal < selected.length; ordinal++) {
  const row = selected[ordinal];
  const sourceBytes = readFileSync(path.resolve(ROOT, row.relativePath));
  if (sha256(sourceBytes) !== normalizeDigest(row.contentDigest)) throw new Error(`SOURCE_CHANGED_BEFORE_PARSE:${row.sourceRef}`);
  const sourceText = sourceBytes.toString('utf8');
  if (!Buffer.from(sourceText, 'utf8').equals(sourceBytes)) throw new Error(`SOURCE_UTF8_INVALID:${row.sourceRef}`);
  const run = spawnSync(process.execPath, [probeScript, `--probe=${row.relativePath}`], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const postProbeBytes = readFileSync(path.resolve(ROOT, row.relativePath));
  if (sha256(postProbeBytes) !== normalizeDigest(row.contentDigest)) throw new Error(`SOURCE_CHANGED_DURING_PARSE:${row.sourceRef}`);
  let probe;
  try { probe = JSON.parse(run.stdout); }
  catch { probe = null; }
  const extractionOccurrences = Array.isArray(probe?.occurrences) ? probe.occurrences : [];
  let invalidSpans = 0;
  const fileOccurrences = [];
  for (const occurrence of extractionOccurrences) {
    // Do not confuse parser UTF-16 indices with the persisted UTF-8 byte range.
    const verifiedSpan = verifySvelteOccurrenceByteSpanV1(sourceBytes, sourceText, occurrence?.range);
    if (!verifiedSpan.valid) {
      invalidSpans++;
      continue;
    }
    const { startByte: start, endByte: end } = verifiedSpan;
    const span = sourceBytes.subarray(start, end);
    const decoded = span.toString('utf8');
    if (!Buffer.from(decoded, 'utf8').equals(span)) {
      invalidSpans++;
      continue;
    }
    fileOccurrences.push({ name: String(occurrence.name ?? ''), kind: String(occurrence.kind ?? ''), startByte: start, endByte: end, spanSha256: `sha256:${sha256(span)}` });
  }
  const distinctNames = new Set(fileOccurrences.map((item) => item.name));
  const lexical = analyzeSvelteScripts(sourceText);
  const lexicalSpans = verifySpans(sourceBytes, [...lexical.bindings, ...lexical.occurrences]);
  if (lexicalSpans.bad.length) throw new Error(`LEXICAL_SPAN_READBACK_FAILED:${row.sourceRef}:${lexicalSpans.bad.length}`);
  const occurrenceIds = fileOccurrences.map((item) => ({
    ...item,
    occurrenceId: sha256(`${row.sourceRef}\0${row.sourceRevision}\0${item.kind}\0${item.startByte}\0${item.endByte}`),
  }));
  files.push({
    ordinal,
    sourceRef: row.sourceRef,
    relativePath: row.relativePath,
    sourceRevision: row.sourceRevision,
    workspaceRevision: row.workspaceRevision,
    contentDigest: row.contentDigest,
    parserMethod: probe?.method ?? 'PROBE_FAILED',
    parserLanguage: probe?.language ?? null,
    parserExitCode: run.status === null ? null : run.status,
    parserError: run.error?.code ?? (run.status !== 0 ? 'PROBE_FAILED' : null),
    symbolNames: Array.isArray(probe?.symbols) ? probe.symbols : [],
    occurrenceCount: fileOccurrences.length,
    duplicateNameOccurrenceCount: fileOccurrences.length - distinctNames.size,
    invalidSpanCount: invalidSpans,
    lexicalScope: {
      blocks: lexical.blocks,
      bindingCount: lexical.bindings.length,
      referenceCount: lexical.occurrences.length,
      unsupportedBlocks: lexical.unsupported,
      templateAnalyzed: lexical.templateAnalyzed,
      spanReadback: lexicalSpans,
      bindings: lexical.bindings,
      references: lexical.occurrences,
    },
    occurrences: occurrenceIds,
  });
  occurrences.push(...occurrenceIds.map((item) => ({ ordinal, sourceRef: row.sourceRef, ...item })));
}

const ordinalMap = files.map(({ ordinal, sourceRef, sourceRevision, workspaceRevision, contentDigest }) => ({
  ordinal, sourceRef, sourceRevision, workspaceRevision, contentDigest,
}));
const body = {
  schema: 'atlas.svelte-source-test-cohort.v1',
  repoId,
  workspaceRevision,
  selection: { method: 'sha256(sourceRef\\0sourceRevision\\0workspaceRevision)-ascending-then-sourceRef', limit },
  counts: {
    sourceBindingsRead: bindings.length,
    exactLocalSourceBindings: checked.length,
    selectedFiles: files.length,
    parserSuccessfulFiles: files.filter((file) => file.parserExitCode === 0).length,
    symbolOccurrences: occurrences.length,
    duplicateNameOccurrences: files.reduce((sum, file) => sum + file.duplicateNameOccurrenceCount, 0),
    invalidByteSpans: files.reduce((sum, file) => sum + file.invalidSpanCount, 0),
    lexicalBindings: files.reduce((sum, file) => sum + file.lexicalScope.bindingCount, 0),
    lexicalReferences: files.reduce((sum, file) => sum + file.lexicalScope.referenceCount, 0),
    lexicalSpanChecks: files.reduce((sum, file) => sum + file.lexicalScope.spanReadback.checked, 0),
    lexicalSpanFailures: files.reduce((sum, file) => sum + file.lexicalScope.spanReadback.bad.length, 0),
    lexicalUnsupportedBlocks: files.reduce((sum, file) => sum + file.lexicalScope.unsupportedBlocks.length, 0),
    rejected,
  },
  ordinalMap,
  ordinalMapSha256: `sha256:${sha256(stable(ordinalMap))}`,
  postgresAlignment,
  files,
  writesPerformed: false,
  canonicalAuthority: false,
};
body.checksum = `sha256:${sha256(stable(body))}`;
const output = path.resolve(ROOT, '.tmp/review/svelte-source-test-cohort-v1.json');
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(body, null, 2)}\n`);
console.log(JSON.stringify({
  output: path.relative(ROOT, output).replaceAll('\\', '/'),
  counts: body.counts,
  postgresAlignment: {
    sourceBindingAndAlignmentSameSnapshot: body.postgresAlignment.sourceBindingAndAlignmentSameSnapshot,
    filesWithSourceRevisionChunks: body.postgresAlignment.filesWithSourceRevisionChunks,
    sourceRevisionChunkRows: body.postgresAlignment.sourceRevisionChunkRows,
    provenPacketChunkLineageRows: body.postgresAlignment.provenPacketChunkLineageRows,
    filesWithCurrentWorkspaceChunks: body.postgresAlignment.filesWithCurrentWorkspaceChunks,
    currentWorkspaceChunkRows: body.postgresAlignment.currentWorkspaceChunkRows,
    filesWithSymbolRegistryRows: body.postgresAlignment.filesWithSymbolRegistryRows,
    symbolRegistryRows: body.postgresAlignment.symbolRegistryRows,
    symbolRegistryRowsNormalizedSourceRevision: body.postgresAlignment.symbolRegistryRowsNormalizedSourceRevision,
    filesWithSymbolVersionRows: body.postgresAlignment.filesWithSymbolVersionRows,
    symbolVersionRowsExact: body.postgresAlignment.symbolVersionRowsExact,
    symbolVersionRowsNormalizedSourceRevision: body.postgresAlignment.symbolVersionRowsNormalizedSourceRevision,
    graphifyFileRowsNormalizedSourceRevision: body.postgresAlignment.graphifyFileRowsNormalizedSourceRevision,
    graphifyFileRowsExactSourceWorkspaceDigest: body.postgresAlignment.graphifyFileRowsExactSourceWorkspaceDigest,
    filesWithGraphifySymbols: body.postgresAlignment.filesWithGraphifySymbols,
    graphifySymbolRowsSourceRevision: body.postgresAlignment.graphifySymbolRowsSourceRevision,
    graphifySymbolRowsExactSourceWorkspaceDigest: body.postgresAlignment.graphifySymbolRowsExactSourceWorkspaceDigest,
    filesWithSourceRevisionPackets: body.postgresAlignment.filesWithSourceRevisionPackets,
    packetRowsSourceRevision: body.postgresAlignment.packetRowsSourceRevision,
    packetRowsCurrentWorkspace: body.postgresAlignment.packetRowsCurrentWorkspace,
    packetRowsWithTreeNode: body.postgresAlignment.packetRowsWithTreeNode,
    packetRowsWithSymbolId: body.postgresAlignment.packetRowsWithSymbolId,
    packetRowsWithByteSpan: body.postgresAlignment.packetRowsWithByteSpan,
    filesWithAstPathRows: body.postgresAlignment.filesWithAstPathRows,
    astPathRows: body.postgresAlignment.astPathRows,
    filesWithAstSourceRevisionRows: body.postgresAlignment.filesWithAstSourceRevisionRows,
    astSourceRevisionRows: body.postgresAlignment.astSourceRevisionRows,
    chunkByteReadback: body.postgresAlignment.chunkByteReadback,
  },
  ordinalMapSha256: body.ordinalMapSha256,
  checksum: body.checksum,
  writesPerformed: body.writesPerformed,
  canonicalAuthority: body.canonicalAuthority,
}));
