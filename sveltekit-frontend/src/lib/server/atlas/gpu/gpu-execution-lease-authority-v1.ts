import { randomUUID } from 'node:crypto';
import { createNvidiaSmiMemoryClient } from './nvidia-smi-memory-client.js';
import { admitGpuExecutionLeaseV1, gpuTelemetryAgeStatusV1, type GpuExecutionLeaseV1,
  type GpuMemoryTelemetryV1, type GpuResidencyBudgetV1 } from './gpu-residency-budget.js';

/** Single-process authority. The telemetry reader and budget planner must be trusted
 * host dependencies. A lease reserves admission capacity and cannot cap CUDA allocations. */
export function createGpuExecutionLeaseAuthorityV1(options: {
  readTelemetry: () => Promise<GpuMemoryTelemetryV1 | null>;
  planBudget: (telemetry: GpuMemoryTelemetryV1) => GpuResidencyBudgetV1;
  budgetRevision: string;
  maxTelemetryAgeMs: number;
  maxTtlMs: number;
  now?: () => number;
}) {
  if (!options.budgetRevision || !Number.isSafeInteger(options.maxTelemetryAgeMs) || options.maxTelemetryAgeMs < 1 ||
      !Number.isSafeInteger(options.maxTtlMs) || options.maxTtlMs < 1) throw Error('GPU_LEASE_POLICY_INVALID');
  const now = options.now ?? Date.now;
  let epoch = 0;
  let active: { lease: GpuExecutionLeaseV1; owner: string; expiresAt: number } | null = null;
  let acquiring = false;
  // Expiry invalidates execution authority but does not prove GPU memory was freed.
  // Keep the reservation until its owner explicitly releases it after cleanup.
  return {
    async acquire(input: { owner: string; requestedBytes: number; ttlMs: number }) {
      if (!input.owner || !Number.isSafeInteger(input.requestedBytes) || input.requestedBytes < 1 ||
          !Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1 || input.ttlMs > options.maxTtlMs)
        throw Error('GPU_LEASE_REQUEST_INVALID');
      if (active || acquiring) throw Error('GPU_LEASE_CONFLICT');
      acquiring = true;
      try {
        const telemetry = await options.readTelemetry();
        if (!telemetry || gpuTelemetryAgeStatusV1(telemetry, { nowMs: now(), maxAgeMs: options.maxTelemetryAgeMs }) !== 'FRESH')
          throw Error('GPU_LEASE_TELEMETRY_STALE');
        const budget = options.planBudget(telemetry);
        if (budget.telemetry !== telemetry) throw Error('GPU_LEASE_TELEMETRY_MISMATCH');
        const lease = admitGpuExecutionLeaseV1({ budget, budgetRevision: options.budgetRevision,
          leaseId: randomUUID(), leaseEpoch: ++epoch, executor: 'pytorch_cuda', requestedBytes: input.requestedBytes });
        if (lease.admission !== 'ALLOW') throw Error(lease.admission);
        active = { lease: { ...lease }, owner: input.owner, expiresAt: now() + input.ttlMs };
        return { lease: { ...lease }, expiresAt: active.expiresAt };
      } finally { acquiring = false; }
    },
    verify(input: { lease: GpuExecutionLeaseV1; owner: string; requiredBytes: number }) {
      return !!active && now() < active.expiresAt && active.owner === input.owner && Number.isSafeInteger(input.requiredBytes) && input.requiredBytes >= 0 &&
        active.lease.requestedBytes >= input.requiredBytes && Object.entries(active.lease).every(([key, value]) =>
          input.lease[key as keyof GpuExecutionLeaseV1] === value);
    },
    release(input: { leaseId: string; owner: string }) {
      if (!active || active.owner !== input.owner || active.lease.leaseId !== input.leaseId) return false;
      active = null;
      return true;
    },
  };
}

/** Connect the existing read-only telemetry client to the shared lease owner.
 * Keep one instance per GPU in the host; multiple processes require a shared authority. */
export function createNvidiaSmiGpuLeaseAuthorityV1(options: {
  deviceIndex: number; budgetRevision: string; maxTelemetryAgeMs: number; maxTtlMs: number;
  planBudget: (telemetry: GpuMemoryTelemetryV1) => GpuResidencyBudgetV1;
}) {
  if (!Number.isSafeInteger(options.deviceIndex) || options.deviceIndex < 0) throw Error('GPU_LEASE_DEVICE_INVALID');
  const client = createNvidiaSmiMemoryClient({ deviceIndex: options.deviceIndex });
  return createGpuExecutionLeaseAuthorityV1({ ...options, readTelemetry: () => client.readTelemetry() });
}

/** Adapter for the kernel's trusted verifier. Session IDs are the lease owners. */
export function createKernelGpuLeaseVerifierV1(authority: ReturnType<typeof createGpuExecutionLeaseAuthorityV1>) {
  return (input: { lease: GpuExecutionLeaseV1; session: { sessionId: string }; requiredBytes: number }) =>
    authority.verify({ lease: input.lease, owner: input.session.sessionId, requiredBytes: input.requiredBytes });
}
