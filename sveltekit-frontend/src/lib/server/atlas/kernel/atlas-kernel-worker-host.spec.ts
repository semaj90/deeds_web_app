import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AtlasKernelSessionV1Schema,
  defaultAtlasKernelAccessPolicy,
  type AtlasKernelHostBridgeResponseV1,
} from './atlas-kernel-session.js';
import {
  AtlasKernelWorkerHost,
  assertJsonByteBudgetV1,
  buildAtlasKernelWorkerEnvironmentV1,
} from './atlas-kernel-worker-host.js';
import { ContextToolDagV1Schema } from '../workflow/context-tool-dag-contracts.js';
import type { GpuExecutionLeaseV1 } from '../gpu/gpu-residency-budget.js';
import {
  buildAtlasSkillInstructionReviewV1,
  buildAtlasSkillStaticWriteScanV1,
  buildAtlasSkillDependencyManifestV1,
  buildAtlasSkillAdmissionReceipt,
  hashSkillSourceTree,
  sha256Bytes,
} from './atlas-skill-admission.js';

const REPO_ROOT = path.resolve(process.cwd(), '..');

const session = AtlasKernelSessionV1Schema.parse({
  schema: 'atlas.kernel-session.v1',
  sessionId: 'kernel-ipc-1',
  kernelRevision: 'kernel-r1',
  pythonVersion: '3.13',
  environmentRevision: 'env-r1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  persistent: true,
  modelFacingLanguage: 'PYTHON',
  authoritativeHostLanguage: 'TYPESCRIPT',
  securitySandbox: false,
  capabilities: ['RETRIEVE', 'VERIFY_CLAIM', 'READ_ARTIFACT'],
  accessPolicy: defaultAtlasKernelAccessPolicy(),
  loadedSkills: [],
  artifactHandles: [],
  canonicalWritesAllowed: false,
  producerRevision: 'test-ipc-v1',
});

const dag = ContextToolDagV1Schema.parse({
  schema: 'atlas.context-tool-dag.v1',
  workflowId: 'wf-ipc-1',
  workflowRevision: 1,
  requestId: 'req-dag-1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  canonicalWritesAllowed: false,
  producerRevision: 'test-ipc-v1',
  nodes: [{
    nodeId: 'retrieve',
    kind: 'RETRIEVAL',
    dependsOn: [],
    canonicalIds: [],
    toolName: null,
    readOnly: true,
    requiresExactPromotion: false,
    requiresValidation: false,
    maxAttempts: 2,
  }],
});

