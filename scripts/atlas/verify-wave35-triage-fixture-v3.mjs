import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const dir='.tmp/atlas/wave35-openspec-triage-repair-v3';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync(p);
const prior=JSON.parse(read(dir+'/fixture-sensitivity.json'));
const fixture=read(dir+'/applied.test.mjs'), owner=read('scripts/atlas/index-openspec-task-sources-v1.mjs');
if(sha(fixture)!==prior.fixtureSha256||sha(owner)!==prior.ownerSha256||prior.results.length!==4||
   prior.results.some(r=>r.exitCode!==1)||prior.control[0]!=='# tests 16') throw Error('RECEIPT_BINDING');
const canonical=read('scripts/atlas/index-openspec-task-sources-v1.test.mjs');
const normalize=b=>b.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd();
const old=normalize(read('.tmp/atlas/wave35-openspec-triage-repair-v2/applied.test.mjs'));
const original=normalize(canonical).replaceAll("from './index-openspec-task-sources-v1.mjs'","from '../../../scripts/atlas/index-openspec-task-sources-v1.mjs'")
  .replaceAll("from './audit-openspec-evidence-fabric-v1.mjs'","from '../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'")
  .replaceAll("from './lib/wfu-metadata.mjs'","from '../../../scripts/atlas/lib/wfu-metadata.mjs'");
if(!old.startsWith(original)) throw Error('BASE_TEST_MISMATCH');
const run=spawnSync(process.execPath,['--test',dir+'/applied.test.mjs'],{encoding:'utf8',timeout:60000});
if(run.status!==0||!/# pass 16\b/.test(run.stdout)) throw Error('CONTROL_FAILED');
for(const r of prior.results) {
  if(sha(read(dir+'/mutant-'+r.name+'.mjs'))!==r.mutantSha256) throw Error('MUTANT_DRIFT');
  const test=spawnSync(process.execPath,['--test',dir+'/mutant-'+r.name+'.test.mjs'],{encoding:'utf8',timeout:60000});
  if(test.status!==1||!/# fail [1-9]/.test(test.stdout)) throw Error('MUTATION_NOT_DETECTED');
}
const receipt={schema:'atlas.wave35.triage-repair-readback.v1',taskKey:'parent-atlas-openspec-task-triage-pipeline:41',
  fixtureSha256:sha(fixture),ownerSha256:sha(owner),canonicalTestSha256:sha(canonical),
  sensitivitySha256:sha(read(dir+'/fixture-sensitivity.json')),testsPassed:16,detectedMutations:prior.results.map(r=>r.name),
  canonicalFilesModified:false,executionAuthorized:false,taskClosed:false,productionAdmission:false,trainingEligible:false};
writeFileSync(dir+'/independent-readback-v3.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
