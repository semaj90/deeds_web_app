import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
const [workspace, repo] = process.argv.slice(2);
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo) throw Error('WORKSPACE_AND_REPO_REQUIRED');
const sha = b=>createHash('sha256').update(b).digest('hex');
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),statement_timeout:30000});
const rows=[], rejected={}, seen=new Set();
let examined=0;
const reject = reason => { rejected[reason]=(rejected[reason]??0)+1; };
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for(let offset=0;offset<8192 && rows.length<2048;offset+=256) {
    const scan=spawnSync(process.execPath,['scripts/atlas/audit-rank-lineage-cohort-v1.mjs',workspace,repo,'256',String(offset)],
      {encoding:'utf8',maxBuffer:16*1024*1024,timeout:60000});
    if(scan.status!==0) throw Error('COHORT_SCAN_FAILED '+scan.stderr?.slice(-500));
    const batch=JSON.parse(scan.stdout).rows;
    if(!batch.length) break;
    examined+=batch.length;
    const data=(await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
      c.content,c.file_content_hash,c.content_hash,
      (SELECT count(*)::int FROM public.atlas_symbol_versions v
        JOIN public.atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
        WHERE v.source_ref=c.source_ref AND v.source_revision=c.source_revision
          AND v.workspace_revision=c.workspace_revision) AS symbol_versions
      FROM public.codebase_chunk_index c WHERE c.chunk_id=ANY($1::text[]) AND c.workspace_revision=$2`,
      [batch.map(r=>r.chunk_id),workspace])).rows;
    const byId=Map.groupBy(data,r=>r.chunk_id);
    for(const candidate of batch) {
      if(rows.length===2048) break;
      try {
        if(candidate.lineage_matches!==1 || candidate.binding_matches!==1) throw Error('LINEAGE_UNQUALIFIED');
        const matches=byId.get(candidate.chunk_id)??[];
        if(matches.length!==1) throw Error('CHUNK_AMBIGUOUS');
        const c=matches[0];
        if(c.source_ref!==candidate.source_ref || c.source_revision!==candidate.source_revision ||
           c.workspace_revision!==workspace || seen.has(c.id)) throw Error('IDENTITY_MISMATCH');
        const root=realpathSync(REPO_ROOT), path=realpathSync(resolve(root,c.source_ref));
        const rel=relative(root,path);
        if(rel.startsWith('..') || isAbsolute(rel)) throw Error('PATH_OUTSIDE_REPO');
        const bytes=readFileSync(path);
        if('sha256:'+sha(bytes)!==c.source_revision) throw Error('SOURCE_DRIFT');
        const span=qualifyNormalizedLineEndingSpanV1({sourceBytes:bytes,chunkContent:c.content,sourceRef:c.source_ref});
        if(span.status!=='BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({
          descriptor:span,sourceBytes:bytes,chunkBytes:Buffer.from(c.content),expectedSourceRef:c.source_ref,
          expectedSourceRevision:c.source_revision}).verified ||
          !bytes.subarray(span.startByte,span.endByte).equals(Buffer.from(c.content))) throw Error('SPAN_UNVERIFIED');
        const group=sha(bytes);
        rows.push({ordinal:rows.length,rowId:c.id,canonicalId:c.chunk_id,sourceRef:c.source_ref,
          sourceRevision:c.source_revision,workspaceRevision:workspace,byteStart:span.startByte,byteEnd:span.endByte,
          contentSha256:sha(c.content),sourceSha256:group,sourceFamily:rel.replaceAll('\\','/'),
          symbolVersionCount:c.symbol_versions,representationRevision:null,domain:null,concepts:null,entities:null,
          reviewedLabel:null,admission:'PROPOSAL_ONLY'});
        seen.add(c.id);
      } catch(e) { reject(e.code==='ENOENT'?'SOURCE_MISSING':e.message); }
    }
    if(batch.length<256) break;
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
// Group exact duplicate source content together. Path is also checked for cross-split leakage.
const groups=new Map();
for(const r of rows) {
  if(!groups.has(r.sourceSha256)) groups.set(r.sourceSha256,[]);
  groups.get(r.sourceSha256).push(r);
}
for(const [hash,members] of groups) {
  const bucket=parseInt(hash.slice(0,8),16)%100;
  for(const r of members) r.split=bucket<70?'TRAIN':bucket<85?'VALIDATION':'HELD_OUT';
}
const report={schema:'atlas.wave35.structural-corpus.v1',workspace,repo,target:2048,examined,
  rows,rowsSha256:sha(JSON.stringify(rows)),rejected,reviewedLabels:0,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-structural-corpus-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({rows:rows.length,examined,rejected,symbolBound:rows.filter(r=>r.symbolVersionCount>0).length}));
