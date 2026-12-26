#!/usr/bin/env node
/**
 * ACEPKT-12 live read-only Valkey (:6379) value-size & payload-hygiene audit.
 *
 * Uses ONLY read-only commands (`DBSIZE`, `SCAN`, `TYPE`, `STRLEN`, bounded `GETRANGE`)
 * plus synthetic reference measurements of `CacheDescriptorV1` and `ValkeyPrefillCacheRecordV1`.
 * Performs ZERO Valkey writes, ZERO deletions, and ZERO PostgreSQL mutations.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Redis from 'ioredis';
import { loadRepoEnv, resolveRedisConfig } from './connection-config.mjs';

const MAX_VALKEY_DESCRIPTOR_BYTES_V1 = 4096;
const FORBIDDEN_PATTERNS = [
  '"kv_cache"',
  '"kvCache"',
  '"token_state"',
  '"tokenState"',
  '"hiddenThoughts"',
  '"chainOfThought"',
  '"centroidVector"',
  '"rawVector"',
];

const outIdx = process.argv.indexOf('--out');
const out = outIdx >= 0 ? process.argv[outIdx + 1] : '.tmp/review/acepkt12-valkey-4096-audit-v1.json';

const env = loadRepoEnv(process.env);
const redisCfg = resolveRedisConfig(env);
const client = new Redis({
  host: redisCfg.host,
  port: redisCfg.port,
  password: redisCfg.password,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  retryStrategy: () => null,
});
client.on('error', () => {});

// Reference descriptor byte-size measurements (canonical schema shapes)
const sampleCentroidDescriptor = JSON.stringify({
  namespace: 'PACKET_DIGEST',
  lookupHash: 'sha256:' + 'a'.repeat(64),
  centroidId: 'centroid:som20x20:142',
  workspaceRevision: 'sha256:' + 'b'.repeat(64),
  candidateSnapshotRevision: 'sha256:' + 'c'.repeat(64),
  ordinalMapChecksum: 'd'.repeat(64),
  representationRevision: 'semantic_768_eg2_trt_rtx_v1',
  artifactChecksum: 'e'.repeat(64),
});
const samplePacketEnvelopeDescriptor = JSON.stringify({
  trace_id: 'trace-acepkt12-ref',
  packet_key: 'ace:packet:05b588cc2f74',
  source_ref: 'src/lib/server/cache/redis-exact-match.ts',
  feature_id: 'cache-exact',
  directory_path: 'src/lib/server/cache',
  file_path: 'redis-exact-match.ts',
  function_symbol: 'lookupExactMatch',
  feature_label: 'cache.valkey.exact',
  summary: 'Bounded descriptor summary without vectors or KV cache.',
  embedding_status: 'eg2_qualified',
  som_x: 4,
  som_y: 12,
  som_cluster: '4_12',
  karpathy_score: 0.88,
  community_id: '11',
  batch_id: 'b1',
  glyph_id: 'g1',
  centroid_id: 'centroid:som20x20:142',
});

let liveStatus = 'UNREACHABLE';
let dbSize = 0;
let sampledKeys = 0;
let stringKeysMeasured = 0;
let within4096Count = 0;
let over4096Count = 0;
let forbiddenHitCount = 0;
const over4096Examples = [];
const forbiddenExamples = [];
const byteLengths = [];

try {
  await client.connect();
  liveStatus = 'CONNECTED_READ_ONLY';
  dbSize = await client.dbsize();

  let cursor = '0';
  const discovered = [];
  do {
    const [nextCursor, batch] = await client.scan(cursor, 'COUNT', 100);
    cursor = nextCursor;
    for (const k of batch) {
      if (discovered.length < 200) discovered.push(k);
    }
  } while (cursor !== '0' && discovered.length < 200);

  sampledKeys = discovered.length;
  for (const key of discovered) {
    const t = await client.type(key);
    if (t !== 'string') continue;
    stringKeysMeasured += 1;
    const len = await client.strlen(key);
    byteLengths.push(len);
    if (len <= MAX_VALKEY_DESCRIPTOR_BYTES_V1) {
      within4096Count += 1;
    } else {
      over4096Count += 1;
      if (over4096Examples.length < 10) {
        over4096Examples.push({ keyPrefix: key.split(':').slice(0, 3).join(':'), bytes: len });
      }
    }
    const preview = await client.getrange(key, 0, 4095);
    if (typeof preview === 'string') {
      const hit = FORBIDDEN_PATTERNS.find((pat) => preview.includes(pat));
      if (hit) {
        forbiddenHitCount += 1;
        if (forbiddenExamples.length < 10) {
          forbiddenExamples.push({ keyPrefix: key.split(':').slice(0, 3).join(':'), pattern: hit });
        }
      }
    }
  }
} catch (err) {
  liveStatus = `ERROR:${err instanceof Error ? err.message : String(err)}`;
} finally {
  await client.quit().catch(() => {});
}

byteLengths.sort((a, b) => a - b);
const percentile = (arr, q) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] : 0);

const receipt = {
  schema: 'atlas.acepkt12-valkey-4096-audit.v1',
  canonicalAuthority: false,
  writesPerformed: false,
  maxDescriptorBytes: MAX_VALKEY_DESCRIPTOR_BYTES_V1,
  distinctFromAcePromptTokenBudget4096: true,
  referenceDescriptorMeasurements: {
    centroidCacheDescriptorV1Bytes: Buffer.byteLength(sampleCentroidDescriptor, 'utf8'),
    centroidCacheDescriptorWithin4096: Buffer.byteLength(sampleCentroidDescriptor, 'utf8') <= MAX_VALKEY_DESCRIPTOR_BYTES_V1,
    packetEnvelopeDescriptorBytes: Buffer.byteLength(samplePacketEnvelopeDescriptor, 'utf8'),
    packetEnvelopeWithin4096: Buffer.byteLength(samplePacketEnvelopeDescriptor, 'utf8') <= MAX_VALKEY_DESCRIPTOR_BYTES_V1,
  },
  liveValkeyReadOnlyCensus: {
    status: liveStatus,
    dbSize,
    sampledKeys,
    stringKeysMeasured,
    within4096Count,
    over4096Count,
    over4096LegacyNonDescriptorKeys: over4096Examples,
    forbiddenFieldHitsInSample: forbiddenHitCount,
    forbiddenExamples,
    byteSizeDistribution: {
      min: byteLengths[0] ?? 0,
      p50: percentile(byteLengths, 0.5),
      p95: percentile(byteLengths, 0.95),
      max: byteLengths[byteLengths.length - 1] ?? 0,
    },
  },
};
receipt.receiptSha256 = `sha256:${createHash('sha256').update(JSON.stringify(receipt)).digest('hex')}`;
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt, null, 2));
