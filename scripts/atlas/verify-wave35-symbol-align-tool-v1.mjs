import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const files=['scripts/atlas/index-openspec-task-sources-v1.mjs','scripts/atlas/index-openspec-task-sources-v1.test.mjs',
 'scripts/atlas/lib/openspec-task-identity-replay-v1.test.mjs'];
const results=[];
for (const file of files) {
 const run=spawnSync(process.execPath,['node_modules/tsx/dist/cli.mjs','scripts/mcp/symbol-ace-align-v1.mts',
   JSON.stringify({file,maxSymbols:100})],{cwd:'sveltekit-frontend',encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});
 if(run.status!==0) throw Error('ALIGN_FAILED:'+file+':'+run.stderr.slice(0,300));
 const r=JSON.parse(run.stdout), bytes=readFileSync(file);
 if(r.sourceRevision!=='sha256:'+sha(bytes)||r.writesPerformed||r.admitted||r.registry.state!=='READ') throw Error('ALIGN_BINDING');
 for(const s of r.symbols) if(bytes.subarray(s.nameStartByte,s.nameEndByte).toString('utf8')!==s.name) throw Error('SPAN_MISMATCH');
 const mask=Buffer.from(r.ordinalMasks.alignedHex,'hex'), needs=Buffer.from(r.ordinalMasks.needsActionHex,'hex');
 const codes=Buffer.from(r.ordinalMasks.registryStateNibblesHex,'hex');
 for(const [i,s] of r.symbols.entries()) {
  if(Boolean(mask[i>>3]&(1<<(i%8)))!==(s.alignment==='ALIGNED') ||
    Boolean(needs[i>>3]&(1<<(i%8)))!==(s.recommendation!=='NO_ACTION') ||
    ((codes[i>>1]>>(4*(i%2)))&15)!==r.ordinalMasks.registryStateCodes.indexOf(s.registryState)) throw Error('MASK_MISMATCH');
 }
 results.push({file,sourceRevision:r.sourceRevision,totalDeclarations:r.totalDeclarations,returned:r.returned,
   registry:r.registry,ordinalMapChecksum:r.ordinalMasks.ordinalMapChecksum,
   alignmentCounts:Object.groupBy(r.symbols,s=>s.alignment) && Object.fromEntries(Object.entries(Object.groupBy(r.symbols,s=>s.alignment)).map(([k,v])=>[k,v.length])),
   registryCounts:Object.fromEntries(Object.entries(Object.groupBy(r.symbols,s=>s.registryState)).map(([k,v])=>[k,v.length])),
   verifiedSpans:r.symbols.length,packetChecksum:r.acePacket.integrity.packet_checksum});
}
const receipt={schema:'atlas.wave35.symbol-align-readback.v1',results,canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-symbol-align-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(results.map(({file,returned,alignmentCounts,registryCounts})=>({file,returned,alignmentCounts,registryCounts}))));
