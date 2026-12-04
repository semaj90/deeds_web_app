import { describe, expect, it } from 'vitest';
import {
	classifyEg2OperationalStateV1,
	classifyMcpRetryabilityV1,
	createBoundedMcpQueueV1,
	createMcpTransportLoggerV1,
} from './mcp-transport-observability-v1.js';

describe('P2/P3 MCP transport observability & bounded queue (10,000-req replay)', () => {
	it('processes 10,000 synthetic requests with exact counters, <100 summary lines, and no sensitive payload logs', async () => {
		const emitted: Array<{ line: string; isError: boolean }> = [];
		const queue = createBoundedMcpQueueV1({ maxDepth: 64, requestTimeoutMs: 500 });
		const logger = createMcpTransportLoggerV1({
			summaryIntervalMs: 30_000,
			debugHeaders: false,
			maxSamples: 8,
			emit: (line, isError = false) => emitted.push({ line, isError }),
		});

		const baseTs = 1_796_334_000_000;
		const total = 10_000;
		// Simulate 20 minutes (1,200,000 ms) evenly across 10,000 requests -> ~40 summary lines (<100)
		for (let i = 0; i < total; i++) {
			const res = await queue.enqueue(async () => {
				if (i === 4242) throw new Error('SYNTHETIC_TRANSIENT_FAILURE');
				return 'ok';
			});
			const simulatedNow = baseTs + Math.floor((i * 1_200_000) / total);
			if (!res.ok) {
				logger.recordError(res.code, res.error);
			}
			logger.recordRequest({
				method: 'POST',
				url: '/mcp',
				userAgent: 'Go-http-client/1.1',
				status: res.ok ? 200 : 500,
				waitMs: res.waitMs,
				execMs: res.execMs,
				nowMs: simulatedNow,
				metrics: queue.snapshot(),
			});
		}

		const snap = queue.snapshot();
		expect(snap.totalRequests).toBe(10_000);
		expect(snap.succeededRequests).toBe(9_999);
		expect(snap.totalErrors).toBe(1);
		expect(snap.maxObservedDepth).toBeLessThanOrEqual(64);
		expect(logger.getRoutineSummaryLineCount()).toBeLessThan(100);
		expect(emitted.some((e) => e.isError && e.line.includes('EXECUTION_ERROR'))).toBe(true);
		expect(emitted.every((e) => !e.line.includes('operator_token'))).toBe(true);
	});

	it('rejects overload with QUEUE_OVERLOAD when maxDepth is exceeded and enforces request deadlines', async () => {
		const queue = createBoundedMcpQueueV1({ maxDepth: 2, requestTimeoutMs: 50 });
		let releaseFirst!: () => void;
		const firstGate = new Promise<void>((r) => {
			releaseFirst = r;
		});

		const p1 = queue.enqueue(async () => {
			await firstGate;
			return 'first';
		});
		const p2 = queue.enqueue(async () => 'second');
		const p3 = queue.enqueue(async () => 'third'); // exceeds maxDepth=2

		const r3 = await p3;
		expect(r3.ok).toBe(false);
		if (!r3.ok) expect(r3.code).toBe('QUEUE_OVERLOAD');

		// p1 exceeds 50ms deadline -> REQUEST_TIMEOUT
		const r1 = await p1;
		expect(r1.ok).toBe(false);
		if (!r1.ok) expect(r1.code).toBe('REQUEST_TIMEOUT');

		releaseFirst();
		const r2 = await p2;
		expect(r2.ok).toBe(true);
	});

	it('propagates AbortSignal cancellation on timeout and client disconnect, and tracks P50/P95/P99 + bounded error aggregation', async () => {
		const queue = createBoundedMcpQueueV1({ maxDepth: 4, requestTimeoutMs: 30, abortGraceMs: 20, maxErrorFingerprints: 2 });
		let sawAbort = false;

		const timedOutRes = await queue.enqueue(
			async (signal) =>
				await new Promise<string>((resolve) => {
					signal.addEventListener('abort', () => {
						sawAbort = true;
						resolve('aborted');
					});
				}),
			{ rpcMethod: 'tools/call', toolName: 'atlas.query' }
		);
		expect(timedOutRes.ok).toBe(false);
		if (!timedOutRes.ok) expect(timedOutRes.code).toBe('REQUEST_TIMEOUT');
		expect(sawAbort).toBe(true);

		const disconnectController = new AbortController();
		disconnectController.abort(new Error('MCP_CLIENT_DISCONNECTED'));
		let ranDisconnectedFn = false;
		const disconnectedRes = await queue.enqueue(
			async () => {
				ranDisconnectedFn = true;
				return 'never';
			},
			{ signal: disconnectController.signal }
		);
		expect(disconnectedRes.ok).toBe(false);
		if (!disconnectedRes.ok) expect(disconnectedRes.code).toBe('CLIENT_DISCONNECTED');
		expect(ranDisconnectedFn).toBe(false);

		queue.recordRpcOutcome({
			rpcMethod: 'tools/call',
			toolName: 'atlas.query',
			isRpcError: true,
			errorCode: -32602,
			errorMessage: 'EG2_MRL_PROJECTION_BINDING_MISSING',
		});
		queue.recordRpcOutcome({
			rpcMethod: 'tools/call',
			toolName: 'atlas.query',
			isRpcError: true,
			errorCode: -32001,
			errorMessage: 'CANONICAL_JOIN_BACK_FAILED',
		});

		const snap = queue.snapshot();
		expect(snap.toolErrors).toBe(2);
		expect(snap.clientDisconnected).toBe(1);
		expect(snap.execLatency.p95Ms).toBeGreaterThanOrEqual(snap.execLatency.p50Ms);
		expect(Object.keys(snap.aggregatedErrors).length).toBeLessThanOrEqual(3); // maxErrorFingerprints=2 + __OVERFLOW__
		expect(snap.rpcMethodCounts['tools/call']).toBe(3);
		expect(snap.toolNameCounts['atlas.query']).toBe(3);
	});

	it('classifies retryability and EG2 operational states without suppressing failures', () => {
		expect(classifyMcpRetryabilityV1({ code: -32602, message: 'INVALID_ARG' })).toBe('NON_RETRYABLE');
		expect(classifyMcpRetryabilityV1({ code: 'ECONNRESET', message: 'transient' })).toBe('RETRYABLE_BOUNDED');

		expect(
			classifyEg2OperationalStateV1({
				qdrantEnabled: false,
				registrySchemaValid: true,
				collectionPointsCount: 100,
			}).status
		).toBe('QDRANT_DISABLED');

		expect(
			classifyEg2OperationalStateV1({
				qdrantEnabled: true,
				registrySchemaValid: true,
				collectionPointsCount: 100,
				hitCount: 3,
				projectionRevision: 'sha256:c8d3d585c3256b65d43e9f215e32096ae9e875d1f9c827d6389118781d5e9332',
				qualifiedPopulation: 100,
			})
		).toEqual({
			status: 'QUALIFIED_READY',
			projectionRevision: 'sha256:c8d3d585c3256b65d43e9f215e32096ae9e875d1f9c827d6389118781d5e9332',
			qualifiedPopulation: 100,
			failClosed: false,
		});
	});

	it('quarantines shared transport when a non-cooperative operation ignores AbortSignal past abortGraceMs', async () => {
		const queue = createBoundedMcpQueueV1({ maxDepth: 4, requestTimeoutMs: 25, abortGraceMs: 20 });
		let releaseNonCooperative!: () => void;
		let activeCount = 0;
		let maxConcurrent = 0;

		const p1 = queue.enqueue(async () => {
			// Deliberately ignore AbortSignal
			activeCount++;
			maxConcurrent = Math.max(maxConcurrent, activeCount);
			await new Promise<void>((resolve) => {
				releaseNonCooperative = resolve;
			});
			activeCount--;
			return 'late-finish';
		});

		const r1 = await p1;
		expect(r1.ok).toBe(false);
		if (!r1.ok) expect(r1.code).toBe('REQUEST_TIMEOUT');

		// Wait past abortGraceMs (20ms) so quarantine engages while p1 is still running
		await new Promise((r) => setTimeout(r, 35));
		expect(queue.isQuarantined()).toBe(true);
		expect(queue.getQuarantineState().count).toBe(1);

		// Any new request while quarantined must fail closed with TRANSPORT_QUARANTINED (never overlap)
		let ranDuringQuarantine = false;
		const r2 = await queue.enqueue(async () => {
			ranDuringQuarantine = true;
			return 'overlap';
		});
		expect(r2.ok).toBe(false);
		if (!r2.ok) expect(r2.code).toBe('TRANSPORT_QUARANTINED');
		expect(ranDuringQuarantine).toBe(false);
		expect(maxConcurrent).toBe(1);

		// Once non-cooperative op finally settles, quarantine clears and normal requests resume
		releaseNonCooperative();
		await new Promise((r) => setTimeout(r, 15));
		expect(queue.isQuarantined()).toBe(false);

		const r3 = await queue.enqueue(async () => 'recovered');
		expect(r3.ok).toBe(true);
	});
});
