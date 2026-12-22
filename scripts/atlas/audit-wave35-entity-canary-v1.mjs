import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const corpus=JSON.parse(readFileSync('.tmp/review/wave35-structural-corpus-v1.json','utf8'));
if(sha(JSON.stringify(corpus.rows))!==corpus.rowsSha256) throw Error('CORPUS_CHECKSUM');
const root=realpathSync('.'), results=[];
for(const row of corpus.rows.filter(r=>r.split==='HELD_OUT' || r.split==='VALIDATION').slice(0,64)) {
  const path=realpathSync(resolve(root,row.sourceRef)), rel=relative(root,path);
  if(rel.startsWith('..')||isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes=readFileSync(path), span=bytes.subarray(row.byteStart,row.byteEnd);
  if('sha256:'+sha(bytes)!==row.sourceRevision || sha(span)!==row.contentSha256) throw Error('SOURCE_DRIFT');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(span);
  try {
    const res=await fetch('http://127.0.0.1:8095/extract',{method:'POST',headers:{'content-type':'application/json'},
      signal:AbortSignal.timeout(20000),body:JSON.stringify({text,source_type:'plain_text',extraction_mode:'entities',
        sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,workspaceRevision:row.workspaceRevision,
        grounded_extraction_required:false})});
    if(!res.ok) throw Error('HTTP_'+res.status);
    const data=await res.json(), points=Array.from(text), entities=[];
    for(const e of (data.entities??[]).slice(0,100)) {
      if(!Number.isSafeInteger(e.start)||!Number.isSafeInteger(e.end)||e.start<0||e.end<=e.start||e.end>points.length) continue;
      const mention=points.slice(e.start,e.end).join('');
      if(mention!==e.text) continue;
      const start=row.byteStart+Buffer.byteLength(points.slice(0,e.start).join(''));
      const end=start+Buffer.byteLength(mention);
      if(!bytes.subarray(start,end).equals(Buffer.from(mention))) throw Error('ENTITY_SPAN');
      entities.push({text:mention,label:e.label,extractor:e.source,startByte:start,endByte:end,
        spanSha256:sha(bytes.subarray(start,end)),canonicalEntityId:null});
    }
    results.push({candidateId:row.rowId,sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,
      workspaceRevision:row.workspaceRevision,entities,status:'PROPOSED'});
  } catch(e) { results.push({candidateId:row.rowId,status:'REFUSED',reason:e.message}); }
}
const report={schema:'atlas.wave35.entity-canary.v1',results,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-entity-canary-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({rows:results.length,mentions:results.reduce((n,r)=>n+(r.entities?.length??0),0),refused:results.filter(r=>r.status==='REFUSED').length}));
