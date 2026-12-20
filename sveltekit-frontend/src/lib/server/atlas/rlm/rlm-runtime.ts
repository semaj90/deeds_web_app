import { createHash } from 'node:crypto';
import { createRlmSearchAdapter, type RlmSearchCache, type RlmSearchScopeV1 } from './rlm-search-adapter.js';
import type { RlmBudget, RlmEnvironmentV1, RlmInspectionTools, RlmSearchRequest, RlmSearchResult, RlmTrace, RlmTraceStep } from './rlm-contract.js';
import { admitRlmResultToAceFeatureSnapshotV1, type RlmAceFeatureAdmissionResultV1, type RlmAceFeatureBundleProviderV1 } from './rlm-ace-feature-admission-v1.js';

interface Counters {
	depthReached: number; subcalls: number; searchCalls: number; graphCalls: number;
	processCalls: number; packetHydrations: number; sourceReads: number;
	cacheHits: number; cacheMisses: number; duplicateSubproblemsSuppressed: number;
}

export interface RlmRuntimeOptions {
	budget: RlmBudget; workspaceRevision: string; policyRevision: string; requestId: string;
	environment?: RlmEnvironmentV1;
	cache?: RlmSearchCache; tools: RlmInspectionTools;
	search?: (request: RlmSearchRequest) => Promise<RlmSearchResult>;
	resolveSearchScope?: (request: RlmSearchRequest, signal: AbortSignal) => Promise<RlmSearchScopeV1 | null>;
	aceFeatureBundleProvider?: RlmAceFeatureBundleProviderV1;
	/** Serving tokenizer, supplied by the trusted model/ACE owner. */
	tokenizer?: { revision: string; countTokens(text: string): number };
	/** Trusted owner checks the requested resource against the current scoped grant. */
	authorizeInspection?: (input: { kind: 'PACKET' | 'SOURCE' | 'GRAPH' | 'PROCESS'; id: string; signal: AbortSignal }) => Promise<boolean>;
}

export interface RlmRuntimeReceipt extends RlmTrace {
	limits: RlmBudget; observed: Counters; selectedCanonicalIds: string[];
	termination: RlmTrace['status']; durationMs: number;
	environment?: RlmEnvironmentV1;
}

function hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24); }
function normalizeSubproblem(value: string): string { return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase(); }

