import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildAcePacketV3, verifyAcePacketV3 } from '../../../../../../packages/parent-atlas/src/core/ace-packet-v3.js';
import { compileSummaryRoutingPayloadV1 } from '../summary/summary-routing-payload-v1.js';
import { attachSummaryRoutingToAcePacketV1 } from './summary-routing-ace-packet-v1.js';

const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const source = sha('source bytes');
const section = (data: unknown) => ({status:'PENDING', revision:null, evidence_refs:[], data});
const identity = {chunkRowId:'11111111-1111-4111-8111-111111111111', canonicalChunkId:'chunk:1',
  packetKey:'packet:1', sourceRef:'src/a.ts', sourceRevision:source, workspaceRevision:'workspace:1',
  bindingChecksum:'binding:1', candidateOrdinal:null};
function packet() {
  return buildAcePacketV3({schema:'atlas.ace-packet.v3',
    base:{packet_revision:'packet-r1', envelope:{packet_key:'packet:1',source_ref:'src/a.ts',
      canonical_source_ref:'src/a.ts',source_revision:source}, hypergraph:null,producer_revision:'producer:1'},
    identity:{packet_key:'packet:1',source_ref:'src/a.ts',workspace_revision:'workspace:1',source_revision:source,
      packet_revision:'packet-r1',producer_revision:'producer:1',representation_id:'semantic_768',
      representation_revision:null,feature_revision:null,graph_revision:null,symbol_version_id:null,tree_node_id:null},
    source:section({language:'typescript',source_digest:source,start_byte:null,end_byte:null,ast_state:'NOT_MATERIALIZED'}),
    semantic:section({summary:section({text:null,input_digest:null,model_revision:null}),
      embedding:section({model:null,dimension:null,input_digest:null,embedding_digest:null,vector_ref:null}),
      keywords:[],entities:[],concept_ids:[],domain_class:null}),
    topology:section({community_id:null,pagerank:null,som:null,kmeans_cluster:null,centroid_refs:[]}),
    residency:section({tier:'COLD',lod:'IDENTITY',utility:null,prefetch_reasons:[],cache_identity_checksum:null}),
    evidence:section({refs:[],contradictions:[],stale_refs:[]}),
  } as never);
}
const text = 'Searches the source registry.';
function routing(workspaceRevision = 'workspace:1', admitted = true) {
  return compileSummaryRoutingPayloadV1({identity, summaryText:text,
    summaryProvenance:{sourceRevision:source,workspaceRevision,summaryDigest:sha(text),
      modelRevision:'model:1',admission:{status:admitted?'ADMITTED':'LEGACY_CARRIED'}},
    legacyChunkSummary:null,packetSummary:null,layerSummary:null,summaryEmbeddingPresent:false,
    summaryEmbeddingMeta:null,summaryEmbedding384Present:false,routing:{},evidenceRefs:['summary:1']});
}
describe('admitted summary to ACE', () => {
  it('seals a source-bound hint without inventing a generation input digest', () => {
    const result = attachSummaryRoutingToAcePacketV1(packet(),routing(),text);
    expect(result.semantic.data.summary.data).toEqual({text,input_digest:null,model_revision:'model:1'});
    expect(result.semantic.data.summary.status).toBe('HINT');
    expect(verifyAcePacketV3(result).integrity).toEqual(result.integrity);
  });
  it('rejects stale, legacy, changed text and tampered receipts', () => {
    expect(() => attachSummaryRoutingToAcePacketV1(packet(),routing('old'),text)).toThrow('NOT_ADMITTED');
    expect(() => attachSummaryRoutingToAcePacketV1(packet(),routing('workspace:1',false),text)).toThrow('NOT_ADMITTED');
    expect(() => attachSummaryRoutingToAcePacketV1(packet(),routing(),'changed')).toThrow('TEXT_MISMATCH');
    const r = routing();
    expect(() => attachSummaryRoutingToAcePacketV1(packet(),{...r,identity:{...r.identity,packetKey:'other'}},text)).toThrow();
  });
});
