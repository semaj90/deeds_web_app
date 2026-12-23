import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

const dir = '.tmp/atlas/wave48-top10-isolated-v5';
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => Buffer.from(b.toString('utf8').replaceAll('\r\n', '\n'));
const receiptBytes = readFileSync(`${dir}/receipt.json`);
const receipt = JSON.parse(receiptBytes);
const patch = readFileSync(`${dir}/repair.patch`);
const head = execFileSync('git', ['rev-parse','HEAD']).toString().trim();
if (head !== receipt.head || sha(patch) !== receipt.patchSha256) throw Error('RECEIPT_DRIFT');
const files = receipt.files.map(f => {
  if (path.isAbsolute(f.path) || f.path.split('/').includes('..')) throw Error('INVALID_PATH');
  const original = execFileSync('git',['show', `HEAD:${f.path}`],{maxBuffer:16*1024*1024});
  const scratch = readFileSync(`${dir}/workspace/${f.path}`);
  const worktree = readFileSync(f.path);
  if (sha(original) !== f.baseSha256 || sha(scratch) !== f.scratchSha256 ||
      sha(normalize(scratch)) !== f.normalizedSha256) throw Error('SNAPSHOT_DRIFT:' + f.path);
  return {path:f.path, originalSha256:sha(original), scratchSha256:sha(scratch), worktreeSha256:sha(worktree),
    worktreeMatchesProposal:sha(normalize(worktree)) === f.normalizedSha256};
});
const run = spawnSync(process.execPath,['--test','scripts/atlas/query-top10-cheirank-v1.test.mjs'],{
  cwd:`${dir}/workspace`, encoding:'utf8', timeout:30000, windowsHide:true
});
const counts = Object.fromEntries([...run.stdout?.matchAll(/^# (tests|pass|fail|skipped) (\d+)$/gm) ?? []].map(m=>[m[1],Number(m[2])]));
if (run.status !== 0 || !counts.tests || counts.pass !== counts.tests || counts.fail !== 0 || counts.skipped !== 0) throw Error('TEST_FAILURE');
const report = {schema:'atlas.top10-isolated-execution-readback.v1', task:'TOP10-07', head,
  priorReceiptSha256:sha(receiptBytes), patchSha256:sha(patch), files, testCounts:counts,
  testOutputSha256:sha(Buffer.from(run.stdout)), worktreeMatchesProposal:files.every(f=>f.worktreeMatchesProposal),
  executionGrant:null, canonicalTaskClosed:false,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false};
writeFileSync('.tmp/review/wave48-top10-isolated-readback-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({head,files:files.length,counts,executionGrant:null}));
