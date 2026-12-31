#!/usr/bin/env node
/**
 * register-orphaned-chunks.mjs
 *
 * Registers orphaned codebase chunks (exist in Qdrant but not in atlas_packets Postgres table)
 * to the canonical identity layer. Creates atlas_packets rows from chunk metadata.
 *
 * Problem: 40K+ chunks were indexed in Qdrant before being registered to atlas_packets.
 * These orphans have no packet_key, directory_path, or feature_id in Postgres.
 * Result: cannot backfill Qdrant payloads (domain_class, packet_key, etc.) until identities exist.
 *
 * Solution:
 *   1. Find all source_ref in codebase_chunk_index that DON'T have atlas_packets rows
 *   2. Extract directory_path and feature_id from source_ref pattern
 *   3. Generate stable packet_key (sha256 hash)
 *   4. classify insertion candidates only; this planner performs no INSERT
 *   5. Report counts and write JSON audit
 *
 * Usage:
 *   node scripts/atlas/register-orphaned-chunks.mjs              # dry-run (shows what would be registered)
 *   node scripts/atlas/register-orphaned-chunks.mjs --apply      # apply all
 *   node scripts/atlas/register-orphaned-chunks.mjs --apply --limit=5000
 *   node scripts/atlas/register-orphaned-chunks.mjs --apply --verbose
 *   node scripts/atlas/register-orphaned-chunks.mjs --apply --capture-lineage --limit=1
 *   node scripts/atlas/register-orphaned-chunks.mjs --apply --capture-lineage --source-refs-file=path/to/refs.json
 *
 * --capture-lineage is intentionally opt-in. It preserves the historical
 * packet registration default while admitting only memberships backed by a
 * real codebase_chunk_index.chunk_id and graphify_files.workspace_id.
 *
 * --source-refs-file=<path> (added PKT-LINEAGE-08 follow-up, 2026-09) is an
 * explicit allowlist: a JSON file containing an array of exact source_ref
 * strings. When set, orphan selection is restricted to exactly this set
 * (still re-verified live against codebase_chunk_index/atlas_packets, never
 * trusted blindly) instead of the default alphabetical `ORDER BY
 * cci.relative_path LIMIT $1` scan. This exists because that alphabetical
 * scan has no relationship to any external eligibility classification (e.g.
 * the read-only plan-packet-chunk-lineage-promotion-v1.mjs preflight's
 * READY_FOR_AUTHORIZATION candidates) -- without this flag, `--limit=N` picks
 * whichever N orphans sort first, which is not necessarily the set anyone
 * intended to register. `--limit` still applies as an additional cap on top
 * of the allowlist.
 *
 * GRAPHIFY-REVISION-TIEBREAK-FIX-01 (2026-09-05): the --capture-lineage namespace/
 * revision LATERAL join previously picked one graphify_files row per source_ref
 * via `ORDER BY workspace_revision DESC, code_source_revision DESC` -- sorting
 * sha256 content hashes as if they were timestamps. Fixed to join graphify_runs
 * and filter status = 'COMPLETED', tie-broken by the real completed_at timestamp.
 * This remains a legacy bridge over a mutable table, not canonical authority --
 * see scripts/atlas/lib/graphify-source-evidence.mjs.
 *
 * --graphify-snapshot-receipt=<path> (added the same session) further hardens
 * --capture-lineage: when passed, lineage membership is sourced exclusively from
 * the immutable graphify_execution_file_membership_v2 ledger for the receipt's proven
 * execution_id, never from graphify_files at all. --capture-lineage without this
 * flag still uses the corrected-but-still-legacy-bridge LATERAL join above for
 * backward-compatible diagnostic use; see the CLI validation below for the exact
 * fail-closed rules once a receipt is supplied.
 *
 * --bounded-lineage-snapshot-receipt=<path> is required for an apply that uses
 * --source-refs-file. It is a bounded source/chunk receipt and deliberately does
 * not require unrelated files to match a full-workspace Graphify snapshot.
 */

import pg        from 'pg';
import Redis     from 'ioredis';
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path      from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePacketSourceRevisionV1, verifyPacketRegistrationLineageV1 } from './lib/packet-source-revision-admission-v1.mjs';
import { assertApplyAuthorized, classifyV2AdmissionLiveState, isCanonicalGraphifyExecution, loadPacketKeyV2AdmissionManifest } from './lib/packet-key-v2-admission-v1.mjs';
import { assertLegacyPacketKeyCorpusV1, legacyPacketKeyFromSourceRef } from './lib/canonical-source-ref.mjs';
import { qualifyChunkLineageRowsV1 } from './lib/chunk-source-span-v1.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT  = path.resolve(__dir, '../..');
const MAX_CHUNK_LINEAGE_BATCH_FILES = 500;
const MAX_CHUNK_LINEAGE_BATCH_BYTES = 64 * 1024 * 1024;
const MAX_CHUNKS_PER_LINEAGE_SOURCE = 500;

// ── Config ────────────────────────────────────────────────────────────────────
const APPLY     = process.argv.includes('--apply');
const CAPTURE_LINEAGE = process.argv.includes('--capture-lineage');
const REQUIRE_LINEAGE = process.argv.includes('--require-lineage');
const VERBOSE   = process.argv.includes('--verbose');
const DRY_RUN   = !APPLY;
const REPORT_ARG = process.argv.find(a => a.startsWith('--report='));
const LIMIT_ARG = process.argv.find(a => a.startsWith('--limit='));
const MAX_ROWS  = LIMIT_ARG ? parseInt(LIMIT_ARG.split('=')[1], 10) : 100_000;

const SOURCE_REFS_FILE_ARG = process.argv.find(a => a.startsWith('--source-refs-file='));
const SOURCE_REFS_ALLOWLIST = SOURCE_REFS_FILE_ARG
  ? (() => {
      const filePath = path.resolve(ROOT, SOURCE_REFS_FILE_ARG.split('=').slice(1).join('='));
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== 'string' || !v.trim())) {
        throw new Error(`SOURCE_REFS_FILE_INVALID: ${filePath} must contain a JSON array of non-empty source_ref strings`);
      }
      const set = new Set(parsed.map((v) => v.trim()));
      if (set.size === 0) throw new Error(`SOURCE_REFS_FILE_EMPTY: ${filePath} contains zero source_refs`);
      return set;
    })()
  : null;

