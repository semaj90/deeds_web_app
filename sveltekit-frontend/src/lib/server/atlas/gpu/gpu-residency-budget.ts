import {
  atlasCandidateBuckets,
  chooseCandidateBucket,
  type AtlasCandidateBucket,
} from '$lib/server/atlas/graph/graph-runtime-contracts.js';
import { ATLAS_CANONICAL_SEMANTIC_DIMENSION } from '$lib/server/atlas/retrieval/qdrant-semantic-projection.js';

const MIB = 1024 * 1024;

export type GpuTelemetrySource = 'rapids-sidecar-cupy' | 'cuda-runtime' | 'nvml' | 'nvidia-smi' | 'unavailable';

/**
 * HEADROOM-V2-03 source grade. Only a reading taken OUTSIDE the CUDA process is admission-grade.
 * `cudaMemGetInfo`-class sources (`cuda-runtime`, `rapids-sidecar-cupy`) follow the Windows WDDM Budget
 * and overstated free VRAM ~20x on this host: they are diagnostic only and never sufficient on their own.
 */
const ADMISSION_GRADE_GPU_TELEMETRY_SOURCES: ReadonlySet<GpuTelemetrySource> = new Set(['nvml', 'nvidia-smi']);

export function isAdmissionGradeGpuTelemetrySourceV1(source: GpuTelemetrySource): boolean {
  return ADMISSION_GRADE_GPU_TELEMETRY_SOURCES.has(source);
}

export interface GpuMemoryTelemetryV1 {
  schema: 'atlas.gpu-memory-telemetry.v1';
  source: GpuTelemetrySource;
  capturedAt: string;
  totalVramBytes: number;
  freeVramBytes: number;
  usedVramBytes: number;
  reservedVramBytes?: number;
  deviceName?: string | null;
}

export interface GpuResidencyPolicyV1 {
  schema: 'atlas.gpu-residency-policy.v1';
  safetyBytes: number;
  modelReservedBytes: number;
  kvReservedBytes: number;
  graphReservedBytes: number;
  semanticReservedBytes: number;
  workspaceReservedBytes: number;
  semanticCacheFraction: number;
  semanticVectorBytes: number;
  minimumLeaseBytesByBucket: Record<AtlasCandidateBucket, number>;
}

export interface GpuResidencyBudgetV1 {
  schema: 'atlas.gpu-residency-budget.v1';
  telemetry: GpuMemoryTelemetryV1 | null;
  policy: GpuResidencyPolicyV1;
  requestedCandidateCount: number;
  requestedCandidateBucket: AtlasCandidateBucket;
  totalReservedBytes: number;
  leaseableBytes: number;
  semanticCacheBudgetBytes: number;
  maxResidentVectors: number;
  maxCandidateBucket: AtlasCandidateBucket | null;
  executionTarget: 'gpu' | 'qdrant';
  degraded: boolean;
  reason: string;
}

export type GpuResidencyExecutorV1 =
  | 'pytorch_cuda'
  | 'cuvs'
  | 'tensorrt_rtx'
  | 'cutile'
  | 'directml'
  | 'webgpu'
  | 'llm_runtime';

export interface GpuExecutionLeaseV1 {
  schema: 'atlas.gpu-execution-lease.v1';
  leaseId: string;
  leaseEpoch: number;
  budgetRevision: string;
  executor: GpuResidencyExecutorV1;
  requestedBytes: number;
  activeReservedBytes: number;
  availableBytes: number;
  admission: 'ALLOW' | 'GPU_RESIDENCY_BUDGET_EXCEEDED' | 'GPU_RESIDENCY_TELEMETRY_UNAVAILABLE';
  reason: string;
  canonicalAuthority: false;
  writesPerformed: false;
}

export function assertGpuExecutionWithinBudgetV1(input: {
  requestedBytes: number;
  availableBytes: number;
  activeReservedBytes?: number;
}): void {
  if (!Number.isFinite(input.requestedBytes) || input.requestedBytes < 0) {
    throw new Error('GPU_RESIDENCY_REQUEST_BYTES_INVALID');
  }
  const activeReservedBytes = Number.isFinite(input.activeReservedBytes)
    ? Math.max(0, Math.trunc(input.activeReservedBytes as number))
    : 0;
  const availableBytes = Math.max(0, Math.trunc(input.availableBytes));
  if (Math.trunc(input.requestedBytes) > Math.max(0, availableBytes - activeReservedBytes)) {
    throw new Error('GPU_RESIDENCY_BUDGET_EXCEEDED');
  }
}

