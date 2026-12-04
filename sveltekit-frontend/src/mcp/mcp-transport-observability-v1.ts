import { performance } from 'node:perf_hooks';
import { canonicalErrorJoinKeyV1 } from '../lib/server/features/ai/ace/error-fingerprint.js';

/**
 * P1 / P2 / P3 / P5: Bounded MCP transport queue + structured, sampled observability.
 *
 * - Bounded queue depth (`QUEUE_OVERLOAD` -> 503), per-request AbortSignal deadline,
 *   client disconnect propagation, and graceful shutdown drain.
 * - Cumulative counters + 30s interval deltas + bounded P50/P95/P99 latency ring buffer.
 * - Bounded error-fingerprint map keyed by `canonicalErrorJoinKeyV1`.
 * - JSON-RPC method & sanitized tool-name distribution (never logs tokens or args).
 * - EG2 operational diagnostic classification (distinguishes schema/empty/disabled/mismatch/grant/zero-hits).
 */

export type McpQueueErrorCode =
  | 'QUEUE_OVERLOAD'
  | 'REQUEST_TIMEOUT'
  | 'CLIENT_DISCONNECTED'
  | 'QUEUE_SHUTTING_DOWN'
  | 'TRANSPORT_QUARANTINED'
  | 'EXECUTION_ERROR';

export interface BoundedErrorEntryV1 {
  joinKey: string;
  code: string;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sample: string;
  service?: string;
  taskId?: string;
  sourceRevision?: string;
}

