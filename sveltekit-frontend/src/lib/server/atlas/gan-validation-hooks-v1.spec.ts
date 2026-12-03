import { describe, expect, it } from 'vitest';
import {
  assertNapiBufferAlignmentV1,
  packSomRadixKeyV1,
  radixSortSomEntriesV1,
  runGanValidationHookV1,
} from './gan-validation-hooks-v1.js';
import type { HllRedisAdapter } from './telemetry/atlas-hll-telemetry.js';

function createMemoryHllAdapter(): HllRedisAdapter {
  const sets = new Map<string, Set<string>>();
  return {
    async pfadd(key, ...elements) {
      const s = sets.get(key) ?? new Set<string>();
      const before = s.size;
      for (const el of elements) s.add(el);
      sets.set(key, s);
      return s.size > before ? 1 : 0;
    },
    async pfcount(...keys) {
      const merged = new Set<string>();
      for (const key of keys) {
        for (const el of sets.get(key) ?? []) merged.add(el);
      }
      return merged.size;
    },
  };
}

describe('GAN Validation Hooks (Radix Sort + N-API Alignment + HLL + Worker)', () => {
  it('verifies N-API alignment, sorts SOM entries matching C++ radix_sort.hpp, and records monitoring-only HLL', async () => {
    const alignedBuf = new Uint8Array(256);
    const result = await runGanValidationHookV1({
      lane: 'web_worker',
      namespace: 'atlas',
      windowId: '2026-12-02',
      workflowId: 'wf-1',
      bufferView: alignedBuf,
      requiredAlignmentBytes: 256,
      somEntries: [
        { kmeansClusterId: 2, somBmuId: 10, candidateOrdinal: 5, sourceIndex: 0 },
        { kmeansClusterId: 1, somBmuId: 399, candidateOrdinal: 1, sourceIndex: 1 },
        { kmeansClusterId: 1, somBmuId: 5, candidateOrdinal: 9, sourceIndex: 2 },
      ],
      symbolIds: ['sym:a', 'sym:b', 'sym:a'],
      sourceRefs: ['src/a.ts', 'src/b.ts'],
      hllAdapter: createMemoryHllAdapter(),
    });

    expect(result.state).toBe('WIRED');
    expect(result.napiAlignment.aligned).toBe(true);
    expect(result.radixSortedCount).toBe(3);
    expect(result.radixFirstKeyHex).toBe(
      `0x${packSomRadixKeyV1(1, 5, 9).toString(16).padStart(16, '0')}`,
    );
    expect(result.hllTelemetry).toMatchObject({
      monitoringOnly: true,
      exactDedupAuthority: false,
      symbolCountEstimate: 2,
      sourceCountEstimate: 2,
      pfaddAttemptedCount: 3,
      pfaddConfirmedCount: 3,
    });
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(true);
  });

  it('fails closed to BLOCKED when N-API buffer offset or length is misaligned', async () => {
    const raw = new Uint8Array(64);
    const misalignedView = new Uint8Array(raw.buffer, 3, 16);
    expect(assertNapiBufferAlignmentV1(misalignedView, 16).aligned).toBe(false);

    const blocked = await runGanValidationHookV1({
      lane: 'service',
      namespace: 'atlas',
      windowId: '2026-12-02',
      workflowId: 'wf-bad',
      bufferView: misalignedView,
      requiredAlignmentBytes: 16,
      somEntries: [{ kmeansClusterId: 0, somBmuId: 0, candidateOrdinal: 0, sourceIndex: 0 }],
      symbolIds: ['sym:x'],
      sourceRefs: ['src/x.ts'],
    });
    expect(blocked.state).toBe('BLOCKED');
    expect(blocked.radixSortedCount).toBe(0);
    expect(blocked.napiAlignment.reason).toContain('NAPI_OFFSET_MISALIGNED');
    expect(blocked.hllTelemetry.pfaddAttemptedCount).toBe(0);
    expect(blocked.hllTelemetry.pfaddConfirmedCount).toBe(0);
    expect(blocked.writesPerformed).toBe(false);
  });

  it('rejects out-of-range SOM BMU IDs (>= 400)', () => {
    expect(() =>
      radixSortSomEntriesV1([
        { kmeansClusterId: 0, somBmuId: 400, candidateOrdinal: 0, sourceIndex: 0 },
      ]),
    ).toThrow(/INVALID_SOM_BMU_ID:400/);
  });

  it('distinguishes PFADD confirmed=0 (unchanged register) from PFADD failures without throwing', async () => {
    const unchangedAdapter = {
      pfadd: async () => 0,
      pfcount: async () => 2,
      pfmerge: async () => 'OK',
      expire: async () => 1,
    };
    const unchanged = await runGanValidationHookV1({
      lane: 'service',
      namespace: 'atlas',
      windowId: '2026-12-02',
      workflowId: 'wf-unchanged',
      bufferView: new Uint8Array(16),
      requiredAlignmentBytes: 16,
      somEntries: [{ kmeansClusterId: 0, somBmuId: 0, candidateOrdinal: 0, sourceIndex: 0 }],
      symbolIds: ['sym:a'],
      sourceRefs: ['src/a.ts'],
      hllAdapter: unchangedAdapter,
    });
    expect(unchanged.hllTelemetry).toMatchObject({
      pfaddAttemptedCount: 3,
      pfaddConfirmedCount: 3,
      pfaddChangedRegisterCount: 0,
      pfaddFailedCount: 0,
    });
    expect(unchanged.writesPerformed).toBe(true);

    const failingAdapter = {
      pfadd: async () => {
        throw new Error('VALKEY_UNAVAILABLE');
      },
      pfcount: async () => 0,
      pfmerge: async () => 'OK',
      expire: async () => 0,
    };
    const failed = await runGanValidationHookV1({
      lane: 'service',
      namespace: 'atlas',
      windowId: '2026-12-02',
      workflowId: 'wf-fail',
      bufferView: new Uint8Array(16),
      requiredAlignmentBytes: 16,
      somEntries: [{ kmeansClusterId: 0, somBmuId: 0, candidateOrdinal: 0, sourceIndex: 0 }],
      symbolIds: ['sym:a'],
      sourceRefs: ['src/a.ts'],
      hllAdapter: failingAdapter,
    });
    expect(failed.hllTelemetry).toMatchObject({
      pfaddAttemptedCount: 3,
      pfaddConfirmedCount: 0,
      pfaddChangedRegisterCount: 0,
      pfaddFailedCount: 3,
    });
    expect(failed.writesPerformed).toBe(false);
  });
});
