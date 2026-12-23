import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {loadRepoEnv,resolveDatabaseUrl,REPO_ROOT} from './connection-config.mjs';
import {readContainedSourceBytesV1} from './lib/eg2-write-authority-guard-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const input=readFileSync('.tmp/review/wave35-aligned-version-join-historical-v1.json');
const d=JSON.parse(input), target=JSON.parse(readFileSync('.tmp/review/wave35-symbol-target-bindings-v1.json','utf8'));
if(d.matches.length!==8) throw Error('SCOPE_CHANGED');
const targetById=new Map(target.results.map(r=>[r.symbolVersionId,r]));
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),options:'-c default_transaction_read_only=on -c statement_timeout=15000'});
await db.connect(); const results=[];
try {
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
 if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY');
 for(const m of d.matches) {
  const c=m.candidate,v=m.registry,t=targetById.get(v.symbol_version_id);
  if(!t) continue;
  const bytes=readContainedSourceBytesV1(REPO_ROOT,c.file);
  if(!t||'sha256:'+sha(bytes)!==c.sourceRevision||sha(bytes.subarray(c.start,c.end))!==c.sha256||
    t.stableSymbolId!==v.stable_symbol_id||t.sourceRef!==c.file||t.sourceRevision!==c.sourceRevision) throw Error('SOURCE_BINDING');
  const bindings=(await db.query(`SELECT content_digest,binding_checksum,producer_revision,byte_length
   FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app' AND canonical_source_ref=$1
    AND source_revision=$2 AND workspace_revision=$3 LIMIT 2`,[c.file,c.sourceRevision,t.targetWorkspace])).rows;
  const b=bindings[0], expected=b&&sha([ 'deeds-web-app',t.targetWorkspace,c.file,c.sourceRevision,sha(bytes),bytes.length,b.producer_revision].join(':'));
  const bindingVerified=bindings.length===1 && b.binding_checksum===expected &&
    b.content_digest?.replace(/^sha256:/,'')===sha(bytes)&&Number(b.byte_length)===bytes.length;
  const chunks=(await db.query(`SELECT count(*)::int n FROM public.codebase_chunk_index
    WHERE source_ref=$1 AND source_revision=$2 AND workspace_revision=$3`,[c.file,c.sourceRevision,t.targetWorkspace])).rows[0].n;
  results.push({symbolVersionId:v.symbol_version_id,stableSymbolId:v.stable_symbol_id,sourceRef:c.file,
   sourceRevision:c.sourceRevision,declarationSha256:c.sha256,historicalWorkspace:v.workspace_revision,
   targetWorkspace:t.targetWorkspace,bindingVerified,targetChunkCount:chunks,casEligible:false});
 }
 await db.query('ROLLBACK');
} finally {await db.end();}
const receipt={schema:'atlas.wave35.symbol-align-lineage-readback.v1',inputSha256:sha(input),results,
 canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-symbol-align-lineage-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({verified:results.filter(r=>r.bindingVerified).length,withTargetChunks:results.filter(r=>r.targetChunkCount>0).length,eligible:0}));
