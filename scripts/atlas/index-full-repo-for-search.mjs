#!/usr/bin/env node
/**
 * index-full-repo-for-search.mjs
 *
 * Chunk + embed repo roots that are currently missing from
 * codebase_chunk_index / Qdrant codebase_chunks_768.
 *
 * Targets (relative to repo root):
 * Default roots (relative to repo root):
 *   sveltekit-frontend/  – app source, scripts, docs, memory, drizzle
 *   scripts/             – Atlas pipeline, agentic scripts, audit tools
 *   packages/            – atlas-core, parent-atlas-*, mono-repo libs
 *   crates/              – Rust code
 *   simd-bridge/         – C++ N-API bridge
 *   proto/               – gRPC / protobuf definitions
 *   docs/                 – architecture docs
 *   go/                  – Go services
 *   python/              – Python tooling
 *   services/             – additional service code
 *
 * Strategy per file:
 *   1. Split into sliding-window chunks (~800 chars, 100-char overlap)
 *   2. Embed each chunk via Ollama embeddinggemma:latest (768-dim)
 *   3. Upsert chunk metadata into PostgreSQL (semantic_768 remains Postgres-owner-only)
 *   4. Upsert embedding projection into Qdrant codebase_chunks_768 (named vector "content")
 *
 * Idempotent: uses content_hash ON CONFLICT (qdrant_id) DO UPDATE.
 * Reuses chunks only when chunk/file hashes and available diagnostic span metadata match.
 *
 * Usage:
 *   node scripts/atlas/index-full-repo-for-search.mjs --dry-run
 *   node scripts/atlas/index-full-repo-for-search.mjs --apply
 *   node scripts/atlas/index-full-repo-for-search.mjs --apply --limit=500
 *   node scripts/atlas/index-full-repo-for-search.mjs --apply --target=scripts
 *   node scripts/atlas/index-full-repo-for-search.mjs --apply --roots=sveltekit-frontend,scripts,packages
 *   node scripts/atlas/index-full-repo-for-search.mjs --dry-run --max-file-bytes=10485760
 *   node scripts/atlas/index-full-repo-for-search.mjs --dry-run --include-doc-reports
 *   node scripts/atlas/index-full-repo-for-search.mjs --dry-run --include-okf-recommendations
 *   node scripts/atlas/index-full-repo-for-search.mjs --apply --verbose
 *
 * Text-only refresh (no embeddings, no Qdrant, no Redis; inserts missing chunk rows and never
 * updates an existing row; files whose stored chunks differ from disk are skipped):
 *   node scripts/atlas/index-full-repo-for-search.mjs --lexical-insert-only --max-chunks-per-file=400
 *   node scripts/atlas/index-full-repo-for-search.mjs --lexical-insert-only --changed-files --max-chunks-per-file=400
 *   ATLAS_AUTHORIZE_LEXICAL_CHUNK_INSERT=1 node ... --lexical-insert-only --max-chunks-per-file=400 --apply
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SCAN_ROOTS, parseRoots, shouldSkipIndexPath } from './lib/repo-scan-roots.mjs';
import { filterGitIgnoredFiles } from './lib/git-ignore-file-filter-v1.mjs';
import { buildTopologyEnvelope, deriveDomainClass, deriveFeatureId, deriveCentroidKeys } from './lib/topology-ontology.mjs';
import { qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { buildChunkExtractionRecipeRevisionV1, buildChunkProvenanceMetadataV1 } from './lib/chunk-provenance-metadata-v1.mjs';
import { classifyIndexedChunkReuseV1, describeIndexCandidateV1, describeLexicalPlanV1, findEg2ContentConflictIdsV1, planLexicalInsertOnlyV1, qualifyChunksBySourceRevisionV1, WORKSPACE_REVISION_ON_CONFLICT_SQL } from './lib/indexed-chunk-reuse-v1.mjs';
import { resolveExactIndexFileTargetV1, resolveIndexFileListV1 } from './lib/exact-index-file-target-v1.mjs';
import {
  exceedsIndexFileSizeLimit,
  parseMaxIndexFileBytes,
} from './lib/index-file-size-policy-v1.mjs';
import {
  chunkLargeTextAtSourceV1,
  chunkTextAtUtf8BoundariesV1,
} from './lib/source-span-aware-chunk-metadata-v1.mjs';
import { extractRawJsonChunkSpansV1 } from './lib/raw-json-chunk-spans-v1.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dir, '../..');
const EXTRACTION_RECIPE_REVISION = buildChunkExtractionRecipeRevisionV1([
  { sourceRef: 'scripts/atlas/index-full-repo-for-search.mjs', bytes: fs.readFileSync(fileURLToPath(import.meta.url)) },
  { sourceRef: 'scripts/atlas/lib/source-span-aware-chunk-metadata-v1.mjs', bytes: fs.readFileSync(path.join(__dir, 'lib/source-span-aware-chunk-metadata-v1.mjs')) },
  { sourceRef: 'scripts/atlas/lib/chunk-source-span-v1.mjs', bytes: fs.readFileSync(path.join(__dir, 'lib/chunk-source-span-v1.mjs')) },
  { sourceRef: 'scripts/atlas/lib/chunk-provenance-metadata-v1.mjs', bytes: fs.readFileSync(path.join(__dir, 'lib/chunk-provenance-metadata-v1.mjs')) },
]);

process.stdout.on('error', (err) => {
  if (err?.code === 'EPIPE') {
    process.exit(0);
  }
  throw err;
});

// ── CLI args ──────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const APPLY     = argv.includes('--apply');
const DRY_RUN   = !APPLY;
const VERBOSE   = argv.includes('--verbose');

function getArgValue(flagName) {
  const flagIdx = argv.findIndex((arg) => arg === flagName || arg.startsWith(`${flagName}=`));
  if (flagIdx < 0) return null;
  const arg = argv[flagIdx];
  if (arg.includes('=')) {
    const value = arg.slice(flagName.length + 1);
    return value.length > 0 ? value : null;
  }
  const next = argv[flagIdx + 1];
  if (!next || next.startsWith('--')) return null;
  return next;
}

const LIMIT = Number.parseInt(getArgValue('--limit') ?? '0', 10) || 0;
const TARGET = getArgValue('--target');
const ROOTS_ARG = getArgValue('--roots');
const AST_MANIFEST_PATH = getArgValue('--ast-manifest');
const SOURCE_PLAN_PATH = getArgValue('--source-plan');
const FILE_ARG = getArgValue('--file');
const FILES_FROM = getArgValue('--files-from'); // JSON array of workspace-relative paths
const MAX_INDEX_FILE_BYTES = parseMaxIndexFileBytes(getArgValue('--max-file-bytes'));
const INCLUDE_DOC_REPORTS = argv.includes('--include-doc-reports');
const INCLUDE_OKF_RECOMMENDATIONS = argv.includes('--include-okf-recommendations');
const EMIT_DRY_RUN_CANDIDATES = argv.includes('--emit-dry-run-candidates');
const skipIndexPath = (value) => shouldSkipIndexPath(value, {
  includeDocReports: INCLUDE_DOC_REPORTS,
  includeOkfRecommendations: INCLUDE_OKF_RECOMMENDATIONS,
});

// ── Config ───────────────────────────────────────────────────────────────────
const OLLAMA_URL   = process.env.OLLAMA_URL   ?? 'http://localhost:11434';
const EMBEDDING_BACKEND = String(process.env.EMBEDDING_BACKEND ?? 'ollama').toLowerCase();
const EMBED_SERVER_URL = (process.env.EMBED_SERVER_URL ?? process.env.OLLAMA_EMBED_BASE_URL ?? 'http://127.0.0.1:8081').replace(/\/$/, '');
const QDRANT_URL   = process.env.QDRANT_URL   ?? 'http://127.0.0.1:6333';
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('DATABASE_URL_REQUIRED_FOR_FULL_REPO_INDEXER');
const REDIS_HOST   = process.env.REDIS_HOST     ?? '127.0.0.1';
const REDIS_PORT   = parseInt(process.env.REDIS_PORT ?? '6379', 10);
const REDIS_PASS   = process.env.REDIS_PASSWORD ?? process.env.REDIS_PASS ?? 'redis';
const WARM_CENTROIDS = !process.argv.includes('--no-redis');
const EMBED_MODEL  = process.env.EMBEDDINGGEMMA_MODEL ?? process.env.EMBEDDING_GEMMA_MODEL ?? 'embeddinggemma:latest';
const COLLECTION   = 'codebase_chunks_768';
// TTL for centroid keys in Redis (24h)
const CENTROID_TTL = 24 * 3600;
const CHUNK_SIZE   = 800;   // chars
const CHUNK_OVERLAP = 100;  // chars
const EMBED_BATCH  = Math.max(1, Number.parseInt(process.env.EMBED_MAX_BATCH ?? (EMBEDDING_BACKEND === 'llama_cpp_gguf' ? '64' : '8'), 10) || 8);
const EMBED_MAX_TOKENS = Math.max(1, Number.parseInt(process.env.EMBED_MAX_TOKENS ?? '512', 10) || 512);
const EMBED_MAX_BYTES = Math.max(1, Number.parseInt(process.env.EMBED_MAX_BYTES ?? '200000', 10) || 200000);
const LARGE_FILE_BYTES = 200_000;  // 200KB — switch to smart-chunking for large files
const LEXICAL_INSERT_ONLY = argv.includes('--lexical-insert-only');
const MAX_CHUNKS_ARG = getArgValue('--max-chunks-per-file');
if (MAX_CHUNKS_ARG !== null && (!LEXICAL_INSERT_ONLY || !/^[1-9]\d*$/.test(MAX_CHUNKS_ARG))) {
  throw new Error('MAX_CHUNKS_PER_FILE_REQUIRES_LEXICAL_INSERT_ONLY_AND_A_POSITIVE_INTEGER');
}
const CHANGED_FILES = argv.includes('--changed-files');
if (CHANGED_FILES && !LEXICAL_INSERT_ONLY) {
  throw new Error('CHANGED_FILES_REQUIRES_LEXICAL_INSERT_ONLY');
}
// cap chunks per file even for large ones
const MAX_CHUNKS_PER_FILE = MAX_CHUNKS_ARG === null ? 50 : Number.parseInt(MAX_CHUNKS_ARG, 10);
const GENERATED_PATTERNS = [
  /\.pb\.go$/i,
  /\.generated\./i,
  /\/generated\//i,
  /package-lock\.json$/i,
  /pnpm-lock\.yaml$/i,
];

const AST_MAX_CHUNK_CHARS = 12_000;
let AST_MANIFEST = new Map();

// ── Scan targets ─────────────────────────────────────────────────────────────
const SCAN_DIRS = TARGET
  ? [TARGET]
  : [...new Set([
    ...(ROOTS_ARG ? parseRoots(ROOTS_ARG) : DEFAULT_SCAN_ROOTS),
    ...(INCLUDE_OKF_RECOMMENDATIONS ? ['.okf'] : []),
  ])];

const INDEXABLE_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs',
  '.svelte', '.go', '.rs', '.py', '.proto', '.obo',
  '.md', '.sql', '.json', '.toml', '.yaml', '.yml',
  '.cc', '.cpp', '.h', '.hpp', '.c', '.cu', '.cuh', '.sh', '.ps1',
]);

// ── Helpers ───────────────────────────────────────────────────────────────────
function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

// A claimed revision (from an AST observation row) must equal the bytes this writer just read; otherwise fail closed.
function assertClaimedRevision(claimed, actual, relPath) {
  if (claimed == null) return actual;
  if (claimed !== actual) throw new Error(`SOURCE_REVISION_MISMATCH:${relPath}:claimed=${claimed}:actual=${actual}`);
  return actual;
}

function hashToUuid(hex) {
  const clean = String(hex ?? '').replace(/[^a-f0-9]/gi, '').padEnd(32, '0').slice(0, 32).split('');
  clean[12] = '4';
  clean[16] = ((parseInt(clean[16], 16) & 0x3) | 0x8).toString(16);
  return [
    clean.slice(0, 8).join(''),
    clean.slice(8, 12).join(''),
    clean.slice(12, 16).join(''),
    clean.slice(16, 20).join(''),
    clean.slice(20, 32).join(''),
  ].join('-');
}

function detectLanguage(ext) {
  const m = {
    '.ts': 'typescript', '.tsx': 'typescript',
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
    '.svelte': 'svelte', '.go': 'go', '.rs': 'rust',
    '.py': 'python', '.md': 'markdown', '.sql': 'sql',
    '.json': 'json', '.toml': 'toml', '.yaml': 'yaml', '.yml': 'yaml',
    '.cc': 'cpp', '.cpp': 'cpp', '.h': 'cpp', '.hpp': 'cpp', '.c': 'c',
  };
  return m[ext] ?? 'text';
}

/** Split text into overlapping windows */
function chunkText(text, size, overlap) {
  return chunkTextAtUtf8BoundariesV1(text, size, overlap);
}

