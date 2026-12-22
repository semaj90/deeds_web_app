import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const tables = (await db.query(`SELECT table_name,column_name,data_type,udt_name,is_nullable
    FROM information_schema.columns WHERE table_schema='public'
      AND table_name ~ '^(ontology_edges|ontology_domain_tuples|feature_ontology_tuples|atlas_ontology_linked_tuples|.*hyperedge.*|.*graph.*admission.*)$'
    ORDER BY table_name,ordinal_position`)).rows;
  const constraints = (await db.query(`SELECT c.relname AS table_name, con.conname, pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,con.conname`,
    [[...new Set(tables.map(r => r.table_name))]])).rows;
  const indexes = (await db.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
    WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename,indexname`,
    [[...new Set(tables.map(r => r.table_name))]])).rows;
  const body = { schema: 'atlas.wave35.hypergraph-catalog.v1', tables, constraints, indexes,
    canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
  const sha256 = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  writeFileSync('.tmp/review/wave35-hypergraph-catalog-v1.json', JSON.stringify({ ...body, sha256 }, null, 2) + '\n');
  console.log(JSON.stringify({ tables: [...new Set(tables.map(r => r.table_name))], columns: tables.length,
    constraints: constraints.length, indexes: indexes.length, sha256 }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
