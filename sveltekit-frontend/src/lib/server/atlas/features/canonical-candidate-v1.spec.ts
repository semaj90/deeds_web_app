// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_ORDINAL_MAX_UINT32,
  canonicalCandidateV1Schema,
  candidateOrdinalMapChecksum,
  candidateOrdinalMapV1Schema,
  compareUtf8,
  materializeCandidateOrdinalMap,
  materializeRevisionQualifiedSourceChunkOrdinalMapV1,
  materializeOpenSpecTaskOrdinalMapV1,
  openSpecTaskOrdinalMapV1Schema,
  ordinalUniverseMapV1Schema,
  assertOpenSpecTaskOrdinalMapIntegrityV1,
  assertOpenSpecTaskOrdinalMapReadbackV1,
  assertCandidateOrdinalMapIntegrityV1,
  resolveCanonicalCandidateByOrdinal,
  resolveParsedCandidateByOrdinal,
  buildCandidateReverseIndexV1,
  type CanonicalCandidateIdentityInput,
} from './canonical-candidate-v1.js';

function candidate(overrides: Partial<CanonicalCandidateIdentityInput> = {}): CanonicalCandidateIdentityInput {
  return {
    canonicalId: 'cand:1',
    packetKey: 'packet:1',
    sourceRef: null,
    treeNodeId: null,
    symbolVersionId: null,
    workspaceRevision: 'ws-r1',
    sourceRevision: 'src-r1',
    graphRevision: null,
    semanticRevision: null,
    degradedIdentity: false,
    evidenceRefs: [],
    representationBindings: [],
    ...overrides,
  };
}

describe('compareUtf8 — deterministic, non-locale ordering', () => {
  it('is not the same comparator as localeCompare for at least one real case', () => {
    // "a" < "B" under a plain byte/codepoint comparator (uppercase precedes lowercase in ASCII),
    // but many locale collations treat "a" and "B" case-insensitively or order them the other way.
    // This test exists to catch an accidental revert back to localeCompare.
    expect(compareUtf8('a', 'B')).toBeGreaterThan(0);
    expect('a'.localeCompare('B')).not.toBe(compareUtf8('a', 'B'));
  });

  it('orders ASCII strings the same way plain < would', () => {
    expect(compareUtf8('apple', 'banana')).toBeLessThan(0);
    expect(compareUtf8('banana', 'apple')).toBeGreaterThan(0);
    expect(compareUtf8('same', 'same')).toBe(0);
  });
});

describe('candidateOrdinalMapChecksum — deterministic regardless of key insertion order', () => {
  it('produces the identical checksum for objects with keys inserted in different orders', () => {
    const a = { z: 1, a: 2, m: 3 };
    const b = { a: 2, m: 3, z: 1 };
    expect(candidateOrdinalMapChecksum(a)).toBe(candidateOrdinalMapChecksum(b));
  });
});

