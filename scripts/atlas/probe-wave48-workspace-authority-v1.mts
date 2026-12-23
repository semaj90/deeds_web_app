import { writeFileSync } from 'node:fs';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.js';
const authority = await resolveTrustedWorkspaceAuthorityV1();
const receipt = { schema:'atlas.wave48.trusted-workspace-probe.v1', authority,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false, writesPerformed:false };
writeFileSync('.tmp/review/wave48-trusted-workspace-probe-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(authority));
