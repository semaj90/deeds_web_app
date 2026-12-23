#!/usr/bin/env node
// Rehearses the symbol offset repair and rolls back by default. It commits only when BOTH
// --apply and SYMBOL_OFFSET_REPAIR_APPLY_AUTHORIZED=1 are given and every check passes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const DIR = path.join(REPO_ROOT, '.tmp/atlas/symbol-offset-repair-dryrun-v1');
const TABLES = {
  graphify_symbols: { id: 'symbol_id', idType: 'uuid', start: 'start_byte', end: 'end_byte' },
  atlas_symbol_versions: { id: 'symbol_version_id', idType: 'text', start: 'byte_start', end: 'byte_end' },
};
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const APPLY = process.argv.includes('--apply');
if (APPLY && process.env.SYMBOL_OFFSET_REPAIR_APPLY_AUTHORIZED !== '1') throw new Error('APPLY_NOT_AUTHORIZED');

const body = fs.readFileSync(path.join(DIR, 'manifest.jsonl'), 'utf8');
const summary = JSON.parse(fs.readFileSync(path.join(DIR, 'summary.json'), 'utf8'));
if (`sha256:${sha(body)}` !== summary.manifestSha256) throw new Error('MANIFEST_CHECKSUM_MISMATCH');
const rows = body.split('\n').filter(Boolean).map((l) => JSON.parse(l));
if (rows.length !== summary.manifestRows) throw new Error('MANIFEST_ROW_COUNT_MISMATCH');

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, statement_timeout: 120000 });
const client = await pool.connect();
const receipt = { contract: 'atlas.symbol-offset-repair-rehearsal.v1', mode: APPLY ? 'APPLY' : 'REHEARSE_ROLLBACK', writesCommitted: 0,
  manifestSha256: summary.manifestSha256, generatedAt: new Date().toISOString(), tables: {} };

// Order-independent digest of the live values for the manifest's rows.
async function digest(table, ids) {
  const t = TABLES[table];
  const res = await client.query(
    `SELECT ${t.id}::text AS id, ${t.start} AS s, ${t.end} AS e FROM ${table} WHERE ${t.id} = ANY($1::${t.idType}[])`, [ids]);
  return new Map(res.rows.map((r) => [r.id, [Number(r.s), Number(r.e)]]));
}
const differing = (live, items, side) => items.filter((m) => {
  const v = live.get(m.id);
  return !v || v[0] !== m[side][0] || v[1] !== m[side][1];
}).length;

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '5s'");
  for (const [table, t] of Object.entries(TABLES)) {
    const items = rows.filter((r) => r.table === table);
    const ids = items.map((r) => r.id);
    // Lock, confirm the pre-image still matches, and save it before changing anything.
    await client.query(`SELECT 1 FROM ${table} WHERE ${t.id} = ANY($1::${t.idType}[]) FOR UPDATE`, [ids]);
    const before = await digest(table, ids);
    const drifted = differing(before, items, 'before');
    if (drifted) throw new Error(`PRE_IMAGE_DRIFT:${table}:${drifted}`);
    fs.writeFileSync(path.join(DIR, `pre-image-${table}.jsonl`),
      items.map((m) => JSON.stringify({ id: m.id, start: before.get(m.id)[0], end: before.get(m.id)[1] })).join('\n') + '\n');
    const updated = await client.query(
      `UPDATE ${table} AS x SET ${t.start} = u.ns, ${t.end} = u.ne
         FROM unnest($1::${t.idType}[], $2::bigint[], $3::bigint[], $4::bigint[], $5::bigint[]) AS u(id, os, oe, ns, ne)
        WHERE x.${t.id} = u.id AND x.${t.start} = u.os AND x.${t.end} = u.oe`,
      [ids, items.map((r) => r.before[0]), items.map((r) => r.before[1]), items.map((r) => r.after[0]), items.map((r) => r.after[1])]);
    const readbackMismatch = differing(await digest(table, ids), items, 'after');
    if (updated.rowCount !== items.length || readbackMismatch) {
      throw new Error(`POST_CHECK_FAILED:${table}:updated=${updated.rowCount}/${items.length}:mismatch=${readbackMismatch}`);
    }
    receipt.tables[table] = { expected: items.length, updatedInTransaction: updated.rowCount, preImageDrift: 0, readbackMismatch: 0 };
  }
  if (APPLY) { await client.query('COMMIT'); receipt.writesCommitted = rows.length; }
  receipt.status = APPLY ? 'APPLIED' : 'REHEARSAL_PASSED';
} catch (error) {
  receipt.status = APPLY ? 'APPLY_FAILED' : 'REHEARSAL_FAILED';
  receipt.error = String(error.message ?? error);
} finally {
  await client.query('ROLLBACK'); // no-op after a successful COMMIT
  // Independent readback: old values after a rollback, new values after a commit.
  const side = receipt.writesCommitted ? 'after' : 'before';
  for (const table of Object.keys(TABLES)) {
    const items = rows.filter((r) => r.table === table);
    const changed = differing(await digest(table, items.map((r) => r.id)), items, side);
    (receipt.tables[table] ??= {})[side === 'after' ? 'mismatchAfterCommit' : 'changedAfterRollback'] = changed;
    if (changed) receipt.status = 'READBACK_FAILED';
  }
  client.release();
  await pool.end();
}
fs.writeFileSync(path.join(DIR, APPLY ? 'apply-receipt.json' : 'rehearsal-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify(receipt, null, 2));
process.exitCode = receipt.status === 'REHEARSAL_PASSED' || receipt.status === 'APPLIED' ? 0 : 1;
