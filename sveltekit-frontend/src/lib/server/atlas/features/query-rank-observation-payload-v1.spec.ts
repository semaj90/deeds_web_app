import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from './canonical-candidate-v1.js';
import { ATLAS_RANK_FEATURE_NAMES_V1, atlasRankFeatureSchemaSha256V1 } from './contextual-25-to-rank-13-v1.js';
import { assertQueryRankObservationReadbackV1, bindQueryRankObservationToOrfV1, buildQueryRankObservationPayloadsV1,
  prepareQueryRankObservationInsertV1 } from './query-rank-observation-payload-v1.js';
import { buildObservationFeatureProjectionV1 } from '../contracts/observation-feature-projection-v1.js';

const sha = (c: string) => 'sha256:' + c.repeat(64);
function fixture() {
  const ordinalMap = materializeCandidateOrdinalMap({
    workspaceRevision: sha('a'), candidateSnapshotRevision: sha('b'), producerRevision: 'test',
    candidates: [{
      canonicalId: 'candidate:1', packetKey: 'packet:1', sourceRef: 'src/a.ts',
      treeNodeId: null, symbolVersionId: null, workspaceRevision: sha('a'), sourceRevision: sha('c'),
      graphRevision: null, semanticRevision: sha('d'), degradedIdentity: false, evidenceRefs: ['source:1'],
      representationBindings: [{ representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL',
        dimensions: 768, modelRevision: 'model:1', projectionKind: 'NONE', sourceRepresentationId: null,
        projectionRevision: null, normalized: true, available: true, availabilityReason: null }],
    }],
  });
  const observations = Array.from({ length: 13 }, (_, i) => i === 0
    ? { feature: ATLAS_RANK_FEATURE_NAMES_V1[i], value: 0, available: true, producerRevision: 'producer:1', normalizationRevision: 'norm:1',
        evidenceRefs: ['receipt:1'], refusalReason: null }
    : { feature: ATLAS_RANK_FEATURE_NAMES_V1[i], value: null, available: false, producerRevision: null, normalizationRevision: null,
        evidenceRefs: [], refusalReason: 'NOT_OBSERVED' });
  return { ordinalMap, ordinalEpoch: 'epoch:1', querySha256: sha('e'), queryVectorSha256: sha('f'),
    queryModelRevision: 'model:1', documentModelRevision: 'model:1',
    featureSchemaSha256: atlasRankFeatureSchemaSha256V1(),
    rows: [{ candidateOrdinal: 0, canonicalId: 'candidate:1', sourceRevision: sha('c'),
      workspaceRevision: sha('a'), representationId: 'semantic_768', representationRevision: sha('d'), observations }] };
}

describe('query rank observation payload proposals', () => {
  it('binds only to matching static packet lineage and rejects tampering', () => {
    const f = fixture();
    const payload = buildQueryRankObservationPayloadsV1(f).payloads[0]!;
    const projection = buildObservationFeatureProjectionV1({
      packetKey: 'packet:1', sourceRef: 'src/a.ts', sourceRevision: sha('c'),
      sourceVersionReceiptId: 'receipt:source', registryRevision: 'registry:1',
      representationId: 'semantic_768', representationRevision: sha('d'),
      evidenceRefs: ['source:1'], featureRevision: 'static:1', producerRevision: 'producer:1',
    });
    const bound = bindQueryRankObservationToOrfV1(projection, sha('a'), payload);
    expect(bound.values).toMatchObject({ packet_key: 'packet:1', feature_mask_u16: 1,
      feature_values: [0, ...Array(12).fill(null)] });
    expect(bound.persistenceAuthorized).toBe(false);
    const insert = prepareQueryRankObservationInsertV1(bound);
    expect(insert.insertSql).toContain('ON CONFLICT (packet_key, feature_revision) DO NOTHING');
    expect(JSON.parse(insert.insertParameters[0]!)).toMatchObject({ feature_mask_u16: 1, query_sha256: sha('e') });
    expect(() => assertQueryRankObservationReadbackV1(bound.values, { ...bound.values, extra: true })).not.toThrow();
    expect(() => assertQueryRankObservationReadbackV1(bound.values, { ...bound.values, feature_mask_u16: 0 }))
      .toThrow('QUERY_FEATURE_READBACK_MISMATCH:feature_mask_u16');
    expect(() => bindQueryRankObservationToOrfV1(projection, sha('b'), payload))
      .toThrow('QUERY_FEATURE_STATIC_PACKET_BINDING_MISMATCH');
    expect(() => bindQueryRankObservationToOrfV1(projection, sha('a'), { ...payload, featureMaskU16: 2 }))
      .toThrow('QUERY_FEATURE_PAYLOAD_DIGEST_MISMATCH');
  });
  it('preserves a measured zero and masks missing observations', () => {
    const result = buildQueryRankObservationPayloadsV1(fixture());
    expect(result.payloads[0]).toMatchObject({ featureMaskU16: 1, featureValues: [0, ...Array(12).fill(null)] });
    expect(result.writesPerformed).toBe(false);
    expect(result.payloads[0]?.featureRevision).toMatch(/^sha256:[a-f0-9]{64}$/);
  });
  it('changes identity when the query changes', () => {
    const f = fixture();
    expect(buildQueryRankObservationPayloadsV1(f).payloads[0]?.featureRevision)
      .not.toBe(buildQueryRankObservationPayloadsV1({ ...f, querySha256: sha('1') }).payloads[0]?.featureRevision);
  });
  it('rejects stale candidates, incompatible models and absent vector identity', () => {
    const f = fixture();
    expect(() => buildQueryRankObservationPayloadsV1({ ...f, rows: [{ ...f.rows[0], candidateOrdinal: 1 }] }))
      .toThrow('QUERY_FEATURE_CANDIDATE_MISMATCH');
    expect(() => buildQueryRankObservationPayloadsV1({ ...f, queryModelRevision: 'other' }))
      .toThrow('QUERY_FEATURE_VECTOR_BINDING_MISMATCH');
    expect(() => buildQueryRankObservationPayloadsV1({ ...f, queryVectorSha256: null }))
      .toThrow('QUERY_FEATURE_VECTOR_BINDING_MISMATCH');
  });
  it('rejects unproven values and incorrect representation revisions', () => {
    const f = fixture();
    f.rows[0]!.observations[0]!.evidenceRefs = [];
    expect(() => buildQueryRankObservationPayloadsV1(f)).toThrow();
    const g = fixture();
    g.rows[0]!.representationRevision = sha('1');
    expect(() => buildQueryRankObservationPayloadsV1(g)).toThrow('QUERY_FEATURE_REPRESENTATION_MISMATCH');
  });
});