function isGeneratedFile(relPath) {
  return GENERATED_PATTERNS.some((pattern) => pattern.test(relPath));
}

function normalizeRepoPath(value) {
  return String(value ?? '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/^\//, '');
}

function astManifestKeys(relPath) {
  const normalized = normalizeRepoPath(relPath);
  const keys = [normalized];
  if (normalized.startsWith('sveltekit-frontend/')) {
    keys.push(normalized.slice('sveltekit-frontend/'.length));
  }
  if (normalized.startsWith('sveltekit-frontend/src/lib/')) {
    keys.push(`$lib/${normalized.slice('sveltekit-frontend/src/lib/'.length)}`);
  }
  if (normalized.startsWith('sveltekit-frontend/src/routes/')) {
    keys.push(`$routes/${normalized.slice('sveltekit-frontend/src/routes/'.length)}`);
  }
  if (normalized.startsWith('src/')) {
    keys.push(`sveltekit-frontend/${normalized}`);
    keys.push(`$lib/${normalized.slice('src/'.length)}`);
  }
  return [...new Set(keys)];
}

function astRowsForPath(relPath) {
  for (const key of astManifestKeys(relPath)) {
    const rows = AST_MANIFEST.get(key);
    if (rows?.length) return rows;
  }
  return [];
}

function firstValue(row, names) {
  for (const name of names) {
    if (row?.[name] !== undefined && row?.[name] !== null && row[name] !== '') return row[name];
  }
  return null;
}

function byteOffset(row, side) {
  const direct = firstValue(row, side === 'start'
    ? ['start_byte', 'startByte', 'byte_start', 'byteStart']
    : ['end_byte', 'endByte', 'byte_end', 'byteEnd']);
  if (direct !== null) return Number(direct);
  const nested = row?.range?.[side] ?? row?.span?.[side] ?? row?.byte_range?.[side];
  if (typeof nested === 'number') return nested;
  if (nested && typeof nested === 'object') {
    return Number(firstValue(nested, ['byte', 'offset', 'index']));
  }
  return Number.NaN;
}

/**
 * Load an optional AST observation JSONL artifact. The artifact is an input
 * projection only; it does not become structural authority and rows without
 * exact byte spans are ignored so text fallback remains available.
 */
function loadAstManifest(filePath) {
  if (!filePath) return new Map();
  const absolutePath = path.isAbsolute(filePath) ? filePath : path.resolve(REPO_ROOT, filePath);
  const bySource = new Map();
  const lines = fs.readFileSync(absolutePath, 'utf8').split(/\r?\n/);

  for (const line of lines) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const sourceRef = normalizeRepoPath(firstValue(row, ['source_ref', 'sourceRef', 'relative_path', 'relativePath', 'file_path', 'filePath', 'file', 'path']));
    const startByte = byteOffset(row, 'start');
    const endByte = byteOffset(row, 'end');
    if (!sourceRef || !Number.isInteger(startByte) || !Number.isInteger(endByte) || endByte <= startByte) continue;
    const item = {
      source_ref: sourceRef,
      start_byte: startByte,
      end_byte: endByte,
      node_kind: firstValue(row, ['node_kind', 'nodeKind', 'documentKind', 'kind']) ?? 'AST_DECLARATION',
      symbol_name: firstValue(row, ['symbol_name', 'symbolName', 'qualified_symbol', 'qualifiedSymbol', 'name', 'symbol']),
      tree_node_id: firstValue(row, ['tree_node_id', 'treeNodeId']),
      symbol_version_id: firstValue(row, ['symbol_version_id', 'symbolVersionId']),
      source_revision: firstValue(row, ['source_revision', 'sourceRevision']),
      workspace_revision: firstValue(row, ['workspace_revision', 'workspaceRevision']),
      signature: firstValue(row, ['normalized_signature', 'normalizedSignature', 'signature']),
      direct_members: firstValue(row, ['direct_members', 'directMembers', 'members']),
      ast_content_hash: firstValue(row, ['content_hash', 'contentHash', 'source_content_hash', 'sourceContentHash']),
      ast_status: firstValue(row, ['ast_status', 'astStatus']) ?? 'PARSED',
    };
    const rows = bySource.get(sourceRef) ?? [];
    rows.push(item);
    bySource.set(sourceRef, rows);
  }

  for (const rows of bySource.values()) {
    rows.sort((a, b) => a.start_byte - b.start_byte || b.end_byte - a.end_byte);
  }
  return bySource;
}

