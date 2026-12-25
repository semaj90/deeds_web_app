#!/usr/bin/env node
/**
 * Read-only audit: does stored chunk text occur in the file its row is bound to? There is no apply mode.
 * Scope: atlas_packet_chunk_lineage rows labelled PROVEN, and chunks behind points in the two EG2 turbo8 collections that have a workspace_id.
 * File bytes are used only when they match the row's own source_revision. Anything else is NOT_CHECKABLE, which is not a verdict on the row.
 * Usage: node scripts/atlas/audit-chunk-text-in-file-v1.mjs --out=.tmp/review/<new-name>.json
 * Also writes <new-name>.failures.ndjson: every checked row that is not EXACT, with its group (NEAR or WRONG).
 */
import { createRequire } from 'node:module';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { loadRepoEnv, REPO_ROOT, resolveDatabaseUrl } from './connection-config.mjs';
import { chunkTextGroupV1, classifyChunkTextInFileV1, openBoundFileV1 } from './lib/chunk-text-in-file-v1.mjs';
import { EG2_TURBO8_TARGETS_V1 } from './lib/eg2-turbo8-vector-reuse-plan-v1.mjs';
import { fetchWithRetryV1 } from './lib/qdrant-batch-recovery-v1.mjs';

const args = process.argv.slice(2);
if (args.length !== 1 || !args[0].startsWith('--out=')) throw new Error('ONLY_OUT_IS_ACCEPTED (this command only reads)');
const out = path.resolve(REPO_ROOT, args[0].slice(6));
if (path.dirname(out) !== path.join(REPO_ROOT, '.tmp', 'review') || !out.endsWith('.json')) throw new Error('OUT_MUST_BE_A_JSON_FILE_IN_TMP_REVIEW');
const failuresPath = out.replace(/\.json$/, '.failures.ndjson');
for (const file of [out, failuresPath]) if (existsSync(file)) throw new Error(`OUTPUT_EXISTS:${file}`);
const started = Date.now();
const env = loadRepoEnv();
const qdrant = (env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/+$/, '');
const REV = /^sha256:[0-9a-f]{64}$/;

// Points: only the ID and two identity values are kept, never the text.
const points = new Map(), collections = [];
for (const { collection } of EG2_TURBO8_TARGETS_V1) {
  let offset, scanned = 0, scoped = 0;
  do {
    const response = await fetchWithRetryV1(`${qdrant}/collections/${collection}/points/scroll`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 5000, offset, with_vector: false, with_payload: ['workspace_id', 'source_revision', 'content_hash'] }),
    }, { replaySafe: true });
    const { result } = await response.json();
    for (const { id, payload } of result.points) {
      scanned++;
      if (!payload.workspace_id) continue;
      scoped++;
      const seen = points.get(id) ?? { revision: payload.source_revision, hash: payload.content_hash };
      if (seen.revision !== payload.source_revision || seen.hash !== payload.content_hash) seen.pairDiffers = true;
      points.set(id, seen);
    }
    offset = result.next_page_offset;
  } while (offset);
  collections.push({ collection, scanned, withWorkspaceId: scoped });
}

