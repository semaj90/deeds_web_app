import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const base='.tmp/review/';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=n=>readFileSync(base+n);
const framework=JSON.parse(read('wave35-agent-framework-owners-v1.json'));
const gates=JSON.parse(read('wave48-frozen-gates-v3.json'));
const inventory=JSON.parse(read('wave48-local-file-inventory-v2.json'));
const report={schema:'atlas.wave48.operator-gates.v1',head:inventory.head,
  gateSummarySha256:sha(read('wave48-frozen-gates-v3.json')),
  frameworks:{packages:framework.packages,owners:framework.owners,
    evidence:['wave48-live-mcp-inventory-v2.json','wave48-top10-isolated-readback-v2.json'],
    checkpoint:'IN_MEMORY_REVIEW_ONLY',persistentExecution:false},
  decisions:[
    {kind:'WORKSPACE_AUTHORITY',status:'REQUIRED',reason:gates.lineage.reason,
      scope:'Operator establishes the trusted workspace pin and verifies source bindings through the existing authority owner.'},
    {kind:'INDEPENDENT_LABEL_REVIEW',status:'REQUIRED',scope:'Review 500 domain candidates and 500 retrieval queries; preserve source-family splits and record reviewer identity.'},
    {kind:'LINEAGE_TRANSACTION',status:'NOT_READY',scope:'No qualified eight-row CAS proposal exists. Resolve bindings and membership before requesting a scoped transaction.'},
    {kind:'CANONICAL_PATCH',status:'SEPARATE_APPROVAL_REQUIRED',scope:'TOP10-07 isolated patch passed six tests. Review exact patch and current source hashes before authorizing application.'},
    {kind:'TRAINING_AND_DEPLOYMENT',status:'NOT_REQUESTED',scope:'Requires separate reviewed evaluation and promotion gates.'}
  ],canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync(base+'wave48-operator-gates-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({decisions:report.decisions.length,packages:report.frameworks.packages.length}));