// GRAPHIFY-REVISION-TIEBREAK-FIX-01 / CURRENT-SOURCE-SNAPSHOT-RESOLVE-01 hardening
// (2026-09-05): when --capture-lineage is combined with this flag, lineage
// membership is sourced exclusively from the immutable graphify_execution_file_membership_v2
// ledger for the receipt's proven execution_id -- never from graphify_files, not
// even via the corrected legacy-bridge join above. Fails closed on any missing,
// invalid, or unproven receipt. Without this flag, --capture-lineage still uses
// the corrected-but-legacy-bridge LATERAL join (read-only diagnostic use only --
// this repo's own convention is that a legacy bridge over a mutable table must
// never be the sole authority behind a canonical write when a stronger receipt
// mechanism exists).
// Validated against docs/reports/current-source-selection-input-v1.json's ACTUAL
// shape (schema atlas.current-source-selection-input.v1), as emitted by
// scripts/atlas/audit-current-graphify-snapshot-authority-v1.mts -- top-level
// `status`/`executionId`/`workspaceRevision`, NOT nested under a `sourceSnapshot`
// key. (An earlier draft of this validation assumed a nested shape that didn't
// match the actual merged resolver output; caught by the fail-closed acceptance
// tests below before this ever reached a real --apply run.)
const GRAPHIFY_SNAPSHOT_RECEIPT_ARG = process.argv.find(a => a.startsWith('--graphify-snapshot-receipt='));
const GRAPHIFY_SNAPSHOT_RECEIPT = GRAPHIFY_SNAPSHOT_RECEIPT_ARG
  ? (() => {
      const filePath = path.resolve(ROOT, GRAPHIFY_SNAPSHOT_RECEIPT_ARG.split('=').slice(1).join('='));
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      } catch (error) {
        throw new Error(`GRAPHIFY_SNAPSHOT_RECEIPT_UNREADABLE: ${filePath} (${error instanceof Error ? error.message : String(error)})`);
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error(`GRAPHIFY_SNAPSHOT_RECEIPT_INVALID: ${filePath} is not a JSON object`);
      }
      if (parsed.schema !== 'atlas.current-source-selection-input.v1') {
        throw new Error(`GRAPHIFY_SNAPSHOT_RECEIPT_INVALID: ${filePath} schema = ${parsed.schema ?? 'undefined'} (must be atlas.current-source-selection-input.v1)`);
      }
      if (parsed.status !== 'CURRENT_SNAPSHOT_PROVEN') {
        throw new Error(`GRAPHIFY_SNAPSHOT_RECEIPT_NOT_PROVEN: status = ${parsed.status ?? 'undefined'} (must be CURRENT_SNAPSHOT_PROVEN)`);
      }
      if (typeof parsed.executionId !== 'string' || !parsed.executionId.trim()) {
        throw new Error(`GRAPHIFY_SNAPSHOT_RECEIPT_INVALID: ${filePath} executionId must be a non-empty string`);
      }
      return {
        filePath,
        executionId: parsed.executionId.trim(),
        workspaceRevision: parsed.workspaceRevision ?? null,
        workspaceRevisionRecordChecksum: parsed.workspaceRevisionRecordChecksum ?? null,
        workspaceOriginRuntimeRevision: parsed.workspaceOriginRuntimeRevision ?? null,
      };
    })()
  : null;

const BOUNDED_LINEAGE_RECEIPT_ARG = process.argv.find(a => a.startsWith('--bounded-lineage-snapshot-receipt='));
const BOUNDED_LINEAGE_RECEIPT = BOUNDED_LINEAGE_RECEIPT_ARG
  ? (() => {
      const filePath = path.resolve(ROOT, BOUNDED_LINEAGE_RECEIPT_ARG.split('=').slice(1).join('='));
      let parsed;
      try { parsed = JSON.parse(readFileSync(filePath, 'utf8')); }
      catch (error) { throw new Error(`BOUNDED_LINEAGE_RECEIPT_UNREADABLE: ${filePath} (${error instanceof Error ? error.message : String(error)})`); }
      if (!parsed || parsed.schema !== 'atlas.bounded-lineage-snapshot.v1') {
        throw new Error(`BOUNDED_LINEAGE_RECEIPT_INVALID: ${filePath} schema must be atlas.bounded-lineage-snapshot.v1`);
      }
      if (parsed.status !== 'BOUNDED_LINEAGE_SNAPSHOT_PROVEN' &&
          !(DRY_RUN && parsed.status === 'BOUNDED_LINEAGE_SNAPSHOT_PROPOSAL')) {
        throw new Error(`BOUNDED_LINEAGE_RECEIPT_NOT_PROVEN: status = ${parsed.status ?? 'undefined'}`);
      }
      if (!Array.isArray(parsed.targetSourceRefs) || parsed.targetSourceRefs.length === 0 || !Array.isArray(parsed.bindings)) {
        throw new Error(`BOUNDED_LINEAGE_RECEIPT_INVALID: targetSourceRefs and bindings are required`);
      }
      return { filePath, parsed };
    })()
  : null;

if (GRAPHIFY_SNAPSHOT_RECEIPT && BOUNDED_LINEAGE_RECEIPT) {
  throw new Error('LINEAGE_RECEIPT_MODES_MUTUALLY_EXCLUSIVE: choose full Graphify or bounded lineage receipt');
}

// The receipt is mandatory only for the write-capable path. A dry-run
// (--capture-lineage without --apply) may still use the corrected legacy-bridge
// LATERAL join above for read-only diagnostic purposes -- it writes nothing, so
// the weaker bridge evidence is an acceptable diagnostic signal there. The
// write-capable path (--apply --capture-lineage) must never write a lineage row
// derived from anything less than a proven immutable snapshot.
if (APPLY && CAPTURE_LINEAGE && !SOURCE_REFS_ALLOWLIST && !GRAPHIFY_SNAPSHOT_RECEIPT) {
  throw new Error('GRAPHIFY_SNAPSHOT_RECEIPT_REQUIRED: --apply --capture-lineage requires --graphify-snapshot-receipt=<path> (a docs/reports/current-source-selection-input-v1.json with status=CURRENT_SNAPSHOT_PROVEN, produced by scripts/atlas/audit-current-graphify-snapshot-authority-v1.mts). Run without --apply for a read-only diagnostic dry-run instead.');
}

if (APPLY && CAPTURE_LINEAGE && SOURCE_REFS_ALLOWLIST && !BOUNDED_LINEAGE_RECEIPT) {
  throw new Error('BOUNDED_LINEAGE_RECEIPT_REQUIRED: bounded --source-refs-file applies require --bounded-lineage-snapshot-receipt=<path>');
}

if (APPLY && !CAPTURE_LINEAGE) {
  throw new Error('PACKET_SOURCE_REVISION_REQUIRED: packet apply requires --capture-lineage and exact admitted source membership');
}

if (APPLY && GRAPHIFY_SNAPSHOT_RECEIPT && !/^sha256:[a-f0-9]{64}$/i.test(GRAPHIFY_SNAPSHOT_RECEIPT.workspaceRevision ?? '')) {
  throw new Error('GRAPHIFY_SNAPSHOT_WORKSPACE_REVISION_REQUIRED');
}

if (REQUIRE_LINEAGE && !CAPTURE_LINEAGE) {
  throw new Error('REQUIRE_LINEAGE_REQUIRES_CAPTURE_LINEAGE: --require-lineage must be combined with --capture-lineage');
}

const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
const REDIS_HOST   = process.env.REDIS_HOST   || '127.0.0.1';
const REDIS_PORT   = parseInt(process.env.REDIS_PORT || '6379', 10);
const REDIS_PASS   = process.env.REDIS_PASSWORD || process.env.REDIS_PASS || 'redis';

const DB_BATCH     = 200;  // rows per INSERT batch
const REPORT_DIR   = path.resolve(ROOT, 'docs/reports');

// ── Utilities ─────────────────────────────────────────────────────────────────

