import { describe, it, expect } from 'vitest';
import {
	computeRuntimeCacheIdentityDigestV1,
	evaluateRuntimeCacheAdmissionV1,
	type RuntimeCacheIdentityV1,
	type RuntimeCacheAdmissionEntryV1,
} from './runtime-cache-admission-v1.js';

function baseIdentity(overrides: Partial<RuntimeCacheIdentityV1> = {}): RuntimeCacheIdentityV1 {
	return {
		actorId: 'user-1',
		aclRevision: 'acl:v1',
		workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
		workspaceRevision: 'sha256:e0a457ea',
		sourceRevision: 'sha256:src1',
		sourceChecksum: 'sha256:chk1',
		eg2ArtifactSha256: 'ddb23431',
		eg2Endpoint: '/embed',
		eg2QueryRecipe: 'task: code retrieval | query: ',
		queryVectorSha256: 'sha256:b31ce418',
		representationRevision: 'sha256:rep1',
		projectionRevision: 'sha256:1207d5ab',
		graphSnapshotId: 'graph:v1',
		ordinalEpoch: 42,
		featureAbiRevision: '13d-v1',
		featureMaskHex: '0x1fff',
		rankerRevision: 'rank:v1',
		ornithModelId: 'hforf.gguf',
		reasoningMode: 'off_budget_0',
		maxCompletionTokens: 512,
		responseSchemaRevision: 'json-schema:v2',
		dspyExecutionMode: 'predict',
		interpreterRevision: 'deno-2.9.9-pyodide',
		toolRegistryRevision: 'tools:v1',
		dspyAdapter: 'dspy_lm15',
		dspySignatureRevision: 'sig:v2',
		promptRevision: 'prompt:v2',
		ontologyRevision: 'sha256:onto1',
		aceCheckpointSha256: 'sha256:ace3',
		...overrides,
	};
}

async function makeEntry(
	identity: RuntimeCacheIdentityV1,
	overrides: Partial<RuntimeCacheAdmissionEntryV1> = {},
): Promise<RuntimeCacheAdmissionEntryV1> {
	return {
		keyDigest: await computeRuntimeCacheIdentityDigestV1(identity),
		identity,
		sealedProposalSha256: 'sha256:sealed1',
		revoked: false,
		...overrides,
	};
}

