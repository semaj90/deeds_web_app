import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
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
import { executeGraphV2TraversalWithUsageV1 } from '../integration/graph-v2-bounded-traversal-v1.js';
import { readGraphV2TraversalSeedsV1 } from '../integration/graph-v2-retrieval-fanout-v1.js';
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
  maxVisitedNodes?: number;
  maxExpandedEdges?: number;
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
  const signal = AbortSignal.any([parent, controller.signal]);
  let rejectAbort: (reason: Error) => void = () => {};
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const onAbort = () => {
    const error = new Error('KERNEL_REQUEST_ABORTED');
    controller.abort(parent.reason ?? error);
    rejectAbort(error);
  };
  if (parent.aborted) onAbort();
  else parent.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('KERNEL_REQUEST_DEADLINE_EXCEEDED');
      controller.abort(error);
      reject(error);
    }, deadlineMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new Error('KERNEL_REQUEST_ABORTED');
      return run(signal);
    }), expired, aborted]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', onAbort);
  }
}

const MAX_BOUNDED_JSON_DEPTH_V1 = 64;
const MAX_BOUNDED_JSON_NODES_V1 = 100_000;

function addJsonQuotedStringBytesV1(value: string, add: (bytes: number) => void): void {
  add(2);
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x22 || code === 0x5c || code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) {
      add(2);
    } else if (code < 0x20) {
      add(6);
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        add(4);
        index += 1;
      } else {
        add(6);
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      add(6);
    } else if (code < 0x80) {
      add(1);
    } else if (code < 0x800) {
      add(2);
    } else {
      add(3);
    }
  }
}

/**
 * Counts JSON UTF-8 bytes without first allocating JSON.stringify(value).
 * Only plain JSON data is accepted; accessors, cycles and custom toJSON hooks
 * fail closed so response validation cannot invoke arbitrary caller code.
 */
export function assertJsonByteBudgetV1(value: unknown, maxBytes: number): number {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_INVALID');
  let bytes = 0;
  let nodes = 0;
  const ancestors = new Set<object>();
  const add = (count: number) => {
    bytes += count;
    if (bytes > maxBytes) throw new Error('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
  };
  const visit = (current: unknown, depth: number, arraySlot: boolean): void => {
    nodes += 1;
    if (nodes > MAX_BOUNDED_JSON_NODES_V1 || depth > MAX_BOUNDED_JSON_DEPTH_V1) {
      throw new Error('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
    }
    if (current === null) { add(4); return; }
    if (typeof current === 'string') { addJsonQuotedStringBytesV1(current, add); return; }
    if (typeof current === 'boolean') { add(current ? 4 : 5); return; }
    if (typeof current === 'number') {
      const encoded = Number.isFinite(current) ? (Object.is(current, -0) ? '0' : String(current)) : 'null';
      add(encoded.length);
      return;
    }
    if (current === undefined || typeof current === 'function' || typeof current === 'symbol') {
      if (arraySlot) add(4);
      else throw new Error('KERNEL_REQUEST_OUTPUT_JSON_UNSUPPORTED');
      return;
    }
    if (typeof current === 'bigint') throw new Error('KERNEL_REQUEST_OUTPUT_JSON_UNSUPPORTED');
    if (typeof current !== 'object') throw new Error('KERNEL_REQUEST_OUTPUT_JSON_UNSUPPORTED');
    if (ancestors.has(current)) throw new Error('KERNEL_REQUEST_OUTPUT_JSON_CYCLE');
    if (Object.prototype.hasOwnProperty.call(current, 'toJSON')) throw new Error('KERNEL_REQUEST_OUTPUT_JSON_HOOK_UNSUPPORTED');
    ancestors.add(current);
    try {
      if (Array.isArray(current)) {
        if (Object.getPrototypeOf(current) !== Array.prototype || current.length > maxBytes) {
          throw new Error('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
        }
        add(1);
        for (let index = 0; index < current.length; index += 1) {
          if (index > 0) add(1);
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
          if (!descriptor && String(index) in current) {
            throw new Error('KERNEL_REQUEST_OUTPUT_JSON_INHERITED_ARRAY_VALUE_UNSUPPORTED');
          } else if (!descriptor) add(4);
          else if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new Error('KERNEL_REQUEST_OUTPUT_JSON_ACCESSOR_UNSUPPORTED');
          } else visit(descriptor.value, depth + 1, true);
        }
        add(1);
        return;
      }
      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) throw new Error('KERNEL_REQUEST_OUTPUT_JSON_OBJECT_UNSUPPORTED');
      const keys = Object.keys(current);
      if (keys.length > maxBytes) throw new Error('KERNEL_REQUEST_OUTPUT_BYTE_BUDGET_EXCEEDED');
      const entries: Array<[string, unknown]> = [];
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
          throw new Error('KERNEL_REQUEST_OUTPUT_JSON_ACCESSOR_UNSUPPORTED');
        }
        const child = descriptor.value;
        if (child === undefined || typeof child === 'function' || typeof child === 'symbol') continue;
        entries.push([key, child]);
      }
      add(1);
      for (let index = 0; index < entries.length; index += 1) {
        if (index > 0) add(1);
        addJsonQuotedStringBytesV1(entries[index]![0], add);
        add(1);
        visit(entries[index]![1], depth + 1, false);
      }
      add(1);
    } finally {
      ancestors.delete(current);
    }
  };
  visit(value, 0, false);
  return bytes;
}