describe('materializeCandidateOrdinalMap', () => {
  const baseInput = {
    candidateSnapshotRevision: 'snap-r1',
    workspaceRevision: 'ws-r1',
    producerRevision: 'prod-r1',
  };

  it('assigns dense ordinals 0..N-1 in deterministic canonicalId order', () => {
    const map = materializeCandidateOrdinalMap({
      ...baseInput,
      candidates: [
        candidate({ canonicalId: 'cand:zebra' }),
        candidate({ canonicalId: 'cand:apple' }),
      ],
    });
    expect(map.rowCount).toBe(2);
    expect(map.candidates[0].canonicalId).toBe('cand:apple');
    expect(map.candidates[0].candidateOrdinal).toBe(0);
    expect(map.candidates[1].canonicalId).toBe('cand:zebra');
    expect(map.candidates[1].candidateOrdinal).toBe(1);
  });

  it('keeps candidate snapshot revision distinct from workspace revision', () => {
    const map = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'sha256:candidate-set-r1',
      workspaceRevision: 'sha256:workspace-r7',
      producerRevision: 'prod-r1',
      candidates: [candidate({
        canonicalId: 'packet:a',
        packetKey: 'packet:a',
        sourceRef: 'src/a.ts',
        workspaceRevision: 'sha256:workspace-r7',
        sourceRevision: 'sha256:source-r3',
      })],
    });

    expect(map.candidateSnapshotRevision).toBe('sha256:candidate-set-r1');
    expect(map.workspaceRevision).toBe('sha256:workspace-r7');
    expect(map.candidates[0].candidateSnapshotRevision).toBe(map.candidateSnapshotRevision);
    expect(() => assertCandidateOrdinalMapIntegrityV1(map)).not.toThrow();
  });

  it('produces a byte-identical checksum across two runs with the same input in different array order', () => {
    const mapA = materializeCandidateOrdinalMap({
      ...baseInput,
      candidates: [candidate({ canonicalId: 'cand:a' }), candidate({ canonicalId: 'cand:b', packetKey: 'packet:2' })],
    });
    const mapB = materializeCandidateOrdinalMap({
      ...baseInput,
      candidates: [candidate({ canonicalId: 'cand:b', packetKey: 'packet:2' }), candidate({ canonicalId: 'cand:a' })],
    });
    expect(mapA.ordinalMapChecksum).toBe(mapB.ordinalMapChecksum);
  });

  it('rejects a duplicate canonicalId', () => {
    expect(() =>
      materializeCandidateOrdinalMap({
        ...baseInput,
        candidates: [candidate({ canonicalId: 'cand:dup' }), candidate({ canonicalId: 'cand:dup' })],
      })
    ).toThrow(/CANDIDATE_CANONICAL_ID_DUPLICATE/);
  });

  it('rejects a candidate whose workspaceRevision does not match the map input', () => {
    expect(() =>
      materializeCandidateOrdinalMap({
        ...baseInput,
        candidates: [candidate({ workspaceRevision: 'wrong-ws' })],
      })
    ).toThrow(/CANDIDATE_WORKSPACE_REVISION_MISMATCH/);
  });

  it('returns a map that already passes its own integrity assertion', () => {
    const map = materializeCandidateOrdinalMap({
      ...baseInput,
      candidates: [candidate({ canonicalId: 'cand:a' }), candidate({ canonicalId: 'cand:b', packetKey: 'packet:2' })],
    });
    expect(() => assertCandidateOrdinalMapIntegrityV1(map)).not.toThrow();
  });
});

describe('materializeRevisionQualifiedSourceChunkOrdinalMapV1', () => {
  it('fails closed when the current source/chunk cohort is unavailable', () => {
    expect(() => materializeRevisionQualifiedSourceChunkOrdinalMapV1({
      cohort: null,
      producerRevision: 'ordinal-producer-v1',
    })).toThrow('CURRENT_SOURCE_CHUNK_COHORT_UNAVAILABLE');
  });

  it('requires packet and source identity for every admitted candidate', () => {
    const sourceMap = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'snap-r1',
      workspaceRevision: 'ws-r1',
      producerRevision: 'source-producer-v1',
      candidates: [candidate({ canonicalId: 'cand:source', packetKey: 'packet:source', sourceRef: 'src/source.ts' })],
    });
    expect(() => materializeRevisionQualifiedSourceChunkOrdinalMapV1({
      cohort: {
        status: 'REVISION_QUALIFIED',
        workspaceRevision: 'ws-r1',
        candidateSnapshotRevision: 'snap-r1',
        sourceRevisionSetChecksum: 'source-set-checksum',
        candidates: [{ ...sourceMap.candidates[0], packetKey: null }],
      },
      producerRevision: 'ordinal-producer-v1',
    })).toThrow('PACKET_IDENTITY_REQUIRED');
  });

  it('delegates to deterministic ordinal materialization for a qualified cohort', () => {
    const base = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'snap-r1',
      workspaceRevision: 'ws-r1',
      producerRevision: 'source-producer-v1',
      candidates: [
        candidate({ canonicalId: 'cand:z', packetKey: 'packet:z', sourceRef: 'src/z.ts' }),
        candidate({ canonicalId: 'cand:a', packetKey: 'packet:a', sourceRef: 'src/a.ts' }),
      ],
    });
    const input = {
      cohort: {
        status: 'REVISION_QUALIFIED' as const,
        workspaceRevision: 'ws-r1',
        candidateSnapshotRevision: 'snap-r1',
        sourceRevisionSetChecksum: 'source-set-checksum',
        candidates: base.candidates,
      },
      producerRevision: 'ordinal-producer-v1',
    };
    const mapA = materializeRevisionQualifiedSourceChunkOrdinalMapV1(input);
    const mapB = materializeRevisionQualifiedSourceChunkOrdinalMapV1({
      ...input,
      cohort: { ...input.cohort, candidates: [...input.cohort.candidates].reverse() },
    });
    expect(mapA.ordinalMapChecksum).toBe(mapB.ordinalMapChecksum);
    expect(mapA.candidates.map((item) => item.packetKey)).toEqual(['packet:a', 'packet:z']);
  });
});

