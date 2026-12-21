import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildAcePacketV3, verifyAcePacketV3 } from '../../../../../../packages/parent-atlas/src/core/ace-packet-v3.js';
import { compileSummaryRoutingPayloadV1 } from '../summary/summary-routing-payload-v1.js';
import { attachFeatureEvidenceAndSummaryToAcePacketV3, attachSourceBoundSemanticHintsToAcePacketV3, attachSummaryRoutingToAcePacketV1, attachOntologyMentionToAcePacketV3 } from './summary-routing-ace-packet-v1.js';

const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const source = sha('source bytes');
describe('ontology mention to ACE', () => {
  const tuple = { tupleId: 'mention:1', schemaVersion: 'ontology-linked-tuple.v1', packetKey: 'packet:1',
    sourceRef: 'src/a.ts', surfaceText: 'bytes', label: 'ATLASDOM:api', labelKind: 'ontology', labelSource: 'regex',
    ontologyIds: ['ATLASDOM'], conceptIds: ['ATLASDOM:api'], participants: [], evidenceRefs: ['block:1'],
    evidenceSpan: { sourceRef: 'src/a.ts', start: 7, end: 12 }, confidence: 1, evidenceState: 'REFERENCE_ONLY', lifecycle: 'DERIVED',
    provenance: { sourceTables: [], labelerVersion: null, taggerVersion: null, ontologyVersion: 'obo:1', nlpVersion: null,
      sourceRevision: source, workspaceRevision: 'workspace:1', ontologyRevision: 'obo:1', producerRevision: 'extractor:1' } };
  const input = () => ({ packet: packet(), tuple, sourceBytes: Buffer.from('source bytes'), ontologyRevision: 'obo:1', knownConceptIds: new Set(['ATLASDOM:api']) });
  it('adds a hint while preserving identity and verifying the packet', () => {
    const result = attachOntologyMentionToAcePacketV3(input());
    expect(result.semantic.status).toBe('HINT');
    expect(result.semantic.data.concept_ids).toEqual(['ATLASDOM:api']);
    expect(result.identity).toEqual(packet().identity);
    expect(verifyAcePacketV3(result)).toEqual(result);
  });
  it('rejects stale workspace, missing ontology membership, changed source and invalid spans', () => {
    expect(() => attachOntologyMentionToAcePacketV3({ ...input(), tuple: { ...tuple, provenance: { ...tuple.provenance, workspaceRevision: null } } })).toThrow('BINDING_MISMATCH');
    expect(() => attachOntologyMentionToAcePacketV3({ ...input(), knownConceptIds: new Set() })).toThrow('BINDING_MISMATCH');
    expect(() => attachOntologyMentionToAcePacketV3({ ...input(), sourceBytes: Buffer.from('source bytex') })).toThrow();
    expect(() => attachOntologyMentionToAcePacketV3({ ...input(), ontologyRevision: 'obo:2' })).toThrow('BINDING_MISMATCH');
  });
});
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

describe('source-bound semantic hints', () => {
  it('composes existing feature evidence and summary while retaining hint status', () => {
    const featureTuple = { tupleId: 'tuple:1', schemaVersion: 'feature-evidence-tuple.v1', featureId: 'feature:1',
      sourceRef: 'src/a.ts', packetKey: 'packet:1', domainClass: 'retrieval', ontologyIds: [], conceptIds: ['ATLASDOM:retrieval'],
      astSymbols: [], lexicalFeatures: ['search'], entities: [{ type: 'lexical', value: 'SearchRuntime' }],
      evidenceState: 'ACTIVE_DEGRADED', provenance: { sourceTables: ['feature_lexical_facts'], classifierVersion: null,
        lexicalExtractorVersion: 'lex:1', structuralParserVersion: null, ontologyExtractorVersion: null } };
    const input = { packet: packet(), featureTuple, routing: routing(), summaryText: text, sourceBytes: Buffer.from('source bytes') };
    const result = attachFeatureEvidenceAndSummaryToAcePacketV3(input);
    expect(result.semantic.status).toBe('HINT');
    expect(result.semantic.data.keywords).toEqual(['search']);
    expect(result.semantic.data.summary.data.text).toBe(text);
    expect(() => attachFeatureEvidenceAndSummaryToAcePacketV3({ ...input, featureTuple: { ...featureTuple, packetKey: 'other' } }))
      .toThrow('FEATURE_TUPLE_IDENTITY_MISMATCH');
  });
  const hints = { packetKey: 'packet:1', sourceRef: 'src/a.ts', sourceRevision: source,
    workspaceRevision: 'workspace:1', producerRevision: 'extractor:1', evidenceRefs: ['evidence:1'],
    keywords: ['search', 'cache', 'search'], entities: ['SearchRuntime'],
    conceptIds: ['ATLASDOM:retrieval'], domainClass: 'retrieval' };
  const bytes = Buffer.from('source bytes');
  it('seals deterministic hints without changing canonical identity', () => {
    const result = attachSourceBoundSemanticHintsToAcePacketV3(packet(), hints, bytes);
    expect(result.identity).toEqual(packet().identity);
    expect(result.semantic.status).toBe('HINT');
    expect(result.semantic.data.keywords).toEqual(['cache', 'search']);
    expect(result.semantic.data.concept_ids).toEqual(['ATLASDOM:retrieval']);
    expect(verifyAcePacketV3(result)).toEqual(result);
    expect(attachSourceBoundSemanticHintsToAcePacketV3(packet(), { ...hints, keywords: ['cache', 'search'] }, bytes).integrity).toEqual(result.integrity);
  });
  it('rejects mismatched source, workspace, packet and missing evidence', () => {
    for (const change of [{ packetKey: 'other' }, { sourceRef: 'other' }, { sourceRevision: sha('other') }, { workspaceRevision: 'other' }])
      expect(() => attachSourceBoundSemanticHintsToAcePacketV3(packet(), { ...hints, ...change }, bytes)).toThrow('IDENTITY_MISMATCH');
    expect(() => attachSourceBoundSemanticHintsToAcePacketV3(packet(), hints, Buffer.from('changed'))).toThrow('SOURCE_BYTES_MISMATCH');
    expect(() => attachSourceBoundSemanticHintsToAcePacketV3(packet(), { ...hints, evidenceRefs: [] }, bytes)).toThrow();
  });
});
