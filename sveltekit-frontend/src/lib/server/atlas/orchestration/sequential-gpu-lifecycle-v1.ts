/**
 * Sequential GPU Indexing-to-Synthesis Lifecycle Orchestrator (v1).
 *
 * Composes the existing `createSingleVramLeaseCoordinatorV1` owner so an 8 GiB GPU
 * never runs `:18094` (TensorRT-RTX EG2) and `:8090` (llama-server synthesis) in parallel.
 * Enforces bounded async execution, checkpoints, AbortSignal cancellation, independent
 * VRAM readback between phases, and checksummed receipts (`writesPerformed: false`).
 */

import { createHash } from 'node:crypto';
import {
  createSingleVramLeaseCoordinatorV1,
  type ActiveVramLeaseV1,
  type VramRuntimeId,
} from '../tensors/vram-lease-coordinator-v1.js';

export const SEQUENTIAL_GPU_LIFECYCLE_SCHEMA_V1 = 'atlas.sequential-gpu-lifecycle.v1' as const;

export type SequentialGpuPhaseIdV1 =
  | 'CPU_PREP'
  | 'EG2_TRT_RTX'
  | 'LLAMA_8090_SYNTHESIS'
  | 'VERIFY_RECEIPT';

export interface VramReadbackSnapshotV1 {
  readonly freeMiB: number;
  readonly totalMiB: number;
  readonly observedAtMs: number;
  readonly slotsIdle?: boolean;
}

export interface PhaseCheckpointV1 {
  readonly phase: SequentialGpuPhaseIdV1;
  readonly status: 'COMPLETED' | 'SKIPPED' | 'BLOCKED' | 'CANCELLED';
  readonly runtimeId: VramRuntimeId | null;
  readonly leaseId: string | null;
  readonly freeVramBeforeMiB: number | null;
  readonly freeVramAfterMiB: number | null;
  readonly reason: string | null;
  readonly detail: Record<string, unknown> | null;
}

export interface SequentialGpuLifecycleReceiptV1 {
  readonly schema: typeof SEQUENTIAL_GPU_LIFECYCLE_SCHEMA_V1;
  readonly runId: string;
  readonly status: 'COMPLETED' | 'BLOCKED' | 'CANCELLED';
  readonly phases: readonly PhaseCheckpointV1[];
  readonly activeLeaseAfterRun: ActiveVramLeaseV1 | null;
  readonly canonicalAuthority: false;
  readonly writesPerformed: false;
  readonly receiptChecksum: string;
}

export interface SequentialGpuLifecycleInputV1 {
  readonly runId: string;
  readonly coordinator?: ReturnType<typeof createSingleVramLeaseCoordinatorV1>;
  readonly readVram: () => Promise<VramReadbackSnapshotV1>;
  readonly signal?: AbortSignal;
  readonly cpuPrep: () => Promise<Record<string, unknown>>;
  readonly eg2Indexing?: {
    readonly requestedMiB: number;
    readonly ttlMs?: number;
    readonly run: (lease: ActiveVramLeaseV1, signal?: AbortSignal) => Promise<Record<string, unknown>>;
  };
  readonly llamaSynthesis?: {
    readonly requestedMiB: number;
    readonly ttlMs?: number;
    readonly requireSlotsIdle?: boolean;
    readonly run: (lease: ActiveVramLeaseV1, signal?: AbortSignal) => Promise<Record<string, unknown>>;
  };
}

function sha256Payload(payload: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex')}`;
}

