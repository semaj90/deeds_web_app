import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const read = p => readFileSync('.tmp/review/' + p);
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = read('wave35-eg2-recompute-scope-v2.json');
const scope = JSON.parse(raw);
const planBytes = read('wave35-eg2-fp32-recovery-plan-v1.json');
const priorBytes = read('wave35-eg2-packet-binding-readonly-v13.json');
const plan = JSON.parse(planBytes), prior = JSON.parse(priorBytes);
if (scope.planSha256 !== sha(planBytes) || scope.priorReadbackSha256 !== sha(priorBytes) ||
    scope.executionAuthorized !== false || scope.writeAuthorized !== false || scope.gpuExecuted !== false ||
    scope.scope.length !== 7 || new Set(scope.scope.map(x => x.chunkRowId)).size !== 7)
  throw Error('EG2_SCOPE_HEADER_INVALID');
for (const x of scope.scope) {
  const p = plan.proposals.find(p => p.chunkRowId === x.chunkRowId);
  const r = prior.results.find(r => r.chunkRowId === x.chunkRowId)?.receiptIdentity;
  if (!p || r?.length !== 1 || !r[0].receiptValid || !r[0].sharedIdentityMatches ||
      !r[0].sourceIdentityMatches || !r[0].chunkAndInputMatch || !r[0].originalBindingVerified ||
      p.packetKey !== x.packetKey || p.sourceRef !== x.sourceRef ||
      p.sourceRevision !== x.sourceRevision || p.workspaceRevision !== x.workspaceRevision ||
      p.bindingChecksum !== x.bindingChecksum || p.expectedFp32Sha256 !== x.expectedFp32Sha256 ||
      p.inputSha256 !== x.inputSha256 || p.originalReceipt !== x.originalReceipt ||
      p.modelRevision !== x.modelRevision || p.inputRecipeRevision !== x.representationRevision ||
      r[0].chunkSha256 !== x.chunkSha256 || r[0].sourceBindingChecksum !== x.sourceBindingChecksum ||
      'sha256:' + sha(readFileSync(x.sourceRef)) !== x.sourceRevision)
    throw Error('EG2_SCOPE_ROW_INVALID');
}
const result = { schema: 'atlas.wave35.eg2-recompute-scope-readback.v1', scopeSha256: sha(raw),
  verified: scope.scope.length, excluded: scope.excluded.length, executionAuthorized: false, writesPerformed: false };
const output = process.argv[2];
if (!output) throw Error('NEW_OUTPUT_PATH_REQUIRED');
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
