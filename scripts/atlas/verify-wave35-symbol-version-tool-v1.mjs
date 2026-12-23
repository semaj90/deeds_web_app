import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-symbol-align-live-versions-v1.json');
const d=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
const historical=JSON.parse(readFileSync('.tmp/review/wave35-aligned-version-join-historical-v1.json'));
const bytes=readFileSync(d.sourceRef);
if('sha256:'+sha(bytes)!==d.sourceRevision||d.admitted||d.writesPerformed) throw Error('SOURCE');
const verified=[];
for(const v of d.versionEvidence) {
 if(sha(bytes.subarray(v.startByte,v.endByte))!==v.declarationSha256) throw Error('SPAN');
 if(v.state!=='EXACT_HISTORICAL_VERSION') continue;
 const matches=historical.matches.filter(m=>m.candidate.file===d.sourceRef&&m.candidate.name===v.name&&
  m.candidate.start===v.startByte&&m.candidate.end===v.endByte&&m.candidate.sha256===v.declarationSha256&&
  v.matches.some(x=>x.symbolVersionId===m.registry.symbol_version_id&&x.stableSymbolId===m.registry.stable_symbol_id&&
  x.workspaceRevision===m.registry.workspace_revision));
 if(matches.length!==1||v.workspaceAdmitted) throw Error('HISTORICAL_JOIN');
 verified.push({name:v.name,symbolVersionId:matches[0].registry.symbol_version_id,workspaceRevision:matches[0].registry.workspace_revision});
}
const receipt={schema:'atlas.wave35.symbol-version-tool-readback.v1',inputSha256:sha(raw),verified,
 canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-symbol-version-tool-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({verified:verified.length}));
