import {readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const root=realpathSync('.'), corpus=JSON.parse(readFileSync('.tmp/review/wave35-structural-corpus-v1.json','utf8'));
const rows=new Map(corpus.rows.map(r=>[r.rowId,r]));
const symbolsBytes=readFileSync('.tmp/review/wave35-typescript-symbol-observations-v1.json');
const symbols=JSON.parse(symbolsBytes), entities=JSON.parse(readFileSync('.tmp/review/wave35-entity-canary-v1.json','utf8'));
let declarations=0, mentions=0;
function source(r){const c=rows.get(r.candidateId);if(!c||c.sourceRef!==r.sourceRef||c.sourceRevision!==r.sourceRevision||
  c.workspaceRevision!==r.workspaceRevision) throw Error('IDENTITY');
  const path=realpathSync(resolve(root,c.sourceRef)), rel=relative(root,path);
  if(rel.startsWith('..')||isAbsolute(rel)) throw Error('SCOPE');
  const b=readFileSync(path);if('sha256:'+sha(b)!==c.sourceRevision)throw Error('SOURCE_DRIFT');return b;}
for(const r of symbols.results){const b=source(r);for(const d of r.declarations){
  if(d.byteStart<0||d.byteEnd>b.length||d.byteEnd<=d.byteStart||sha(b.subarray(d.byteStart,d.byteEnd))!==d.sha256)throw Error('SYMBOL_SPAN');
  new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(d.byteStart,d.byteEnd)); declarations++;}}
for(const r of entities.results.filter(r=>r.status==='PROPOSED')){const b=source(r);for(const e of r.entities){
  if(!b.subarray(e.startByte,e.endByte).equals(Buffer.from(e.text))||sha(b.subarray(e.startByte,e.endByte))!==e.spanSha256)throw Error('ENTITY_SPAN');
  mentions++;}}
const report={schema:'atlas.wave35.symbol-entity-readback.v1',status:'PASS',scope:'PROPOSAL_SOURCE_SPANS_ONLY',
  symbolFiles:symbols.results.length,declarations,entityFiles:entities.results.length,mentions,
  symbolArtifactSha256:sha(symbolsBytes),canonicalSymbolBindings:0,canonicalEntityBindings:0,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-symbol-entity-readback-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
