import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertKernelResponseIsNomination,
} from './atlas-kernel-session.js';
import { assertHostCasPreventsCompromisedMutation } from './atlas-kernel-security-hardening.js';
import { selectKernelExecutor } from './atlas-kernel-executor-registry.js';
import { runOptionalNativeWithFallback } from './atlas-native-c-abi-wrapper.js';
import {
  buildAtlasKernelExecutionReceiptV1,
  buildLinkedAlgorithmExecutionManifestV1,
  joinValidationMaterializationToReceipts,
} from './atlas-kernel-execution-receipts.js';

describe('Section 19 & 22: Worktree CAS, VRAM Stress, Full Receipt Chain & Rollback (19.4, 19.9, 19.10, 22.10)', () => {
  it('stops Python at AgenticFileMutationPlanV1 and applies CAS + validator + materializer on an isolated test worktree (19.4, 19.10)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wt-'));
    try {
      const targetFile = path.join(tmpDir, 'example.ts');
      const initialContent = 'export const x = 1;\n';
      fs.writeFileSync(targetFile, initialContent, 'utf8');
      const baseSha = crypto.createHash('sha256').update(initialContent, 'utf8').digest('hex');

      const plan = assertKernelResponseIsNomination({
        schema: 'atlas.agentic-file-mutation-plan.v1',
        requestId: 'req-wt-1',
        workspaceRevision: 'ws-wt-1',
        targetPath: 'example.ts',
        baseChecksumSha256: baseSha,
        operations: [{ kind: 'REPLACE_RANGE', startLine: 1, endLine: 1, content: 'export const x = 2;\n' }],
        evidenceRefs: ['example.ts#L1'],
        requiresRevisionCas: true,
        requiresExactSourceEvidence: true,
        requiresValidation: true,
        directWritePerformed: false,
      });

      // Python nomination must leave target file untouched
      expect(fs.readFileSync(targetFile, 'utf8')).toBe(initialContent);

      // Host CAS + validator + materializer
      const liveSha = crypto.createHash('sha256').update(fs.readFileSync(targetFile, 'utf8'), 'utf8').digest('hex');
      const approved = assertHostCasPreventsCompromisedMutation({
        plan,
        liveFileChecksumSha256: liveSha,
        validatorPassed: true,
      });
      if (approved.schema === 'atlas.agentic-file-mutation-plan.v1') {
        fs.writeFileSync(targetFile, approved.operations[0].content, 'utf8');
      }
      expect(fs.readFileSync(targetFile, 'utf8')).toBe('export const x = 2;\n');

      // 19.10 full receipt join
      const manifest = buildLinkedAlgorithmExecutionManifestV1({
        skillRevision: 'file-repair-v1',
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        representationRevision: 'rep-r1',
        geometryRole: 'exact_span',
        algorithm: 'cas_patch',
        executor: 'ts_host_materializer',
        device: 'cpu',
        modelOrRouter: 'policy-router-v1',
        serializationFormat: 'JSON',
        transport: 'local',
        cacheStatus: 'BYPASS',
        residencyTier: 'HOT',
        exactOrApproximate: 'EXACT',
      });
      const kernelReceipt = buildAtlasKernelExecutionReceiptV1({
        requestId: 'req-wt-1',
        sessionId: 'ks-wt-1',
        workflowId: 'wf-wt-1',
        workflowRevision: 1,
        inputArtifactChecksums: [baseSha],
        outputArtifactChecksums: [crypto.createHash('sha256').update(fs.readFileSync(targetFile, 'utf8'), 'utf8').digest('hex')],
        resourceUsage: { wallTimeMs: 2, cpuTimeMs: 1, peakMemoryBytes: 1024, gpuMemoryDeltaBytes: null, outputBytes: 64 },
        hostCallCount: 1,
        fallbackReason: null,
        warnings: [],
        exceptionType: null,
        producerRevision: 'test-wt-v1',
      });
      const joined = joinValidationMaterializationToReceipts({
        kernelReceipt,
        manifest,
        validationPassed: true,
        materialized: true,
        rollbackAvailable: true,
      });
      expect(joined.materialized).toBe(true);
      expect(joined.rollbackAvailable).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps canonical semantics invariant under VRAM pressure stress and supports clean rollback when disabled (19.9, 22.10)', () => {
    const pressures = [0.1, 0.5, 0.85, 0.86, 0.99];
    const decisions = pressures.map((vramPressure) =>
      selectKernelExecutor({
        family: 'semantic',
        vramPressure,
        residencyTier: 'HOT',
        gpuAvailable: true,
        admittedExecutors: ['cagra', 'qdrant'],
        parityVerifiedChallengers: ['cagra'],
      }),
    );
    expect(decisions.every((d) => d.logicalLane === 'semantic')).toBe(true);
    expect(decisions[0].executor).toBe('cagra');
    expect(decisions[3].executor).toBe('qdrant');
    expect(decisions[4].fallbackReason).toBe('GPU_PRESSURE_OR_COLD_RESIDENCY');

    // 22.10: Disabling governed kernel/native path restores legacy production owner with zero state repair
    const rollback = runOptionalNativeWithFallback({
      loadAndRunNative: () => {
        throw new Error('GOVERNED_KERNEL_DISABLED_BY_FLAG');
      },
      runFallback: () => ({ owner: 'legacy_search_runtime', canonicalStateRepaired: false }),
    });
    expect(rollback.backendUsed).toBe('CPU_SERVICE_FALLBACK');
    expect(rollback.value).toEqual({ owner: 'legacy_search_runtime', canonicalStateRepaired: false });
  });
});
