#!/usr/bin/env node
/**
 * FG-PASS-2 (openspec/changes/parent-atlas-document-governance-master-index/tasks.md):
 * read-only binding of registered symbols (atlas_symbol_versions) to chunks
 * (codebase_chunk_index) and packets (atlas_packets) by exact source_ref +
 * source_revision + byte-span containment. Scope: files the FG-PASS-1 freshness
 * report classed CURRENT (stored revision == sha256 of current worktree bytes).
 *
 * Chunk spans are not stored; a chunk gets a verified byte span only when its exact
 * content bytes occur exactly once in the current file. Packet spans are stored
 * (byte_start/byte_end) and are used only if they fit inside the file.
 * No fuzzy paths, no inferred revisions, no line-based containment.
 *
 * Writes only a JSON report and an NDJSON of bindings under .tmp/review/. No DB writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'atlas.symbol-span-binding.v1';

/** Locate exact content bytes in the file; returns {start,end} when unique, else a status. */
export function locateUnique(fileBytes, contentBytes) {
  if (!contentBytes || contentBytes.length === 0) return { status: 'EMPTY_CONTENT' };
  const first = fileBytes.indexOf(contentBytes);
  if (first < 0) return { status: 'NOT_LOCATED' };
  if (fileBytes.indexOf(contentBytes, first + 1) >= 0) return { status: 'MULTIPLE_LOCATIONS' };
  return { status: 'LOCATED', start: first, end: first + contentBytes.length };
}

/**
 * Bind one symbol span [start,end) to candidate spans.
 * BOUND_UNIQUE: exactly one span contains it. BOUND_MOST_SPECIFIC: several contain it
 * and exactly one is strictly the smallest. AMBIGUOUS: tie for smallest.
 * SPLIT_ACROSS: overlaps spans but none contains it. UNRESOLVED: no overlap.
 */
export function bindSpan(symbol, spans) {
  const contained = spans.filter((s) => s.start <= symbol.start && symbol.end <= s.end);
  if (contained.length === 1) return { status: 'BOUND_UNIQUE', id: contained[0].id };
  if (contained.length > 1) {
    const sizes = contained.map((s) => s.end - s.start);
    const min = Math.min(...sizes);
    const smallest = contained.filter((s) => s.end - s.start === min);
    return smallest.length === 1
      ? { status: 'BOUND_MOST_SPECIFIC', id: smallest[0].id, containing: contained.length }
      : { status: 'AMBIGUOUS', id: null, containing: contained.length };
  }
  const overlaps = spans.some((s) => s.start < symbol.end && symbol.start < s.end);
  return { status: overlaps ? 'SPLIT_ACROSS' : 'UNRESOLVED', id: null };
}

/**
 * File-grain packet link (exact source_ref + source_revision, no span): usable only
 * when the file has exactly one packet. Several packets stay unbound at file grain.
 */
export function filePacketBinding(packets) {
  const labels = new Set(packets.map((p) => p.feature_label).filter(Boolean));
  if (packets.length === 0) return { status: 'FILE_NO_PACKET', packet: null, distinctFeatureLabels: 0 };
  if (packets.length === 1) return { status: 'FILE_PACKET_UNIQUE', packet: packets[0], distinctFeatureLabels: labels.size };
  return { status: 'FILE_PACKETS_MULTIPLE', packet: null, distinctFeatureLabels: labels.size };
}

const inc = (obj, key, n = 1) => { obj[key] = (obj[key] ?? 0) + n; };

