#!/usr/bin/env node
/**
 * Stores a validation batch's PROVEN rows in openspec_task_validation_receipt_v1. A receipt never closes a task.
 * Rolls back unless --apply. Append-only: a repeat of the same receipt inserts nothing.
 *
 *   node scripts/atlas/insert-task-validation-receipts-v1.mjs <batch.json> [--apply]
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [batchFile] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
const sha = (file) => `sha256:${createHash('sha256').update(readFileSync(path.join(ROOT, file))).digest('hex')}`;

const rows = JSON.parse(readFileSync(path.resolve(batchFile), 'utf8')).matrix.map((m) => m.rowProposal).filter(Boolean);
for (const row of rows) {
  if (sha(row.receipt_path) !== row.receipt_sha256) throw new Error(`RECEIPT_DIGEST_MISMATCH:${row.receipt_path}`);
  const receipt = JSON.parse(readFileSync(path.join(ROOT, row.receipt_path), 'utf8'));
  if (receipt.qualification !== 'PROVEN') throw new Error(`RECEIPT_NOT_PROVEN:${row.receipt_path}`);
  for (const f of receipt.implementation) if (sha(f.path) !== f.sha256) throw new Error(`IMPLEMENTATION_CHANGED_SINCE_VALIDATION:${f.path}`);
}

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, statement_timeout: 30000 });
const client = await pool.connect();
const count = async () => (await client.query('SELECT count(*)::int AS n FROM openspec_task_validation_receipt_v1')).rows[0].n;
const insert = () => client.query(
  `INSERT INTO openspec_task_validation_receipt_v1 (task_hash, receipt_sha256, result, validated_at, validator, validation_command, source_ref, receipt_path)
   SELECT task_hash, receipt_sha256, result, validated_at, validator, validation_command, source_ref, receipt_path
     FROM jsonb_to_recordset($1::jsonb) AS r(task_hash text, receipt_sha256 text, result text, validated_at timestamptz, validator text, validation_command text, source_ref text, receipt_path text)
   ON CONFLICT (task_hash, receipt_sha256) DO NOTHING`, [JSON.stringify(rows)]);
try {
  const before = await count();
  await client.query('BEGIN');
  const first = (await insert()).rowCount;
  const second = (await insert()).rowCount;
  if (second !== 0) throw new Error(`NOT_IDEMPOTENT:${second}`);
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  const after = await count();
  if (after !== before + (apply ? first : 0)) throw new Error(`READBACK_COUNT:${before}->${after}`);
  console.log(`${apply ? 'APPLIED' : 'REHEARSED (rolled back)'}: inserted ${first} of ${rows.length}, repeat ${second}, table ${before} -> ${after}`);
  if (apply) {
    console.log((await client.query(`SELECT source_ref, result, left(receipt_sha256, 23) AS sha FROM openspec_task_validation_receipt_v1 WHERE receipt_sha256 = ANY($1) ORDER BY 1`,
      [rows.map((r) => r.receipt_sha256)])).rows);
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  client.release();
  await pool.end();
}
