import { describe, expect, it } from 'vitest';
import { createRlmRuntime } from './rlm-runtime.js';
import type { RlmBudget } from './rlm-contract.js';
import { admitRlmResultToAceFeatureSnapshotV1 } from './rlm-ace-feature-admission-v1.js';

const budget = (overrides: Partial<RlmBudget> = {}): RlmBudget => ({
	maxDepth: 2, maxSubcalls: 2, maxSearchCalls: 1, maxGraphExpansions: 1, maxProcessLookups: 1,
	maxPacketHydrations: 1, maxSourceReads: 1, maxPacketsHydrated: 1, maxTokens: 1000, deadlineMs: 1000, ...overrides,
});
function runtime(overrides: Partial<RlmBudget> = {}) {
	return createRlmRuntime({ requestId: 'req-1', workspaceRevision: 'workspace-r1', policyRevision: 'policy-r1', budget: budget(overrides),
		tokenizer: { revision: 'fixture-tokenizer', countTokens: text => text.length },
		authorizeInspection: async () => true,
		environment: { schema: 'atlas.rlm-environment.v1', contextArtifactId: 'context', candidateSnapshotRevision: 'snapshot',
			ordinalMapChecksum: 'map', candidateOrdinals: [1], permittedOperations: ['FETCH_PACKET', 'FETCH_SOURCE', 'FETCH_RELATION', 'FETCH_PROCESS'],
			maxDepth: 2, maxSubcalls: 2, maxTokens: 1000, maxWallClockMs: 1000, maxFetchedBytes: 4096, maxCandidateExpansion: 2 },
		tools: { packet: async (key) => ({ packetKey: key }), source: async (ref) => ({ sourceRef: ref }), graph: async (id) => ({ canonicalId: id }), process: async (id) => ({ processId: id }) },
		search: async () => ({ response: { packets: [], topPacketKeys: ['packet-1'], metadata: {} as never, provenance: {} as never }, trace: { requestId: 'req-1', workspaceRevision: 'workspace-r1', policyRevision: 'policy-r1', depthReached: 0, subcalls: 1, steps: [], status: 'COMPLETED' } }), });
}
describe('bounded RLM runtime', () => {
	it('discards tool results when the grant is revoked during lookup', async () => {
		const options = runtimeOptions();
		let checks = 0;
		const rlm = createRlmRuntime({ ...options, authorizeInspection: async () => ++checks === 1,
			tokenizer: { revision: 'fixture', countTokens: () => 1 },
			environment: { schema: 'atlas.rlm-environment.v1', contextArtifactId: 'c', candidateSnapshotRevision: 's', ordinalMapChecksum: 'm',
				candidateOrdinals: [1], permittedOperations: ['FETCH_PACKET'], maxDepth: 1, maxSubcalls: 1, maxTokens: 10,
				maxWallClockMs: 1000, maxFetchedBytes: 100, maxCandidateExpansion: 1 } });
		expect(await rlm.inspectPacket('packet')).toBeNull();
		expect(checks).toBe(2);
		expect(rlm.receipt().termination).toBe('DEGRADED');
	});
	it('rejects nonfinite and negative budgets before invoking any tool', () => {
		for (const value of [NaN, Infinity, -1, 0.5]) {
			expect(() => createRlmRuntime({ ...runtimeOptions(), budget: budget({ maxTokens: value }) })).toThrow('RLM_BUDGET_INVALID');
		}
	});
	it('refuses inspection without a current grant before invoking the owner', async () => {
		let calls = 0;
		const options = runtimeOptions();
		const rlm = createRlmRuntime({ ...options, tools: { ...options.tools, packet: async () => { calls++; return {}; } } });
		expect(await rlm.inspectPacket('foreign')).toBeNull();
		expect(calls).toBe(0);
		expect(rlm.receipt().steps.at(-1)?.reason).toBe('INSPECTION_NOT_AUTHORIZED');
	});
	it('rejects oversized tool output using the serving token budget', async () => {
		const options = runtimeOptions();
		const rlm = createRlmRuntime({ ...options, authorizeInspection: async () => true,
			environment: { schema: 'atlas.rlm-environment.v1', contextArtifactId: 'c', candidateSnapshotRevision: 's', ordinalMapChecksum: 'm', candidateOrdinals: [1],
				permittedOperations: ['FETCH_PACKET'], maxDepth: 1, maxSubcalls: 1, maxTokens: 2, maxWallClockMs: 1000, maxFetchedBytes: 100, maxCandidateExpansion: 1 },
			tokenizer: { revision: 'fixture', countTokens: () => 3 } });
		expect(await rlm.inspectPacket('packet')).toBeNull();
		expect(rlm.receipt().termination).toBe('BUDGET_EXHAUSTED');
	});
	it('rejects missing tokenizer and excessive graph depth', async () => {
		const rlm = createRlmRuntime(runtimeOptions());
		expect(await rlm.inspectSource('source')).toBeNull();
		expect(rlm.receipt().steps.at(-1)?.reason).toBe('INSPECTION_NOT_AUTHORIZED');
		expect(await rlm.inspectGraph('node', -1)).toBeNull();
	});
	it('enforces search limits and preserves partial evidence', async () => {
		const rlm = runtime(); await rlm.search({ query: 'one' }); await expect(rlm.search({ query: 'two' })).resolves.toBeNull();
		const receipt = rlm.receipt(); expect(receipt.termination).toBe('BUDGET_EXHAUSTED'); expect(receipt.selectedCanonicalIds).toEqual(['packet-1']);
	});
	it('enforces recursive depth before issuing work', async () => {
		const rlm = runtime({ maxDepth: 1 });
		const result = await rlm.recurse(2, async () => 'must-not-run');
		expect(result).toBeNull();
		expect(rlm.receipt().termination).toBe('BUDGET_EXHAUSTED');
	});
	it('suppresses duplicates but distinguishes filters', () => {
		const rlm = runtime(); expect(rlm.visitSubproblem('GRAPH', 'Find callers', 'filters-a')).toBe(true); expect(rlm.visitSubproblem('GRAPH', ' find   callers ', 'filters-a')).toBe(false); expect(rlm.visitSubproblem('GRAPH', 'Find callers', 'filters-b')).toBe(true);
	});
	it('uses bounded owner inspection tools', async () => {
		const rlm = runtime(); await expect(rlm.inspectGraph('symbol-1', 1)).resolves.toEqual({ canonicalId: 'symbol-1' }); await expect(rlm.inspectProcess('process-1')).resolves.toEqual({ processId: 'process-1' }); expect(rlm.receipt().observed.graphCalls).toBe(1); expect(rlm.receipt().observed.processCalls).toBe(1);
	});
	it('fails closed when the recursive/search program throws', async () => {
		const rlm = createRlmRuntime({ ...runtimeOptions(), search: async () => { throw new Error('program failure'); } });
		await expect(rlm.search({ query: 'failure' })).resolves.toBeNull();
		expect(rlm.receipt().termination).toBe('FAILED');
		expect(rlm.receipt().failureCode).toBe('RLM_PROGRAM_FAILED');
	});
	it('returns typed unavailable when no server feature bundle exists', async () => {
		const result = await admitRlmResultToAceFeatureSnapshotV1({
			provider: { get: async () => null },
			request: { requestId: 'req-1', workspaceRevision: 'workspace-r1', policyRevision: 'policy-r1', query: 'q', budget: budget() },
			result: { response: { packets: [], topPacketKeys: [], metadata: {} as never, provenance: {} as never }, trace: { requestId: 'req-1', workspaceRevision: 'workspace-r1', policyRevision: 'policy-r1', depthReached: 0, subcalls: 0, steps: [], status: 'COMPLETED' } },
		});
		expect(result).toEqual({ status: 'UNAVAILABLE', reason: 'SERVER_FEATURE_BUNDLE_UNAVAILABLE' });
	});
});

function runtimeOptions() {
	return { requestId: 'req-1', workspaceRevision: 'workspace-r1', policyRevision: 'policy-r1', budget: budget(),
		tools: { packet: async (key: string) => ({ packetKey: key }), source: async (ref: string) => ({ sourceRef: ref }), graph: async (id: string) => ({ canonicalId: id }), process: async (id: string) => ({ processId: id }) } };
}
