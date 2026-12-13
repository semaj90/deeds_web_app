import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildObservationFeatureProjectionV1 } from '../contracts/observation-feature-projection-v1.js';
import { buildRetrievalRouterFeatureRowV1 } from '../contracts/retrieval-router-feature-row-v1.js';
import { readOrfRowsForCandidateMapV1 } from './orf-feature-row-reader-v1.js';
import { produceAceFeatureSnapshotV1 } from '../context/ace-feature-snapshot-producer-v1.js';
import {
  createOrfAceSourceOwnerV1,
  type AdmittedAceSourceReadbackV1,
  createSearchRuntimeAceProductionSourceAdapterV1,
  SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1,
} from './search-runtime-ace-production-source-adapter-v1.js';

const ordinalMap = materializeCandidateOrdinalMap({
  candidates: [],
  candidateSnapshotRevision: 'snapshot:production-test:r1',
  workspaceRevision: 'workspace:production-test:r1',
  producerRevision: 'ordinal:production-test:r1',
});

const sources = {
  requestId: 'request:production-test:r1',
  candidates: [],
  ordinalMap,
  rows: [],
  laneMaskByOrdinal: {},
  producerRevision: 'feature:production-test:r1',
  retrievalPolicyRevision: 'policy:production-test:r1',
  representationRevision: 'semantic_768:production-test:r1',
  acePlaybookRevision: 'ace-playbook:production-test:r1',
  tokenBudget: 512,
  graphRevision: null,
};

