import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave35-representation-bridge-audit-v1.json');
const bridge = JSON.parse(input);
const db = new pg.Client({ connectionString:resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis:5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const tables = ['atlas_packets','atlas_representations','codebase_chunk_index','atlas_packet_registry','atlas_observation_feature_rows'];
  const columns = (await db.query(`SELECT table_name,column_name,data_type,is_nullable,column_default
    FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])
    AND (column_name ~ '(representation|revision|encoder|producer|digest|checksum)')
    ORDER BY table_name,ordinal_position`,[tables])).rows;
  const constraints = (await db.query(`SELECT c.relname table_name, k.conname, pg_get_constraintdef(k.oid) definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND k.contype IN ('f','c','u','p')
    ORDER BY c.relname,k.conname`,[tables])).rows;
  const references = constraints.filter(c=>c.definition.includes('representation'));
  const report = { schema:'atlas.wave35.representation-catalog.v1', bridgeSha256:sha(input), tables, columns,
    representationConstraints:references, integerRegistryColumnCandidates:columns.filter(c=>c.table_name==='atlas_representations' &&
      ['integer','bigint','smallint'].includes(c.data_type) && /revision|version/i.test(c.column_name)),
    packetRevisionColumn:columns.find(c=>c.table_name==='atlas_packets' && c.column_name==='representation_revision') ?? null,
    registryDigest:bridge.registryDigest, bridgeAuthority:false, writesPerformed:false, productionAdmission:false };
  await db.query('ROLLBACK');
  writeFileSync('.tmp/review/wave35-representation-catalog-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({ columns:columns.length, representationConstraints:references.length,
    integerRegistryColumnCandidates:report.integerRegistryColumnCandidates, packetRevisionColumn:report.packetRevisionColumn }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
