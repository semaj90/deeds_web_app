#!/usr/bin/env node
/**
 * PG18 → Qdrant EG2 Turbo8 Lexical + AST/CST + Symbol Registry Fanout (v1)
 *
 * Projects revision-qualified metadata from PostgreSQL 18 canonical owners
 * (codebase_chunk_eg2_embeddings, codebase_chunk_index, atlas_workspace_source_bindings,
 * atlas_packet_chunk_lineage, atlas_symbol_versions, atlas_symbol_registry)
 * onto existing Qdrant EG2 Turbo8 projection points.
 *
 * PostgreSQL 18 remains canonical truth; Qdrant is a rebuildable projection
 * (`canonical_authority: false`). EG1 collections are strictly refused.
 *
 * Usage:
 *   node scripts/atlas/project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs --limit=50
 *   node scripts/atlas/project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs --limit=50 --out=.tmp/atlas/eg2-turbo8-fanout-dryrun.ndjson
 *   ATLAS_EG2_TURBO8_FANOUT_AUTHORIZED=1 node scripts/atlas/project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs --apply --collection=codebase_chunks_eg2_768_turbo8 --limit=50
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { stableStringify } from './lib/stable-json.mjs';

export const ALLOWED_EG2_TURBO8_COLLECTIONS = Object.freeze([
  'codebase_chunks_eg2_768_turbo8',
  'codebase_chunks_eg2_mrl512_turbo8',
]);
export const EG2_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
export const FANOUT_AUTH_ENV = 'ATLAS_EG2_TURBO8_FANOUT_AUTHORIZED';
export const ADMISSION_RECEIPT_PATH = 'docs/reports/workspace-revision-tournament-admission-v1.json';

const MAX_AST_SYMBOLS = 24;
const MAX_IMPORTS_EXPORTS = 24;
const MAX_CANONICAL_SYMBOLS = 24;
const MAX_LEXICAL_TERMS = 48;

const sha256 = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

export function assertAllowedEg2CollectionV1(collection) {
  if (!ALLOWED_EG2_TURBO8_COLLECTIONS.includes(collection)) {
    throw new Error(`UNALLOWED_OR_NON_EG2_COLLECTION:${collection}`);
  }
  return collection;
}

export function extractLexicalTermsV1({ sourceRef, astSymbols = [], symbolNames = [], astImports = [], astExports = [] }) {
  const tokens = new Set();
  const addTokens = (raw) => {
    for (const part of String(raw ?? '').split(/[^A-Za-z0-9_]+/)) {
      const t = part.trim();
      if (t.length >= 2 && t.length <= 64) tokens.add(t);
    }
  };
  addTokens(sourceRef);
  for (const sym of astSymbols) addTokens(typeof sym === 'string' ? sym : sym?.name);
  for (const name of symbolNames) addTokens(name);
  for (const imp of astImports) addTokens(imp);
  for (const exp of astExports) addTokens(exp);
  return [...tokens].sort().slice(0, MAX_LEXICAL_TERMS);
}

function normalizeAstSymbols(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const kind = String(item?.kind ?? '').trim();
    const name = String(item?.name ?? '').trim();
    if (!name) continue;
    const key = `${kind}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kind ? { kind, name } : { name });
    if (out.length >= MAX_AST_SYMBOLS) break;
  }
  return out;
}

function uniqueBoundedStrings(values, limit) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map((v) => String(v ?? '').trim()).filter(Boolean))].sort().slice(0, limit);
}

/**
 * Build a deterministic, PG18-derived payload projection for one EG2 Turbo8 Qdrant point.
 * Never persists raw embeddings or grants canonical authority.
 */