/** Host-side check of what a handler returned; the handler is not trusted to honour its budget. */
function assertResponseWithinRequestBudget(
  response: unknown,
  budget: { maxCandidates: number; maxOutputBytes: number; maxGraphHops: number },
): void {
  const record = response && typeof response === 'object' && !Array.isArray(response)
    ? response as Record<string, unknown>
    : null;
  const payload = record?.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
    ? record.payload as Record<string, unknown>
    : null;
  const candidates = payload?.candidates;
  if (Array.isArray(candidates) && candidates.length > budget.maxCandidates) {
    throw new Error('KERNEL_REQUEST_CANDIDATE_BUDGET_EXCEEDED');
  }
  assertJsonByteBudgetV1(response, budget.maxOutputBytes);
  // A handler that omits graphHops is treated as consuming 0 hops; only a reported
  // hop count above the budget is rejected.
  const hops = typeof record?.graphHops === 'number' ? record.graphHops : 0;
  if (hops > budget.maxGraphHops) {
    throw new Error('KERNEL_REQUEST_GRAPH_HOP_BUDGET_EXCEEDED');
  }
}

export type KernelGpuLeaseVerifierV1 = (input: {
  lease: GpuExecutionLeaseV1;
  session: AtlasKernelSessionV1;
  requiredBytes: number;
}) => boolean;

/** Trusted supervisor hook. It must install an OS-enforced limit on the worker
 * before returning; a measurement or a prediction is insufficient. */
export type KernelHostMemoryEnforcerV1 = (input: {
  pid: number; maxBytes: number; signal: AbortSignal;
}) => Promise<{ release: () => void | Promise<void> }>;

