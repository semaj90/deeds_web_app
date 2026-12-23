import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state = (await db.query("SELECT current_database() db, current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const rows = (await db.query(`SELECT representation_revision, source_representation_id, encoder_revision,
      count(*)::int AS packets FROM public.atlas_packets
      GROUP BY representation_revision, source_representation_id, encoder_revision
      ORDER BY packets DESC, representation_revision LIMIT 1025`)).rows;
  const truncated = rows.length > 1024;
  const positive = rows.filter(r => r.representation_revision > 0 && r.source_representation_id && r.encoder_revision);
  const body = { schema:'atlas.wave35.packet-revision-distribution.v1', rows:rows.slice(0,1024),
    truncated, positiveFullyStampedGroups:positive.length, authorityMappingProven:false,
    limitation:'Grouped stamps are historical observations; they do not establish a registry digest binding.',
    writesPerformed:false, productionAdmission:false };
  writeFileSync('.tmp/review/wave35-packet-revision-distribution-v1.json', JSON.stringify(body,null,2)+'\n', {flag:'wx'});
  console.log(JSON.stringify({groups:rows.length,truncated,positiveFullyStampedGroups:positive.length,
    revisions:[...new Set(rows.map(r=>r.representation_revision))].slice(0,30),writes:0}));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
