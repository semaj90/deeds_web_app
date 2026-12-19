import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const names = ['feature_registry', 'atlas_feature_concepts', 'atlas_feature_source_identities',
  'atlas_feature_concept_crosswalk', 'atlas_feature_labels'];
const migrationPath = 'sveltekit-frontend/drizzle/manual/20261021_feature_identity_v2.sql';
const migrationSha256 = createHash('sha256').update(readFileSync(migrationPath)).digest('hex');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  await client.query("SET LOCAL statement_timeout = '4000ms'");
  const version = await client.query("SELECT current_setting('server_version') AS version, current_database() AS database, (SELECT oid::text FROM pg_database WHERE datname = current_database()) AS database_oid");
  const columns = await client.query(`SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ANY($1) ORDER BY table_name, ordinal_position`, [names]);
  const indexes = await client.query(`SELECT tablename, indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = ANY($1) ORDER BY tablename, indexname`, [names]);
  const constraints = await client.query(`SELECT c.relname AS table_name, k.conname AS constraint_name,
    pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = ANY($1)
    ORDER BY c.relname, k.conname`, [names]);
  const grants = await client.query(`SELECT c.relname AS table_name,
    has_table_privilege(current_user, c.oid, 'SELECT') AS can_select,
    has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
    has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = ANY($1) ORDER BY c.relname`, [names]);
  await client.query('ROLLBACK');
  console.log(JSON.stringify({ scope: 'CATALOG_READ_ONLY', serverVersion: version.rows[0].version,
    databaseIdentity: { database: version.rows[0].database, databaseOid: version.rows[0].database_oid, schema: 'public' },
    absentTables: names.filter((name) => !columns.rows.some((row) => row.table_name === name)),
    columns: columns.rows, indexes: indexes.rows, constraints: constraints.rows,
    currentRoleTablePrivileges: grants.rows,
    proposedMigration: { path: migrationPath, sha256: migrationSha256, appliedByThisAudit: false },
    grantsDoNotAuthorizeMigration: true, sourceBytesVerified: false,
    dispatchAuthorized: false, taskCompletionAuthorized: false, writesPerformed: false }, null, 2));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('FEATURE_SCHEMA_READBACK_FAILED', error.code ?? error.name);
  process.exitCode = 1;
} finally { await client.end().catch(() => {}); }