describe('SearchRuntimeAceProductionSourceAdapterV1', () => {
  it('aligns shuffled EG2 observations and persisted ORF rows through ACE, preserving absent scores', async () => {
    const workspaceRevision = 'sha256:' + 'a'.repeat(64);
    const request = { query: 'search symbols', requestId: sources.requestId, workspaceRevision };
    const representationId = 'semantic_768_eg2_trt_rtx_v1' as const;
    const representationRevision = 'repr:eg2';
    const candidates = ['b', 'c'].map(key => ({
      canonicalId: 'packet:' + key, packetKey: 'packet:' + key, sourceRef: key + '.ts',
      sourceRevision: 'sha256:' + key.repeat(64), workspaceRevision, treeNodeId: null,
      graphRevision: null, semanticRevision: representationRevision, symbolVersionId: null,
      representationBindings: [{ representationId, modelRevision: 'model:r1', dimensions: 768,
        family: 'EMBEDDINGGEMMA_MRL' as const, normalized: true as const, available: true,
        availabilityReason: null, projectionRevision: null, sourceRepresentationId: null, projectionKind: 'NONE' as const }],
    }));
    const map = materializeCandidateOrdinalMap({ candidates, candidateSnapshotRevision: 'snapshot:r2',
      workspaceRevision, producerRevision: 'map:r2' });
    const rows = candidates.map(c => {
      const p = buildObservationFeatureProjectionV1({ ...c, registryRevision: 'registry:r1', representationId,
        representationRevision, featureRevision: 'feature:r1', producerRevision: 'producer:r1',
        astObservationKinds: ['FUNCTION_DECL'], evidenceRefs: ['evidence:' + c.canonicalId] });
      return { packet_key: p.packetKey, source_ref: p.sourceRef, workspace_revision: workspaceRevision,
        source_revision: p.sourceRevision, registry_revision: p.registryRevision, feature_revision: p.featureRevision,
        source_version_receipt_id: null, representation_id: representationId, representation_revision: representationRevision,
        tree_node_id: null, ontology_classes: [], ast_observation_kinds: p.astObservationKinds,
        langextract_classes: [], flattened_tags: p.flattenedTags, ontology_mask: p.ontologyMask,
        ast_pattern_mask: p.astPatternMask, structural_flags: { hasFunction: true }, evidence_refs: p.evidenceRefs,
        producer_revision: p.producerRevision, input_digest: p.inputDigest };
    });
    const data: AdmittedAceSourceReadbackV1 = {
      ...sources, ...request, ordinalMap: map, expectedCandidateSnapshotRevision: map.candidateSnapshotRevision,
      expectedOrdinalMapChecksum: map.ordinalMapChecksum, expectedWorkspaceRevision: workspaceRevision,
      expectedFeatureRevision: 'feature:r1', expectedRegistryRevision: 'registry:r1', modelRevision: 'model:r1',
      expectedRepresentationRevision: representationRevision, representationRevision, rows: rows.reverse(),
      observations: candidates.map((c, i) => ({ ...c, candidateOrdinal: i,
        features: { semantic: { representationId: 'semantic_768' as const, dimension: 768 as const,
          representationRevision, cosine: i * 0.7 } } })).reverse(),
    };
    const resolve = (d = data) => createSearchRuntimeAceProductionSourceAdapterV1(
      createOrfAceSourceOwnerV1(async () => d)).resolve(request);
    const result = produceAceFeatureSnapshotV1(await resolve());
    expect(result.snapshot.rows.map(r => r.semanticRelevance)).toEqual([0, 0.7]);
    expect(result.snapshot.rows[0].lexicalRelevance).toBeNull();
    expect(result.admission.manifest?.identityInput.ordinalMapChecksum).toBe(map.ordinalMapChecksum);
    await expect(resolve({ ...data, query: 'different' })).rejects.toThrow('PIN_MISMATCH');
    await expect(resolve({ ...data, rows: rows.slice(1) })).rejects.toThrow('COHORT_MISMATCH');
    await expect(resolve({ ...data, modelRevision: 'other' })).rejects.toThrow('EG2_UNQUALIFIED');
    await expect(resolve({ ...data, rows: [{ ...rows[0], input_digest: 'f'.repeat(64) }, rows[1]] }))
      .rejects.toThrow('PROJECTION_MISMATCH');
    data.observations[0].features.semantic.cosine = null;
    await expect(resolve()).rejects.toThrow('EG2_UNQUALIFIED');
  });

  it('delegates only to the injected canonical source owner', async () => {
    const calls: string[] = [];
    const adapter = createSearchRuntimeAceProductionSourceAdapterV1({
      implementationRef: SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1,
      resolveCanonicalSources: async (input) => {
        calls.push(`${input.query}:${input.requestId}:${input.workspaceRevision}`);
        return sources;
      },
    });

    const result = await adapter.resolve({
      query: 'inspect',
      requestId: 'request:production-test:r1',
      workspaceRevision: 'workspace:production-test:r1',
    });

    expect(result.ordinalMap.ordinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(calls).toEqual(['inspect:request:production-test:r1:workspace:production-test:r1']);
  });

  it('fails closed when the canonical source owner is unavailable', async () => {
    const adapter = createSearchRuntimeAceProductionSourceAdapterV1({
      implementationRef: SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1,
      resolveCanonicalSources: async () => null,
    });

    await expect(adapter.resolve({
      query: 'inspect',
      requestId: 'request:production-test:r1',
      workspaceRevision: 'workspace:production-test:r1',
    })).rejects.toThrow('ACE_PRODUCTION_SOURCE_OWNER_UNAVAILABLE');
  });

  it('rejects a mismatched implementation reference', () => {
    expect(() => createSearchRuntimeAceProductionSourceAdapterV1({
      implementationRef: 'historical.ace.owner.v0' as typeof SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1,
      resolveCanonicalSources: async () => sources,
    })).toThrow('ACE_PRODUCTION_SOURCE_OWNER_IMPLEMENTATION_REF_MISMATCH');
  });

  it('PASS 8 (SYN-01) lexical + structural fixture replay produces an admitted ACE ContextManifest without EG2 GPU', async () => {
    const workspaceRevision = 'sha256:' + 'b'.repeat(64);
    const request = { query: 'addCandidate', requestId: 'request:syn01-lexical:r1', workspaceRevision };
    const candidate = {
      canonicalId: 'ace:packet:3d01c1df26b3',
      packetKey: 'ace:packet:3d01c1df26b3',
      sourceRef: 'scripts/agent/ace-assembler-recommendations.mjs',
      sourceRevision: 'sha256:56de36ade7c280e272112d26051f1aa99219cac33dbb8bb5ac723b961ee4ec97',
      workspaceRevision,
    };
    const fullCandidate = {
      ...candidate,
      treeNodeId: null,
      graphRevision: null,
      semanticRevision: 'repr:lexical:r1',
      symbolVersionId: 'symbol-version:67df5c538297a72468e74c1033e389714b8188752046ccb4fbad78cc706d5979',
      representationBindings: [],
    };
    const map = materializeCandidateOrdinalMap({
      candidates: [fullCandidate],
      candidateSnapshotRevision: 'snapshot:syn01:r1',
      workspaceRevision,
      producerRevision: 'map:syn01:r1',
    });
    const proj = buildObservationFeatureProjectionV1({
      ...fullCandidate,
      registryRevision: 'registry:syn01:r1',
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      representationRevision: 'repr:lexical:r1',
      featureRevision: 'feature:syn01:r1',
      producerRevision: 'producer:syn01:r1',
      astObservationKinds: ['FUNCTION_DECL'],
      evidenceRefs: ['evidence:span:744-1546'],
    });
    const rawRow = {
      packet_key: proj.packetKey,
      source_ref: proj.sourceRef,
      workspace_revision: workspaceRevision,
      source_revision: proj.sourceRevision,
      registry_revision: proj.registryRevision,
      feature_revision: proj.featureRevision,
      source_version_receipt_id: null,
      representation_id: 'semantic_768_eg2_trt_rtx_v1',
      representation_revision: 'repr:lexical:r1',
      tree_node_id: null,
      ontology_classes: [],
      ast_observation_kinds: proj.astObservationKinds,
      langextract_classes: [],
      flattened_tags: proj.flattenedTags,
      ontology_mask: proj.ontologyMask,
      ast_pattern_mask: proj.astPatternMask,
      structural_flags: { hasFunction: true },
      evidence_refs: proj.evidenceRefs,
      producer_revision: proj.producerRevision,
      input_digest: proj.inputDigest,
    };

    // 1. EG2-gated OrfAceSourceOwner fails closed when semantic.cosine is absent
    const eg2GatedAdapter = createSearchRuntimeAceProductionSourceAdapterV1(
      createOrfAceSourceOwnerV1(async () => ({
        ...sources,
        ...request,
        ordinalMap: map,
        expectedCandidateSnapshotRevision: map.candidateSnapshotRevision,
        expectedOrdinalMapChecksum: map.ordinalMapChecksum,
        expectedWorkspaceRevision: workspaceRevision,
        expectedFeatureRevision: 'feature:syn01:r1',
        expectedRegistryRevision: 'registry:syn01:r1',
        modelRevision: 'model:lexical:r1',
        expectedRepresentationRevision: 'repr:lexical:r1',
        candidates: [fullCandidate],
        representationRevision: 'repr:lexical:r1',
        rows: [rawRow],
        observations: [{ ...fullCandidate, candidateOrdinal: 0, features: { lexical: { score: 0.91 } } }],
      })),
    );
    await expect(eg2GatedAdapter.resolve(request)).rejects.toThrow('ACE_ORF_EG2_UNQUALIFIED');

    // 2. Lexical + structural replay via readOrfRowsForCandidateMapV1 + buildRetrievalRouterFeatureRowV1 (no EG2 GPU)
    const read = readOrfRowsForCandidateMapV1({
      ordinalMap: map,
      expectedCandidateSnapshotRevision: map.candidateSnapshotRevision,
      expectedOrdinalMapChecksum: map.ordinalMapChecksum,
      expectedWorkspaceRevision: workspaceRevision,
      expectedFeatureRevision: 'feature:syn01:r1',
      expectedRepresentationRevision: 'repr:lexical:r1',
      rows: [rawRow],
    });
    expect(read.rejected).toEqual([]);
    const accepted = read.accepted[0];
    const routerRow = buildRetrievalRouterFeatureRowV1({
      candidateOrdinal: accepted.candidateOrdinal,
      canonicalId: accepted.candidate.canonicalId,
      packetKey: accepted.candidate.packetKey,
      sourceRef: accepted.candidate.sourceRef,
      workspaceRevision: accepted.candidate.workspaceRevision,
      featureRevision: accepted.projection.featureRevision,
      observation: accepted.projection,
      semantic: {
        representationId: 'semantic_768',
        dimension: 768,
        representationRevision: 'repr:lexical:r1',
        cosine: null,
      },
      lexical: { bm25Score: 0.91 },
    });
    const lexicalAdapter = createSearchRuntimeAceProductionSourceAdapterV1({
      implementationRef: SEARCH_RUNTIME_ACE_PRODUCTION_SOURCE_OWNER_V1,
      resolveCanonicalSources: async () => ({
        ...sources,
        ...request,
        ordinalMap: map,
        candidates: [candidate],
        representationRevision: 'repr:lexical:r1',
        rows: [routerRow],
        laneMaskByOrdinal: { '0': ['lexical', 'ast'] },
      }),
    });

    const resolved = await lexicalAdapter.resolve(request);
    const ace = produceAceFeatureSnapshotV1(resolved);
    expect(ace.snapshot.rows).toHaveLength(1);
    expect(ace.snapshot.rows[0].lexicalRelevance).toBe(0.91);
    expect(ace.snapshot.rows[0].semanticRelevance).toBeNull();
    expect(ace.admission.manifest?.identityInput.ordinalMapChecksum).toBe(map.ordinalMapChecksum);
  });
});
