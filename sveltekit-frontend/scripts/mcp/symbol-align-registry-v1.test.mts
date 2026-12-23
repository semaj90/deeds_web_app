import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync,mkdirSync,readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { alignSymbols } from '../../src/lib/server/atlas/indexing/symbol-ace-align-v1';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const ref='.tmp/atlas/symbol-align-registry-test/fixture.ts';
const source='function alpha() { return 1; }\n';
mkdirSync(new URL('../../../.tmp/atlas/symbol-align-registry-test/',import.meta.url),{recursive:true});
writeFileSync(new URL('../../../'+ref,import.meta.url),source);
const revision='sha256:'+createHash('sha256').update(readFileSync(new URL('../../../'+ref,import.meta.url))).digest('hex');
const row={stable_symbol_id:'symbol:fixture',canonical_name:'alpha',symbol_kind:'function',status:'active',
  created_from_source_ref:ref,created_from_source_revision:revision};
const run=rows=>alignSymbols({file:ref},{root,readRegistry:async()=>({state:'READ',rows})});
test('only active source-bound rows can match',async()=>{
 const result=await run([{...row,status:'retired'},{...row,created_from_source_ref:'other.ts'}]);
 assert.equal(result.symbols[0].registryState,'NOT_REGISTERED');
 assert.deepEqual(result.symbols[0].stableSymbolIds,[]);
});
test('matching active row remains a hint',async()=>{
 const result=await run([row]);
 assert.equal(result.symbols[0].registryState,'CURRENT');
 assert.equal(result.admitted,false);
});
test('truncated registry result cannot establish uniqueness or absence',async()=>{
 const result=await run(Array(2000).fill(row));
 assert.equal(result.registry.state,'UNAVAILABLE');
 assert.equal(result.symbols[0].registryState,'NOT_CHECKED');
});

test('version matches preserve workspace identity and reject mismatched spans',async()=>{
 const result=await alignSymbols({file:ref},{root,readRegistry:async()=>({state:'READ',rows:[]}),
  readVersions:async inputs=>({state:'READ',rows:[{source_ref:ref,source_revision:revision,
    byte_start:inputs[0].startByte,byte_end:inputs[0].endByte,declaration_hash:inputs[0].declarationSha256,
    canonical_name:'alpha',symbol_kind:'function',status:'active',stable_symbol_id:'symbol:fixture',
    symbol_version_id:'version:fixture',workspace_revision:'sha256:'+'a'.repeat(64),producer_revision:'parser:1'}]})});
 assert.equal(result.versionEvidence[0].state,'EXACT_HISTORICAL_VERSION');
 assert.equal(result.versionEvidence[0].workspaceAdmitted,false);
 assert.equal(result.versionEvidence[0].matches[0].symbolVersionId,'version:fixture');
});
test('truncated version reads cannot qualify a declaration',async()=>{
 const result=await alignSymbols({file:ref},{root,readRegistry:async()=>({state:'READ',rows:[]}),
   readVersions:async()=>({state:'READ',rows:Array(2000).fill({})})});
 assert.equal(result.versionEvidence[0].state,'NOT_CHECKED');
});
test('an exported function is looked up by the span that includes export',async()=>{
 const exported='.tmp/atlas/symbol-align-registry-test/exported.ts';
 writeFileSync(new URL('../../../'+exported,import.meta.url),'// é\nexport function beta() { return 2; }\n');
 let seen;
 await alignSymbols({file:exported},{root,readRegistry:async()=>({state:'READ',rows:[]}),
  readVersions:async candidates=>{seen=candidates;return {state:'READ',rows:[]};}});
 assert.equal(seen.length,1);
 assert.equal(seen[0].startByte,Buffer.byteLength('// é\n'));
});
