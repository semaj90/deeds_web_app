import { describe, expect, it, vi } from 'vitest';
import {
	computeRuntimeCacheIdentityDigestV1,
	type RuntimeCacheAdmissionEntryV1,
	type RuntimeCacheIdentityV1,
} from '$lib/runtime-cache/runtime-cache-admission-v1.js';
import { RedactingSpanExporterV1 } from '$lib/server/observability/telemetry-redaction-v1.js';
import { materializeCandidateOrdinalMap } from './features/canonical-candidate-v1.js';
import { createWorkspaceHeadV1 } from './workspace/workspace-event-sourcing-v1.js';
import { startOrdinalEpochReplayV1 } from './workspace/ordinal-epoch-replay-v1.js';
import { resolveAdmittedRuntimeCacheV1, type RuntimeCacheTelemetrySinkV1 } from './runtime-cache-admission-bridge-v1.js';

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

async function makeEntry(
	identity: RuntimeCacheIdentityV1,
	overrides: Partial<RuntimeCacheAdmissionEntryV1> = {},
): Promise<RuntimeCacheAdmissionEntryV1> {
	return {
		keyDigest: await computeRuntimeCacheIdentityDigestV1(identity),
		identity,
		sealedProposalSha256: 'sha256:8acdf4185d75f4ef8e5a37020d28346f6f8ad95ad118b363d7d459cbd7a14379',
		revoked: false,
		...overrides,
	};
}

function makeTelemetrySink(): RuntimeCacheTelemetrySinkV1 & {
	hits: number;
	misses: number;
	passed: number;
	failed: number;
} {
	const sink = {
		hits: 0,
		misses: 0,
		passed: 0,
		failed: 0,
		async recordCacheHit() {
			sink.hits += 1;
		},
		async recordCacheMiss() {
			sink.misses += 1;
		},
		async recordValidationGate(ok: boolean) {
			if (ok) sink.passed += 1;
			else sink.failed += 1;
		},
	};
	return sink;
}

function makeEpochFixture() {
	const workspaceId = '625743d2-092b-4fa8-abe0-9dc094920c80';
	const sha = (c: string) => 'sha256:' + c.repeat(64);
	const head = createWorkspaceHeadV1({
		workspaceId,
		baseSnapshotRevision: sha('a'),
		deltaRootChecksum: sha('b'),
	});
	const ordinalMap = materializeCandidateOrdinalMap({
		workspaceRevision: head.workspaceHeadRevision,
		candidateSnapshotRevision: 'snapshot:wave29',
		producerRevision: 'wave29-test',
		candidates: [
			{
				canonicalId: 'chunk:1',
				packetKey: 'packet:1',
				sourceRef: 'src/a.ts',
				treeNodeId: null,
				symbolVersionId: null,
				workspaceRevision: head.workspaceHeadRevision,
				sourceRevision: sha('c'),
				graphRevision: null,
				semanticRevision: null,
				degradedIdentity: false,
				evidenceRefs: [],
			},
		],
	});
	const state = startOrdinalEpochReplayV1({
		ordinalMap,
		head,
		ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
		graphWatermark: 'graph:wm:1',
		dagEpoch: 'dag:1',
		eligibleOrdinals: [0],
	});
	return {
		state,
		current: {
			workspaceId,
			workspaceHeadRevision: state.head.workspaceHeadRevision,
			graphWatermark: state.graphWatermark,
			dagEpoch: state.dagEpoch,
			ordinalMapChecksum: state.ordinalMap.ordinalMapChecksum,
		},
	};
}

