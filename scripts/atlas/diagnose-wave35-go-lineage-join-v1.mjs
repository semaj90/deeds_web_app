import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-go-canonical-readback-v2.json');
const input=JSON.parse(raw);
if (input.results.length !== 3) throw Error('BOUNDED_COHORT_REQUIRED');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),
  options:'-c default_transaction_read_only=on',statement_timeout:15000,connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const c of input.results) {
    const counts=(await db.query(`SELECT
      (SELECT count(*)::int FROM public.codebase_chunk_index WHERE chunk_id=$1) chunk_id_matches,
      (SELECT count(*)::int FROM public.atlas_packets WHERE packet_key=$2) packet_key_matches,
      (SELECT count(*)::int FROM public.atlas_packet_chunk_lineage WHERE canonical_chunk_id=$1 AND packet_key=$2) lineage_key_matches,
      (SELECT count(*)::int FROM public.codebase_chunk_index WHERE source_ref=$3 AND source_revision=$4 AND workspace_revision=$5) source_workspace_matches,
      (SELECT count(*)::int FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app'
       AND canonical_source_ref=$3 AND source_revision=$4 AND workspace_revision=$5) repo_binding_matches`,
      [c.chunkId,c.packetKey,c.sourceRef,c.sourceRevision,input.workspaceRevision])).rows[0];
    const lineage=(await db.query(`SELECT l.revision_status,l.membership_status,
      l.canonical_chunk_id=$1 AS canonical_id_matches, l.source_ref=$3 AS source_ref_matches,
      l.source_revision=$4 AS source_revision_matches,
      c.chunk_id=$1 AS chunk_id_matches,c.workspace_revision=$5 AS workspace_matches,
      coalesce(l.lineage_producer_revision,'')<>'' AS producer_present
      FROM public.atlas_packet_chunk_lineage l LEFT JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id
      WHERE l.packet_key=$2 LIMIT 10`,[c.chunkId,c.packetKey,c.sourceRef,c.sourceRevision,input.workspaceRevision])).rows;
    results.push({chunkId:c.chunkId,packetKey:c.packetKey,counts,lineage});
  }
  await db.query('ROLLBACK');
  const out={schema:'atlas.wave35.go-lineage-join-diagnostic.v1',inputSha256:sha(raw),results,
    writesPerformed:false,canonicalAuthority:false,productionAdmission:false};
  writeFileSync('.tmp/review/wave35-go-lineage-join-diagnostic-v1.json',JSON.stringify(out,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(results.map(r=>r.counts)));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