describe('assertCandidateOrdinalMapIntegrityV1 — catches corruption schema validation alone would miss', () => {
  const baseInput = {
    candidateSnapshotRevision: 'snap-r1',
    workspaceRevision: 'ws-r1',
    producerRevision: 'prod-r1',
  };

  function validMap() {
    return materializeCandidateOrdinalMap({
      ...baseInput,
      candidates: [candidate({ canonicalId: 'cand:a' }), candidate({ canonicalId: 'cand:b', packetKey: 'packet:2' })],
    });
  }

  it('rejects a declared rowCount that does not match the actual candidate array length', () => {
    const map = validMap();
    const corrupted = candidateOrdinalMapV1Schema.parse({ ...map, rowCount: 99 });
    expect(() => assertCandidateOrdinalMapIntegrityV1(corrupted)).toThrow(/ROW_COUNT_MISMATCH/);
  });

  it('rejects a broken ordinal sequence (candidateOrdinal not matching array index)', () => {
    const map = validMap();
    const shuffled = candidateOrdinalMapV1Schema.parse({
      ...map,
      candidates: [...map.candidates].reverse(),
    });
    expect(() => assertCandidateOrdinalMapIntegrityV1(shuffled)).toThrow(/ORDINAL_SEQUENCE_BROKEN/);
  });

  it('rejects a candidate whose workspaceRevision diverges from the map', () => {
    const map = validMap();
    const corrupted = candidateOrdinalMapV1Schema.parse({
      ...map,
      candidates: [
        { ...map.candidates[0], workspaceRevision: 'other-ws' },
        map.candidates[1],
      ],
    });
    expect(() => assertCandidateOrdinalMapIntegrityV1(corrupted)).toThrow(/WORKSPACE_REVISION_MISMATCH/);
  });

  it('rejects a candidate whose candidateSnapshotRevision diverges from the map', () => {
    const map = validMap();
    const corrupted = candidateOrdinalMapV1Schema.parse({
      ...map,
      candidates: [
        { ...map.candidates[0], candidateSnapshotRevision: 'other-snap' },
        map.candidates[1],
      ],
    });
    expect(() => assertCandidateOrdinalMapIntegrityV1(corrupted)).toThrow(/SNAPSHOT_REVISION_MISMATCH/);
  });

  it('rejects a stale checksum after the candidate list was mutated without recomputing it', () => {
    const map = validMap();
    const tampered = candidateOrdinalMapV1Schema.parse({
      ...map,
      candidates: [
        { ...map.candidates[0], evidenceRefs: ['injected-after-the-fact'] },
        map.candidates[1],
      ],
    });
    expect(() => assertCandidateOrdinalMapIntegrityV1(tampered)).toThrow(/CHECKSUM_MISMATCH/);
  });
});