export function buildEg2Turbo8FanoutPayloadV1({
  chunk,
  lineages = [],
  lineage = null,
  symbols = [],
  workspaceRevision,
  expectedModelRevision = null,
  projectionRevision = null,
  mrlTransformRevision = null,
  ordinalEpoch = null,
  ordinalMapSha256 = null,
}) {
  if (!/^sha256:[0-9a-f]{64}$/.test(workspaceRevision ?? '')) {
    throw new Error('INVALID_WORKSPACE_REVISION');
  }
  if (expectedModelRevision && chunk.model_revision !== expectedModelRevision) {
    throw new Error(`MODEL_REVISION_MISMATCH:${chunk.model_revision}!=${expectedModelRevision}`);
  }
  if (chunk.representation_id && chunk.representation_id !== EG2_REPRESENTATION_ID) {
    throw new Error(`REPRESENTATION_MISMATCH:${chunk.representation_id}`);
  }
  const allLineages = lineage ? [lineage, ...lineages] : [...lineages];
  const packetKeys = uniqueBoundedStrings(allLineages.map((l) => l?.packet_key), MAX_CANONICAL_SYMBOLS);
  const canonicalChunkIds = uniqueBoundedStrings(allLineages.map((l) => l?.canonical_chunk_id), MAX_CANONICAL_SYMBOLS);

  const astSymbols = normalizeAstSymbols(chunk.ast_symbols);
  const astImports = uniqueBoundedStrings(chunk.ast_imports, MAX_IMPORTS_EXPORTS);
  const astExports = uniqueBoundedStrings(chunk.ast_exports, MAX_IMPORTS_EXPORTS);

  const stableSymbolIds = uniqueBoundedStrings(symbols.map((s) => s.stable_symbol_id), MAX_CANONICAL_SYMBOLS);
  const symbolVersionIds = uniqueBoundedStrings(symbols.map((s) => s.symbol_version_id), MAX_CANONICAL_SYMBOLS);
  const symbolNames = uniqueBoundedStrings(
    symbols.map((s) => s.qualified_name || s.canonical_name),
    MAX_CANONICAL_SYMBOLS,
  );
  const symbolKinds = uniqueBoundedStrings(symbols.map((s) => s.symbol_kind), MAX_CANONICAL_SYMBOLS);

  const lexicalTerms = extractLexicalTermsV1({
    sourceRef: chunk.source_ref,
    astSymbols,
    symbolNames,
    astImports,
    astExports,
  });

  const resolvedChunkId = chunk.chunk_id ?? canonicalChunkIds[0] ?? null;
  const resolvedProjectionRevision = projectionRevision ?? chunk.projection_revision ?? null;
  const resolvedMrlTransformRevision = mrlTransformRevision ?? chunk.mrl_transform_revision ?? null;
  const resolvedOrdinalEpochRaw = ordinalEpoch ?? chunk.ordinal_epoch ?? null;
  const resolvedOrdinalEpoch = Number.isInteger(resolvedOrdinalEpochRaw) && resolvedOrdinalEpochRaw >= 0
    ? resolvedOrdinalEpochRaw
    : null;
  const resolvedOrdinalMapSha256 = ordinalMapSha256 ?? chunk.ordinal_map_sha256 ?? null;
  const resolvedFeatureLabel = chunk.feature_label ?? null;
  const ontologyConceptIds = uniqueBoundedStrings(chunk.ontology_concept_ids, MAX_CANONICAL_SYMBOLS);

  // Always emit explicit empty arrays (never undefined/omitted) so removed symbols,
  // AST facts, or packet memberships replace stale Qdrant payload fields cleanly.
  const core = {
    canonical_authority: false,
    pg_id: String(chunk.source_id),
    chunk_id: resolvedChunkId,
    representation_id: EG2_REPRESENTATION_ID,
    model_revision: chunk.model_revision,
    workspace_revision: workspaceRevision,
    projection_revision: resolvedProjectionRevision,
    mrl_transform_revision: resolvedMrlTransformRevision,
    ordinal_epoch: resolvedOrdinalEpoch,
    ordinal_map_sha256: resolvedOrdinalMapSha256,
    source_ref: chunk.source_ref,
    source_revision: chunk.source_revision,
    content_hash: chunk.content_hash,
    input_sha256: chunk.input_sha256 ?? null,
    language: chunk.language ?? null,
    domain_id: chunk.domain_id ?? chunk.domain ?? null,
    feature_label: resolvedFeatureLabel,
    ontology_concept_ids: ontologyConceptIds,
    packet_key: packetKeys[0] ?? null,
    packet_keys: packetKeys,
    canonical_chunk_id: canonicalChunkIds[0] ?? null,
    canonical_chunk_ids: canonicalChunkIds,
    has_pg_fts: Boolean(chunk.has_pg_fts),
    lexical_terms: lexicalTerms,
    ast_symbol_count: astSymbols.length,
    ast_symbols: astSymbols,
    ast_imports: astImports,
    ast_exports: astExports,
    canonical_symbol_count: stableSymbolIds.length,
    stable_symbol_ids: stableSymbolIds,
    symbol_version_ids: symbolVersionIds,
    symbol_names: symbolNames,
    symbol_kinds: symbolKinds,
  };

  return {
    ...core,
    payload_projection_sha256: sha256(stableStringify(core)),
  };
}

function parseQdrantJson(text) {
  return JSON.parse(text.replace(/"(id|next_page_offset)":\s*(\d{16,})/g, '"$1":"$2"'));
}

function rawQdrantPointId(id) {
  const s = String(id);
  return /^\d+$/.test(s) ? s : JSON.stringify(s);
}

