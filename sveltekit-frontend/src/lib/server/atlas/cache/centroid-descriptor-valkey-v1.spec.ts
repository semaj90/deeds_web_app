import { describe, expect, it } from 'vitest';
import { buildCentroidManifestV1 } from './centroid-artifact-v1.js';
import {
	MAX_CENTROID_DESCRIPTOR_BATCH_V1,
	MAX_VALKEY_DESCRIPTOR_BYTES_V1,
	buildCentroidDescriptorFromManifestV1,
	cacheCentroidDescriptorsV1,
	lookupCentroidDescriptorsV1,
	measureAndAssertCentroidDescriptor4096V1,
	writeAuthorizedCentroidDescriptorsWithReadbackV1,
	type CentroidDescriptorValkeyClientV1,
} from './centroid-descriptor-valkey-v1.js';

const digest = (char: string) => char.repeat(64);

function manifest() {
	return buildCentroidManifestV1({
		workspaceRevision: 'workspace:r1',
		candidateSnapshotRevision: 'snapshot:r1',
		representationRevision: 'semantic_768:r1',
		ordinalMapChecksum: digest('1'),
		clusteringPassId: 'pass:kmeans:r1',
		algorithmRevision: 'kmeans:v1',
		parametersChecksum: digest('2'),
		candidateCount: 1,
		centroids: [{
			centroidId: 'centroid:1',
			artifactRef: 'artifact:1',
			artifactChecksum: digest('3'),
			memberCount: 1,
			memberSetChecksum: digest('4'),
		}],
		memberAssignmentChecksum: digest('5'),
	});
}

function makeStore(): CentroidDescriptorValkeyClientV1 & { values: Map<string, string>; setCalls: string[]; mgetCalls: string[][] } {
	const values = new Map<string, string>();
	const setCalls: string[] = [];
	const mgetCalls: string[][] = [];
	return {
		values,
		setCalls,
		mgetCalls,
		async mget(...keys) {
			mgetCalls.push(keys);
			return keys.map((key) => values.get(key) ?? null);
		},
		async set(key, value, expiryMode, ttlSeconds) {
			if (expiryMode !== 'EX' || ttlSeconds < 1) throw new Error('INVALID_TEST_TTL');
			setCalls.push(key);
			values.set(key, value);
			return 'OK';
		},
	};
}

