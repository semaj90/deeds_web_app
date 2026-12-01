/**
 * Real Valkey verification for the existing BitFrost cache owner.
 *
 * Default mode is read-only: reports eviction policy, memory ceiling, DB key count,
 * and bounded counts for the existing BitFrost packet/heat namespaces.
 * --smoke-write writes one revisioned synthetic ACE fixture through the production
 * BitFrost writer, reads it back through the production reader, and gives it a short TTL.
 * --lru-test is restricted to an explicitly configured, empty loopback test instance
 * on a non-default port. It never changes server configuration or touches shared :6379.
 */
import { Redis } from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import {
	buildAcePacketV3,
	type AceCacheExpectationV3,
	type AcePacketV3,
} from '@deeds/parent-atlas';
import { getValkeyClient } from '$lib/server/cache/valkey-client.js';
import {
	readAcePacketV3FromBitfrostV1,
	writeAcePacketV3ToBitfrostV1,
} from '$lib/server/atlas/cache/bitfrost-residency-warming-v1.js';
import {
	buildAceBitfrostCacheKeyV1,
	type AceBitfrostCacheIdentityV1,
} from '$lib/server/atlas/cache/ace-bitfrost-cache-identity-v1.js';

const smokeWrite = process.argv.includes('--smoke-write');
const lruTest = process.argv.includes('--lru-test');
const MAX_SCAN_PAGES = 100;
const SCAN_COUNT = 1000;
const TEST_TTL_SECONDS = 60;
const MAX_PRESSURE_BYTES = 32 * 1024 * 1024;

function sha256(value: string): string {
	return createHash('sha256').update(value, 'utf8').digest('hex');
}

function configValue(result: unknown, key: string): string | null {
	if (!Array.isArray(result) || result[0] !== key || typeof result[1] !== 'string') return null;
	return result[1];
}

async function countKeys(redis: Redis, pattern: string): Promise<{ count: number; complete: boolean }> {
	let cursor = '0';
	let count = 0;
	for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
		const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT);
		cursor = next;
		count += keys.length;
		if (cursor === '0') return { count, complete: true };
	}
	return { count, complete: false };
}

function makeTestPacket(runId: string): { packet: AcePacketV3; identity: AceBitfrostCacheIdentityV1; expected: AceCacheExpectationV3 } {
	const packetKey = `packet:valkey-live-smoke:${runId}`;
	const sourceRef = `__integration_test__/bitfrost/${runId}.ts`;
	const sourceRevision = `sha256:${sha256(`source:${runId}`)}`;
	const workspaceRevision = `sha256:${sha256(`workspace:${runId}`)}`;
	const packetRevision = `packet:${runId}`;
	const representationRevision = `representation:${runId}`;
	const featureRevision = `feature:${runId}`;
	const graphRevision = `graph:${runId}`;
	const producerRevision = `producer:${runId}`;
	const section = <T,>(data: T, status: 'CURRENT' | 'PENDING' = 'CURRENT', revision: string | null = 'r1') => ({
		status,
		revision,
		evidence_refs: [],
		data,
	});
	const packet = buildAcePacketV3({
		schema: 'atlas.ace-packet.v3',
		base: {
			packet_revision: packetRevision,
			producer_revision: producerRevision,
			envelope: { packet_key: packetKey, source_ref: sourceRef, canonical_source_ref: sourceRef, feature_id: `feature:${runId}`, source_revision: sourceRevision },
			hypergraph: null,
		},
		identity: {
			packet_key: packetKey,
			source_ref: sourceRef,
			workspace_revision: workspaceRevision,
			source_revision: sourceRevision,
			packet_revision: packetRevision,
			producer_revision: producerRevision,
			representation_id: 'semantic_768',
			representation_revision: representationRevision,
			feature_revision: featureRevision,
			graph_revision: graphRevision,
			symbol_version_id: null,
			tree_node_id: null,
		},
		source: section({ language: 'typescript', source_digest: `sha256:${sha256(`source-bytes:${runId}`)}`, start_byte: null, end_byte: null, ast_state: 'REVISION_QUALIFIED' }, 'CURRENT', sourceRevision),
		semantic: section({
			summary: section({ text: null, input_digest: null, model_revision: null }, 'PENDING', null),
			embedding: section({
				model: 'EmbeddingGemma 2 integration fixture',
				dimension: 768,
				input_digest: `sha256:${sha256(`input:${runId}`)}`,
				embedding_digest: `sha256:${sha256(`embedding:${runId}`)}`,
				vector_ref: { kind: 'CANDIDATE_ORDINAL', value: runId },
			}, 'CURRENT', representationRevision),
			keywords: [], entities: [], concept_ids: [], domain_class: null,
		}),
		topology: section({ community_id: null, pagerank: null, som: null, kmeans_cluster: null, centroid_refs: [] }, 'CURRENT', graphRevision),
		residency: section({ tier: 'COLD', lod: 'IDENTITY', utility: null, prefetch_reasons: [], cache_identity_checksum: null }, 'PENDING', null),
		evidence: section({ refs: [], contradictions: [], stale_refs: [] }),
	});
	const identity: AceBitfrostCacheIdentityV1 = {
		cacheKind: 'ACE_PACKET',
		artifactKind: 'ace_packet_v3',
		workspaceRevision,
		sourceRevision,
		packetRevision,
		representationId: 'semantic_768',
		representationRevision,
		candidateSnapshotRevision: `test-snapshot:${runId}`,
		ordinalMapChecksum: `sha256:${sha256(`ordinal-map:${runId}`)}`,
		graphRevision,
		featureRevision,
		producerRevision,
		normalizationPolicyRevision: 'l2-renormalize-v1',
		artifactChecksum: packet.integrity.packet_checksum,
	};
	const expected: AceCacheExpectationV3 = {
		packet_key: packetKey,
		source_ref: sourceRef,
		source_revision: sourceRevision,
		workspace_revision: workspaceRevision,
		representation_id: 'semantic_768',
		representation_revision: representationRevision,
		feature_revision: featureRevision,
		graph_revision: graphRevision,
		producer_revision: producerRevision,
		packet_checksum: packet.integrity.packet_checksum,
	};
	return { packet, identity, expected };
}