/**
 * Extract directory_path from source_ref (e.g. "src/lib/server/auth.ts" → "src/lib/server")
 */
function extractDirectoryPath(sourceRef) {
  if (!sourceRef) return '';
  const parts = sourceRef.split('/');
  return parts.slice(0, -1).join('/') || '.';
}

/**
 * Extract feature_id from source_ref pattern (heuristic)
 * Examples:
 *   "src/lib/server/auth.ts" → "auth"
 *   "src/routes/api/cases/+server.ts" → "cases"
 *   "sveltekit-frontend/src/lib/retrieval/search.ts" → "search"
 */
function extractFeatureId(sourceRef) {
  if (!sourceRef) return 'unknown';

  // Remove extension and path separators
  const base = sourceRef.split('/').pop()?.replace(/\.\w+$/, '') || 'unknown';

  // If it's a route (+server, +page, +layout), use parent directory
  if (base.startsWith('+')) {
    const parts = sourceRef.split('/');
    if (parts.length >= 2) {
      return parts[parts.length - 2];
    }
  }

  return base;
}

/**
 * Generate stable packet_key from source_ref.
 * Uses the stable legacy `packet:<12hex>` form so the writer stays aligned
 * with the live atlas_packets row family already in the database.
 */
function generatePacketKey(sourceRef) {
  return legacyPacketKeyFromSourceRef(sourceRef);
}

/**
 * Determine domain_class heuristic based on source_ref
 * Used as default; will be overridden by classify-domain-ontology.mjs
 */
function inferDomainClass(sourceRef) {
  const lower = (sourceRef || '').toLowerCase();

  if (lower.includes('auth') || lower.includes('login') || lower.includes('user')) return 'auth_login_register';
  if (lower.includes('case') || lower.includes('matter') || lower.includes('client')) return 'case_management';
  if (lower.includes('evidence') || lower.includes('upload')) return 'evidence_upload_storage';
  if (lower.includes('document') || lower.includes('pdf') || lower.includes('parser')) return 'document_processing';
  if (lower.includes('rag') || lower.includes('retrieval') || lower.includes('search') || lower.includes('bm25')) return 'rag_retrieval';
  if (lower.includes('cache') || lower.includes('redis') || lower.includes('bifrost')) return 'cache_layer';
  if (lower.includes('agent') || lower.includes('mcp') || lower.includes('tool')) return 'agent_orchestration';
  if (lower.includes('graph') || lower.includes('neo4j') || lower.includes('topology')) return 'graph_topology';
  if (lower.includes('embed') || lower.includes('vector') || lower.includes('qdrant')) return 'embedding_indexing';

  // Default fallback
  return 'rag_retrieval';
}

/**
 * Write JSON report
 */
function writeReport(report) {
  try {
    mkdirSync(REPORT_DIR, { recursive: true });
    const reportPath = REPORT_ARG ? path.resolve(ROOT, REPORT_ARG.slice('--report='.length))
      : path.join(REPORT_DIR, 'chunk-registration-report.json');
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    console.log(`\nReport: ${reportPath}`);
  } catch (err) {
    console.error(`Failed to write report: ${err.message}`);
  }
}

