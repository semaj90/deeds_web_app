import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	computeRuntimeCacheIdentityDigestV1,
	type RuntimeCacheAdmissionEntryV1,
	type RuntimeCacheIdentityV1,
} from '$lib/runtime-cache/runtime-cache-admission-v1.js';

const { getMock, setMock, keysMock } = vi.hoisted(() => ({
	getMock: vi.fn(),
	setMock: vi.fn(),
	keysMock: vi.fn(),
}));

vi.mock('$lib/server/redis.js', () => ({
	getRedis: () => ({
		get: getMock,
		set: setMock,
		keys: keysMock,
	}),
}));

import { GET, POST } from './+server.js';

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
		queryVectorSha256: 'sha256:b31ce418fe8f041d4dcaf2ee7d3e9a01ef01cfb653fbce0e11ffd930d06ee03f',
		representationRevision: 'sha256:rep1',
		projectionRevision: 'sha256:1207d5ab',
		graphSnapshotId: 'graph:v1',
		ordinalEpoch: 42,
		featureAbiRevision: '13d-v1',
		featureMaskHex: '0x1fff',
		rankerRevision: 'rank:v1',
		ornithModelId: 'ornith-1.5-9b',
		reasoningMode: 'off_budget_0',
		maxCompletionTokens: 512,
		responseSchemaRevision: 'json-schema:v2',
		dspyExecutionMode: 'native_rlm',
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

function makeEvent(body: unknown, userId: string | null = 'user-1') {
	return {
		request: new Request('http://localhost/api/atlas/runtime-cache/redis', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-route-test' },
			body: JSON.stringify(body),
		}),
		locals: { user: userId ? { id: userId } : null },
	} as any;
}

describe('/api/atlas/runtime-cache/redis route (admit-readonly + backward compat)', () => {
	beforeEach(() => {
		getMock.mockReset();
		setMock.mockReset();
		keysMock.mockReset();
	});

	it('preserves 401 when unauthenticated', async () => {
		const res = await POST(makeEvent({ mode: 'admit-readonly', key: 'ace:k1', requestIdentity: baseIdentity() }, null));
		expect(res.status).toBe(401);
		expect(getMock).not.toHaveBeenCalled();
		expect(setMock).not.toHaveBeenCalled();
	});

	it('returns EXACT_HIT in admit-readonly mode with zero Redis writes', async () => {
		const id = baseIdentity();
		const entry: RuntimeCacheAdmissionEntryV1 = {
			keyDigest: await computeRuntimeCacheIdentityDigestV1(id),
			identity: id,
			sealedProposalSha256: 'sha256:8acdf4185d75f4ef8e5a37020d28346f6f8ad95ad118b363d7d459cbd7a14379',
			revoked: false,
		};
		getMock.mockResolvedValueOnce(JSON.stringify(entry));

		const res = await POST(makeEvent({ mode: 'admit-readonly', key: 'ace:packet:1', requestIdentity: id }));
		expect(res.status).toBe(200);
		const data = await res.json();
		expect(data).toMatchObject({
			ok: true,
			schema: 'atlas.runtime-cache-admission-response.v1',
			decision: 'EXACT_HIT',
			reusable: true,
			candidateHintOnly: false,
			sealedProposalSha256: entry.sealedProposalSha256,
			canonicalAuthority: false,
			writesPerformed: false,
			productionAdmission: false,
			trainingEligible: false,
		});
		expect(data.telemetryAttributes['parent_atlas.request_id']).toBe('req-route-test');
		expect(getMock).toHaveBeenCalledWith('ace:packet:1');
		expect(setMock).not.toHaveBeenCalled();
	});

	it('fails closed with 403 when requestIdentity.actorId does not match authenticated user', async () => {
		const res = await POST(
			makeEvent({ mode: 'admit-readonly', key: 'ace:packet:1', requestIdentity: baseIdentity({ actorId: 'other-user' }) }, 'user-1'),
		);
		expect(res.status).toBe(403);
		const data = await res.json();
		expect(data.decision).toBe('REJECTED');
		expect(data.reason).toBe('AUTHORIZATION_DENIED');
		expect(getMock).not.toHaveBeenCalled();
		expect(setMock).not.toHaveBeenCalled();
	});

	it('returns NEAR_HIT (hint only, sealedProposalSha256=null) and never writes on vector mismatch', async () => {
		const cachedId = baseIdentity();
		const entry: RuntimeCacheAdmissionEntryV1 = {
			keyDigest: await computeRuntimeCacheIdentityDigestV1(cachedId),
			identity: cachedId,
			sealedProposalSha256: 'sha256:sealed',
			revoked: false,
		};
		getMock.mockResolvedValueOnce(JSON.stringify(entry));

		const res = await POST(
			makeEvent({
				mode: 'admit-readonly',
				key: 'ace:packet:1',
				requestIdentity: baseIdentity({ queryVectorSha256: 'sha256:different' }),
			}),
		);
		expect(res.status).toBe(200);
		const data = await res.json();
		expect(data.decision).toBe('NEAR_HIT');
		expect(data.candidateHintOnly).toBe(true);
		expect(data.reusable).toBe(false);
		expect(data.sealedProposalSha256).toBeNull();
		expect(setMock).not.toHaveBeenCalled();
	});

	it('rejects disallowed key prefix in admit-readonly mode without touching Redis', async () => {
		const res = await POST(
			makeEvent({ mode: 'admit-readonly', key: 'secret:token', requestIdentity: baseIdentity() }),
		);
		expect(res.status).toBe(403);
		expect(getMock).not.toHaveBeenCalled();
		expect(setMock).not.toHaveBeenCalled();
	});

	it('preserves existing GET and POST { key, data, ttl } behavior', async () => {
		getMock.mockResolvedValueOnce(JSON.stringify({ v: 1 }));
		const getRes = await GET({
			url: new URL('http://localhost/api/atlas/runtime-cache/redis?key=sw:test'),
			locals: { user: { id: 'user-1' } },
		} as any);
		expect(getRes.status).toBe(200);
		expect(await getRes.json()).toEqual({ ok: true, key: 'sw:test', data: { v: 1 }, hit: true });

		setMock.mockResolvedValueOnce('OK');
		const postRes = await POST(makeEvent({ key: 'sw:test', data: { v: 2 }, ttl: 60 }));
		expect(postRes.status).toBe(200);
		expect(await postRes.json()).toEqual({ ok: true, key: 'sw:test', ttl: 60 });
		expect(setMock).toHaveBeenCalledWith('sw:test', JSON.stringify({ v: 2 }), 'EX', 60);
	});
});
