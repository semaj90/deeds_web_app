#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const migrationPath = 'sveltekit-frontend/drizzle/manual/20261001_openspec_evidence_retrieval_v1.sql';
const expectedIndexes = [
  'openspec_evidence_chunks_metadata_idx',
  'evidence_receipts_state_revision_idx',
  'openspec_tasks_task_text_trgm_idx',
  'openspec_evidence_chunks_content_fts_idx',
];
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const has = (text, pattern) => pattern.test(text);

async function readIndexes(client) {
  return (await client.query(`SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public'
    AND indexname=ANY($1::text[]) ORDER BY indexname`, [expectedIndexes])).rows;
}

async function assertTarget(client, url) {
  const identity = (await client.query(`SELECT current_database() AS database,
    current_setting('server_version_num')::int AS version_num,inet_server_port() AS server_port,
    current_setting('transaction_read_only')::boolean AS transaction_read_only`)).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.version_num < 180000 || identity.transaction_read_only
    || Number(url.port || 5432) !== 5434) throw new Error('PG18_DDL_TARGET_GUARD_FAILED');
  const required = (await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'
    AND table_name=ANY($1::text[])`, [['openspec_evidence_chunks','evidence_receipts','openspec_tasks']])).rows.map((row) => row.table_name);
  if (required.length !== 3) throw new Error(`RETRIEVAL_DDL_SCHEMA_PREREQUISITE_MISSING:${required.join(',')}`);
  return identity;
}

async function verifyIndexes(client) {
  const indexes = await readIndexes(client);
  const byName = new Map(indexes.map((row) => [row.indexname, row.indexdef]));
  const missing = expectedIndexes.filter((name) => !byName.has(name));
  if (missing.length) throw new Error(`RETRIEVAL_INDEX_READBACK_MISSING:${missing.join(',')}`);
  const expectedShapes = [
    ['openspec_evidence_chunks_metadata_idx', /ON\s+(?:public\.)?openspec_evidence_chunks\s+USING\s+btree\s*\(change_id, task_id, workspace_revision, representation_revision\)/i],
    ['evidence_receipts_state_revision_idx', /ON\s+(?:public\.)?evidence_receipts\s+USING\s+btree\s*\(verdict, workspace_revision, change_id, task_id\)/i],
    ['openspec_tasks_task_text_trgm_idx', /USING gin \(task_text gin_trgm_ops\)/i],
    ['openspec_evidence_chunks_content_fts_idx', /USING gin \(to_tsvector\('simple'::regconfig, content\)\)/i],
  ];
  for (const [name, pattern] of expectedShapes) {
    if (!pattern.test(byName.get(name))) throw new Error(`RETRIEVAL_INDEX_SHAPE_MISMATCH:${name}`);
  }
  return indexes;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const sqlBytes = fs.readFileSync(path.join(root, migrationPath));
  const sql = sqlBytes.toString('utf8');
  for (const name of expectedIndexes) if (!sql.includes(name)) throw new Error(`MIGRATION_INDEX_MISSING:${name}`);
  if (!has(sql, /CREATE EXTENSION IF NOT EXISTS pg_trgm/i)) throw new Error('PG_TRGM_MIGRATION_PREREQUISITE_MISSING');
  const url = new URL(resolveDatabaseUrl(loadRepoEnv(process.env)));
  if (!['127.0.0.1','localhost','::1','[::1]'].includes(url.hostname.toLowerCase())
    || Number(url.port || 5432) !== 5434 || decodeURIComponent(url.pathname.slice(1)) !== 'legal_ai_db') {
    throw new Error('PG18_LOCAL_TARGET_REQUIRED');
  }
  const client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000, statement_timeout: 30000 });
  let identity;
  let before;
  let verifiedIndexes;
  let beforeCounts;
  try {
    await client.connect();
    identity = await assertTarget(client, url);
    before = await readIndexes(client);
    beforeCounts = (await client.query(`SELECT
      (SELECT count(*)::text FROM public.openspec_evidence_chunks) AS evidence_chunks,
      (SELECT count(*)::text FROM public.evidence_receipts) AS evidence_receipts,
      (SELECT count(*)::text FROM public.openspec_tasks) AS tasks`)).rows[0];
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SET LOCAL statement_timeout='30000ms'");
    await client.query(sql);
    verifiedIndexes = await verifyIndexes(client);
    if (!apply) await client.query('ROLLBACK');
    else await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    await client.end();
  }
  let independentReadback = verifiedIndexes;
  if (apply) {
    const check = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000, statement_timeout: 10000 });
    try {
      await check.connect();
      const readOnly = (await check.query('SHOW transaction_read_only')).rows[0]?.transaction_read_only;
      if (String(readOnly).toLowerCase() !== 'off') throw new Error('INDEPENDENT_READBACK_EXPECTED_NORMAL_SESSION');
      independentReadback = await verifyIndexes(check);
    } finally { await check.end(); }
  }
  const report = {
    schema: 'atlas.openspec-evidence-retrieval-migration-receipt.v1',
    status: apply ? 'APPLIED_AND_INDEPENDENTLY_READ_BACK' : 'REHEARSAL_ROLLED_BACK',
    generatedAtUtc: new Date().toISOString(),
    database: { name: identity.database, serverVersionNum: identity.version_num, hostPort: Number(url.port), serverPort: Number(identity.server_port) },
    migrationPath,
    migrationSha256: `sha256:${sha256(sqlBytes)}`,
    expectedIndexes,
    indexesBefore: before,
    indexesAfter: independentReadback,
    relationCountsBefore: beforeCounts,
    dataRowsWritten: false,
    taskEvidenceRowsWritten: false,
    writesPerformed: apply,
    ddlApplied: apply,
    canonicalAuthority: false,
    taskCompletionAuthority: false,
  };
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  const out = path.join(root, `.tmp/review/openspec-evidence-retrieval-${apply ? 'apply' : 'rehearsal'}-${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${process.pid}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, serialized, { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, database: report.database, missingBefore: expectedIndexes.filter((name) => !before.some((index) => index.indexname === name)), rowCountsUnchanged: beforeCounts, reportPath: path.relative(root, out).replaceAll('\\','/'), sha256: `sha256:${sha256(serialized)}`, ddlApplied: apply }, null, 2));
}

main().catch((error) => { console.error(error.stack ?? error); process.exitCode = 1; });
