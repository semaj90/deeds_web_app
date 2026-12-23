import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const require=createRequire(import.meta.url);
const addon=require(path.resolve('packages/atlas-native-core/build/Release/atlas_native_core.node'));
const raw=readFileSync('.tmp/review/wave48-frozen-feature-diagnostic-v4.json');
const obs=JSON.parse(raw);
if (obs.rows.length!==64 || obs.rows.some(r=>!Number.isInteger(r.maskU16) || (r.maskU16 & ~0x1fff)))
  throw Error('MASK_LAYOUT');
// Each 16-byte lane contains eight little-endian uint16 feature masks.
const lanes=Buffer.alloc(Math.ceil(obs.rows.length*2/16)*16);
obs.rows.forEach((r,i)=>lanes.writeUInt16LE(r.maskU16,i*2));
const zero=Buffer.alloc(16);
const result=addon.scoreHamming128Batch(zero,lanes);
const expected=[];
for(let start=0;start<lanes.length;start+=16) {
  let n=0;
  for(const byte of lanes.subarray(start,start+16)) for(let b=0;b<8;b++) n+=(byte>>b)&1;
  expected.push(n);
}
if (JSON.stringify(Array.from(result.distances))!==JSON.stringify(expected)) throw Error('NATIVE_PARITY');
const report={schema:'atlas.wave48.native-mask-parity.v1',observationSha256:createHash('sha256').update(raw).digest('hex'),
  lanes:expected.length,actualBackend:result.backend,scalarParity:true,scope:'128-bit Hamming over packed feature masks',
  canonicalAuthority:false,productionAdmission:false};
writeFileSync('.tmp/review/wave48-native-mask-parity-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