describe('CANDIDATE_ORDINAL_MAX_UINT32 boundary', () => {
  it('accepts a candidateOrdinal at exactly the uint32 max', () => {
    expect(() =>
      canonicalCandidateV1Schema.parse({
        schema: 'atlas.canonical-candidate.v1',
        candidateOrdinal: CANDIDATE_ORDINAL_MAX_UINT32,
        canonicalId: 'cand:1',
        packetKey: 'packet:1',
        sourceRef: null,
        treeNodeId: null,
        symbolVersionId: null,
        workspaceRevision: 'ws-r1',
        sourceRevision: 'src-r1',
        graphRevision: null,
        semanticRevision: null,
        candidateSnapshotRevision: 'snap-r1',
        degradedIdentity: false,
        evidenceRefs: [],
        representationBindings: [],
      })
    ).not.toThrow();
  });

  it('rejects a candidateOrdinal one past the uint32 max', () => {
    expect(() =>
      canonicalCandidateV1Schema.parse({
        schema: 'atlas.canonical-candidate.v1',
        candidateOrdinal: CANDIDATE_ORDINAL_MAX_UINT32 + 1,
        canonicalId: 'cand:1',
        packetKey: 'packet:1',
        sourceRef: null,
        treeNodeId: null,
        symbolVersionId: null,
        workspaceRevision: 'ws-r1',
        sourceRevision: 'src-r1',
        graphRevision: null,
        semanticRevision: null,
        candidateSnapshotRevision: 'snap-r1',
        degradedIdentity: false,
        evidenceRefs: [],
        representationBindings: [],
      })
    ).toThrow();
  });
});

describe('resolveCanonicalCandidateByOrdinal — unaffected by the integrity-assertion change', () => {
  it('still resolves a valid ordinal after the comparator/integrity fix', () => {
    const map = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'snap-r1',
      workspaceRevision: 'ws-r1',
      producerRevision: 'prod-r1',
      candidates: [candidate({ canonicalId: 'cand:a' })],
    });
    const resolved = resolveCanonicalCandidateByOrdinal(map, 0);
    expect(resolved.canonicalId).toBe('cand:a');
  });
});

