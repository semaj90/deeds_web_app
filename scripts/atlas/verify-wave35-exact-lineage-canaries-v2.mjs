import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-exact-lineage-canaries-v2.json'), p = JSON.parse(raw);
const funnelRaw = readFileSync('.tmp/review/wave35-lineage-canary-funnel-v1.json'), f = JSON.parse(funnelRaw);
if (p.workspace !== f.workspace || p.repo !== f.repo || p.proposalChecksum !== sha(JSON.stringify(p.proposals)) ||
    p.proposals.length > 8 || new Set(p.proposals.map(x => x.packetKey)).size !== p.proposals.length ||
    p.writesPerformed || p.productionAdmission) throw Error('CANARY_BINDING');
for (const row of p.proposals) {
  const bytes = readFileSync(row.sourcePath);
  if (sha(bytes) !== row.sourceRevision || row.workspaceRevision !== p.workspace ||
      !row.workspaceBindingChecksum || !row.lineageBindingChecksum || !row.members.length ||
      new Set(row.members.map(m => m.chunkRowId)).size !== row.members.length) throw Error('SOURCE_BINDING');
  for (const member of row.members) {
    const s = member.span;
    if (!s || s.status !== 'BYTE_MATCH_NOT_ADMITTED') throw Error('SPAN_NOT_QUALIFIED');
  }
}
const result = { schema: 'atlas.wave35.exact-lineage-canaries-readback.v2', proposalSha256: sha(raw),
  funnelSha256: sha(funnelRaw), proposed: p.proposals.length, rejected: p.rejected.length,
  funnel: f.rows, status: p.proposals.length ? 'PROPOSAL_REVIEW_REQUIRED' : 'NO_QUALIFIED_CANARIES',
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-exact-lineage-canaries-readback-v2.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
