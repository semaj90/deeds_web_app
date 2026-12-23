import pg from 'pg';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const names = ['atlas_symbol_registry','atlas_symbol_versions','atlas_ast_nodes',
  'atlas_ontology_linked_tuples','atlas_packet_chunk_lineage','atlas_packets','codebase_chunk_index',
  'codebase_chunk_eg2_embeddings','atlas_external_doc_pages','atlas_external_doc_chunks',
  'atlas_workspace_source_bindings','atlas_observation_feature_rows','packet_binary_registry',
  'atlas_packet_identity_registry_v1'];
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000,statement_timeout:15000});
try {
  await db.connect();
  await db.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const tables = (await db.query(`SELECT table_name,column_name,data_type,is_nullable
    FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1)
    ORDER BY table_name,ordinal_position`,[names])).rows;
  const indexes = (await db.query(`SELECT i.relname AS table_name, ix.indexrelname AS index_name,
    pg_get_indexdef(ix.indexrelid) AS definition, ix.idx_scan
    FROM pg_stat_user_indexes ix JOIN pg_class i ON i.oid=ix.relid
    JOIN pg_namespace n ON n.oid=i.relnamespace
    WHERE n.nspname='public' AND i.relname=ANY($1) ORDER BY 1,2`,[names])).rows;
  const constraints = (await db.query(`SELECT c.relname AS table_name,k.conname AS constraint_name,
    k.contype,pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1) ORDER BY 1,2`,[names])).rows;
  await db.query('ROLLBACK');
  const report = {schema:'atlas.wave48.relational-catalog.v1', requestedTables:names,
    absentFromVisibleCatalog:names.filter(n=>!tables.some(c=>c.table_name===n)),
    columns:tables,indexes,constraints,canonicalAuthority:false,productionAdmission:false,
    trainingEligible:false,writesPerformed:false};
  const bytes = JSON.stringify(report,null,2)+'\n';
  writeFileSync('.tmp/review/wave48-relational-catalog-v1.json',bytes,{flag:'wx'});
  console.log(JSON.stringify({columns:tables.length,indexes:indexes.length,constraints:constraints.length,
    absent:report.absentFromVisibleCatalog,sha256:createHash('sha256').update(bytes).digest('hex')}));
} finally { await db.end().catch(()=>{}); }
