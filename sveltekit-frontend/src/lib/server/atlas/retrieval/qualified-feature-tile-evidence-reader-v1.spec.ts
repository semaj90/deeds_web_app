import { describe, expect, it, vi } from 'vitest';
import { createQualifiedFeatureTileEvidenceReaderV1 } from './qualified-feature-tile-evidence-reader-v1.js';
import { createNaryFactProposalV1 } from '../graph/nary-fact-proposal-v1.js';

const request = {
  requestId: 'request', workspaceRevision: 'workspace', graphRevision: 'graph', snapshotChecksum: 'snapshot',
  identities: [{ canonicalId: 'canonical', packetKey: 'packet', sourceRef: 'source', sourceRevision: 'revision' }],
};

describe('qualified feature tile evidence reader', () => {
  it('uses qualified physical chunk lineage for graph lookup and excludes missing rows', async () => {
    const identity = { ...request.identities[0]!, chunkRowId: 'chunk:1' };
    const read = vi.fn(async () => []);
    const readLineage = vi.fn(async () => [{ chunkRowId: 'chunk:1', sourceRef: 'source', sourceRevision: 'revision',
      workspaceRevision: 'workspace', status: 'CHUNK_REVISION_QUALIFIED' as const, packetKey: 'stored',
      canonicalChunkId: 'canonical-chunk', evidenceRefs: ['lineage:1'] }]);
    const resolvePacket = vi.fn(async () => ({ canonicalPacketKey: 'canonical-packet', storagePacketKey: 'stored',
      resolutionSource: 'V2_DIRECT' as const, aliasEvidenceVersion: null }));
    const resolve = createQualifiedFeatureTileEvidenceReaderV1({ lineageRepositoryId: 'repo',
      readLineage: readLineage as any, resolvePacket: resolvePacket as any, readProposals: read });
    const result = await resolve({ ...request, identities: [identity] });
    expect(read).toHaveBeenCalledWith(['canonical-packet'], { workspaceRevision: 'workspace', graphRevision: 'graph' });
    expect(result?.packetBindings).toEqual([{ packetKey: 'packet', canonicalPacketKey: 'stored', chunkRowId: 'chunk:1',
      sourceRef: 'source', sourceRevision: 'revision', workspaceRevision: 'workspace', evidenceRefs: ['lineage:1'] }]);
    await expect(resolve(request)).rejects.toThrow('TILE_LINEAGE_CHUNK_ID_MISSING');
    resolvePacket.mockResolvedValueOnce({ canonicalPacketKey: 'other', storagePacketKey: 'wrong',
      resolutionSource: 'V2_DIRECT', aliasEvidenceVersion: null });
    await expect(resolve({ ...request, identities: [identity] })).rejects.toThrow('TILE_LINEAGE_PACKET_MISMATCH');
  });
  it('preserves the stored proposal for the exact candidate and snapshot', async () => {
    const proposal = createNaryFactProposalV1({
      sourceRef: 'source', sourceRevision: 'revision', workspaceRevision: 'workspace',
      packetKey: 'packet', graphRevision: 'graph', producerRevision: 'producer',
      predicate: 'IMPLEMENTS', participants: [
        { canonicalId: 'a', role: 'subject', entityType: 'symbol' },
        { canonicalId: 'b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'c', role: 'source', entityType: 'packet' },
      ], evidenceRefs: ['source'], admission: 'ADMITTED',
    });
    const resolve = createQualifiedFeatureTileEvidenceReaderV1({ readProposals: async () => [proposal] });
    expect(await resolve(request)).toEqual({ naryProposals: [proposal], domainClassifications: [] });
  });

  it('rejects duplicate identities before reading', async () => {
    const read = vi.fn(async () => []);
    const resolve = createQualifiedFeatureTileEvidenceReaderV1({ readProposals: read });
    await expect(resolve({ ...request, identities: [...request.identities, ...request.identities] }))
      .rejects.toThrow('TILE_EVIDENCE_IDENTITIES_INVALID');
    expect(read).not.toHaveBeenCalled();
  });

  it('drops proposals from another source or graph revision', async () => {
    const proposal = createNaryFactProposalV1({
      sourceRef: 'source', sourceRevision: 'revision', workspaceRevision: 'workspace',
      packetKey: 'packet', graphRevision: 'other-graph', producerRevision: 'producer',
      predicate: 'IMPLEMENTS', participants: [
        { canonicalId: 'a', role: 'subject', entityType: 'symbol' }, { canonicalId: 'b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'c', role: 'evidence', entityType: 'packet' },
      ], evidenceRefs: ['source'], admission: 'ADMITTED',
    });
    const read = vi.fn(async () => [proposal]);
    const result = await createQualifiedFeatureTileEvidenceReaderV1({ readProposals: read })(request);
    expect(read).toHaveBeenCalledWith(['canonical'], { workspaceRevision: 'workspace', graphRevision: 'graph' });
    expect(result).toEqual({ naryProposals: [], domainClassifications: [] });
  });
});
