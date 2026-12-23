#!/usr/bin/env node
// Read-only dry run: finds stored symbol spans that are character offsets rather than raw byte
// offsets, and writes a repair proposal. It never writes to the database.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const OUT_DIR = path.join(REPO_ROOT, '.tmp/atlas/symbol-offset-repair-dryrun-v1');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bare = (v) => String(v ?? '').replace(/^sha256:/, '');
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, statement_timeout: 120000 });
const client = await pool.connect();
let versions, symbols;
try {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  versions = (await client.query(
    `SELECT symbol_version_id AS id, upstream_symbol_id AS upstream, source_ref AS ref, source_revision AS rev,
            byte_start AS s, byte_end AS e, declaration_hash AS h, producer_revision AS producer,
            (packet_key IS NOT NULL) AS has_packet, (candidate_ordinal IS NOT NULL) AS has_ordinal
       FROM atlas_symbol_versions ORDER BY symbol_version_id`)).rows;
  symbols = (await client.query(
    `SELECT gs.symbol_id::text AS id, gs.file_id::text AS file_id, gf.source_ref AS ref, gf.code_source_revision AS rev,
            gs.start_byte AS s, gs.end_byte AS e, gs.ast_fingerprint AS h, gs.source_text_hash AS h2
       FROM graphify_symbols gs JOIN graphify_files gf USING (file_id) ORDER BY gs.symbol_id`)).rows;
} finally {
  await client.query('ROLLBACK').catch(() => {});
  client.release();
  await pool.end();
}

// Resolve the exact source bytes for every (ref, revision): worktree first, then git history.
const need = new Map();
const keyOf = (r) => `${r.ref}\0${bare(r.rev)}`;
for (const r of [...versions, ...symbols]) if (!need.has(keyOf(r))) need.set(keyOf(r), { ref: r.ref, rev: bare(r.rev), buf: null });
const paths = (ref) => [ref, `sveltekit-frontend/${ref}`];
const offer = (entry, buf) => { if (!entry.buf && sha(buf) === entry.rev) entry.buf = buf; };
for (const e of need.values()) for (const p of paths(e.ref)) { try { offer(e, fs.readFileSync(path.join(REPO_ROOT, p))); } catch { /* absent */ } }
const wanted = new Set([...need.values()].filter((e) => !e.buf).flatMap((e) => paths(e.ref)));
const byPath = new Map();
for (const line of execFileSync('git', ['-C', REPO_ROOT, 'rev-list', '--all', '--objects'], { maxBuffer: 1 << 30 }).toString('utf8').split('\n')) {
  const p = line.slice(41);
  if (wanted.has(p)) (byPath.get(p) ?? byPath.set(p, []).get(p)).push(line.slice(0, 40));
}
const ids = [...new Set([...byPath.values()].flat())];
const out = spawnSync('git', ['-C', REPO_ROOT, 'cat-file', '--batch'], { input: `${ids.join('\n')}\n`, maxBuffer: 2 ** 31 - 1 }).stdout;
const blobs = new Map();
for (let at = 0; at < out.length;) {
  const nl = out.indexOf(10, at);
  const [id, , size] = out.subarray(at, nl).toString().split(' ');
  blobs.set(id, out.subarray(nl + 1, nl + 1 + Number(size)));
  at = nl + 2 + Number(size);
}
for (const e of need.values()) for (const p of paths(e.ref)) for (const id of byPath.get(p) ?? []) {
  const blob = blobs.get(id);
  if (!blob || e.buf) continue;
  offer(e, blob);
  if (!e.buf) offer(e, Buffer.from(blob.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8'));
}

// A span is judged only by the stored declaration hash against the exact source bytes.
function judge(row) {
  const entry = need.get(keyOf(row));
  if (!entry.buf) return { status: 'SOURCE_BYTES_NOT_FOUND' };
  entry.text ??= new TextDecoder('utf-8').decode(entry.buf); // strips a UTF-8 BOM
  const hashes = [row.h, row.h2].filter(Boolean).map(bare);
  const s = Number(row.s), e = Number(row.e);
  const asBytes = hashes.includes(sha(entry.buf.subarray(s, e)));
  const asChars = hashes.includes(sha(Buffer.from(entry.text.slice(s, e), 'utf8')));
  if (asBytes) return { status: asChars ? 'CORRECT_BOTH_READINGS' : 'CORRECT_BYTE_OFFSETS' };
  if (!asChars) return { status: 'NEITHER_MATCHES' };
  const shift = entry.buf.subarray(0, 3).equals(BOM) ? 3 : 0;
  const start = shift + Buffer.byteLength(entry.text.slice(0, s), 'utf8');
  const end = shift + Buffer.byteLength(entry.text.slice(0, e), 'utf8');
  if (!hashes.includes(sha(entry.buf.subarray(start, end)))) return { status: 'CONVERSION_UNVERIFIED' };
  return { status: 'WRONG_CHARACTER_OFFSETS', start, end };
}

const tally = (rows) => rows.reduce((acc, r) => ((acc[r.verdict.status] = (acc[r.verdict.status] ?? 0) + 1), acc), {});
for (const r of versions) r.verdict = judge(r);
for (const r of symbols) r.verdict = judge(r);
const symbolById = new Map(symbols.map((r) => [r.id, r]));
const wrong = (r) => r.verdict.status === 'WRONG_CHARACTER_OFFSETS';
const proposal = (table, r) => ({ table, id: r.id, sourceRef: r.ref, sourceRevision: r.rev, declarationHash: r.h,
  before: [Number(r.s), Number(r.e)], after: [r.verdict.start, r.verdict.end] });
const manifest = [...symbols.filter(wrong).map((r) => proposal('graphify_symbols', r)),
  ...versions.filter(wrong).map((r) => proposal('atlas_symbol_versions', r))];

const crosswalk = {};
for (const v of versions.filter(wrong)) {
  const up = v.upstream ? symbolById.get(v.upstream) : null;
  const state = !up ? 'NO_UPSTREAM_ROW'
    : up.s === v.s && up.e === v.e ? (wrong(up) ? 'UPSTREAM_SAME_OFFSETS_ALSO_WRONG' : `UPSTREAM_SAME_OFFSETS_${up.verdict.status}`)
    : `UPSTREAM_DIFFERENT_OFFSETS_${up.verdict.status}`;
  crosswalk[state] = (crosswalk[state] ?? 0) + 1;
}
const versioned = new Set(versions.map((v) => v.upstream));
const body = manifest.map((m) => JSON.stringify(m)).join('\n') + '\n';
const summary = {
  contract: 'atlas.symbol-offset-repair-dryrun.v1', mode: 'DRY_RUN', canonicalAuthority: false, writesPerformed: 0,
  generatedAt: new Date().toISOString(),
  atlasSymbolVersions: { total: versions.length, byStatus: tally(versions),
    wrongWithPacketKey: versions.filter((r) => wrong(r) && r.has_packet).length,
    wrongWithCandidateOrdinal: versions.filter((r) => wrong(r) && r.has_ordinal).length,
    wrongFiles: new Set(versions.filter(wrong).map((r) => r.ref)).size },
  graphifySymbols: { total: symbols.length, byStatus: tally(symbols),
    wrongWithoutVersionRow: symbols.filter((r) => wrong(r) && !versioned.has(r.id)).length,
    wrongFiles: new Set(symbols.filter(wrong).map((r) => r.file_id)).size },
  wrongVersionToUpstream: crosswalk,
  manifestRows: manifest.length, manifestSha256: `sha256:${sha(Buffer.from(body))}`,
};
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'manifest.jsonl'), body);
fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
