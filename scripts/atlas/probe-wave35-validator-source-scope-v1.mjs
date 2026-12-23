import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const prior=JSON.parse(readFileSync('.tmp/review/wave35-go-authenticated-probe-v23.json'));
const refs=['services/go-retrieval-service/main.go','services/go-retrieval-service/eg2_turbo8_binding.go',
  'scripts/atlas/lib/eg2-turbo8-projection-input-contract-v1.mjs'];
const env=loadRepoEnv(), token=env.SERVICE_AUTH_TOKEN?.trim();
if(!token) throw Error('SERVICE_AUTH_REQUIRED');
const db=new pg.Client({connectionString:resolveDatabaseUrl(env),options:'-c default_transaction_read_only=on',
  statement_timeout:15000,connectionTimeoutMillis:5000});
await db.connect();
let selected=[], inventory=[];
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  inventory=(await db.query(`SELECT x.ref,
    (SELECT count(*)::int FROM public.atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
      AND b.canonical_source_ref=x.ref) binding_count,
    (SELECT count(*)::int FROM public.codebase_chunk_index c WHERE c.source_ref=x.ref
      AND c.workspace_revision=$1) workspace_chunk_count
    FROM unnest($2::text[]) x(ref)`,[prior.workspaceRevision,refs])).rows;
  const rows=(await db.query(`SELECT DISTINCT b.canonical_source_ref,b.source_revision,b.content_digest,
    b.byte_length,b.producer_revision,b.binding_checksum
    FROM public.atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
    AND b.workspace_revision=$1 AND b.canonical_source_ref=ANY($2::text[]) LIMIT 4`,
    [prior.workspaceRevision,refs])).rows;
  for(const r of rows) {
    const bytes=readContainedSourceBytesV1(REPO_ROOT,r.canonical_source_ref);
    const checksum=sha(Buffer.from(['deeds-web-app',prior.workspaceRevision,r.canonical_source_ref,
      r.source_revision,sha(bytes),bytes.length,r.producer_revision].join(':')));
    if('sha256:'+sha(bytes)!==r.source_revision || r.content_digest?.replace(/^sha256:/,'')!==sha(bytes) ||
       Number(r.byte_length)!==bytes.length || checksum!==r.binding_checksum) throw Error('SOURCE_BINDING_INVALID');
    selected.push({sourceRef:r.canonical_source_ref,sourceRevision:r.source_revision});
  }
  await db.query('ROLLBACK');
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
if(!selected.length) {
  const report={schema:'atlas.wave35.validator-source-scope.v1',status:'NO_VERIFIED_SOURCE_SCOPE',
    workspaceRevision:prior.workspaceRevision,inventory,verifiedSources:[],http:null,chunks:[],
    canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
  writeFileSync('.tmp/review/wave35-validator-source-scope-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({status:report.status,inventory}));
  process.exit(0);
}
const response=await fetch('http://127.0.0.1:8100/search/codebase',{method:'POST',
  headers:{'content-type':'application/json',authorization:'Bearer '+token},signal:AbortSignal.timeout(25000),
  body:JSON.stringify({query:'Where is MRL512 projection admission validated?',limit:3,
    representation_id:'embeddinggemma2_768',projection_revision:prior.projectionRevision,
    source_refs:selected.map(r=>r.sourceRef),source_revision_by_ref:Object.fromEntries(selected.map(r=>[r.sourceRef,r.sourceRevision])),
    atlas_context:{workspace_id:prior.workspaceId,workspace_revision:prior.workspaceRevision}})});
const data=await response.json(), chunks=Array.isArray(data.chunks)?data.chunks:[];
const scope=new Map(selected.map(r=>[r.sourceRef,r.sourceRevision]));
if(!response.ok || chunks.some(c=>scope.get(c.source_ref)!==c.source_revision ||
    c.canonical_lineage_status!=='QUALIFIED' || c.workspace_revision!==prior.workspaceRevision))
  throw Error('GO_SCOPE_REJECTED');
const report={schema:'atlas.wave35.validator-source-scope.v1',requestedRefs:refs,verifiedSources:selected,
  http:response.status,queryVectorSha256:data.verified_query_vector_sha256??null,
  chunks:chunks.map(c=>({chunkId:c.chunk_id,packetKey:c.packet_key,sourceRef:c.source_ref,
    sourceRevision:c.source_revision,score:c.score})),trace:data.query_stage_trace??null,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-validator-source-scope-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({verifiedSources:selected.length,chunks:chunks.length,http:response.status}));