export interface LatencyPercentilesV1 {
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

export interface McpTransportMetricsSnapshotV1 {
  totalRequests: number;
  succeededRequests: number;
  totalErrors: number;
  toolErrors: number;
  rejectedOverload: number;
  timedOut: number;
  clientDisconnected: number;
  pendingDepth: number;
  maxObservedDepth: number;
  totalWaitMs: number;
  totalExecMs: number;
  waitLatency: LatencyPercentilesV1;
  execLatency: LatencyPercentilesV1;
  firstRequestAt: number | null;
  lastRequestAt: number | null;
  lastErrorAt: number | null;
  errorFingerprints: Record<string, number>;
  aggregatedErrors: Record<string, BoundedErrorEntryV1>;
  rpcMethodCounts: Record<string, number>;
  toolNameCounts: Record<string, number>;
  routineSummaryLines: number;
}

export interface BoundedMcpQueueOptionsV1 {
  maxDepth?: number;
  requestTimeoutMs?: number;
  abortGraceMs?: number;
  maxLatencySamples?: number;
  maxErrorFingerprints?: number;
}

export interface EnqueueOptionsV1 {
  signal?: AbortSignal;
  rpcMethod?: string;
  toolName?: string;
}

export interface McpTransportLoggerOptionsV1 {
  summaryIntervalMs?: number;
  debugHeaders?: boolean;
  maxSamples?: number;
  emit?: (line: string, isError?: boolean) => void;
}

export type McpRetryClassificationV1 = 'RETRYABLE_BOUNDED' | 'NON_RETRYABLE';

export function classifyMcpRetryabilityV1(input: {
  code?: string | number | null;
  message?: string | null;
}): McpRetryClassificationV1 {
  const codeStr = String(input.code ?? '').toUpperCase();
  const msgStr = String(input.message ?? '').toUpperCase();

  if (
    codeStr === '-32602' ||
    codeStr === '-32601' ||
    codeStr === '-32600' ||
    codeStr === '-32001' ||
    codeStr === '-32003' ||
    codeStr === 'CLIENT_DISCONNECTED' ||
    codeStr === 'QUEUE_SHUTTING_DOWN' ||
    msgStr.includes('INVALID_ARG') ||
    msgStr.includes('MISSING_GRANT') ||
    msgStr.includes('UNAUTHORIZED') ||
    msgStr.includes('FORBIDDEN')
  ) {
    return 'NON_RETRYABLE';
  }

  if (
    codeStr === 'ECONNRESET' ||
    codeStr === 'ETIMEDOUT' ||
    codeStr === 'ECONNREFUSED' ||
    msgStr.includes('TRANSIENT') ||
    msgStr.includes('ECONNRESET') ||
    msgStr.includes('ETIMEDOUT')
  ) {
    return 'RETRYABLE_BOUNDED';
  }

  return 'NON_RETRYABLE';
}

export type Eg2DiagnosticClassificationV1 =
  | 'QUALIFIED_READY'
  | 'INVALID_REGISTRY_SCHEMA'
  | 'EMPTY_COLLECTION'
  | 'QDRANT_DISABLED'
  | 'MODEL_MISMATCH'
  | 'MISSING_GRANTS'
  | 'ZERO_HITS';

export function classifyEg2OperationalStateV1(input: {
  qdrantEnabled: boolean;
  registrySchemaValid: boolean;
  collectionPointsCount: number;
  expectedModelId?: string;
  actualModelId?: string;
  hasMissingGrants?: boolean;
  hitCount?: number;
  projectionRevision?: string | null;
  qualifiedPopulation?: number;
}): {
  status: Eg2DiagnosticClassificationV1;
  projectionRevision: string | null;
  qualifiedPopulation: number;
  failClosed: boolean;
} {
  const projectionRevision = input.projectionRevision ?? null;
  const qualifiedPopulation = input.qualifiedPopulation ?? 0;

  if (input.hasMissingGrants) {
    return { status: 'MISSING_GRANTS', projectionRevision, qualifiedPopulation, failClosed: true };
  }
  if (!input.qdrantEnabled) {
    return { status: 'QDRANT_DISABLED', projectionRevision, qualifiedPopulation, failClosed: true };
  }
  if (!input.registrySchemaValid) {
    return { status: 'INVALID_REGISTRY_SCHEMA', projectionRevision, qualifiedPopulation, failClosed: true };
  }
  if (
    input.expectedModelId &&
    input.actualModelId &&
    input.expectedModelId !== input.actualModelId
  ) {
    return { status: 'MODEL_MISMATCH', projectionRevision, qualifiedPopulation, failClosed: true };
  }
  if (input.collectionPointsCount <= 0) {
    return { status: 'EMPTY_COLLECTION', projectionRevision, qualifiedPopulation, failClosed: true };
  }
  if (typeof input.hitCount === 'number' && input.hitCount <= 0) {
    return { status: 'ZERO_HITS', projectionRevision, qualifiedPopulation, failClosed: false };
  }
  return { status: 'QUALIFIED_READY', projectionRevision, qualifiedPopulation, failClosed: false };
}

function computePercentiles(samples: number[], totalSum: number, totalCount: number): LatencyPercentilesV1 {
  const avgMs = totalCount > 0 ? Number((totalSum / totalCount).toFixed(2)) : 0;
  if (samples.length === 0) {
    return { avgMs, p50Ms: 0, p95Ms: 0, p99Ms: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (p: number) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Number(sorted[idx].toFixed(2));
  };
  return {
    avgMs,
    p50Ms: pick(0.5),
    p95Ms: pick(0.95),
    p99Ms: pick(0.99),
  };
}

export function createMcpTransportLoggerV1(options: McpTransportLoggerOptionsV1 = {}) {
  const summaryIntervalMs = options.summaryIntervalMs ?? 30_000;
  const debugHeaders = options.debugHeaders ?? process.env.TRACE_MCP_DEBUG_HEADERS === '1';
  const maxSamples = Math.max(1, options.maxSamples ?? 16);
  const emit =
    options.emit ??
    ((line: string, isError = false) => {
      if (isError) console.error(line);
      else console.log(line);
    });

  let lastSummaryAt = 0;
  let routineSummaryLines = 0;
  let prevTotalRequests = 0;
  let prevTotalErrors = 0;
  let prevTimedOut = 0;
  let prevRejectedOverload = 0;
  let prevElu = performance.eventLoopUtilization();

  const samples: Array<{ ts: number; method: string; userAgent: string; status: number; waitMs: number; execMs: number }> = [];
  const uaCounts = new Map<string, number>();

  function emitSummary(now: number, metrics: Omit<McpTransportMetricsSnapshotV1, 'routineSummaryLines'>) {
    lastSummaryAt = now;
    routineSummaryLines++;

    const mem = process.memoryUsage();
    const nextElu = performance.eventLoopUtilization(prevElu);
    prevElu = performance.eventLoopUtilization();

    const intervalRequests = Math.max(0, metrics.totalRequests - prevTotalRequests);
    const intervalErrors = Math.max(0, metrics.totalErrors - prevTotalErrors);
    const intervalTimeouts = Math.max(0, metrics.timedOut - prevTimedOut);
    const intervalOverloads = Math.max(0, metrics.rejectedOverload - prevRejectedOverload);

    prevTotalRequests = metrics.totalRequests;
    prevTotalErrors = metrics.totalErrors;
    prevTimedOut = metrics.timedOut;
    prevRejectedOverload = metrics.rejectedOverload;

    emit(
      JSON.stringify({
        schema: 'atlas.mcp-transport-summary.v1',
        ts: new Date(now).toISOString(),
        cumulative: {
          totalRequests: metrics.totalRequests,
          succeededRequests: metrics.succeededRequests,
          totalErrors: metrics.totalErrors,
          toolErrors: metrics.toolErrors,
          rejectedOverload: metrics.rejectedOverload,
          timedOut: metrics.timedOut,
          clientDisconnected: metrics.clientDisconnected,
        },
        intervalDelta: {
          requests: intervalRequests,
          errors: intervalErrors,
          timeouts: intervalTimeouts,
          overloads: intervalOverloads,
        },
        gauges: {
          pendingDepth: metrics.pendingDepth,
          maxObservedDepth: metrics.maxObservedDepth,
          rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
          heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
          eluUtilization: Number(nextElu.utilization.toFixed(4)),
        },
        latency: {
          wait: metrics.waitLatency,
          exec: metrics.execLatency,
        },
        rpcMethods: metrics.rpcMethodCounts,
        tools: metrics.toolNameCounts,
        topUserAgents: Object.fromEntries([...uaCounts.entries()].slice(0, 5)),
      }),
      false,
    );
  }

  return {
    debugHeadersEnabled: debugHeaders,
    recordRequest(info: {
      method: string;
      url: string;
      userAgent?: string;
      status: number;
      waitMs: number;
      execMs: number;
      nowMs?: number;
      metrics: Omit<McpTransportMetricsSnapshotV1, 'routineSummaryLines'>;
    }) {
      const now = info.nowMs ?? Date.now();
      const ua = String(info.userAgent ?? 'unknown').slice(0, 64);
      uaCounts.set(ua, (uaCounts.get(ua) ?? 0) + 1);

      if (debugHeaders) {
        emit(`[MCP incoming] ${info.method} ${info.url} ua=${ua} status=${info.status}`);
        routineSummaryLines++;
      } else if (samples.length < maxSamples) {
        samples.push({ ts: now, method: info.method, userAgent: ua, status: info.status, waitMs: info.waitMs, execMs: info.execMs });
      }

      if (lastSummaryAt === 0 || now - lastSummaryAt >= summaryIntervalMs) {
        emitSummary(now, info.metrics);
      }
    },
    recordError(fingerprint: string, detail: string) {
      emit(
        JSON.stringify({
          schema: 'atlas.mcp-transport-error.v1',
          ts: new Date().toISOString(),
          fingerprint: fingerprint.slice(0, 128),
          detail: detail.slice(0, 256),
        }),
        true,
      );
    },
    flushSummary(metrics: Omit<McpTransportMetricsSnapshotV1, 'routineSummaryLines'>, nowMs = Date.now()) {
      emitSummary(nowMs, metrics);
    },
    getRoutineSummaryLineCount() {
      return routineSummaryLines;
    },
    getSamples() {
      return [...samples];
    },
  };
}

export function createBoundedMcpQueueV1(options: BoundedMcpQueueOptionsV1 = {}) {
  const maxDepth = Math.max(1, options.maxDepth ?? Number(process.env.TRACE_MCP_MAX_QUEUE_DEPTH ?? 64));
  const requestTimeoutMs = Math.max(20, options.requestTimeoutMs ?? Number(process.env.TRACE_MCP_REQUEST_TIMEOUT_MS ?? 30_000));
  const abortGraceMs = Math.max(10, options.abortGraceMs ?? 250);
  const maxLatencySamples = Math.max(16, options.maxLatencySamples ?? 512);
  const maxErrorFingerprints = Math.max(1, options.maxErrorFingerprints ?? 256);

  let tail: Promise<void> = Promise.resolve();
  let shuttingDown = false;
  let transportQuarantined = false;
  let quarantineReason: string | null = null;
  let quarantineCount = 0;
  const shutdownController = new AbortController();

  let pendingDepth = 0;
  let maxObservedDepth = 0;
  let totalRequests = 0;
  let succeededRequests = 0;
  let totalErrors = 0;
  let toolErrors = 0;
  let rejectedOverload = 0;
  let timedOut = 0;
  let clientDisconnected = 0;
  let totalWaitMs = 0;
  let totalExecMs = 0;
  let firstRequestAt: number | null = null;
  let lastRequestAt: number | null = null;
  let lastErrorAt: number | null = null;

  const waitSamples: number[] = [];
  const execSamples: number[] = [];
  const errorFingerprints = new Map<string, number>();
  const aggregatedErrors = new Map<string, BoundedErrorEntryV1>();
  const rpcMethodCounts = new Map<string, number>();
  const toolNameCounts = new Map<string, number>();

  function pushLatencySample(arr: number[], value: number) {
    if (arr.length >= maxLatencySamples) arr.shift();
    arr.push(value);
  }

  function incrementBoundedMap(map: Map<string, number>, key: string, maxKeys = 64) {
    if (map.has(key)) {
      map.set(key, (map.get(key) ?? 0) + 1);
    } else if (map.size < maxKeys) {
      map.set(key, 1);
    } else {
      map.set('__OTHER__', (map.get('__OTHER__') ?? 0) + 1);
    }
  }

  function recordErrorFingerprint(
    code: string,
    message: string,
    meta?: { service?: string; taskId?: string; sourceRevision?: string; routePath?: string }
  ) {
    totalErrors++;
    lastErrorAt = Date.now();
    errorFingerprints.set(code, (errorFingerprints.get(code) ?? 0) + 1);

    const joinKey = canonicalErrorJoinKeyV1({
      code,
      routePath: meta?.routePath,
      message,
    });
    const nowIso = new Date().toISOString();
    const existing = aggregatedErrors.get(joinKey);
    if (existing) {
      existing.count++;
      existing.lastSeenAt = nowIso;
      return;
    }

    const targetKey = aggregatedErrors.size < maxErrorFingerprints ? joinKey : '__OVERFLOW__';
    const overflow = aggregatedErrors.get(targetKey);
    if (overflow) {
      overflow.count++;
      overflow.lastSeenAt = nowIso;
    } else {
      aggregatedErrors.set(targetKey, {
        joinKey: targetKey,
        code,
        count: 1,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        sample: message.slice(0, 200),
        ...(meta?.service ? { service: meta.service } : {}),
        ...(meta?.taskId ? { taskId: meta.taskId } : {}),
        ...(meta?.sourceRevision ? { sourceRevision: meta.sourceRevision } : {}),
      });
    }
  }

  function recordRpcOutcome(outcome: {
    rpcMethod?: string;
    toolName?: string;
    isRpcError?: boolean;
    errorCode?: string | number;
    errorMessage?: string;
  }) {
    if (outcome.rpcMethod) {
      incrementBoundedMap(rpcMethodCounts, outcome.rpcMethod.slice(0, 64));
    }
    if (outcome.toolName) {
      incrementBoundedMap(toolNameCounts, outcome.toolName.slice(0, 64));
    }
    if (outcome.isRpcError) {
      toolErrors++;
      const code = `RPC_${String(outcome.errorCode ?? 'ERROR')}`;
      recordErrorFingerprint(code, outcome.errorMessage ?? 'JSON-RPC or tool error');
    }
  }

  async function enqueue<T>(
    fn: (signal: AbortSignal) => Promise<T>,
    enqueueOpts: EnqueueOptionsV1 = {},
  ): Promise<
    | { ok: true; value: T; waitMs: number; execMs: number }
    | { ok: false; code: McpQueueErrorCode; error: string; waitMs: number; execMs: number }
  > {
    const enqueuedAt = Date.now();
    totalRequests++;
    if (firstRequestAt === null) firstRequestAt = enqueuedAt;
    lastRequestAt = enqueuedAt;

    if (enqueueOpts.rpcMethod) {
      incrementBoundedMap(rpcMethodCounts, enqueueOpts.rpcMethod.slice(0, 64));
    }
    if (enqueueOpts.toolName) {
      incrementBoundedMap(toolNameCounts, enqueueOpts.toolName.slice(0, 64));
    }

    if (shuttingDown) {
      recordErrorFingerprint('QUEUE_SHUTTING_DOWN', 'MCP queue is shutting down');
      return { ok: false, code: 'QUEUE_SHUTTING_DOWN', error: 'MCP_QUEUE_SHUTTING_DOWN', waitMs: 0, execMs: 0 };
    }

    if (transportQuarantined) {
      recordErrorFingerprint('TRANSPORT_QUARANTINED', quarantineReason ?? 'MCP_TRANSPORT_QUARANTINED');
      return {
        ok: false,
        code: 'TRANSPORT_QUARANTINED',
        error: quarantineReason ?? 'MCP_TRANSPORT_QUARANTINED',
        waitMs: 0,
        execMs: 0,
      };
    }

    if (pendingDepth >= maxDepth) {
      rejectedOverload++;
      recordErrorFingerprint('QUEUE_OVERLOAD', `MCP_QUEUE_OVERLOAD:depth=${pendingDepth}`);
      return { ok: false, code: 'QUEUE_OVERLOAD', error: `MCP_QUEUE_OVERLOAD:depth=${pendingDepth}`, waitMs: 0, execMs: 0 };
    }

    pendingDepth++;
    if (pendingDepth > maxObservedDepth) maxObservedDepth = pendingDepth;

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(enqueueOpts.signal?.reason ?? new Error('MCP_CLIENT_DISCONNECTED'));
    const onShutdownAbort = () => controller.abort(new Error('MCP_QUEUE_SHUTTING_DOWN'));

    if (enqueueOpts.signal) {
      if (enqueueOpts.signal.aborted) onExternalAbort();
      else enqueueOpts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    if (shutdownController.signal.aborted) onShutdownAbort();
    else shutdownController.signal.addEventListener('abort', onShutdownAbort, { once: true });

    let result!:
      | { ok: true; value: T; waitMs: number; execMs: number }
      | { ok: false; code: McpQueueErrorCode; error: string; waitMs: number; execMs: number };

    let resolveCaller!: (
      res:
        | { ok: true; value: T; waitMs: number; execMs: number }
        | { ok: false; code: McpQueueErrorCode; error: string; waitMs: number; execMs: number }
    ) => void;
    const callerPromise = new Promise<
      | { ok: true; value: T; waitMs: number; execMs: number }
      | { ok: false; code: McpQueueErrorCode; error: string; waitMs: number; execMs: number }
    >((resolve) => {
      resolveCaller = resolve;
    });

    const turn = tail.then(async () => {
      const startedAt = Date.now();
      const waitMs = startedAt - enqueuedAt;
      totalWaitMs += waitMs;
      pushLatencySample(waitSamples, waitMs);

      if (controller.signal.aborted) {
        const reasonMsg =
          controller.signal.reason instanceof Error
            ? controller.signal.reason.message
            : String(controller.signal.reason ?? 'MCP_CLIENT_DISCONNECTED');
        const code: McpQueueErrorCode = reasonMsg === 'MCP_QUEUE_SHUTTING_DOWN' ? 'QUEUE_SHUTTING_DOWN' : 'CLIENT_DISCONNECTED';
        if (code === 'CLIENT_DISCONNECTED') clientDisconnected++;
        recordErrorFingerprint(code, reasonMsg);
        pendingDepth = Math.max(0, pendingDepth - 1);
        result = { ok: false, code, error: reasonMsg, waitMs, execMs: 0 };
        resolveCaller(result);
        return;
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      let fnPromise: Promise<T> | null = null;
      let callerSettled = false;

      const settleCaller = (
        res:
          | { ok: true; value: T; waitMs: number; execMs: number }
          | { ok: false; code: McpQueueErrorCode; error: string; waitMs: number; execMs: number }
      ) => {
        if (!callerSettled) {
          callerSettled = true;
          result = res;
          resolveCaller(res);
        }
      };

      try {
        fnPromise = Promise.resolve().then(() => fn(controller.signal));
        const value = await Promise.race([
          fnPromise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              const timeoutErr = new Error('MCP_REQUEST_TIMEOUT');
              controller.abort(timeoutErr);
              reject(timeoutErr);
            }, requestTimeoutMs);
            controller.signal.addEventListener(
              'abort',
              () => {
                const reason =
                  controller.signal.reason instanceof Error
                    ? controller.signal.reason
                    : new Error(String(controller.signal.reason ?? 'MCP_CLIENT_DISCONNECTED'));
                reject(reason);
              },
              { once: true }
            );
          }),
        ]);
        const execMs = Date.now() - startedAt;
        totalExecMs += execMs;
        pushLatencySample(execSamples, execMs);
        succeededRequests++;
        settleCaller({ ok: true, value, waitMs, execMs });
      } catch (err) {
        const execMs = Date.now() - startedAt;
        totalExecMs += execMs;
        pushLatencySample(execSamples, execMs);
        const msg = err instanceof Error ? err.message : String(err);

        if (msg === 'MCP_REQUEST_TIMEOUT') {
          timedOut++;
          recordErrorFingerprint('REQUEST_TIMEOUT', msg);
          settleCaller({ ok: false, code: 'REQUEST_TIMEOUT', error: msg, waitMs, execMs });
        } else if (msg === 'MCP_CLIENT_DISCONNECTED') {
          clientDisconnected++;
          recordErrorFingerprint('CLIENT_DISCONNECTED', msg);
          settleCaller({ ok: false, code: 'CLIENT_DISCONNECTED', error: msg, waitMs, execMs });
        } else if (msg === 'MCP_QUEUE_SHUTTING_DOWN') {
          recordErrorFingerprint('QUEUE_SHUTTING_DOWN', msg);
          settleCaller({ ok: false, code: 'QUEUE_SHUTTING_DOWN', error: msg, waitMs, execMs });
        } else {
          recordErrorFingerprint('EXECUTION_ERROR', msg);
          settleCaller({ ok: false, code: 'EXECUTION_ERROR', error: msg, waitMs, execMs });
        }

        // Escalate to transport quarantine if non-cooperative fn ignores AbortSignal past abortGraceMs.
        // Never release the serialized turn lock (`tail`) while fnPromise is still running.
        if (fnPromise) {
          let graceTimer: ReturnType<typeof setTimeout> | null = null;
          const settledWithinGrace = await Promise.race([
            fnPromise.then(() => true, () => true),
            new Promise<boolean>((resolve) => {
              graceTimer = setTimeout(() => resolve(false), abortGraceMs);
            }),
          ]);
          if (graceTimer) clearTimeout(graceTimer);

          if (!settledWithinGrace) {
            transportQuarantined = true;
            quarantineCount++;
            quarantineReason = `MCP_TRANSPORT_QUARANTINED:non_cooperative_after_${abortGraceMs}ms:${msg}`;
            recordErrorFingerprint('TRANSPORT_QUARANTINED', quarantineReason);
            try {
              await fnPromise;
            } catch {
              // Ignored: non-cooperative fn failed after timeout
            } finally {
              transportQuarantined = false;
              quarantineReason = null;
            }
          }
        }
      } finally {
        if (timer) clearTimeout(timer);
        enqueueOpts.signal?.removeEventListener('abort', onExternalAbort);
        shutdownController.signal.removeEventListener('abort', onShutdownAbort);
        pendingDepth = Math.max(0, pendingDepth - 1);
      }
    });

    tail = turn.catch(() => {});
    return callerPromise;
  }

