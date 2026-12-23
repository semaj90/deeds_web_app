import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const boardBytes=readFileSync('.tmp/review/wave35-current-program-v2.json');
const board=JSON.parse(boardBytes);
const task=board.tasks.find(t=>t.taskKey==='parent-atlas-openspec-task-triage-pipeline:41');
if(!task || task.state!=='OPEN' || task.executionState!=='ACTIONABLE') throw Error('TASK_NOT_ACTIONABLE');
const taskBytes=readContainedSourceBytesV1(REPO_ROOT,task.source);
if('sha256:'+sha(taskBytes)!==board.source.sourceFileHashes[task.source]) throw Error('TASK_SOURCE_STALE');
const workspace=JSON.parse(readFileSync('.tmp/review/wave35-go-authenticated-probe-v23.json')).workspaceRevision;
const refs=[task.source,'scripts/atlas/index-openspec-task-sources-v1.mjs',
  'scripts/atlas/index-openspec-task-sources-v1.test.mjs','scripts/atlas/lib/openspec-task-identity-replay-v1.test.mjs'];
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),
  options:'-c default_transaction_read_only=on',statement_timeout:15000,connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const ref of refs) {
    const bytes=readContainedSourceBytesV1(REPO_ROOT,ref), revision='sha256:'+sha(bytes);
    const bindings=(await db.query(`SELECT source_revision,content_digest,byte_length,producer_revision,binding_checksum
      FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app'
      AND canonical_source_ref=$1 AND workspace_revision=$2 LIMIT 10`,[ref,workspace])).rows;
    const valid=bindings.filter(b=>b.source_revision===revision && b.content_digest?.replace(/^sha256:/,'')===sha(bytes)
      && Number(b.byte_length)===bytes.length && !!b.producer_revision &&
      b.binding_checksum===sha(Buffer.from(['deeds-web-app',workspace,ref,revision,sha(bytes),bytes.length,b.producer_revision].join(':'))));
    const chunks=(await db.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE source_revision=$2)::int AS exact_source,
      count(*) FILTER (WHERE source_revision=$2 AND workspace_revision=$3)::int AS exact_workspace
      FROM public.codebase_chunk_index WHERE source_ref=$1`,[ref,revision,workspace])).rows[0];
    const lineage=(await db.query(`SELECT count(DISTINCT c.id)::int n FROM public.codebase_chunk_index c
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision AND l.revision_status='PROVEN'
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER') AND coalesce(l.lineage_producer_revision,'')<>''
      JOIN public.atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=l.source_ref
        AND p.source_revision=l.source_revision AND p.workspace_revision_key=c.workspace_revision
        AND p.lineage_binding_checksum=c.lineage_binding_checksum
      WHERE c.source_ref=$1 AND c.source_revision=$2`,[ref,revision])).rows[0].n;
    results.push({sourceRef:ref,sourceRevision:revision,bindingCount:bindings.length,verifiedBindings:valid.length,
      chunks,provenLineageChunks:lineage,sourceQualified:valid.length===1&&lineage>0});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.task-owner-serving-coverage.v1',taskKey:task.taskKey,
    boardSha256:sha(boardBytes),workspaceRevision:workspace,results,canonicalAuthority:false,
    productionAdmission:false,trainingEligible:false,writesPerformed:false};
  writeFileSync('.tmp/review/wave35-task-owner-serving-coverage-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(results.map(r=>({sourceRef:r.sourceRef,verifiedBindings:r.verifiedBindings,
    exactSource:r.chunks.exact_source,provenLineageChunks:r.provenLineageChunks}))));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