describe('centroid descriptor Valkey adapter', () => {
	it('writes only descriptors with an explicit bounded TTL, then reads them with one MGET', async () => {
		const currentManifest = manifest();
		const descriptor = buildCentroidDescriptorFromManifestV1({
			manifest: currentManifest,
			namespace: 'PACKET_DIGEST',
			lookupHash: `sha256:${digest('a')}`,
			centroidId: 'centroid:1',
		});
		const store = makeStore();
		const writeResult = await cacheCentroidDescriptorsV1({ client: store, manifest: currentManifest, descriptors: [descriptor], ttlSeconds: 600 });
		expect(writeResult).toEqual({ writesPerformed: true, writtenCount: 1 });
		expect(store.setCalls).toHaveLength(1);
		expect([...store.values.values()][0]).not.toContain('vector');
		const [result] = await lookupCentroidDescriptorsV1(store, [{
			namespace: descriptor.namespace,
			lookupHash: descriptor.lookupHash,
			workspaceRevision: descriptor.workspaceRevision,
			candidateSnapshotRevision: descriptor.candidateSnapshotRevision,
			ordinalMapChecksum: descriptor.ordinalMapChecksum,
			representationRevision: descriptor.representationRevision,
			artifactChecksum: descriptor.artifactChecksum,
		}]);
		expect(result?.status).toBe('HIT');
		expect(store.mgetCalls).toHaveLength(2);
	});

	it('returns MISS, STALE, and UNAVAILABLE without deleting entries or falling back to a database', async () => {
		const currentManifest = manifest();
		const descriptor = buildCentroidDescriptorFromManifestV1({ manifest: currentManifest, namespace: 'PACKET_DIGEST', lookupHash: `sha256:${digest('a')}`, centroidId: 'centroid:1' });
		const request = {
			namespace: descriptor.namespace,
			lookupHash: descriptor.lookupHash,
			workspaceRevision: descriptor.workspaceRevision,
			candidateSnapshotRevision: descriptor.candidateSnapshotRevision,
			ordinalMapChecksum: descriptor.ordinalMapChecksum,
			representationRevision: descriptor.representationRevision,
			artifactChecksum: descriptor.artifactChecksum,
		};
		const store = makeStore();
		const [miss] = await lookupCentroidDescriptorsV1(store, [request]);
		expect(miss?.status).toBe('MISS');
		const key = store.mgetCalls.at(-1)?.[0]!;
		store.values.set(key, JSON.stringify({ ...descriptor, workspaceRevision: 'workspace:stale' }));
		const [stale] = await lookupCentroidDescriptorsV1(store, [request]);
		expect(stale?.status).toBe('STALE');
		const failingClient = { mget: async () => { throw new Error('offline'); } };
		const [unavailable] = await lookupCentroidDescriptorsV1(failingClient, [request]);
		expect(unavailable?.status).toBe('UNAVAILABLE');
		expect(store.values.has(key)).toBe(true);
	});

	it('deduplicates MGET keys and enforces batch, manifest, and TTL boundaries', async () => {
		const currentManifest = manifest();
		const descriptor = buildCentroidDescriptorFromManifestV1({ manifest: currentManifest, namespace: 'PACKET_DIGEST', lookupHash: `sha256:${digest('a')}`, centroidId: 'centroid:1' });
		const request = {
			namespace: descriptor.namespace,
			lookupHash: descriptor.lookupHash,
			workspaceRevision: descriptor.workspaceRevision,
			candidateSnapshotRevision: descriptor.candidateSnapshotRevision,
			ordinalMapChecksum: descriptor.ordinalMapChecksum,
			representationRevision: descriptor.representationRevision,
			artifactChecksum: descriptor.artifactChecksum,
		};
		const store = makeStore();
		await cacheCentroidDescriptorsV1({ client: store, manifest: currentManifest, descriptors: [descriptor], ttlSeconds: 600 });
		const results = await lookupCentroidDescriptorsV1(store, [request, request]);
		expect(results.map((result) => result.status)).toEqual(['HIT', 'HIT']);
		expect(store.mgetCalls.at(-1)).toHaveLength(1);
		await expect(lookupCentroidDescriptorsV1(store, Array.from({ length: MAX_CENTROID_DESCRIPTOR_BATCH_V1 + 1 }, () => request))).rejects.toThrow('CENTROID_DESCRIPTOR_BATCH_LIMIT_EXCEEDED');
		await expect(cacheCentroidDescriptorsV1({ client: store, manifest: currentManifest, descriptors: [descriptor], ttlSeconds: 0 })).rejects.toThrow('CENTROID_DESCRIPTOR_TTL_INVALID');
		await expect(cacheCentroidDescriptorsV1({ client: store, manifest: currentManifest, descriptors: [{ ...descriptor, workspaceRevision: 'workspace:wrong' }], ttlSeconds: 600 })).rejects.toThrow('CENTROID_DESCRIPTOR_MANIFEST_BINDING_MISMATCH');
	});

	it('enforces ACEPKT-12 4096-byte cap, forbids KV cache / token state / raw vectors, and verifies authorized readback', async () => {
		const currentManifest = manifest();
		const descriptor = buildCentroidDescriptorFromManifestV1({
			manifest: currentManifest,
			namespace: 'PACKET_DIGEST',
			lookupHash: `sha256:${digest('a')}`,
			centroidId: 'centroid:1',
		});
		const measured = measureAndAssertCentroidDescriptor4096V1(descriptor);
		expect(measured.utf8Bytes).toBeLessThanOrEqual(MAX_VALKEY_DESCRIPTOR_BYTES_V1);

		expect(() => measureAndAssertCentroidDescriptor4096V1({ ...descriptor, workspaceRevision: 'w'.repeat(4100) })).toThrow(
			/CENTROID_DESCRIPTOR_EXCEEDS_4096_BYTES/,
		);
		expect(() => measureAndAssertCentroidDescriptor4096V1({ ...descriptor, kv_cache: 'forbidden' })).toThrow(
			/CENTROID_DESCRIPTOR_FORBIDDEN_FIELD/,
		);
		expect(() =>
			measureAndAssertCentroidDescriptor4096V1({ ...descriptor, centroidVector: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8] }),
		).toThrow(/CENTROID_DESCRIPTOR_FORBIDDEN_FIELD/);

		const store = makeStore();
		await expect(
			writeAuthorizedCentroidDescriptorsWithReadbackV1({
				client: store,
				manifest: currentManifest,
				descriptors: [descriptor],
				ttlSeconds: 600,
				authorization: { authorized: false, authorizedBy: '', scope: '' },
			}),
		).rejects.toThrow('CENTROID_DESCRIPTOR_WRITE_UNAUTHORIZED');

		const written = await writeAuthorizedCentroidDescriptorsWithReadbackV1({
			client: store,
			manifest: currentManifest,
			descriptors: [descriptor],
			ttlSeconds: 600,
			authorization: { authorized: true, authorizedBy: 'operator:acepkt12', scope: 'centroid_descriptor' },
		});
		expect(written.readbackVerified).toBe(true);
		expect(written.byteLengths[0]).toBe(measured.utf8Bytes);

		const corruptingStore: CentroidDescriptorValkeyClientV1 = {
			async set() {
				return 'OK';
			},
			async mget() {
				return ['{"corrupt":true}'];
			},
		};
		await expect(
			writeAuthorizedCentroidDescriptorsWithReadbackV1({
				client: corruptingStore,
				manifest: currentManifest,
				descriptors: [descriptor],
				ttlSeconds: 600,
				authorization: { authorized: true, authorizedBy: 'operator:acepkt12', scope: 'centroid_descriptor' },
			}),
		).rejects.toThrow('CENTROID_DESCRIPTOR_READBACK_CHECKSUM_MISMATCH');
	});
});
