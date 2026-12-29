import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {sha256} from './webgpu-spec-index-v1.mjs';
import {buildBm25CorpusReferenceV1,scoreBm25QueryV1} from './sparse/lib/bm25-corpus-reference-v1.mjs';
import {rankedBinaryMetricsV1} from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import {fuseRRF} from './lib/phase89-rrf.mjs';

import {OntologyLinkedTupleV1Schema,buildOntologyLinkedTupleId} from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';
const out=process.argv[2];
const replay='scripts/docs-atlas/evaluate-ldr-captures-v1.py';
execFileSync('py',['-3.13',replay],{stdio:'inherit'});
const read=(name:string)=>JSON.parse(readFileSync(out+'/'+name,'utf8'));
const save=(name:string,data:unknown)=>writeFileSync(out+'/'+name,JSON.stringify(data,null,2),{flag:'wx'});
const rows=["63c2fbd5-49da-4c88-a238-e61cac106200","7cd3c326-d268-4ead-bab5-4687ad692ca3"].flatMap(id=>{
 const file='docs/.okf/ldr/derived/'+id+'/chunks.jsonl';
 const raw=readFileSync(file);
 const checksum=sha256(raw);
 return raw.toString().trim().split('\n').map((s,i)=>({...JSON.parse(s),origin:{file,line:i+1,checksum}}));
});
const gates={authority:'PROPOSAL_ONLY',canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
const snapshot=sha256(JSON.stringify(rows.map(({chunk:c})=>[c.chunk_id,c.chunk_checksum,c.source_revision])));
const obs=read('observations.json');
if(obs.length!==rows.length)throw Error('COUNT');
const tuples=[],proposals=[];
const groups=new Map<string,string[]>();
for(const [i,{chunk:c,page}] of rows.entries()){
 const x=obs[i],o=x.lookup,id=c.chunk_id,ref=c.source_url;
 if(id!==x.id||sha256(c.text)!==x.sourceRevision)throw Error('BINDING');
 const aliases=groups.get(c.chunk_checksum)??[];
 aliases.push(id);groups.set(c.chunk_checksum,aliases);
 const rev='sha256:'+c.document_checksum;
 let tupleId=null;
 if(o?.label&&o.ontologyRevision&&o.status==='PROPOSAL_ONLY'&&x.admission.status==='ADMITTED'){
  const term=o.entityId;
  tupleId=buildOntologyLinkedTupleId([id,ref,rev,String(c.start_byte),String(c.end_byte),term,o.ontologyRevision,x.producer]);
  const tuple=OntologyLinkedTupleV1Schema.parse({
   tupleId,schemaVersion:'ontology-linked-tuple.v1',sourceRef:ref,surfaceText:c.text,label:'HAS_DOMAIN',
   labelKind:'ontology',labelSource:'semantic_tagger',ontologyIds:[term],conceptIds:[term],
   participants:[{entityId:id,entityKind:'source_ref',role:'source'},{entityId:term,entityKind:'concept',role:'context'}],
   evidenceRefs:[c.source_revision,x.sourceRevision],evidenceSpan:{sourceRef:ref,start:c.start_byte,end:c.end_byte},
   confidence:x.admission.confidence??0,evidenceState:'GATED',lifecycle:'OBSERVED',
   provenance:{sourceTables:[],labelerVersion:null,taggerVersion:null,ontologyVersion:o.ontologyRevision,
    nlpVersion:x.producer,sourceRevision:rev,workspaceRevision:null,evidenceSpanChecksum:x.sourceRevision,
    ontologyRevision:o.ontologyRevision,producerId:'ldr-domain-classification',producerRevision:x.producer}
  });
  tuples.push({tuple,...gates});
 }
 proposals.push({id,tupleId,domain:x.domain,sourceRef:ref,capture:page.captureFetcher,sourceRevision:c.source_revision,
  sourceId:c.source_id,origin:rows[i].origin,retrievedAt:page.capturedAt,title:page.title,
  normalizedRevision:rev,startByte:c.start_byte,endByte:c.end_byte,chunkChecksum:c.chunk_checksum,ordinal:c.ordinal,
  heading:c.heading_path,proposedPointId:sha256(id).slice(7,39),evidenceRevision:c.chunk_evidence_revision});
}
if(new Set(tuples.map(t=>t.tuple.tupleId)).size!==tuples.length)throw Error('DUPLICATE_TUPLE');
console.log('tuples',tuples.length);
const duplicates=[...groups.values()].filter(g=>g.length>1);
const excluded=duplicates.filter(g=>new Set(g.map(id=>rows.find(r=>r.chunk.chunk_id===id).chunk.source_id)).size>1).flat();
const allDocs=[...new Map(rows.map(r=>[r.chunk.chunk_checksum,r.chunk] as const)).values()];
const docs=allDocs.filter(c=>!excluded.includes(c.chunk_id));
const shingles=docs.map(c=>{
 const words=c.text.toLowerCase().match(/[\p{L}\d_]+/gu)??[];
 return new Set(words.slice(4).map((_,i)=>words.slice(i,i+5).join(' ')));
});
const near=[];
for(let i=0;i<docs.length;i++)for(let j=0;j<i;j++){
 const a=shingles[i],b=shingles[j];
 if(Math.min(a.size,b.size)<16||Math.min(a.size,b.size)<0.85*Math.max(a.size,b.size))continue;
 let common=0;
 for(const key of a)if(b.has(key))common++;
 const jaccard=common/(a.size+b.size-common);
 if(jaccard>=0.85)near.push({left:docs[i].chunk_id,right:docs[j].chunk_id,jaccard});
}
const byId=new Map(docs.map(c=>[c.chunk_id,c]));
const corpus=buildBm25CorpusReferenceV1(docs.map((c,ordinal)=>({
 candidateId:c.chunk_id,ordinal,sourceRef:c.source_url,sourceRevision:sha256(c.text),workspaceRevision:snapshot,
 sourceBytes:Buffer.from(c.text),text:c.text,byteStart:0,byteEnd:Buffer.byteLength(c.text),contentSha256:c.chunk_checksum
})));
const data=read('scores.json');
const {queries,scores,pins,inputs,model,tokenizer}=data;
if(data.docs.length!==allDocs.length||scores.length!==queries.length||inputs.length!==queries.length+allDocs.length)throw Error('SCORE_SHAPE');
for(const [j,c] of allDocs.entries()){
 const d=data.docs[j],text=Buffer.from(c.text).subarray(0,d.bytes).toString();
 if(c.chunk_checksum!==d.hash||inputs[queries.length+j]!==sha256('title: none | text: '+text))throw Error('INPUT_DRIFT');
}
const selections=[],evaluation=[];
for(const [i,[target,query]] of queries.entries()){
 if(inputs[i]!==sha256('task: search result | query: '+query)||scores[i].length!==allDocs.length||scores[i].some((n:number)=>!Number.isFinite(n)||Math.abs(n)>1.00001))throw Error('BAD_SCORE');
 const bm25=scoreBm25QueryV1(corpus,query).scores.filter(r=>r.score>0);
 const eg2=docs.map(c=>({candidateId:c.chunk_id,score:scores[i][allDocs.indexOf(c)]})).sort((a,b)=>b.score-a.score);
 const hybrid=fuseRRF([bm25,eg2],null,r=>r.candidateId);
 const lanes:Record<string,{sources:unknown[];top5:string[];[key:string]:any}>={};
 for(const [name,rank] of Object.entries({bm25,eg2,hybrid})){
  const sources=[...new Set(rank.map(r=>byId.get(r.candidateId).source_id))].map(candidateId=>({candidateId}));
  const positives=new Set(['ldr:'+target]);
  lanes[name]={sources,top5:rank.slice(0,5).map(r=>r.candidateId),
   hit1:rankedBinaryMetricsV1(sources,positives,1).recall,...rankedBinaryMetricsV1(sources,positives,3)};
 }
 evaluation.push({query,target,lanes});
 const selected=hybrid.filter(r=>!data.docs[allDocs.indexOf(byId.get(r.candidateId))].shortened).slice(0,3).map(r=>r.candidateId);
 if(!selected.length)throw Error('NO_COMPLETE_INPUT');
 selections.push({...gates,query,snapshot,selected,reviewRequired:true,tokenQualification:'NOT_PROVEN',
  evidence:selected.map(id=>{
   const p=proposals.find(p=>p.id===id);
   return {...p,conceptIds:tuples.find(t=>t.tuple.tupleId===p.tupleId)?.tuple.conceptIds??[]};
  }),ranking:'offline BM25 + EG2 RRF'});
}
const summary:Record<string,unknown>={};
for(const name of ['bm25','eg2','hybrid'])summary[name]=Object.fromEntries(['hit1','recall','ndcg','reciprocalRank'].map(key=>[key,evaluation.reduce((n,e)=>n+e.lanes[name][key],0)/queries.length]));
console.log(summary);
save('evaluation.json',{...gates,snapshot,duplicates,excluded,near,ranked:docs.length,summary,evaluation,scope:'Source proxy @3, 4 sources, 8 unreviewed queries. Local sample digest is not workspace authority.'});
save('tuples.json',tuples);
save('upserts.json',{...gates,snapshot,execute:false,postgres:{owner:'admitExternalDocPage',tables:['atlas_external_doc_pages','atlas_external_doc_chunks'],conflict:'evidence_revision',blocked:['versioned page and chunk evidence revisions','independent review','EG2 storage mapping']},
 qdrant:{collection:null,observed:'external_programming_docs_768 unnamed cosine 768',required:'content',blocked:['canonical PG readback','approved representation and named vector target','full input embedding and point reconciliation']},
 proposedPointRecipe:'atlas_external_docs.qdrant_points first 32 hex of SHA256(chunk_id)',model,pins,tokenizer,rows:proposals.map(p=>{
 const j=data.docs.findIndex(d=>d.hash===p.chunkChecksum);
 return {...p,disposition:excluded.includes(p.id)?'EXCLUDE_SHARED_TEXT':'REVIEW_REQUIRED',benchmarkOnly:{input:inputs[queries.length+j],shortened:data.docs[j].shortened}};
 })});
save('selections.json',selections);
execFileSync('py',['-3.13',replay,out],{stdio:'inherit'});
