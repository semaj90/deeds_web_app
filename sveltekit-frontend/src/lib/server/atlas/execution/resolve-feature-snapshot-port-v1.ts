import {
  admitCurrentCandidateFeatureSnapshotFromReadbackV1,
  type admitCurrentCandidateFeatureSnapshotV1,
} from '../features/candidate-feature-snapshot-v1.js';
import type {
  VerifiedContextFeatureSnapshotResultV1,
  VerifiedContextRequestV1,
  VerifiedContextWorkspaceScopeV1,
} from './verified-context-service-v1.js';

export type FeatureSnapshotAdmissionInputV1 = Parameters<typeof admitCurrentCandidateFeatureSnapshotV1>[0];

export interface ResolveFeatureSnapshotPortDepsV1 {
  /** Reads the upstream admission inputs for this exact request/scope/ordinal map. */
  loadAdmissionInput: (args: {
    request: VerifiedContextRequestV1;
    scope: VerifiedContextWorkspaceScopeV1;
    ordinalMapChecksum: string;
    signal?: AbortSignal;
  }) => Promise<FeatureSnapshotAdmissionInputV1 | null>;
  /** Optional injection for tests; production defaults to the real readback gate. */
  admit?: typeof admitCurrentCandidateFeatureSnapshotFromReadbackV1;
}

/**
 * Thin, fail-closed adapter connecting `admitCurrentCandidateFeatureSnapshotFromReadbackV1`
 * to `VerifiedContextServicePortsV1.resolveFeatureSnapshot`.
 *
 * Preserves every upstream cohort gate (lineage, semantic, graph, workspace currentness)
 * and rejects any ordinal-map checksum or workspace-revision mismatch.
 */
export function createFeatureSnapshotPortV1(deps: ResolveFeatureSnapshotPortDepsV1) {
  const admit = deps.admit ?? admitCurrentCandidateFeatureSnapshotFromReadbackV1;

  return async (args: {
    request: VerifiedContextRequestV1;
    scope: VerifiedContextWorkspaceScopeV1;
    ordinalMapChecksum: string;
    signal?: AbortSignal;
  }): Promise<VerifiedContextFeatureSnapshotResultV1> => {
    if (args.signal?.aborted) {
      return { status: 'BLOCKED', reason: 'REQUEST_CANCELLED' };
    }
    const input = await deps.loadAdmissionInput(args);
    if (args.signal?.aborted) {
      return { status: 'BLOCKED', reason: 'REQUEST_CANCELLED' };
    }
    if (!input) {
      return { status: 'UNAVAILABLE', reason: 'FEATURE_SNAPSHOT_INPUT_UNAVAILABLE' };
    }
    const admission = await admit(input);
    if (args.signal?.aborted) {
      return { status: 'BLOCKED', reason: 'REQUEST_CANCELLED' };
    }
    if (admission.ordinalMapChecksum !== args.ordinalMapChecksum) {
      return { status: 'BLOCKED', admission, reason: 'FEATURE_SNAPSHOT_ORDINAL_MAP_MISMATCH' };
    }
    if (admission.workspaceRevision !== args.scope.workspaceRevision) {
      return { status: 'BLOCKED', admission, reason: 'FEATURE_SNAPSHOT_WORKSPACE_MISMATCH' };
    }
    if (admission.status !== 'ADMITTED') {
      return { status: 'BLOCKED', admission, reason: admission.reason ?? admission.status };
    }
    return { status: 'ADMITTED', admission };
  };
}
