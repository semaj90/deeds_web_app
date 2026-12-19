import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

// Creates its own PostgreSQL instance. Never uses DATABASE_URL or the live server.
const require = createRequire(import.meta.url);
const { Client } = require('pg');
const run = promisify(execFile);
// On Windows a server can inherit a captured pipe and keep execFile waiting.
const control = (file, args) => new Promise((resolve, reject) => {
  const child = spawn(file, args, { stdio: 'ignore', windowsHide: true });
  child.once('error', reject);
  child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`PG_CTL_FAILED:${code}`)));
});
const bin = process.env.ATLAS_PG18_BIN;
if (!bin) throw new Error('ATLAS_PG18_BIN_REQUIRED');
const exe = (name) => path.join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
const migration = await readFile('sveltekit-frontend/drizzle/manual/20261021_feature_identity_v2.sql', 'utf8');
const rollback = await readFile('sveltekit-frontend/drizzle/manual/20261021_feature_identity_v2.rollback.sql', 'utf8');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close((err) => err ? reject(err) : resolve(address.port));
  });
});
const directory = await mkdtemp(path.join(tmpdir(), 'atlas-feature-pg18-'));
const data = path.join(directory, 'data');
const checks = [];
let started = false;
let client;
try {
  const version = (await run(exe('postgres'), ['--version'])).stdout.trim();
  if (!/PostgreSQL\) 18\./.test(version)) throw new Error('POSTGRES_18_REQUIRED');
  await run(exe('initdb'), ['-D', data, '-A', 'trust', '-U', 'atlas_rehearsal', '--no-locale', '-E', 'UTF8']);
  await control(exe('pg_ctl'), ['-D', data, '-l', path.join(directory, 'server.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start']);
  started = true;
  client = new Client({ host: '127.0.0.1', port, user: 'atlas_rehearsal', database: 'postgres' });
  await client.connect();
  const identity = (await client.query("SELECT current_setting('data_directory') AS directory, current_setting('server_version_num') AS version")).rows[0];
  if (path.resolve(identity.directory).toLowerCase() !== path.resolve(data).toLowerCase() || !identity.version.startsWith('18')) {
    throw new Error('ISOLATED_INSTANCE_IDENTITY_MISMATCH');
  }
  checks.push('ISOLATED_PG18_IDENTITY');
  await client.query(migration);
  await client.query(migration);
  checks.push('MIGRATION_AND_REPLAY');
  const indexes = (await client.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'atlas_feature_%' ORDER BY indexname")).rows.map(r => r.indexname);
  for (const name of ['atlas_feature_concept_crosswalk_current_idx', 'atlas_feature_crosswalk_source_revision_idx', 'atlas_feature_labels_current_idx', 'atlas_feature_labels_domain_capability_idx']) {
    if (!indexes.includes(name)) throw new Error(`INDEX_MISSING:${name}`);
  }
  checks.push('COMPOSITE_INDEXES_PRESENT');
  const { getTableConfig } = require('drizzle-orm/pg-core');
  const identitySchema = await import('../../sveltekit-frontend/src/lib/server/db/schema/atlas-feature-identity.ts');
  const labelSchema = await import('../../sveltekit-frontend/src/lib/server/db/schema/atlas-feature-labels.ts');
  for (const table of [identitySchema.atlasFeatureConcepts, identitySchema.atlasFeatureSourceIdentities,
    identitySchema.atlasFeatureConceptCrosswalk, labelSchema.atlasFeatureLabels]) {
    const config = getTableConfig(table);
    const columns = (await client.query(`SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`, [config.name])).rows;
    if (columns.length !== config.columns.length) throw new Error(`COLUMN_COUNT_MISMATCH:${config.name}`);
    for (const column of config.columns) {
      const found = columns.find(row => row.column_name === column.name);
      if (!found || (found.is_nullable === 'NO') !== column.notNull) throw new Error(`COLUMN_MISMATCH:${config.name}.${column.name}`);
    }
    const constraints = (await client.query(`SELECT conname FROM pg_constraint
      WHERE conrelid = to_regclass($1)`, [`public.${config.name}`])).rows.map(row => row.conname);
    for (const check of config.checks) if (!constraints.includes(check.name)) throw new Error(`CHECK_MISSING:${check.name}`);
    const tableIndexes = (await client.query(`SELECT ic.relname AS name, i.indpred IS NOT NULL AS partial,
      ARRAY(SELECT a.attname::text FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS k(attnum, pos)
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE k.pos <= i.indnkeyatts ORDER BY k.pos) AS columns,
      ARRAY(SELECT (i.indoption[k] & 1) = 1 FROM generate_series(0, i.indnkeyatts - 1) AS k ORDER BY k) AS descending
      FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
      WHERE i.indrelid = to_regclass($1)`, [`public.${config.name}`])).rows;
    for (const index of config.indexes) {
      const expected = index.config;
      const actual = tableIndexes.find(row => row.name === expected.name);
      if (!actual) throw new Error(`INDEX_MISSING:${expected.name}`);
      if (JSON.stringify(actual.columns) !== JSON.stringify(expected.columns.map(column => column.name)) ||
          JSON.stringify(actual.descending) !== JSON.stringify(expected.columns.map(column => column.indexConfig.order === 'desc')) ||
          actual.partial !== Boolean(expected.where)) throw new Error(`INDEX_SHAPE_MISMATCH:${expected.name}`);
    }
  }
  checks.push('DRIZZLE_COLUMN_NULLABILITY_CHECK_AND_INDEX_SHAPE_PARITY');
  await client.query('BEGIN');
  await client.query("INSERT INTO atlas_feature_concepts(canonical_feature_id) VALUES ('fixture:concept')");
  await client.query("INSERT INTO atlas_feature_source_identities(source_namespace, local_feature_id) VALUES ('fixture', 'local')");
  const expectRejected = async (sql, code) => {
    await client.query('SAVEPOINT rejection');
    let observed;
    try { await client.query(sql); } catch (error) { observed = error.code; }
    await client.query('ROLLBACK TO SAVEPOINT rejection');
    await client.query('RELEASE SAVEPOINT rejection');
    if (observed !== code) throw new Error(`EXPECTED_SQLSTATE:${code}:GOT:${observed ?? 'ACCEPTED'}`);
  };
  await expectRejected("UPDATE atlas_feature_concepts SET canonical_feature_id = 'fixture:changed'", '23514');
  await expectRejected("INSERT INTO atlas_feature_concept_crosswalk(source_namespace,local_feature_id,canonical_feature_id,crosswalk_status) VALUES ('fixture','local','fixture:concept','REVIEWED')", '23514');
  await expectRejected("INSERT INTO atlas_feature_labels(canonical_feature_id,feature_label,label_source,label_status) VALUES ('fixture:concept','label','fixture','REVIEWED')", '23514');
  checks.push('IMMUTABLE_ID_AND_REVIEW_EVIDENCE_GUARDS');
  await client.query(`INSERT INTO atlas_feature_concept_crosswalk(source_namespace,local_feature_id,crosswalk_revision,canonical_feature_id,crosswalk_status,source_ref,source_revision,workspace_revision,evidence_refs,reviewed_by,reviewed_at)
    VALUES ('fixture','local',1,'fixture:concept','REVIEWED','fixture:source','source:1','workspace:1','["fixture:evidence"]','fixture:reviewer',now()),
           ('fixture','local',2,'fixture:concept','WITHDRAWN','fixture:source','source:1','workspace:1','[]','fixture:reviewer',now())`);
  const current = await client.query('SELECT * FROM atlas_feature_concept_crosswalk_current');
  if (current.rowCount !== 0) throw new Error('WITHDRAWN_CROSSWALK_VISIBLE');
  await expectRejected("UPDATE atlas_feature_concept_crosswalk SET source_revision = 'tampered' WHERE crosswalk_revision = 1", '23514');
  await client.query("INSERT INTO atlas_feature_labels(canonical_feature_id,label_revision,feature_label,label_source,label_status,evidence_refs,reviewed_by,reviewed_at) VALUES ('fixture:concept',1,'label','fixture','REVIEWED','[\"fixture:evidence\"]','fixture:reviewer',now())");
  await expectRejected("UPDATE atlas_feature_labels SET feature_label = 'tampered' WHERE label_revision = 1", '23514');
  checks.push('WITHDRAWAL_HIDES_PREVIOUS_REVIEW');
  checks.push('REVIEWED_DECISIONS_IMMUTABLE');
  await client.query('ROLLBACK');
  await rollbackSqlRefusal();
  async function rollbackSqlRefusal() {
    await client.query('BEGIN');
    await client.query("INSERT INTO atlas_feature_concepts(canonical_feature_id) VALUES ('fixture:rollback-guard')");
    let refused = false;
    try { await client.query(rollback); } catch (error) { refused = error.message.includes('ROLLBACK_REFUSED'); }
    await client.query('ROLLBACK');
    if (!refused) throw new Error('NONEMPTY_ROLLBACK_NOT_REFUSED');
    checks.push('NONEMPTY_ROLLBACK_REFUSED');
    await client.query(rollback);
    const remaining = (await client.query("SELECT to_regclass('public.atlas_feature_concepts') AS relation")).rows[0].relation;
    if (remaining !== null) throw new Error('EMPTY_ROLLBACK_FAILED');
    checks.push('EMPTY_ROLLBACK_READBACK');
  }
  console.log(JSON.stringify({ status: 'PASS_SCOPED_REHEARSAL', version, migrationSha256: sha(migration), rollbackSha256: sha(rollback), checks, isolatedDirectory: directory, liveWrites: false }, null, 2));
} finally {
  if (client) await client.end().catch(() => {});
  if (started) await control(exe('pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']);
}
