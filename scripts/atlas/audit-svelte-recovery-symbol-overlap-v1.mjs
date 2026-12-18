import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {loadRepoEnv,resolveDatabaseUrl,REPO_ROOT} from './connection-config.mjs';
import {readContainedSourceBytesV1} from './lib/eg2-write-authority-guard-v1.mjs';
import {qualifyNormalizedLineEndingSpanV1} from './lib/chunk-source-span-v1.mjs';

const [planPath,symbolPath,output]=process.argv.slice(2);
if(!planPath || !symbolPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output??'')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const sha=x=>createHash('sha256').update(x).digest('hex');
const planBytes=readFileSync(planPath),symbolBytes=readFileSync(symbolPath);
const plan=JSON.parse(planBytes),symbols=JSON.parse(symbolBytes);
if(plan.schema!=='atlas.svelte-chunk-recovery-plan.v1'||symbols.schema!=='atlas.svelte-virtual-symbol-cohort-observation.v1'||
  plan.ordinalMapSha256!==symbols.ordinalMapSha256||plan.workspaceRevision!==symbols.workspaceRevision||
  plan.writesPerformed!==false||symbols.writesPerformed!==false) throw Error('COHORT_MISMATCH');
const selected=plan.results.filter(x=>x.disposition==='BIND');
if(selected.length>1000||new Set(selected.map(x=>x.id)).size!==selected.length) throw Error('INVALID_ROWS');
const bySource=new Map(symbols.rows.map(r=>[r.sourceRef,r]));
if(bySource.size!==symbols.rows.length) throw Error('DUPLICATE_SYMBOL_SOURCE');
const {Client}=createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url))('pg');
const db=new Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,
  query_timeout:20000,options:'-c default_transaction_read_only=on'});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity=(await db.query("select current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
  if(identity.read_only!=='on') throw Error('READ_ONLY_REQUIRED');
  const rows=(await db.query(`select id::text id,source_ref,source_revision,content,content_hash
    from public.codebase_chunk_index where id=any($1::uuid[])`,[selected.map(r=>r.id)])).rows;
  const byId=new Map(rows.map(r=>[r.id,r]));
  const results=selected.map(p=>{
    const row=byId.get(p.id),symbol=bySource.get(p.sourceRef);
    let status='IDENTITY_UNQUALIFIED',contained=0,external=0;
    if(row && symbol && symbol.outcome==='ANALYZED' && row.source_ref===p.sourceRef &&
      row.source_revision===p.sourceRevision && symbol.sourceRevision===p.sourceRevision &&
      symbol.workspaceRevision===plan.workspaceRevision) {
      const source=readContainedSourceBytesV1(REPO_ROOT,p.sourceRef);
      const span=qualifyNormalizedLineEndingSpanV1({sourceBytes:source,chunkContent:row.content,sourceRef:p.sourceRef});
      if('sha256:'+sha(source)===p.sourceRevision && span.status==='BYTE_MATCH_NOT_ADMITTED') {
        status='SOURCE_SPAN_VERIFIED';
        for(const o of symbol.observations) {
          if(!Number.isSafeInteger(o.startByte)||!Number.isSafeInteger(o.endByte)||o.startByte<0||o.endByte>source.length||
            source.subarray(o.startByte,o.endByte).toString('utf8')!==o.name) throw Error('SYMBOL_SPAN_INVALID');
          if(o.startByte>=span.startByte && o.endByte<=span.endByte && o.symbolFound) {
            contained++; if(o.externalDeclarations?.length) external++;
          }
        }
      }
    }
    return {id:p.id,sourceRef:p.sourceRef,status,containedSymbolObservations:contained,externalDeclarationObservations:external,
      canonicalSymbolJoin:'NOT_PROVEN'};
  });
  await db.query('ROLLBACK');
  const report={schema:'atlas.svelte-recovery-symbol-overlap.v1',identity,planSha256:sha(planBytes),
    symbolArtifactSha256:sha(symbolBytes),workspaceRevision:plan.workspaceRevision,ordinalMapSha256:plan.ordinalMapSha256,
    rows:results.length,withContainedObservations:results.filter(r=>r.containedSymbolObservations>0).length,
    results,writesPerformed:false,canonicalAuthority:false,
    limitations:['Virtual observations are not canonical symbol versions','No packet or graph admission']};
  const json=JSON.stringify(report,null,2);writeFileSync(output,json,{flag:'wx'});
  console.log(JSON.stringify({output,rows:report.rows,withContainedObservations:report.withContainedObservations,sha256:sha(json)}));
} finally {await db.query('ROLLBACK').catch(()=>{});await db.end();}
