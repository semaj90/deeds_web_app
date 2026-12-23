import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-hyperedge-cohort-v1.json');
const { sha256, ...cohort } = JSON.parse(raw.toString());
if (sha(JSON.stringify(cohort)) !== sha256 || cohort.truncated || !cohort.packetKeys.length || cohort.packetKeys.length > 128)
  throw Error('COHORT_BINDING');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const rows = (await db.query(`SELECT h.hyperedge_id,h.contract_hyperedge_id,h.relation_type,
    h.packet_key,h.workspace_revision,h.source_revision,h.graph_revision,h.lifecycle,h.checksum,
    h.evidence_refs,m.member_id,m.member_type,m.member_role,m.ordinal
    FROM public.atlas_hyperedges h LEFT JOIN public.atlas_hyperedge_members m ON m.hyperedge_id=h.hyperedge_id
    WHERE h.packet_key=ANY($1::text[]) ORDER BY h.hyperedge_id,m.ordinal LIMIT 4097`, [cohort.packetKeys])).rows;
  const matches = rows.length <= 4096 && JSON.stringify(rows) === JSON.stringify(cohort.rows);
  const result = { schema:'atlas.wave48.live-hyperedge-readback.v1', cohortSha256:sha(raw),
    matchesHistoricalRows:matches, rowCount:rows.length, rows:matches ? rows : [],
    graphAdmission:false, canonicalAuthority:false, productionAdmission:false, writesPerformed:false };
  writeFileSync('.tmp/review/wave48-live-hyperedge-readback-v1.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({matchesHistoricalRows:matches,rowCount:rows.length}));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
