import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { reconcileSvelteBindingEvidenceV1 } from './lib/svelte-binding-reconciliation-v1.mjs';
const [proposalPath,proposalSha,membershipPath,membershipSha,eg2Path,eg2Sha,out] = process.argv.slice(2);
const sha = b => createHash('sha256').update(b).digest('hex');
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(out ?? '')) throw Error('OUTPUT_PATH_INVALID');
function load(file,expected,schema) {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw Error('DIGEST_REQUIRED');
  const bytes=readFileSync(file);
  if (sha(bytes)!==expected) throw Error('ARTIFACT_DIGEST_MISMATCH');
  const data=JSON.parse(bytes);
  if (data.schema!==schema || data.writesPerformed!==false || data.canonicalAdmission!==false)
    throw Error('ARTIFACT_AUTHORITY_INVALID');
  return data;
}
const proposal=load(proposalPath,proposalSha,'atlas.source-workspace-reuse-diagnostic.v1');
const membership=load(membershipPath,membershipSha,'atlas.svelte-binding-membership-audit.v1');
const eg2=load(eg2Path,eg2Sha,'atlas.svelte-binding-eg2-receipt-audit.v1');
if (membership.inputSha256!==proposalSha || eg2.inputSha256!==proposalSha) throw Error('INPUT_LINEAGE_MISMATCH');
const rows=reconcileSvelteBindingEvidenceV1(proposal,membership,eg2);
const counts=rows.reduce((a,r)=>(a[r.disposition]=(a[r.disposition]??0)+1,a),{});
const bytes=JSON.stringify({schema:'atlas.svelte-binding-reconciliation.v1',inputs:{proposalSha,membershipSha,eg2Sha},
  counts,rows,writesPerformed:false,canonicalAdmission:false},null,2);
writeFileSync(out,bytes,{flag:'wx'});
console.log(JSON.stringify({out,sha256:sha(bytes),counts}));
