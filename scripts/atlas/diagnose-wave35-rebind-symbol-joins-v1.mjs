import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {loadRepoEnv,resolveDatabaseUrl} from './connection-config.mjs';
import {REPO_ROOT} from './connection-config.mjs';
import {readContainedSourceBytesV1} from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-rebind-symbol-audit-v1.json');
const input=JSON.parse(raw).results;
if(input.length!==13) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const rows=(await db.query(`SELECT x.ordinality::int n,v.symbol_version_id,v.stable_symbol_id,
    v.source_revision,v.workspace_revision,v.byte_start::text,v.byte_end::text,v.declaration_hash,
    r.status FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
    JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
    AND v.qualified_name=x.j->>'name'
    LEFT JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id
    LIMIT 513`,[JSON.stringify(input)])).rows;
  if(rows.length>512) throw Error('JOIN_BOUND');
  const results=input.map((c,i)=>{
    const matches=rows.filter(r=>r.n===i+1);
    const spans=matches.filter(r=>Number(r.byte_start)===c.byteStart && Number(r.byte_end)===c.byteEnd);
    const bytes=readContainedSourceBytesV1(REPO_ROOT,c.sourceRef);
    if ('sha256:'+sha(bytes)!==c.sourceRevision) throw Error('SOURCE_DRIFT');
    return {candidateId:c.candidateId,name:c.name,nameMatches:matches.length,spanMatches:spans.length,
      offsets:matches.filter(r=>r.source_revision===c.sourceRevision).slice(0,8).map(r=>({
        startDelta:Number(r.byte_start)-c.byteStart,endDelta:Number(r.byte_end)-c.byteEnd,
        registryBytesMatch:Number(r.byte_start)>=0 && Number(r.byte_end)<=bytes.length &&
          [sha(bytes.subarray(Number(r.byte_start),Number(r.byte_end))),
           'sha256:'+sha(bytes.subarray(Number(r.byte_start),Number(r.byte_end)))].includes(r.declaration_hash),
        sameWorkspace:r.workspace_revision===c.workspaceRevision,status:r.status})),
      sourceMatches:matches.filter(r=>r.source_revision===c.sourceRevision).length,
      workspaceMatches:matches.filter(r=>r.workspace_revision===c.workspaceRevision).length,
      hashMatches:matches.filter(r=>[c.sha256,'sha256:'+c.sha256].includes(r.declaration_hash)).length,
      exactActiveMatches:spans.filter(r=>r.source_revision===c.sourceRevision &&
        r.workspace_revision===c.workspaceRevision && [c.sha256,'sha256:'+c.sha256].includes(r.declaration_hash)
        && r.status==='active').length};
  });
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.rebind-symbol-join-diagnostics.v1',
    inputSha256:createHash('sha256').update(raw).digest('hex'),results,
    sourceMatches:results.filter(r=>r.sourceMatches>0).length,
    exactActiveMatches:results.filter(r=>r.exactActiveMatches===1).length,writesPerformed:false,productionAdmission:false};
  writeFileSync('.tmp/review/wave35-rebind-symbol-join-diagnostics-v4.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({declarations:results.length,spanMatches:results.filter(r=>r.spanMatches>0).length,
    sourceMatches:report.sourceMatches,exactActiveMatches:report.exactActiveMatches}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