export function admitGpuExecutionLeaseV1(input: {
  budget: GpuResidencyBudgetV1;
  budgetRevision: string;
  leaseId: string;
  leaseEpoch: number;
  executor: GpuResidencyExecutorV1;
  requestedBytes: number;
  activeReservedBytes?: number;
}): GpuExecutionLeaseV1 {
  if (!input.leaseId.trim() || !input.budgetRevision.trim()) {
    throw new Error('GPU_RESIDENCY_LEASE_IDENTITY_UNQUALIFIED');
  }
  if (!Number.isInteger(input.leaseEpoch) || input.leaseEpoch < 1) {
    throw new Error('GPU_RESIDENCY_LEASE_EPOCH_INVALID');
  }
  if (!Number.isFinite(input.requestedBytes) || input.requestedBytes < 0) {
    throw new Error('GPU_RESIDENCY_REQUEST_BYTES_INVALID');
  }
  const activeReservedBytes = Number.isFinite(input.activeReservedBytes)
    ? Math.max(0, Math.trunc(input.activeReservedBytes as number))
    : 0;
  const availableBytes = Math.max(0, budgetLeaseableBytes(input.budget) - activeReservedBytes);
  const telemetryUnavailable = input.budget.telemetry === null || !isAdmissionGradeGpuTelemetrySourceV1(input.budget.telemetry.source);
  let overBudget = false;
  if (!telemetryUnavailable) {
    try {
      assertGpuExecutionWithinBudgetV1({ requestedBytes: input.requestedBytes, availableBytes });
    } catch (error) {
      if (error instanceof Error && error.message === 'GPU_RESIDENCY_BUDGET_EXCEEDED') overBudget = true;
      else throw error;
    }
  }
  const admission = telemetryUnavailable
    ? 'GPU_RESIDENCY_TELEMETRY_UNAVAILABLE'
    : overBudget
      ? 'GPU_RESIDENCY_BUDGET_EXCEEDED'
      : 'ALLOW';
  return {
    schema: 'atlas.gpu-execution-lease.v1',
    leaseId: input.leaseId,
    leaseEpoch: input.leaseEpoch,
    budgetRevision: input.budgetRevision,
    executor: input.executor,
    requestedBytes: Math.trunc(input.requestedBytes),
    activeReservedBytes,
    availableBytes,
    admission,
    reason: admission === 'ALLOW'
      ? 'GPU residency budget admits the requested lease.'
      : admission === 'GPU_RESIDENCY_BUDGET_EXCEEDED'
        ? 'Requested GPU residency exceeds the shared available budget.'
        : 'GPU telemetry is unavailable; no GPU lease may be admitted.',
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

function budgetLeaseableBytes(budget: GpuResidencyBudgetV1): number {
  return Math.max(0, Math.trunc(budget.leaseableBytes));
}

/**
 * Conservative RTX 3060 Ti defaults. The bucket thresholds intentionally include
 * cuVS/cuGraph/RMM/CUDA allocator headroom, not just the tiny candidate matrix.
 * They are policy values and should be tuned from runtime receipts, never treated
 * as hardware constants.
 */
export const DEFAULT_GPU_RESIDENCY_POLICY_V1: GpuResidencyPolicyV1 = {
  schema: 'atlas.gpu-residency-policy.v1',
  safetyBytes: 256 * MIB,
  modelReservedBytes: 0,
  kvReservedBytes: 0,
  graphReservedBytes: 0,
  semanticReservedBytes: 0,
  workspaceReservedBytes: 0,
  semanticCacheFraction: 0.5,
  semanticVectorBytes: ATLAS_CANONICAL_SEMANTIC_DIMENSION * 2, // semantic_768 FP16 resident cache
  minimumLeaseBytesByBucket: {
    32: 384 * MIB,
    64: 512 * MIB,
    128: 640 * MIB,
    256: 768 * MIB,
    512: 1024 * MIB,
  },
};

function finiteNonNegative(value: number | undefined, fallback = 0): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value as number)) : fallback;
}