export async function fanoutBatchToQdrantV1({
  qdrantUrl,
  collection,
  records,
  apply = false,
  authorized = false,
  fetchImpl = fetch,
}) {
  assertAllowedEg2CollectionV1(collection);
  if (apply && !authorized) {
    throw new Error(`FANOUT_APPLY_UNAUTHORIZED:set ${FANOUT_AUTH_ENV}=1`);
  }
  const counts = {
    examined: records.length,
    patched: 0,
    unchanged: 0,
    missing: 0,
    dryRunReady: 0,
    readbackVerified: 0,
    readbackMismatched: 0,
  };
  if (!records.length) return counts;

  const origin = new URL(qdrantUrl).origin;
  const rawIds = records.map((r) => rawQdrantPointId(r.pg_id)).join(',');
  const readRes = await fetchImpl(`${origin}/collections/${encodeURIComponent(collection)}/points`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: `{"ids":[${rawIds}],"with_payload":["payload_projection_sha256"],"with_vector":false}`,
    signal: AbortSignal.timeout(20_000),
  });
  if (!readRes.ok) throw new Error(`QDRANT_READ_HTTP_${readRes.status}`);
  const readBody = parseQdrantJson(await readRes.text());
  const existingById = new Map((readBody.result ?? []).map((p) => [String(p.id), p.payload ?? {}]));

  const writtenRecords = [];
  for (const record of records) {
    const existing = existingById.get(record.pg_id);
    if (!existing) {
      counts.missing += 1;
      continue;
    }
    if (existing.payload_projection_sha256 === record.payload_projection_sha256) {
      counts.unchanged += 1;
      continue;
    }
    if (!apply) {
      counts.dryRunReady += 1;
      continue;
    }
    const writeRes = await fetchImpl(`${origin}/collections/${encodeURIComponent(collection)}/points/payload?wait=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `{"points":[${rawQdrantPointId(record.pg_id)}],"payload":${JSON.stringify(record)}}`,
      signal: AbortSignal.timeout(20_000),
    });
    if (!writeRes.ok) throw new Error(`QDRANT_WRITE_HTTP_${writeRes.status}`);
    counts.patched += 1;
    writtenRecords.push(record);
  }

  // Independent post-projection readback verification on applied points
  if (apply && writtenRecords.length > 0) {
    const verifyIds = writtenRecords.map((r) => rawQdrantPointId(r.pg_id)).join(',');
    const verifyRes = await fetchImpl(`${origin}/collections/${encodeURIComponent(collection)}/points`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `{"ids":[${verifyIds}],"with_payload":["payload_projection_sha256"],"with_vector":false}`,
      signal: AbortSignal.timeout(20_000),
    });
    if (!verifyRes.ok) throw new Error(`QDRANT_READBACK_HTTP_${verifyRes.status}`);
    const verifyBody = parseQdrantJson(await verifyRes.text());
    const verifiedById = new Map((verifyBody.result ?? []).map((p) => [String(p.id), p.payload ?? {}]));
    for (const rec of writtenRecords) {
      if (verifiedById.get(rec.pg_id)?.payload_projection_sha256 === rec.payload_projection_sha256) {
        counts.readbackVerified += 1;
      } else {
        counts.readbackMismatched += 1;
      }
    }
  }

  return counts;
}

function readAdmittedWorkspaceRevision() {
  const receipt = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ADMISSION_RECEIPT_PATH), 'utf8'));
  const rev = receipt?.workspaceRevision ?? receipt?.admission?.workspaceRevision ?? null;
  if (!/^sha256:[0-9a-f]{64}$/.test(rev ?? '')) throw new Error('ADMITTED_WORKSPACE_REVISION_MISSING');
  return rev;
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (name, fallback) => argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? fallback;
  const apply = argv.includes('--apply');
  const collection = assertAllowedEg2CollectionV1(opt('--collection', 'codebase_chunks_eg2_768_turbo8'));
  const limit = Number.parseInt(opt('--limit', '50'), 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50000) throw new Error('LIMIT_MUST_BE_1_TO_50000');
  const outPath = opt('--out', '');
  if (outPath) {
    const resolved = path.resolve(REPO_ROOT, outPath);
    const scratchRoot = `${path.resolve(REPO_ROOT, '.tmp', 'atlas')}${path.sep}`;
    if (!resolved.startsWith(scratchRoot)) throw new Error('--out must remain under .tmp/atlas');
  }
  const authorized = process.env[FANOUT_AUTH_ENV] === '1';
  if (apply && !authorized) throw new Error(`FANOUT_APPLY_UNAUTHORIZED:set ${FANOUT_AUTH_ENV}=1`);

  const env = loadRepoEnv(process.env);
  const qdrantUrl = String(env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/+$/, '');
  const workspaceRevision = readAdmittedWorkspaceRevision();

  const pool = new pg.Pool({
    connectionString: resolveDatabaseUrl(env),
    max: 1,
    options: '-c default_transaction_read_only=on -c statement_timeout=20000',
  });
  try {
    const { rows: chunks } = await pool.query(
      `SELECT e.source_id::text AS source_id, e.model_revision, e.input_sha256, e.domain,
              c.source_ref, c.source_revision, c.content_hash, c.language, c.domain_id,
              c.ast_symbols, c.ast_imports, c.ast_exports,
              (c.search_vector IS NOT NULL) AS has_pg_fts
       FROM codebase_chunk_eg2_embeddings e
       JOIN codebase_chunk_index c ON c.id = e.source_id
       JOIN atlas_workspace_source_bindings b
         ON b.repo_id = 'deeds-web-app'
        AND b.workspace_revision = $1
        AND b.canonical_source_ref = c.source_ref
        AND b.source_revision = c.source_revision
       WHERE e.representation_id = $2
         AND e.embedding_fp32 IS NOT NULL
         AND e.input_truncated IS FALSE
         AND e.content_hash = c.content_hash
       ORDER BY e.source_id
       LIMIT $3`,
      [workspaceRevision, EG2_REPRESENTATION_ID, limit],
    );

    const chunkIds = chunks.map((c) => c.source_id);
    const sourceRefs = [...new Set(chunks.map((c) => c.source_ref))];

    const { rows: lineageRows } = chunkIds.length
      ? await pool.query(
          `SELECT chunk_row_id::text AS chunk_row_id, packet_key, canonical_chunk_id
           FROM atlas_packet_chunk_lineage
           WHERE chunk_row_id = ANY($1::uuid[]) AND membership_status = 'PROVEN'`,
          [chunkIds],
        )
      : { rows: [] };
    const lineagesByChunk = new Map();
    for (const r of lineageRows) {
      if (!lineagesByChunk.has(r.chunk_row_id)) lineagesByChunk.set(r.chunk_row_id, []);
      lineagesByChunk.get(r.chunk_row_id).push(r);
    }

    const { rows: symbolRows } = sourceRefs.length
      ? await pool.query(
          `SELECT v.symbol_version_id::text AS symbol_version_id, v.stable_symbol_id::text AS stable_symbol_id,
                  v.source_ref, v.source_revision, v.qualified_name, r.canonical_name, r.symbol_kind
           FROM atlas_symbol_versions v
           JOIN atlas_symbol_registry r ON r.stable_symbol_id = v.stable_symbol_id
           WHERE v.source_ref = ANY($1::text[])`,
          [sourceRefs],
        )
      : { rows: [] };
    const symbolsByRefRev = new Map();
    for (const s of symbolRows) {
      const k = `${s.source_ref}\0${s.source_revision}`;
      if (!symbolsByRefRev.has(k)) symbolsByRefRev.set(k, []);
      symbolsByRefRev.get(k).push(s);
    }

    const records = chunks.map((chunk) =>
      buildEg2Turbo8FanoutPayloadV1({
        chunk,
        lineages: lineagesByChunk.get(chunk.source_id) ?? [],
        symbols: symbolsByRefRev.get(`${chunk.source_ref}\0${chunk.source_revision}`) ?? [],
        workspaceRevision,
      }),
    );

    const qdrantCounts = await fanoutBatchToQdrantV1({
      qdrantUrl,
      collection,
      records,
      apply,
      authorized,
    });

    if (outPath) {
      const resolved = path.resolve(REPO_ROOT, outPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.writeFileSync(resolved, records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : ''), 'utf8');
    }

    const summary = {
      schema: 'atlas.eg2-turbo8-lexical-ast-symbol-fanout.v1',
      mode: apply ? 'APPLY' : 'DRY_RUN',
      collection,
      representationId: EG2_REPRESENTATION_ID,
      workspaceRevision,
      canonicalAuthority: false,
      databaseWritesPerformed: false,
      qdrantWritesPerformed: apply && qdrantCounts.patched > 0,
      coverage: {
        chunksSelected: records.length,
        withPgFts: records.filter((r) => r.has_pg_fts).length,
        withPacketLineage: records.filter((r) => r.packet_key !== null).length,
        withAstSymbols: records.filter((r) => r.ast_symbol_count > 0).length,
        withCanonicalSymbols: records.filter((r) => r.canonical_symbol_count > 0).length,
      },
      qdrant: qdrantCounts,
      outPath: outPath || null,
    };
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[project-eg2-turbo8-fanout] failed:', err?.stack || err?.message || String(err));
    process.exit(1);
  });
}
