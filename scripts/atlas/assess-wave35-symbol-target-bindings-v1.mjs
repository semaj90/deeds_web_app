import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { resolveCurrentWorkspaceFrameV1, computeWorkspaceFrameAuthorityV1 } from './lib/current-workspace-frame-selector-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json'), p = JSON.parse(raw);
const targets = [...new Set(p.proposals.map(c => c.targetWorkspaceRevision))];
if (targets.length !== 1 || p.proposals.length !== 8) throw Error('SCOPE');
const frame = resolveCurrentWorkspaceFrameV1({ root: REPO_ROOT, argv: [], env: {} });
const authority = computeWorkspaceFrameAuthorityV1(frame, { currentAtEvaluation: null });
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000, statement_timeout: 15000 });
await db.connect();
const results = [];
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (const c of p.proposals) {
    const bytes = readContainedSourceBytesV1(REPO_ROOT, c.sourceRef);
    const revision = 'sha256:' + sha(bytes);
    if (revision !== c.sourceRevision || sha(bytes.subarray(c.byteStart,c.byteEnd)) !== c.hash) throw Error('SOURCE_DRIFT');
    const rows = (await db.query('SELECT repo_id,canonical_source_ref,source_revision,workspace_revision,content_digest,byte_length,binding_checksum,producer_revision FROM public.atlas_workspace_source_bindings WHERE repo_id=$1 AND canonical_source_ref=$2 AND workspace_revision=$3 AND source_revision=$4',
      ['deeds-web-app',c.sourceRef,frame.selectedWorkspaceRevision,revision])).rows;
    const b = rows[0], digest = b?.content_digest?.replace(/^sha256:/, '');
    const expected = b && sha(['deeds-web-app',frame.selectedWorkspaceRevision,c.sourceRef,revision,digest,
      bytes.length,b.producer_revision].join(':'));
    const verified = rows.length === 1 && digest === revision.slice(7) && Number(b.byte_length) === bytes.length &&
      Boolean(b.producer_revision) && expected === b.binding_checksum;
    results.push({ stableSymbolId: c.stableSymbolId, symbolVersionId: c.symbolVersionId, sourceRef: c.sourceRef,
      sourceRevision: revision, historicalWorkspace: c.historicalWorkspaceRevision,
      frozenWorkspace: c.targetWorkspaceRevision, targetWorkspace: frame.selectedWorkspaceRevision, targetSourceBindingVerified: verified,
      targetBindingChecksum: verified ? b.binding_checksum : null, disposition: 'WORKSPACE_REBIND_REVIEW_ONLY' });
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = { schema: 'atlas.wave35.symbol-target-bindings.v1', proposalSha256: sha(raw),
  frameStatus: frame.status, selectedWorkspace: frame.selectedWorkspaceRevision,
  selectedAuthority: frame.selectedAuthority, blockers: frame.blockers, currentAuthority: authority.canonicalAuthority,
  targetMatchesSelectedFrame: targets[0] === frame.selectedWorkspaceRevision,
  disposition: targets[0] === frame.selectedWorkspaceRevision ? 'CURRENTNESS_REVIEW_REQUIRED' : 'TARGET_DIFFERS_FROM_SELECTED_FRAME',
  results, verifiedTargetBindings: results.filter(r => r.targetSourceBindingVerified).length,
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-symbol-target-bindings-v1.json', JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({ verifiedTargetBindings: report.verifiedTargetBindings, frameStatus: report.frameStatus,
  selectedWorkspace: report.selectedWorkspace, currentAuthority: report.currentAuthority }));