export function mergeGpuResidencyPolicyV1(
  overrides: Partial<Omit<GpuResidencyPolicyV1, 'schema' | 'minimumLeaseBytesByBucket'>> & {
    minimumLeaseBytesByBucket?: Partial<Record<AtlasCandidateBucket, number>>;
  } = {},
): GpuResidencyPolicyV1 {
  const base = DEFAULT_GPU_RESIDENCY_POLICY_V1;
  const fraction = Number.isFinite(overrides.semanticCacheFraction)
    ? Math.max(0, Math.min(1, overrides.semanticCacheFraction as number))
    : base.semanticCacheFraction;

  return {
    schema: 'atlas.gpu-residency-policy.v1',
    safetyBytes: finiteNonNegative(overrides.safetyBytes, base.safetyBytes),
    modelReservedBytes: finiteNonNegative(overrides.modelReservedBytes, base.modelReservedBytes),
    kvReservedBytes: finiteNonNegative(overrides.kvReservedBytes, base.kvReservedBytes),
    graphReservedBytes: finiteNonNegative(overrides.graphReservedBytes, base.graphReservedBytes),
    semanticReservedBytes: finiteNonNegative(overrides.semanticReservedBytes, base.semanticReservedBytes),
    workspaceReservedBytes: finiteNonNegative(overrides.workspaceReservedBytes, base.workspaceReservedBytes),
    semanticCacheFraction: fraction,
    semanticVectorBytes: Math.max(1, finiteNonNegative(overrides.semanticVectorBytes, base.semanticVectorBytes)),
    minimumLeaseBytesByBucket: Object.fromEntries(
      atlasCandidateBuckets.map((bucket) => [
        bucket,
        finiteNonNegative(overrides.minimumLeaseBytesByBucket?.[bucket], base.minimumLeaseBytesByBucket[bucket]),
      ]),
    ) as Record<AtlasCandidateBucket, number>,
  };
}

/**
 * HEADROOM-V2-02: opt-in freshness for GPU telemetry. A reading older than `maxAgeMs`, dated in the
 * future, or with an unparseable `capturedAt` is not usable for admission (treated like missing
 * telemetry: fail over, never "last known good"). Callers that do not pass a freshness window keep the
 * previous behaviour. Source-grade rules (cudaMemGetInfo-class vs NVML) are deliberately NOT applied
 * here: the only live producer today is the CuPy sidecar (`rapids-sidecar-cupy`), so that would disable
 * GPU admission outright and is an operator decision (see HEADROOM-V2-02 in the lanes tasks.md).
 */
export interface GpuTelemetryFreshnessV1 {
  nowMs: number;
  maxAgeMs: number;
  /** When true, a non-admission-grade source (see `isAdmissionGradeGpuTelemetrySourceV1`) is rejected. */
  requireAdmissionGradeSource?: boolean;
}

export function gpuTelemetryAgeStatusV1(
  telemetry: GpuMemoryTelemetryV1,
  freshness: GpuTelemetryFreshnessV1,
): 'FRESH' | 'STALE' | 'INVALID_TIMESTAMP' {
  const captured = Date.parse(telemetry.capturedAt);
  if (Number.isNaN(captured)) return 'INVALID_TIMESTAMP';
  const age = freshness.nowMs - captured;
  return age >= 0 && age <= freshness.maxAgeMs ? 'FRESH' : 'STALE';
}

