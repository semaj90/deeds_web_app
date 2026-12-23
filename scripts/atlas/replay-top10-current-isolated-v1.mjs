import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const dir = '.tmp/atlas/wave48-top10-isolated-v6';
const files = ['scripts/atlas/query-top10-cheirank-v1.mjs', 'scripts/atlas/query-top10-cheirank-v1.test.mjs',
  'sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts'];
const hash = b => createHash('sha256').update(b).digest('hex');
const git = args => execFileSync('git', args, { maxBuffer: 16*1024*1024 });
const head = git(['rev-parse','HEAD']).toString().trim();
const patch = git(['diff','--binary','HEAD','--',...files]);
if (!patch.length) throw Error('NO_LOCAL_PATCH');
const originals = files.map(f => ({ file:f, bytes:git(['show','HEAD:' + f]), current:readFileSync(f) }));
// Refuse to reuse a previous replay directory.
mkdirSync(dir, { recursive:false });
const scratch = path.join(dir,'workspace');
for (const entry of originals) {
  const target = path.join(scratch,entry.file);
  mkdirSync(path.dirname(target),{recursive:true}); writeFileSync(target,entry.bytes);
}
const config = 'scripts/atlas/connection-config.mjs';
writeFileSync(path.join(scratch,config),readFileSync(config));
const env = {...process.env,GIT_CEILING_DIRECTORIES:path.resolve('.tmp')};
const runTests = () => spawnSync(process.execPath,['--test',files[1]],{cwd:scratch,env,encoding:'utf8',timeout:30000});
const before = runTests();
// Run the proposed tests against the original implementation as a sensitivity check.
writeFileSync(path.join(scratch,files[1]), originals[1].current);
const sensitivity = runTests();
writeFileSync(path.join(scratch,files[1]), originals[1].bytes);
if (sensitivity.status === 0 || sensitivity.status === null) throw Error('TESTS_NOT_SENSITIVE_TO_PATCH');
const patchPath = path.resolve(dir,'repair.patch'); writeFileSync(patchPath,patch);
const apply = spawnSync('git',['apply','--no-index','--ignore-space-change',patchPath],{cwd:scratch,env,encoding:'utf8'});
if (apply.status !== 0) throw Error('PATCH_FAILED:' + apply.stderr);
for (const entry of originals) {
  const actual = readFileSync(path.join(scratch,entry.file));
  if (actual.toString().replaceAll('\r\n','\n') !== entry.current.toString().replaceAll('\r\n','\n')) throw Error('PATCH_CONTENT_MISMATCH');
}
const after = runTests();
if (after.status !== 0) throw Error('TEST_FAILED:' + after.stdout + after.stderr);
if (originals.some(e => hash(readFileSync(e.file)) !== hash(e.current))) throw Error('CANONICAL_DRIFT');
const summary = s => (s.stdout ?? '').match(/^# (?:tests|pass|fail) .*$/gm) ?? [];
const receipt = { schema:'atlas.wave48.isolated-top10.v1', task:'TOP10-07', head,
  patchSha256:hash(patch), files:originals.map(e=>({path:e.file,baseSha256:hash(e.bytes),
    proposedSha256:hash(e.current), scratchSha256:hash(readFileSync(path.join(scratch,e.file))),
    normalizedSha256:hash(Buffer.from(e.current.toString().replaceAll('\r\n','\n')))})),
  before:{exitCode:before.status,summary:summary(before)},
  proposedTestsAgainstOriginal:{exitCode:sensitivity.status,reason:'PROPOSED_EXPORT_ABSENT'},
  after:{exitCode:after.status,summary:summary(after)},
  canonicalFilesUnchanged:true, scope:'ISOLATED_QUERY_AND_TEST_PATCH', executionGrant:null,
  taskClosed:false, canonicalAuthority:false, productionAdmission:false, trainingEligible:false };
writeFileSync(path.join(dir,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
