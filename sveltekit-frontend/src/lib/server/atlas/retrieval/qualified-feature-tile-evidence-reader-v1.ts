import { readKagCodeNaryProposalsStrictV1 } from '../integration/kag-hypergraph-reader-v1.js';
import { resolveDomainClassificationPacketCrosswalkFromPostgresV1 } from '../identity/domain-classification-packet-crosswalk-postgres-v1.js';
import type { DomainClassificationV1 } from '../contracts/okf-cross-domain-v1.js';
import { verifyNaryFactProposalChecksumV1 } from '../graph/nary-fact-proposal-v1.js';
import type { SearchRuntimeContextManifestShadowConfigV1 } from './search-runtime-context-manifest-shadow-v1.js';
import { readRetrievedChunkLineageV1 } from '../identity/retrieved-chunk-lineage-reader-v1.js';
import { resolvePacketKeyResolutionV2 } from '../identity/packet-identity-resolver.js';

type EvidenceResolver = NonNullable<SearchRuntimeContextManifestShadowConfigV1['featureTile']>['resolveEvidence'];

/** Read-only adapter. Classification proposals must come from the caller's
 * qualified producer; the PostgreSQL crosswalk establishes identity only. */
export function createQualifiedFeatureTileEvidenceReaderV1(options: {
  loadClassifications?: (input: Parameters<EvidenceResolver>[0]) => Promise<readonly DomainClassificationV1[]>;
  readProposals?: typeof readKagCodeNaryProposalsStrictV1;
  crosswalk?: typeof resolveDomainClassificationPacketCrosswalkFromPostgresV1;
  lineageRepositoryId?: string;
  readLineage?: typeof readRetrievedChunkLineageV1;
  resolvePacket?: typeof resolvePacketKeyResolutionV2;
} = {}): EvidenceResolver {
  return async (input) => {
    if (!input.requestId.trim() || !input.workspaceRevision.trim() || !input.graphRevision.trim() ||
        !input.snapshotChecksum.trim() || input.identities.length > 256) {
      throw new Error('TILE_EVIDENCE_REQUEST_INVALID');
    }
    const byPacket = new Map(input.identities.map((id) => [id.packetKey, id]));
    if (byPacket.size !== input.identities.length ||
        new Set(input.identities.map((id) => id.canonicalId)).size !== input.identities.length ||
        input.identities.some((id) => !id.canonicalId || !id.packetKey || !id.sourceRef || !id.sourceRevision)) {
      throw new Error('TILE_EVIDENCE_IDENTITIES_INVALID');
    }
    let packetBindings: Array<{ packetKey: string; canonicalPacketKey: string; chunkRowId: string;
      sourceRef: string; sourceRevision: string; workspaceRevision: string; evidenceRefs: readonly string[] }> | undefined;
    let graphIds = input.identities.map((id) => id.canonicalId);
    if (options.lineageRepositoryId) {
      if (input.identities.some((id) => !id.chunkRowId)) throw new Error('TILE_LINEAGE_CHUNK_ID_MISSING');
      const rows = await (options.readLineage ?? readRetrievedChunkLineageV1)(input.identities.map((id) => ({
        chunkRowId: id.chunkRowId!, sourceRef: id.sourceRef, sourceRevision: id.sourceRevision,
        workspaceRevision: input.workspaceRevision,
      })), options.lineageRepositoryId);
      packetBindings = [];
      graphIds = [];
      for (const row of rows) {
        if (row.status !== 'CHUNK_REVISION_QUALIFIED') continue;
        const identity = input.identities.find((id) => id.chunkRowId === row.chunkRowId);
        if (!identity || identity.sourceRef !== row.sourceRef || identity.sourceRevision !== row.sourceRevision ||
            row.workspaceRevision !== input.workspaceRevision) throw new Error('TILE_LINEAGE_IDENTITY_MISMATCH');
        const resolved = await (options.resolvePacket ?? resolvePacketKeyResolutionV2)(row.packetKey);
        if (resolved.storagePacketKey !== row.packetKey) throw new Error('TILE_LINEAGE_PACKET_MISMATCH');
        graphIds.push(resolved.canonicalPacketKey);
        packetBindings.push({ packetKey: identity.packetKey, canonicalPacketKey: row.packetKey,
          chunkRowId: row.chunkRowId, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
          workspaceRevision: row.workspaceRevision, evidenceRefs: row.evidenceRefs });
      }
    }
    const proposals = await (options.readProposals ?? readKagCodeNaryProposalsStrictV1)(
      [...new Set(graphIds)],
      { workspaceRevision: input.workspaceRevision, graphRevision: input.graphRevision },
    );
    const naryProposals = proposals.filter((p) => {
      const id = packetBindings ? packetBindings.find((binding) => binding.canonicalPacketKey === p.packetKey) : byPacket.get(p.packetKey);
      return id && p.admission === 'ADMITTED' && verifyNaryFactProposalChecksumV1(p) &&
        p.workspaceRevision === input.workspaceRevision && p.graphRevision === input.graphRevision &&
        p.sourceRef === id.sourceRef && p.sourceRevision === id.sourceRevision;
    });
    const classifications = options.loadClassifications ? await options.loadClassifications(input) : [];
    const domainClassifications: Array<{ packetKey: string; classification: DomainClassificationV1 }> = [];
    if (classifications.length) {
      const crosswalk = await (options.crosswalk ?? resolveDomainClassificationPacketCrosswalkFromPostgresV1)({
        rows: classifications, workspaceRevision: input.workspaceRevision,
      });
      const byClassification = new Map(classifications.map((row) => [row.classificationId, row]));
      for (const match of crosswalk.rows) {
        if (match.status !== 'MATCHED_NOT_ADMITTED' || !match.canonicalPacketKey) continue;
        const classification = byClassification.get(match.classificationId);
        const identity = input.identities.find((id) => id.canonicalId === match.canonicalPacketKey);
        if (!classification || !identity || classification.subjectRef !== identity.sourceRef ||
            classification.sourceRevision !== identity.sourceRevision || match.sourceRef !== identity.sourceRef ||
            match.sourceRevision !== identity.sourceRevision || match.workspaceRevision !== input.workspaceRevision) continue;
        domainClassifications.push({ packetKey: identity.packetKey, classification });
      }
    }
    return { naryProposals, domainClassifications, ...(packetBindings ? { packetBindings } : {}) };
  };
}