  async function shutdown(): Promise<void> {
    shuttingDown = true;
    shutdownController.abort(new Error('MCP_QUEUE_SHUTTING_DOWN'));
    await tail;
  }

  function snapshot(): Omit<McpTransportMetricsSnapshotV1, 'routineSummaryLines'> {
    return {
      totalRequests,
      succeededRequests,
      totalErrors,
      toolErrors,
      rejectedOverload,
      timedOut,
      clientDisconnected,
      pendingDepth,
      maxObservedDepth,
      totalWaitMs,
      totalExecMs,
      waitLatency: computePercentiles(waitSamples, totalWaitMs, totalRequests),
      execLatency: computePercentiles(execSamples, totalExecMs, totalRequests),
      firstRequestAt,
      lastRequestAt,
      lastErrorAt,
      errorFingerprints: Object.fromEntries(errorFingerprints.entries()),
      aggregatedErrors: Object.fromEntries(aggregatedErrors.entries()),
      rpcMethodCounts: Object.fromEntries(rpcMethodCounts.entries()),
      toolNameCounts: Object.fromEntries(toolNameCounts.entries()),
    };
  }

  return {
    enqueue,
    recordRpcOutcome,
    shutdown,
    snapshot,
    isQuarantined: () => transportQuarantined,
    getQuarantineState: () => ({ quarantined: transportQuarantined, reason: quarantineReason, count: quarantineCount }),
    maxDepth,
    requestTimeoutMs,
  };
}
