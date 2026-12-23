import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync(process.cwd());
const read = p => readFileSync(p);
const json = p => JSON.parse(read(p).toString('utf8').replace(/^\uFEFF/, ''));
const lines = p => read(p).toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
const base = '.tmp/review/wave48-postgresql-local-index-v1';
const codeFile = '.tmp/review/wave48-multilingual-signatures-v1.json';
const pdfFile = `${base}/structural-chunk-proposals-v1.ndjson`;
const pageFile = `${base}/pages.ndjson`;
const reviewFile = '.tmp/review/wave48-disjoint-review-v1.jsonl';
const signatures = json(codeFile).results;
const review = new Map(lines(reviewFile).map(r=>[r.taskKey+'\0'+r.sourceRef+'\0'+r.declarationSha256,r]));
const pages = new Map(lines(pageFile).map(p=>[p.page,Buffer.from(p.text)]));
const pdfSha = sha(read('docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf'));
if (pdfSha !== json(`${base}/receipt.json`).sourceSha256) throw Error('PDF_DRIFT');
const candidates = new Map();
const add = row => {
  const identity = sha(JSON.stringify([row.sourceRef,row.sourceRevision,row.coordinateSpace,row.startByte,row.endByte,row.contentSha256]));
  if (!candidates.has(identity)) candidates.set(identity,{...row, candidateId:identity});
};
let rejectedCode = 0;
for (const s of signatures) {
  let bytes;
  try {
    const resolved = realpathSync(path.resolve(root,s.sourceRef));
    if (!resolved.startsWith(root+path.sep)) throw Error('SCOPE');
    bytes = read(resolved);
  } catch { rejectedCode++; continue; }
  const span = bytes.subarray(s.byteStart,s.byteEnd);
  if (`sha256:${sha(bytes)}` !== s.sourceRevision || sha(span) !== s.declarationSha256 ||
      s.byteStart < 0 || s.byteEnd > bytes.length || s.byteStart >= s.byteEnd) { rejectedCode++; continue; }
  const r = review.get(s.taskKey+'\0'+s.sourceRef+'\0'+s.declarationSha256);
  if (!r) { rejectedCode++; continue; }
  add({sourceRef:s.sourceRef,sourceRevision:s.sourceRevision,sourceGroup:r.sourceGroup,
    splitGroup:r.sourceGroup,coordinateSpace:'SOURCE_UTF8_BYTES',startByte:s.byteStart,endByte:s.byteEnd,
    contentSha256:sha(span),text:span.toString('utf8'),language:s.parser, symbolName:s.name,
    signature:s.signature,stableSymbolId:null,symbolVersionId:null,treeNodeId:null,domainClass:null,
    concepts:[],entities:[],ontologyRevision:null,parser:s.parser,authority:'SOURCE_BOUND_PROPOSAL'});
}
for (const c of lines(pdfFile)) {
  const page = pages.get(c.page), span = page?.subarray(c.startByte,c.endByte);
  if (!page || sha(page) !== c.pageSha256 || c.sourceSha256 !== pdfSha || !span ||
      sha(span) !== c.contentSha256 || !span.equals(Buffer.from(c.text))) throw Error('PDF_SPAN_DRIFT');
  add({sourceRef:'docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf',sourceRevision:'sha256:'+pdfSha,
    sourceGroup:'pdf:'+pdfSha,splitGroup:'pdf:'+pdfSha,coordinateSpace:'PDF_PAGE_TEXT_UTF8_BYTES',page:c.page,
    startByte:c.startByte,endByte:c.endByte,contentSha256:c.contentSha256,text:c.text,language:'en',
    symbolName:null,signature:null,stableSymbolId:null,symbolVersionId:null,treeNodeId:null,domainClass:null,
    concepts:[],entities:[],ontologyRevision:null,parser:'pdf-text-sql-cst',sqlCst:c.sqlCst,authority:'SOURCE_BOUND_PROPOSAL'});
}
// Cap the single PDF family so code declarations remain represented.
const all = [...candidates.values()];
if (process.argv.includes('--pool')) {
  const body=all.map(r=>JSON.stringify(r)).join('\n')+'\n';
  writeFileSync('.tmp/review/wave48-structural-pool-v1.ndjson',body,{flag:'wx'});
  console.log(JSON.stringify({pool:all.length,sha256:sha(body)}));
  process.exit(0);
}
const qualification=json('.tmp/review/wave48-token-qualification-v2.json');
if (qualification.inputSha256!==sha(read('.tmp/review/wave48-structural-pool-v1.ndjson'))) throw Error('TOKEN_QUALIFICATION_DRIFT');
const qualified=all.filter(r=>Number.isSafeInteger(qualification.counts[r.candidateId]) && qualification.counts[r.candidateId]<=512);
const order = a => sha('selection-v1:'+a.candidateId);
const ordered = qualified.sort((a,b)=>order(a).localeCompare(order(b)));
const code = ordered.filter(r=>r.coordinateSpace==='SOURCE_UTF8_BYTES');
const pdf = ordered.filter(r=>r.coordinateSpace==='PDF_PAGE_TEXT_UTF8_BYTES');
const selected = [...code.slice(0,2048), ...pdf.slice(0,Math.max(0,2048-code.length))]
  .sort((a,b)=>order(a).localeCompare(order(b)));
