import { describe, expect, it, vi } from 'vitest';
import { createFeatureSnapshotPortV1 } from './resolve-feature-snapshot-port-v1.js';

const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);
const WS_REV = `sha256:${'1'.repeat(64)}`;

const scope = {
  status: 'AUTHORIZED' as const,
  actorId: 'actor-1',
  workspaceId: '11111111-1111-4111-8111-111111111111',
  workspaceRevision: WS_REV,
  repositoryIds: ['deeds-web-app'],
  allowedSourceRefs: ['src/a.ts'],
  authorityRef: 'auth-ref-1',
};

const request = {
  requestId: 'req-1',
  query: 'find helper',
  workspaceId: scope.workspaceId,
  topK: 3,
};

function makeAdmission(overrides: Record<string, unknown> = {}) {
  return {
    schema: 'atlas.current-candidate-feature-admission.v1' as const,
    status: 'ADMITTED' as const,
    candidateSnapshotRevision: 'snap-1',
    workspaceRevision: WS_REV,
    featureRevision: 'feat-1',
    ordinalMapChecksum: HEX_A,
    sourceRevisionSetChecksum: HEX_B,
    candidateSetChecksum: HEX_B,
    rowCount: 1,
    snapshot: null,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
    reason: null,
    ...overrides,
  };
}

describe('createFeatureSnapshotPortV1', () => {
  it('returns UNAVAILABLE when no upstream admission input exists', async () => {
    const port = createFeatureSnapshotPortV1({ loadAdmissionInput: async () => null });
    expect(await port({ request, scope, ordinalMapChecksum: HEX_A })).toEqual({
      status: 'UNAVAILABLE',
      reason: 'FEATURE_SNAPSHOT_INPUT_UNAVAILABLE',
    });
  });

  it('fails closed on BLOCKED_GRAPH / BLOCKED_CURRENTNESS / ordinal or workspace mismatch', async () => {
    const loadAdmissionInput = vi.fn(async () => ({} as never));

    const blockedGraph = createFeatureSnapshotPortV1({
      loadAdmissionInput,
      admit: async () => makeAdmission({ status: 'BLOCKED_GRAPH', rowCount: 0, reason: 'BLOCKED_GRAPH' }) as never,
    });
    expect(await blockedGraph({ request, scope, ordinalMapChecksum: HEX_A })).toMatchObject({
      status: 'BLOCKED',
      reason: 'BLOCKED_GRAPH',
    });

    const badOrdinal = createFeatureSnapshotPortV1({
      loadAdmissionInput,
      admit: async () => makeAdmission({ ordinalMapChecksum: HEX_B }) as never,
    });
    expect(await badOrdinal({ request, scope, ordinalMapChecksum: HEX_A })).toMatchObject({
      status: 'BLOCKED',
      reason: 'FEATURE_SNAPSHOT_ORDINAL_MAP_MISMATCH',
    });

    const badWorkspace = createFeatureSnapshotPortV1({
      loadAdmissionInput,
      admit: async () => makeAdmission({ workspaceRevision: `sha256:${'9'.repeat(64)}` }) as never,
    });
    expect(await badWorkspace({ request, scope, ordinalMapChecksum: HEX_A })).toMatchObject({
      status: 'BLOCKED',
      reason: 'FEATURE_SNAPSHOT_WORKSPACE_MISMATCH',
    });
  });

  it('passes through ADMITTED when checksum, workspace revision, and all cohort gates match', async () => {
    const admission = makeAdmission();
    const port = createFeatureSnapshotPortV1({
      loadAdmissionInput: async () => ({} as never),
      admit: async () => admission as never,
    });
    expect(await port({ request, scope, ordinalMapChecksum: HEX_A })).toEqual({
      status: 'ADMITTED',
      admission,
    });
  });

  it('aborts cleanly when signal is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const loadAdmissionInput = vi.fn();
    const port = createFeatureSnapshotPortV1({ loadAdmissionInput });
    expect(await port({ request, scope, ordinalMapChecksum: HEX_A, signal: controller.signal })).toEqual({
      status: 'BLOCKED',
      reason: 'REQUEST_CANCELLED',
    });
    expect(loadAdmissionInput).not.toHaveBeenCalled();
  });
});