function assertFreshSnapshotReceipt() {
  if (!(APPLY && CAPTURE_LINEAGE && GRAPHIFY_SNAPSHOT_RECEIPT)) return;
  const tsx = path.resolve(ROOT, 'node_modules/.bin/tsx.cmd');
  if (!existsSync(tsx)) {
    throw new Error('SNAPSHOT_FRESHNESS_CHECK_UNAVAILABLE: node_modules/.bin/tsx.cmd is required before a lineage apply');
  }
  const output = execFileSync(tsx, [
    path.resolve(ROOT, 'scripts/atlas/validate-current-snapshot-receipt-freshness-v1.mts'),
    `--receipt=${GRAPHIFY_SNAPSHOT_RECEIPT.filePath}`,
  ], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let result;
  try {
    result = JSON.parse(output.trim().split(/\r?\n/).at(-1));
  } catch {
    throw new Error(`SNAPSHOT_FRESHNESS_CHECK_INVALID_OUTPUT: ${output.slice(-500)}`);
  }
  if (result.status !== 'RECEIPT_FRESH_FOR_BOUND_WRITE') {
    throw new Error(`GRAPHIFY_SNAPSHOT_RECEIPT_STALE: ${result.status}; see ${result.reportPath}`);
  }
}

function assertBoundedLineageReceipt() {
  if (!(CAPTURE_LINEAGE && BOUNDED_LINEAGE_RECEIPT)) return;
  const receipt = BOUNDED_LINEAGE_RECEIPT.parsed;
  const requested = [...SOURCE_REFS_ALLOWLIST].sort();
  const captured = [...new Set(receipt.targetSourceRefs.map((value) => String(value).trim().replaceAll('\\', '/')))].sort();
  if (requested.length !== captured.length || requested.some((value, index) => value !== captured[index])) {
    throw new Error('BOUNDED_LINEAGE_TARGET_SET_MISMATCH: receipt targetSourceRefs must exactly cover --source-refs-file');
  }
  for (const binding of receipt.bindings) {
    const sourceRef = String(binding.sourceRef);
    const bytes = readWorkspaceSourceBytes(sourceRef);
    const currentDigest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    if (currentDigest !== `sha256:${String(binding.contentDigest).replace(/^sha256:/i, '').toLowerCase()}`) {
      throw new Error(`TARGET_SOURCE_CONTENT_DRIFT:${sourceRef}`);
    }
    if (bytes.byteLength !== Number(binding.byteLength)) throw new Error(`TARGET_SOURCE_BYTE_LENGTH_DRIFT:${sourceRef}`);
  }
}

function readWorkspaceSourceBytes(sourceRef) {
  const normalized = String(sourceRef ?? '').replaceAll('\\', '/');
  if (!normalized || path.isAbsolute(normalized) || normalized.split('/').includes('..')) {
    throw new Error('CHUNK_SOURCE_PATH_INVALID');
  }
  const root = realpathSync(ROOT);
  const target = realpathSync(path.resolve(root, normalized));
  const relative = path.relative(root, target);
  if (!relative || relative === '.' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('CHUNK_SOURCE_PATH_OUTSIDE_WORKSPACE');
  }
  return readFileSync(target);
}

// ── PacketKeyV2 admission (preflight only) ───────────────────────────────────
// Keys come from a frozen manifest produced by the TypeScript PacketKeyV2 owner
// (scripts/atlas/build-packet-key-v2-admission-manifest-v1.mts); this script never derives a key from source_ref on this path.
// It re-classifies every entry against LIVE state and reports drift. There is NO ON CONFLICT DO NOTHING here and NO INSERT in this tranche.
const V2_MANIFEST_ROOT_ARG = process.argv.find(a => a.startsWith('--packet-key-v2-manifest-root='));
const V2_AUTH_ARG = process.argv.find(a => a.startsWith('--apply-authorization='));

async function runPacketKeyV2Preflight(pool) {
  const rootSha = V2_MANIFEST_ROOT_ARG.split('=')[1];
  const dir = path.join(ROOT, 'docs', 'reports', 'packet-key-v2-admission-v1', rootSha);
  const { root, entries } = loadPacketKeyV2AdmissionManifest(dir, rootSha);
  const executionRows = (await pool.query(`
    SELECT status, canonical_authority, workspace_revision::text AS workspace_revision
      FROM graphify_executions
     WHERE execution_id = $1::uuid AND workspace_revision::text = $2
  `, [root.executionId, root.workspaceRevision])).rows;
  const canonicalExecution = executionRows.length === 1 && isCanonicalGraphifyExecution(executionRows[0], root.workspaceRevision);
  const registryState = (await pool.query(`
    SELECT to_regclass('public.atlas_packet_identity_registry_v1') IS NOT NULL AS registry_present,
           to_regclass('public.atlas_packet_identity_aliases_v1') IS NOT NULL AS aliases_present,
           EXISTS (
             SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
              WHERE t.tgname = 'trg_atlas_packet_identity_aliases_v1_guard'
                AND t.tgrelid = to_regclass('public.atlas_packet_identity_aliases_v1')
                AND NOT t.tgisinternal AND t.tgenabled <> 'D'
                AND p.proname = 'atlas_packet_identity_aliases_v1_guard_fn'
           ) AS source_guard_present
  `)).rows[0];
  const registryContractApplied = registryState.registry_present && registryState.aliases_present && registryState.source_guard_present;
  if (APPLY) {
    if (!canonicalExecution) throw new Error('GRAPHIFY_EXECUTION_NOT_CANONICAL');
    const authorizationReceipt = V2_AUTH_ARG ? JSON.parse(readFileSync(path.resolve(ROOT, V2_AUTH_ARG.split('=').slice(1).join('=')), 'utf8')) : null;
    assertApplyAuthorized({ authorizationReceipt, manifestRootSha256: rootSha, registryContractApplied });
    throw new Error('PACKET_KEY_V2_APPLY_NOT_IMPLEMENTED_IN_THIS_TRANCHE: registry inserts are staged as parameterized statements only; transactional execution and independent readback remain unwired');
  }
  const refs = entries.map(e => e.canonicalSourceRef);
  const v2Keys = entries.map(e => e.packetKeyV2);
  const legacyKeys = entries.map(e => e.legacyCompatibilityKey.key);
  const q = async (text, param) => (await pool.query(text, [param])).rows;
  const storedV2 = new Map(registryState.registry_present
    ? (await q('SELECT packet_key, source_ref FROM atlas_packet_identity_registry_v1 WHERE packet_key = ANY($1::text[])', v2Keys)).map(r => [r.packet_key, r.source_ref])
    : []);
  const storedLegacy = new Map((await q('SELECT packet_key, source_ref FROM atlas_packets WHERE packet_key = ANY($1::text[])', legacyKeys)).map(r => [r.packet_key, r.source_ref]));
  const bySourceRef = new Map();
  for (const r of await q('SELECT packet_key, source_ref FROM atlas_packets WHERE source_ref = ANY($1::text[])', refs)) bySourceRef.set(r.source_ref, [...(bySourceRef.get(r.source_ref) ?? []), r.packet_key]);
  const aliasByV2 = new Map();
  if (registryState.aliases_present) {
    for (const r of await q("SELECT alias_key, canonical_packet_key FROM atlas_packet_identity_aliases_v1 WHERE canonical_packet_key = ANY($1::text[]) AND alias_kind = 'PACKET_KEY_V1_STORAGE_TO_V2'", v2Keys)) aliasByV2.set(r.canonical_packet_key, [...(aliasByV2.get(r.canonical_packet_key) ?? []), r.alias_key]);
  }
  const counts = {};
  const drift = [];
  for (const entry of entries) {
    const verdict = classifyV2AdmissionLiveState({ sourceRef: entry.canonicalSourceRef, packetKeyV2: entry.packetKeyV2, legacyKey: entry.legacyCompatibilityKey.key, live: {
      v2StoredFor: storedV2.get(entry.packetKeyV2) ?? null, aliasedStorageKeys: aliasByV2.get(entry.packetKeyV2) ?? [], existingStorageKeys: bySourceRef.get(entry.canonicalSourceRef) ?? [], legacyStoredFor: storedLegacy.get(entry.legacyCompatibilityKey.key) ?? null } });
    counts[verdict.status] = (counts[verdict.status] ?? 0) + 1;
    if (verdict.status !== entry.status) drift.push({ sourceRef: entry.canonicalSourceRef, manifestStatus: entry.status, liveStatus: verdict.status, code: verdict.code });
  }
  const receipt = { schema: 'atlas.packet-key-v2-admission-preflight.v1', mode: 'READ_ONLY_PREFLIGHT', writesPerformed: false, generatedAt: new Date().toISOString(),
    manifestRootSha256: rootSha, entryCount: entries.length, liveCounts: counts, driftFromManifest: drift.length, driftSamples: drift.slice(0, 20), canonicalExecution, registryContractApplied,
    registryPresent: registryState.registry_present, aliasesPresent: registryState.aliases_present, sourceGuardPresent: registryState.source_guard_present,
    result: !canonicalExecution ? 'PREFLIGHT_BLOCKED_NONCANONICAL_EXECUTION' : drift.length === 0 && !counts.IDENTITY_CONFLICT && !counts.PACKET_KEY_CANONICAL_COLLISION ? (registryContractApplied ? 'PREFLIGHT_CLEAN' : 'PREFLIGHT_CLEAN_REGISTRY_V1_DDL_NOT_APPLIED') : 'PREFLIGHT_DRIFT_OR_CONFLICT' };
  writeFileSync(path.join(ROOT, 'docs', 'reports', 'packet-key-v2-admission-preflight-v1.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt, null, 2));
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n═══ Chunk Registration ${DRY_RUN ? '(DRY_RUN)' : '(APPLY)'} ═══\n`);

  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 3 });

  if (V2_MANIFEST_ROOT_ARG) {
    try { await runPacketKeyV2Preflight(pool); } finally { await pool.end(); }
    return;
  }

  if (CAPTURE_LINEAGE) {
    const { rows } = await pool.query(`
      SELECT to_regclass('public.atlas_packet_chunk_lineage') AS lineage_table
    `);
    if (!rows[0]?.lineage_table) {
      throw new Error('LINEAGE_TABLE_UNAVAILABLE: --capture-lineage requires the additive atlas_packet_chunk_lineage table; no schema change is attempted');
    }
  }

  let redis = null;
  let redisReady = false;
  try {
    redis = new Redis({
      host: REDIS_HOST, port: REDIS_PORT, password: REDIS_PASS,
      lazyConnect: true, maxRetriesPerRequest: 1,
      enableOfflineQueue: false, retryStrategy: () => null,
    });
    redis.on('error', () => {});
    await redis.connect();
    await redis.ping();
    redisReady = true;
    console.log('Redis: connected');
  } catch {
    console.log('Redis: offline (optional)');
  }

  try {
    // ── 1. Find orphaned chunks ────────────────────────────────────────────────
    console.log('\nFinding orphaned chunks...');
    let orphans;
    let allowlistStats = null;
    if (SOURCE_REFS_ALLOWLIST) {
      // Explicit allowlist path: verify each requested source_ref is actually a
      // real, current orphan (never trust the file's contents blindly -- the
      // eligibility classification that produced the file may be stale).
      const { rows } = await pool.query(`
        SELECT DISTINCT cci.relative_path as source_ref
        FROM codebase_chunk_index cci
        WHERE NULLIF(BTRIM(cci.relative_path), '') IS NOT NULL
          AND cci.relative_path = ANY($1::text[])
          AND NOT EXISTS (SELECT 1 FROM public.atlas_packets p WHERE p.source_ref = cci.relative_path
            AND ($3::boolean IS FALSE OR NULLIF(BTRIM(p.packet_key), '') IS NOT NULL))
        ORDER BY cci.relative_path
        LIMIT $2
      `, [[...SOURCE_REFS_ALLOWLIST], MAX_ROWS, Boolean(BOUNDED_LINEAGE_RECEIPT && CAPTURE_LINEAGE)]);
      orphans = rows;
      const foundSet = new Set(rows.map((r) => r.source_ref));
      allowlistStats = {
        requested: SOURCE_REFS_ALLOWLIST.size,
        resolvedAsOrphan: rows.length,
        notFoundOrAlreadyRegistered: [...SOURCE_REFS_ALLOWLIST].filter((s) => !foundSet.has(s)),
      };
      console.log(`Allowlist: requested ${allowlistStats.requested}, resolved ${allowlistStats.resolvedAsOrphan} as real current orphans`);
      if (allowlistStats.notFoundOrAlreadyRegistered.length > 0) {
        console.log(`  Not found as a live orphan (already registered, or no longer in codebase_chunk_index): ${allowlistStats.notFoundOrAlreadyRegistered.length}`);
      }
    } else {
      const { rows } = await pool.query(`
        SELECT DISTINCT cci.relative_path as source_ref
        FROM codebase_chunk_index cci
        WHERE NULLIF(BTRIM(cci.relative_path), '') IS NOT NULL
          AND cci.relative_path NOT IN (SELECT source_ref FROM atlas_packets WHERE source_ref IS NOT NULL)
        ORDER BY cci.relative_path
        LIMIT $1
      `, [MAX_ROWS]);
      orphans = rows;
    }

    console.log(`Found ${orphans.length.toLocaleString()} orphaned source_refs`);

    if (orphans.length === 0) {
      console.log('No orphans to register.');
      writeReport({
        generated: new Date().toISOString(),
        mode: APPLY ? 'apply' : 'dry-run',
        orphaned_found: 0,
        registered: 0,
        status: 'no_orphans'
      });
      return;
    }

    // ── 2. Build registration payload ──────────────────────────────────────────
    console.log('\nPreparing registration payload...');
    const toRegister = orphans.map(o => {
      const sourceRef = String(o.source_ref ?? '').trim();
      if (!sourceRef) throw new Error('SOURCE_REF_REQUIRED: refusing to prepare an orphan registration without a non-empty source_ref');
      const directoryPath = extractDirectoryPath(sourceRef);
      const featureId = extractFeatureId(sourceRef);
      const packetKey = generatePacketKey(sourceRef);
      const domainClass = inferDomainClass(sourceRef);

      return {
        packet_key: packetKey,
        source_ref: sourceRef,
        directory_path: directoryPath,
        feature_id: featureId,
        domain_class: domainClass,  // Heuristic; overridden by classify-domain-ontology
        source_kind: 'codebase_chunk',
        created_at: new Date(),
        updated_at: new Date(),
      };
    });
    assertLegacyPacketKeyCorpusV1(toRegister.map(registration => ({
      packetKey: registration.packet_key,
      sourceRef: registration.source_ref,
    })));

    // Re-materialize and compare the live workspace immediately before any
    // lineage-bearing INSERT. A receipt that was valid for an earlier tree is
    // never sufficient for a current write.
    if (BOUNDED_LINEAGE_RECEIPT) assertBoundedLineageReceipt();
    else assertFreshSnapshotReceipt();

    const lineageBySourceRef = new Map();
    if (CAPTURE_LINEAGE && BOUNDED_LINEAGE_RECEIPT) {
      for (const binding of BOUNDED_LINEAGE_RECEIPT.parsed.bindings) {
        for (const chunk of binding.chunks ?? []) {
          const list = lineageBySourceRef.get(binding.sourceRef) ?? [];
          list.push({
            source_ref: binding.sourceRef,
            canonical_chunk_id: chunk.canonicalChunkId,
            chunk_row_id: chunk.chunkRowId,
            chunk_content_hash: chunk.chunkContentHash,
            chunk_preimage_checksum: chunk.chunkPreimageChecksum,
            workspace_id: BOUNDED_LINEAGE_RECEIPT.parsed.workspaceId,
            source_revision: binding.sourceRevision,
            source_ref_binding: binding.sourceRef,
            workspace_revision: BOUNDED_LINEAGE_RECEIPT.parsed.workspaceRevisionAtCapture,
            content_digest: binding.contentDigest,
            binding_checksum: binding.bindingChecksum ?? binding.checksum,
          });
          lineageBySourceRef.set(binding.sourceRef, list);
        }
      }
    } else if (CAPTURE_LINEAGE && GRAPHIFY_SNAPSHOT_RECEIPT) {
      // Receipt-driven path: membership is read exclusively from the immutable
      // graphify_execution_file_membership_v2 ledger for the receipt's proven execution_id
      // (the legacy graphify_execution_files table stopped being written after 2026-09-09;
      // v2 carries every execution, including the older ones) --
      // graphify_files is not consulted at all here, so its mutability and the
      // now-fixed (but still legacy) tie-break are entirely bypassed.
      const sourceRefs = toRegister.map(row => row.source_ref);
      const { rows: lineageRows } = await pool.query(`
        SELECT
          cci.relative_path AS source_ref,
          cci.chunk_id AS canonical_chunk_id,
          MIN(cci.id::text) AS chunk_row_id,
          ge.workspace_id::text AS workspace_id,
          gef.execution_id::text AS execution_id,
          gef.repository_id,
          gef.workspace_revision,
          NULLIF(BTRIM(gef.code_source_revision::text), '') AS code_source_revision,
          NULLIF(BTRIM(gef.code_source_revision::text), '') AS source_revision,
          gef.content_hash,
          b.repo_id AS binding_repository_id,
          b.source_revision AS binding_source_revision,
          b.binding_checksum
        FROM codebase_chunk_index cci
        JOIN graphify_execution_file_membership_v2 gef
          ON gef.source_ref = cci.relative_path AND gef.execution_id = $2::uuid
        JOIN graphify_executions ge ON ge.execution_id = gef.execution_id
        LEFT JOIN atlas_workspace_source_bindings b
          ON b.canonical_source_ref = gef.source_ref
         AND b.workspace_revision = gef.workspace_revision
         AND b.source_revision = gef.code_source_revision
         AND regexp_replace(BTRIM(b.content_digest), '^sha256:', '', 'i')
             = regexp_replace(BTRIM(gef.content_hash), '^sha256:', '', 'i')
        WHERE cci.relative_path = ANY($1::text[])
          AND gef.repository_id = 'repo:root'
          AND gef.workspace_revision = $3
          AND ge.workspace_revision = $3
          AND NULLIF(BTRIM(cci.chunk_id::text), '') IS NOT NULL
        GROUP BY cci.relative_path, cci.chunk_id, ge.workspace_id, gef.execution_id,
                 gef.repository_id, gef.workspace_revision, gef.code_source_revision, gef.content_hash,
                 b.repo_id, b.source_revision, b.binding_checksum
        ORDER BY cci.relative_path, cci.chunk_id
      `, [sourceRefs, GRAPHIFY_SNAPSHOT_RECEIPT.executionId, GRAPHIFY_SNAPSHOT_RECEIPT.workspaceRevision]);

      for (const row of lineageRows) {
        const list = lineageBySourceRef.get(row.source_ref) ?? [];
        list.push(row);
        lineageBySourceRef.set(row.source_ref, list);
      }
    } else if (CAPTURE_LINEAGE) {
      // Legacy-bridge path (diagnostic dry-run only -- see the APPLY-gate check
      // above; this branch can never be reached with --apply).
      const sourceRefs = toRegister.map(row => row.source_ref);
      const { rows: lineageRows } = await pool.query(`
        SELECT
          cci.relative_path AS source_ref,
          cci.chunk_id AS canonical_chunk_id,
          MIN(cci.id::text) AS chunk_row_id,
          gf.workspace_id::text AS workspace_id,
          NULLIF(BTRIM(gf.code_source_revision::text), '') AS source_revision
        FROM codebase_chunk_index cci
        LEFT JOIN LATERAL (
          SELECT gf.workspace_id, gf.code_source_revision
          FROM graphify_files gf
          JOIN graphify_runs gr ON gr.run_id = gf.last_seen_run_id
          WHERE gf.source_ref = cci.relative_path AND gr.status = 'COMPLETED'
          ORDER BY gr.completed_at DESC, gf.file_id DESC
          LIMIT 1
        ) gf ON TRUE
        WHERE cci.relative_path = ANY($1::text[])
          AND NULLIF(BTRIM(cci.chunk_id::text), '') IS NOT NULL
        GROUP BY cci.relative_path, cci.chunk_id, gf.workspace_id, gf.code_source_revision
        ORDER BY cci.relative_path, cci.chunk_id
      `, [sourceRefs]);

      for (const row of lineageRows) {
        const list = lineageBySourceRef.get(row.source_ref) ?? [];
        list.push(row);
        lineageBySourceRef.set(row.source_ref, list);
      }
    }

    const lineageStats = {
      enabled: CAPTURE_LINEAGE,
      evidenceSource: BOUNDED_LINEAGE_RECEIPT ? 'bounded_snapshot_and_workspace_source_bindings'
        : GRAPHIFY_SNAPSHOT_RECEIPT ? 'graphify_execution_file_membership_v2' : (CAPTURE_LINEAGE ? 'graphify_files_legacy_bridge' : null),
      snapshotReceiptExecutionId: GRAPHIFY_SNAPSHOT_RECEIPT?.executionId ?? null,
      sourceRefsWithNamespace: 0,
      sourceRefsWithoutNamespace: 0,
      membershipsPlanned: 0,
      membershipsWritten: 0,
      membershipsSkipped: 0,
      chunksSourceVerified: 0,
      chunksSourceBlocked: 0,
      chunkSourceBlockReasons: {},
    };

    const admittedSourceRevisionByRef = new Map();
    if (CAPTURE_LINEAGE && (APPLY || BOUNDED_LINEAGE_RECEIPT)) {
      if (toRegister.length > MAX_CHUNK_LINEAGE_BATCH_FILES) {
        throw new Error('CHUNK_LINEAGE_BATCH_FILE_LIMIT_EXCEEDED');
      }
      let sourceBytesRead = 0;
      let chunkBytesRead = 0;
      for (const registration of toRegister) {
        const candidates = lineageBySourceRef.get(registration.source_ref) ?? [];
        const sourceRevision = BOUNDED_LINEAGE_RECEIPT
          ? candidates[0]?.source_revision
          : resolvePacketSourceRevisionV1({
              sourceRef: registration.source_ref,
              executionId: GRAPHIFY_SNAPSHOT_RECEIPT.executionId,
              workspaceRevision: GRAPHIFY_SNAPSHOT_RECEIPT.workspaceRevision,
              rows: candidates.map((row) => ({
                source_ref: row.source_ref,
                execution_id: row.execution_id,
                repository_id: row.repository_id,
                workspace_revision: row.workspace_revision,
                code_source_revision: row.code_source_revision,
                content_hash: row.content_hash,
                binding_repository_id: row.binding_repository_id,
                binding_source_revision: row.binding_source_revision,
                binding_checksum: row.binding_checksum,
              })),
            });
        admittedSourceRevisionByRef.set(registration.source_ref, sourceRevision);
        const chunkIds = [...new Set(candidates.map((row) => row.canonicalChunkId ?? row.canonical_chunk_id).filter(Boolean))];
        try {
          if (chunkIds.length === 0) throw new Error('CHUNK_LINEAGE_MEMBERSHIP_EMPTY');
          const sourceBytes = readWorkspaceSourceBytes(registration.source_ref);
          sourceBytesRead += sourceBytes.byteLength;
          if (sourceBytesRead > MAX_CHUNK_LINEAGE_BATCH_BYTES) {
            const error = new Error('CHUNK_LINEAGE_BATCH_SOURCE_BYTES_LIMIT_EXCEEDED');
            error.code = 'CHUNK_LINEAGE_BATCH_LIMIT_EXCEEDED';
            throw error;
          }
          const { rows: chunkSummaryRows } = await pool.query(`
            SELECT COUNT(*)::int AS chunk_count,
                   COALESCE(SUM(max_content_bytes), 0)::bigint AS chunk_bytes
              FROM (
                SELECT chunk_id, MAX(octet_length(content)) AS max_content_bytes
                  FROM codebase_chunk_index
                 WHERE relative_path = $1 AND chunk_id = ANY($2::text[])
                 GROUP BY chunk_id
              ) bounded_chunks
          `, [registration.source_ref, chunkIds]);
          const chunkCount = Number(chunkSummaryRows[0]?.chunk_count ?? 0);
          const sourceChunkBytes = Number(chunkSummaryRows[0]?.chunk_bytes ?? 0);
          if (chunkCount > MAX_CHUNKS_PER_LINEAGE_SOURCE) throw new Error('CHUNK_LINEAGE_SOURCE_CHUNK_LIMIT_EXCEEDED');
          chunkBytesRead += sourceChunkBytes;
          if (chunkBytesRead > MAX_CHUNK_LINEAGE_BATCH_BYTES) {
            const error = new Error('CHUNK_LINEAGE_BATCH_CHUNK_BYTES_LIMIT_EXCEEDED');
            error.code = 'CHUNK_LINEAGE_BATCH_LIMIT_EXCEEDED';
            throw error;
          }
          const { rows: chunkRows } = await pool.query(`
            SELECT chunk_id AS canonical_chunk_id,
                   MIN(content) AS content,
                   COUNT(DISTINCT content)::int AS content_variant_count
              FROM codebase_chunk_index
             WHERE relative_path = $1 AND chunk_id = ANY($2::text[])
             GROUP BY chunk_id
          `, [registration.source_ref, chunkIds]);
          const qualification = qualifyChunkLineageRowsV1({
            sourceBytes,
            sourceRef: registration.source_ref,
            sourceRevision,
            chunks: chunkRows.map((row) => ({
              canonicalChunkId: row.canonical_chunk_id,
              content: row.content,
              contentVariantCount: Number(row.content_variant_count),
            })),
          });
          const verifiedIds = new Set(qualification.qualifiedChunks.map((chunk) => chunk.canonicalChunkId));
          const candidateCounts = new Map();
          for (const row of candidates) {
            const canonicalChunkId = row.canonicalChunkId ?? row.canonical_chunk_id;
            candidateCounts.set(canonicalChunkId, (candidateCounts.get(canonicalChunkId) ?? 0) + 1);
          }
          for (const [canonicalChunkId, count] of candidateCounts) {
            if (count > 1) {
              verifiedIds.delete(canonicalChunkId);
              lineageStats.chunkSourceBlockReasons.CHUNK_ID_MISSING_OR_DUPLICATE =
                (lineageStats.chunkSourceBlockReasons.CHUNK_ID_MISSING_OR_DUPLICATE ?? 0) + 1;
            }
          }
          lineageBySourceRef.set(registration.source_ref, candidates.filter((row) =>
            verifiedIds.has(row.canonicalChunkId ?? row.canonical_chunk_id)));
          lineageStats.chunksSourceVerified += verifiedIds.size;
          lineageStats.chunksSourceBlocked += chunkIds.length - verifiedIds.size;
          const fetchedIds = new Set(chunkRows.map((row) => row.canonical_chunk_id));
          const missingContentRows = chunkIds.filter((chunkId) => !fetchedIds.has(chunkId)).length;
          if (missingContentRows > 0) {
            lineageStats.chunkSourceBlockReasons.CHUNK_CONTENT_ROW_MISSING =
              (lineageStats.chunkSourceBlockReasons.CHUNK_CONTENT_ROW_MISSING ?? 0) + missingContentRows;
          }
          for (const chunk of qualification.blockedChunks) {
            const reason = chunk.reason;
            lineageStats.chunkSourceBlockReasons[reason] = (lineageStats.chunkSourceBlockReasons[reason] ?? 0) + 1;
          }
          if (qualification.status === 'BLOCKED') {
            const reason = qualification.reason;
            lineageStats.chunkSourceBlockReasons[reason] = (lineageStats.chunkSourceBlockReasons[reason] ?? 0) + chunkIds.length;
          }
        } catch (error) {
          if (error?.code === 'CHUNK_LINEAGE_BATCH_LIMIT_EXCEEDED') throw error;
          lineageBySourceRef.set(registration.source_ref, []);
          lineageStats.chunksSourceBlocked += chunkIds.length;
          const reason = error instanceof Error ? error.message : String(error);
          lineageStats.chunkSourceBlockReasons[reason] = (lineageStats.chunkSourceBlockReasons[reason] ?? 0) + chunkIds.length;
        }
      }
    }

    if (DRY_RUN) {
      const boundSources = [];
      if (CAPTURE_LINEAGE && BOUNDED_LINEAGE_RECEIPT) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
          const { rows: [profile] } = await client.query(`SELECT current_database() AS database, current_user AS actor,
            current_schema() AS schema, current_setting('search_path') AS search_path,
            current_setting('transaction_read_only') AS read_only`);
          for (const registration of toRegister) {
            const sourceRef = registration.source_ref;
            const candidates = lineageBySourceRef.get(sourceRef) ?? [];
            try {
              const binding = BOUNDED_LINEAGE_RECEIPT.parsed.bindings.find(row => row.sourceRef === sourceRef);
              if (candidates.length !== binding?.chunks?.length) throw new Error('BOUNDED_LINEAGE_MEMBER_SET_INCOMPLETE');
              const lineage = await verifyPacketRegistrationLineageV1(client, {
                sourceRef, sourceRevision: admittedSourceRevisionByRef.get(sourceRef),
                workspaceRevision: BOUNDED_LINEAGE_RECEIPT.parsed.workspaceRevisionAtCapture,
                workspaceId: BOUNDED_LINEAGE_RECEIPT.parsed.workspaceId,
                sourceBytes: readWorkspaceSourceBytes(sourceRef), candidates,
              });
              boundSources.push({ profile, sourceRef, packetKey: registration.packet_key, ...lineage });
            } catch (error) {
              boundSources.push({ profile, sourceRef, refused: error.message });
            }
          }
        } finally {
          try { await client.query('ROLLBACK'); } finally { client.release(); }
        }
      }
      console.log(`\n(Dry-run) Would register ${toRegister.length} chunks:`);
      if (VERBOSE && toRegister.length <= 20) {
        for (const reg of toRegister.slice(0, 20)) {
          console.log(`  ${reg.source_ref} → ${reg.feature_id} (${reg.domain_class})`);
        }
        if (toRegister.length > 20) console.log(`  ... and ${toRegister.length - 20} more`);
      } else if (VERBOSE) {
        console.log(`  Sample: ${toRegister[0].source_ref} → ${toRegister[0].feature_id}`);
      }

      writeReport({
        generated: new Date().toISOString(),
        mode: 'dry-run',
        orphaned_found: toRegister.length,
        would_register: BOUNDED_LINEAGE_RECEIPT ? boundSources.filter(row => !row.refused).length : toRegister.length,
        status: boundSources.some(row => row.refused) ? 'dry_run_lineage_refused' : 'dry_run_complete',
        boundSources,
        writesPerformed: false,
        allowlist: allowlistStats,
        lineage: CAPTURE_LINEAGE ? buildLineagePreview(toRegister, lineageBySourceRef, lineageStats) : lineageStats,
      });
      return;
    }

    if (CAPTURE_LINEAGE) {
      // The opt-in lineage path is per-source transactional: packet creation
      // and its exact admitted source-revision memberships commit together.
      let registered = 0;
      let skipped = 0;
      let failed = 0;
      for (const registration of toRegister) {
        const candidates = lineageBySourceRef.get(registration.source_ref) ?? [];
        const namespace = candidates.find(row => row.workspace_id);
        if (!namespace) {
          lineageStats.sourceRefsWithoutNamespace += 1;
          lineageStats.membershipsSkipped += candidates.length;
          failed += 1;
          console.error(`Source refused (${registration.source_ref}): CHUNK_LINEAGE_MEMBERSHIP_EMPTY`);
          continue;
        }
        lineageStats.sourceRefsWithNamespace += 1;
        lineageStats.membershipsPlanned += candidates.length;
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          if (BOUNDED_LINEAGE_RECEIPT) {
            const binding = BOUNDED_LINEAGE_RECEIPT.parsed.bindings.find(row => row.sourceRef === registration.source_ref);
            if (candidates.length !== binding?.chunks?.length) throw new Error('BOUNDED_LINEAGE_MEMBER_SET_INCOMPLETE');
            if (candidates.some(row => !row.chunk_content_hash || !row.chunk_preimage_checksum)) {
              throw new Error('BOUNDED_LINEAGE_CHUNK_PREIMAGE_REQUIRED');
            }
          }
          const sourceRevision = admittedSourceRevisionByRef.get(registration.source_ref);
          const workspaceRevision = namespace.workspace_revision;
          const lineage = await verifyPacketRegistrationLineageV1(client, {
            sourceRef: registration.source_ref,
            sourceRevision,
            workspaceRevision,
            workspaceId: namespace.workspace_id,
            sourceBytes: readWorkspaceSourceBytes(registration.source_ref),
            candidates,
            lock: true,
          });
          const packetResult = await client.query(
            `INSERT INTO public.atlas_packets (packet_id, packet_key, source_ref, source_revision, directory_path, feature_id,
                domain_class, source_kind, workspace_id, workspace_revision_key, lineage_binding_checksum, lineage_producer_revision,
                created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), now())`,
            [`packet_${createHash('sha256').update(registration.packet_key).digest('hex').slice(0, 24)}`, registration.packet_key,
              registration.source_ref, sourceRevision, registration.directory_path, registration.feature_id, registration.domain_class,
              registration.source_kind, namespace.workspace_id, workspaceRevision, lineage.bindingChecksum, lineage.producerRevision],
          );
          let written = 0;
          const membershipStatus = candidates.length === 1 ? 'EXACT_SINGLE_MEMBER' : 'EXACT_MULTI_MEMBER';
          for (const row of candidates) {
            // PACKET-CHUNK-LINEAGE-CONTRACT-01 defines membership by canonical chunk ID.
            // This writer has no verified producer ordinal to store.
            const result = await client.query(
              `INSERT INTO public.atlas_packet_chunk_lineage
                 (packet_key, canonical_chunk_id, chunk_row_id, source_ref, source_namespace, source_revision, membership_status, revision_status, chunk_ordinal, lineage_producer_revision, evidence_refs)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,$9,$10)`,
              [registration.packet_key, row.canonical_chunk_id, row.chunk_row_id, registration.source_ref, `workspace:${row.workspace_id}`,
                sourceRevision, membershipStatus, 'PROVEN', lineage.producerRevision, ['scripts/atlas/register-orphaned-chunks.mjs']],
            );
            written += result.rowCount ?? 0;
          }
          if (packetResult.rowCount !== 1 || written !== candidates.length) throw new Error('PACKET_MEMBERSHIP_WRITE_COUNT_MISMATCH');
          await client.query('COMMIT');
          registered += 1;
          lineageStats.membershipsWritten += written;
        } catch (err) {
          await client.query('ROLLBACK');
          failed += 1;
          console.error(`Source failed and was rolled back (${registration.source_ref}): ${err.message}`);
        } finally {
          client.release();
        }
      }
      writeReport({
        generated: new Date().toISOString(),
        mode: 'apply',
        allowlist: allowlistStats,
        lineage: lineageStats,
        orphaned_found: toRegister.length,
        registered,
        skipped,
        failed,
        status: failed === 0 ? 'registration_lineage_capture_complete' : 'registration_lineage_capture_partial_failure',
      });
      return;
    }

    // ── 3. Apply registration in batches ───────────────────────────────────────
    console.log('\nApplying registration...');
    let registered = 0;
    let skipped = 0;
    let failed = 0;

    for (let i = 0; i < toRegister.length; i += DB_BATCH) {
      const batch = toRegister.slice(i, i + DB_BATCH);

      // Build parameterized INSERT with ALL required columns
      const valueRows = batch.map((_, idx) => {
        return `($${idx * 9 + 1}, $${idx * 9 + 2}, $${idx * 9 + 3}, $${idx * 9 + 4}, $${idx * 9 + 5}, $${idx * 9 + 6}, $${idx * 9 + 7}, $${idx * 9 + 8}, $${idx * 9 + 9})`;
      });
      const flatParams = batch.flatMap((b, idx) => [
        `packet_${idx}_${Date.now()}`,  // packet_id (required, unique)
        b.packet_key,
        b.source_ref,
        b.directory_path,
        b.feature_id,
        b.domain_class,
        b.source_kind,
        b.created_at,
        b.created_at,  // updated_at
      ]);

      const insertSql = `
        INSERT INTO atlas_packets (packet_id, packet_key, source_ref, directory_path, feature_id, domain_class, source_kind, created_at, updated_at)
        VALUES ${valueRows.join(',')}
      `;

      try {
        const res = await pool.query(insertSql, flatParams);
        registered += res.rowCount ?? 0;
      } catch (err) {
        console.error(`Batch failed: ${err.message}`);
        failed += batch.length;
      }

      if ((i + batch.length) % 2000 === 0 || i + batch.length >= toRegister.length) {
        process.stdout.write(`\r  Registered: ${registered}/${toRegister.length}   `);
      }
    }

    console.log(`\n\n✅ Registration complete:`);
    console.log(`  Registered: ${registered}`);
    console.log(`  Skipped:    ${skipped}`);

    // ── 4. Verify counts ──────────────────────────────────────────────────────
    const { rows: countRows } = await pool.query(`
      SELECT COUNT(*) as total FROM atlas_packets WHERE source_kind = 'codebase_chunk'
    `);
    const totalChunkPackets = countRows[0]?.total ?? 0;

    console.log(`\nDatabase state:`);
    console.log(`  Total atlas_packets (codebase_chunk): ${totalChunkPackets}`);

    writeReport({
      generated: new Date().toISOString(),
      mode: 'apply',
      allowlist: allowlistStats,
      orphaned_found: toRegister.length,
      registered: registered,
      skipped: skipped,
      failed: failed,
      total_chunk_packets: totalChunkPackets,
      status: failed === 0 ? 'registration_complete' : 'registration_partial_failure'
    });

    console.log('\n✨ Next: run classify-domain-ontology.mjs to assign domain_class');
    console.log('   node scripts/atlas/classify-domain-ontology.mjs --apply --qdrant');

  } catch (err) {
    console.error(`Error: ${err.message}`);
    console.error(err.stack);
    process.exit(1);
  } finally {
    await pool.end();
    if (redisReady && redis) await redis.quit();
  }
}

function buildLineagePreview(registrations, lineageBySourceRef, stats) {
  const preview = registrations.map(registration => {
    const candidates = lineageBySourceRef.get(registration.source_ref) ?? [];
    const namespace = candidates.find(row => row.workspace_id);
    if (namespace) {
      stats.sourceRefsWithNamespace += 1;
      stats.membershipsPlanned += candidates.length;
    } else {
      stats.sourceRefsWithoutNamespace += 1;
      stats.membershipsSkipped += candidates.length;
    }
    return {
      source_ref: registration.source_ref,
      packet_key: registration.packet_key,
      namespace_proven: Boolean(namespace),
      chunk_count: candidates.length,
      membership_write: Boolean(namespace),
    };
  });
  return { ...stats, preview };
}

main();
