import { describe, expect, it } from 'vitest';
import {
  buildGraphifyDeltaBatchV1,
  buildGraphifyDirtyBitsetV1,
  classifyGraphifySourceDeltaV1,
  detectSupersededSourceV1,
  isSourceOrdinalDirtyV1,
  replayWorkspaceEventsV1,
} from './graphify-delta-v1.js';
import {
  buildWorkspaceEventV1,
  createWorkspaceHeadV1,
  deriveWorkspaceHeadRevisionV1,
} from './workspace-event-sourcing-v1.js';

const digest = (n: string) => `sha256:${n.repeat(64)}`;
const source = (revision: string, content: string, sourceRef = 'src/claude.md') => ({ sourceRef, sourceRevision: revision, contentDigest: digest(content) });

describe('graphify delta v1', () => {
  it('classifies added, changed, unchanged, and deleted sources', () => {
    expect(classifyGraphifySourceDeltaV1(null, source('r1', 'a')).kind).toBe('ADDED');
    expect(classifyGraphifySourceDeltaV1(source('r1', 'a'), source('r2', 'b')).kind).toBe('CHANGED');
    expect(classifyGraphifySourceDeltaV1(source('r1', 'a'), source('r1', 'a')).kind).toBe('UNCHANGED');
    expect(classifyGraphifySourceDeltaV1(source('r1', 'a'), null).kind).toBe('DELETED');
  });

  it('sorts the delta batch and counts only affected sources', () => {
    const batch = buildGraphifyDeltaBatchV1({
      batchId: '00000000-0000-4000-8000-000000000010',
      workspaceId: 'repo:deeds-web-app',
      baseSnapshotRevision: digest('1'),
      previousHeadRevision: digest('2'),
      deltas: [
        classifyGraphifySourceDeltaV1(source('r1', 'a', 'z.ts'), source('r2', 'b', 'z.ts')),
        classifyGraphifySourceDeltaV1(null, source('r1', 'c', 'a.ts')),
        classifyGraphifySourceDeltaV1(source('r1', 'd', 'm.ts'), source('r1', 'd', 'm.ts')),
      ],
    });
    expect(batch.changedCount).toBe(1);
    expect(batch.addedCount).toBe(1);
    expect(batch.unchangedCount).toBe(1);
    expect(batch.deletedCount).toBe(0);
    expect(batch.deltas.map((delta) => delta.sourceRef)).toEqual(['a.ts', 'm.ts', 'z.ts']);
  });

  it('rejects stale source results and requires requeue', () => {
    const result = detectSupersededSourceV1(source('r1', 'a'), source('r2', 'b'));
    expect(result?.status).toBe('SOURCE_SUPERSEDED_DURING_BATCH');
    expect(result?.staleResultRejected).toBe(true);
    expect(result?.requeueRequired).toBe(true);
  });

  it('replays ordered events to the same head deterministically', () => {
    const baseSnapshotRevision = digest('1');
    const initial = createWorkspaceHeadV1({ workspaceId: 'repo:deeds-web-app', baseSnapshotRevision, deltaRootChecksum: digest('2') });
    const event1 = buildWorkspaceEventV1({
      eventId: '00000000-0000-4000-8000-000000000011', workspaceId: initial.workspaceId, sequence: 1n,
      baseSnapshotRevision, previousHeadRevision: initial.workspaceHeadRevision,
      workspaceHeadRevision: deriveWorkspaceHeadRevisionV1(baseSnapshotRevision, 1n, digest('3')),
      deltaRootChecksum: digest('3'), eventType: 'SOURCE_UPDATED', occurredAt: '2026-09-16T12:00:00.000Z',
      correlationId: '00000000-0000-4000-8000-000000000012', causationId: null, producerRevision: 'graphify-delta-v1',
      beforeStateChecksum: digest('4'), afterStateChecksum: digest('5'),
      participants: [{ role: 'SOURCE', canonicalId: 'src/claude.md', revision: digest('6'), relation: 'SUBJECT' }],
    });
    const first = replayWorkspaceEventsV1(initial, [event1]);
    const second = replayWorkspaceEventsV1(initial, [event1]);
    expect(first.workspaceHeadRevision).toBe(second.workspaceHeadRevision);
    expect(first.lastEventChecksum).toBe(second.lastEventChecksum);
  });

  it('builds a sparse Uint32Array + dense LSB0 dirty bitset with zeroed tail bits', () => {
    const deltas = [
      classifyGraphifySourceDeltaV1(null, { sourceRef: 'src/0-added.ts', sourceRevision: digest('1'), contentDigest: digest('1') }),
      classifyGraphifySourceDeltaV1(
        { sourceRef: 'src/1-unchanged.ts', sourceRevision: digest('2'), contentDigest: digest('2') },
        { sourceRef: 'src/1-unchanged.ts', sourceRevision: digest('2'), contentDigest: digest('2') },
      ),
      classifyGraphifySourceDeltaV1(
        { sourceRef: 'src/2-changed.ts', sourceRevision: digest('3'), contentDigest: digest('3') },
        { sourceRef: 'src/2-changed.ts', sourceRevision: digest('4'), contentDigest: digest('4') },
      ),
      classifyGraphifySourceDeltaV1({ sourceRef: 'src/3-deleted.ts', sourceRevision: digest('5'), contentDigest: digest('5') }, null),
    ];
    const batch = buildGraphifyDeltaBatchV1({
      batchId: '11111111-1111-4111-8111-111111111111',
      workspaceId: 'ws:test',
      baseSnapshotRevision: digest('a'),
      previousHeadRevision: digest('b'),
      deltas,
    });
    const mask = buildGraphifyDirtyBitsetV1(batch);
    expect(mask.totalSources).toBe(4);
    expect(mask.dirtyCount).toBe(3);
    expect(mask.unchangedCount).toBe(1);
    expect(Array.from(mask.dirtyOrdinals)).toEqual([0, 2, 3]);
    expect(mask.denseBitset.byteLength).toBe(1);
    expect(mask.denseBitset[0]).toBe(0b0000_1101);
    expect(isSourceOrdinalDirtyV1(mask.denseBitset, 0, 4)).toBe(true);
    expect(isSourceOrdinalDirtyV1(mask.denseBitset, 1, 4)).toBe(false);
    expect(isSourceOrdinalDirtyV1(mask.denseBitset, 2, 4)).toBe(true);
    expect(isSourceOrdinalDirtyV1(mask.denseBitset, 3, 4)).toBe(true);
    expect(isSourceOrdinalDirtyV1(mask.denseBitset, 4, 4)).toBe(false);
    expect(mask.canonicalAuthority).toBe(false);
    expect(mask.writesPerformed).toBe(false);
  });
});