function buildAstChunks(text, relPath, rows) {
  if (!rows?.length) return [];
  const chunks = [];
  for (const row of rows.slice(0, MAX_CHUNKS_PER_FILE)) {
    if (row.start_byte < 0 || row.end_byte > Buffer.byteLength(text, 'utf8')) continue;
    const prefix = Buffer.from(text, 'utf8').subarray(0, row.start_byte).toString('utf8');
    const body = Buffer.from(text, 'utf8').subarray(row.start_byte, row.end_byte).toString('utf8');
    if (!body.trim() || body.length > AST_MAX_CHUNK_CHARS) continue;
    chunks.push({
      text: body,
      start: prefix.length,
      end: prefix.length + body.length,
      sourceByteStart: row.start_byte,
      sourceByteEnd: row.end_byte,
      chunk_kind: 'ast-declaration',
      chunk_source: 'AST_DECLARATION',
      ast_status: row.ast_status,
      node_kind: row.node_kind,
      symbol_name: row.symbol_name,
      tree_node_id: row.tree_node_id,
      symbol_version_id: row.symbol_version_id,
      source_revision: row.source_revision,
      workspace_revision: row.workspace_revision,
      signature: row.signature,
      direct_members: row.direct_members,
      ast_content_hash: row.ast_content_hash,
      source_ref: relPath,
    });
  }
  return chunks;
}

/**
 * Smart chunk large JSON files.
 * Tries to parse and extract top-level keys/arrays as semantic chunks.
 * Falls back to sliding window on parse failure.
 * Limits output to MAX_CHUNKS_PER_FILE entries.
 */
function chunkLargeJson(text, sourceBytes, maxChunks = MAX_CHUNKS_PER_FILE) {
  try {
    const obj = JSON.parse(text);
    const chunks = extractRawJsonChunkSpansV1(sourceBytes, {
      maxChunks,
      maxChunkBytes: Array.isArray(obj) ? CHUNK_SIZE * 2 : CHUNK_SIZE,
    });
    if (chunks.length > 0) return chunks;
  } catch { /* fall through to sliding window */ }

  // Fallback: sliding window capped at MAX_CHUNKS_PER_FILE
  return chunkText(text, CHUNK_SIZE, CHUNK_OVERLAP).slice(0, maxChunks);
}

/**
 * Smart chunk for any large non-JSON file.
 * Splits on logical boundaries (function/class/## headers) where possible.
 * Falls back to uniform windows capped at MAX_CHUNKS_PER_FILE.
 */
function chunkLargeText(text, ext, maxChunks = MAX_CHUNKS_PER_FILE) {
  return chunkLargeTextAtSourceV1(text, {
    size: CHUNK_SIZE,
    overlap: CHUNK_OVERLAP,
    maxChunks,
  });
}

function estimateEmbeddingTokens(text) {
  // Conservative approximation for queue admission; llama.cpp remains the
  // authority on the actual tokenizer and server-side microbatch capacity.
  return Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 4));
}

function nextEmbeddingBatch(chunks, offset) {
  const batch = [];
  let tokenCount = 0;
  let byteCount = 0;
  for (let index = offset; index < chunks.length && batch.length < EMBED_BATCH; index += 1) {
    const chunk = chunks[index];
    const nextTokens = estimateEmbeddingTokens(chunk.content);
    const nextBytes = Buffer.byteLength(chunk.content, 'utf8');
    if (batch.length > 0 && (tokenCount + nextTokens > EMBED_MAX_TOKENS || byteCount + nextBytes > EMBED_MAX_BYTES)) break;
    batch.push(chunk);
    tokenCount += nextTokens;
    byteCount += nextBytes;
  }
  return { batch, tokenCount, byteCount };
}

/** Walk a directory, returning relative paths */
function walk(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const relativePath = path.relative(REPO_ROOT, abs).split(path.sep).join('/');
    if (skipIndexPath(entry.name) || skipIndexPath(relativePath)) continue;
    if (entry.isDirectory()) {
      walk(abs, results);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (INDEXABLE_EXTS.has(ext)) {
        results.push(abs);
      }
    }
  }
  return results;
}

// ── Embedding ─────────────────────────────────────────────────────────────────
let ggufFallbackLogged = false;

function embeddingsFromResponse(data) {
  if (Array.isArray(data?.embeddings)) return data.embeddings;
  if (Array.isArray(data?.data)) return data.data.map((item) => item?.embedding ?? null);
  if (Array.isArray(data?.embedding)) return [data.embedding];
  return [];
}

