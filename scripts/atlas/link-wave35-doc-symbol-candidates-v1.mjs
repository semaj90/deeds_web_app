import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const symbols=JSON.parse(readFileSync('.tmp/review/wave35-typescript-symbol-observations-v1.json','utf8'));
const source=readFileSync('.tmp/review/dspy-versioned-chunks-20261220-v2/chunks.ndjson','utf8').trim().split(/\r?\n/).map(JSON.parse);
const byName=new Map();
for(const file of symbols.results)for(const d of file.declarations){
  const key=d.name;if(!byName.has(key))byName.set(key,[]);byName.get(key).push({file,d});
}
const proposals=[];let mentions=0,unverifiedMentions=0;
for(const row of source){const c=row.chunk;
  for(const sig of c.api_signatures??[]){
    for(const match of sig.matchAll(/\bdspy\.([A-Za-z_][A-Za-z0-9_]*)\b/g)){
      const name=match[1];mentions++;
      const textOffset=c.text.indexOf(match[0]);
      if(textOffset<0){unverifiedMentions++;continue;}
      const relativeByteStart=Buffer.byteLength(c.text.slice(0,textOffset),'utf8');
      const relativeByteEnd=relativeByteStart+Buffer.byteLength(match[0],'utf8');
      for(const {file,d} of (byName.get(name)??[]).slice(0,10)){
        proposals.push({relation:'NAME_MATCH',status:'PROPOSAL_ONLY',doc:{chunkId:c.chunk_id,
          sourceUrl:c.source_url,sourceRevision:c.source_revision,chunkEvidenceRevision:c.chunk_evidence_revision,
          apiName:'dspy.'+name,signatureSha256:sha(sig),relativeByteStart,relativeByteEnd,
          mentionSha256:sha(match[0])},code:{candidateId:file.candidateId,sourceRef:file.sourceRef,
          sourceRevision:file.sourceRevision,workspaceRevision:file.workspaceRevision,byteStart:d.byteStart,
          byteEnd:d.byteEnd,declarationSha256:d.sha256,compilerName:d.name,canonicalSymbolId:null},
          evidence:'NAME_ONLY_CROSS_LANGUAGE',implementationVerified:false});
      }
    }
  }
}
const report={schema:'atlas.wave35.doc-symbol-candidates.v1',mentions,unverifiedMentions,proposals,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
const json=JSON.stringify(report,null,2)+'\n';writeFileSync('.tmp/review/wave35-doc-symbol-candidates-v1.json',json);
console.log(JSON.stringify({mentions,proposals:proposals.length,sha256:sha(json)}));
