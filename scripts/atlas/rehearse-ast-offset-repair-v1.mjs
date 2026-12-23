#!/usr/bin/env node
// Markdown AST span repair. Rolls back by default. Commits only with --apply AND
// AST_OFFSET_REPAIR_APPLY_AUTHORIZED=1, and only if every in-transaction check passes.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const APPLY = process.argv.includes('--apply') && process.env.AST_OFFSET_REPAIR_APPLY_AUTHORIZED === '1';
const ARCHIVE = path.join(REPO_ROOT, 'docs/reports/ast-offset-repair-2026-12-22');
const DIR = path.join(REPO_ROOT, '.tmp/atlas/ast-offset-repair-dryrun-v1');
const plan = fs.readFileSync(path.join(DIR, 'manifest.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
const q = async (sql, params) => (await client.query(sql, params)).rows;

const rows = await q(
  `SELECT tree_node_id, parser_name, source_content_hash, start_byte::int AS s, end_byte::int AS e, updated_at::text
     FROM atlas_ast_nodes WHERE parser_name = 'markdown-symbol-extractor' AND tree_node_id = ANY($1)`,
  [plan.map((p) => p.tree_node_id)]);
const before = new Map(rows.map((r) => [r.tree_node_id, r]));
const target = plan.filter((p) => before.has(p.tree_node_id));
const drifted = target.filter((p) => { const r = before.get(p.tree_node_id); return r.s !== p.old[0] || r.e !== p.old[1] || r.source_content_hash !== p.source_content_hash; });
fs.writeFileSync(path.join(DIR, 'pre-image-atlas_ast_nodes-markdown.jsonl'), target.map((p) => JSON.stringify(before.get(p.tree_node_id))).join('\n') + '\n');
const triggers = await q(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'atlas_ast_nodes'::regclass AND NOT tgisinternal`);
if (drifted.length || triggers.length) throw new Error(`REFUSED drifted=${drifted.length} triggers=${triggers.map((t) => t.tgname)}`);

const cols = [target.map((p) => p.tree_node_id), target.map((p) => p.old[0]), target.map((p) => p.old[1]), target.map((p) => p.next[0]), target.map((p) => p.next[1])];
if (APPLY && target.length !== 41025) throw new Error(`REFUSED expected 41025 rows, got ${target.length}`);
if (APPLY) {
  fs.mkdirSync(ARCHIVE, { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(ARCHIVE, name), text, { flag: 'wx' });
  put('manifest-markdown.jsonl', target.map((p) => JSON.stringify(p)).join('\n') + '\n');
  put('pre-image-atlas_ast_nodes-markdown.jsonl', target.map((p) => JSON.stringify(before.get(p.tree_node_id))).join('\n') + '\n');
  put('rehearsal-receipt.json', fs.readFileSync(path.join(DIR, 'rehearsal-receipt.json'), 'utf8'));
}
const receipt = { contract: 'atlas.ast-offset-repair-rehearsal.v1', planned: target.length, drifted: drifted.length };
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
      WHERE a.start_byte IS DISTINCT FROM p.s1 OR a.end_byte IS DISTINCT FROM p.e1 OR p.e1 <= p.s1 OR p.s0 IS NULL OR p.e0 IS NULL`, cols))[0].n;
  receipt.committed = APPLY && receipt.updated === target.length && receipt.mismatches === 0;
  await client.query(receipt.committed ? 'COMMIT' : 'ROLLBACK');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
}
const after = await q(`SELECT tree_node_id, start_byte::int AS s, end_byte::int AS e, updated_at::text FROM atlas_ast_nodes WHERE tree_node_id = ANY($1)`, [cols[0]]);
const want = new Map(target.map((p) => [p.tree_node_id, p]));
receipt.readbackRows = after.length;
receipt.readbackMismatches = after.filter((r) => {
  const p = want.get(r.tree_node_id), [s, e] = receipt.committed ? p.next : p.old;
  return r.s !== s || r.e !== e;
}).length;
receipt.passed = receipt.updated === target.length && receipt.mismatches === 0 && receipt.readbackMismatches === 0
  && after.length === target.length && receipt.committed === APPLY;
const out = APPLY ? path.join(ARCHIVE, 'apply-receipt.json') : path.join(DIR, 'rehearsal-receipt.json');
fs.writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify(receipt));
await client.end();