if (selected.length !== 2048) throw Error('INSUFFICIENT_SOURCE_SPANS');
// Keep a source file and its revisions together. The prior review group also
// joins identical declarations across files, so union both identities.
const parent = new Map();
function find(k) { if (!parent.has(k)) parent.set(k,k); let p=parent.get(k); if(p!==k) parent.set(k,p=find(p)); return p; }
function join(a,b) { a=find(a); b=find(b); if(a!==b) parent.set(a<b?b:a,a<b?a:b); }
const family = r => r.coordinateSpace==='PDF_PAGE_TEXT_UTF8_BYTES' ? r.sourceGroup :
  'family:'+r.sourceRef.split('/').slice(0,r.sourceRef.startsWith('sveltekit-frontend/')?4:2).join('/');
for (const r of selected) join(family(r),'duplicate:'+r.sourceGroup);
const groups = new Map();
for (const r of selected) {const k=find(family(r)); groups.set(k,(groups.get(k)??0)+1);}
const counts={train:0,validation:0,holdout:0}, assignments=new Map();
for (const [group,size] of [...groups].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]))) {
  const split=Object.keys(counts).sort((a,b)=>counts[a]/({train:70,validation:15,holdout:15}[a])-counts[b]/({train:70,validation:15,holdout:15}[b]) || a.localeCompare(b))[0];
  assignments.set(group,split); counts[split]+=size;
}
const rows = selected.map((r,ordinal)=>({...r,ordinal,splitGroup:find(family(r)),split:assignments.get(find(family(r))),trainingEligible:false}));
const ordinalMapSha256 = sha(JSON.stringify(rows.map(r=>r.candidateId)));
const payload = rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
const manifest = {schema:'atlas.frozen-structural-corpus-proposal.v1',rows:rows.length,
  inputSha256:Object.fromEntries([codeFile,pdfFile,pageFile,reviewFile].map(p=>[p,sha(read(p))])),
  payloadSha256:sha(payload),ordinalMapSha256,ordinalEpoch:'sha256:'+ordinalMapSha256,
  splitCounts:Object.fromEntries(['train','validation','holdout'].map(s=>[s,rows.filter(r=>r.split===s).length])),
  sourceGroups:new Set(rows.map(r=>r.splitGroup)).size,rejectedCode,
  missingCanonicalBindings:rows.filter(r=>!r.stableSymbolId).length,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
const out = '.tmp/review/wave48-frozen-structural-v3';
writeFileSync(out+'.ndjson',payload,{flag:'wx'});
writeFileSync(out+'.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:rows.length,splitCounts:manifest.splitCounts,rejectedCode}));
