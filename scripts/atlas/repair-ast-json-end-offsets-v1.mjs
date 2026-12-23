#!/usr/bin/env node
// JSON AST span repair. The extractor before 68dedecf145 stored end = key start + compact value
// length. Rolls back by default. Commits only with --apply AND AST_OFFSET_REPAIR_APPLY_AUTHORIZED=1,
// and only if every in-transaction check passes. Changes start_byte/end_byte only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const APPLY = process.argv.includes('--apply') && process.env.AST_OFFSET_REPAIR_APPLY_AUTHORIZED === '1';
const EXPECTED = 49411;
const PARSER = 'json-symbol-extractor';
const ARCHIVE = path.join(REPO_ROOT, 'docs/reports/ast-offset-repair-2026-12-22');
const DIR = path.join(REPO_ROOT, '.tmp/atlas/ast-offset-repair-dryrun-v1');
const manifest = fs.readFileSync(path.join(DIR, 'manifest.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
const q = async (sql, params) => (await client.query(sql, params)).rows;

const paths = new Map();
for (const r of await q(`SELECT DISTINCT source_content_hash AS h, relative_path AS p FROM atlas_ast_nodes WHERE parser_name = $1`, [PARSER])) {
  (paths.get(r.h) ?? paths.set(r.h, []).get(r.h)).push(r.p);
}

// Worktree bytes whose SHA-256 equals the stored hash, with byte -> character and line lookups.
const sources = new Map();
function load(hash) {
  if (sources.has(hash)) return sources.get(hash);
  let found = null;
  for (const c of paths.get(hash).flatMap((p) => [p, `sveltekit-frontend/${p}`])) {
    const file = path.join(REPO_ROOT, c);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const bytes = fs.readFileSync(file);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== hash.replace('sha256:', '')) continue;
    const ch = new Int32Array(bytes.length + 1), lf = new Int32Array(bytes.length + 1), line = new Int32Array(bytes.length + 1);
    let n = 0, cr = 0, nl = 0;
    for (let i = 0; i <= bytes.length; i++) {
      ch[i] = n; lf[i] = n - cr; line[i] = nl + 1;
      if (i === bytes.length) break;
      const x = bytes[i];
      if ((x & 0xc0) !== 0x80) n += x >= 0xf0 ? 2 : 1;
      if (x === 13 && bytes[i + 1] === 10) cr++;
      if (x === 10) nl++;
    }
    found = { bytes, ch, lf, line };
    break;
  }
  sources.set(hash, found);
  return found;
}

const held = { bytesNotInWorktree: 0, ruleNotMatched: 0 };
const eligible = [];
for (const r of manifest) {
  if (!paths.has(r.source_content_hash)) continue;
  const src = load(r.source_content_hash);
  if (!src) { held.bytesNotInWorktree++; continue; }
  const [s0, e0] = r.old.map(Number), [s1, e1] = r.next.map(Number);
  let value;
  try { value = Object.values(JSON.parse(`{${src.bytes.subarray(s1, e1).toString('utf8')}}`))[0]; } catch { value = undefined; }
  const startOk = s0 === s1 || s0 === src.ch[s1] || s0 === src.lf[s1];
  if (value === undefined || !startOk || e0 - s0 !== JSON.stringify(value).length) { held.ruleNotMatched++; continue; }
  eligible.push({ ...r, lineStart: src.line[s1], lineEnd: src.line[e1] });
}

const rows = await q(
  `SELECT tree_node_id, parser_name, source_content_hash, start_byte::int AS s, end_byte::int AS e, line_start, line_end, updated_at::text
     FROM atlas_ast_nodes WHERE parser_name = $1 AND tree_node_id = ANY($2)`,
  [PARSER, eligible.map((p) => p.tree_node_id)]);
const before = new Map(rows.map((r) => [r.tree_node_id, r]));
const target = eligible.filter((p) => before.has(p.tree_node_id));
const drifted = target.filter((p) => { const r = before.get(p.tree_node_id); return r.s !== Number(p.old[0]) || r.e !== Number(p.old[1]) || r.source_content_hash !== p.source_content_hash; });
const triggers = await q(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'atlas_ast_nodes'::regclass AND NOT tgisinternal`);
if (drifted.length || triggers.length) throw new Error(`REFUSED drifted=${drifted.length} triggers=${triggers.map((t) => t.tgname)}`);
if (APPLY && target.length !== EXPECTED) throw new Error(`REFUSED expected ${EXPECTED} rows, got ${target.length}`);

const receipt = {
  contract: 'atlas.ast-json-end-offset-repair.v1', planned: target.length, held, drifted: drifted.length,
  // Reported only; line columns are not changed by this repair.
  lineStartDiffers: target.filter((p) => before.get(p.tree_node_id).line_start !== p.lineStart).length,
  lineEndDiffers: target.filter((p) => before.get(p.tree_node_id).line_end !== p.lineEnd).length,
};
if (APPLY) {
  const put = (name, text) => fs.writeFileSync(path.join(ARCHIVE, name), text, { flag: 'wx' });
  put('manifest-json.jsonl', target.map((p) => JSON.stringify(p)).join('\n') + '\n');
  put('pre-image-atlas_ast_nodes-json.jsonl', target.map((p) => JSON.stringify(before.get(p.tree_node_id))).join('\n') + '\n');
}

const cols = [target.map((p) => p.tree_node_id), target.map((p) => p.old[0]), target.map((p) => p.old[1]), target.map((p) => p.next[0]), target.map((p) => p.next[1])];
try {
  await client.query('BEGIN');
  await client.query(`SET LOCAL lock_timeout = '5s'`);
  await client.query(`SET LOCAL statement_timeout = '180s'`);
  const source = 'unnest($1::text[], $2::bigint[], $3::bigint[], $4::bigint[], $5::bigint[]) AS p(id, s0, e0, s1, e1)';
  receipt.updated = (await client.query(
    `UPDATE atlas_ast_nodes a SET start_byte = p.s1, end_byte = p.e1 FROM ${source}
      WHERE a.tree_node_id = p.id AND a.start_byte = p.s0 AND a.end_byte = p.e0`, cols)).rowCount;
  receipt.mismatches = (await q(
    `SELECT count(*)::int AS n FROM ${source} LEFT JOIN atlas_ast_nodes a ON a.tree_node_id = p.id
      WHERE a.start_byte IS DISTINCT FROM p.s1 OR a.end_byte IS DISTINCT FROM p.e1 OR p.e1 <= p.s1`, cols))[0].n;
  receipt.committed = APPLY && receipt.updated === target.length && receipt.mismatches === 0;
  await client.query(receipt.committed ? 'COMMIT' : 'ROLLBACK');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
}
const after = await q(`SELECT tree_node_id, start_byte::int AS s, end_byte::int AS e FROM atlas_ast_nodes WHERE tree_node_id = ANY($1)`, [cols[0]]);
const want = new Map(target.map((p) => [p.tree_node_id, p]));
receipt.readbackRows = after.length;
receipt.readbackMismatches = after.filter((r) => {
  const [s, e] = receipt.committed ? want.get(r.tree_node_id).next : want.get(r.tree_node_id).old;
  return r.s !== Number(s) || r.e !== Number(e);
}).length;
receipt.passed = target.length > 0 && receipt.updated === target.length && receipt.mismatches === 0
  && receipt.readbackMismatches === 0 && after.length === target.length && receipt.committed === APPLY;
const out = APPLY ? path.join(ARCHIVE, 'apply-receipt-json.json') : path.join(DIR, 'rehearsal-receipt-json.json');
fs.writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify(receipt));
await client.end();