export type KernelGraphEligibilityProviderV1 = (input: {
  workspaceRevision: string; graphRevision: string; signal: AbortSignal;
}) => Promise<NonNullable<Parameters<typeof executeGraphV2TraversalWithUsageV1>[0]['eligibility']> & { repoId: string }>;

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
    enforceHostMemory?: KernelHostMemoryEnforcerV1;
    graphEligibility?: KernelGraphEligibilityProviderV1;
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
  private activeGraphBudget: { maxHops: number; nodesLeft: number; edgesLeft: number; busy: boolean } | null = null;
  private windowsMemoryLimit: number | null = null;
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
      enforceHostMemory?: KernelHostMemoryEnforcerV1;
      graphEligibility?: KernelGraphEligibilityProviderV1;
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
    enforceHostMemory?: KernelHostMemoryEnforcerV1;
    graphEligibility?: KernelGraphEligibilityProviderV1;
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
    // Spawn the interpreter itself on Windows. Killing the py.exe launcher alone
    // can leave the executing Python child alive after a deadline.
    const resolveWindowsPython = process.platform === 'win32' && !options.pythonCommand;
    const cmd = options.pythonCommand ?? (resolveWindowsPython
      ? execFileSync('py', ['-3.13', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', windowsHide: true }).trim()
      : 'python3');
    const baseArgs = options.pythonArgs ?? [];

    const proc = spawn(cmd, [...baseArgs, workerScript], {
      cwd: options.repoRoot,
      windowsHide: true,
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
        enforceHostMemory: options.enforceHostMemory,
        graphEligibility: options.graphEligibility,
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
              validated.kind === 'GRAPH_EVIDENCE'
                ? this.executeGraphEvidence(validated, signal)
                : this.onHostRequest(validated, { signal }),
            );
            assertResponseWithinRequestBudget(rawResp, budget);
            response = AtlasKernelHostBridgeResponseV1Schema.parse(rawResp);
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

  /** Graph work is dispatched by the host so a handler cannot invent usage counters. */
  private async executeGraphEvidence(request: AtlasKernelHostRequestV1, signal: AbortSignal): Promise<AtlasKernelHostBridgeResponseV1> {
    const budget = this.activeGraphBudget;
    const node = this.dag.nodes.find(item => item.nodeId === request.dagNodeId);
    if (!budget || budget.busy || !node || node.kind !== 'CONTEXT_FANOUT' || !node.readOnly || !request.graphRevision ||
        !request.canonicalIds.length || request.canonicalIds.length > 100 ||
        new Set(request.canonicalIds).size !== request.canonicalIds.length ||
        request.canonicalIds.some(id => !node.canonicalIds.includes(id)))
      throw new Error('KERNEL_GRAPH_SCOPE_INVALID');
    if (!this.spawnOptions.graphEligibility) throw new Error('KERNEL_GRAPH_ELIGIBILITY_UNAVAILABLE');
    const hops = Math.min(budget.maxHops, request.resourceBudget.maxGraphHops);
    const nodes = budget.nodesLeft;
    const edges = budget.edgesLeft;
    if (!hops || nodes < request.canonicalIds.length || !edges) throw new Error('KERNEL_GRAPH_BUDGET_EXHAUSTED');
    // Reserve before starting. Failed or interrupted work keeps its reservation.
    budget.busy = true;
    budget.maxHops -= hops;
    budget.nodesLeft -= nodes;
    budget.edgesLeft -= edges;
    try {
      const eligibility = await this.spawnOptions.graphEligibility({ workspaceRevision: request.workspaceRevision,
        graphRevision: request.graphRevision, signal });
      if (!eligibility.repoId?.trim()) throw new Error('KERNEL_GRAPH_REPOSITORY_UNRESOLVED');
      const seeds = await readGraphV2TraversalSeedsV1({ packetKeys: request.canonicalIds, workspaceRevision: request.workspaceRevision, repoId: eligibility.repoId, signal });
      const result = await executeGraphV2TraversalWithUsageV1({ seeds, workspaceRevision: request.workspaceRevision,
        repoId: eligibility.repoId,
        graphRevision: request.graphRevision, maxDepth: Math.min(2, hops), fanoutPerNode: 8,
        limit: Math.min(512, request.resourceBudget.maxCandidates),
        budget: { maxVisitedNodes: nodes, maxExpandedEdges: edges, signal }, eligibility });
      budget.maxHops += hops - result.usage.graphHops;
      budget.nodesLeft += nodes - result.usage.visitedNodes;
      budget.edgesLeft += edges - result.usage.expandedEdges;
      return { schema: 'atlas.kernel-host-response.v1', requestId: request.requestId, sessionId: request.sessionId,
        status: 'COMPLETED', outputArtifactIds: [], evidenceRefs: result.candidates.map(c => c.sourceRef),
        receiptRefs: [], childHandleId: null, errorCode: null, canonicalAuthority: false, graphHops: result.usage.graphHops,
        payload: { candidates: result.candidates, graphUsage: result.usage } };
    } finally { budget.busy = false; }
  }

  /** The job remains attached until this worker exits. A later request cannot
   * increase its limit without starting a fresh worker. */
  private async enforceWindowsMemory(maxBytes: number, signal: AbortSignal) {
    if (this.windowsMemoryLimit !== null) {
      if (maxBytes < this.windowsMemoryLimit) throw new Error('KERNEL_MEMORY_LIMIT_REQUIRES_FRESH_WORKER');
      return { release: () => {} };
    }
    if (!this.proc.pid || signal.aborted) throw new Error('KERNEL_MEMORY_ENFORCER_UNAVAILABLE');
    const worker = await this.ping();
    if (!worker.ok || !Number.isSafeInteger(worker.pid) || worker.pid < 1 || signal.aborted)
      throw new Error('KERNEL_MEMORY_ENFORCER_UNAVAILABLE');
    const helper = spawn(this.spawnOptions.pythonCommand ?? 'py', [
      ...(this.spawnOptions.pythonArgs ?? ['-3.13']), path.join(this.spawnOptions.repoRoot, 'python', 'atlas_kernel_windows_job_v1.py'),
      String(worker.pid), String(maxBytes),
    ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const stop = () => { helper.stdin.end(); };
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => fail(), 5000);
        const fail = () => { clearTimeout(timer); reject(new Error('KERNEL_MEMORY_ENFORCER_UNAVAILABLE')); };
        signal.addEventListener('abort', fail, { once: true });
        helper.once('error', fail);
        helper.once('exit', fail);
        helper.stdout.once('data', (data: Buffer) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', fail);
          if (data.toString('utf8').trim() !== 'READY' || signal.aborted) { fail(); return; }
          resolve();
        });
      });
    } catch (error) { stop(); throw error; }
    this.windowsMemoryLimit = maxBytes;
    this.proc.once('exit', stop);
    helper.once('exit', () => { if (this.proc.exitCode === null && this.proc.signalCode === null) this.proc.kill(); });
    return { release: () => {} };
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
    if (options?.maxOutputBytes !== undefined && (!Number.isSafeInteger(options.maxOutputBytes) ||
        options.maxOutputBytes < 1 || options.maxOutputBytes > 8 * 1024 * 1024))
      throw new Error('KERNEL_OUTPUT_BUDGET_INVALID');
    const graphLimits = [options?.maxGraphHops ?? 4, options?.maxVisitedNodes ?? 512, options?.maxExpandedEdges ?? 4096];
    if (graphLimits.some(n => !Number.isSafeInteger(n) || n < 0) || graphLimits[0]! > 64 ||
        graphLimits[1]! > 1_000_000 || graphLimits[2]! > 10_000_000)
      throw new Error('KERNEL_GRAPH_BUDGET_INVALID');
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
    this.activeGraphBudget = { maxHops: graphLimits[0]!, nodesLeft: graphLimits[1]!, edgesLeft: graphLimits[2]!, busy: false };
    this.activeExecutionAbortController = new AbortController();
    this.activeToolCallBudget = options?.maxToolCalls ?? null;
    this.activeToolCallCount = 0;
    let memoryLease: { release: () => void | Promise<void> } | undefined;
    let gpuWatch: ReturnType<typeof setInterval> | undefined;
    try {
      if (admittedGpuLease && this.spawnOptions.verifyGpuLease) {
        const lease = admittedGpuLease;
        const verify = this.spawnOptions.verifyGpuLease;
        gpuWatch = setInterval(() => {
          if (!verify({ lease, session: this.session, requiredBytes: options!.requiredGpuBytes! })) {
            void this.interrupt();
          }
        }, 100);
        gpuWatch.unref();
      }
      if (options?.maxHostMemoryBytes !== undefined) {
        if (!Number.isSafeInteger(options.maxHostMemoryBytes) || options.maxHostMemoryBytes < 1)
          throw new Error('KERNEL_MEMORY_BUDGET_INVALID');
        if (options.maxHostMemoryBytes < 64 * 1024 * 1024)
          throw new Error('KERNEL_MEMORY_BUDGET_EXCEEDED:BELOW_WORKER_MINIMUM');
        if ((!this.spawnOptions.enforceHostMemory && process.platform !== 'win32') || !this.proc.pid)
          throw new Error('KERNEL_MEMORY_ENFORCER_UNAVAILABLE');
        memoryLease = this.spawnOptions.enforceHostMemory
          ? await this.spawnOptions.enforceHostMemory({ pid: this.proc.pid, maxBytes: options.maxHostMemoryBytes,
              signal: this.activeExecutionAbortController.signal })
          : await this.enforceWindowsMemory(options.maxHostMemoryBytes, this.activeExecutionAbortController.signal);
      }
      const raw = await this.sendCommand<Omit<KernelExecResult, 'receipt'>>(
        { op: 'exec', code, maxOutputBytes: options?.maxOutputBytes ?? 65536 },
        options?.timeoutMs ?? 30_000,
      );
      if (raw.exceptionType === 'KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED') throw new Error('KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED');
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
      clearInterval(gpuWatch);
      this.activeToolCallBudget = null;
      this.activeGraphBudget = null;
      this.activeToolCallCount = 0;
      this.activeExecutionAbortController?.abort();
      this.activeExecutionAbortController = null;
      this.executionActive = false;
      await memoryLease?.release();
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
      enforceHostMemory: this.spawnOptions.enforceHostMemory,
      graphEligibility: this.spawnOptions.graphEligibility,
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
