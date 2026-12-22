import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000, statement_timeout:15000 });
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
try {
  await db.connect(); await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const tables = ['atlas_observation_feature_rows','atlas_feature_snapshots','retrieval_provenance',
    'packet_binary_registry','atlas_packet_identity_registry_v1','atlas_packet_chunk_lineage',
    'atlas_packets','codebase_chunk_index','atlas_workspace_source_bindings'];
  const cols = (await db.query(`SELECT table_name,column_name,udt_name,is_nullable,column_default
    FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])
    ORDER BY table_name,ordinal_position`,[tables])).rows;
  const indexes = (await db.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
    WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename,indexname`,[tables])).rows;
  const constraints = (await db.query(`SELECT c.relname AS table_name,k.conname,pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,k.conname`,[tables])).rows;
  const plan = (await db.query(`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
    SELECT * FROM public.atlas_observation_feature_rows WHERE packet_key=$1 LIMIT 1`,['__atlas_nonexistent_probe__'])).rows;
  const wanted = ['query_sha256','query_vector_sha256','feature_abi_revision','feature_mask_u16','ordinal_epoch',
    'ordinal_map_sha256','feature_values','feature_provenance'];
  const present = new Set(cols.filter(c=>c.table_name==='atlas_observation_feature_rows').map(c=>c.column_name));
  const paths = ['.tmp/review/wave35-feature-observations-proposed-up.sql','.tmp/review/wave35-feature-observations-proposed-down.sql'];
  console.log(JSON.stringify({schema:'atlas.wave35-schema-gaps.v1', mode:'READ_ONLY', columns:cols,indexes,constraints,
    queryFeatureOwner:'atlas_observation_feature_rows',missingColumns:wanted.filter(x=>!present.has(x)),
    explain:plan, proposals:paths.map(path=>({path,sha256:sha(readFileSync(path))})),
    limitations:['Query-scoped rows need a distinct feature_revision and verified producer contract before use.',
      'No migration or index applied; binary registries do not establish feature availability.'],
    writesPerformed:false,productionAdmission:false},null,2));
  await db.query('ROLLBACK');
} finally { await db.end(); }
