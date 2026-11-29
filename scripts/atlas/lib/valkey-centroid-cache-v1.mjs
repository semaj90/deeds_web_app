/**
 * Valkey/Redis cache for revision-addressed centroid artifact references.
 *
 * Numerical centroid vectors remain in the durable artifact store. Valkey holds only
 * the artifact reference, its checksum, and the identity needed to reject stale reads.
 * This module is a cache adapter, not an authority or artifact writer.
 */
import { centroidCacheDescriptorV1 } from './atlas-retrieval-identity-guard-v1.mjs';

export const DEFAULT_CENTROID_TTL_SECONDS = 604800; // 7 days
const SHA256_HEX = /^[a-f0-9]{64}$/i;

function checkedArtifactReference(artifactRef, artifactChecksum) {
  if (typeof artifactRef !== 'string' || !artifactRef.trim() || artifactRef.length > 2048) {
    throw new Error('CENTROID_ARTIFACT_REFERENCE_INVALID');
  }
  if (typeof artifactChecksum !== 'string' || !SHA256_HEX.test(artifactChecksum)) {
    throw new Error('CENTROID_ARTIFACT_CHECKSUM_INVALID');
  }
  return { artifactRef: artifactRef.trim(), artifactChecksum: artifactChecksum.toLowerCase() };
}

function checkedTtl(ttlSeconds) {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > DEFAULT_CENTROID_TTL_SECONDS) {
    throw new Error('CENTROID_CACHE_TTL_OUT_OF_BOUNDS');
  }
  return ttlSeconds;
}

export function deriveCentroidCacheKey(input) {
  return centroidCacheDescriptorV1(input).cacheKey;
}

export async function getCachedCentroidReference(redisClient, input) {
  const descriptor = centroidCacheDescriptorV1(input);
  const raw = await redisClient.get(descriptor.cacheKey);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    const artifact = checkedArtifactReference(parsed.artifactRef, parsed.artifactChecksum);
    if (parsed.schema !== 'atlas.cached-centroid-reference.v1'
      || parsed.cacheKey !== descriptor.cacheKey
      || parsed.embeddingSpaceId !== descriptor.embeddingSpaceId
      || parsed.clusterId !== descriptor.clusterId
      || parsed.clusterSnapshotRevision !== descriptor.clusterSnapshotRevision
      || parsed.clusterManifestChecksum !== descriptor.clusterManifestChecksum
      || !Number.isSafeInteger(parsed.ttlSeconds)
      || parsed.ttlSeconds < 1
      || parsed.ttlSeconds > DEFAULT_CENTROID_TTL_SECONDS) {
      return null;
    }
    return { descriptor, ...artifact, ttlSeconds: parsed.ttlSeconds, cachedAt: parsed.cachedAt };
  } catch {
    return null;
  }
}

export async function setCachedCentroidReference(
  redisClient,
  input,
  artifactRef,
  artifactChecksum,
  ttlSeconds = DEFAULT_CENTROID_TTL_SECONDS,
) {
  const descriptor = centroidCacheDescriptorV1(input);
  const artifact = checkedArtifactReference(artifactRef, artifactChecksum);
  const ttl = checkedTtl(ttlSeconds);
  const payload = JSON.stringify({
    schema: 'atlas.cached-centroid-reference.v1',
    cacheKey: descriptor.cacheKey,
    embeddingSpaceId: descriptor.embeddingSpaceId,
    taxonomyRevision: descriptor.taxonomyRevision,
    clusterSnapshotRevision: descriptor.clusterSnapshotRevision,
    clusterManifestChecksum: descriptor.clusterManifestChecksum,
    clusterId: descriptor.clusterId,
    ...artifact,
    cachedAt: new Date().toISOString(),
    ttlSeconds: ttl,
  });

  await redisClient.set(descriptor.cacheKey, payload, 'EX', ttl);
  return descriptor.cacheKey;
}

/** Old vector APIs fail closed so a legacy caller cannot put centroid tensors in Valkey. */
export async function getCachedCentroid() {
  return null;
}

export async function setCachedCentroid() {
  throw new Error('CENTROID_VECTOR_VALKEY_FORBIDDEN_USE_ARTIFACT_REFERENCE');
}

export async function invalidateCachedCentroid(redisClient, input) {
  const descriptor = centroidCacheDescriptorV1(input);
  await redisClient.del(descriptor.cacheKey);
  return descriptor.cacheKey;
}