describe('OpenSpec TaskCard ordinal universe', () => {
  const taskFileHashes = {
    'openspec/changes/a/tasks.md': `sha256:${'a'.repeat(64)}`,
    'openspec/changes/b/tasks.md': `sha256:${'b'.repeat(64)}`,
  };
  const metadata = {
    taskFileHashes,
    workspaceRevision: 'workspace:fixture-r1',
    sourcePopulationChecksum: `sha256:${'c'.repeat(64)}`,
    producerRevision: 'openspec-task-ordinal-map-v1',
  };
  const cards = [
    { stableKey: 'task:z', taskRevision: 'task-block:z1', sourcePath: 'openspec/changes/b/tasks.md', sourceLine: 9, retrievalState: 'WAITING', claim: 'Later task' },
    { stableKey: 'task:a', taskRevision: 'task-block:a1', sourcePath: 'openspec/changes/a/tasks.md', sourceLine: 3, retrievalState: 'CURRENT', claim: 'Current task' },
  ];

  it('assigns deterministic dense task ordinals and binds file, block, workspace, source population, and card checksums', () => {
    const map = materializeOpenSpecTaskOrdinalMapV1({ ...metadata, taskCards: cards });
    expect(map.universeKind).toBe('OPENSPEC_TASKCARD');
    expect(map.candidates.map((row) => row.taskStableKey)).toEqual(['task:a', 'task:z']);
    expect(map.candidates.map((row) => row.candidateOrdinal)).toEqual([0, 1]);
    expect(map.candidates[0].taskRevision).toBe('task-block:a1');
    expect(map.candidates[0].sourceFileRevision).toBe(taskFileHashes['openspec/changes/a/tasks.md']);
    expect(map.candidates[0].workspaceRevision).toBe(metadata.workspaceRevision);
    expect(map.identityAuthority).toBe(false);
    expect(map.canonicalAuthority).toBe(false);
    expect(() => assertOpenSpecTaskOrdinalMapIntegrityV1(map)).not.toThrow();
  });

  it('replays byte-identically when source card order changes', () => {
    const first = materializeOpenSpecTaskOrdinalMapV1({ ...metadata, taskCards: cards });
    const second = materializeOpenSpecTaskOrdinalMapV1({ ...metadata, taskCards: [...cards].reverse() });
    expect(first).toEqual(second);
  });

  it('rejects duplicate task identities and missing source-file revision bindings', () => {
    expect(() => materializeOpenSpecTaskOrdinalMapV1({ ...metadata, taskCards: [cards[0], cards[0]] }))
      .toThrow(/DUPLICATE_STABLE_KEY/);
    expect(() => materializeOpenSpecTaskOrdinalMapV1({
      ...metadata,
      taskFileHashes: {},
      taskCards: [cards[0]],
    })).toThrow(/SOURCE_FILE_REVISION_MISSING/);
  });

  it('excludes historical or superseded cards from the default semantic universe', () => {
    expect(() => materializeOpenSpecTaskOrdinalMapV1({
      ...metadata,
      taskCards: [{ ...cards[0], retrievalState: 'SUPERSEDED' }],
    })).toThrow(/RETRIEVAL_STATE_NOT_INDEXABLE/);
  });

  it('detects row tampering and retains the existing packet map variant', () => {
    const taskMap = materializeOpenSpecTaskOrdinalMapV1({ ...metadata, taskCards: cards });
    expect(() => assertOpenSpecTaskOrdinalMapIntegrityV1({
      ...taskMap,
      candidates: [{ ...taskMap.candidates[0], taskRevision: 'other-task-revision' }, taskMap.candidates[1]],
    })).toThrow(/UNIVERSE_REVISION_MISMATCH|CHECKSUM_MISMATCH/);

    const packetMap = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'snap-r1',
      workspaceRevision: 'ws-r1',
      producerRevision: 'prod-r1',
      candidates: [candidate({ canonicalId: 'packet:candidate' })],
    });
    expect(ordinalUniverseMapV1Schema.parse({ universeKind: 'PACKET_CANDIDATE', ordinalMap: packetMap }).universeKind)
      .toBe('PACKET_CANDIDATE');
    expect(openSpecTaskOrdinalMapV1Schema.parse(taskMap)).toEqual(taskMap);
  });

  it('independently reads the bounded map back against source cards and rejects changed task revisions', () => {
    const map = materializeOpenSpecTaskOrdinalMapV1({ ...metadata, taskCards: cards });
    expect(() => assertOpenSpecTaskOrdinalMapReadbackV1({
      ordinalMap: map,
      taskCards: cards,
      taskFileHashes,
      workspaceRevision: metadata.workspaceRevision,
      sourcePopulationChecksum: metadata.sourcePopulationChecksum,
    })).not.toThrow();
    expect(() => assertOpenSpecTaskOrdinalMapReadbackV1({
      ordinalMap: map,
      taskCards: [{ ...cards[0], taskRevision: 'changed-block' }, cards[1]],
      taskFileHashes,
      workspaceRevision: metadata.workspaceRevision,
      sourcePopulationChecksum: metadata.sourcePopulationChecksum,
    })).toThrow(/ROW_MISMATCH/);
  });
});

