import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
const sha = b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const p=JSON.parse(raw), root=realpathSync(process.cwd());
if(p.rows.length!==2048 || sha(JSON.stringify(p.rows))!==p.rowsSha256) throw Error('CORPUS_CHECKSUM');
const ids=new Set(), paths=new Map(), hashes=new Map(), splits={}, sourceFailures=[];
for(const r of p.rows) {
  if(ids.has(r.rowId)) throw Error('DUPLICATE_ROW');
  ids.add(r.rowId);
  let path, bytes;
  try {
    path=realpathSync(resolve(root,r.sourceRef));
    const rel=relative(root,path);
    if(rel.startsWith('..')||isAbsolute(rel)) throw Error('PATH_OUTSIDE_REPO');
    bytes=readFileSync(path);
  } catch(error) {
    sourceFailures.push({ordinal:r.ordinal,rowId:r.rowId,sourceRef:r.sourceRef,reason:error.message==='PATH_OUTSIDE_REPO'?'PATH_OUTSIDE_REPO':'SOURCE_MISSING'});
  }
  if(bytes) {
    const actualSourceSha256=sha(bytes);
    const reasons=[];
    if(actualSourceSha256!==r.sourceSha256) reasons.push('SOURCE_HASH_MISMATCH');
    if('sha256:'+actualSourceSha256!==r.sourceRevision) reasons.push('SOURCE_REVISION_MISMATCH');
    if(!Number.isSafeInteger(r.byteStart)||!Number.isSafeInteger(r.byteEnd)||r.byteStart<0||r.byteEnd>bytes.length||r.byteEnd<=r.byteStart) {
      reasons.push('SPAN_OUT_OF_BOUNDS');
    } else if(sha(bytes.subarray(r.byteStart,r.byteEnd))!==r.contentSha256) {
      reasons.push('SPAN_CONTENT_DIGEST_MISMATCH');
    }
    if(reasons.length) sourceFailures.push({ordinal:r.ordinal,rowId:r.rowId,sourceRef:r.sourceRef,reasons,expectedSourceSha256:r.sourceSha256,actualSourceSha256});
  }
  for(const [map,key] of [[paths,r.sourceRef],[hashes,r.sourceSha256]]) {
    if(map.has(key) && map.get(key)!==r.split) throw Error('SPLIT_LEAKAGE');
    map.set(key,r.split);
  }
  splits[r.split]=(splits[r.split]??0)+1;
}
const receipt={schema:'atlas.wave35.structural-corpus-readback.v1',inputSha256:sha(raw),rows:ids.size,
  sourceFamilies:paths.size,duplicateGroups:hashes.size,splits,exactByteReadback:sourceFailures.length===0,
  sourceMatchedRows:ids.size-new Set(sourceFailures.map(row=>row.rowId)).size,
  sourceFailureCount:sourceFailures.length,sourceFailures,
  symbolBound:p.rows.filter(r=>r.symbolVersionCount>0).length,reviewedLabels:0,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-structural-corpus-readback-v1.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
if(sourceFailures.length) process.exitCode=1;
