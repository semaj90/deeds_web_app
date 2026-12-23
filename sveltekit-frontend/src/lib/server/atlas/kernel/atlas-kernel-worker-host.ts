import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  AtlasKernelHostBridgeResponseV1Schema,
  AtlasKernelHostRequestV1Schema,
  AtlasKernelSessionV1Schema,
  validateKernelRequestAgainstDag,
  type AtlasKernelHostBridgeResponseV1,
  type AtlasKernelHostRequestV1,
  type AtlasKernelSessionV1,
} from './atlas-kernel-session.js';
import { ContextToolDagV1Schema, type ContextToolDagV1 } from '../workflow/context-tool-dag-contracts.js';
import type { GpuExecutionLeaseV1 } from '../gpu/gpu-residency-budget.js';
import {
  validateAtlasSkillAdmissionSetV1,
  type AtlasSkillAdmissionMaterialV1,
  type AtlasSkillAdmissionReceiptV1,
} from './atlas-skill-admission.js';

export type HostRequestHandler = (
  request: AtlasKernelHostRequestV1,
  context: { signal: AbortSignal },
) => Promise<AtlasKernelHostBridgeResponseV1> | AtlasKernelHostBridgeResponseV1;

export interface KernelPingResult {
  ok: boolean;
  pid: number;
  sessionId: string;
  sessionRevision: string;
  ipythonVersion: string;
  runtimeProbe?: Record<string, unknown>;
  recommendedExecutionMode?: 'ISOLATED_GPU_WORKER' | 'PROCESS' | 'THREAD' | 'ASYNCIO';
  canonicalAuthority: false;
}

export interface KernelExecutionBudget {
  timeoutMs?: number;
  maxToolCalls?: number;
  maxOutputBytes?: number;
  maxHostMemoryBytes?: number;
  maxGraphHops?: number;
  gpuReservationRequired?: boolean;
  requiredGpuBytes?: number;
  gpuLease?: GpuExecutionLeaseV1;
}

