import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT,loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { verifyRebindChunkV1 } from './lib/packet-workspace-rebind-proposal-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const bytes=readFileSync('.tmp/review/wave35-historical-chunk-reuse-v2.json'), plan=JSON.parse(bytes);
if(plan.casEligible!==false || plan.results.length!==8) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const r of plan.results) {
    const source=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef);
    const bindings=(await db.query(`SELECT *,count(*) OVER ()::int path_count FROM public.atlas_workspace_source_bindings
      WHERE repo_id=$1 AND workspace_revision=$2 AND canonical_source_ref=$3 LIMIT 129`,
      ['deeds-web-app',plan.targetWorkspace,r.sourceRef])).rows;
    if(bindings.length!==1 || bindings[0].path_count!==1) throw Error('TARGET_BINDING_AMBIGUOUS');
    for(const c of r.chunks) {
      const rows=(await db.query(`SELECT id::text,chunk_id,source_ref,relative_path,source_revision,workspace_revision,
        content,content_hash,file_content_hash,representation_revision,lineage_binding_checksum,lineage_producer_revision
        FROM public.codebase_chunk_index WHERE id=$1`,[c.chunkRowId])).rows;
      if(rows.length!==1) throw Error('CHUNK_MISSING');
      const chunk=rows[0];
      const assessment=verifyRebindChunkV1({id:c.chunkRowId,chunkId:c.canonicalChunkId,sourceRef:r.sourceRef,
        sourceRevision:r.sourceRevision,storedWorkspace:c.workspaceRevision,targetWorkspace:plan.targetWorkspace},
        chunk,source,bindings[0],[r.sourceRevision]);
      results.push({sourceRef:r.sourceRef,chunkRowId:c.chunkRowId,canonicalChunkId:c.canonicalChunkId,
        ...assessment,eligibleForMirror:assessment.mirrorPolicy==='ELIGIBLE',
        packetRebindAuthorized:false});
    }
  }
  await db.query('ROLLBACK');
  const counts=Object.fromEntries([...Map.groupBy(results,r=>r.mirrorPolicy)].map(([k,v])=>[k,v.length]));
  const report={schema:'atlas.wave35.historical-reuse-policy.v1',planSha256:sha(bytes),targetWorkspace:plan.targetWorkspace,
    results,counts,canonicalAuthority:false,productionAdmission:false,writesPerformed:false,casEligible:false};
  writeFileSync('.tmp/review/wave35-historical-reuse-policy-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({chunks:results.length,counts,casEligible:false}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
