import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CENTROID_TTL_SECONDS,
  deriveCentroidCacheKey,
  getCachedCentroid,
  getCachedCentroidReference,
  setCachedCentroid,
  setCachedCentroidReference,
  invalidateCachedCentroid,
} from './valkey-centroid-cache-v1.mjs';

const mockEmbedding = {
  modelArtifactSha256: 'a'.repeat(64),
  tokenizerSha256: 'b'.repeat(64),
  modelFamily: 'gemma',
  promptRecipeRevision: 'eg-task-prefix-v1',
  pooling: 'mean',
  normalization: 'l2',
  dimension: 768,
  metric: 'cosine',
};

const sampleInput = {
  embedding: mockEmbedding,
  taxonomyRevision: 'tax-rev-1',
  clusterSnapshotRevision: 'snap-rev-1',
  clusterId: 'cluster_42',
  clusterManifestChecksum: 'c'.repeat(64),
};

function fakeRedis() {
  const store = new Map();
  const ttls = new Map();
  return {
    store,
    ttls,
    set: async (key, value, mode, ttl) => {
      assert.equal(mode, 'EX');
      store.set(key, value);
      ttls.set(key, ttl);
      return 'OK';
    },
    get: async (key) => store.get(key) ?? null,
    del: async (key) => store.delete(key),
  };
}

test('deriveCentroidCacheKey creates a revision-addressed key', () => {
  const key = deriveCentroidCacheKey(sampleInput);
  assert.match(key, /^atlas:centroid:v1:[a-f0-9]{64}:[a-f0-9]{24}:cluster_42$/);
  assert.notEqual(key, deriveCentroidCacheKey({ ...sampleInput, clusterSnapshotRevision: 'snap-rev-2' }));
});

test('writes and reads only a durable artifact reference with a seven-day TTL', async () => {
  const redis = fakeRedis();
  const artifactRef = 'seaweedfs://atlas/centroids/sha256/cluster-42.arrow';
  const artifactChecksum = 'd'.repeat(64);
  const key = await setCachedCentroidReference(redis, sampleInput, artifactRef, artifactChecksum);
  const cachedBytes = redis.store.get(key);
  const cached = JSON.parse(cachedBytes);

  assert.equal(redis.ttls.get(key), DEFAULT_CENTROID_TTL_SECONDS);
  assert.equal(cached.schema, 'atlas.cached-centroid-reference.v1');
  assert.equal(cached.artifactRef, artifactRef);
  assert.equal(cached.artifactChecksum, artifactChecksum);
  assert.equal('centroid' in cached, false);
  assert.equal('vector' in cached, false);

  const found = await getCachedCentroidReference(redis, sampleInput);
  assert.equal(found?.artifactRef, artifactRef);
  assert.equal(found?.artifactChecksum, artifactChecksum);
  assert.equal(found?.descriptor.clusterId, 'cluster_42');
});

test('rejects malformed artifact references, checksums, and TTLs', async () => {
  const redis = fakeRedis();
  await assert.rejects(() => setCachedCentroidReference(redis, sampleInput, '', 'd'.repeat(64)), /REFERENCE_INVALID/);
  await assert.rejects(() => setCachedCentroidReference(redis, sampleInput, 'artifact://centroid/42', 'bad'), /CHECKSUM_INVALID/);
  await assert.rejects(() => setCachedCentroidReference(redis, sampleInput, 'artifact://centroid/42', 'd'.repeat(64), DEFAULT_CENTROID_TTL_SECONDS + 1), /TTL_OUT_OF_BOUNDS/);
  assert.equal(redis.store.size, 0);
});

test('stale identity or tampered cache payload is a miss', async () => {
  const redis = fakeRedis();
  const key = await setCachedCentroidReference(redis, sampleInput, 'artifact://centroid/42', 'd'.repeat(64), 60);
  assert.equal(await getCachedCentroidReference(redis, { ...sampleInput, clusterSnapshotRevision: 'stale' }), null);

  redis.store.set(key, JSON.stringify({ schema: 'atlas.cached-centroid-reference.v1', centroid: new Array(768).fill(0) }));
  assert.equal(await getCachedCentroidReference(redis, sampleInput), null);
});

test('legacy numeric centroid writes fail closed and legacy reads are misses', async () => {
  const redis = fakeRedis();
  await assert.rejects(() => setCachedCentroid(redis, sampleInput, new Array(768).fill(0.01)), /CENTROID_VECTOR_VALKEY_FORBIDDEN/);
  assert.equal(await getCachedCentroid(redis, sampleInput), null);
  assert.equal(redis.store.size, 0);
});

test('invalidates the exact revision-addressed descriptor key', async () => {
  const redis = fakeRedis();
  const key = await setCachedCentroidReference(redis, sampleInput, 'artifact://centroid/42', 'd'.repeat(64), 3600);
  assert.equal(await invalidateCachedCentroid(redis, sampleInput), key);
  assert.equal(await getCachedCentroidReference(redis, sampleInput), null);
});
