import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const base='.tmp/review/';
const catalog=JSON.parse(readFileSync(base+'wave48-relational-catalog-v1.json'));
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,
  statement_timeout:10000,options:'-c default_transaction_read_only=on'});
let columns, constraints, indexes;
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db!=='legal_ai_db' || state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const names=catalog.requestedTables;
  columns=(await db.query(`SELECT c.relname table_name,a.attnum,a.attname column_name,
    format_type(a.atttypid,a.atttypmod) sql_type,a.attnotnull not_null,a.attidentity identity_kind,
    a.attgenerated generated_kind,pg_get_expr(d.adbin,d.adrelid) default_expression
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,a.attnum`,[names])).rows;
  constraints=(await db.query(`SELECT c.relname table_name,k.conname name,pg_get_constraintdef(k.oid,true) definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY 1,2`,[names])).rows;
  indexes=(await db.query(`SELECT c.relname table_name,i.relname name,pg_get_indexdef(i.oid) definition
    FROM pg_index x JOIN pg_class c ON c.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])
    ORDER BY 1,2`,[names])).rows;
  await db.query('ROLLBACK');
} finally { await db.end(); }
// Catalog definitions are inspection material. Dependencies, sequences, grants and triggers
// require a full schema dump before restoring a database.
const report={schema:'atlas.wave48.schema-ddl-readback.v1',columns,constraints,indexes,
  migrationRequired:false,rollbackRequired:false,
  reason:'Existing query-feature owners represent the required fields; no missing persistence requirement demonstrated.',
  migrationSql:null,rollbackSql:null,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
const bytes=JSON.stringify(report,null,2)+'\n';
writeFileSync(base+'wave48-schema-ddl-readback-v1.json',bytes,{flag:'wx'});
console.log(JSON.stringify({columns:columns.length,constraints:constraints.length,indexes:indexes.length,
  sha256:createHash('sha256').update(bytes).digest('hex')}));
