import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OntologyLinkedTupleV1Schema } from './contracts/ontology-linked-tuple-v1.js';
import {
  buildOntologyLinkedTupleCachePlan,
  readOntologyLinkedTupleCacheEntryV1,
  readOntologyTokenMapFromCacheV1,
  writeOntologyLinkedTupleCachePlan,
} from './ontology-linked-tuple-cache.js';

describe('ontology-linked-tuple-cache', () => {
  const baseTuple = OntologyLinkedTupleV1Schema.parse({
    tupleId: 'tuple-123',
    schemaVersion: 'ontology-linked-tuple.v1',
    packetKey: 'packet-123',
    sourceRef: 'src/lib/server/example.ts',
    treeNodeId: 'node-1',
    titleId: 'title-1',
    surfaceText: 'retrieval',
    tokenIndex: 0,
    partOfSpeech: null,
    label: 'retrieval',
    labelKind: 'ontology',
    labelSource: 'semantic_tagger',
    ontologyIds: ['onto:retrieval'],
    conceptIds: ['concept:retrieval'],
    confidence: 0.95,
    evidenceState: 'ACTIVE_VERIFIED',
    provenance: {
      sourceTables: ['taxonomy_nodes', 'taxonomy_edges'],
      labelerVersion: 'labeler-v1',
      taggerVersion: 'tagger-v1',
      ontologyVersion: 'ontology-v1',
      nlpVersion: 'nlp-v1',
    },
  });

  it('builds a revisioned tuple cache plan with ontology token-map metadata', () => {
    const plan = buildOntologyLinkedTupleCachePlan({
      packetId: 'packet-123',
      packetRevision: 'packet-rev-1',
      featureId: 'feature-123',
      sourceRef: 'taxonomy:node-1',
      tuples: [baseTuple],
      centroid: {
        domainClass: 'retrieval',
        domainCentroidKey: 'atlas:centroid:domain:retrieval',
        featureCentroidKey: 'atlas:centroid:feature:feature-123',
        kmeansCentroidKey: 'atlas:centroid:kmeans:7',
        somCentroidKey: 'atlas:centroid:som:3:4',
        communityCentroidKey: 'atlas:centroid:community:9',
        somCluster: '3:4',
        somRow: 3,
        somCol: 4,
        kmeansClusters: [7],
        ontologyTags: ['retrieval', 'search'],
      },
      revisions: {
        workspaceRevision: 'workspace-rev-1',
        ontologyVersion: 'ontology-v1',
        centroidVersion: 'centroid-v1',
      },
      blockedContentHashes: [crypto.createHash('sha256').update('blocked').digest('hex')],
    });

    expect(plan.schemaVersion).toBe('ontology-linked-tuple-cache-plan.v1');
    expect(plan.tupleKeys).toEqual(['ace:ontology:tuple:tuple-123']);
    expect(plan.tokenMapKey).toMatch(/^ace:ontology:tokenmap:feature-123:/);
    expect(plan.blockedHashesKey).toMatch(/^ace:ontology:blocked_content_hashes:/);
    expect(plan.records[0]?.trustTier).toBe('canonical');
    expect(plan.records[0]?.centroid.domainCentroidKey).toBe('atlas:centroid:domain:retrieval');
  });

  it('keeps reference-only taxonomy tuples derived rather than canonical in cache metadata', () => {
    const plan = buildOntologyLinkedTupleCachePlan({
      packetId: 'packet-123',
      packetRevision: 'packet-rev-1',
      featureId: 'feature-123',
      sourceRef: 'taxonomy:node-1',
      tuples: [{ ...baseTuple, evidenceState: 'REFERENCE_ONLY' }],
      centroid: {
        domainClass: 'retrieval',
        domainCentroidKey: 'atlas:centroid:domain:retrieval',
        somCluster: null,
        somRow: null,
        somCol: null,
        kmeansClusters: [],
        ontologyTags: ['retrieval'],
      },
      revisions: { workspaceRevision: 'workspace-rev-1' },
    });

    expect(plan.records[0]?.evidenceState).toBe('REFERENCE_ONLY');
    expect(plan.records[0]?.trustTier).toBe('derived');
    expect(plan.records[0]?.trustTier).not.toBe('canonical');
  });

  it('writes tuple, token-map, and blocked-hash entries to a redis-like pipeline', async () => {
    const plan = buildOntologyLinkedTupleCachePlan({
      packetId: 'packet-123',
      packetRevision: 'packet-rev-1',
      featureId: 'feature-123',
      sourceRef: 'taxonomy:node-1',
      tuples: [baseTuple],
      centroid: {
        domainClass: 'retrieval',
        domainCentroidKey: 'atlas:centroid:domain:retrieval',
        featureCentroidKey: 'atlas:centroid:feature:feature-123',
        kmeansCentroidKey: 'atlas:centroid:kmeans:7',
        somCentroidKey: 'atlas:centroid:som:3:4',
        communityCentroidKey: 'atlas:centroid:community:9',
        somCluster: '3:4',
        somRow: 3,
        somCol: 4,
        kmeansClusters: [7],
        ontologyTags: ['retrieval', 'search'],
      },
      revisions: {
        workspaceRevision: 'workspace-rev-1',
        ontologyVersion: 'ontology-v1',
        centroidVersion: 'centroid-v1',
      },
      blockedContentHashes: [crypto.createHash('sha256').update('blocked').digest('hex')],
    });

    const writes: Array<{ key: string; value: string; ttl?: number }> = [];
    const fakeRedis = {
      pipeline() {
        return {
          set(key: string, value: string, mode?: string, ttl?: number) {
            writes.push({ key, value, ttl: mode === 'EX' ? ttl : undefined });
            return this;
          },
          exec: async () => [],
        };
      },
    };

    await writeOntologyLinkedTupleCachePlan(plan, 3600, fakeRedis as never);

    const keys = writes.map((write) => write.key);
    expect(keys).toContain('ace:ontology:tuple:tuple-123');
    expect(keys).toContain(plan.tokenMapKey);
    expect(keys).toContain(plan.blockedHashesKey);

    const tokenMapWrite = writes.find((write) => write.key === plan.tokenMapKey);
    expect(tokenMapWrite).toBeTruthy();
    const tokenMap = JSON.parse(tokenMapWrite?.value ?? '{}');
    expect(tokenMap.schemaVersion).toBe('ontology-token-map.v1');
    expect(tokenMap.canonicalLabels).toContain('retrieval');
    expect(tokenMap.blockedContentHashes).toHaveLength(1);
  });

  it('reads cached tuple and token map only when workspaceRevision matches and trustTier is not untrusted', async () => {
    const plan = buildOntologyLinkedTupleCachePlan({
      packetId: 'packet-123',
      packetRevision: 'packet-rev-1',
      featureId: 'feature-123',
      sourceRef: 'taxonomy:node-1',
      tuples: [baseTuple],
      centroid: {
        domainClass: 'retrieval',
        domainCentroidKey: 'atlas:centroid:domain:retrieval',
        somCluster: null,
        somRow: null,
        somCol: null,
        kmeansClusters: [],
        ontologyTags: ['retrieval'],
      },
      revisions: { workspaceRevision: 'workspace-rev-1' },
    });
    const store = new Map<string, string>();
    const fakeRedis = {
      pipeline() {
        return {
          set(key: string, value: string) { store.set(key, value); return this; },
          exec: async () => [],
        };
      },
      get: async (key: string) => store.get(key) ?? null,
    };
    await writeOntologyLinkedTupleCachePlan(plan, 3600, fakeRedis as never);

    expect((await readOntologyLinkedTupleCacheEntryV1('tuple-123', 'workspace-rev-1', fakeRedis as never))?.tupleId).toBe('tuple-123');
    expect(await readOntologyLinkedTupleCacheEntryV1('tuple-123', 'stale-rev', fakeRedis as never)).toBeNull();
    expect((await readOntologyTokenMapFromCacheV1('feature-123', plan.sourceRefHash, 'workspace-rev-1', 'all', fakeRedis as never))?.tupleCount).toBe(1);
    expect(await readOntologyTokenMapFromCacheV1('feature-123', plan.sourceRefHash, 'stale-rev', 'all', fakeRedis as never)).toBeNull();

    // Untrusted tuple fails closed to null
    const rawTuple = JSON.parse(store.get('ace:ontology:tuple:tuple-123')!);
    store.set('ace:ontology:tuple:tuple-123', JSON.stringify({ ...rawTuple, trustTier: 'untrusted' }));
    expect(await readOntologyLinkedTupleCacheEntryV1('tuple-123', 'workspace-rev-1', fakeRedis as never)).toBeNull();

    // Corrupt JSON fails closed to null
    store.set('ace:ontology:tuple:tuple-123', '{broken');
    expect(await readOntologyLinkedTupleCacheEntryV1('tuple-123', 'workspace-rev-1', fakeRedis as never)).toBeNull();
  });
});