export function planGpuResidencyV1(
  telemetry: GpuMemoryTelemetryV1 | null,
  requestedCandidateCount: number,
  overrides: Parameters<typeof mergeGpuResidencyPolicyV1>[0] = {},
  freshness?: GpuTelemetryFreshnessV1,
): GpuResidencyBudgetV1 {
  const policy = mergeGpuResidencyPolicyV1(overrides);
  let telemetryRejection: 'STALE' | 'INVALID_TIMESTAMP' | 'UNTRUSTED_SOURCE' | null = null;
  if (telemetry && freshness) {
    const age = gpuTelemetryAgeStatusV1(telemetry, freshness);
    if (age !== 'FRESH') telemetryRejection = age;
    else if (freshness.requireAdmissionGradeSource && !isAdmissionGradeGpuTelemetrySourceV1(telemetry.source)) {
      telemetryRejection = 'UNTRUSTED_SOURCE';
    }
  }
  const rejectedSource = telemetry?.source;
  if (telemetryRejection) telemetry = null;
  const requestedCandidateBucket = chooseCandidateBucket(requestedCandidateCount);
  const totalReservedBytes =
    policy.modelReservedBytes +
    policy.kvReservedBytes +
    policy.graphReservedBytes +
    policy.semanticReservedBytes +
    policy.workspaceReservedBytes;

  if (!telemetry || telemetry.source === 'unavailable') {
    return {
      schema: 'atlas.gpu-residency-budget.v1',
      telemetry,
      policy,
      requestedCandidateCount,
      requestedCandidateBucket,
      totalReservedBytes,
      leaseableBytes: 0,
      semanticCacheBudgetBytes: 0,
      maxResidentVectors: 0,
      maxCandidateBucket: null,
      executionTarget: 'qdrant',
      degraded: true,
      reason:
        telemetryRejection === null
          ? 'GPU telemetry unavailable; fail over before allocating CUDA work.'
          : telemetryRejection === 'UNTRUSTED_SOURCE'
            ? `GPU telemetry source '${rejectedSource}' is diagnostic only, not admission-grade; fail over before allocating CUDA work.`
            : `GPU telemetry ${telemetryRejection === 'STALE' ? 'stale' : 'has an invalid timestamp'}; fail over before allocating CUDA work.`,
    };
  }

  const freeAfterSafety = Math.max(0, telemetry.freeVramBytes - policy.safetyBytes);
  const uncommittedFromTotal = Math.max(
    0,
    telemetry.totalVramBytes - totalReservedBytes - policy.safetyBytes,
  );
  const leaseableBytes = Math.min(freeAfterSafety, uncommittedFromTotal);

  const eligibleBuckets = atlasCandidateBuckets.filter(
    (bucket) =>
      bucket <= requestedCandidateBucket &&
      leaseableBytes >= policy.minimumLeaseBytesByBucket[bucket],
  );
  const maxCandidateBucket = eligibleBuckets.at(-1) ?? null;

  const semanticCacheBudgetBytes = Math.floor(
    Math.max(policy.semanticReservedBytes, leaseableBytes * policy.semanticCacheFraction),
  );
  const maxResidentVectors = Math.floor(semanticCacheBudgetBytes / policy.semanticVectorBytes);

  if (maxCandidateBucket === null) {
    return {
      schema: 'atlas.gpu-residency-budget.v1',
      telemetry,
      policy,
      requestedCandidateCount,
      requestedCandidateBucket,
      totalReservedBytes,
      leaseableBytes,
      semanticCacheBudgetBytes,
      maxResidentVectors,
      maxCandidateBucket: null,
      executionTarget: 'qdrant',
      degraded: true,
      reason: `GPU headroom ${Math.floor(leaseableBytes / MIB)} MiB is below the minimum 32-candidate lease.`,
    };
  }

  return {
    schema: 'atlas.gpu-residency-budget.v1',
    telemetry,
    policy,
    requestedCandidateCount,
    requestedCandidateBucket,
    totalReservedBytes,
    leaseableBytes,
    semanticCacheBudgetBytes,
    maxResidentVectors,
    maxCandidateBucket,
    executionTarget: 'gpu',
    degraded: maxCandidateBucket < requestedCandidateBucket,
    reason:
      maxCandidateBucket < requestedCandidateBucket
        ? `GPU pressure reduced bucket ${requestedCandidateBucket} -> ${maxCandidateBucket}; prefilter before CUDA scoring.`
        : `GPU lease admits requested bucket ${requestedCandidateBucket}.`,
  };
}

export function mibToBytes(mib: number): number {
  return Math.max(0, mib) * MIB;
}
