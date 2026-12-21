import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, extname } from 'node:path';
import { createHash } from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const corpus=JSON.parse(readFileSync('.tmp/review/wave35-structural-corpus-v1.json','utf8'));
const langs={'.ts':'typescript','.tsx':'tsx','.py':'python','.js':'javascript','.go':'go','.rs':'rust'};
const selected=[], counts=new Map();
for(const r of corpus.rows) {
  const lang=langs[extname(r.sourceRef)];
  if(!lang || (counts.get(lang)??0)>=2) continue;
  counts.set(lang,(counts.get(lang)??0)+1); selected.push({r,lang});
}
const results=[];
for(const {r,lang} of selected) {
  const path=realpathSync(resolve(r.sourceRef)), rel=relative(realpathSync('.'),path);
  if(rel.startsWith('..')||isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPO');
  const bytes=readFileSync(path);
  if('sha256:'+sha(bytes)!==r.sourceRevision || bytes.length>200000) continue;
  try {
    const res=await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',
      headers:{'content-type':'application/json'},signal:AbortSignal.timeout(15000),
      body:JSON.stringify({source:bytes.toString('utf8'),language:lang,filePath:r.sourceRef,
        sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision})});
    if(!res.ok) throw Error('HTTP_'+res.status);
    const b=await res.json();
    if(b.schema!=='atlas.ast.evidence.v1' || b.source_revision!==r.sourceRevision ||
       b.workspace_revision!==r.workspaceRevision || b.scan_completeness!=='COMPLETE') throw Error('AST_IDENTITY_OR_COMPLETENESS');
    for(const c of b.chunks) {
      if(!Number.isSafeInteger(c.start_byte)||!Number.isSafeInteger(c.end_byte)||
         c.start_byte<0||c.end_byte>bytes.length||c.end_byte<=c.start_byte) throw Error('AST_SPAN_INVALID');
      new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(c.start_byte,c.end_byte));
    }
    results.push({sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,language:lang,
      engine:b.engine,engineVersion:b.engine_version,syntax:b.syntax_status,chunks:b.chunks.length,edges:b.edges.length,
      status:'SOURCE_BOUND_OBSERVATION',canonicalSymbolIds:null});
  } catch(e) {results.push({sourceRef:r.sourceRef,language:lang,status:'REFUSED',reason:e.message});}
}
const report={schema:'atlas.wave35.ast-canary.v1',results,canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-ast-canary-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({selected:selected.length,verified:results.filter(r=>r.status==='SOURCE_BOUND_OBSERVATION').length,
  refused:results.filter(r=>r.status==='REFUSED').length}));