export async function runSequentialGpuLifecycleV1(
  input: SequentialGpuLifecycleInputV1,
): Promise<SequentialGpuLifecycleReceiptV1> {
  if (!input.runId.trim()) throw new Error('SEQUENTIAL_GPU_RUN_ID_REQUIRED');

  const coordinator = input.coordinator ?? createSingleVramLeaseCoordinatorV1();
  const phases: PhaseCheckpointV1[] = [];
  let overallStatus: 'COMPLETED' | 'BLOCKED' | 'CANCELLED' = 'COMPLETED';

  const finalize = (): SequentialGpuLifecycleReceiptV1 => {
    const base = {
      schema: SEQUENTIAL_GPU_LIFECYCLE_SCHEMA_V1,
      runId: input.runId,
      status: overallStatus,
      phases,
      activeLeaseAfterRun: coordinator.getActiveLease(),
      canonicalAuthority: false as const,
      writesPerformed: false as const,
    };
    return {
      ...base,
      receiptChecksum: sha256Payload(base),
    };
  };

  // Phase A: Deterministic CPU Preparation (no GPU lease)
  if (input.signal?.aborted) {
    phases.push({
      phase: 'CPU_PREP',
      status: 'CANCELLED',
      runtimeId: null,
      leaseId: null,
      freeVramBeforeMiB: null,
      freeVramAfterMiB: null,
      reason: 'ABORTED_BEFORE_CPU_PREP',
      detail: null,
    });
    overallStatus = 'CANCELLED';
    return finalize();
  }

  const cpuDetail = await input.cpuPrep();
  phases.push({
    phase: 'CPU_PREP',
    status: 'COMPLETED',
    runtimeId: null,
    leaseId: null,
    freeVramBeforeMiB: null,
    freeVramAfterMiB: null,
    reason: null,
    detail: cpuDetail,
  });

  // Helper to run an exclusive GPU phase with pre/post VRAM readback and guaranteed release
  async function runGpuPhase(
    phase: 'EG2_TRT_RTX' | 'LLAMA_8090_SYNTHESIS',
    runtimeId: VramRuntimeId,
    spec: {
      readonly requestedMiB: number;
      readonly ttlMs?: number;
      readonly requireSlotsIdle?: boolean;
      readonly run: (lease: ActiveVramLeaseV1, signal?: AbortSignal) => Promise<Record<string, unknown>>;
    } | undefined,
  ): Promise<boolean> {
    if (!spec) {
      phases.push({
        phase,
        status: 'SKIPPED',
        runtimeId,
        leaseId: null,
        freeVramBeforeMiB: null,
        freeVramAfterMiB: null,
        reason: 'PHASE_NOT_CONFIGURED',
        detail: null,
      });
      return true;
    }

    if (input.signal?.aborted) {
      phases.push({
        phase,
        status: 'CANCELLED',
        runtimeId,
        leaseId: null,
        freeVramBeforeMiB: null,
        freeVramAfterMiB: null,
        reason: `ABORTED_BEFORE_${phase}`,
        detail: null,
      });
      overallStatus = 'CANCELLED';
      return false;
    }

    const before = await input.readVram();
    if (spec.requireSlotsIdle && before.slotsIdle === false) {
      phases.push({
        phase,
        status: 'BLOCKED',
        runtimeId,
        leaseId: null,
        freeVramBeforeMiB: before.freeMiB,
        freeVramAfterMiB: before.freeMiB,
        reason: 'SLOTS_NOT_IDLE',
        detail: null,
      });
      overallStatus = 'BLOCKED';
      return false;
    }

    const acquired = coordinator.acquireLease({
      runtimeId,
      requestedMiB: spec.requestedMiB,
      freeVramMiB: before.freeMiB,
      ttlMs: spec.ttlMs,
      exclusive: true,
      nowMs: before.observedAtMs,
    });
    if (!acquired.granted || !acquired.lease) {
      phases.push({
        phase,
        status: 'BLOCKED',
        runtimeId,
        leaseId: null,
        freeVramBeforeMiB: before.freeMiB,
        freeVramAfterMiB: before.freeMiB,
        reason: acquired.reason ?? 'VRAM_LEASE_DENIED',
        detail: null,
      });
      overallStatus = 'BLOCKED';
      return false;
    }

    const lease = acquired.lease;
    try {
      const detail = await spec.run(lease, input.signal);
      coordinator.releaseLease(lease.leaseId);
      const after = await input.readVram();
      phases.push({
        phase,
        status: 'COMPLETED',
        runtimeId,
        leaseId: lease.leaseId,
        freeVramBeforeMiB: before.freeMiB,
        freeVramAfterMiB: after.freeMiB,
        reason: null,
        detail,
      });
      return true;
    } catch (err) {
      coordinator.releaseLease(lease.leaseId);
      const after = await input.readVram();
      phases.push({
        phase,
        status: input.signal?.aborted ? 'CANCELLED' : 'BLOCKED',
        runtimeId,
        leaseId: lease.leaseId,
        freeVramBeforeMiB: before.freeMiB,
        freeVramAfterMiB: after.freeMiB,
        reason: err instanceof Error ? err.message : String(err),
        detail: null,
      });
      overallStatus = input.signal?.aborted ? 'CANCELLED' : 'BLOCKED';
      return false;
    }
  }

  // Phase B: Exclusive TensorRT-RTX EG2 Indexing
  const eg2Ok = await runGpuPhase('EG2_TRT_RTX', 'tensorrt-rtx', input.eg2Indexing);
  if (!eg2Ok) return finalize();

  // Phase C: Exclusive llama-server :8090 Synthesis (strictly after Phase B lease release)
  const llamaOk = await runGpuPhase('LLAMA_8090_SYNTHESIS', 'llama-8090', input.llamaSynthesis);
  if (!llamaOk) return finalize();

  // Phase D: Independent verification checkpoint
  const finalVram = await input.readVram();
  phases.push({
    phase: 'VERIFY_RECEIPT',
    status: 'COMPLETED',
    runtimeId: null,
    leaseId: null,
    freeVramBeforeMiB: finalVram.freeMiB,
    freeVramAfterMiB: finalVram.freeMiB,
    reason: null,
    detail: { activeLeaseCleared: coordinator.getActiveLease() === null },
  });

  return finalize();
}