async function inspect(redis: Redis) {
	const [policyResult, maxMemoryResult, info, dbSize, packetKeys, heatKeys] = await Promise.all([
		redis.config('GET', 'maxmemory-policy'),
		redis.config('GET', 'maxmemory'),
		redis.info('memory'),
		redis.dbsize(),
		countKeys(redis, 'atlas:bitfrost:v1:ace_packet:*'),
		countKeys(redis, 'bitfrost:heat:*'),
	]);
	const usedMemory = /^used_memory:(\d+)\r?$/m.exec(info)?.[1] ?? null;
	return {
		policy: configValue(policyResult, 'maxmemory-policy'),
		maxMemoryBytes: Number(configValue(maxMemoryResult, 'maxmemory') ?? 0),
		usedMemoryBytes: usedMemory ? Number(usedMemory) : null,
		dbSize,
		bitfrostAcePacketKeys: packetKeys,
		bitfrostHeatKeys: heatKeys,
	};
}

async function runLive(redis: Redis) {
	const runId = randomUUID();
	const { packet, identity, expected } = makeTestPacket(runId);
	const embedAllowedPacketKeys = new Set([packet.identity.packet_key]);
	const cacheKey = buildAceBitfrostCacheKeyV1(identity);
	const miss = await readAcePacketV3FromBitfrostV1(redis, { cacheIdentity: identity, expected, embedAllowedPacketKeys });
	if (miss.status !== 'MISS') throw new Error(`EXPECTED_INITIAL_CACHE_MISS:${miss.status}`);
	const write = await writeAcePacketV3ToBitfrostV1(redis, { packet, cacheIdentity: identity, embedAllowedPacketKeys, ttlSeconds: TEST_TTL_SECONDS });
	if (write.status !== 'WRITTEN') throw new Error(`BITFROST_TEST_WRITE_REFUSED:${write.reason}`);
	const hit = await readAcePacketV3FromBitfrostV1(redis, { cacheIdentity: identity, expected, embedAllowedPacketKeys });
	if (hit.status !== 'HIT' || hit.packet.integrity.packet_checksum !== packet.integrity.packet_checksum) {
		throw new Error('BITFROST_TEST_READBACK_MISMATCH');
	}
	const ttlSeconds = await redis.ttl(cacheKey);
	if (ttlSeconds < 1 || ttlSeconds > TEST_TTL_SECONDS) throw new Error(`BITFROST_TEST_TTL_INVALID:${ttlSeconds}`);
	return { status: 'LIVE_OWNER_MISS_WRITE_HIT_PROVEN', cacheKey, packetChecksum: packet.integrity.packet_checksum, ttlSeconds, ttlAssignedForAutomaticExpiry: true };
}

