import { describe, expect, it } from 'vitest';
import { createSingleVramLeaseCoordinatorV1 } from '../tensors/vram-lease-coordinator-v1.js';
import { runSequentialGpuLifecycleV1 } from './sequential-gpu-lifecycle-v1.js';

describe('sequential-gpu-lifecycle-v1', () => {
  it('runs CPU_PREP -> EG2_TRT_RTX -> LLAMA_8090_SYNTHESIS sequentially with exclusive lease handoff', async () => {
    const order: string[] = [];
    const coordinator = createSingleVramLeaseCoordinatorV1({ totalVramMiB: 8192, minFreeVramMiB: 1536 });
    let freeMiB = 6200;

    const receipt = await runSequentialGpuLifecycleV1({
      runId: 'seq-gpu-test-1',
      coordinator,
      readVram: async () => ({ freeMiB, totalMiB: 8192, observedAtMs: 1000, slotsIdle: true }),
      cpuPrep: async () => {
        order.push('CPU_PREP');
        return { manifestRows: 100 };
      },
      eg2Indexing: {
        requestedMiB: 3500,
        run: async (lease) => {
          order.push(`EG2:${lease.runtimeId}`);
          expect(coordinator.getActiveLease(1000)?.runtimeId).toBe('tensorrt-rtx');
          return { embedded: 100 };
        },
      },
      llamaSynthesis: {
        requestedMiB: 5000,
        requireSlotsIdle: true,
        run: async (lease) => {
          order.push(`LLAMA:${lease.runtimeId}`);
          expect(coordinator.getActiveLease(1000)?.runtimeId).toBe('llama-8090');
          return { summaries: 5 };
        },
      },
    });

    expect(order).toEqual(['CPU_PREP', 'EG2:tensorrt-rtx', 'LLAMA:llama-8090']);
    expect(receipt.status).toBe('COMPLETED');
    expect(receipt.activeLeaseAfterRun).toBeNull();
    expect(receipt.writesPerformed).toBe(false);
    expect(receipt.canonicalAuthority).toBe(false);
    expect(receipt.receiptChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('blocks LLAMA_8090_SYNTHESIS when VRAM is insufficient or slots are busy and never leaks leases', async () => {
    const coordinator = createSingleVramLeaseCoordinatorV1({ totalVramMiB: 8192, minFreeVramMiB: 2000 });
    const receipt = await runSequentialGpuLifecycleV1({
      runId: 'seq-gpu-test-2',
      coordinator,
      readVram: async () => ({ freeMiB: 1800, totalMiB: 8192, observedAtMs: 2000, slotsIdle: false }),
      cpuPrep: async () => ({ ok: true }),
      llamaSynthesis: {
        requestedMiB: 5000,
        requireSlotsIdle: true,
        run: async () => ({ shouldNotRun: true }),
      },
    });

    expect(receipt.status).toBe('BLOCKED');
    expect(receipt.activeLeaseAfterRun).toBeNull();
    const llamaPhase = receipt.phases.find((p) => p.phase === 'LLAMA_8090_SYNTHESIS');
    expect(llamaPhase?.reason).toBe('SLOTS_NOT_IDLE');
  });

  it('honors AbortSignal cancellation before GPU phases', async () => {
    const controller = new AbortController();
    const receipt = await runSequentialGpuLifecycleV1({
      runId: 'seq-gpu-test-3',
      signal: controller.signal,
      readVram: async () => ({ freeMiB: 6200, totalMiB: 8192, observedAtMs: 3000, slotsIdle: true }),
      cpuPrep: async () => {
        controller.abort();
        return { abortedAfterCpu: true };
      },
      eg2Indexing: {
        requestedMiB: 3500,
        run: async () => ({ shouldNotRun: true }),
      },
    });

    expect(receipt.status).toBe('CANCELLED');
    expect(receipt.phases.map((p) => p.status)).toEqual(['COMPLETED', 'CANCELLED']);
    expect(receipt.activeLeaseAfterRun).toBeNull();
  });
});