async function requestEmbeddingBatch(url, body, label) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`${label} embed ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const embeddings = embeddingsFromResponse(await response.json());
  const expected = body.input?.length ?? 1;
  if (embeddings.length !== expected) {
    throw new Error(`${label} embedding count mismatch: got ${embeddings.length}, expected ${expected}`);
  }
  for (const [index, embedding] of embeddings.entries()) {
    if (!Array.isArray(embedding) || embedding.length !== 768 || embedding.some((value) => !Number.isFinite(value))) {
      throw new Error(`${label} embedding ${index} is not a finite 768-dimensional vector`);
    }
    const normSquared = embedding.reduce((sum, value) => sum + value * value, 0);
    if (!Number.isFinite(normSquared) || normSquared < 0.98 || normSquared > 1.02) {
      throw new Error(`${label} embedding ${index} is not L2-normalized: normSquared=${normSquared}`);
    }
  }
  return embeddings;
}

/** Ollama and its EG1 model are retired: this script no longer makes vectors. */
async function embedBatch() {
  throw new Error('EG1_OLLAMA_EMBEDDING_RETIRED');
}

// ── Qdrant upsert ─────────────────────────────────────────────────────────────
async function upsertQdrant(pointId, vector, payload) {
  const r = await fetch(`${QDRANT_URL}/collections/${COLLECTION}/points?wait=false`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ points: [{ id: pointId, vector: { content: vector }, payload }] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) {
    const body = await r.text();
    throw new Error(`Qdrant upsert ${r.status}: ${body.slice(0, 200)}`);
  }
}

// ── Postgres upsert ───────────────────────────────────────────────────────────
async function upsertPostgresMetadata(pool, chunk, { insertOnly = false } = {}) {
  const sql = `INSERT INTO codebase_chunk_index
       (qdrant_id, chunk_id, relative_path, source_ref,
        content,
        domain, tags, metadata,
        language, extension, embedding_model, embedding_dimension, content_hash,
        file_content_hash, content_hash_scope, content_hash_algorithm,
        content_hash_length, content_hash_version,
        line_start, line_end, source_revision, workspace_revision, indexed_at, updated_at)
     VALUES ($1, $2, $3, $3, $4,
             $5, $6::jsonb, $7::jsonb,
             $8, $9, $10, $11, $12,
             $13, $14, $15, $16, $17,
             $18, $19, $20, $21, NOW(), NOW())
     ON CONFLICT (qdrant_id) DO UPDATE SET
       content           = EXCLUDED.content,
       source_ref       = EXCLUDED.source_ref,
       content_hash      = EXCLUDED.content_hash,
       file_content_hash = EXCLUDED.file_content_hash,
       content_hash_scope = EXCLUDED.content_hash_scope,
       content_hash_algorithm = EXCLUDED.content_hash_algorithm,
       content_hash_length = EXCLUDED.content_hash_length,
       content_hash_version = EXCLUDED.content_hash_version,
       line_start        = EXCLUDED.line_start,
       line_end          = EXCLUDED.line_end,
       source_revision   = EXCLUDED.source_revision,
       workspace_revision = ${WORKSPACE_REVISION_ON_CONFLICT_SQL},
       domain            = EXCLUDED.domain,
       tags              = EXCLUDED.tags,
       metadata          = EXCLUDED.metadata || CASE
         WHEN codebase_chunk_index.metadata ? 'packet_key'
           AND codebase_chunk_index.metadata->>'packet_key' IS DISTINCT FROM codebase_chunk_index.qdrant_id::text
         THEN jsonb_build_object('packet_key', codebase_chunk_index.metadata->'packet_key')
         ELSE '{}'::jsonb
       END,
       updated_at        = NOW()
     WHERE codebase_chunk_index.content IS NOT DISTINCT FROM EXCLUDED.content
        OR NOT EXISTS (
          SELECT 1 FROM codebase_chunk_eg2_embeddings e
           WHERE e.source_id = codebase_chunk_index.id)`;
  const result = await pool.query(
    insertOnly
      ? `${sql.slice(0, sql.indexOf('ON CONFLICT (qdrant_id)'))}ON CONFLICT (qdrant_id) DO NOTHING`
      : sql,
    [
      chunk.qdrant_id,
      chunk.chunk_id,
      chunk.relative_path,
      chunk.content,
      chunk.domain_class ?? null,
      JSON.stringify(chunk.qdrant_tags ?? []),
      JSON.stringify(chunk.metadata ?? {}),
      chunk.language,
      chunk.extension,
      insertOnly ? null : EMBED_MODEL,
      insertOnly ? null : 768,
      chunk.content_hash,
      // file_content_hash: whole-file sha256(text), already computed once per file as
      // chunk.file_hash (see processFile) -- same formula the backfill/parity-proof scripts
      // use (sha256 of the file's real bytes). Written per parent-atlas-chunk-index-whole-file-hash
      // task 5.1 so NEW rows from this writer no longer depend on the one-time backfill.
      chunk.file_hash ?? null,
      // content_hash metadata: this writer's content_hash is chunk-scoped, full (unsliced)
      // sha256 hex -- confirmed by reading this file's own contentHash formula (task 1.2 audit),
      // never inferred from the hash string's length alone.
      'chunk',
      'sha256',
      64,
      1,
      chunk.line_start ?? null,
      chunk.line_end ?? null,
      chunk.source_revision ?? null,
      chunk.workspace_revision ?? null,
    ]
  );
  if (result.rowCount !== 1) {
    throw new Error(`EG2_VECTOR_CONTENT_CONFLICT:${chunk.chunk_id}`);
  }
}

// Stored rows that own an EG2 vector but whose text no longer matches this file's chunks.
async function eg2ContentConflicts(pool, chunks) {
  if (chunks.length === 0) return [];
  const res = await pool.query(
    `SELECT c.qdrant_id, c.content,
            EXISTS (SELECT 1 FROM codebase_chunk_eg2_embeddings e WHERE e.source_id = c.id) AS has_eg2_vector
       FROM codebase_chunk_index c
      WHERE c.qdrant_id = ANY($1)`,
    [chunks.map((chunk) => chunk.qdrant_id)]
  );
  return findEg2ContentConflictIdsV1(chunks, res.rows);
}

// ── Skip check — exact content and file identity readback ──────────────────────
async function alreadyIndexed(pool, chunks) {
  if (chunks.length === 0) return new Map();
  const res = await pool.query(
    `SELECT qdrant_id, content_hash, file_content_hash, source_revision, workspace_revision, metadata
       FROM codebase_chunk_index
      WHERE qdrant_id = ANY($1)`,
    [chunks.map((chunk) => chunk.qdrant_id)]
  );
  return new Map(
    classifyIndexedChunkReuseV1(chunks, res.rows).map((entry) => [entry.qdrant_id, entry])
  );
}

async function planLexicalFile(pool, chunks) {
  if (chunks.length === 0) return planLexicalInsertOnlyV1(chunks, []);
  const stored = await pool.query(
    `SELECT qdrant_id, content, file_content_hash
       FROM codebase_chunk_index
      WHERE qdrant_id = ANY($1)`,
    [chunks.map((chunk) => chunk.qdrant_id)]
  );
  return planLexicalInsertOnlyV1(chunks, stored.rows);
}

const CHANGED_PLAN_STATUS = {
  NEW_FILE: 'CHANGED_NEW_REVISION',
  MISSING_CHUNKS: 'CHANGED_REVISION_PARTIAL',
  NOTHING_MISSING: 'CHANGED_REVISION_ALREADY_STORED',
};

async function refreshFileLexicalInsertOnly(pool, chunks, stats, relPath) {
  let { status, insert } = await planLexicalFile(pool, chunks);
  if (status === 'CHANGED_ON_DISK' && CHANGED_FILES) {
    chunks = qualifyChunksBySourceRevisionV1(chunks);
    const plan = await planLexicalFile(pool, chunks);
    status = CHANGED_PLAN_STATUS[plan.status] ?? plan.status;
    insert = plan.insert;
  }
  if (DRY_RUN && EMIT_DRY_RUN_CANDIDATES) {
    console.log(JSON.stringify({
      event: 'ATLAS_INDEX_DRY_RUN_CANDIDATE_BATCH',
      mode: 'LEXICAL_INSERT_ONLY',
      sourceRef: relPath,
      fileDisposition: status,
      candidates: describeLexicalPlanV1(chunks, { status, insert }),
      canonicalAuthority: false,
      productionAdmission: false,
      trainingEligible: false,
      writesPerformed: false,
    }));
  }
  const bucket = (stats.lexical[status] ??= { files: 0, chunks: 0 });
  bucket.files++;
  bucket.chunks += insert.length;
  if (VERBOSE && insert.length > 0) console.log(`  [${status}] ${relPath} +${insert.length}`);
  if (insert.length === 0) {
    stats.skipped++;
    stats.skippedReasons[status] = (stats.skippedReasons[status] ?? 0) + 1;
    return;
  }
  if (DRY_RUN) {
    stats.files++;
    stats.chunks += insert.length;
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const chunk of insert) await upsertPostgresMetadata(client, chunk, { insertOnly: true });
    await client.query('COMMIT');
    stats.files++;
    stats.chunks += insert.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    stats.errors += insert.length;
    console.error(`  ✗ ${relPath}: ${err.message}`);
  } finally {
    client.release();
  }
}

// ── Process one file ──────────────────────────────────────────────────────────
async function processFile(
  absPath,
  pool,
  stats,
  sourceRefOverride = null,
  sourceBindingOverride = null
) {
  const relPath = normalizeRepoPath(
    sourceBindingOverride?.sourceRef ?? sourceRefOverride ?? path.relative(REPO_ROOT, absPath)
  );
  const ext = path.extname(absPath).toLowerCase();
  const lang = detectLanguage(ext);

  let fileSize = 0;
  try {
    fileSize = fs.statSync(absPath).size;
  } catch {
    return;
  }

  if (exceedsIndexFileSizeLimit(fileSize, MAX_INDEX_FILE_BYTES)) {
    stats.skippedLargeFiles++;
    stats.skippedLargeFileBytes += fileSize;
    if (VERBOSE)
      console.log(`  [skip-large-file] ${relPath} (${fileSize} bytes > ${MAX_INDEX_FILE_BYTES})`);
    return;
  }

  let text;
  let sourceBytes;
  try {
    sourceBytes = fs.readFileSync(absPath);
    text = sourceBytes.toString('utf8');
  } catch {
    return; // binary or unreadable
  }

  // Skip tiny files (less than 40 chars)
  if (text.trim().length < 40) return;

  const fileHash = crypto.createHash('sha256').update(sourceBytes).digest('hex');
  // ATLAS-SOURCE-REVISION-01: canonical source_revision = sha256 of the exact bytes read here (not the decoded text).
  const sourceRevision = `sha256:${crypto.createHash('sha256').update(sourceBytes).digest('hex')}`;
  if (sourceBindingOverride) {
    const admittedSourceRevision = sourceBindingOverride.sourceRevision;
    const admittedWorkspaceRevision = sourceBindingOverride.workspaceRevision;
    if (!admittedSourceRevision || !admittedWorkspaceRevision) {
      throw new Error(`SOURCE_PLAN_REVISION_MISSING:${relPath}`);
    }
    if (admittedSourceRevision !== sourceRevision) {
      throw new Error(
        `SOURCE_PLAN_SOURCE_REVISION_MISMATCH:${relPath}:planned=${admittedSourceRevision}:actual=${sourceRevision}`
      );
    }
  }
  const admittedWorkspaceRevision = sourceBindingOverride?.workspaceRevision ?? null;
  const isLarge = fileSize > LARGE_FILE_BYTES;
  const maxChunks = isGeneratedFile(relPath) ? 10 : MAX_CHUNKS_PER_FILE;

  // Prefer exact AST declaration spans when a reviewed artifact supplied them.
  // Files without valid observations retain the existing text fallback.
  const astChunks = buildAstChunks(text, relPath, astRowsForPath(relPath));
  let rawChunks = astChunks;
  if (rawChunks.length === 0 && isLarge) {
    if (ext === '.json') {
      rawChunks = chunkLargeJson(text, sourceBytes, maxChunks);
      if (VERBOSE)
        console.log(
          `  [large-json] ${relPath} (${(fileSize / 1024).toFixed(0)}KB) → ${rawChunks.length} semantic chunks`
        );
    } else {
      rawChunks = chunkLargeText(text, ext, maxChunks);
      if (VERBOSE)
        console.log(
          `  [large-text] ${relPath} (${(fileSize / 1024).toFixed(0)}KB) → ${rawChunks.length} para chunks`
        );
    }
  } else if (rawChunks.length === 0) {
    rawChunks = chunkText(text, CHUNK_SIZE, CHUNK_OVERLAP).slice(0, maxChunks);
  }

  // Build chunk metadata
  const chunks = rawChunks.map((c, idx) => {
    const sourceSpan = qualifyChunkSourceSpanV1({
      sourceBytes,
      chunkContent: c.text,
      sourceRef: relPath,
      ...(Number.isSafeInteger(c.sourceByteStart) && Number.isSafeInteger(c.sourceByteEnd)
        ? { startByte: c.sourceByteStart, endByte: c.sourceByteEnd }
        : {}),
    });
    const contentHash = sha256(`${relPath}:${idx}:${c.text}`);
    const qdrantId = hashToUuid(sha256(`fullrepo:${relPath}:${idx}`));
    const titleId = path.basename(relPath).replace(/\.[^.]+$/, '') || 'file';
    const featureId =
      deriveFeatureId({
        source_ref: relPath,
        file_path: relPath,
        relative_path: relPath,
        feature_label: titleId,
        title_id: titleId,
      }) || `fullrepo.${lang}`;
    const domainClass = deriveDomainClass({
      source_ref: relPath,
      file_path: relPath,
      feature_id: featureId,
      feature_label: titleId,
      title_id: titleId,
      summary_text: c.text,
    });
    const topology = buildTopologyEnvelope({
      domain_class: domainClass,
      feature_id: featureId,
      title_id: titleId,
      som_cluster: null,
      community_id: null,
    });
    // Approximate line numbers from char offsets
    const lineStart = Number.isSafeInteger(c.start)
      ? text.slice(0, c.start).split('\n').length
      : null;
    const lineEnd = Number.isSafeInteger(c.end) ? text.slice(0, c.end).split('\n').length : null;
    return {
      qdrant_id: qdrantId,
      chunk_id: `fullrepo:${relPath}:${idx}`,
      relative_path: relPath,
      content: c.text,
      content_hash: contentHash,
      feature_id: featureId,
      domain_class: domainClass,
      language: lang,
      extension: ext,
      line_start: lineStart,
      line_end: lineEnd,
      file_hash: fileHash,
      key_path: c.key_path ?? null,
      chunk_kind: c.chunk_kind ?? (isLarge ? 'large-text' : 'text'),
      chunk_source: c.chunk_source ?? 'TEXT_FALLBACK',
      ast_status: c.ast_status ?? (astChunks.length > 0 ? 'PARSED' : 'UNAVAILABLE'),
      node_kind: c.node_kind ?? null,
      symbol_name: c.symbol_name ?? null,
      tree_node_id: c.tree_node_id ?? null,
      symbol_version_id: c.symbol_version_id ?? null,
      source_revision: assertClaimedRevision(c.source_revision, sourceRevision, relPath),
      workspace_revision: admittedWorkspaceRevision ?? c.workspace_revision ?? null,
      signature: c.signature ?? null,
      direct_members: c.direct_members ?? null,
      ast_content_hash: c.ast_content_hash ?? null,
      topology,
      qdrant_tags: [
        domainClass,
        featureId,
        lang,
        ext.replace(/^\./, ''),
        c.chunk_kind ?? (isLarge ? 'large-text' : 'text'),
        'repo-chunk',
        'qdrant',
        'vector',
        'search',
        'fullrepo',
      ].filter(Boolean),
      metadata: {
        domain_class: domainClass,
        feature_id: featureId,
        packet_key: null,
        qdrant_id: qdrantId,
        key_path: c.key_path ?? null,
        chunk_kind: c.chunk_kind ?? (isLarge ? 'large-text' : 'text'),
        chunk_source: c.chunk_source ?? 'TEXT_FALLBACK',
        ast_status: c.ast_status ?? (astChunks.length > 0 ? 'PARSED' : 'UNAVAILABLE'),
        node_kind: c.node_kind ?? null,
        symbol_name: c.symbol_name ?? null,
        tree_node_id: c.tree_node_id ?? null,
        symbol_version_id: c.symbol_version_id ?? null,
        source_revision: assertClaimedRevision(c.source_revision, sourceRevision, relPath),
        workspace_revision: admittedWorkspaceRevision ?? c.workspace_revision ?? null,
        signature: c.signature ?? null,
        direct_members: c.direct_members ?? null,
        ast_content_hash: c.ast_content_hash ?? null,
        topology,
        qdrant_tags: [
          domainClass,
          featureId,
          lang,
          ext.replace(/^\./, ''),
          c.chunk_kind ?? (isLarge ? 'large-text' : 'text'),
          'repo-chunk',
          'qdrant',
          'vector',
          'search',
          'fullrepo',
        ].filter(Boolean),
        source_ref: relPath,
        ...buildChunkProvenanceMetadataV1({
          sourceSpan,
          extractionRecipeRevision: EXTRACTION_RECIPE_REVISION,
          tokenizerRevision: null,
        }),
      },
    };
  });

  if (LEXICAL_INSERT_ONLY) {
    await refreshFileLexicalInsertOnly(pool, chunks, stats, relPath);
    return;
  }

  // Reuse only rows whose current content, file digest, and available span match.
  const indexedReuse = await alreadyIndexed(pool, chunks);
  const toIndex = chunks.filter((c) => !indexedReuse.get(c.qdrant_id)?.reusable);
  for (const chunk of toIndex) {
    const status = indexedReuse.get(chunk.qdrant_id)?.status ?? 'STORED_ROW_MISSING';
    stats.reuseReasons[status] = (stats.reuseReasons[status] ?? 0) + 1;
  }

  if (VERBOSE && astChunks.length > 0) {
    console.log(
      `  [ast] ${relPath} -> ${astChunks.length} declaration chunks (alias-resolved manifest)`
    );
  }

  if (toIndex.length === 0) {
    stats.skipped++;
    stats.skippedReasons.ALREADY_INDEXED = (stats.skippedReasons.ALREADY_INDEXED ?? 0) + 1;
    return;
  }

  // Checked before any Qdrant or PostgreSQL write, and for the whole file, so a file is
  // never left half re-chunked.
  const eg2Conflicts = await eg2ContentConflicts(pool, toIndex);
  const conflictIds = new Set(eg2Conflicts);
  if (DRY_RUN && EMIT_DRY_RUN_CANDIDATES) {
    console.log(JSON.stringify({
      event: 'ATLAS_INDEX_DRY_RUN_CANDIDATE_BATCH',
      sourceRef: relPath,
      fileDisposition: conflictIds.size > 0 ? 'FILE_REFUSED_EG2_CONFLICT' : 'DRY_RUN_ELIGIBLE',
      candidates: chunks.map((chunk) => ({
        ...describeIndexCandidateV1(chunk),
        reuseStatus: indexedReuse.get(chunk.qdrant_id)?.status ?? 'STORED_ROW_MISSING',
        reusable: indexedReuse.get(chunk.qdrant_id)?.reusable === true,
        requiresIndex: indexedReuse.get(chunk.qdrant_id)?.reusable !== true,
        eg2VectorConflict: conflictIds.has(chunk.qdrant_id),
        candidateDisposition: conflictIds.has(chunk.qdrant_id)
          ? 'EG2_VECTOR_CONTENT_CONFLICT'
          : indexedReuse.get(chunk.qdrant_id)?.reusable === true
            ? 'EXACT_REUSE'
            : conflictIds.size > 0
              ? 'FILE_REFUSED_EG2_CONFLICT'
              : 'DRY_RUN_ELIGIBLE',
      })),
    }));
  }
  if (eg2Conflicts.length > 0) {
    stats.reuseReasons.EG2_VECTOR_CONTENT_CONFLICT =
      (stats.reuseReasons.EG2_VECTOR_CONTENT_CONFLICT ?? 0) + eg2Conflicts.length;
    stats.eg2ConflictChunks += eg2Conflicts.length;
    stats.skipped++;
    stats.skippedReasons.EG2_VECTOR_CONTENT_CONFLICT =
      (stats.skippedReasons.EG2_VECTOR_CONTENT_CONFLICT ?? 0) + 1;
    if (DRY_RUN) {
      console.warn(JSON.stringify({
        event: 'ATLAS_INDEX_EG2_CONFLICT_CANDIDATES',
        sourceRef: relPath,
        candidates: toIndex
          .filter((chunk) => conflictIds.has(chunk.qdrant_id))
          .map((chunk) => ({
            chunkId: chunk.chunk_id,
            qdrantId: chunk.qdrant_id,
            sourceRevision: chunk.source_revision,
            workspaceRevision: chunk.workspace_revision,
            expectedContentHash: chunk.content_hash,
            expectedSourceSpan: chunk.metadata?.source_span ?? null,
            extractionRecipeRevision: chunk.metadata?.extraction_recipe_revision ?? null,
            tokenizerRevision: chunk.metadata?.tokenizer_revision ?? null,
          })),
      }));
    }
    console.warn(
      `  [refused] ${relPath}: EG2_VECTOR_CONTENT_CONFLICT on ${eg2Conflicts.length} chunk(s); no rows written`
    );
    return;
  }

  if (DRY_RUN) {
    if (VERBOSE) console.log(`  [dry-run] ${relPath} → ${toIndex.length} chunks`);
    if (VERBOSE && toIndex.length > 0) {
      console.log(`  [dry-run] reuse disposition: ${JSON.stringify(stats.reuseReasons)}`);
    }
    stats.files++;
    stats.chunks += toIndex.length;
    // Accumulate domain/feature counts for dry-run ontology report (no embeddings)
    for (const chunk of toIndex) {
      stats.domainCounts[chunk.domain_class] = (stats.domainCounts[chunk.domain_class] ?? 0) + 1;
      stats.centroidAcc[chunk.domain_class] = stats.centroidAcc[chunk.domain_class] ?? [];
      if (!stats.featureCentroidAcc[chunk.feature_id])
        stats.featureCentroidAcc[chunk.feature_id] = [];
      stats.featureCentroidAcc[chunk.feature_id].push(1); // placeholder — dry-run has no vectors
    }
    return;
  }

  // Embed in micro-batches
  let succeededChunks = 0;
  for (let i = 0; i < toIndex.length; ) {
    const admission = nextEmbeddingBatch(toIndex, i);
    const batch = admission.batch;
    if (batch.length === 0) break;
    i += batch.length;
    if (VERBOSE) {
      console.log(
        `  [embed-batch] docs=${batch.length} estimated_tokens=${admission.tokenCount} bytes=${admission.byteCount}`
      );
    }
    let embeddings;
    try {
      embeddings = await embedBatch(batch.map((chunk) => chunk.content));
    } catch (err) {
      if (VERBOSE) console.error(`  ERROR embedding batch ${relPath}: ${err.message}`);
      stats.errors += batch.length;
      continue;
    }

    await Promise.all(
      batch.map(async (chunk, batchIndex) => {
        try {
          const embedding = embeddings[batchIndex];
          if (!embedding || embedding.length !== 768) {
            stats.errors++;
            return;
          }
          const centroidKeys = deriveCentroidKeys({
            domain_class: chunk.domain_class,
            feature_id: chunk.feature_id,
            source_ref: chunk.relative_path,
          });
          const payload = {
            path: chunk.relative_path,
            file_path: chunk.relative_path,
            source_ref: chunk.relative_path,
            packet_key: null,
            qdrant_id: chunk.qdrant_id,
            feature_id: chunk.feature_id,
            domain_class: chunk.domain_class,
            topology: chunk.topology,
            language: chunk.language,
            kind: chunk.chunk_kind,
            chunk_id: chunk.chunk_id,
            key_path: chunk.key_path,
            content: chunk.content.slice(0, 500),
            qdrant_tags: chunk.qdrant_tags,
            representation_id: 'semantic_768',
            representation_name: 'semantic_768',
            representation_revision: 'semantic_768@v1',
            embedding_dimension: 768,
            model_revision: EMBED_MODEL,
            content_hash: chunk.content_hash,
            chunk_source: chunk.chunk_source,
            ast_status: chunk.ast_status,
            node_kind: chunk.node_kind,
            symbol_name: chunk.symbol_name,
            tree_node_id: chunk.tree_node_id,
            symbol_version_id: chunk.symbol_version_id,
            signature: chunk.signature,
            direct_members: chunk.direct_members,
            ast_content_hash: chunk.ast_content_hash,
            ...(chunk.source_revision ? { source_revision: chunk.source_revision } : {}),
            ...(chunk.workspace_revision ? { workspace_revision: chunk.workspace_revision } : {}),
            repo: 'deeds-web-app',
            // centroid routing hints — used by HyperRAG/RRF to find related clusters
            routing_hints: {
              domain_centroid_key: centroidKeys.domain_centroid_key,
              feature_centroid_key: centroidKeys.feature_centroid_key,
            },
          };
          await upsertQdrant(chunk.qdrant_id, embedding, payload);
          // This broad filesystem indexer cannot establish admitted workspace/source
          // lineage. Keep its vector in Qdrant as a projection; do not promote it into
          // PostgreSQL's canonical semantic_768 column.
          await upsertPostgresMetadata(pool, chunk);
          stats.chunks++;
          succeededChunks++;
          // Accumulate for Redis centroid warming (post-run)
          stats.centroidAcc[chunk.domain_class] = stats.centroidAcc[chunk.domain_class] ?? [];
          stats.centroidAcc[chunk.domain_class].push(embedding);
          stats.featureCentroidAcc[chunk.feature_id] =
            stats.featureCentroidAcc[chunk.feature_id] ?? [];
          stats.featureCentroidAcc[chunk.feature_id].push(embedding);
          stats.domainCounts[chunk.domain_class] =
            (stats.domainCounts[chunk.domain_class] ?? 0) + 1;
        } catch (err) {
          if (VERBOSE)
            console.error(`  ERROR ${chunk.relative_path}:${chunk.chunk_id}: ${err.message}`);
          stats.errors++;
        }
      })
    );
  }
  stats.files++;
  // Report actual successes, not attempted count -- confirmed live 2026-08-26
  // this previously logged toIndex.length unconditionally even when some
  // chunks failed (e.g. AGENTS.md: 40 attempted, 10 "input length exceeds
  // context length" errors, only 30 rows actually written -- but the old
  // line claimed "(40 new chunks)" regardless).
  if (succeededChunks === toIndex.length) {
    if (VERBOSE) console.log(`  ✓ ${relPath} (${succeededChunks} new chunks)`);
  } else if (succeededChunks > 0) {
    console.log(
      `  ⚠ ${relPath} (${succeededChunks}/${toIndex.length} chunks -- ${toIndex.length - succeededChunks} failed, see ERROR lines above)`
    );
  } else {
    stats.filesFullyFailed = (stats.filesFullyFailed ?? 0) + 1;
    console.log(`  ✗ ${relPath} (0/${toIndex.length} chunks succeeded)`);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  if (EMIT_DRY_RUN_CANDIDATES && !DRY_RUN) {
    throw new Error('DRY_RUN_CANDIDATE_EXPORT_REQUIRES_DRY_RUN');
  }
  if (
    argv.some((argument) => argument === '--file' || argument.startsWith('--file=')) &&
    !FILE_ARG
  ) {
    throw new Error('INDEX_FILE_TARGET_REQUIRED');
  }
  if (APPLY && LEXICAL_INSERT_ONLY && process.env.ATLAS_AUTHORIZE_LEXICAL_CHUNK_INSERT !== '1') {
    throw new Error('EXPLICIT_LEXICAL_CHUNK_INSERT_AUTHORIZATION_REQUIRED');
  }
  if (APPLY && !LEXICAL_INSERT_ONLY && process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') {
    throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
  }
  if (APPLY && INCLUDE_OKF_RECOMMENDATIONS) {
    throw new Error('OKF_RECOMMENDATION_CORPUS_REQUIRES_QUALIFIED_EG2_RECIPE');
  }
  if (APPLY && !LEXICAL_INSERT_ONLY) {
    throw new Error('EG1_OLLAMA_EMBEDDING_RETIRED: use --lexical-insert-only for text rows; EG2 vectors come from build-eg2-index-batch-v1.mts');
  }
  if (!/^embeddinggemma(?::|$)/i.test(EMBED_MODEL)) {
    throw new Error(`CANONICAL_EMBEDDING_MODEL_REQUIRED:received=${EMBED_MODEL}`);
  }
  if (FILE_ARG && (TARGET || ROOTS_ARG || SOURCE_PLAN_PATH)) {
    throw new Error('INDEX_FILE_TARGET_CANNOT_COMBINE_WITH_DIRECTORY_OR_SOURCE_PLAN_FILTERS');
  }
  if (argv.some((argument) => argument === '--files-from' || argument.startsWith('--files-from='))) {
    if (!FILES_FROM) throw new Error('INDEX_FILE_LIST_REQUIRED');
    if (!LEXICAL_INSERT_ONLY) throw new Error('INDEX_FILE_LIST_REQUIRES_LEXICAL_INSERT_ONLY');
    if (FILE_ARG || TARGET || ROOTS_ARG || SOURCE_PLAN_PATH) {
      throw new Error('INDEX_FILE_LIST_CANNOT_COMBINE_WITH_OTHER_TARGETS');
    }
  }
  if (AST_MANIFEST_PATH) {
    try {
      AST_MANIFEST = loadAstManifest(AST_MANIFEST_PATH);
      console.log(
        `AST manifest: ${AST_MANIFEST_PATH} (${AST_MANIFEST.size} source files with valid spans)`
      );
    } catch (err) {
      console.error(`[FAIL] Unable to load AST manifest: ${err.message}`);
      process.exitCode = 1;
      return;
    }
  } else {
    console.log('AST manifest: not supplied; TEXT_FALLBACK remains active');
  }

  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║  Full-Repo Indexer (chunks → Postgres + Qdrant)             ║');
  console.log(
    `║  Mode: ${APPLY ? 'APPLY   ' : 'DRY-RUN '}  Target: ${(FILE_ARG ?? TARGET ?? 'all').padEnd(42)}║`
  );
  console.log('╚══════════════════════════════════════════════════════════════╝\n');
  console.log(
    `Maximum source file size: ${MAX_INDEX_FILE_BYTES} bytes (override with --max-file-bytes)`
  );

  // Collect all files
  console.log('Scanning repo directories...');
  const allFiles = [];
  if (FILE_ARG) {
    const target = resolveExactIndexFileTargetV1({
      workspaceRoot: REPO_ROOT,
      relativePath: FILE_ARG,
      indexableExtensions: INDEXABLE_EXTS,
      skipPath: skipIndexPath,
    });
    allFiles.push(target.absolutePath);
  } else if (FILES_FROM) {
    allFiles.push(...resolveIndexFileListV1({
      listText: fs.readFileSync(FILES_FROM, 'utf8'),
      workspaceRoot: REPO_ROOT,
      indexableExtensions: INDEXABLE_EXTS,
      skipPath: skipIndexPath,
    }));
  } else {
    for (const scanDir of SCAN_DIRS) {
      if (skipIndexPath(scanDir)) {
        console.log(`  ${scanDir}/: skipped by index policy`);
        continue;
      }
      const absDir = path.join(REPO_ROOT, scanDir);
      const files = walk(absDir);
      console.log(`  ${scanDir}/: ${files.length} indexable files`);
      allFiles.push(...files);
    }
  }
  console.log(`\nTotal: ${allFiles.length} files\n`);

  let filesToProcess = allFiles;
  const sourcePlanRefsByPath = new Map();
  if (SOURCE_PLAN_PATH) {
    const sourcePlan = JSON.parse(
      fs.readFileSync(path.resolve(REPO_ROOT, SOURCE_PLAN_PATH), 'utf8')
    );
    const sourceRefs = (Array.isArray(sourcePlan.bindings) ? sourcePlan.bindings : [])
      .filter((row) => row.sourceRef)
      .map((row) => normalizeRepoPath(row.sourceRef));
    const absByRelativePath = new Map(
      allFiles.map((absPath) => [normalizeRepoPath(path.relative(REPO_ROOT, absPath)), absPath])
    );
    for (const binding of Array.isArray(sourcePlan.bindings) ? sourcePlan.bindings : []) {
      if (!binding.sourceRef) continue;
      const sourceRef = normalizeRepoPath(binding.sourceRef);
      const candidates = [sourceRef, `sveltekit-frontend/${sourceRef}`];
      const absPath =
        candidates.map((candidate) => absByRelativePath.get(candidate)).find(Boolean) ??
        candidates
          .map((candidate) => path.resolve(REPO_ROOT, candidate))
          .find(
            (candidate) =>
              !skipIndexPath(path.relative(REPO_ROOT, candidate)) &&
              fs.existsSync(candidate) &&
              fs.statSync(candidate).isFile() &&
              INDEXABLE_EXTS.has(path.extname(candidate).toLowerCase())
          );
      if (absPath)
        sourcePlanRefsByPath.set(absPath, {
          sourceRef,
          sourceRevision: binding.codeSourceRevision ?? binding.contentHash ?? null,
          workspaceRevision:
            sourcePlan.workspaceRevisionCandidate ?? sourcePlan.workspaceRevision ?? null,
        });
    }
    filesToProcess = allFiles.filter((absPath) => sourcePlanRefsByPath.has(absPath));
    for (const [absPath] of sourcePlanRefsByPath) {
      if (!filesToProcess.includes(absPath)) filesToProcess.push(absPath);
    }
    console.log(
      `[SOURCE-PLAN] Selected ${filesToProcess.length}/${sourceRefs.length} existing files from ${SOURCE_PLAN_PATH}`
    );
  }

  if (!FILE_ARG) {
    const relativePaths = filesToProcess.map((absPath) =>
      normalizeRepoPath(path.relative(REPO_ROOT, absPath))
    );
    const gitIgnore = filterGitIgnoredFiles(relativePaths, { cwd: REPO_ROOT });
    const includedPaths = new Set(gitIgnore.included);
    filesToProcess = filesToProcess.filter((absPath) =>
      includedPaths.has(normalizeRepoPath(path.relative(REPO_ROOT, absPath)))
    );
    console.log(
      `[GIT-IGNORE] Excluded ${gitIgnore.ignored.length} ignored files; ${filesToProcess.length} remain`
    );
  }

  filesToProcess = LIMIT > 0 ? filesToProcess.slice(0, LIMIT) : filesToProcess;

  if (DRY_RUN) {
    console.log(`[DRY-RUN] Would process ${filesToProcess.length} files`);
    console.log(`[DRY-RUN] Run with --apply to execute\n`);
  }

  // Connect to Postgres
  let databaseFailure = null;
  const pool = new pg.Pool({
    connectionString: DATABASE_URL,
    application_name: 'atlas-full-repo-indexer',
    max: 4,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  });
  pool.on('error', (err) => {
    databaseFailure ??= err;
    console.error(
      JSON.stringify({
        event: 'ATLAS_PG_POOL_CONNECTION_LOST',
        code: err?.code ?? null,
        message: err?.message ?? String(err),
        timestamp: new Date().toISOString(),
      })
    );
  });

  const stats = {
    files: 0,
    chunks: 0,
    skipped: 0,
    skippedReasons: {},
    eg2ConflictChunks: 0,
    skippedLargeFiles: 0,
    skippedLargeFileBytes: 0,
    errors: 0,
    reuseReasons: {},
    lexical: {},
    // centroid accumulation: domain → float32 vectors[], feature_id → float32 vectors[]
    centroidAcc: {},
    featureCentroidAcc: {},
    domainCounts: {},
  };
  const startTime = Date.now();
  let processed = 0;

  try {
    for (const absPath of filesToProcess) {
      if (databaseFailure) {
        console.error(
          `[PG-POOL] Stopping batch loop after databaseFailure: ${databaseFailure?.message ?? databaseFailure}`
        );
        break;
      }
      const sourceBinding = sourcePlanRefsByPath.get(absPath) ?? null;
      await processFile(absPath, pool, stats, sourceBinding?.sourceRef ?? null, sourceBinding);
      processed++;

      if (processed % 100 === 0 || processed === filesToProcess.length) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const pct = ((processed / filesToProcess.length) * 100).toFixed(1);
        if (process.stdout.isTTY) {
          process.stdout.write(
            `\r  Progress: ${processed}/${filesToProcess.length} (${pct}%) | ` +
              `files=${stats.files} chunks=${stats.chunks} skip=${stats.skipped} err=${stats.errors} | ${elapsed}s`
          );
        }
      }
    }
  } finally {
    await pool.end();
  }

  console.log('\n');
  if (databaseFailure) {
    process.exitCode = 1;
  }

  // ── Ontology report ─────────────────────────────────────────────────────────
  const domainEntries = Object.entries(stats.domainCounts).sort((a, b) => b[1] - a[1]);
  const featureCount = Object.keys(stats.featureCentroidAcc).length;

  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`Files processed  : ${stats.files}`);
  console.log(`Chunks indexed   : ${stats.chunks}`);
  console.log(
    `Files skipped    : ${stats.skipped} (by disposition: ${JSON.stringify(stats.skippedReasons)}; EG2 conflict chunks: ${stats.eg2ConflictChunks})`
  );
  const reuseDisposition = Object.fromEntries(
    Object.entries(stats.reuseReasons).filter(([reason]) => reason !== 'EG2_VECTOR_CONTENT_CONFLICT')
  );
  console.log(`Chunk reuse disposition: ${JSON.stringify(reuseDisposition)}`);
  console.log(
    `Oversized skipped: ${stats.skippedLargeFiles} (${stats.skippedLargeFileBytes} bytes; not read or embedded)`
  );
  console.log(`Errors           : ${stats.errors}`);
  if (stats.filesFullyFailed) {
    console.log(
      `Files 0% indexed : ${stats.filesFullyFailed} (all chunks failed -- see ✗ lines above)`
    );
  }
  console.log(`Elapsed          : ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
  if (LEXICAL_INSERT_ONLY) console.log(`Lexical plan     : ${JSON.stringify(stats.lexical)}`);

  if (domainEntries.length > 0) {
    console.log('\n── Domain Ontology Distribution ──');
    for (const [domain, count] of domainEntries) {
      const bar = '█'.repeat(Math.min(Math.ceil((count / Math.max(stats.chunks, 1)) * 40), 40));
      console.log(`  ${domain.padEnd(16)} ${String(count).padStart(5)}  ${bar}`);
    }
    console.log(`\n  Unique feature_ids : ${featureCount}`);
    console.log(`  Domain classes     : ${domainEntries.length}`);
  }

  // ── Redis centroid warming ───────────────────────────────────────────────────
  if (!DRY_RUN && !LEXICAL_INSERT_ONLY && WARM_CENTROIDS && stats.chunks > 0) {
    console.log('\n── Warming Redis centroids ──');
    let redis;
    try {
      const { default: Redis } = await import('ioredis');
      redis = new Redis({
        host: REDIS_HOST,
        port: REDIS_PORT,
        password: REDIS_PASS,
        lazyConnect: true,
        connectTimeout: 3000,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: () => null,
      });
      redis.on('error', () => {});
      await redis.connect();
      await redis.ping();

      // Mean-pool vectors within each domain and write centroid
      let domainWritten = 0;
      for (const [domain, vecs] of Object.entries(stats.centroidAcc)) {
        if (!vecs.length) continue;
        const dim = vecs[0].length;
        const mean = new Array(dim).fill(0);
        for (const v of vecs) for (let d = 0; d < dim; d++) mean[d] += v[d];
        for (let d = 0; d < dim; d++) mean[d] /= vecs.length;
        const key = `atlas:centroid:domain:${domain}`;
        await redis.setex(
          key,
          CENTROID_TTL,
          JSON.stringify({
            domain_class: domain,
            vec: mean,
            n: vecs.length,
            updatedAt: new Date().toISOString(),
          })
        );
        domainWritten++;
      }

      // Mean-pool per feature_id centroid (cap to features with ≥3 chunks to avoid noise)
      let featureWritten = 0;
      for (const [featureId, vecs] of Object.entries(stats.featureCentroidAcc)) {
        if (vecs.length < 3) continue; // skip sparse features
        const dim = vecs[0].length;
        const mean = new Array(dim).fill(0);
        for (const v of vecs) for (let d = 0; d < dim; d++) mean[d] += v[d];
        for (let d = 0; d < dim; d++) mean[d] /= vecs.length;
        const key = `atlas:centroid:feature:${featureId}`;
        await redis.setex(
          key,
          CENTROID_TTL,
          JSON.stringify({
            feature_id: featureId,
            vec: mean,
            n: vecs.length,
            updatedAt: new Date().toISOString(),
          })
        );
        featureWritten++;
      }

      await redis.quit();
      console.log(`  ✅ Domain centroids  : ${domainWritten} written  (atlas:centroid:domain:*)`);
      console.log(`  ✅ Feature centroids : ${featureWritten} written  (atlas:centroid:feature:*)`);
    } catch (redisErr) {
      console.warn(`  ⚠️  Redis centroid warming skipped: ${redisErr.message}`);
      console.warn(
        '     (pass --no-redis to suppress, or check REDIS_HOST/REDIS_PORT/REDIS_PASSWORD)'
      );
      if (redis) {
        try {
          await redis.quit();
        } catch {
          /* ignore */
        }
      }
    }
  } else if (DRY_RUN && WARM_CENTROIDS && stats.chunks > 0) {
    const domainCentroidsWould = Object.keys(stats.centroidAcc).length;
    const featureCentroidsWould = Object.keys(stats.featureCentroidAcc).filter(
      (k) => (stats.featureCentroidAcc[k]?.length ?? 0) >= 3
    ).length;
    console.log(
      `\n[DRY-RUN] Would warm ${domainCentroidsWould} domain centroids and ${featureCentroidsWould} feature centroids in Redis`
    );
  }

  if (DRY_RUN) {
    console.log('\n[DRY-RUN] No data was written. Run with --apply to execute.');
  } else if (stats.errors > 0) {
    console.error(
      `\n❌ Full-repo indexing failed: ${stats.errors} chunk errors; partial writes may require readback/reconciliation.`
    );
    process.exitCode = 1;
  } else {
    console.log('\n✅ Full-repo indexing complete.');
    console.log('Next: npm run graphify:gds  (rebuild PageRank/Louvain with new nodes)');
  }
}

main().catch(err => {
  console.error('\n[FATAL]', err.message);
  process.exit(1);
});