/** Aborts the handler's signal and rejects when one host request outlives its own deadline. */
export async function withRequestDeadline<T>(
  parent: AbortSignal,
  deadlineMs: number,
  run: (signal: AbortSignal) => T | Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  if (parent.aborted) controller.abort(parent.reason);
  else parent.addEventListener('abort', () => controller.abort(parent.reason), { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('KERNEL_REQUEST_DEADLINE_EXCEEDED');
      controller.abort(error);
      reject(error);
    }, deadlineMs);
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** Host-side check of what a handler returned; the handler is not trusted to honour its budget. */
function assertResponseWithinRequestBudget(
  response: { payload: Record<string, unknown>; graphHops?: number },
  budget: { maxCandidates: number; maxOutputBytes: number; maxGraphHops: number },
): void {
  const candidates = response.payload.candidates;
  if (Array.isArray(candidates) && candidates.length > budget.maxCandidates) {
    throw new Error('KERNEL_REQUEST_CANDIDATE_BUDGET_EXCEEDED');
  }
  if (Buffer.byteLength(JSON.stringify(response), 'utf8') > budget.maxOutputBytes) {
    throw new Error('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
  }
  // A handler that omits graphHops is treated as consuming 0 hops; only a reported
  // hop count above the budget is rejected.
  const hops = typeof response.graphHops === 'number' ? response.graphHops : 0;
  if (hops > budget.maxGraphHops) {
    throw new Error('KERNEL_REQUEST_GRAPH_HOP_BUDGET_EXCEEDED');
  }
}

export type KernelGpuLeaseVerifierV1 = (input: {
  lease: GpuExecutionLeaseV1;
  session: AtlasKernelSessionV1;
  requiredBytes: number;
}) => boolean;

export interface KernelExecutionReceiptV1 {
  schema: 'atlas.kernel-execution-receipt.v1';
  sessionId: string;
  kernelRevision: string;
  epoch: number;
  wallTimeMs: number;
  cpuTimeMs: number;
  peakMemoryBytes: number;
  peakProcessMemoryBytes: number | null;
  gpuMemoryDeltaBytes: number | null;
  gpuLeaseId: string | null;
  gpuLeaseEpoch: number | null;
  gpuLeaseBudgetRevision: string | null;
  outputBytes: number;
  warningCount: number;
  warnings: string[];
  exceptionType: string | null;
  timedOut: boolean;
  canonicalAuthority: false;
}

export interface KernelExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  resultRepr: string | null;
  warnings: string[];
  warningCount: number;
  exceptionType: string | null;
  wallTimeMs: number;
  cpuTimeMs: number;
  peakMemoryBytes: number;
  peakProcessMemoryBytes: number | null;
  gpuMemoryDeltaBytes: number | null;
  gpuLeaseId: string | null;
  gpuLeaseEpoch: number | null;
  gpuLeaseBudgetRevision: string | null;
  outputBytes: number;
  canonicalAuthority: false;
  graphHops: number;
  receipt: KernelExecutionReceiptV1;
}

/** Build a minimal child environment; Atlas/service credentials never flow into Python. */
export function buildAtlasKernelWorkerEnvironmentV1(input: {
  session: AtlasKernelSessionV1;
  dag: ContextToolDagV1;
  ipcToken: string;
  skillAdmissions?: readonly AtlasSkillAdmissionMaterialV1[];
  baseEnv?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): NodeJS.ProcessEnv {
  const baseEnv = input.baseEnv ?? process.env;
  const platform = input.platform ?? process.platform;
  const allowedKeys = platform === 'win32'
    ? ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'APPDATA']
    : ['PATH', 'LANG', 'LC_ALL', 'TMPDIR'];
  const env: NodeJS.ProcessEnv = {};
  for (const key of allowedKeys) {
    if (baseEnv[key] !== undefined) env[key] = baseEnv[key];
  }

  const conciseSkills = (input.skillAdmissions ?? []).map((s) => ({
    skillName: s.receipt.skillName,
    importName: s.receipt.importName,
    skillRevision: s.receipt.skillRevision,
    declaredHostRequests: s.receipt.declaredHostRequests,
  }));

  Object.assign(env, {
    ATLAS_KERNEL_IPC_TOKEN: input.ipcToken,
    ATLAS_KERNEL_SESSION_ID: input.session.sessionId,
    ATLAS_KERNEL_SESSION_REVISION: input.session.kernelRevision,
    ATLAS_KERNEL_WORKSPACE_REVISION: input.session.workspaceRevision,
    ATLAS_KERNEL_SNAPSHOT_REVISION: input.session.workspaceRevision,
    ATLAS_KERNEL_GRAPH_REVISION: input.session.graphRevision ?? '',
    ATLAS_KERNEL_WORKFLOW_ID: input.dag.workflowId,
    ATLAS_KERNEL_WORKFLOW_REVISION: String(input.dag.workflowRevision),
    ATLAS_KERNEL_PRODUCER_REVISION: input.session.producerRevision,
    ATLAS_KERNEL_SKILL_SUMMARY_JSON: JSON.stringify(conciseSkills),
  });
  return env;
}

export interface KernelSessionSkillReceiptV1 {
  schema: 'atlas.kernel-session-skills.v1';
  sessionId: string;
  environmentRevision: string;
  installStatus: 'NOT_INSTALLED';
  editableInstall: false;
  skills: Array<{
    skillName: string;
    importName: string;
    skillRevision: string;
    packageRevision: string;
    sourceTreeSha256: string;
    dependencyLockSha256: string | null;
    dependencyManifestSha256: string;
    staticWriteScanSha256: string;
  }>;
  canonicalAuthority: false;
}

/**
 * TypeScript-owned persistent IPython worker host (OpenSpec 4.1 / 4.2).
 *
 * Owns exactly one revisioned Python child process and one authenticated
 * `host.request()` stdio IPC bridge bound to `AtlasKernelSessionV1` and `ContextToolDagV1`.
 */
export class AtlasKernelWorkerHost {
  readonly session: AtlasKernelSessionV1;
  readonly dag: ContextToolDagV1;
  readonly epoch: number;
  private readonly spawnOptions: {
    repoRoot: string;
    onHostRequest: HostRequestHandler;
    skillAdmissions: readonly AtlasSkillAdmissionMaterialV1[];
    verifySkillHostApproval?: (receipt: AtlasSkillAdmissionReceiptV1) => boolean;
    verifyGpuLease?: KernelGpuLeaseVerifierV1;
    pythonCommand?: string;
    pythonArgs?: string[];
  };
  private readonly ipcToken: string;
  private readonly proc: ChildProcessWithoutNullStreams;
  private readonly rl: readline.Interface;
  private readonly onHostRequest: HostRequestHandler;
  private readonly onWorkerResult?: (frame: Record<string, unknown>) => void;
  private readonly pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private disposed = false;
  private activeToolCallBudget: number | null = null;
  private activeToolCallCount = 0;
  private activeExecutionAbortController: AbortController | null = null;
  private executionActive = false;

  private constructor(
    session: AtlasKernelSessionV1,
    dag: ContextToolDagV1,
    epoch: number,
    spawnOptions: {
      repoRoot: string;
      onHostRequest: HostRequestHandler;
      skillAdmissions: readonly AtlasSkillAdmissionMaterialV1[];
      verifySkillHostApproval?: (receipt: AtlasSkillAdmissionReceiptV1) => boolean;
      pythonCommand?: string;
      pythonArgs?: string[];
      verifyGpuLease?: KernelGpuLeaseVerifierV1;
      onWorkerResult?: (frame: Record<string, unknown>) => void;
    },
    ipcToken: string,
    proc: ChildProcessWithoutNullStreams,
    onHostRequest: HostRequestHandler,
    onWorkerResult?: (frame: Record<string, unknown>) => void,
  ) {
    this.session = session;
    this.dag = dag;
    this.epoch = epoch;
    this.spawnOptions = spawnOptions;
    this.ipcToken = ipcToken;
    this.proc = proc;
    this.onHostRequest = onHostRequest;
    this.onWorkerResult = onWorkerResult;
    this.rl = readline.createInterface({ input: proc.stdout });
    this.rl.on('line', (line) => {
      void this.handleLine(line);
    });
    this.proc.once('exit', (code) => {
      this.disposed = true;
      this.activeExecutionAbortController?.abort(new Error(`ATLAS_KERNEL_WORKER_EXITED:${code ?? 'null'}`));
      this.rl.close();
      for (const [, waiter] of this.pending) {
        waiter.reject(new Error(`ATLAS_KERNEL_WORKER_EXITED:${code ?? 'null'}`));
      }
      this.pending.clear();
    });
  }

  static spawn(options: {
    session: AtlasKernelSessionV1;
    dag: ContextToolDagV1;
    repoRoot: string;
    onHostRequest: HostRequestHandler;
    skillAdmissions: readonly AtlasSkillAdmissionMaterialV1[];
    verifySkillHostApproval?: (receipt: AtlasSkillAdmissionReceiptV1) => boolean;
    pythonCommand?: string;
    pythonArgs?: string[];
    verifyGpuLease?: KernelGpuLeaseVerifierV1;
    onWorkerResult?: (frame: Record<string, unknown>) => void;
    epoch?: number;
  }): AtlasKernelWorkerHost {
    const session = AtlasKernelSessionV1Schema.parse(options.session);
    const dag = ContextToolDagV1Schema.parse(options.dag);
    const epoch = options.epoch ?? 1;
    validateAtlasSkillAdmissionSetV1({
      expectedSkillNames: session.loadedSkills,
      allowedHostRequests: session.capabilities,
      skills: options.skillAdmissions,
      verifyHostApproval: options.verifySkillHostApproval,
    });
    const ipcToken = crypto.randomBytes(32).toString('hex');
    const workerScript = path.join(options.repoRoot, 'python', 'atlas_kernel_worker_ipc.py');
    const cmd = options.pythonCommand ?? (process.platform === 'win32' ? 'py' : 'python3');
    const baseArgs = options.pythonArgs ?? (process.platform === 'win32' ? ['-3.13'] : []);

    const proc = spawn(cmd, [...baseArgs, workerScript], {
      cwd: options.repoRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildAtlasKernelWorkerEnvironmentV1({
        session,
        dag,
        ipcToken,
        skillAdmissions: options.skillAdmissions,
      }),
    });

    return new AtlasKernelWorkerHost(
      session,
      dag,
      epoch,
      {
        repoRoot: options.repoRoot,
        onHostRequest: options.onHostRequest,
        skillAdmissions: options.skillAdmissions,
        verifySkillHostApproval: options.verifySkillHostApproval,
        pythonCommand: options.pythonCommand,
        pythonArgs: options.pythonArgs,
        verifyGpuLease: options.verifyGpuLease,
      },
      ipcToken,
      proc,
      options.onHostRequest,
      options.onWorkerResult,
    );
  }

  private async handleLine(line: string): Promise<void> {
    if (!line.trim()) return;
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    if (frame.op === 'host_request') {
      const id = String(frame.id ?? '');
      const token = String(frame.token ?? '');
      let response: AtlasKernelHostBridgeResponseV1;

      if (token.length !== this.ipcToken.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.ipcToken))) {
        response = AtlasKernelHostBridgeResponseV1Schema.parse({
          schema: 'atlas.kernel-host-response.v1',
          requestId: String((frame.request as Record<string, unknown> | undefined)?.requestId ?? 'unknown'),
          sessionId: this.session.sessionId,
          status: 'REJECTED',
          outputArtifactIds: [],
          evidenceRefs: [],
          receiptRefs: [],
          childHandleId: null,
          errorCode: 'KERNEL_IPC_TOKEN_INVALID',
          canonicalAuthority: false,
          graphHops: 0,
          payload: {},
        });
      } else if (
        this.activeToolCallBudget !== null &&
        this.activeToolCallCount >= this.activeToolCallBudget
      ) {
        response = AtlasKernelHostBridgeResponseV1Schema.parse({
          schema: 'atlas.kernel-host-response.v1',
          requestId: String((frame.request as Record<string, unknown> | undefined)?.requestId ?? 'unknown'),
          sessionId: this.session.sessionId,
          status: 'REJECTED',
          outputArtifactIds: [],
          evidenceRefs: [],
          receiptRefs: [],
          childHandleId: null,
          errorCode: 'KERNEL_TOOL_CALL_BUDGET_EXCEEDED',
          canonicalAuthority: false,
          graphHops: 0,
          payload: {},
        });
      } else {
        this.activeToolCallCount += 1;
        try {
          const parsedReq = AtlasKernelHostRequestV1Schema.parse(frame.request);
          const validated = validateKernelRequestAgainstDag({
            session: this.session,
            dag: this.dag,
            request: parsedReq,
          });
          if (
            validated.kind === 'READ_ARTIFACT' &&
            validated.payload.op === 'DISCLOSE_SKILL'
          ) {
            const targetName = String(validated.payload.skillName ?? '');
            const found = this.spawnOptions.skillAdmissions.find(
              (s) => s.receipt.skillName === targetName,
            );
            if (!found) {
              throw new Error(`ATLAS_SKILL_NOT_ADMITTED:${targetName}`);
            }
            const skillMdText =
              typeof found.skillMd === 'string'
                ? found.skillMd
                : Buffer.from(found.skillMd).toString('utf8');
            response = AtlasKernelHostBridgeResponseV1Schema.parse({
              schema: 'atlas.kernel-host-response.v1',
              requestId: validated.requestId,
              sessionId: this.session.sessionId,
              status: 'COMPLETED',
              outputArtifactIds: [],
              evidenceRefs: [],
              receiptRefs: [],
              childHandleId: null,
              errorCode: null,
              canonicalAuthority: false,
              graphHops: 0,
              payload: {
                skillName: found.receipt.skillName,
                skillRevision: found.receipt.skillRevision,
                skillMd: skillMdText,
              },
            });
          } else {
            const controller = this.activeExecutionAbortController;
            if (!controller) throw new Error('KERNEL_HOST_REQUEST_WITHOUT_ACTIVE_EXECUTION');
            const budget = validated.resourceBudget;
            if (validated.canonicalIds.length > budget.maxCandidates) {
              throw new Error('KERNEL_REQUEST_CANDIDATE_BUDGET_EXCEEDED');
            }
            const rawResp = await withRequestDeadline(controller.signal, budget.deadlineMs, (signal) =>
              this.onHostRequest(validated, { signal }),
            );
            const parsedResp = AtlasKernelHostBridgeResponseV1Schema.parse(rawResp);
            assertResponseWithinRequestBudget(parsedResp, budget);
            response = parsedResp;
          }
        } catch (err) {
          const reqObj = (frame.request ?? {}) as Record<string, unknown>;
          response = AtlasKernelHostBridgeResponseV1Schema.parse({
            schema: 'atlas.kernel-host-response.v1',
            requestId: String(reqObj.requestId ?? 'unknown'),
            sessionId: this.session.sessionId,
            status: 'REJECTED',
            outputArtifactIds: [],
            evidenceRefs: [],
            receiptRefs: [],
            childHandleId: null,
            errorCode: err instanceof Error ? err.message : 'KERNEL_HOST_REQUEST_REJECTED',
            canonicalAuthority: false,
            graphHops: 0,
            payload: {},
          });
        }
      }

      // A host request can outlive an interrupted or crashed Python worker.
      // Never deliver a stale response into a restarted/closed IPC channel.
      if (this.disposed || this.proc.exitCode !== null || this.proc.signalCode !== null) return;
      this.proc.stdin.write(
        `${JSON.stringify({ op: 'host_response', id, token: this.ipcToken, response })}\n`,
      );
      return;
    }

    if (frame.op === 'result') {
      const id = String(frame.id ?? '');
      const waiter = this.pending.get(id);
      if (waiter) {
        this.pending.delete(id);
        if (this.onWorkerResult) this.onWorkerResult(frame);
        waiter.resolve(frame);
      }
    }
  }

  private sendCommand<T>(payload: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('ATLAS_KERNEL_WORKER_DISPOSED'));
    }
    const id = `cmd-${crypto.randomUUID()}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        this.disposed = true;
        this.activeExecutionAbortController?.abort(new Error(`ATLAS_KERNEL_EXECUTION_TIMEOUT:${timeoutMs}`));
        this.rl.close();
        if (!this.proc.killed) {
          this.proc.kill();
        }
        reject(new Error(`ATLAS_KERNEL_EXECUTION_TIMEOUT:${timeoutMs}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v: unknown) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e: Error) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.proc.stdin.write(`${JSON.stringify({ ...payload, id })}\n`);
    });
  }

  sessionSkillReceipt(): KernelSessionSkillReceiptV1 {
    return {
      schema: 'atlas.kernel-session-skills.v1',
      sessionId: this.session.sessionId,
      environmentRevision: this.session.environmentRevision,
      installStatus: 'NOT_INSTALLED',
      editableInstall: false,
      skills: this.spawnOptions.skillAdmissions.map((s) => ({
        skillName: s.receipt.skillName,
        importName: s.receipt.importName,
        skillRevision: s.receipt.skillRevision,
        packageRevision: s.receipt.packageRevision,
        sourceTreeSha256: s.receipt.sourceTreeSha256,
        dependencyLockSha256: s.receipt.dependencyLockSha256,
        dependencyManifestSha256: s.receipt.dependencyManifestSha256,
        staticWriteScanSha256: s.receipt.staticWriteScan.scanSha256,
      })),
      canonicalAuthority: false,
    };
  }

  async ping(): Promise<KernelPingResult> {
    return this.sendCommand<KernelPingResult>({ op: 'ping' });
  }

  async health(): Promise<{ ok: boolean; epoch: number; disposed: boolean; ping: KernelPingResult | null }> {
    if (this.disposed) {
      return { ok: false, epoch: this.epoch, disposed: true, ping: null };
    }
    try {
      const ping = await this.ping();
      return { ok: ping.ok, epoch: this.epoch, disposed: false, ping };
    } catch {
      return { ok: false, epoch: this.epoch, disposed: this.disposed, ping: null };
    }
  }

  async execute(code: string, options?: KernelExecutionBudget): Promise<KernelExecResult> {
    let admittedGpuLease: GpuExecutionLeaseV1 | null = null;
    if (options?.gpuReservationRequired) {
      const lease = options.gpuLease;
      const requiredBytes = options.requiredGpuBytes;
      if (!lease) throw new Error('KERNEL_GPU_RESERVATION_REQUIRED');
      if (!Number.isSafeInteger(requiredBytes) || requiredBytes! < 0) {
        throw new Error('KERNEL_GPU_REQUIRED_BYTES_INVALID');
      }
      if (!this.spawnOptions.verifyGpuLease) throw new Error('KERNEL_GPU_LEASE_VERIFIER_UNAVAILABLE');
      if (
        lease.schema !== 'atlas.gpu-execution-lease.v1' ||
        lease.executor !== 'pytorch_cuda' ||
        lease.admission !== 'ALLOW' ||
        typeof lease.leaseId !== 'string' ||
        !lease.leaseId.trim() ||
        typeof lease.budgetRevision !== 'string' ||
        !lease.budgetRevision.trim() ||
        !Number.isSafeInteger(lease.leaseEpoch) || lease.leaseEpoch < 1 ||
        !Number.isSafeInteger(lease.requestedBytes) || lease.requestedBytes < requiredBytes! ||
        !Number.isSafeInteger(lease.activeReservedBytes) || lease.activeReservedBytes < 0 ||
        !Number.isSafeInteger(lease.availableBytes) || lease.availableBytes < lease.requestedBytes ||
        lease.canonicalAuthority !== false || lease.writesPerformed !== false ||
        !this.spawnOptions.verifyGpuLease({ lease, session: this.session, requiredBytes: requiredBytes! })
      ) {
        throw new Error('KERNEL_GPU_LEASE_REJECTED');
      }
      admittedGpuLease = lease;
    } else if (options?.gpuLease) {
      throw new Error('KERNEL_GPU_LEASE_NOT_REQUESTED');
    }
    if (this.executionActive) throw new Error('KERNEL_EXECUTION_ALREADY_ACTIVE');
    this.executionActive = true;
    this.activeExecutionAbortController = new AbortController();
    this.activeToolCallBudget = options?.maxToolCalls ?? null;
    this.activeToolCallCount = 0;
    try {
      const raw = await this.sendCommand<Omit<KernelExecResult, 'receipt'>>(
        { op: 'exec', code },
        options?.timeoutMs ?? 30_000,
      );
      if (options?.maxOutputBytes !== undefined && raw.outputBytes > options.maxOutputBytes) {
        throw new Error(`KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED:${raw.outputBytes}>${options.maxOutputBytes}`);
      }
      if (options?.maxHostMemoryBytes !== undefined && raw.peakProcessMemoryBytes === null) {
        throw new Error('KERNEL_PROCESS_MEMORY_MEASUREMENT_UNAVAILABLE');
      }
      if (options?.maxHostMemoryBytes !== undefined && raw.peakProcessMemoryBytes! > options.maxHostMemoryBytes) {
        throw new Error(`KERNEL_MEMORY_BUDGET_EXCEEDED:${raw.peakProcessMemoryBytes}>${options.maxHostMemoryBytes}`);
      }
      if (options?.maxGraphHops !== undefined && raw.graphHops > options.maxGraphHops) {
        throw new Error(`KERNEL_REQUEST_GRAPH_HOP_BUDGET_EXCEEDED:${raw.graphHops}>${options.maxGraphHops}`);
      }
      const receipt: KernelExecutionReceiptV1 = {
        schema: 'atlas.kernel-execution-receipt.v1',
        sessionId: this.session.sessionId,
        kernelRevision: this.session.kernelRevision,
        epoch: this.epoch,
        wallTimeMs: raw.wallTimeMs,
        cpuTimeMs: raw.cpuTimeMs,
        peakMemoryBytes: raw.peakMemoryBytes,
        peakProcessMemoryBytes: raw.peakProcessMemoryBytes,
        gpuMemoryDeltaBytes: raw.gpuMemoryDeltaBytes,
        gpuLeaseId: admittedGpuLease?.leaseId ?? null,
        gpuLeaseEpoch: admittedGpuLease?.leaseEpoch ?? null,
        gpuLeaseBudgetRevision: admittedGpuLease?.budgetRevision ?? null,
        outputBytes: raw.outputBytes,
        warningCount: raw.warningCount,
        warnings: raw.warnings,
        exceptionType: raw.exceptionType,
        timedOut: false,
        canonicalAuthority: false,
      };
      return { ...raw, receipt };
    } finally {
      this.activeToolCallBudget = null;
      this.activeToolCallCount = 0;
      this.activeExecutionAbortController?.abort();
      this.activeExecutionAbortController = null;
      this.executionActive = false;
    }
  }

  /**
   * Abort the active cell by terminating this worker process. This is a hard
   * interrupt: kernel state is lost and callers must restart before reuse.
   * It does not claim to terminate subprocesses the Python kernel may have spawned.
   */
  async interrupt(): Promise<{ interrupted: boolean; processExited: boolean; epoch: number }> {
    if (this.disposed) return { interrupted: false, processExited: false, epoch: this.epoch };
    const proc = this.proc;
    const exited = proc.exitCode !== null || proc.signalCode !== null
      ? Promise.resolve()
      : new Promise<void>((resolve) => proc.once('exit', () => resolve()));
    this.disposed = true;
    this.activeExecutionAbortController?.abort(new Error('ATLAS_KERNEL_INTERRUPTED'));
    this.rl.close();
    for (const [, waiter] of this.pending) waiter.reject(new Error('ATLAS_KERNEL_INTERRUPTED'));
    this.pending.clear();
    if (!proc.killed) proc.kill();
    await Promise.race([
      exited,
      new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
    ]);
    const processExited = proc.exitCode !== null || proc.signalCode !== null;
    return { interrupted: processExited, processExited, epoch: this.epoch };
  }

  async restart(nextSession?: AtlasKernelSessionV1): Promise<AtlasKernelWorkerHost> {
    const resolvedSession = nextSession ? AtlasKernelSessionV1Schema.parse(nextSession) : this.session;
    if (
      nextSession &&
      (resolvedSession.sessionId !== this.session.sessionId ||
        resolvedSession.environmentRevision !== this.session.environmentRevision)
    ) {
      resolvedSession.artifactHandles = [];
    }
    await this.dispose();
    return AtlasKernelWorkerHost.spawn({
      session: resolvedSession,
      dag: this.dag,
      repoRoot: this.spawnOptions.repoRoot,
      onHostRequest: this.spawnOptions.onHostRequest,
      skillAdmissions: this.spawnOptions.skillAdmissions,
      verifySkillHostApproval: this.spawnOptions.verifySkillHostApproval,
      pythonCommand: this.spawnOptions.pythonCommand,
      pythonArgs: this.spawnOptions.pythonArgs,
      verifyGpuLease: this.spawnOptions.verifyGpuLease,
      epoch: this.epoch + 1,
    });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    try {
      await this.sendCommand({ op: 'shutdown' });
    } catch {
      // Process may have already exited.
    }
    this.disposed = true;
    this.rl.close();
    if (!this.proc.killed) {
      this.proc.kill();
    }
  }
}
