import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildWorkspaceEventV1, createWorkspaceHeadV1, deriveWorkspaceHeadRevisionV1 } from './workspace-event-sourcing-v1.js';
import { compileOrdinalEpochGateV1, replayOrdinalEpochEventV1, restoreOrdinalEpochReplayV1, scoreOrdinalEpochTileCpuV1, serializeOrdinalEpochReplayV1, startOrdinalEpochReplayV1 } from './ordinal-epoch-replay-v1.js';

const sha = (c: string) => 'sha256:' + c.repeat(64);
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const head = createWorkspaceHeadV1({ workspaceId: 'repo:test', baseSnapshotRevision: sha('a'), deltaRootChecksum: sha('b') });
const map = materializeCandidateOrdinalMap({
  workspaceRevision: head.workspaceHeadRevision, candidateSnapshotRevision: 'snapshot:test', producerRevision: 'test:v1',
  candidates: ['a', 'b'].map(c => ({
    canonicalId: 'chunk:' + c, packetKey: 'packet:' + c, sourceRef: 'source:' + c,
    treeNodeId: null, symbolVersionId: null, workspaceRevision: head.workspaceHeadRevision,
    sourceRevision: sha(c), graphRevision: null, semanticRevision: null,
    degradedIdentity: false, evidenceRefs: [],
  })),
});
const context = { ordinalMapChecksum: map.ordinalMapChecksum, dagEpoch: 'dag:1', graphWatermark: 'graph:1' };
const initial = () => startOrdinalEpochReplayV1({ ordinalMap: map, head, ...context, eligibleOrdinals: [0, 1] });
function event(sequence = 1n, type: 'SOURCE_UPDATED' | 'SOURCE_DELETED' | 'GRAPH_EDGE_CHANGED' = 'SOURCE_UPDATED') {
  return buildWorkspaceEventV1({
    eventId: uuid(Number(sequence)), workspaceId: head.workspaceId, sequence,
    baseSnapshotRevision: head.baseSnapshotRevision, previousHeadRevision: head.workspaceHeadRevision,
    workspaceHeadRevision: deriveWorkspaceHeadRevisionV1(head.baseSnapshotRevision, sequence, sha('c')),
    deltaRootChecksum: sha('c'), eventType: type, occurredAt: '2026-12-18T00:00:00.000Z',
    correlationId: uuid(99), producerRevision: 'test:v1', afterStateChecksum: sha('d'),
    participants: [{ role: 'SOURCE', canonicalId: 'source:a', revision: sha('a'), relation: 'SUBJECT' }],
    provenance: { taskId: 'task:1', executionRunId: 'run:1', leaseId: uuid(80), leaseFenceToken: 'fixture',
      leaseFenceEpoch: 1, worktreeId: 'worktree:1', branch: 'test', baseCommit: 'test', actor: 'test', idempotencyKey: 'key:1', supersedesEventId: null },
  });
}
function gateContext(revision = head.workspaceHeadRevision) {
  return { ...context, workspaceId: head.workspaceId, workspaceHeadRevision: revision };
}
describe('ordinal epoch replay', () => {
  it('excludes a retired ordinal even when it is the best cosine match', () => {
    const next = replayOrdinalEpochEventV1(initial(), { ...context, event: event() }).state;
    const gate = compileOrdinalEpochGateV1(next, gateContext(next.head.workspaceHeadRevision));
    const tile = {
      candidateOrdinals: [0, 1], tileCandidateCount: 2,
      candidateSnapshotRevision: gate.candidateSnapshotRevision, workspaceRevision: gate.workspaceRevision,
      ordinalMapChecksum: gate.ordinalMapChecksum,
      queryVector: Float32Array.from([1, 0]), candidateVectors: Float32Array.from([1, 0, 0, 1]),
      canonicalIdsByOrdinal: ['chunk:a', 'chunk:b'], queryOrdinal: 0, k: 2, metric: 'COSINE_SIMILARITY' as const,
    };
    const result = scoreOrdinalEpochTileCpuV1({ state: next, readCurrent: () => gateContext(next.head.workspaceHeadRevision), tile });
    expect(result.localTopK.map(row => row.candidateOrdinal)).toEqual([1]);
    expect(result.excludedTileCandidateCount).toBe(1);
    expect(() => scoreOrdinalEpochTileCpuV1({ state: next, readCurrent: () => gateContext(), tile })).toThrow('ORDINAL_EPOCH_STALE');
  });
  it('retires source ordinals and excludes them from the existing bitset gate', () => {
    const result = replayOrdinalEpochEventV1(initial(), { ...context, event: event() });
    expect(result.status).toBe('APPLIED');
    expect(result.state.retiredOrdinals).toEqual([0]);
    const gate = compileOrdinalEpochGateV1(result.state, gateContext(result.state.head.workspaceHeadRevision));
    expect(gate.filterTileOrdinals([0, 1], 2)).toEqual([1]);
    expect(() => compileOrdinalEpochGateV1(result.state, gateContext())).toThrow('ORDINAL_EPOCH_STALE');
    expect(replayOrdinalEpochEventV1(result.state, { ...context, event: event() }).status).toBe('DUPLICATE');
  });
  it('requires full resync on gaps, changed epochs and graph changes', () => {
    for (const input of [
      { ...context, event: event(2n) },
      { ...context, dagEpoch: 'dag:old', event: event() },
      { ...context, graphWatermark: 'graph:old', event: event() },
      { ...context, event: event(1n, 'GRAPH_EDGE_CHANGED') },
    ]) {
      const result = replayOrdinalEpochEventV1(initial(), input);
      expect(result.status).toBe('RESYNC_REQUIRED');
      expect(() => compileOrdinalEpochGateV1(result.state, gateContext())).toThrow('ORDINAL_EPOCH_STALE');
    }
  });
  it('rejects tampering and altered projection state', () => {
    expect(() => replayOrdinalEpochEventV1(initial(), { ...context, event: { ...event(), afterStateChecksum: sha('e') } })).toThrow('EVENT_CHECKSUM_MISMATCH');
    const state = initial();
    expect(() => compileOrdinalEpochGateV1({ ...state, eligibleOrdinals: [0] }, gateContext())).toThrow('ORDINAL_EPOCH_CHECKSUM_MISMATCH');
  });
  it('recovers a checkpoint without reviving retired candidates', () => {
    const next = replayOrdinalEpochEventV1(initial(), { ...context, event: event() }).state;
    const json = serializeOrdinalEpochReplayV1(next);
    const restored = restoreOrdinalEpochReplayV1(json);
    expect(restored).toEqual(next);
    expect(compileOrdinalEpochGateV1(restored, gateContext(next.head.workspaceHeadRevision)).filterTileOrdinals([0, 1], 2)).toEqual([1]);
    const altered = JSON.parse(json);
    altered.eligibleOrdinals = [0, 1];
    expect(() => restoreOrdinalEpochReplayV1(JSON.stringify(altered))).toThrow('ORDINAL_EPOCH_STATE_INVALID');
  });
});
