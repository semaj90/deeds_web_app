/**
 * Verify the admitted workspace revision and its sealed source snapshot from disk (read-only).
 * Extracted from audit-canonical-projection-fabric.mjs so the audit and evidence producers share one rule.
 * Never throws: `verified` is false and `error` names the first failed check.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

export const WORKSPACE_ADMISSION_PATH_V1 = 'docs/reports/workspace-revision-tournament-admission-v1.json';
const sha256Json = (value) => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;

export function verifyAdmittedWorkspaceSnapshotV1(repoRoot) {
  let admission = null;
  const rootSourceRevisionByRef = new Map();
  try {
    admission = JSON.parse(readFileSync(resolve(repoRoot, WORKSPACE_ADMISSION_PATH_V1), 'utf8'));
    if (admission.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED'
      || admission.authority !== true
      || !admission.workspaceRevision
      || typeof admission.manifestPath !== 'string') throw new Error('ADMISSION_BINDING_INVALID');
    const snapshotRoot = resolve(repoRoot, 'docs/reports/workspace-source-snapshots');
    const manifestPath = resolve(repoRoot, admission.manifestPath);
    const inside = relative(snapshotRoot, manifestPath);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('MANIFEST_OUTSIDE_SNAPSHOT_ROOT');
    const snapshot = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const { schema, snapshotRevision, workspaceRevision: _workspaceRevision, status, canonicalAuthority, datastoreWritesPerformed, ...body } = snapshot;
    if (schema !== 'atlas.workspace-source-snapshot-capture.v1'
      || snapshotRevision !== admission.snapshotRevision
      || sha256Json(body) !== snapshotRevision
      || snapshot.sourceMembershipChecksum !== admission.snapshotMembershipChecksum
      || snapshot.workspaceRevision !== null
      || status !== 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK'
      || canonicalAuthority !== false
      || datastoreWritesPerformed !== false
      || !Array.isArray(snapshot.sources)
      || (snapshot.violations?.length ?? 0) !== 0) throw new Error('ADMITTED_SNAPSHOT_INVALID');
    const identityKey = (s) => s.sourceIdentityKey ?? `${s.repositoryId}:${s.repositoryRelativePath}`;
    const sourceIdentityKeys = snapshot.sources.map(identityKey);
    if (sha256Json([...sourceIdentityKeys].sort()) !== snapshot.sourceMembershipChecksum
      || new Set(sourceIdentityKeys).size !== sourceIdentityKeys.length) throw new Error('SOURCE_MEMBERSHIP_CHECKSUM_INVALID');
    if (sha256Json(snapshot.sources.map((s) => [identityKey(s), s.sourceRevision, s.byteLength])) !== snapshot.sourceContentChecksum) throw new Error('SOURCE_CONTENT_CHECKSUM_INVALID');
    for (const source of snapshot.sources.filter((s) => s.repositoryId === 'repo:root')) {
      if (typeof source.sourceRef !== 'string' || !source.sourceRef
        || source.sourceRef !== source.repositoryRelativePath
        || source.sourceIdentityKey !== `repo:root:${source.sourceRef}`
        || !/^sha256:[0-9a-f]{64}$/i.test(source.sourceRevision ?? '')
        || rootSourceRevisionByRef.has(source.sourceRef)) throw new Error('ROOT_SOURCE_ENTRY_INVALID');
      rootSourceRevisionByRef.set(source.sourceRef, source.sourceRevision);
    }
    if (rootSourceRevisionByRef.size === 0) throw new Error('ROOT_SOURCE_COHORT_EMPTY');
    return { verified: true, error: null, admission, rootSourceRevisionByRef };
  } catch (error) {
    return { verified: false, error: String(error?.message ?? error), admission, rootSourceRevisionByRef: new Map() };
  }
}