describe('runtime-cache-admission-v1', () => {
	it('rejects matching incomplete identities', async () => {
		for (const id of [baseIdentity({ aceCheckpointSha256: ' ' }), baseIdentity({ ordinalEpoch: -1 }), {} as RuntimeCacheIdentityV1]) {
			expect(await evaluateRuntimeCacheAdmissionV1(id, await makeEntry(id), true))
				.toMatchObject({ decision: 'REJECTED', reason: 'INCOMPLETE_IDENTITY', reusable: false });
		}
	});
	it('rejects a modified query digest before returning a hint', async () => {
		const entry = await makeEntry(baseIdentity());
		entry.identity.queryVectorSha256 = 'sha256:changed';
		expect(await evaluateRuntimeCacheAdmissionV1(baseIdentity(), entry, true))
			.toMatchObject({ decision: 'REJECTED', reason: 'KEY_DIGEST_MISMATCH', candidateHintOnly: false });
	});
	it('returns EXACT_HIT when auth, revisions, recipe, epoch, and digest match', async () => {
		const id = baseIdentity();
		const res = await evaluateRuntimeCacheAdmissionV1(id, await makeEntry(id), true);
		expect(res.decision).toBe('EXACT_HIT');
		expect(res.reusable).toBe(true);
		expect(res.candidateHintOnly).toBe(false);
	});

	it('returns NEAR_HIT (hint only, never reusable) when only query vector differs', async () => {
		const cached = await makeEntry(baseIdentity());
		const req = baseIdentity({ queryVectorSha256: 'sha256:different' });
		const res = await evaluateRuntimeCacheAdmissionV1(req, cached, true);
		expect(res.decision).toBe('NEAR_HIT');
		expect(res.reusable).toBe(false);
		expect(res.candidateHintOnly).toBe(true);
	});

	it.each([
		['revoked auth', (id: RuntimeCacheIdentityV1) => id, 'AUTHORIZATION_DENIED', false],
		['wrong workspace', (id: RuntimeCacheIdentityV1) => ({ ...id, workspaceId: 'ws-other' }), 'WORKSPACE_MISMATCH', true],
		['stale source', (id: RuntimeCacheIdentityV1) => ({ ...id, sourceRevision: 'sha256:stale' }), 'SOURCE_REVISION_MISMATCH', true],
		['changed ontology', (id: RuntimeCacheIdentityV1) => ({ ...id, ontologyRevision: 'sha256:onto2' }), 'ONTOLOGY_REVISION_MISMATCH', true],
		['changed model', (id: RuntimeCacheIdentityV1) => ({ ...id, ornithModelId: 'other.gguf' }), 'MODEL_MISMATCH', true],
		['changed reasoning mode', (id: RuntimeCacheIdentityV1) => ({ ...id, reasoningMode: 'on' }), 'REASONING_MODE_MISMATCH', true],
		['changed completion budget', (id: RuntimeCacheIdentityV1) => ({ ...id, maxCompletionTokens: 768 }), 'COMPLETION_BUDGET_MISMATCH', true],
		['changed response schema', (id: RuntimeCacheIdentityV1) => ({ ...id, responseSchemaRevision: 'json-schema:v3' }), 'RESPONSE_SCHEMA_MISMATCH', true],
		['changed execution mode', (id: RuntimeCacheIdentityV1) => ({ ...id, dspyExecutionMode: 'native_rlm' as const }), 'EXECUTION_MODE_MISMATCH', true],
		['changed interpreter rev', (id: RuntimeCacheIdentityV1) => ({ ...id, interpreterRevision: 'deno-3.0.0' }), 'INTERPRETER_REVISION_MISMATCH', true],
		['changed tool registry rev', (id: RuntimeCacheIdentityV1) => ({ ...id, toolRegistryRevision: 'tools:v2' }), 'TOOL_REGISTRY_REVISION_MISMATCH', true],
		['changed DSPy adapter', (id: RuntimeCacheIdentityV1) => ({ ...id, dspyAdapter: 'llama_server_strict_json_schema' }), 'DSPY_ADAPTER_MISMATCH', true],
		['wrong EG2 endpoint', (id: RuntimeCacheIdentityV1) => ({ ...id, eg2Endpoint: '/v1/embeddings' as const }), 'EG2_ENDPOINT_MISMATCH', true],
		['wrong EG2 recipe', (id: RuntimeCacheIdentityV1) => ({ ...id, eg2QueryRecipe: 'task: search result | query: ' }), 'EG2_RECIPE_MISMATCH', true],
		['ordinal epoch mismatch', (id: RuntimeCacheIdentityV1) => ({ ...id, ordinalEpoch: 43 }), 'ORDINAL_EPOCH_MISMATCH', true],
	])('rejects %s', async (_label, mutate, expectedReason, auth) => {
		const base = baseIdentity();
		const res = await evaluateRuntimeCacheAdmissionV1(mutate(base), await makeEntry(base), auth);
		expect(res.decision).toBe('REJECTED');
		expect(res.reason).toBe(expectedReason);
		expect(res.reusable).toBe(false);
	});

	it('rejects revoked entry and missing sealed receipt', async () => {
		const id = baseIdentity();
		const revoked = await evaluateRuntimeCacheAdmissionV1(id, await makeEntry(id, { revoked: true }), true);
		expect(revoked.decision).toBe('REJECTED');
		expect(revoked.reason).toBe('CACHE_ENTRY_REVOKED');

		const noReceipt = await evaluateRuntimeCacheAdmissionV1(id, await makeEntry(id, { sealedProposalSha256: '' }), true);
		expect(noReceipt.decision).toBe('REJECTED');
		expect(noReceipt.reason).toBe('MISSING_SEALED_RECEIPT');
	});
});
