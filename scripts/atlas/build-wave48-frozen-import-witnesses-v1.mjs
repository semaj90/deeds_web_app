import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path, { posix } from 'node:path';
import ts from 'typescript';
import { parseImportStatement, resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex'), root=realpathSync('.');
const read=p=>readFileSync(p), lines=p=>read(p).toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const raw=read('.tmp/review/wave48-frozen-enriched-v4.ndjson'), rows=lines('.tmp/review/wave48-frozen-enriched-v4.ndjson');
const denseRaw=read('.tmp/review/wave48-frozen-eg2-diagnostic-v2.json'), dense=JSON.parse(denseRaw);
const sparseRaw=read('.tmp/review/wave48-frozen-bm25-diagnostic-v2.json'), sparse=JSON.parse(sparseRaw);
if (sha(raw)!==dense.corpusSha256 || sha(raw)!==sparse.corpusSha256 || dense.querySha256!==sparse.querySha256) throw Error('LANE_BINDING');
const byId=new Map(rows.map(r=>[r.candidateId,r]));
const tracked=execFileSync('git',['ls-files','--cached','-z'],{maxBuffer:32*1024*1024}).toString().split('\0').filter(Boolean);
const manifest=new Map(tracked.map(p=>[p,true]));
const config=JSON.parse(read('sveltekit-frontend/.svelte-kit/tsconfig.json').toString().replace(/^\uFEFF/,''));
const aliases=Object.entries(config.compilerOptions?.paths??{}).flatMap(([key,targets])=>{
  if (!Array.isArray(targets) || targets.length!==1 || typeof targets[0]!=='string') return [];
  return [{prefix:key.endsWith('/*')?key.slice(0,-1):key,target:posix.normalize(posix.join('sveltekit-frontend/.svelte-kit',targets[0].replace(/\/\*$/,'/')))}];
});
const cache=new Map();
function source(ref) {
  if (cache.has(ref)) return cache.get(ref);
  const full=realpathSync(path.resolve(root,ref));
  if (!full.startsWith(root+path.sep)) throw Error('SOURCE_SCOPE');
  const bytes=read(full), text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  if (bytes.length>2_000_000) throw Error('SOURCE_BUDGET');
  const ast=ts.createSourceFile(ref,text,ts.ScriptTarget.Latest,true);
  const result={bytes,text,ast,revision:'sha256:'+sha(bytes)}; cache.set(ref,result); return result;
}
const reports=[];
for (let i=0;i<dense.results.length && reports.length<10;i++) {
  const seeds=[...new Set([...dense.results[i].top,...sparse.results[i].top])].map(id=>byId.get(id))
    .filter(r=>r?.coordinateSpace==='SOURCE_UTF8_BYTES' && /\.(ts|tsx|js|mjs|mts|jsx)$/.test(r.sourceRef)).slice(0,10);
  if (!seeds.length) continue;
  const nodes=new Map(), edges=[], queue=[]; let refused=0;
  for (const r of seeds) {
    const s=source(r.sourceRef); if (s.revision!==r.sourceRevision) throw Error('SEED_DRIFT');
    if (!nodes.has(r.sourceRef)) {const n={path:r.sourceRef,revision:s.revision,depth:0};nodes.set(n.path,n);queue.push(n);}
  }
  for (let j=0;j<queue.length;j++) {
    const n=queue[j]; if(n.depth>=2) continue;
    const s=source(n.path); if(s.ast.parseDiagnostics.length) {refused++;continue;}
    let fanout=0;
    for (const stmt of s.ast.statements.filter(ts.isImportDeclaration)) {
      const parsed=parseImportStatement(stmt.getText(s.ast)); if(!parsed || parsed.typeOnly) continue;
      const target=resolveSpecifier({fromRel:n.path,specifier:parsed.specifier,manifest,aliases});
      if(target.status!=='MODULE_RESOLVED') {refused++;continue;}
      if(fanout>=8 || (!nodes.has(target.target) && nodes.size>=128)) {refused++;continue;}
      const dest=source(target.target), start=Buffer.byteLength(s.text.slice(0,stmt.getStart(s.ast))), end=Buffer.byteLength(s.text.slice(0,stmt.end));
      edges.push({from:n.path,to:target.target,sourceRevision:n.revision,targetRevision:dest.revision,startByte:start,endByte:end,spanSha256:sha(s.bytes.subarray(start,end)),predicate:'STATIC_MODULE_IMPORT'});
      fanout++;
      if(!nodes.has(target.target)) {const next={path:target.target,revision:dest.revision,depth:n.depth+1};nodes.set(next.path,next);queue.push(next);}
    }
  }
  reports.push({queryOrdinal:i,seeds:seeds.map(r=>r.sourceRef),nodes:[...nodes.values()],edges,refused});
}
const report={schema:'atlas.frozen-import-witnesses.v1',corpusSha256:sha(raw),denseSha256:sha(denseRaw),sparseSha256:sha(sparseRaw),
  limits:{maxHops:2,maxFanout:8,maxNodes:128},queries:reports,graphAdmission:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-frozen-import-witnesses-v1.json',JSON.stringify(report)+'\n',{flag:'wx'});
console.log(JSON.stringify({queries:reports.length,nodes:reports.reduce((n,r)=>n+r.nodes.length,0),edges:reports.reduce((n,r)=>n+r.edges.length,0)}));
