import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
const root='.tmp/review/', sha=b=>createHash('sha256').update(b).digest('hex');
const corpusRaw=readFileSync(root+'wave35-structural-corpus-v1.json'), corpus=JSON.parse(corpusRaw);
const proposalRaw=readFileSync(root+'wave35-split-proposal-v1.json'), proposal=JSON.parse(proposalRaw);
if (proposal.inputSha256!==sha(corpusRaw) || proposal.assignmentSha256!==sha(JSON.stringify(proposal.assignments))) throw Error('INPUT_BINDING');
const assignments=new Map(proposal.assignments.map(a=>[a.canonicalId,a.split]));
const base=realpathSync('.'), documents=[];
for (const r of corpus.rows) {
  const path=realpathSync(resolve(base,r.sourceRef)), rel=relative(base,path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes=readFileSync(path), span=bytes.subarray(r.byteStart,r.byteEnd);
  if ('sha256:'+sha(bytes)!==r.sourceRevision || sha(span)!==r.contentSha256) throw Error('SOURCE_DRIFT');
  const words=new TextDecoder('utf-8',{fatal:true}).decode(span).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu)??[];
  const shingles=new Set();
  for(let i=0;i+4<words.length;i++) shingles.add(words.slice(i,i+5).join(' '));
  documents.push({id:r.canonicalId,split:assignments.get(r.canonicalId),shingles});
}
// Inverted postings limit comparisons to documents sharing at least one five-word shingle.
const postings=new Map();
for (const [i,d] of documents.entries()) for(const s of d.shingles) {
  const list=postings.get(s)??[]; list.push(i); postings.set(s,list);
}
const overlap=new Map();
for(const list of postings.values()) for(let a=0;a<list.length;a++) for(let b=a+1;b<list.length;b++) {
  const i=list[a],j=list[b];
  const key=i+':'+j; overlap.set(key,(overlap.get(key)??0)+1);
}
const matches=[];
for(const [key,shared] of overlap) {
  const [i,j]=key.split(':').map(Number), a=documents[i],b=documents[j];
  const jaccard=shared/(a.shingles.size+b.shingles.size-shared);
  if(shared>=10 && jaccard>=0.8) matches.push({a:a.id,b:b.id,jaccard,shared,crossSplit:a.split!==b.split});
}
const report={schema:'atlas.wave35.cross-split-shingles.v1',corpusSha256:sha(corpusRaw),
  proposalSha256:sha(proposalRaw),rows:documents.length,comparedPairs:overlap.size,
  recipe:'nfkc-lowercase-word-5-shingle-jaccard-v1',threshold:0.8,minimumShared:10,
  matches,semanticEquivalenceProven:false,trainingEligible:false,productionAdmission:false};
writeFileSync(root+'wave35-cross-split-shingles-v2.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,matches:matches.length}));
