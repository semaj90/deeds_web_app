import pg from 'pg';
import {readFileSync,writeFileSync} from 'node:fs';
import {isAbsolute,relative,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {loadRepoEnv,resolveDatabaseUrl} from './connection-config.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const inputPath=process.argv[2]??'.tmp/review/wave35-typescript-symbol-observations-v1.json';
const outputArg=process.argv[3];
const reviewRoot=resolve('.tmp/review');
const outputPath=outputArg?resolve(outputArg):resolve(reviewRoot,'wave35-canonical-symbol-join-v1.json');
const rel=relative(reviewRoot,outputPath);
if(rel===''||rel.startsWith('..')||isAbsolute(rel))throw Error('OUTPUT_MUST_BE_UNDER_TMP_REVIEW');
const raw=readFileSync(inputPath);
const inputRows=inputPath.endsWith('.ndjson')
  ? raw.toString('utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
  : JSON.parse(raw).results;
if(!Array.isArray(inputRows))throw Error('DECLARATION_ROWS_REQUIRED');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),
  options:'-c default_transaction_read_only=on -c statement_timeout=15000'});
const candidates=inputRows.flatMap(r=>(r.declarations??[]).map(d=>({candidateId:r.candidateId,sourceRef:r.sourceRef,
  sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision,...d})));
await db.connect(); const matches=[],counts={examined:candidates.length,exact:0,ambiguous:0,unbound:0};
try{
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity=(await db.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro")).rows[0];
  if(identity.db!=='legal_ai_db'||identity.ro!=='on')throw Error('READ_ONLY_DATABASE_REQUIRED');
  for(let i=0;i<candidates.length;i+=128){
    const batch=candidates.slice(i,i+128);
    const rows=(await db.query(`SELECT x.ordinality::int AS n,v.symbol_version_id,v.stable_symbol_id,v.qualified_name,
      v.declaration_hash,v.byte_start,v.byte_end,v.producer_revision
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
        AND v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision=x.j->>'workspaceRevision'
        AND v.byte_start=(x.j->>'byteStart')::bigint AND v.byte_end=(x.j->>'byteEnd')::bigint
        AND (v.declaration_hash=x.j->>'sha256' OR v.declaration_hash='sha256:'||(x.j->>'sha256'))
      JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id AND r.status='active'`,[JSON.stringify(batch)])).rows;
    const by=new Map();for(const r of rows){const n=r.n-1;by.set(n,[...(by.get(n)??[]),r]);}
    batch.forEach((c,n)=>{const found=by.get(n)??[]; const status=found.length===1?'EXACT_REGISTRY_MATCH':found.length?'AMBIGUOUS':'UNBOUND';
      if(found.length===1)counts.exact++;else if(found.length)counts.ambiguous++;else counts.unbound++;
      if(found.length)matches.push({candidateId:c.candidateId,sourceRef:c.sourceRef,sourceRevision:c.sourceRevision,
        workspaceRevision:c.workspaceRevision,byteStart:c.byteStart,byteEnd:c.byteEnd,sha256:c.sha256,name:c.name,status,registry:found});});
  }
  await db.query('ROLLBACK');
}finally{await db.end();}
const report={schema:'atlas.wave35.canonical-symbol-join.v1',inputPath,inputSha256:sha(raw),counts,matches,
  scope:'EXACT_REGISTRY_READBACK_ONLY',canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync(outputPath,JSON.stringify(report,null,2)+'\n',outputArg?{flag:'wx'}:undefined);
console.log(JSON.stringify(counts));