describe('buildCandidateReverseIndexV1 — inverse retrieval LUT', () => {
  const build = (rows: Array<Partial<CanonicalCandidateIdentityInput>>) =>
    materializeCandidateOrdinalMap({
      candidates: rows.map((row) => candidate(row)),
      candidateSnapshotRevision: 'snap-r1',
      workspaceRevision: 'ws-r1',
      producerRevision: 'test',
    });

  it('resolves unique keys to the same ordinal as the forward map', () => {
    const map = build([
      { canonicalId: 'c:a', packetKey: 'p:a', sourceRef: 'src/a.ts' },
      { canonicalId: 'c:b', packetKey: 'p:b', sourceRef: 'src/b.ts' },
    ]);
    const index = buildCandidateReverseIndexV1(map);
    expect(index.canonicalAuthority).toBe(false);
    expect(index.lookup('canonicalId', 'c:b')).toEqual({ status: 'UNIQUE', candidateOrdinal: 1 });
    expect(index.lookup('packetKey', 'p:a')).toEqual({ status: 'UNIQUE', candidateOrdinal: 0 });
    expect(index.lookup('sourceRef', 'src/b.ts')).toEqual({ status: 'UNIQUE', candidateOrdinal: 1 });
    const back = resolveCanonicalCandidateByOrdinal(map, 1);
    expect(back.canonicalId).toBe('c:b');
  });

  it('reports duplicates as AMBIGUOUS and misses as NOT_FOUND (fail closed)', () => {
    const index = buildCandidateReverseIndexV1(build([
      { canonicalId: 'c:a', packetKey: 'p:a', sourceRef: 'src/shared.ts' },
      { canonicalId: 'c:b', packetKey: 'p:b', sourceRef: 'src/shared.ts' },
    ]));
    expect(index.lookup('sourceRef', 'src/shared.ts')).toEqual({ status: 'AMBIGUOUS', candidateOrdinals: [0, 1] });
    expect(index.lookup('packetKey', 'p:zzz')).toEqual({ status: 'NOT_FOUND' });
  });

  it('exact tuple lookup requires packetKey, sourceRef and sourceRevision to all match', () => {
    const index = buildCandidateReverseIndexV1(build([
      { canonicalId: 'c:a', packetKey: 'p:a', sourceRef: 'src/a.ts', sourceRevision: 'src-r1' },
    ]));
    expect(index.lookupExact({ packetKey: 'p:a', sourceRef: 'src/a.ts', sourceRevision: 'src-r1' }).status).toBe('UNIQUE');
    expect(index.lookupExact({ packetKey: 'p:a', sourceRef: 'src/a.ts', sourceRevision: 'src-r2' }).status).toBe('NOT_FOUND');
    expect(index.lookupExact({ packetKey: 'p:a', sourceRef: 'src/other.ts', sourceRevision: 'src-r1' }).status).toBe('NOT_FOUND');
  });

  it('rejects a tampered map', () => {
    const map = build([{ canonicalId: 'c:a', packetKey: 'p:a', sourceRef: 'src/a.ts' }]);
    expect(() => buildCandidateReverseIndexV1({ ...map, ordinalMapChecksum: 'f'.repeat(64) })).toThrow(/CHECKSUM_MISMATCH/);
  });

  it('resolveParsedCandidateByOrdinal resolves in O(1) and rejects invalid/corrupt ordinals', () => {
    const map = build([
      { canonicalId: 'c:a', packetKey: 'p:a', sourceRef: 'src/a.ts' },
      { canonicalId: 'c:b', packetKey: 'p:b', sourceRef: 'src/b.ts' },
    ]);
    expect(resolveParsedCandidateByOrdinal(map, 1).canonicalId).toBe('c:b');
    expect(() => resolveParsedCandidateByOrdinal(map, -1)).toThrow(/OUT_OF_RANGE/);
    expect(() => resolveParsedCandidateByOrdinal(map, 2)).toThrow(/OUT_OF_RANGE/);
    expect(() => resolveParsedCandidateByOrdinal(map, 0.5)).toThrow(/OUT_OF_RANGE/);
    const corrupt = { ...map, candidates: [{ ...map.candidates[0]!, candidateOrdinal: 9 }, map.candidates[1]!] };
    expect(() => resolveParsedCandidateByOrdinal(corrupt, 0)).toThrow(/CORRUPT/);
  });
});
