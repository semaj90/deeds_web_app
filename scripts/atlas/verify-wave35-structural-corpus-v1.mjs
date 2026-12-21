import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
const sha = b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const p=JSON.parse(raw), root=realpathSync(process.cwd());
if(p.rows.length!==2048 || sha(JSON.stringify(p.rows))!==p.rowsSha256) throw Error('CORPUS_CHECKSUM');
const ids=new Set(), paths=new Map(), hashes=new Map(), splits={};
for(const r of p.rows) {
  if(ids.has(r.rowId)) throw Error('DUPLICATE_ROW');
  ids.add(r.rowId);
  const path=realpathSync(resolve(root,r.sourceRef)), rel=relative(root,path);
  if(rel.startsWith('..')||isAbsolute(rel)) throw Error('PATH_OUTSIDE_REPO');
  const bytes=readFileSync(path);
  if(sha(bytes)!==r.sourceSha256 || 'sha256:'+sha(bytes)!==r.sourceRevision ||
     r.byteStart<0 || r.byteEnd>bytes.length || r.byteEnd<=r.byteStart ||
     sha(bytes.subarray(r.byteStart,r.byteEnd))!==r.contentSha256) throw Error('SOURCE_READBACK_MISMATCH');
  for(const [map,key] of [[paths,r.sourceRef],[hashes,r.sourceSha256]]) {
    if(map.has(key) && map.get(key)!==r.split) throw Error('SPLIT_LEAKAGE');
    map.set(key,r.split);
  }
  splits[r.split]=(splits[r.split]??0)+1;
}
const receipt={schema:'atlas.wave35.structural-corpus-readback.v1',inputSha256:sha(raw),rows:ids.size,
  sourceFamilies:paths.size,duplicateGroups:hashes.size,splits,exactByteReadback:true,
  symbolBound:p.rows.filter(r=>r.symbolVersionCount>0).length,reviewedLabels:0,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-structural-corpus-readback-v1.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
