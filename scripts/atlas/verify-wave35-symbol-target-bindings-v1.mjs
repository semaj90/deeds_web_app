import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-symbol-target-bindings-v1.json'), report = JSON.parse(raw);
const proposalRaw = readFileSync('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json'), p = JSON.parse(proposalRaw);
if (report.proposalSha256 !== sha(proposalRaw) || report.results.length !== p.proposals.length ||
    report.canonicalAuthority || report.productionAdmission || report.currentAuthority) throw Error('BINDING');
const candidates = report.results.map((r, i) => {
  const c = p.proposals[i], bytes = readContainedSourceBytesV1('.', c.sourceRef);
  if (r.stableSymbolId !== c.stableSymbolId || r.symbolVersionId !== c.symbolVersionId ||
      r.sourceRevision !== 'sha256:' + sha(bytes) || sha(bytes.subarray(c.byteStart,c.byteEnd)) !== c.hash ||
      r.targetWorkspace !== report.selectedWorkspace || !r.targetSourceBindingVerified || !r.targetBindingChecksum)
    throw Error('SOURCE_OR_BINDING');
  return { stableSymbolId: c.stableSymbolId, symbolVersionId: c.symbolVersionId,
    sourceRef: c.sourceRef, sourceRevision: c.sourceRevision, declarationSha256: c.hash,
    historicalWorkspace: c.historicalWorkspaceRevision, proposedWorkspace: r.targetWorkspace,
    targetBindingChecksum: r.targetBindingChecksum,
    disposition: 'SOURCE_AND_TARGET_BINDING_MATCH_AUTHORITY_REVIEW_REQUIRED' };
});
const out = { schema: 'atlas.wave35.symbol-target-reconciliation.v1', inputSha256: sha(raw),
  candidates, currentAuthority: false, canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-symbol-target-reconciliation-v1.json', JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({ candidates: candidates.length, authority: false }));
