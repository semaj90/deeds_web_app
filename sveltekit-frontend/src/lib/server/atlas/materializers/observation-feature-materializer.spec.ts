import { beforeEach, describe, expect, it, vi } from 'vitest';

const clientMock = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn() }));
const poolMock = vi.hoisted(() => ({ connect: vi.fn(async () => clientMock) }));

vi.mock('$lib/server/db/client.js', () => ({ pool: poolMock, db: {} }));

import { buildObservationFeatureProjectionV1 } from '../contracts/observation-feature-projection-v1.js';
import { buildClusterFeatureProjectionV1 } from '../contracts/cluster-feature-projection-v1.js';
import { materializeObservationFeatureProjectionV1 } from './observation-feature-materializer.js';

function projection() {
  return buildObservationFeatureProjectionV1({
    packetKey: 'packet:orfixture',
    sourceRef: 'src/fixture.ts',
    sourceRevision: `sha256:${'a'.repeat(64)}`,
    registryRevision: `sha256:${'b'.repeat(64)}`,
    sourceVersionReceiptId: 'receipt:fixture:v1',
    rowOrdinal: 7,
    rowIdentityChecksum: 'c'.repeat(64),
    representationId: 'semantic_768',
    representationRevision: `sha256:${'c'.repeat(64)}`,
    evidenceRefs: ['src/fixture.ts#sha256:source'],
    featureRevision: 'feature:fixture:v1',
    producerRevision: 'producer:fixture:v1',
  });
}

