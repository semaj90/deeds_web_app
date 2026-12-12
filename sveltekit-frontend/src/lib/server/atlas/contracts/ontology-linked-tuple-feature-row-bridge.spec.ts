import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import {
  alignOntologyTupleToCandidateOrdinalV1,
  buildOntologyLinkedTuplesFromFeatureRow,
  OntologyLinkedTupleV1Schema,
} from './ontology-linked-tuple-v1.js';

const sha = (letter: string) => `sha256:${letter.repeat(64)}`;

function candidateMap(overrides: Partial<{
  canonicalId: string;
  packetKey: string;
  sourceRef: string;
  treeNodeId: string | null;
  sourceRevision: string;
  workspaceRevision: string;
}> = {}) {
  const workspaceRevision = overrides.workspaceRevision ?? sha('a');
  return materializeCandidateOrdinalMap({
    candidateSnapshotRevision: sha('b'),
    workspaceRevision,
    producerRevision: 'ontology-tuple-alignment-test-v1',
    candidates: [{
      canonicalId: overrides.canonicalId ?? 'chunk:fixture',
      packetKey: overrides.packetKey ?? 'packet:fixture',
      sourceRef: overrides.sourceRef ?? 'src/fixture.ts',
      treeNodeId: overrides.treeNodeId === undefined ? 'tree:fixture' : overrides.treeNodeId,
      symbolVersionId: null,
      workspaceRevision,
      sourceRevision: overrides.sourceRevision ?? sha('c'),
      graphRevision: null,
      semanticRevision: null,
      degradedIdentity: false,
      evidenceRefs: [],
      representationBindings: [],
    }],
  });
}

function tuple(overrides: Record<string, unknown> = {}) {
  return OntologyLinkedTupleV1Schema.parse({
    tupleId: 'tuple:fixture',
    schemaVersion: 'ontology-linked-tuple.v1',
    packetKey: 'packet:fixture',
    sourceRef: 'src/fixture.ts',
    treeNodeId: 'tree:fixture',
    surfaceText: 'fixture term',
    label: 'fixture concept',
    labelKind: 'ontology',
    labelSource: 'semantic_tagger',
    ontologyIds: ['concept:fixture'],
    conceptIds: [],
    participants: [],
    evidenceRefs: ['fixture:evidence'],
    evidenceSpan: { sourceRef: 'src/fixture.ts', start: 0, end: 8 },
    confidence: 1,
    evidenceState: 'ACTIVE_VERIFIED',
    provenance: {
      sourceTables: ['atlas_ontology_linked_tuples'],
      labelerVersion: null,
      taggerVersion: 'fixture-tagger-v1',
      ontologyVersion: 'fixture-ontology-v1',
      nlpVersion: null,
      sourceRevision: sha('c'),
      workspaceRevision: sha('a'),
    },
    ...overrides,
  });
}

describe('FeatureRow ontology tuple bridge', () => {
  it.each([undefined, 'ACTIVE_VERIFIED'] as const)(
    'keeps tuple evidence gated when FeatureRow state is %s',
    (evidenceState) => {
      const featureRow = {
        identity: {
          packet_key: 'packet:fixture',
          source_ref: 'src/fixture.ts',
          file_path: 'src/fixture.ts',
          feature_id: 'fixture.feature',
          title_id: null,
          tree_node_id: null,
        },
        evidence_state: evidenceState,
        domain_class: 'utility',
        secondary_domains: [],
        ontology_ids: ['ontology:fixture'],
        concept_ids: ['concept:fixture'],
        lexical: null,
      } as Parameters<typeof buildOntologyLinkedTuplesFromFeatureRow>[0]['featureRow'];

      const tuples = buildOntologyLinkedTuplesFromFeatureRow({
        featureRow,
        packetKey: 'packet:fixture',
        sourceRef: 'src/fixture.ts',
        featureLabel: 'Fixture feature',
        sourceTables: ['atlas_feature_matrix_rows'],
        sourceRevision: sha('c'),
        workspaceRevision: sha('a'),
      });

      expect(tuples.length).toBeGreaterThan(0);
      expect(tuples.every((tuple) => tuple.evidenceState === 'GATED')).toBe(true);
      expect(tuples.some((tuple) => tuple.confidence === 0.95)).toBe(false);
      expect(tuples.every((tuple) => tuple.provenance.sourceRevision === sha('c'))).toBe(true);
      expect(tuples.every((tuple) => tuple.provenance.workspaceRevision === sha('a'))).toBe(true);
    }
  );

  it('aligns a verified OBO tuple only to the exact candidate identity and revision', () => {
    const result = alignOntologyTupleToCandidateOrdinalV1({
      tuple: tuple(),
      ordinalMap: candidateMap(),
      expectedWorkspaceRevision: sha('a'),
    });
    expect(result).toMatchObject({
      status: 'ALIGNED_PROPOSAL',
      candidateOrdinal: 0,
      canonicalId: 'chunk:fixture',
      canonicalAuthority: false,
      promotionEligible: false,
    });
  });

  it.each([
    ['source revision mismatch', { provenance: { sourceTables: ['atlas_ontology_linked_tuples'], labelerVersion: null, taggerVersion: 'fixture-tagger-v1', ontologyVersion: 'fixture-ontology-v1', nlpVersion: null, sourceRevision: sha('d'), workspaceRevision: sha('a') } }, 'TUPLE_CANDIDATE_NOT_FOUND'],
    ['workspace revision mismatch', { provenance: { sourceTables: ['atlas_ontology_linked_tuples'], labelerVersion: null, taggerVersion: 'fixture-tagger-v1', ontologyVersion: 'fixture-ontology-v1', nlpVersion: null, sourceRevision: sha('c'), workspaceRevision: sha('d') } }, 'TUPLE_WORKSPACE_REVISION_MISMATCH'],
    ['tree-node identity missing', { treeNodeId: undefined }, 'TUPLE_CANONICAL_EVIDENCE_BINDING_INCOMPLETE'],
    ['evidence span missing', { evidenceSpan: undefined }, 'TUPLE_CANONICAL_EVIDENCE_BINDING_INCOMPLETE'],
  ])('blocks %s before feature alignment', (_label, overrides, expectedReason) => {
    const result = alignOntologyTupleToCandidateOrdinalV1({
      tuple: tuple(overrides),
      ordinalMap: candidateMap(),
      expectedWorkspaceRevision: sha('a'),
    });
    expect(result.status).toBe('BLOCKED');
    expect(result.reason).toBe(expectedReason);
    expect(result.candidateOrdinal).toBeNull();
  });

  it('rejects duplicate same-file candidates as ambiguous rather than choosing by order', () => {
    const first = candidateMap();
    const { candidateOrdinal: _ordinal, candidateSnapshotRevision: _snapshot, schema: _schema, ...identity } = first.candidates[0]!;
    const ambiguous = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: sha('b'),
      workspaceRevision: sha('a'),
      producerRevision: 'ontology-tuple-alignment-test-v1',
      candidates: [identity, {
        ...identity,
        canonicalId: 'chunk:fixture-duplicate',
      }],
    });
    const result = alignOntologyTupleToCandidateOrdinalV1({
      tuple: tuple(),
      ordinalMap: ambiguous,
      expectedWorkspaceRevision: sha('a'),
    });
    expect(result).toMatchObject({ status: 'BLOCKED', candidateOrdinal: null, reason: 'TUPLE_CANDIDATE_AMBIGUOUS' });
  });
});
