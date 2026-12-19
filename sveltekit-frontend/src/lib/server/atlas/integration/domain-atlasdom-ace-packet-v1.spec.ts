import { describe, expect, it } from 'vitest';
import { buildAcePacketV3 } from '@deeds/parent-atlas';
import { attachSidecarAtlasdomHintToAcePacketV1 } from './domain-taxonomy-ace-packet-v1.js';

const sha = (c: string) => `sha256:${c.repeat(64)}`;
const section = (data: unknown) => ({ status: 'PENDING' as const, revision: null, evidence_refs: [], data });
function packet() {
  return buildAcePacketV3({ base: { packet_revision: 'p:1', producer_revision: 'p:1', hypergraph: null,
    envelope: { packet_key: 'packet:1', source_ref: 'src/retrieval/search.ts', canonical_source_ref: 'src/retrieval/search.ts', feature_id: null, source_revision: 'source-rev-1' } },
    identity: { packet_key: 'packet:1', source_ref: 'src/retrieval/search.ts', source_revision: 'source-rev-1', workspace_revision: 'workspace:1', packet_revision: 'p:1', producer_revision: 'p:1', representation_id: 'semantic_768', representation_revision: null, feature_revision: null, graph_revision: null, symbol_version_id: null, tree_node_id: null },
    source: section({ language: 'typescript', source_digest: sha('a'), start_byte: null, end_byte: null, ast_state: 'NOT_MATERIALIZED' }),
    semantic: section({ summary: section({ text: null, input_digest: null, model_revision: null }), embedding: section({ model: null, dimension: null, input_digest: null, embedding_digest: null, vector_ref: null }), keywords: [], entities: [], concept_ids: [], domain_class: null }),
    topology: section({ community_id: null, pagerank: null, som: null, kmeans_cluster: null, centroid_refs: [] }),
    residency: section({ tier: 'COLD', lod: 'SOURCE_SPAN', utility: null, prefetch_reasons: [], cache_identity_checksum: null }),
    evidence: section({ refs: [], contradictions: [], stale_refs: [] }) } as Parameters<typeof buildAcePacketV3>[0]);
}
const crosswalkRevision = 'sha256:932bff3ba321acf76adb8b96cc74e24cb9718bd6f78cbf028278c0d4a1b87a39';
const ontologyRevision = 'sha256:8e651ef5bd4d0f8c702a7dd751687bf912fdbe470f198ae6e41b5248517cb14c';
const proposalChecksum = 'sha256:f503186a7952f8cfabffcb77b9c61ed07deadacd0e79c5b519df46aaa0811bb6';
const evidenceRefs = ['source:src/retrieval/search.ts#text:0-26'];
// Python classify_request golden, using the configured ontology bytes.
const projection = { schema: 'atlas.domain-atlasdom-crosswalk-projection.v1', proposalChecksum,
  crosswalkRevision, ontologyRevision, classifierLabel: 'retrieval', atlasdomId: 'ATLASDOM:retrieval',
  proposedAtlasdomId: 'ATLASDOM:retrieval', sourceRef: 'src/retrieval/search.ts', sourceRevision: 'source-rev-1',
  workspaceRevision: 'workspace:1', canonicalAuthority: false, writesPerformed: false,
  projectionChecksum: 'sha256:7bb67b148f47d0e169f2384cc37839de771e40b5c0cb890c951a2cdbb34d6dd7' };
const response = { schema: 'atlas.nlp-classification-proposal.v1', sourceRef: projection.sourceRef,
  sourceRevision: projection.sourceRevision, workspaceRevision: projection.workspaceRevision, packetKey: 'packet:1',
  domain: 'retrieval', proposalChecksum, canonicalAuthority: false, writesPerformed: false,
  signal: { ruleMatched: true, probability: 1, evidenceRefs }, atlasdomProjection: projection,
  atlasdomCrosswalk: { status: 'MAPPED_EXACT', atlasdomId: 'ATLASDOM:retrieval', classifierLabel: 'retrieval', crosswalkRevision, canonicalAuthority: false, writesPerformed: false } };
const input = () => ({ packet: packet(), response, ontologyRevision, crosswalkRevision,
  verifiedProposalChecksum: proposalChecksum, verifiedEvidenceRefs: evidenceRefs });
describe('sidecar crosswalk to ACE', () => {
  it('attaches the verified Python projection as a hint', () => {
    const result = attachSidecarAtlasdomHintToAcePacketV1(input());
    expect(result.domain_crosswalk?.data.atlasdomId).toBe('ATLASDOM:retrieval');
    expect(result.domain_crosswalk?.status).toBe('HINT');
    expect(result.identity).toEqual(input().packet.identity);
  });
  it('rejects stale, unverified, fallback and tampered projections', () => {
    for (const changed of [{ ...response, workspaceRevision: 'stale' },
      { ...response, signal: { ...response.signal, ruleMatched: false } },
      { ...response, atlasdomProjection: { ...projection, atlasdomId: 'ATLASDOM:api' } }]) {
      expect(() => attachSidecarAtlasdomHintToAcePacketV1({ ...input(), response: changed })).toThrow();
    }
    expect(() => attachSidecarAtlasdomHintToAcePacketV1({ ...input(), verifiedProposalChecksum: sha('f') })).toThrow();
    expect(() => attachSidecarAtlasdomHintToAcePacketV1({ ...input(), ontologyRevision: sha('f') })).toThrow();
  });
});
