import {readFileSync,writeFileSync,createWriteStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {basename} from 'node:path';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync('.tmp/review/'+p);
const corpus=JSON.parse(read('wave35-structural-corpus-v1.json'));
const raw=read('wave35-frozen-structural-features-v2.ndjson');
const receipt=JSON.parse(read('wave35-frozen-structural-features-v2-receipt.json'));
if(sha(raw)!==receipt.ndjsonSha256||sha(JSON.stringify(corpus.rows))!==corpus.rowsSha256)throw Error('INPUT_CHECKSUM');
const features=raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const symbols=JSON.parse(read('wave35-typescript-symbol-observations-v1.json'));
const entities=JSON.parse(read('wave35-entity-canary-v1.json'));
const symbolById=new Map(symbols.results.map(r=>[r.candidateId,r]));
const entityById=new Map(entities.results.map(r=>[r.candidateId,r]));
if(features.length!==corpus.rows.length)throw Error('ROW_COUNT');
const stream=createWriteStream('.tmp/review/wave35-linked-feature-candidates-v1.ndjson');
const digest=createHash('sha256'),counts={rows:0,compilerDeclarations:0,entityMentions:0,domainCandidates:0,relationObservations:0};
for(let i=0;i<features.length;i++){
  const r=features[i],c=corpus.rows[i];
  if(r.candidateId!==c.rowId||r.sourceRevision!==c.sourceRevision||r.workspaceRevision!==c.workspaceRevision)throw Error('ORDINAL_BINDING');
  const s=symbolById.get(r.candidateId),e=entityById.get(r.candidateId);
  for(const item of [s,e])if(item&&(item.sourceRef!==r.sourceRef||item.sourceRevision!==r.sourceRevision||
    item.workspaceRevision!==r.workspaceRevision))throw Error('PROPOSAL_BINDING');
  const heading=r.sections[0]?.headingPath?.at(-1);
  const output={...r,title:heading??basename(r.sourceRef),titleSource:heading?'MARKDOWN_HEADING':'FILE_NAME',
    compilerDeclarations:s?.declarations??[],entityMentions:e?.status==='PROPOSED'?e.entities:[],
    entityExtractionStatus:e?.status??'NOT_RUN',symbolResolution:'UNBOUND',graphAdmission:false};
  const line=JSON.stringify(output)+'\n';digest.update(line);if(!stream.write(line))await once(stream,'drain');
  counts.rows++;counts.compilerDeclarations+=output.compilerDeclarations.length;counts.entityMentions+=output.entityMentions.length;
  counts.domainCandidates+=Number(Boolean(r.domain));counts.relationObservations+=r.relations.length;
}
stream.end();await once(stream,'finish');
const result={schema:'atlas.wave35.linked-feature-candidates.v1',counts,sha256:digest.digest('hex'),
  inputStructuralSha256:sha(raw),symbolArtifactSha256:sha(read('wave35-typescript-symbol-observations-v1.json')),
  entityArtifactSha256:sha(read('wave35-entity-canary-v1.json')),canonicalAuthority:false,productionAdmission:false,
  trainingEligible:false,notes:['Feature bit 12 only is static; query-dependent scores remain unbound',
    'No canonical symbol IDs or ontology edges have been promoted']};
writeFileSync('.tmp/review/wave35-linked-feature-candidates-v1-receipt.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