describe('runtime-cache-admission-bridge-v1 (isolated route + OTel redaction)', () => {
	it('returns EXACT_HIT, records hit telemetry, and strips non-allowlisted span attributes', async () => {
		const id = baseIdentity();
		const entry = await makeEntry(id);
		const telemetry = makeTelemetrySink();
		const exportedSpans: any[] = [];
		const exporter = new RedactingSpanExporterV1({
			export(spans, cb) {
				exportedSpans.push(...spans);
				cb({ code: 0 });
			},
			async shutdown() {},
		});

		const res = await resolveAdmittedRuntimeCacheV1({
			requestId: 'req-wave29-1',
			route: '/api/atlas/runtime-cache/redis',
			currentAuthorized: true,
			requestIdentity: id,
			lookupEntry: async () => entry,
			ordinalGate: makeEpochFixture(),
			telemetry,
			spanExporter: exporter,
			rawSpanAttributes: {
				prompt: 'SECRET_PROMPT_MUST_NOT_EXPORT',
				authorization: 'Bearer SECRET_TOKEN',
				'http.url': 'http://127.0.0.1:5173/api/atlas/runtime-cache/redis?token=LEAK',
			},
		});

		expect(res.httpStatus).toBe(200);
		expect(res.decision).toBe('EXACT_HIT');
		expect(res.reusable).toBe(true);
		expect(res.candidateHintOnly).toBe(false);
		expect(res.sealedProposalSha256).toBe(entry.sealedProposalSha256);
		expect(res.canonicalAuthority).toBe(false);
		expect(res.writesPerformed).toBe(false);
		expect(res.productionAdmission).toBe(false);
		expect(res.trainingEligible).toBe(false);

		expect(telemetry).toMatchObject({ hits: 1, misses: 0, passed: 1, failed: 0 });
		expect(exportedSpans).toHaveLength(1);
		expect(exportedSpans[0].events).toEqual([]);
		expect(exportedSpans[0].attributes).not.toHaveProperty('prompt');
		expect(exportedSpans[0].attributes).not.toHaveProperty('authorization');
		expect(exportedSpans[0].attributes).not.toHaveProperty('http.url');
		expect(exportedSpans[0].attributes['url.path']).toBe('/api/atlas/runtime-cache/redis');
		expect(exportedSpans[0].attributes['atlas.evidence_validity']).toBe('DIGEST_VERIFIED');
		expect(exportedSpans[0].attributes['atlas.canonical_admission']).toBe('NOT_ADMITTED');
		expect(exportedSpans[0].attributes['parent_atlas.request_id']).toBe('req-wave29-1');
	});

	it('returns NEAR_HIT (hint only, sealedProposalSha256=null) when only query vector differs', async () => {
		const cached = await makeEntry(baseIdentity());
		const req = baseIdentity({ queryVectorSha256: 'sha256:different-query-vector' });
		const telemetry = makeTelemetrySink();

		const res = await resolveAdmittedRuntimeCacheV1({
			requestId: 'req-wave29-2',
			route: '/api/atlas/runtime-cache/redis',
			currentAuthorized: true,
			requestIdentity: req,
			lookupEntry: async () => cached,
			telemetry,
		});

		expect(res.httpStatus).toBe(200);
		expect(res.decision).toBe('NEAR_HIT');
		expect(res.candidateHintOnly).toBe(true);
		expect(res.reusable).toBe(false);
		expect(res.sealedProposalSha256).toBeNull();
		expect(telemetry).toMatchObject({ hits: 0, misses: 1, passed: 1, failed: 0 });
		expect(res.telemetryAttributes['atlas.evidence_validity']).toBe('NOT_VERIFIED');
	});

	it('fails closed with HTTP 403 and never invokes cache lookup when unauthorized', async () => {
		const lookupEntry = vi.fn();
		const telemetry = makeTelemetrySink();

		const res = await resolveAdmittedRuntimeCacheV1({
			requestId: 'req-wave29-3',
			route: '/api/atlas/runtime-cache/redis',
			currentAuthorized: false,
			requestIdentity: baseIdentity(),
			lookupEntry,
			telemetry,
		});

		expect(res.httpStatus).toBe(403);
		expect(res.decision).toBe('REJECTED');
		expect(res.reason).toBe('AUTHORIZATION_DENIED');
		expect(res.sealedProposalSha256).toBeNull();
		expect(lookupEntry).not.toHaveBeenCalled();
		expect(telemetry).toMatchObject({ hits: 0, misses: 1, passed: 0, failed: 1 });
	});

	it('fails closed on ORDINAL_EPOCH_STALE even when identity fields match', async () => {
		const id = baseIdentity();
		const cached = await makeEntry(id);
		const lookupEntry = vi.fn(async () => cached);
		const telemetry = makeTelemetrySink();
		const fixture = makeEpochFixture();

		const res = await resolveAdmittedRuntimeCacheV1({
			requestId: 'req-wave29-4',
			route: '/api/atlas/runtime-cache/redis',
			currentAuthorized: true,
			requestIdentity: id,
			lookupEntry,
			ordinalGate: {
				state: fixture.state,
				current: { ...fixture.current, dagEpoch: 'dag:2-stale' },
			},
			telemetry,
		});

		expect(res.httpStatus).toBe(200);
		expect(res.decision).toBe('REJECTED');
		expect(res.reason).toBe('ORDINAL_EPOCH_STALE');
		expect(res.reusable).toBe(false);
		expect(res.sealedProposalSha256).toBeNull();
		expect(lookupEntry).not.toHaveBeenCalled();
		expect(telemetry).toMatchObject({ hits: 0, misses: 1, passed: 0, failed: 1 });
		expect(res.telemetryAttributes['atlas.first_failing_boundary']).toBe('ORDINAL_EPOCH_FENCE');
	});

	it('rejects EG2 recipe, reasoning mode, or revoked entry mismatches without leaking receipt digest', async () => {
		const base = baseIdentity();
		const cached = await makeEntry(base);
		const telemetry = makeTelemetrySink();

		const recipeRes = await resolveAdmittedRuntimeCacheV1({
			requestId: 'req-wave29-5',
			route: '/api/atlas/runtime-cache/redis',
			currentAuthorized: true,
			requestIdentity: baseIdentity({ eg2QueryRecipe: 'task: search result | query: ' }),
			lookupEntry: async () => cached,
			telemetry,
		});
		expect(recipeRes.decision).toBe('REJECTED');
		expect(recipeRes.reason).toBe('EG2_RECIPE_MISMATCH');
		expect(recipeRes.sealedProposalSha256).toBeNull();

		const revokedRes = await resolveAdmittedRuntimeCacheV1({
			requestId: 'req-wave29-6',
			route: '/api/atlas/runtime-cache/redis',
			currentAuthorized: true,
			requestIdentity: base,
			lookupEntry: async () => makeEntry(base, { revoked: true }),
			telemetry,
		});
		expect(revokedRes.decision).toBe('REJECTED');
		expect(revokedRes.reason).toBe('CACHE_ENTRY_REVOKED');
		expect(revokedRes.sealedProposalSha256).toBeNull();
		expect(telemetry).toMatchObject({ hits: 0, misses: 2, passed: 0, failed: 2 });
	});
});