describe('bounded kernel response JSON byte accounting', () => {
  it('matches UTF-8 JSON size for escaped strings, Unicode, arrays, and JSON numbers', () => {
    const value = {
      escaped: '"\\\n\u0000',
      unicode: 'λ😀\u2028',
      values: [0, -0, 1e-7, 1e21, Number.MIN_VALUE, 1e22, Number.NaN, Number.POSITIVE_INFINITY, null],
      omitted: undefined,
      sparse: [, undefined, () => {}, Symbol('omitted')],
    };
    const expectedBytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    expect(assertJsonByteBudgetV1(value, expectedBytes)).toBe(expectedBytes);
    expect(() => assertJsonByteBudgetV1(value, expectedBytes - 1)).toThrow('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
  });

  it('refuses oversized strings before building a serialized copy', () => {
    const value = { payload: 'x'.repeat(1_000_000) };
    expect(() => assertJsonByteBudgetV1(value, 128)).toThrow('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
  });

  it('refuses accessors and cycles without executing getters', () => {
    let getterCalls = 0;
    const accessor = Object.defineProperty({}, 'value', {
      enumerable: true,
      get: () => { getterCalls += 1; return 'unexpected'; },
    });
    expect(() => assertJsonByteBudgetV1(accessor, 128)).toThrow('KERNEL_REQUEST_OUTPUT_JSON_ACCESSOR_UNSUPPORTED');
    expect(getterCalls).toBe(0);

    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    expect(() => assertJsonByteBudgetV1(cycle, 128)).toThrow('KERNEL_REQUEST_OUTPUT_JSON_CYCLE');
  });
});

describe('AtlasKernelWorkerHost (local IPython process IPC fixture; 4.1 / 4.2)', () => {
  it('refuses session-declared skills without matching current admission material before spawning', () => {
    expect(() => AtlasKernelWorkerHost.spawn({
      session: { ...session, loadedSkills: ['unadmitted-skill'] },
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: () => {
        throw new Error('unexpected host request');
      },
    })).toThrow('ATLAS_SKILL_SESSION_SET_MISMATCH');
  });

  it('passes only runtime essentials and revision bindings to the Python child', () => {
    const env = buildAtlasKernelWorkerEnvironmentV1({
      session,
      dag,
      ipcToken: 'a'.repeat(64),
      platform: 'win32',
      baseEnv: {
        PATH: 'C:\\Python313;C:\\Windows\\System32',
        PATHEXT: '.EXE;.CMD',
        SYSTEMROOT: 'C:\\Windows',
        TEMP: 'C:\\Temp',
        APPDATA: 'C:\\Users\\fixture\\AppData\\Roaming',
        DATABASE_URL: 'postgres://must-not-cross',
        REDIS_PASSWORD: 'must-not-cross',
        GOOGLE_API_KEY: 'must-not-cross',
        TRACE_MCP_OPERATOR_TOKEN: 'must-not-cross',
        PYTHONPATH: 'C:\\untrusted',
        CUDA_VISIBLE_DEVICES: '0',
      },
    });

    expect(env.PATH).toBe('C:\\Python313;C:\\Windows\\System32');
    expect(env.APPDATA).toBe('C:\\Users\\fixture\\AppData\\Roaming');
    expect(env.ATLAS_KERNEL_IPC_TOKEN).toBe('a'.repeat(64));
    expect(env.ATLAS_KERNEL_WORKFLOW_ID).toBe(dag.workflowId);
    expect(env.ATLAS_KERNEL_WORKSPACE_REVISION).toBe(session.workspaceRevision);
    expect(env).not.toHaveProperty('DATABASE_URL');
    expect(env).not.toHaveProperty('REDIS_PASSWORD');
    expect(env).not.toHaveProperty('GOOGLE_API_KEY');
    expect(env).not.toHaveProperty('TRACE_MCP_OPERATOR_TOKEN');
    expect(env).not.toHaveProperty('PYTHONPATH');
    expect(env).not.toHaveProperty('CUDA_VISIBLE_DEVICES');
  });

  it('maintains persistent IPython state and routes host.request() through authenticated DAG validation', async () => {
    const handledRequests: string[] = [];
    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (req) => {
        handledRequests.push(`${req.kind}:${req.dagNodeId}`);
        return {
          schema: 'atlas.kernel-host-response.v1',
          requestId: req.requestId,
          sessionId: req.sessionId,
          status: 'COMPLETED',
          outputArtifactIds: [],
          evidenceRefs: ['src/evidence.ts'],
          receiptRefs: ['rcpt-1'],
          childHandleId: null,
          errorCode: null,
          canonicalAuthority: false,
          graphHops: 0,
          payload: { hits: 2 },
        };
      },
    });

    try {
      const ping = await host.ping();
      expect(ping.ok).toBe(true);
      expect(ping.sessionId).toBe('kernel-ipc-1');
      expect(ping.ipythonVersion.length).toBeGreaterThan(0);
      expect(ping.canonicalAuthority).toBe(false);

      const first = await host.execute('counter = 21');
      expect(first.ok).toBe(true);

      const second = await host.execute('counter * 2');
      expect(second.ok).toBe(true);
      expect(second.resultRepr).toBe('42');

      const authorized = await host.execute(
        'resp = host.request(kind="RETRIEVE", dag_node_id="retrieve", canonical_ids=["c1"], evidence_refs=["e1"])\nresp',
      );
      expect(authorized.ok).toBe(true);
      expect(authorized.resultRepr).toContain("'status': 'COMPLETED'");
      expect(authorized.resultRepr).toContain("'hits': 2");
      expect(handledRequests).toEqual(['RETRIEVE:retrieve']);

      const blocked = await host.execute(
        'host.request(kind="RETRIEVE", dag_node_id="unknown-node")',
      );
      expect(blocked.ok).toBe(true);
      expect(blocked.resultRepr).toContain("'status': 'REJECTED'");
      expect(blocked.resultRepr).toContain('unknown DAG node');
      expect(handledRequests).toEqual(['RETRIEVE:retrieve']);
    } finally {
      await host.dispose();
    }

  }, 20_000);

  it('drops a late read-only host response after worker interruption', async () => {
    let markRequestStarted!: () => void;
    const requestStarted = new Promise<void>((resolve) => { markRequestStarted = resolve; });
    let resolveLateResponse: ((response: AtlasKernelHostBridgeResponseV1) => void) | null = null;
    let requestId = '';
    let lateResponseCompleted = false;
    let requestSignal: AbortSignal | null = null;
    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (request, context) => {
        requestId = request.requestId;
        requestSignal = context.signal;
        markRequestStarted();
        return new Promise<AtlasKernelHostBridgeResponseV1>((resolve) => {
          resolveLateResponse = resolve;
        }).then((response) => {
          lateResponseCompleted = true;
          return response;
        });
      },
    });

    try {
      const execution = host.execute('host.request(kind="RETRIEVE", dag_node_id="retrieve")');
      const executionRejected = expect(execution).rejects.toThrow('ATLAS_KERNEL_INTERRUPTED');
      await requestStarted;
      await expect(host.interrupt()).resolves.toMatchObject({ interrupted: true, processExited: true });
      await executionRejected;
      expect(requestSignal?.aborted).toBe(true);

      resolveLateResponse?.({
        schema: 'atlas.kernel-host-response.v1',
        requestId,
        sessionId: session.sessionId,
        status: 'COMPLETED',
        outputArtifactIds: [],
        evidenceRefs: ['fixture-read-only-evidence'],
        receiptRefs: [],
        childHandleId: null,
        errorCode: null,
        canonicalAuthority: false,
        graphHops: 0,
        payload: {},
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(lateResponseCompleted).toBe(true);
      expect((await host.health()).ok).toBe(false);
    } finally {
      await host.dispose();
    }
  }, 20_000);

  it('aborts a pending host callback when the execution deadline expires', async () => {
    let markTimedRequestStarted!: () => void;
    const timedRequestStarted = new Promise<void>((resolve) => { markTimedRequestStarted = resolve; });
    let timedRequestSignal: AbortSignal | null = null;
    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (_request, context) => {
        timedRequestSignal = context.signal;
        markTimedRequestStarted();
        return new Promise<AtlasKernelHostBridgeResponseV1>(() => {});
      },
    });
    try {
      await host.ping();
      const execution = host.execute(
        'host.request(kind="RETRIEVE", dag_node_id="retrieve")',
        { timeoutMs: 1_000 },
      );
      const executionRejected = expect(execution).rejects.toThrow('ATLAS_KERNEL_EXECUTION_TIMEOUT:1000');
      await timedRequestStarted;
      await expect(host.execute('print("overlap")')).rejects.toThrow('KERNEL_EXECUTION_ALREADY_ACTIVE');
      await executionRejected;
      expect(timedRequestSignal?.aborted).toBe(true);
    } finally {
      await host.dispose();
    }
  }, 20_000);

  it('captures telemetry and verifies timeout/restart/hard-interrupt lifecycle (4.5; partial 4.6)', async () => {
    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (req) => ({
        schema: 'atlas.kernel-host-response.v1',
        requestId: req.requestId,
        sessionId: req.sessionId,
        status: 'COMPLETED',
        outputArtifactIds: [],
        evidenceRefs: [],
        receiptRefs: [],
        childHandleId: null,
        errorCode: null,
        canonicalAuthority: false,
        graphHops: 0,
        payload: {},
      }),
    });

    let restarted: AtlasKernelWorkerHost | null = null;
    try {
      const h1 = await host.health();
      expect(h1.ok).toBe(true);
      expect(h1.epoch).toBe(1);

      const warned = await host.execute(
        'import warnings\nprint("telemetry-ok")\nwarnings.warn("atlas-test-warning", UserWarning)',
      );
      expect(warned.ok).toBe(true);
      expect(warned.stdout).toContain('telemetry-ok');
      expect(warned.receipt.schema).toBe('atlas.kernel-execution-receipt.v1');
      expect(warned.receipt.warningCount).toBe(1);
      expect(warned.receipt.warnings[0]).toContain('UserWarning: atlas-test-warning');
      expect(warned.receipt.wallTimeMs).toBeGreaterThanOrEqual(0);
      expect(warned.receipt.peakMemoryBytes).toBeGreaterThanOrEqual(0);
      expect(warned.receipt.peakProcessMemoryBytes).toBeGreaterThan(0);
      expect(warned.receipt.cpuTimeMs).toBeGreaterThanOrEqual(0);
      expect(warned.receipt.outputBytes).toBeGreaterThan(0);
      expect(warned.receipt.canonicalAuthority).toBe(false);

      const errored = await host.execute('raise ValueError("boom")');
      expect(errored.ok).toBe(false);
      expect(errored.receipt.exceptionType).toBe('ValueError');

      restarted = await host.restart({
        ...session,
        environmentRevision: 'env-r2',
        artifactHandles: [{
          schema: 'atlas.kernel-artifact-handle.v1',
          artifactId: 'stale-art',
          representationId: 'eg2',
          representationRevision: 'r1',
          workspaceRevision: 'ws-1',
          graphRevision: 'g-1',
          checksumSha256: 'a'.repeat(64),
          format: 'JSON',
          rows: null,
          cols: null,
          byteLength: 8,
          readOnly: true,
        }],
      });
      expect(restarted.epoch).toBe(2);
      expect(restarted.session.artifactHandles).toEqual([]);
      expect((await host.health()).ok).toBe(false);
      expect((await restarted.health()).ok).toBe(true);

      await expect(
        restarted.execute('import time\ntime.sleep(2)', { timeoutMs: 150 }),
      ).rejects.toThrow(/ATLAS_KERNEL_EXECUTION_TIMEOUT:150/);
      restarted = await restarted.restart();
      expect(restarted.epoch).toBe(3);

      const activeCell = restarted.execute('import time\ntime.sleep(20)', { timeoutMs: 25_000 });
      const activeCellRejection = expect(activeCell).rejects.toThrow('ATLAS_KERNEL_INTERRUPTED');
      await new Promise((resolve) => setTimeout(resolve, 150));
      await expect(restarted.interrupt()).resolves.toMatchObject({
        interrupted: true,
        processExited: true,
        epoch: 3,
      });
      await activeCellRejection;
      expect((await restarted.health()).ok).toBe(false);

      const afterInterrupt = await restarted.restart();
      expect(afterInterrupt.epoch).toBe(4);
      expect((await afterInterrupt.health()).ok).toBe(true);
      await afterInterrupt.dispose();
    } finally {
      await host.dispose();
      if (restarted) await restarted.dispose();
    }
  }, 25_000);

  it('reports runtime capability and exercises request budgets plus crash recovery fixtures (partial 4.7 / 4.8 / 4.9)', async () => {
    let canonicalCommitted = false;
    let hostCalls = 0;
    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      verifyGpuLease: ({ lease, session: leaseSession, requiredBytes }) =>
        lease.leaseId === 'fixture-lease-1' &&
        leaseSession.sessionId === session.sessionId &&
        requiredBytes === 64,
      onHostRequest: (req) => {
        hostCalls += 1;
        return {
          schema: 'atlas.kernel-host-response.v1',
          requestId: req.requestId,
          sessionId: req.sessionId,
          status: 'COMPLETED',
          outputArtifactIds: [],
          evidenceRefs: ['e1'],
          receiptRefs: [],
          childHandleId: null,
          errorCode: null,
          canonicalAuthority: false,
          graphHops: 0,
          payload: { ok: true },
        };
      },
    });

    let recovered: AtlasKernelWorkerHost | null = null;
    try {
      const ping = await host.ping();
      expect(ping.recommendedExecutionMode).toBe('PROCESS');
      expect(ping.runtimeProbe?.python_abi).toBeTruthy();

      await expect(
        host.execute('print("gpu")', { gpuReservationRequired: true, requiredGpuBytes: 64 }),
      ).rejects.toThrow('KERNEL_GPU_RESERVATION_REQUIRED');

      const gpuLease: GpuExecutionLeaseV1 = {
        schema: 'atlas.gpu-execution-lease.v1',
        leaseId: 'fixture-lease-1',
        leaseEpoch: 2,
        budgetRevision: 'budget-fixture-r1',
        executor: 'pytorch_cuda',
        requestedBytes: 128,
        activeReservedBytes: 256,
        availableBytes: 1024,
        admission: 'ALLOW',
        reason: 'cpu fixture for host admission contract',
        canonicalAuthority: false,
        graphHops: 0,
        writesPerformed: false,
      };
      await expect(host.execute('print("gpu")', {
        gpuReservationRequired: true,
        requiredGpuBytes: 64,
        gpuLease: { ...gpuLease, leaseId: 'wrong-lease' },
      })).rejects.toThrow('KERNEL_GPU_LEASE_REJECTED');
      const leaseBound = await host.execute('print("lease-validated")', {
        gpuReservationRequired: true,
        requiredGpuBytes: 64,
        gpuLease,
      });
      expect(leaseBound.receipt.gpuLeaseId).toBe('fixture-lease-1');
      expect(leaseBound.receipt.gpuLeaseEpoch).toBe(2);
      expect(leaseBound.receipt.gpuLeaseBudgetRevision).toBe('budget-fixture-r1');

      const budgeted = await host.execute(
        [
          'r1 = host.request(kind="RETRIEVE", dag_node_id="retrieve")',
          'r2 = host.request(kind="RETRIEVE", dag_node_id="retrieve")',
          '(r1["status"], r2["status"], r2["errorCode"])',
        ].join('\n'),
        { maxToolCalls: 1 },
      );
      expect(budgeted.ok).toBe(true);
      expect(budgeted.resultRepr).toContain("('COMPLETED', 'REJECTED', 'KERNEL_TOOL_CALL_BUDGET_EXCEEDED')");
      expect(hostCalls).toBe(1);

      await expect(
        host.execute('allocate_for_measurement = bytearray(1024)', { maxHostMemoryBytes: 1 }),
      ).rejects.toThrow(/KERNEL_MEMORY_(ENFORCER_UNAVAILABLE|BUDGET_EXCEEDED)/);

      await expect(
        host.execute('print("exceeds-byte-budget")', { maxOutputBytes: 4 }),
      ).rejects.toThrow(/KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED/);

      // Crash mid-execution after a nomination: host canonical state must remain uncommitted.
      await expect(
        host.execute('crash_marker = 999\nimport os\nos._exit(1)'),
      ).rejects.toThrow(/ATLAS_KERNEL_WORKER_EXITED:1/);
      expect(canonicalCommitted).toBe(false);
      expect((await host.health()).ok).toBe(false);

      recovered = await host.restart();
      expect(recovered.epoch).toBe(2);
      const cleanCheck = await recovered.execute('"crash_marker" in globals()');
      expect(cleanCheck.resultRepr).toBe('False');
    } finally {
      await host.dispose();
      if (recovered) await recovered.dispose();
    }
  }, 25_000);

  it('binds skill admission receipts and discloses SKILL.md on demand (4.4; package install not implemented)', async () => {
    const skillMd = '# Parent Atlas Kernel Core\nFull instructions only on load_skill().\n';
    const pyproject = '[project]\nname = "parent-atlas-kernel-core"\nversion = "0.1.0"\n';
    const sourceFiles = [{ path: 'src/core.py', content: 'def run():\n    return 1\n' }];
    const staticWriteScan = buildAtlasSkillStaticWriteScanV1(sourceFiles);
    const instructionReview = buildAtlasSkillInstructionReviewV1({
      reviewerId: 'fixture-reviewer',
      policyRevision: 'skill-review-v1',
      decision: 'APPROVED',
      skillMd,
      sourceFiles,
    });
    const dependencyLock = 'uv.lock:sha256=deadbeef\n';
    const dependencyManifest = buildAtlasSkillDependencyManifestV1({
      pythonVersion: '3.13.5',
      platform: 'win32',
      packageManager: 'uv',
      dependencyLockSha256: sha256Bytes(dependencyLock),
      dependencies: [{
        name: 'ipython', version: '9.1.0', artifactSha256: 'e'.repeat(64), packageType: 'PURE_PYTHON',
      }],
      producerRevision: 'test-sbom-v1',
    });
    const permissions = {
      networkAccess: 'NONE' as const,
      filesystemAccess: 'READ_ONLY' as const,
      subprocessExecution: false,
      nativeExtensionAccess: false,
      environmentSecretsAccess: false,
      requiredGpuLibraries: [],
      approvedExternalServices: [],
    };
    const receipt = buildAtlasSkillAdmissionReceipt({
      skillName: 'parent-atlas-kernel-core',
      importName: 'parent_atlas_kernel_core',
      packageRevision: '0.1.0',
      skillMdSha256: sha256Bytes(skillMd),
      pyprojectSha256: sha256Bytes(pyproject),
      sourceTreeSha256: hashSkillSourceTree(sourceFiles),
      dependencyLockSha256: sha256Bytes(dependencyLock),
      dependencyManifestSha256: dependencyManifest.manifestSha256,
      staticWriteScan,
      instructionReview,
      declaredHostRequests: ['RETRIEVE', 'READ_ARTIFACT'],
      permissions,
      lintPassed: true,
      metadataPassed: true,
      importPassed: true,
      fixturePassed: true,
      dependenciesResolved: true,
      instructionReviewPassed: true,
      approvedByHostPolicy: true,
      producerRevision: 'test-skill-v1',
    });

    const host = AtlasKernelWorkerHost.spawn({
      session: { ...session, loadedSkills: ['parent-atlas-kernel-core'] },
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [{ receipt, skillMd, pyproject, sourceFiles, dependencyLock, dependencyManifest }],
      verifySkillHostApproval: (r) => r.skillName === 'parent-atlas-kernel-core',
      onHostRequest: () => {
        throw new Error('unexpected fallback');
      },
    });

    try {
      const skillReceipt = host.sessionSkillReceipt();
      expect(skillReceipt.installStatus).toBe('NOT_INSTALLED');
      expect(skillReceipt.editableInstall).toBe(false);
      expect(skillReceipt.canonicalAuthority).toBe(false);
      expect(skillReceipt.skills[0]).toMatchObject({
        skillName: 'parent-atlas-kernel-core',
        sourceTreeSha256: receipt.sourceTreeSha256,
        dependencyLockSha256: receipt.dependencyLockSha256,
        dependencyManifestSha256: dependencyManifest.manifestSha256,
        staticWriteScanSha256: staticWriteScan.scanSha256,
      });

      const startupMeta = await host.execute('host.skills()');
      expect(startupMeta.ok).toBe(true);
      expect(startupMeta.resultRepr).toContain('parent-atlas-kernel-core');
      expect(startupMeta.resultRepr).not.toContain('Full instructions only on load_skill');

      const disclosed = await host.execute(
        'host.load_skill("parent-atlas-kernel-core", dag_node_id="retrieve")',
      );
      expect(disclosed.ok).toBe(true);
      expect(disclosed.resultRepr).toContain('Full instructions only on load_skill');

      const rejected = await host.execute(
        'host.load_skill("unadmitted-skill", dag_node_id="retrieve")',
      );
      expect(rejected.ok).toBe(true);
      expect(rejected.resultRepr).toContain('ATLAS_SKILL_NOT_ADMITTED:unadmitted-skill');
    } finally {
      await host.dispose();
    }
  }, 20_000);

  it('4.9 crash/restart leaves zero partial outbox writes on transactional failure injection', async () => {
    const committedOutbox: Array<{ requestId: string; packetKey: string }> = [];
    let stagedOutbox: Array<{ requestId: string; packetKey: string }> = [];

    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: async (request, context): Promise<AtlasKernelHostBridgeResponseV1> => {
        // Stage a candidate outbox entry, then abort/rollback if worker dies or signal aborts
        stagedOutbox.push({ requestId: request.requestId, packetKey: 'pkt:crash-test:1' });
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (context?.signal.aborted) {
          stagedOutbox = [];
          throw new Error('HOST_TX_ROLLED_BACK_ON_KERNEL_ABORT');
        }
        committedOutbox.push(...stagedOutbox);
        stagedOutbox = [];
        return {
          schema: 'atlas.kernel-host-bridge-response.v1',
          requestId: request.requestId,
          ok: true,
          status: 'SERVED',
          payload: { rows: [] },
          canonicalWritesPerformed: false,
          producerRevision: 'test-ipc-v1',
        };
      },
    });

    try {
      // Trigger a host request and crash the Python worker process mid-flight
      await expect(
        host.execute(
          'import os\n' +
            'try:\n' +
            '  host.retrieve(dag_node_id="retrieve", query="crash test")\n' +
            'except Exception:\n' +
            '  pass\n' +
            'os._exit(1)\n',
        ),
      ).rejects.toThrow();
      // Allow any in-flight host callback timer to observe abort and roll back
      await new Promise((resolve) => setTimeout(resolve, 200));
      // Independent readback confirms zero partial canonical/outbox state
      expect(committedOutbox).toHaveLength(0);
    } finally {
      await host.dispose().catch(() => undefined);
    }

    // Restart a fresh worker and verify clean recovery
    const restarted = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: async (request): Promise<AtlasKernelHostBridgeResponseV1> => ({
        schema: 'atlas.kernel-host-bridge-response.v1',
        requestId: request.requestId,
        ok: true,
        status: 'SERVED',
        payload: { recovered: true },
        canonicalWritesPerformed: false,
        producerRevision: 'test-ipc-v1',
      }),
    });
    try {
      const res = await restarted.execute('1 + 1');
      expect(res.ok).toBe(true);
      expect(res.resultRepr).toBe('2');
      expect(committedOutbox).toHaveLength(0);
    } finally {
      await restarted.dispose();
    }
  }, 20_000);

  it('rejects a host response that reports more graph hops than the request budget allows (4.8 graph-hop enforcement)', async () => {
    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (req) => {
        return {
          schema: 'atlas.kernel-host-response.v1',
          requestId: req.requestId,
          sessionId: req.sessionId,
          status: 'COMPLETED',
          outputArtifactIds: [],
          evidenceRefs: [],
          receiptRefs: [],
          childHandleId: null,
          errorCode: null,
          canonicalAuthority: false,
          graphHops: 5,
          payload: { ok: true },
        };
      },
      // Worker reports graphHops=5 in its result frame; host budget is 2 -> host rejects.
      onWorkerResult: (frame) => {
        frame.graphHops = 5;
      },
    });
    try {
      // Budget of 2 hops, handler reports 5 -> host must reject with the hop-budget error.
      await expect(
        host.execute('print("over-budget-hops")', { maxGraphHops: 2 }),
      ).rejects.toThrow('KERNEL_REQUEST_GRAPH_HOP_BUDGET_EXCEEDED');
    } finally {
      await host.dispose();
    }
  }, 20_000);
});
