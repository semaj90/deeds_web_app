import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const planBytes=readFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json');
const plan=JSON.parse(planBytes), report=JSON.parse(readFileSync('.tmp/review/wave48-execution-namespace-audit-v2.json'));
if(report.schema!=='atlas.wave48.execution-namespace-audit.v2' || report.planSha256!==sha(planBytes) ||
  report.results.length!==plan.results.length || new Set(report.results.map(r=>r.packetKey)).size!==plan.results.length ||
  report.canonicalWrites!==false || report.productionAdmission!==false || report.trainingEligible!==false) throw Error('REPORT_BINDING');
for(const r of report.results){
  const p=plan.results.find(x=>x.packetKey===r.packetKey);
  if(!p || p.sourceRef!==r.sourceRef || r.trustedWorkspaceAdmission!==false) throw Error('PACKET_BINDING');
  const ids=[...new Set(r.executionEvidence.map(x=>x.workspace_id).filter(Boolean))];
  const selected=r.executionEvidence.filter(x=>x.execution_id===x.selected_execution_id);
  const complete=r.executionEvidence.length>0 && r.executionEvidence.length<=32 && ids.length===1 && selected.length===1 &&
    r.executionEvidence.every(x=>x.workspace_id===x.registered_workspace_id && x.workspace_revision===p.historicalWorkspace) &&
    ['COMPLETED','COMPLETED_REUSED'].includes(selected[0].status) &&
    ((selected[0].authority_state==='SELECTED' && !!selected[0].selection_receipt) ||
     (selected[0].authority_state==='LEGACY_IMPORTED' && !!selected[0].import_receipt));
  if(r.namespaceEvidenceComplete!==complete || r.namespaceCandidate!==(complete?`workspace:${ids[0]}`:null)) throw Error('NAMESPACE_BINDING');
}
console.log(JSON.stringify({verifiedPackets:report.results.length,namespaceEvidenceComplete:report.results.filter(r=>r.namespaceEvidenceComplete).length,liveDatabaseRechecked:false}));
