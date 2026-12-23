import { describe, expect, it } from 'vitest';
import { createGpuExecutionLeaseAuthorityV1 } from './gpu-execution-lease-authority-v1.js';
import { planGpuResidencyV1, type GpuMemoryTelemetryV1 } from './gpu-residency-budget.js';

describe('GPU execution lease authority', () => {
  it('fences concurrent, expired, forged and non-admission-grade leases', async () => {
    let now = 100000;
    const telemetry: GpuMemoryTelemetryV1 = { schema: 'atlas.gpu-memory-telemetry.v1', source: 'nvml',
      capturedAt: new Date(now).toISOString(), totalVramBytes: 8192 * 1024 ** 2,
      freeVramBytes: 7000 * 1024 ** 2, usedVramBytes: 1192 * 1024 ** 2 };
    const authority = createGpuExecutionLeaseAuthorityV1({ readTelemetry: async () => telemetry,
      planBudget: t => planGpuResidencyV1(t, 32), budgetRevision: 'test', maxTelemetryAgeMs: 1000,
      maxTtlMs: 500, now: () => now });
    const { lease } = await authority.acquire({ owner: 'session', requestedBytes: 1024, ttlMs: 100 });
    expect(authority.verify({ lease, owner: 'session', requiredBytes: 1024 })).toBe(true);
    expect(authority.verify({ lease: { ...lease, leaseEpoch: 99 }, owner: 'session', requiredBytes: 1 })).toBe(false);
    now += 101;
    expect(authority.verify({ lease, owner: 'session', requiredBytes: 1 })).toBe(false);
    await expect(authority.acquire({ owner: 'other', requestedBytes: 1, ttlMs: 10 })).rejects.toThrow('GPU_LEASE_CONFLICT');
    expect(authority.release({ leaseId: lease.leaseId, owner: 'other' })).toBe(false);
    expect(authority.release({ leaseId: lease.leaseId, owner: 'session' })).toBe(true);
    telemetry.source = 'cuda-runtime';
    await expect(authority.acquire({ owner: 'session', requestedBytes: 1, ttlMs: 10 })).rejects.toThrow('GPU_RESIDENCY_TELEMETRY_UNAVAILABLE');
    now += 1000;
    await expect(authority.acquire({ owner: 'session', requestedBytes: 1, ttlMs: 10 })).rejects.toThrow('GPU_LEASE_TELEMETRY_STALE');
  });
});