const { Client } = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend/package.json'))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(env), connectionTimeoutMillis: 5000 });
await db.connect();
const newScope = () => ({ rows: 0, classes: {}, groups: { EXACT: 0, NEAR: 0, WRONG: 0, NOT_CHECKABLE: 0 }, detail: {} });
const scopes = { provenLineage: newScope(), turbo8Points: newScope() };
const record = (scope, name, group, sourceRef, packetKey) => {
  scope.rows++; scope.groups[group]++; scope.classes[name] = (scope.classes[name] ?? 0) + 1;
  const d = scope.detail[name] ??= { files: new Map(), packets: new Set() };
  d.files.set(sourceRef ?? '(none)', (d.files.get(sourceRef ?? '(none)') ?? 0) + 1);
  if (packetKey) d.packets.add(packetKey);
};
const extra = { lineageRevisionDiffersFromChunk: 0, lineageRefDiffersFromChunk: 0, pointRevisionDiffersFromChunk: 0, pointContentHashDiffersFromChunk: 0, pointPairDiffers: 0, wrongInBothScopes: 0 };
let fd, filesRead = 0;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='120s'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only, now()::text AS read_at")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('READ_ONLY_TRANSACTION_REQUIRED');
  fd = openSync(failuresPath, 'wx');

  // Rows are grouped by file without their text; the text is then read one file at a time.
  const byFile = new Map();
  const add = (ref, item) => { const list = byFile.get(ref); if (list) list.push(item); else byFile.set(ref, [item]); };
  for (const l of (await db.query(`SELECT l.packet_key, l.chunk_row_id::text AS id, l.source_ref, l.source_revision, c.id IS NOT NULL AS has_chunk,
      c.source_ref IS DISTINCT FROM l.source_ref AS ref_differs, c.source_revision IS DISTINCT FROM l.source_revision AS rev_differs
      FROM atlas_packet_chunk_lineage l LEFT JOIN codebase_chunk_index c ON c.id = l.chunk_row_id WHERE l.revision_status = 'PROVEN'`)).rows) {
    if (l.has_chunk && l.ref_differs) extra.lineageRefDiffersFromChunk++;
    if (l.has_chunk && l.rev_differs) extra.lineageRevisionDiffersFromChunk++;
    add(l.source_ref ?? '', { scope: 'provenLineage', id: l.id, packet: l.packet_key, revision: l.source_revision, missing: !l.has_chunk });
  }
  const ids = [...points.keys()].sort();
  for (let i = 0; i < ids.length; i += 10000) {
    const batch = ids.slice(i, i + 10000);
    const found = new Map((await db.query('SELECT id::text, source_ref, source_revision, content_hash FROM codebase_chunk_index WHERE id = ANY($1::uuid[])', [batch])).rows.map((r) => [r.id, r]));
    for (const id of batch) {
      const c = found.get(id), p = points.get(id);
      if (p.pairDiffers) extra.pointPairDiffers++;
      if (c && p.revision !== c.source_revision) extra.pointRevisionDiffersFromChunk++;
      if (c && p.hash !== c.content_hash) extra.pointContentHashDiffersFromChunk++;
      add(c?.source_ref ?? '', { scope: 'turbo8Points', id, revision: c?.source_revision, missing: !c });
    }
  }

  for (const ref of [...byFile.keys()].sort()) {
    const items = byFile.get(ref);
    byFile.delete(ref);
    const full = path.resolve(REPO_ROOT, ref);
    let bytes = null;
    if (ref && full.startsWith(REPO_ROOT + path.sep)) try { bytes = readFileSync(full); filesRead++; } catch { /* FILE_UNREADABLE */ }
    const opened = new Map();
    const open = (revision) => { if (!opened.has(revision)) opened.set(revision, openBoundFileV1(bytes, revision)); return opened.get(revision); };
    const reasonWithoutText = (item) => (item.missing ? 'CHUNK_ROW_MISSING' : !ref ? 'NO_SOURCE_REF' : !REV.test(item.revision ?? '') ? 'NO_BOUND_DIGEST' : open(item.revision).failure);
    const wanted = [...new Set(items.filter((item) => !reasonWithoutText(item)).map((item) => item.id))];
    const verdicts = new Map();
    for (let i = 0; i < wanted.length; i += 500) {
      const { rows } = await db.query('SELECT id::text, content FROM codebase_chunk_index WHERE id = ANY($1::uuid[])', [wanted.slice(i, i + 500)]);
      // Every revision that opened equals the digest of these same bytes, so one verdict per chunk is enough.
      const file = open(items.find((item) => !reasonWithoutText(item)).revision);
      for (const row of rows) verdicts.set(row.id, classifyChunkTextInFileV1({ sourceRef: ref, content: row.content, file }));
    }
    const wrong = { provenLineage: new Set(), turbo8Points: new Set() };
    for (const item of items) {
      const name = reasonWithoutText(item) ?? verdicts.get(item.id);
      if (!name) throw new Error(`NO_VERDICT:${item.id}`);
      const group = chunkTextGroupV1(name);
      record(scopes[item.scope], name, group, ref, item.packet);
      if (group === 'WRONG') wrong[item.scope].add(item.id);
      if (group === 'NEAR' || group === 'WRONG') writeSync(fd, `${JSON.stringify({ scope: item.scope, group, class: name, id: item.id, packet_key: item.packet, source_ref: ref, source_revision: item.revision })}\n`);
    }
    extra.wrongInBothScopes += [...wrong.provenLineage].filter((id) => wrong.turbo8Points.has(id)).length;
  }
  for (const scope of Object.values(scopes)) {
    if (Object.values(scope.classes).reduce((a, b) => a + b, 0) !== scope.rows) throw new Error('CLASSES_DO_NOT_SUM');
    scope.detail = Object.fromEntries(Object.entries(scope.detail).map(([name, d]) => [name, { rows: scope.classes[name], files: d.files.size, packets: d.packets.size,
      largestFiles: [...d.files].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map(([source_ref, rows]) => ({ source_ref, rows })) }]));
  }
  if (scopes.turbo8Points.rows !== points.size) throw new Error('POINT_TOTAL_DIFFERS');
  const report = { schema: 'atlas.chunk-text-in-file-audit.v1', generatedAt: new Date().toISOString(), mode: 'READ_ONLY_AUDIT', writesPerformed: false, canonicalAuthority: false,
    identity, collections, scopes, crossChecks: extra, filesRead, failuresFile: path.relative(REPO_ROOT, failuresPath).replaceAll('\\', '/'),
    note: 'NOT_CHECKABLE means the current file could not be tied to the row digest. It says nothing about whether the row is right.',
    elapsedSeconds: Math.round((Date.now() - started) / 1000), peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024) };
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ collections, crossChecks: extra, filesRead, elapsedSeconds: report.elapsedSeconds, peakRssMiB: report.peakRssMiB }));
} finally {
  if (fd !== undefined) closeSync(fd);
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