async function main() {
  const { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } = await import('./connection-config.mjs');
  const pg = (await import('pg')).default;
  const argValue = (name) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
  const scratch = path.resolve(REPO_ROOT, '.tmp', 'review');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.resolve(REPO_ROOT, argValue('--output') ?? `.tmp/review/symbol-span-binding-v1-${stamp}.json`);
  const ndjsonPath = outPath.replace(/\.json$/, '.bindings.ndjson');
  for (const p of [outPath, ndjsonPath]) {
    if (!p.startsWith(scratch + path.sep)) throw new Error('OUTPUT_MUST_REMAIN_UNDER_TMP_REVIEW');
    if (fs.existsSync(p)) throw new Error('REFUSE_TO_OVERWRITE_EXISTING_REPORT');
  }

  let freshnessPath = argValue('--freshness');
  if (!freshnessPath) {
    const latest = fs.readdirSync(scratch).filter((f) => /^symbol-registry-worktree-freshness-v1-.*\.json$/.test(f)).sort().pop();
    if (!latest) throw new Error('NO_FRESHNESS_REPORT_RUN_FG_PASS_1_FIRST');
    freshnessPath = path.join(scratch, latest);
  }
  const freshness = JSON.parse(fs.readFileSync(path.resolve(REPO_ROOT, freshnessPath), 'utf8'));
  if (freshness.schema !== 'atlas.symbol-registry-worktree-freshness.v1') throw new Error('FRESHNESS_SCHEMA_MISMATCH');
  const current = freshness.perFile.filter((f) => f.status === 'CURRENT');

  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, statement_timeout: 120000 });
  const client = await pool.connect();
  const chunkCounts = {};
  const packetCounts = {};
  const chunkLocate = {};
  const packetSpanCheck = {};
  const symbolSpanCheck = {};
  const versionPacketKey = {};
  const filePacketCounts = {};
  const filePacketSymbolCounts = {};
  const featureLabels = new Map();
  const out = fs.openSync(ndjsonPath, 'wx');
  let symbols = 0;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL jit = off');
    for (let i = 0; i < current.length; i += 300) {
      const batch = current.slice(i, i + 300);
      const refs = batch.map((f) => f.sourceRef);
      const revs = batch.map((f) => f.storedRevision);
      const params = [refs, revs];
      const pairs = `WITH t(ref, rev) AS (SELECT * FROM unnest($1::text[], $2::text[]))`;
      const versions = await client.query(`${pairs} SELECT v.symbol_version_id, v.stable_symbol_id, v.source_ref, v.qualified_name, v.byte_start::bigint AS s, v.byte_end::bigint AS e, v.packet_key
          FROM atlas_symbol_versions v JOIN t ON v.source_ref = t.ref AND v.source_revision = t.rev`, params);
      const chunks = await client.query(`${pairs} SELECT c.id::text AS id, c.source_ref, c.content
          FROM codebase_chunk_index c JOIN t ON c.source_ref = t.ref AND c.source_revision = t.rev`, params);
      const packets = await client.query(`${pairs} SELECT p.packet_key AS id, p.source_ref, p.byte_start::bigint AS s, p.byte_end::bigint AS e, p.feature_label, p.feature_id
          FROM atlas_packets p JOIN t ON p.source_ref = t.ref AND p.source_revision = t.rev`, params);
      const byRef = (rows) => rows.reduce((m, r) => (m.get(r.source_ref) ?? m.set(r.source_ref, []).get(r.source_ref)).push(r) && m, new Map());
      const vMap = byRef(versions.rows);
      const cMap = byRef(chunks.rows);
      const pMap = byRef(packets.rows);
      for (const file of batch) {
        const fileBytes = fs.readFileSync(path.join(REPO_ROOT, file.resolvedPath));
        const chunkSpans = [];
        for (const c of cMap.get(file.sourceRef) ?? []) {
          const loc = locateUnique(fileBytes, Buffer.from(c.content ?? '', 'utf8'));
          inc(chunkLocate, loc.status);
          if (loc.status === 'LOCATED') chunkSpans.push({ id: c.id, start: loc.start, end: loc.end });
        }
        const packetSpans = [];
        const packetMeta = new Map();
        const filePackets = pMap.get(file.sourceRef) ?? [];
        const fileBinding = filePacketBinding(filePackets);
        inc(filePacketCounts, fileBinding.status);
        for (const p of filePackets) {
          const s = Number(p.s);
          const e = Number(p.e);
          const ok = Number.isFinite(s) && Number.isFinite(e) && s >= 0 && s < e && e <= fileBytes.length;
          inc(packetSpanCheck, ok ? 'VALID_SPAN' : 'INVALID_OR_MISSING_SPAN');
          if (ok) { packetSpans.push({ id: p.id, start: s, end: e }); packetMeta.set(p.id, p); }
        }
        for (const v of vMap.get(file.sourceRef) ?? []) {
          symbols += 1;
          const sym = { start: Number(v.s), end: Number(v.e) };
          if (!(sym.start >= 0 && sym.start < sym.end && sym.end <= fileBytes.length)) {
            inc(symbolSpanCheck, 'INVALID_SYMBOL_SPAN');
            inc(chunkCounts, 'INVALID_SYMBOL_SPAN');
            inc(packetCounts, 'INVALID_SYMBOL_SPAN');
            continue;
          }
          inc(symbolSpanCheck, 'VALID_SYMBOL_SPAN');
          const cb = chunkSpans.length ? bindSpan(sym, chunkSpans) : { status: 'NO_LOCATED_CHUNKS', id: null };
          const pb = packetSpans.length ? bindSpan(sym, packetSpans) : { status: 'NO_VALID_PACKETS', id: null };
          inc(chunkCounts, cb.status);
          inc(packetCounts, pb.status);
          if (v.packet_key) inc(versionPacketKey, !pb.id ? 'STORED_KEY_UNBOUND_BY_SPAN' : pb.id === v.packet_key ? 'STORED_KEY_AGREES' : 'STORED_KEY_DISAGREES');
          inc(filePacketSymbolCounts, fileBinding.status);
          const meta = pb.id ? packetMeta.get(pb.id) : fileBinding.packet;
          if (meta?.feature_label) featureLabels.set(meta.feature_label, (featureLabels.get(meta.feature_label) ?? 0) + 1);
          fs.writeSync(out, `${JSON.stringify({
            symbolVersionId: v.symbol_version_id, stableSymbolId: v.stable_symbol_id, sourceRef: v.source_ref,
            sourceRevision: file.storedRevision, qualifiedName: v.qualified_name, byteStart: sym.start, byteEnd: sym.end,
            chunk: cb, packet: pb,
            filePacket: { status: fileBinding.status, packetKey: fileBinding.packet?.id ?? null, distinctFeatureLabels: fileBinding.distinctFeatureLabels },
            featureLabel: meta?.feature_label ?? null, featureId: meta?.feature_id ?? null,
            featureLabelGrain: pb.id ? 'SYMBOL_SPAN' : fileBinding.packet ? 'FILE' : null,
          })}\n`);
        }
      }
    }
    await client.query('ROLLBACK');
  } finally {
    fs.closeSync(out);
    client.release();
    await pool.end();
  }

  const report = {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    readOnly: true,
    writesPerformed: { database: false, files: [outPath, ndjsonPath].map((p) => path.relative(REPO_ROOT, p).replaceAll('\\', '/')) },
    input: { freshnessReport: path.relative(REPO_ROOT, path.resolve(REPO_ROOT, freshnessPath)).replaceAll('\\', '/'), currentFiles: current.length },
    symbolsEvaluated: symbols,
    symbolSpanCheck,
    chunkLocation: chunkLocate,
    chunkBinding: chunkCounts,
    packetSpanCheck,
    packetBinding: packetCounts,
    storedVersionPacketKey: versionPacketKey,
    filePacketBindingByFile: filePacketCounts,
    filePacketBindingBySymbol: filePacketSymbolCounts,
    distinctFeatureLabelsOnBoundPackets: featureLabels.size,
    topFeatureLabels: [...featureLabels.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15),
    notes: [
      'Scope: FG-PASS-1 CURRENT files only (stored revision equals current worktree bytes). Not an admitted workspace snapshot.',
      'Chunk spans are derived by unique exact content location in current bytes; chunks that occur 0 or 2+ times are not used.',
      'BOUND_MOST_SPECIFIC = several spans contain the symbol and one is strictly smallest (nested packets/chunks).',
      'Feature labels are read from bound packets; they are proposals for FG-PASS-4 grouping, not reviewed truth.',
    ],
  };
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack ?? err);
    process.exit(1);
  });
}
