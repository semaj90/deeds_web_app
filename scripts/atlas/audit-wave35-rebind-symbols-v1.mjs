import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {loadRepoEnv,resolveDatabaseUrl} from './connection-config.mjs';
import {REPO_ROOT} from './connection-config.mjs';
import {readContainedSourceBytesV1} from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-rebind-ast-v2.json');
const ast = JSON.parse(raw);
const candidates = ast.results.flatMap(r => (r.graphObservation?.nodes ?? [])
  .filter(n => !n.contextOnly && ['class','interface','method','function','struct','enum','trait'].includes(n.node_type)
    && n.byte_start <= r.graphObservation.candidateSpan.startByte && n.byte_end >= r.graphObservation.candidateSpan.endByte)
  .map(n => {
    const bytes=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef);
    if ('sha256:'+sha(bytes)!==r.sourceRevision || n.byte_start<0 || n.byte_end>bytes.length) throw Error('SOURCE_DRIFT');
    return {candidateId:r.candidateId,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
      workspaceRevision:r.workspaceRevision,byteStart:n.byte_start,byteEnd:n.byte_end,name:n.name,
      sha256:sha(bytes.subarray(n.byte_start,n.byte_end))};
  }));
if (ast.results.length !== 33 || candidates.length > 128) throw Error('SCOPE');
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const matches = (await db.query(`SELECT x.ordinality::int n,v.symbol_version_id,v.stable_symbol_id,
    v.qualified_name,v.declaration_hash,v.producer_revision FROM jsonb_array_elements($1::jsonb)
    WITH ORDINALITY x(j,ordinality) JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
    AND v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision=x.j->>'workspaceRevision'
    AND v.byte_start=(x.j->>'byteStart')::bigint AND v.byte_end=(x.j->>'byteEnd')::bigint
    AND (v.declaration_hash=x.j->>'sha256' OR v.declaration_hash='sha256:'||(x.j->>'sha256'))
    JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id AND r.status='active'
    LIMIT 257`,[JSON.stringify(candidates)])).rows;
  if(matches.length>256) throw Error('MATCH_BOUND');
  const results = candidates.map((c,i)=>({...c,matches:matches.filter(m=>m.n===i+1)}));
  await db.query('ROLLBACK');
  const report = {schema:'atlas.wave35.rebind-symbol-audit.v1',astSha256:sha(raw),results,
    uniqueMatches:results.filter(r=>r.matches.length===1).length,workspaceAdmission:false,
    canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
  writeFileSync('.tmp/review/wave35-rebind-symbol-audit-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({declarations:results.length,uniqueMatches:report.uniqueMatches}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