async function runLruTest() {
	const url = process.env.VALKEY_LRU_TEST_URL;
	if (!url) throw new Error('VALKEY_LRU_TEST_URL_REQUIRED; refuse shared-cache eviction pressure');
	const parsed = new URL(url);
	if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || Number(parsed.port || 6379) === 6379) {
		throw new Error('LRU_TEST_REQUIRES_LOOPBACK_NONDEFAULT_PORT');
	}
	const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 3000 });
	try {
		await redis.connect();
		const state = await inspect(redis);
		if (state.dbSize !== 0) throw new Error('LRU_TEST_DATABASE_MUST_BE_EMPTY');
		if (state.policy !== 'volatile-lru' && state.policy !== 'allkeys-lru') throw new Error(`LRU_POLICY_REQUIRED:${state.policy}`);
		if (state.maxMemoryBytes < 1 || state.maxMemoryBytes > 16 * 1024 * 1024) throw new Error('LRU_TEST_MAXMEMORY_MUST_BE_1_TO_16_MIB');
		const prefix = `atlas:test:bitfrost-lru:${randomUUID()}:`;
		const warmKey = `${prefix}warm`;
		const coldKeys: string[] = [];
		const value = 'x'.repeat(60 * 1024);
		const ttl = 300;
		const statsBefore = await redis.info('stats');
		const evictedBefore = Number(/^evicted_keys:(\d+)\r?$/m.exec(statsBefore)?.[1] ?? 0);
		await redis.set(warmKey, value, 'EX', ttl);
		for (let i = 0; i < 512; i += 1) {
			const key = `${prefix}cold:${i}`;
			coldKeys.push(key);
			await redis.set(key, value, 'EX', ttl);
			if (i % 8 === 0) await redis.get(warmKey);
			const stats = await redis.info('stats');
			const evictedNow = Number(/^evicted_keys:(\d+)\r?$/m.exec(stats)?.[1] ?? 0);
			if (evictedNow > evictedBefore) break;
		}
		const statsAfter = await redis.info('stats');
		const evictedKeys = Number(/^evicted_keys:(\d+)\r?$/m.exec(statsAfter)?.[1] ?? 0) - evictedBefore;
		const warmKeySurvived = (await redis.exists(warmKey)) === 1;
		const remainingColdKeys = await redis.exists(...coldKeys);
		return { status: evictedKeys > 0 && warmKeySurvived ? 'LRU_EVICTION_PROVEN_ON_ISOLATED_TEST_INSTANCE' : 'LRU_EVICTION_NOT_PROVEN', policy: state.policy, evictedKeys, warmKeySurvived, remainingColdKeys, writtenKeysMaximum: 513, perKeyTtlSeconds: ttl, pressureBytesMaximum: MAX_PRESSURE_BYTES };
	} finally {
		await redis.quit().catch(() => undefined);
	}
}

async function main() {
	if (lruTest && smokeWrite) throw new Error('CHOOSE_ONE_MODE');
	if (lruTest) {
		const result = await runLruTest();
		console.log(JSON.stringify({ schema: 'atlas.bitfrost-valkey-live-check.v1', mode: 'isolated-lru-test', ...result }, null, 2));
		if (result.status !== 'LRU_EVICTION_PROVEN_ON_ISOLATED_TEST_INSTANCE') process.exitCode = 2;
		return;
	}
	const redis = getValkeyClient();
	try {
		if (redis.status === 'wait') await redis.connect();
		const live = await inspect(redis);
		const smoke = smokeWrite ? await runLive(redis) : null;
		console.log(JSON.stringify({
			schema: 'atlas.bitfrost-valkey-live-check.v1',
			mode: smokeWrite ? 'live-owner-smoke' : 'read-only-inspection',
			live,
			smoke,
			lruConfigured: live.policy === 'volatile-lru' || live.policy === 'allkeys-lru',
			lruEvictionProven: false,
			sharedEvictionPressureApplied: false,
		}, null, 2));
	} finally {
		await redis.quit().catch(() => undefined);
	}
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
