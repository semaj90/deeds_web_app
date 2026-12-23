import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.js';
import { buildLineageReviewGraphV1 } from './lib/wave48-lineage-review-graph-v1.mjs';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const input = readFileSync('.tmp/review/wave48-lineage-cas-proposal-v1.json');
const proposal = JSON.parse(input.toString());
const authority = await resolveTrustedWorkspaceAuthorityV1();
const result = {schema:'atlas.wave48.lineage-review-runtime.v1', inputSha256:sha(input),
  authority, state:'REFUSED', reason:null as string | null, executionGrant:null,
  writesPerformed:false, canonicalAuthority:false, productionAdmission:false, trainingEligible:false};
// Refuse before scheduling the graph if the live server-side authority is unavailable.
if (authority.status !== 'TRUSTED') result.reason = authority.reason;
else if (proposal.workspace !== authority.workspaceRevision || !proposal.proposals?.length)
  result.reason = 'NO_MATCHING_QUALIFIED_PROPOSAL';
else {
  const {graph} = buildLineageReviewGraphV1(async (request: {sourceRef:string;sourceRevision:string;workspaceBindingChecksum:string}) => {
    const file = realpathSync(path.resolve(root,request.sourceRef)), rel = path.relative(root,file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('SOURCE_SCOPE');
    const sourceRevision = 'sha256:' + sha(readFileSync(file));
    const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
      connectionTimeoutMillis:5000,statement_timeout:15000});
    await db.connect();
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const rows = (await db.query(`SELECT content_digest,byte_length,binding_checksum,producer_revision
        FROM public.atlas_workspace_source_bindings WHERE repo_id=$1 AND canonical_source_ref=$2
        AND source_revision=$3 AND workspace_revision=$4`,
        ['deeds-web-app',request.sourceRef,sourceRevision,authority.workspaceRevision])).rows;
      const bytes = readFileSync(file), b = rows[0], digest = sha(bytes);
      const checksum = b && sha(['deeds-web-app',authority.workspaceRevision,request.sourceRef,
        sourceRevision,digest,bytes.length,b.producer_revision].join(':'));
      const verified = rows.length === 1 && sourceRevision === request.sourceRevision &&
        b.content_digest?.replace(/^sha256:/,'') === digest && Number(b.byte_length) === bytes.length &&
        Boolean(b.producer_revision) && b.binding_checksum === checksum &&
        request.workspaceBindingChecksum === checksum;
      await db.query('ROLLBACK');
      return {sourceVerified:verified,sourceRevision,workspaceRevision:authority.workspaceRevision,
        workspaceBindingChecksum:verified ? checksum : null};
    } finally { await db.end(); }
  });
  try {
    await graph.invoke({request:proposal.proposals[0]},{configurable:{thread_id:'wave48-lineage-review'}});
    result.state = 'PENDING_REVIEW';
  } catch (error) { result.reason = error instanceof Error ? error.message : 'VERIFICATION_FAILED'; }
}
writeFileSync('.tmp/review/wave48-lineage-review-runtime-v2.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({state:result.state,reason:result.reason}));