export function createRlmRuntime(options: RlmRuntimeOptions) {
	const limits = [options.budget.maxDepth, options.budget.maxSubcalls, options.budget.maxSearchCalls,
		options.budget.maxGraphExpansions, options.budget.maxProcessLookups, options.budget.maxPacketHydrations,
		options.budget.maxSourceReads, options.budget.maxPacketsHydrated, options.budget.maxTokens,
		options.budget.deadlineMs, options.budget.maxFetchedBytes, options.budget.maxCandidateExpansion,
		options.environment?.maxDepth, options.environment?.maxSubcalls, options.environment?.maxTokens,
		options.environment?.maxWallClockMs, options.environment?.maxFetchedBytes, options.environment?.maxCandidateExpansion];
	if (limits.some(value => value !== undefined && (!Number.isSafeInteger(value) || value < 0))
		|| options.budget.deadlineMs <= 0 || (options.environment && options.environment.maxWallClockMs <= 0)) {
		throw new Error('RLM_BUDGET_INVALID');
	}
	const startedAt = Date.now();
	const visited = new Set<string>();
	const steps: RlmTraceStep[] = [];
	const selectedCanonicalIds: string[] = [];
	const counters: Counters = {
		depthReached: 0, subcalls: 0, searchCalls: 0, graphCalls: 0, processCalls: 0,
		packetHydrations: 0, sourceReads: 0, cacheHits: 0, cacheMisses: 0,
		duplicateSubproblemsSuppressed: 0,
	};
	let status: RlmTrace['status'] = 'COMPLETED';
	let fetchedBytes = 0;
	let fetchedTokens = 0;

	function addStep(step: Omit<RlmTraceStep, 'sequence'>): void { steps.push({ sequence: steps.length, ...step }); }
	function budgetReason(kind: RlmTraceStep['kind']): string | null {
		if (Date.now() - startedAt >= Math.min(options.budget.deadlineMs, options.environment?.maxWallClockMs ?? Infinity)) return 'DEADLINE_EXCEEDED';
		if ((kind === 'SEARCH' || kind === 'RECURSE') && counters.subcalls >= Math.min(options.budget.maxSubcalls, options.environment?.maxSubcalls ?? Infinity)) return 'SUBCALL_LIMIT_EXCEEDED';
		const limits: Record<string, number> = {
			SEARCH: options.budget.maxSearchCalls, GRAPH: options.budget.maxGraphExpansions,
			PROCESS: options.budget.maxProcessLookups, PACKET: options.budget.maxPacketHydrations,
			SOURCE: options.budget.maxSourceReads, RECURSE: options.budget.maxSubcalls,
		};
		const observed: Record<string, number> = {
			SEARCH: counters.searchCalls, GRAPH: counters.graphCalls, PROCESS: counters.processCalls,
			PACKET: counters.packetHydrations, SOURCE: counters.sourceReads, RECURSE: counters.subcalls,
		};
		return kind in limits && observed[kind] >= limits[kind] ? `${kind}_LIMIT_EXCEEDED` : null;
	}
	function allow(kind: RlmTraceStep['kind']): boolean {
		const reason = budgetReason(kind);
		if (!reason) return true;
		status = 'BUDGET_EXHAUSTED'; addStep({ kind: 'BUDGET', reason, durationMs: 0 }); return false;
	}
	function loopKey(operationKind: string, subproblem: string, filterHash = ''): string {
		return hash({ workspaceRevision: options.workspaceRevision, policyRevision: options.policyRevision,
			operationKind, subproblem: normalizeSubproblem(subproblem), filterHash });
	}
	async function inspect(kind: 'PACKET' | 'SOURCE' | 'GRAPH' | 'PROCESS', id: string, operation: (signal: AbortSignal) => Promise<unknown>): Promise<unknown | null> {
		if (!allow(kind)) return null;
		const permission = { PACKET: 'FETCH_PACKET', SOURCE: 'FETCH_SOURCE', GRAPH: 'FETCH_RELATION', PROCESS: 'FETCH_PROCESS' } as const;
		if (!options.environment?.permittedOperations.includes(permission[kind]) || !options.authorizeInspection || !id.trim()) {
			status = 'DEGRADED'; addStep({ kind, reason: 'INSPECTION_NOT_AUTHORIZED', durationMs: 0 }); return null;
		}
		if (!options.tokenizer?.revision.trim()) {
			status = 'DEGRADED'; addStep({ kind, reason: 'TOKENIZER_UNAVAILABLE', durationMs: 0 }); return null;
		}
		if (kind === 'PACKET' && counters.packetHydrations >= options.budget.maxPacketsHydrated) {
			status = 'BUDGET_EXHAUSTED'; addStep({ kind: 'BUDGET', reason: 'PACKET_HYDRATION_LIMIT_EXCEEDED', durationMs: 0 }); return null;
		}
		if (kind === 'PACKET') counters.packetHydrations += 1;
		if (kind === 'SOURCE') counters.sourceReads += 1;
		if (kind === 'GRAPH') counters.graphCalls += 1;
		if (kind === 'PROCESS') counters.processCalls += 1;
		const started = Date.now();
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const remaining = Math.min(options.budget.deadlineMs, options.environment?.maxWallClockMs ?? Infinity) - (started - startedAt);
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => { controller.abort(); reject(new Error('DEADLINE_EXCEEDED')); }, remaining);
			});
			const value = await Promise.race([(async () => {
				if (!await options.authorizeInspection!({ kind, id, signal: controller.signal })) throw new Error('INSPECTION_NOT_AUTHORIZED');
				controller.signal.throwIfAborted();
				const result = await operation(controller.signal);
				controller.signal.throwIfAborted();
				if (!await options.authorizeInspection!({ kind, id, signal: controller.signal })) throw new Error('INSPECTION_NOT_AUTHORIZED');
				controller.signal.throwIfAborted();
				return result;
			})(), timeout]);
			const serialized = JSON.stringify(value);
			if (serialized === undefined) throw new Error('INVALID_TOOL_OUTPUT');
			const bytes = Buffer.byteLength(serialized, 'utf8');
			const tokens = options.tokenizer.countTokens(serialized);
			const byteLimits = [options.budget.maxFetchedBytes, options.environment?.maxFetchedBytes]
				.filter((v): v is number => v !== undefined);
			const byteLimit = byteLimits.length ? Math.min(...byteLimits) : undefined;
			const tokenLimit = Math.min(options.budget.maxTokens, options.environment?.maxTokens ?? Infinity);
			if (!Number.isSafeInteger(tokens) || tokens < 0 || !Number.isSafeInteger(options.budget.maxTokens)
				|| !Number.isSafeInteger(tokenLimit) || fetchedTokens + tokens > tokenLimit
				|| (byteLimit !== undefined && (!Number.isSafeInteger(byteLimit) || byteLimit < 0 || fetchedBytes + bytes > byteLimit))) {
				status = 'BUDGET_EXHAUSTED'; addStep({ kind: 'BUDGET', reason: 'TOOL_OUTPUT_BUDGET_EXCEEDED', durationMs: Date.now() - started }); return null;
			}
			fetchedBytes += bytes; fetchedTokens += tokens;
			addStep({ kind, durationMs: Date.now() - started }); return value;
		} catch {
			status = controller.signal.aborted ? 'BUDGET_EXHAUSTED' : 'DEGRADED';
			addStep({ kind, reason: controller.signal.aborted ? 'DEADLINE_EXCEEDED' : 'OWNER_LOOKUP_FAILED', durationMs: Date.now() - started }); return null;
		} finally { if (timer) clearTimeout(timer); }
	}

	return {
		async search(request: Omit<RlmSearchRequest, 'requestId' | 'workspaceRevision' | 'policyRevision' | 'budget'>) {
			if (!allow('SEARCH')) return null;
			counters.searchCalls += 1; counters.subcalls += 1;
			const search = options.search ?? (async (input: RlmSearchRequest) => createRlmSearchAdapter({
				cache: options.cache, resolveScope: options.resolveSearchScope,
			}).search(input));
			let result: RlmSearchResult;
			try {
				result = await search({ ...request, requestId: options.requestId, workspaceRevision: options.workspaceRevision,
					policyRevision: options.policyRevision, budget: options.budget, environment: options.environment });
			} catch {
				status = 'FAILED';
				addStep({ kind: 'SEARCH', reason: 'RLM_PROGRAM_FAILED', durationMs: 0 });
				return null;
			}
			counters.cacheHits += result.trace.steps.filter((step) => step.cacheStatus === 'HIT').length;
			counters.cacheMisses += result.trace.steps.filter((step) => step.cacheStatus === 'MISS').length;
			selectedCanonicalIds.push(...result.response.topPacketKeys);
			steps.push(...result.trace.steps.map((step) => ({ ...step, sequence: steps.length + step.sequence })));
			return result;
		},
		async recurse<T>(depth: number, operation: () => Promise<T>): Promise<T | null> {
			if (!Number.isSafeInteger(depth) || depth < 0 || depth > Math.min(options.budget.maxDepth, options.environment?.maxDepth ?? Infinity)) {
				status = 'BUDGET_EXHAUSTED';
				addStep({ kind: 'BUDGET', reason: 'DEPTH_LIMIT_EXCEEDED', durationMs: 0 });
				return null;
			}
			if (!allow('RECURSE')) return null;
			counters.subcalls += 1;
			counters.depthReached = Math.max(counters.depthReached, depth);
			return operation();
		},
		async admitAceFeatureSnapshot(request: RlmSearchRequest, result: RlmSearchResult): Promise<RlmAceFeatureAdmissionResultV1> {
			if (!options.aceFeatureBundleProvider) return { status: 'UNAVAILABLE', reason: 'SERVER_FEATURE_BUNDLE_UNAVAILABLE' };
			return admitRlmResultToAceFeatureSnapshotV1({
				provider: options.aceFeatureBundleProvider,
				request,
				result,
			});
		},
		inspectPacket: (packetKey: string) => inspect('PACKET', packetKey, signal => options.tools.packet(packetKey, signal)),
		inspectSource: (sourceRef: string, span?: { start: number; end: number }) => inspect('SOURCE', sourceRef, signal => options.tools.source(sourceRef, span, signal)),
		inspectGraph: (canonicalId: string, depth: number) => {
			if (!Number.isSafeInteger(depth) || depth < 0 || depth > Math.min(options.budget.maxDepth, options.environment?.maxDepth ?? Infinity)) {
				status = 'BUDGET_EXHAUSTED'; addStep({ kind: 'BUDGET', reason: 'DEPTH_LIMIT_EXCEEDED', durationMs: 0 }); return Promise.resolve(null);
			}
			return inspect('GRAPH', canonicalId, signal => options.tools.graph(canonicalId, depth, signal));
		},
		inspectProcess: (processId: string, name?: string) => inspect('PROCESS', processId, signal => options.tools.process(processId, name, signal)),
		visitSubproblem(operationKind: string, subproblem: string, filterHash = ''): boolean {
			const key = loopKey(operationKind, subproblem, filterHash);
			if (visited.has(key)) { counters.duplicateSubproblemsSuppressed += 1; addStep({ kind: 'LOOP', reason: 'DUPLICATE_SUBPROBLEM_SUPPRESSED', durationMs: 0 }); return false; }
			visited.add(key); return true;
		},
		receipt(): RlmRuntimeReceipt {
			const trace: RlmTrace = { requestId: options.requestId, workspaceRevision: options.workspaceRevision,
				policyRevision: options.policyRevision, depthReached: counters.depthReached, subcalls: counters.subcalls,
				steps: steps.map((step, index) => ({ ...step, sequence: index })), status,
				...(status === 'FAILED' ? { failureCode: 'RLM_PROGRAM_FAILED' as const } : {}) };
			return { ...trace, limits: options.budget, observed: { ...counters }, selectedCanonicalIds: [...new Set(selectedCanonicalIds)], termination: status, durationMs: Date.now() - startedAt, environment: options.environment };
		},
	};
}
