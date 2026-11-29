#!/usr/bin/env node
/**
 * warm-bifrost-semantic-cache.mjs
 *
 * Reads memory/packets/semantic-cache-candidates.jsonl (produced by
 * scripts/packets/semantic-cache-candidates.sql via DuckDB) and writes
 * the hot semantic routing state to Valkey under the bifrost:sem:* key layout.
 *
 * Key layout:
 *   bifrost:sem:query:{query_hash}         → JSON packet value  TTL 3600s
 *   bifrost:sem:feature:{feature_id}       → JSON[] array       TTL 3600s
 *   bifrost:sem:sourceRef:{sha256(ref)}    → query_hash         TTL 7200s
 *   bifrost:sem:intent:{intent_hash}       → query_hash         TTL 3600s
 *   bifrost:sem:reward:zset                → ZADD reward score
 *   bifrost:sem:stale:zset                 → ZADD mtime epoch
 *
 * FIXED 2026-09-04 (BIFROST-KEY-SEMANTICS-OWNER-01 Stage 2): this script previously wrote
 * query-hash-keyed entries under `bifrost:sem:packet:{query_hash}` — the SAME prefix
 * atlas-reward-cache.ts uses for a totally different identity (canonical packetKey). Moved to
 * the dedicated, previously-reserved-but-unused `bifrost:sem:query:*` prefix. See
 * docs/reports/parent-atlas-bitfrost-key-semantics-owner-v1.json for the full conflict writeup.
 *
 * Usage:
 *   node scripts/cache/warm-bifrost-semantic-cache.mjs [--dry-run] [--limit N]
 *
 * Two other, unrelated scripts share a near-identical name — do not conflate:
 *  - `sveltekit-frontend/scripts/cache/warm-bifrost-semantic-cache.mjs` — a STALE
 *    duplicate of THIS file (predates the Stage 2 fix above); still writes the dead
 *    `bifrost:sem:packet:{query_hash}` shape. Do not use it for new work.
 *  - `scripts/atlas/warm-bitfrost-semantic-cache.mjs` — reads Postgres
 *    `atlas_higher_hop_index` directly (not this DuckDB/JSONL source) and writes
 *    `bifrost:sem:packet:{packet_key}` keyed on canonical packetKey identity, a
 *    different identity axis from this script's query-hash keying. Its `--apply` is
 *    permanently hard-blocked pending revision-bound ACE packet identity.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import Redis from 'ioredis';
import { loadRepoEnv, resolveRedisConfig } from '../atlas/connection-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');
const ENV = loadRepoEnv(process.env);
const REDIS_CONFIG = resolveRedisConfig(ENV);

const argv = process.argv.slice(2);
const DRY_RUN = argv.includes('--dry-run');
const LIMIT_IDX = argv.indexOf('--limit');
const LIMIT = LIMIT_IDX >= 0 ? parseInt(argv[LIMIT_IDX + 1], 10) : 0;

const CANDIDATES_PATH = resolve(ROOT, 'memory', 'packets', 'semantic-cache-candidates.jsonl');
const TTL_PACKET  = 86400;   // 24h
const TTL_FEATURE = 86400;   // 24h
const TTL_SRCREF  = 172800;  // 48h

if (!fs.existsSync(CANDIDATES_PATH)) {
  console.error(`[bifrost-warm] candidates file not found: ${CANDIDATES_PATH}`);
  console.error(`  Run: npm run packets:duckdb:semantic  (requires DuckDB CLI)`);
  process.exit(1);
}

const redis = new Redis({
  host: REDIS_CONFIG.host,
  port: REDIS_CONFIG.port,
  password: REDIS_CONFIG.password,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  retryStrategy: () => null,
  connectTimeout: 3000,
});
redis.on('error', () => {});

// ── Helpers ───────────────────────────────────────────────────────────────
function sha256hex(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

// Normalize a raw query to a stable intent string for cross-phrasing cache hits
function intentNormalize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')   // strip punctuation
    .replace(/\s+/g, ' ')
    .trim();
}

function makePacketValue(c) {
  return {
    packet_uuid: c.packet_uuid ?? c.query_hash,
    feature_id: c.feature_id,
    source_refs: Array.isArray(c.source_refs) ? c.source_refs : [],
    state: { route: c.prompt, som_cluster: c.som_cluster, cache_tier: c.cache_tier },
    token_hints: Array.isArray(c.token_hints) ? c.token_hints : [],
    answer_hint: c.answer_hint ?? '',
    reward: Number(c.reward) || 0,
    confidence: Number(c.confidence) || 0,
    created_at: new Date().toISOString(),
  };
}

// ── Revision qualification (fail closed) ──────────────────────────────────
// Only records bound to an admitted workspace revision may enter the cache. The candidates
// file carries no source_revision/workspace_revision today, so a real run writes nothing
// until those fields exist and the admitted pin is set. Key names are unchanged.
const REVISION_RE = /^sha256:[a-f0-9]{64}$/;
const INCIDENT_WORKSPACE_REVISION = 'sha256:c63620c45fca8a3f2b3f17a45876925b7c978d4330bff273821de0d51d29a55c';
const ADMITTED_WORKSPACE_REVISION = (process.env.ATLAS_ADMITTED_WORKSPACE_REVISION ?? '').trim();

function qualifyRecordV1(c) {
  const reasons = [];
  if (!REVISION_RE.test(ADMITTED_WORKSPACE_REVISION)) reasons.push('NO_ADMITTED_WORKSPACE_REVISION');
  if (!REVISION_RE.test(String(c.workspace_revision ?? ''))) reasons.push('WORKSPACE_REVISION_MISSING');
  else if (c.workspace_revision === INCIDENT_WORKSPACE_REVISION) reasons.push('INCIDENT_REVISION_EXCLUDED');
  else if (c.workspace_revision !== ADMITTED_WORKSPACE_REVISION) reasons.push('WORKSPACE_REVISION_MISMATCH');
  if (!REVISION_RE.test(String(c.source_revision ?? ''))) reasons.push('SOURCE_REVISION_MISSING');
  return reasons;
}

// ── Main ──────────────────────────────────────────────────────────────────
async function main() {
  console.log(`[bifrost-warm] ${DRY_RUN ? 'DRY-RUN' : 'WRITE'} mode`);

  if (!DRY_RUN && !REVISION_RE.test(ADMITTED_WORKSPACE_REVISION)) {
    console.error('[bifrost-warm] BLOCKED: NO_ADMITTED_WORKSPACE_REVISION (set ATLAS_ADMITTED_WORKSPACE_REVISION from an accepted admission receipt). No writes performed.');
    process.exit(2);
  }

  if (!DRY_RUN) {
    await redis.connect();
    await redis.ping();
    console.log(`[bifrost-warm] Valkey connected`);
  }

  const rl = createInterface({
    input: fs.createReadStream(CANDIDATES_PATH),
    crlfDelay: Infinity,
  });

  const featureIndex = new Map(); // feature_id → [packet_value, ...]
  let processed = 0;
  let written = 0;
  let skipped = 0;
  let intents = 0;
  let unqualified = 0;
  const refusalCounts = {};

  for await (const line of rl) {
    if (!line.trim()) continue;
    if (LIMIT > 0 && processed >= LIMIT) break;
    processed++;

    let c;
    try { c = JSON.parse(line); } catch { skipped++; continue; }

    const reward = Number(c.reward) || 0;
    if (reward <= 0) { skipped++; continue; }

    const refusals = qualifyRecordV1(c);
    if (refusals.length > 0) {
      unqualified++;
      for (const r of refusals) refusalCounts[r] = (refusalCounts[r] || 0) + 1;
      continue;
    }

    const packetVal = makePacketValue(c);
    const packetJson = JSON.stringify(packetVal);

    if (DRY_RUN) {
      if (processed <= 3) {
        console.log(`  [dry] bifrost:sem:query:${c.query_hash} → reward=${reward.toFixed(4)}`);
      }
      written++;
      continue;
    }

    const pipeline = redis.pipeline();

    // 1. query-result key (was mistakenly bifrost:sem:packet:*, see file header note)
    pipeline.setex(`bifrost:sem:query:${c.query_hash}`, TTL_PACKET, packetJson);

    // 2. sourceRef index
    for (const ref of (Array.isArray(c.source_refs) ? c.source_refs : [])) {
      const refHash = sha256hex(ref);
      pipeline.setex(`bifrost:sem:sourceRef:${refHash}`, TTL_SRCREF, c.query_hash);
      // stale tracking: score = now epoch so we can expire by mtime
      pipeline.zadd('bifrost:sem:stale:zset', Date.now(), String(ref).slice(0, 200));
    }

    // 3. reward sorted set
    pipeline.zadd('bifrost:sem:reward:zset', reward, c.query_hash);

    // 4. intent index — normalized prompt text → query_hash (enables cross-phrasing hits)
    const promptText = c.prompt || c.answer_hint || '';
    if (promptText) {
      const intentHash = sha256hex(intentNormalize(promptText)).slice(0, 16);
      pipeline.setex(`bifrost:sem:intent:${intentHash}`, TTL_PACKET, c.query_hash);
      intents++;
    }

    await pipeline.exec();
    written++;

    // collect for feature index
    if (c.feature_id) {
      if (!featureIndex.has(c.feature_id)) featureIndex.set(c.feature_id, []);
      featureIndex.get(c.feature_id).push(packetVal);
    }
  }

  // 4. feature index keys (best 10 per feature, sorted by reward)
  if (!DRY_RUN) {
    for (const [fid, packets] of featureIndex) {
      const top10 = packets
        .sort((a, b) => (b.reward || 0) - (a.reward || 0))
        .slice(0, 10);
      await redis.setex(`bifrost:sem:feature:${fid}`, TTL_FEATURE, JSON.stringify(top10));
    }
    console.log(`[bifrost-warm] feature index: ${featureIndex.size} features written`);
  }

  console.log(`[bifrost-warm] processed=${processed}  written=${written}  skipped=${skipped}  unqualified=${unqualified}  intents=${intents}`);
  if (Object.keys(refusalCounts).length > 0) console.log(`[bifrost-warm] refusals: ${JSON.stringify(refusalCounts)}`);

  if (!DRY_RUN) {
    // Summary key for monitoring
    await redis.setex('bifrost:sem:warm:summary', 86400, JSON.stringify({
      ts: new Date().toISOString(),
      processed,
      written,
      skipped,
      unqualified,
      refusals: refusalCounts,
      admittedWorkspaceRevision: ADMITTED_WORKSPACE_REVISION,
      features: featureIndex.size,
      intents,
    }));
    await redis.quit();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
