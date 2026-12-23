import { describe, expect, it } from 'vitest';
import { ProjectionChangeV1Schema, createProjectionChangeV1, verifyProjectionChangeV1 } from './projection-change-v1.js';

describe('packet rebind projection preflight', () => {
  const base = {
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'atlas_packets',
    aggregateId: '22222222-2222-4222-8222-222222222222',
    workspaceRevision: 'sha256:' + 'a'.repeat(64),
    sourceRevision: 'sha256:' + 'b'.repeat(64),
    stageReceiptChecksum: 'c'.repeat(64),
    changedPacketKeys: ['packet:fixture'],
    candidateOrdinals: [],
    projections: ['SEMANTIC'] as Array<'SEMANTIC'>,
  };
  it('rejects a rebind event with unproven graph, representation and feature revisions', () => {
    expect(() => createProjectionChangeV1(base as never)).toThrow();
    expect(ProjectionChangeV1Schema.safeParse({ ...base, schema: 'atlas.projection-change.v1',
      canonicalAuthority: false, eventChecksum: 'd'.repeat(64), graphRevision: null,
      representationRevision: null, featureRevision: null }).success).toBe(false);
  });
  it('checks the existing event checksum when every revision is explicitly bound', () => {
    const event = createProjectionChangeV1({ ...base, graphRevision: 'graph:fixture',
      representationRevision: 'representation:fixture', featureRevision: 'features:fixture' });
    expect(verifyProjectionChangeV1(event)).toBe(true);
    expect(verifyProjectionChangeV1({ ...event, workspaceRevision: 'changed' })).toBe(false);
  });
});
