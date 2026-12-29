// Offline WebGPU domain retrieval benchmark. No model, service or cache writes.
import {loadSpec,sha256,searchSections} from './webgpu-spec-index-v1.mjs';
import {buildBm25CorpusReferenceV1,scoreBm25QueryV1} from './sparse/lib/bm25-corpus-reference-v1.mjs';
import {rankedBinaryMetricsV1} from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const cases = [
 ['navigator.gpu','navigator-gpu','Browser entry point versus adapter selection'],
 ['GPURequestAdapterOptions adapter selection','adapter-selection','Request options versus the returned adapter'],
 ['GPUBufferUsage flags','buffer-usage','Usage bits versus mapping state'],
 ['createBuffer descriptor','buffer-creation','Allocation versus mapping'],
 ['mapAsync buffer mapping','buffer-mapping','CPU access versus buffer creation'],
 ['WGSL shader-f16','shader-f16','Optional half precision versus language extensions'],
 ['WGSLLanguageFeatures','gpuwgsllanguagefeatures','Language extensions versus device features'],
 ['GPUCompilationMessage shader module compilation information','shader-module-compilation-information','Compiler diagnostics versus runtime errors'],
 ['"timestamp-query"','timestamp-query','Enabling a feature versus using a query'],
 ['Timestamp Query GPUQuerySet','timestamp','Writing timestamps versus enabling the feature'],
 ['postgresql vacuum autovacuum',null,'Out of domain'],
 ['GPUBufferUnsupportedExampleV999',null,'Unrecognized API identifier']
];
const config={k1:1.2,b:0.75,headingWeight:0.25,bodyWeight:0.75,k:5};
const html='.tmp/atlas/w3c-webgpu/webgpu.html';
const sections=loadSpec(process.cwd(),html).filter(s=>s.role==='ranked'&&s.text);
const revision=sections[0].source_sha256;
const index=buildBm25CorpusReferenceV1(sections.map((s,ordinal)=>{
 const text=s.heading+' '+s.text, sourceBytes=Buffer.from(text);
 return {candidateId:s.title_id,ordinal,sourceRef:s.source_url,sourceRevision:sha256(sourceBytes),
 workspaceRevision:revision,sourceBytes,text,byteStart:0,byteEnd:sourceBytes.length,contentSha256:sha256(sourceBytes).slice(7)};
}),config);
const obo=readFileSync('.okf/ontologies/atlas-domain-and-language-terms-v1.obo','utf8');
const label=obo.match(/^id: ATLASDOM:gpu\r?\nname: ([^\r\n]+)/m)?.[1];
if(!label) throw Error('DOMAIN_UNKNOWN');
const sql="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT current_database(),current_user,current_schema(),current_setting('search_path'),current_setting('transaction_read_only'); SELECT json_build_object('url',p.url,'fetcher',p.fetcher,'parser',p.parser_revision,'pageHash',p.content_hash,'revision',c.evidence_revision,'id',c.chunk_id,'anchor',c.section_anchor,'text',c.text,'checksum',c.chunk_checksum,'embedded',c.content_embedding IS NOT NULL,'point',c.qdrant_point_id) FROM public.atlas_external_doc_pages p JOIN public.atlas_external_doc_chunks c ON c.page_id=p.id WHERE p.url LIKE 'https://www.w3.org/TR/webgpu/%' ORDER BY c.ordinal; ROLLBACK;";
const profile=execFileSync('docker',['exec','legal-ai-postgres','psql','-X','-U','legal_admin','-d','legal_ai_db','-At','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8',maxBuffer:16e6}).trim().split(/\r?\n/);
if(profile[1]!=='legal_ai_db|legal_admin|public|"$user", public|on'||profile.at(-1)!=='ROLLBACK')throw Error('PROFILE');
const chunks=profile.slice(2,-1).map(JSON.parse);
const terms=q=>q.match(/[\w.-]+/g)??[];
function rank(query){
 const scores=scoreBm25QueryV1(index,query).scores;
 const max=scores[0]?.score;
 if(!max)return [];
 const words=[...new Set(terms(query))];
 return scores.filter(r=>r.score>0).map(r=>{
  const s=sections[r.ordinal];
  const heading=terms(s.heading.toLowerCase());
  const coverage=words.filter(w=>heading.includes(w.toLowerCase())).length/words.length;
  const exact=words.some(w=>/[a-z][A-Z]|^GPU|^WGSL/.test(w)&&!terms(s.heading+' '+s.text).includes(w));
  return {candidateId:s.title_id,ordinal:r.ordinal,score:100*(config.bodyWeight*r.score/max+config.headingWeight*coverage),bm25:r.score,coverage,exact};
 }).filter(r=>!r.exact).sort((a,b)=>b.score-a.score||a.ordinal-b.ordinal).slice(0,config.k);
}
function verify(c,s){
 const b=Buffer.from(s.text);
 if(c.url!==s.source_url||c.sourceRevision!==revision||c.sectionRevision!==sha256(b)||c.startByte<0||
 !Number.isSafeInteger(c.startByte)||!Number.isSafeInteger(c.endByte)||c.endByte>b.length||c.endByte<=c.startByte||
 !b.subarray(c.startByte,c.endByte).equals(Buffer.from(c.quote)))throw Error('INVALID_CITATION');
}
function cite(s,query){
 const key=terms(query).sort((a,b)=>b.length-a.length).find(w=>s.text.includes(w));
 const at=Math.max(0,key?s.text.indexOf(key)-65:0);
 const start=at>0&&/[\uDC00-\uDFFF]/.test(s.text[at])?at-1:at;
 const quote=Array.from(s.text.slice(start)).slice(0,180).join('');
 const startByte=Buffer.byteLength(s.text.slice(0,start));
 const c={url:s.source_url,sourceRevision:revision,sectionRevision:s.text_sha256,coordinateSpace:'NORMALIZED_SECTION_UTF8',startByte,endByte:startByte+Buffer.byteLength(quote),quote};
 verify(c,s);
 const pg=chunks.filter(x=>x.pageHash===revision.slice(7)&&x.text.includes(quote));
 return {...c,pgMatches:pg.map(x=>({id:x.id,revision:x.revision,checksum:x.checksum,embedded:x.embedded,point:x.point,byteStart:Buffer.byteLength(x.text.slice(0,x.text.indexOf(quote)))}))};
}
const rows=cases.map(([query,anchor,nuance])=>{
 const expected=sections.find(s=>s.anchor===anchor);
 if(anchor&&!expected)throw Error(anchor);
 const truth=new Set(expected?[expected.title_id]:[]);
 const baseline=searchSections(sections,terms(query),{limit:5}).ranked.map(x=>({candidateId:x.section.title_id}));
 const ranked=rank(query);
 return {query,nuance,expectedAnchor:anchor,reviewStatus:'PENDING',reviewer:null,trainingEligible:false,
 baseline:rankedBinaryMetricsV1(baseline,truth,5),metrics:rankedBinaryMetricsV1(ranked,truth,5),baselineAbstained:!baseline.length,
 candidates:ranked.map(({candidateId,score,bm25,coverage,ordinal})=>({candidateId,ordinal,score,bm25,coverage,
 heading:sections[ordinal].heading,citation: cite(sections[ordinal],query)}))};
});
const example=rows[0].candidates[0];
let refused=false;
try{verify({...example.citation,quote:'fabricated'},sections[example.ordinal])}catch(e){refused=e.message==='INVALID_CITATION'}
if(!refused)throw Error('TAMPER_ACCEPTED');
const output='.tmp/review/webgpu-domain-'+Date.now();
mkdirSync(output);
const files={};
function save(name,data){writeFileSync(output+'/'+name,data,{flag:'wx'});files[name]=sha256(data)}
save('review.ndjson',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
const {chromium}=createRequire(resolve('sveltekit-frontend/package.json'))('playwright');
const browser=await chromium.launch({args:['--disable-gpu']});
try{
 const page=await browser.newPage({viewport:{width:1240,height:760},javaScriptEnabled:false,serviceWorkers:'block'});
 const url=pathToFileURL(resolve(html)).href;
 await page.route('**/*',route=>route.request().url()===url?route.continue():route.abort());
 await page.goto(url,{waitUntil:'domcontentloaded'});
 for(const r of rows){
  const hit=r.candidates[0];
  if(!hit)continue;
  const anchor=sections[hit.ordinal].anchor;
  if(files[anchor+'.png'])continue;
  const locator=page.locator('#'+anchor).first();
  await locator.evaluate(el=>el.scrollIntoView({block:'start'}));
  save(anchor+'.png',await page.screenshot());
 }
}finally{await browser.close()}
if(sha256(readFileSync(html))!==revision)throw Error('SNAPSHOT_CHANGED');
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const cards=rows.map((r,i)=>{
 const hit=r.candidates[0];
 const image=hit?sections[hit.ordinal].anchor+'.png':null;
 const choices=r.candidates.map(h=>`<option value="${escape(h.candidateId)}">${escape(h.heading)}</option>`).join('');
 const refs=r.candidates.map(h=>`<details><summary>${escape(h.heading)} · ${h.score.toFixed(1)}</summary>
 <blockquote>${escape(h.citation.quote)}</blockquote><a href="${escape(h.citation.url)}">W3C source</a>
 · ${h.citation.pgMatches.length} matching PostgreSQL chunks · normalized bytes ${h.citation.startByte}–${h.citation.endByte}</details>`).join('');
 return `<article><h2>${i+1}. ${escape(r.query)}</h2><p>${escape(r.nuance)}</p>
 ${image?`<a href="${escape(image)}"><img alt="Archived W3C section" src="${escape(image)}"></a>`:'<p>Ranker abstained</p>'}
 ${refs}<label>Best evidence <select><option value="">Pending</option>${choices}<option value="NONE">No suitable evidence</option></select></label>
 <input placeholder="Why this section fits or fails" aria-label="Review note"></article>`;
}).join('');
save('review.html',`<!doctype html><meta charset="utf-8"><title>WebGPU evidence review</title>
<style>body{max-width:880px;margin:auto;padding:32px;background:#f0f5f6;color:#142f3e;font:16px/1.5 system-ui}article{padding:24px;background:white;margin:24px 0;border-radius:12px}img{width:100%;height:200px;object-fit:cover;object-position:top;border:1px solid #ddd}summary{cursor:pointer;color:#006761;padding:6px}select,input,button{padding:10px;margin:8px;max-width:90%}button{background:#064d50;color:white;border:none;cursor:pointer}footer{position:sticky;bottom:0;background:#f0f5f6;padding:10px}</style>
<h1>WebGPU evidence review</h1>Archived W3C snapshot · ${escape(sections[0].document_date)} · Scores rank sections within each query. Open a heading to inspect its saved quote. Click an image for the full capture.
${cards}<footer><button>Download review draft</button>Local only · No training approval</footer>
<script>document.querySelector('button').onclick=()=>{
 const draft=Array.from(document.querySelectorAll('article'),(a,ordinal)=>({ordinal,selected:a.querySelector('select').value||null,note:a.querySelector('input').value}));
 const link=document.createElement('a');link.download='webgpu-review-draft.json';
 link.href=URL.createObjectURL(new Blob([JSON.stringify({authority:'PROPOSAL_ONLY',dataset:'${files['review.ndjson']}',draft},null,2)]));link.click()
}</script>`);
const positives=rows.filter(r=>r.expectedAnchor);
const summary=field=>Object.fromEntries(['recall','ndcg','reciprocalRank'].map(k=>[k,positives.reduce((sum,r)=>sum+r[field][k],0)/positives.length]));
const report={status:'PROPOSAL_ONLY',canonicalAuthority:false,trainingEligible:false,productionAdmission:false,
 head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),script:sha256(readFileSync(new URL(import.meta.url))),
 html,revision,documentDate:sections[0].document_date,scope:'Single W3C snapshot, known-item probes, no held-out labels. BM25 workspace field scoped to snapshot digest.',
 config,domain:{id:'ATLASDOM:gpu',label,ontologyRevision:sha256(obo)},sections:sections.length,
 ordinalDigest:index.candidateOrdinalMapChecksum,pgProfile:profile[1],pgChunks:chunks.length,embedded:chunks.filter(x=>x.embedded).length,
 citationsWithPgText:rows.flatMap(r=>r.candidates).filter(h=>h.citation.pgMatches.length).length,
 denseScore:null,denseReason:'Unverified EG2 model and Turbo8 projection identity',tamperRefused:refused,
 knownItems:positives.length,baseline:summary('baseline'),ranker:summary('metrics'),negativeAbstentions:rows.filter(r=>!r.expectedAnchor&&!r.candidates.length).length,files};
save('manifest.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({output,...report,files:undefined,manifest:files['manifest.json']}));
