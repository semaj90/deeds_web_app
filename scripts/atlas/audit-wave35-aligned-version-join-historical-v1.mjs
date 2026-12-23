import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {loadRepoEnv,resolveDatabaseUrl} from './connection-config.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const historical=JSON.parse(readFileSync('.tmp/review/wave35-symbol-target-bindings-v1.json','utf8'));
const files=[...new Set(historical.results.slice(0,8).map(r=>r.sourceRef))];
const candidates=[];
for(const file of files) {
 const run=spawnSync(process.execPath,['node_modules/tsx/dist/cli.mjs','scripts/mcp/symbol-ace-align-v1.mts',JSON.stringify({file,maxSymbols:100,registry:false})],
  {cwd:'sveltekit-frontend',encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});
 if(run.status!==0) throw Error('ALIGN_FAILED');
 const result=JSON.parse(run.stdout), bytes=readFileSync(file);
 if(result.sourceRevision!=='sha256:'+sha(bytes)) throw Error('SOURCE_DRIFT');
 for(const s of result.symbols) {
  if(s.alignment!=='ALIGNED'||!s.fullSpanEqual||!s.registryKind) continue;
  if(bytes.subarray(s.nameStartByte,s.nameEndByte).toString()!==s.name) throw Error('SPAN');
  candidates.push({file,sourceRevision:result.sourceRevision,name:s.name,kind:s.registryKind,
    start:s.startByte,end:s.endByte,sha256:sha(bytes.subarray(s.startByte,s.endByte))});
 }
}
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),options:'-c default_transaction_read_only=on -c statement_timeout=15000'});
await db.connect(); const matches=[], funnel=[];
try {
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
 if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
 for(let i=0;i<candidates.length;i+=64) {
  const batch=candidates.slice(i,i+64);
  const diagnostic=(await db.query(`SELECT x.ordinality::int n, count(v.symbol_version_id)::int named,
    count(v.symbol_version_id) FILTER (WHERE v.source_revision=x.j->>'sourceRevision')::int revision,
    count(v.symbol_version_id) FILTER (WHERE v.source_revision=x.j->>'sourceRevision'
      AND v.byte_start=(x.j->>'start')::bigint AND v.byte_end=(x.j->>'end')::bigint)::int span,
    count(v.symbol_version_id) FILTER (WHERE v.source_revision=x.j->>'sourceRevision'
      AND regexp_replace(v.declaration_hash,'^sha256:','')=x.j->>'sha256')::int hash
    FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
    LEFT JOIN public.atlas_symbol_registry r ON r.canonical_name=x.j->>'name'
      AND r.symbol_kind=x.j->>'kind' AND r.status='active'
    LEFT JOIN public.atlas_symbol_versions v ON v.stable_symbol_id=r.stable_symbol_id AND v.source_ref=x.j->>'file'
    GROUP BY x.ordinality ORDER BY x.ordinality`,[JSON.stringify(batch)])).rows;
  funnel.push(...diagnostic.map(d=>({candidate:batch[d.n-1],...d})));
  const rows=(await db.query(`SELECT x.ordinality::int n,v.symbol_version_id,v.stable_symbol_id,
    v.workspace_revision,v.declaration_hash,v.producer_revision,r.canonical_name,r.symbol_kind
    FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
    JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'file' AND v.source_revision=x.j->>'sourceRevision'
     AND v.byte_start=(x.j->>'start')::bigint AND v.byte_end=(x.j->>'end')::bigint
     AND regexp_replace(v.declaration_hash,'^sha256:','')=x.j->>'sha256'
    JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id AND r.status='active'
     AND r.canonical_name=x.j->>'name' AND r.symbol_kind=x.j->>'kind'`,[JSON.stringify(batch)])).rows;
  for(const r of rows) matches.push({candidate:batch[r.n-1],registry:r});
 }
 await db.query('ROLLBACK');
} finally {await db.end();}
const report={schema:'atlas.wave35.aligned-version-join.v1',candidateCount:candidates.length,funnel,matchedRows:matches.length,matches,
  canonicalAuthority:false,productionAdmission:false,writesPerformed:false,
  caveat:'Exact declaration and source matches across recorded workspaces; current workspace admission is a separate gate.'};
writeFileSync('.tmp/review/wave35-aligned-version-join-historical-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({candidates:candidates.length,matched:matches.length}));