describe('observation feature materializer workspace lineage', () => {
  beforeEach(() => {
    poolMock.connect.mockClear();
    clientMock.query.mockReset();
    clientMock.release.mockReset();
    clientMock.query.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rowCount: null, rows: [] };
      if (sql.includes('information_schema.columns')) return { rowCount: 2, rows: [{ column_name: 'row_ordinal' }, { column_name: 'row_identity_checksum' }] };
      return { rowCount: 1, rows: [{ packet_key: 'packet:orfixture' }] };
    });
  });

  const verifySourceReceipt = async () => true;

  it('requires a non-empty workspace revision before issuing SQL', async () => {
    await expect(
      materializeObservationFeatureProjectionV1(projection(), { workspaceRevision: '  ', verifySourceReceipt }),
    ).rejects.toThrow('ORF_WORKSPACE_REVISION_REQUIRED');
    expect(poolMock.connect).not.toHaveBeenCalled();
  });

  it('fails closed before connecting when the source-receipt verifier is missing or rejects', async () => {
    const workspaceRevision = `sha256:${'d'.repeat(64)}`;
    await expect(materializeObservationFeatureProjectionV1(projection(), { workspaceRevision }))
      .rejects.toThrow('ORF_SOURCE_RECEIPT_VERIFIER_UNAVAILABLE');
    await expect(materializeObservationFeatureProjectionV1(projection(), {
      workspaceRevision,
      verifySourceReceipt: async () => false,
    })).rejects.toThrow('ORF_SOURCE_RECEIPT_BINDING_REJECTED');
    expect(poolMock.connect).not.toHaveBeenCalled();
  });

  it('writes and returns the supplied workspace revision', async () => {
    const workspaceRevision = `sha256:${'d'.repeat(64)}`;

    const receipt = await materializeObservationFeatureProjectionV1(projection(), { workspaceRevision, verifySourceReceipt });

    expect(clientMock.query).toHaveBeenCalledTimes(4);
    const insertCall = clientMock.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO atlas_observation_feature_rows'));
    expect(insertCall?.[1]?.[8]).toBe(workspaceRevision);
    expect(receipt.workspaceRevision).toBe(workspaceRevision);
    expect(receipt.rowOrdinal).toBe(7);
    expect(receipt.rowIdentityChecksum).toBe('c'.repeat(64));
  });

  it('routes retained-source verification through the existing receipt owner before any write', async () => {
    const workspaceRevision = `sha256:${'d'.repeat(64)}`;
    const readRetainedSource = vi.fn(async () => null);
    const retainedSource = { repositoryId: 'deeds-web-app', readRetainedSource };
    const input = { ...projection(), sourceVersionReceiptId: `sha256:${'f'.repeat(64)}` };

    await expect(materializeObservationFeatureProjectionV1(input, { workspaceRevision, retainedSource }))
      .rejects.toThrow('ORF_SOURCE_RECEIPT_BINDING_REJECTED');
    expect(readRetainedSource).toHaveBeenCalledWith({
      repositoryId: 'deeds-web-app', sourceRef: input.sourceRef, sourceRevision: input.sourceRevision, workspaceRevision,
    });
    await expect(materializeObservationFeatureProjectionV1(input, {
      workspaceRevision, retainedSource, verifySourceReceipt: async () => true,
    })).rejects.toThrow('ORF_SOURCE_RECEIPT_VERIFIER_AMBIGUOUS');
    expect(poolMock.connect).not.toHaveBeenCalled();
  });

  it('persists the checksummed cluster projection beside scalar hints', async () => {
    const input = projection();
    const cluster = buildClusterFeatureProjectionV1({
      packetKey: input.packetKey,
      sourceRef: input.sourceRef,
      sourceVersionReceiptId: input.sourceVersionReceiptId,
      sourceRepresentationId: 'semantic_768',
      sourceRepresentationRevision: input.representationRevision,
      routingRepresentationId: null,
      autoencoderRevision: null,
      kmeans: { clusterId: 7, probability: 0.9, distanceToCentroid: 0.1, algorithmRevision: 'kmeans:r1', randomState: 3 },
      som: { row: 4, col: 9, distance: 0.2, algorithmRevision: 'som:r1' },
      graphCommunity: { communityId: null, algorithm: null, algorithmRevision: null, graphRevision: null },
      producerRevision: 'cluster:r1',
    });

    await materializeObservationFeatureProjectionV1(input, {
      workspaceRevision: `sha256:${'d'.repeat(64)}`,
      verifySourceReceipt,
      cluster,
    });

    const [sql, params] = clientMock.query.mock.calls.find(([statement]) => String(statement).includes('INSERT INTO atlas_observation_feature_rows'))!;
    expect(sql).toContain('cluster_feature_projection');
    expect(JSON.parse(params[20])).toEqual(cluster);
    expect(params[21]).toBe(7);
    expect(params[22]).toBe(4);
    expect(params[23]).toBe(9);
  });

  it('rejects a cluster projection bound to another packet before issuing SQL', async () => {
    const input = projection();
    const cluster = buildClusterFeatureProjectionV1({
      packetKey: 'packet:other',
      sourceRef: input.sourceRef,
      sourceVersionReceiptId: input.sourceVersionReceiptId,
      sourceRepresentationId: 'semantic_768',
      sourceRepresentationRevision: input.representationRevision,
      routingRepresentationId: null,
      autoencoderRevision: null,
      kmeans: { clusterId: 7, probability: 0.9, distanceToCentroid: 0.1, algorithmRevision: 'kmeans:r1', randomState: 3 },
      som: { row: 4, col: 9, distance: 0.2, algorithmRevision: 'som:r1' },
      graphCommunity: { communityId: null, algorithm: null, algorithmRevision: null, graphRevision: null },
      producerRevision: 'cluster:r1',
    });

    await expect(materializeObservationFeatureProjectionV1(input, {
      workspaceRevision: `sha256:${'d'.repeat(64)}`,
      verifySourceReceipt,
      cluster,
    })).rejects.toThrow('ORF_CLUSTER_BINDING_REJECTED:CLUSTER_FEATURE_PROJECTION_IDENTITY_MISMATCH');
    expect(clientMock.query).not.toHaveBeenCalled();
  });
});
