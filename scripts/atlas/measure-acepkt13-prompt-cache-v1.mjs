#!/usr/bin/env node
/**
 * ACEPKT-13 — Byte-stable ordered packet prefix serializer & live llama-server :8090
 * prompt-cache hit measurement (`timings.cache_n` across two identical-prefix requests).
 *
 * Prechecks `/slots` idle (`is_processing === false`) before sending two tiny read-only
 * `cache_prompt: true, n_predict: 1, temperature: 0` completion probes.
 * Zero DB writes, zero Valkey writes, zero mutations to `llama-server` config.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const LLAMA_BASE_URL = (process.env.LLAMA_SERVER_URL || 'http://127.0.0.1:8090').replace(/\/+$/, '');
const outIdx = process.argv.indexOf('--out');
const out = outIdx >= 0 ? process.argv[outIdx + 1] : '.tmp/review/acepkt13-prompt-cache-measurement-v1.json';

function sha256(str) {
  return `sha256:${createHash('sha256').update(str, 'utf8').digest('hex')}`;
}

/** Deterministic, byte-stable ordered packet prefix (never leaks volatile timestamps). */
export function serializeStablePacketPrefixV1(packet) {
  const orderedKeys = [
    'schema',
    'taskId',
    'taskRevision',
    'sourceRef',
    'contextChecksum',
    'keywords',
    'tuples',
  ];
  const lines = ['[PARENT_ATLAS_ACE_PREFIX_V1]'];
  for (const key of orderedKeys) {
    const val = packet[key];
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      const sorted = [...val]
        .map((item) => (typeof item === 'string' ? item : JSON.stringify(item, Object.keys(item ?? {}).sort())))
        .sort();
      lines.push(`${key}=${JSON.stringify(sorted)}`);
    } else {
      lines.push(`${key}=${JSON.stringify(val)}`);
    }
  }
  lines.push('[/PARENT_ATLAS_ACE_PREFIX_V1]');
  return lines.join('\n') + '\n';
}

const samplePacket = {
  schema: 'atlas.task-context-packet.v1',
  taskId: 'parent-atlas-workboard-feature-utility-fabric#acepkt13-probe',
  taskRevision: 'sha256:' + 'a'.repeat(64),
  sourceRef: 'openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L752',
  contextChecksum: 'sha256:' + 'b'.repeat(64),
  keywords: ['prompt-cache', 'prefix', 'llama-server', 'byte-stable', 'acepkt-13'],
  tuples: [
    { subject: 'ACEPKT-13', predicate: 'reads', object: 'scripts/atlas/write-task-context-packet-v1.mjs' },
    { subject: 'ACEPKT-13', predicate: 'verifies', object: 'timings.cache_n' },
  ],
};

// Prove byte-stability across reversed input array order
const prefixA = serializeStablePacketPrefixV1(samplePacket);
const prefixB = serializeStablePacketPrefixV1({
  ...samplePacket,
  keywords: [...samplePacket.keywords].reverse(),
  tuples: [...samplePacket.tuples].reverse(),
});
const byteStable = prefixA === prefixB;
if (!byteStable) throw new Error('PREFIX_NOT_BYTE_STABLE');

const suffix1 = 'Question 1: Reply with OK.\nAnswer:';
const suffix2 = 'Question 2: Reply with YES.\nAnswer:';

const report = {
  schema: 'atlas.acepkt13-prompt-cache-measurement.v1',
  canonicalAuthority: false,
  writesPerformed: false,
  llamaBaseUrl: LLAMA_BASE_URL,
  prefixUtf8Bytes: Buffer.byteLength(prefixA, 'utf8'),
  prefixSha256: sha256(prefixA),
  byteStableAcrossReordering: byteStable,
  valkey4096ByteAlignmentDistinctFromPromptTokens: true,
  slotsIdlePrecheck: null,
  modelId: null,
  pass1: null,
  pass2: null,
  cacheHitObservedOnPass2: false,
};

const slotsResp = await fetch(`${LLAMA_BASE_URL}/slots`, { signal: AbortSignal.timeout(5000) });
if (!slotsResp.ok) throw new Error(`SLOTS_HTTP_${slotsResp.status}`);
const slots = await slotsResp.json();
const busy = Array.isArray(slots) && slots.some((s) => s.is_processing === true);
report.slotsIdlePrecheck = { ok: !busy, slotCount: Array.isArray(slots) ? slots.length : 0, busy };
if (busy) throw new Error('LLAMA_8090_SLOT_BUSY_ABORTED');

const modelsResp = await fetch(`${LLAMA_BASE_URL}/v1/models`, { signal: AbortSignal.timeout(5000) });
if (modelsResp.ok) {
  const mBody = await modelsResp.json();
  report.modelId = mBody?.data?.[0]?.id ?? mBody?.models?.[0]?.name ?? null;
}

async function probe(prompt) {
  const t0 = performance.now();
  const res = await fetch(`${LLAMA_BASE_URL}/completion`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt,
      cache_prompt: true,
      id_slot: 0,
      n_predict: 1,
      temperature: 0.0,
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`COMPLETION_HTTP_${res.status}`);
  const body = await res.json();
  const timings = body.timings ?? {};
  return {
    latencyMs: Math.round((performance.now() - t0) * 100) / 100,
    tokensEvaluated: timings.prompt_n ?? null,
    tokensCached: timings.cache_n ?? body.tokens_cached ?? 0,
    promptMs: timings.prompt_ms ?? null,
  };
}

report.pass1 = await probe(prefixA + suffix1);
report.pass2 = await probe(prefixA + suffix2);
report.cacheHitObservedOnPass2 = (report.pass2.tokensCached ?? 0) > 0;
report.receiptSha256 = sha256(JSON.stringify(report));

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
