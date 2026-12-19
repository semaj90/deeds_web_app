import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const digest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

// Review artifact only. The existing tournament admission owner remains the authority.
export function planWorkspaceAdmissionReviewV1({ preflightBytes, selectionBytes, manifestBytes, freshnessBytes, freshnessPath, validationPath, selectionPath }) {
  const p = JSON.parse(preflightBytes);
  const selection = JSON.parse(selectionBytes);
  const snapshot = JSON.parse(manifestBytes);
  const freshness = JSON.parse(freshnessBytes);
  const sealRequired = p.status === 'CANDIDATE_ADMISSION_PREFLIGHT_BLOCKED'
    && p.firstBlockingInvariant === 'canonicalWorkspaceSnapshotBinding'
    && p.canonicalSnapshotBinding?.reason === 'SNAPSHOT_MANIFEST_NOT_IN_CANONICAL_ADMISSION_STORE'
    && p.checks?.canonicalWorkspaceSnapshotBinding === false
    && Object.entries(p.checks).every(([key, value]) => key === 'canonicalWorkspaceSnapshotBinding' || value === true);
  if (p.schema !== 'atlas.workspace-revision-tournament-source-authority.v1'
    || (p.status !== 'CANDIDATE_READY_FOR_EXPLICIT_TOURNAMENT_ADMISSION' && !sealRequired)
    || p.authority !== false || p.workspaceRevision !== null || p.approvalRequired !== true
    || p.writesPerformed !== false || p.datastoreWritesPerformed !== false
    || !digest(p.workspaceRevisionCandidate) || !digest(p.sourceSelectionChecksum)
    || !digest(p.sourceInventoryChecksum) || sha(manifestBytes) !== p.manifestSha256
    || snapshot.snapshotRevision !== p.snapshotRevision
    || snapshot.sources?.length !== p.snapshotSourceCount
    || selection.workspaceRevisionCandidate !== p.workspaceRevisionCandidate
    || selection.snapshotRevision !== p.snapshotRevision
    || selection.sourceSelectionChecksum !== p.sourceSelectionChecksum
    || selection.sourceInventoryChecksum !== p.sourceInventoryChecksum
    || selection.bindings?.length !== p.sourceCount
    || selection.status !== 'SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED'
    || (!sealRequired && !Object.values(p.checks ?? {}).every(value => value === true))
    || !Object.keys(p.checks ?? {}).length) throw new Error('WORKSPACE_REVIEW_BINDING_MISMATCH');
  if ((freshness.workspaceRevisionCandidate != null && freshness.workspaceRevisionCandidate !== p.workspaceRevisionCandidate)
    || freshness.snapshotRevision !== p.snapshotRevision
    || (freshness.preflightSha256 != null && freshness.preflightSha256 !== p.manifestSha256)
    || freshness.sourceCount !== p.snapshotSourceCount
    || freshness.exactMatches + (freshness.violationDetailCount ?? freshness.violations?.length ?? -1) !== freshness.sourceCount)
    throw new Error('WORKSPACE_REVIEW_FRESHNESS_BINDING_MISMATCH');
  const changedCount = freshness.violationDetailCount ?? freshness.violations?.length;
  const current = freshness.status === 'SNAPSHOT_BYTES_READBACK_PROVEN'
    && freshness.exactMatches === freshness.sourceCount && changedCount === 0;
  return {
    schema: 'atlas.workspace-admission-review-request.v1',
    status: !current ? 'STALE_SNAPSHOT_RECAPTURE_REQUIRED'
      : sealRequired ? 'SNAPSHOT_SEAL_REVIEW_REQUIRED' : 'OPERATOR_REVIEW_REQUIRED',
    workspaceId: p.workspaceId, workspaceRevisionCandidate: p.workspaceRevisionCandidate,
    snapshotRevision: p.snapshotRevision, manifestPath: p.manifestPath,
    manifestSha256: sha(manifestBytes), validationPath, validationSha256: sha(preflightBytes),
    selectionPath, selectionSha256: sha(selectionBytes),
    freshnessPath, freshnessSha256: sha(freshnessBytes), freshnessStatus: freshness.status,
    exactSourceMatches: freshness.exactMatches, changedSourceCount: changedCount,
    snapshotSourceCount: p.snapshotSourceCount, selectedSourceCount: p.sourceCount,
    sourceSelectionChecksum: p.sourceSelectionChecksum, sourceInventoryChecksum: p.sourceInventoryChecksum,
    requestedScope: sealRequired ? 'CANONICAL_SNAPSHOT_SEAL_REVIEW_ONLY' : 'TOURNAMENT_SOURCE_AUTHORITY_ONLY',
    graphifyExecutionAuthorized: false, projectionWritesAuthorized: false,
    canonicalWritesAuthorized: false, approvalRequired: true,
    limitations: ['Frozen snapshot only; current workspace drift requires a separate freshness check.',
      'No Graphify execution or projection admission is authorized.']
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [preflight, selection, freshness, output] = process.argv.slice(2);
  if (!preflight || !selection || !freshness || !output) throw new Error('USAGE_PREFLIGHT_SELECTION_FRESHNESS_NEW_SCRATCH_OUTPUT');
  const out = resolve(output);
  const rel = relative(resolve('.tmp/review'), out);
  if (!rel || rel.startsWith('..' + sep) || rel === '..' || resolve('.tmp/review', rel) !== out)
    throw new Error('REVIEW_OUTPUT_MUST_BE_SCRATCH');
  const preflightBytes = readFileSync(preflight);
  const p = JSON.parse(preflightBytes);
  const report = planWorkspaceAdmissionReviewV1({ preflightBytes, selectionBytes: readFileSync(selection),
    manifestBytes: readFileSync(p.manifestPath), freshnessBytes: readFileSync(freshness),
    freshnessPath: freshness, validationPath: preflight, selectionPath: selection });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  writeFileSync(out, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, output: out, sha256: sha(bytes) }));
}
