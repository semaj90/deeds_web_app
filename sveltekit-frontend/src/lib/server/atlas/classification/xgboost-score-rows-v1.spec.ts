import { describe, expect, it } from 'vitest';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';
import { buildXgboostSidecarFeatureProjectionV1 } from './xgboost-sidecar-feature-projection-v1.js';
import { buildXgboostScoreRowsFromSnapshotV1, buildXgboostScoreRowsV1 } from './xgboost-score-rows-v1.js';
import { candidateFeatureSnapshotV1Schema, candidateFeatureSnapshotChecksum } from '../features/candidate-feature-snapshot-v1.js';

const manifest = buildXgboostSidecarFeatureProjectionV1({
  projectionRevision: 'proj.test.v1',
  sourceFeatureRevision: 'feat.test.v1',
  mappings: XGBOOST_SIDECAR_FEATURES.map((name) => ({
    targetName: name,
    sourceName: `src_${name}`,
    derivationRevision: 'deriv.v1',
    evidenceRefs: ['fixture'],
  })),
});

const full = (offset = 0): Record<string, number> =>
  Object.fromEntries(XGBOOST_SIDECAR_FEATURES.map((n, i) => [`src_${n}`, i + offset]));

describe('buildXgboostScoreRowsV1', () => {
  it('admits row-aligned rows; zero is a valid measured value', () => {
    const r = buildXgboostScoreRowsV1({
      manifest,
      candidates: [
        { packetKey: 'a', sourceValues: full(0) },
        { packetKey: 'b', sourceValues: full(10) },
      ],
    });
    expect(r.status).toBe('ADMITTED');
    if (r.status !== 'ADMITTED') return;
    expect(r.scoreRows).toHaveLength(2);
    expect(r.scoreRows[0].cosine_score).toBe(0);
    expect(r.scoreRows[1].cosine_score).toBe(10);
    expect(Object.keys(r.scoreRows[0])).toEqual([...XGBOOST_SIDECAR_FEATURES]);
  });

  it('blocks the whole batch on one missing value; never imputes', () => {
    const missing = full(0);
    delete missing.src_pagerank_score;
    const r = buildXgboostScoreRowsV1({
      manifest,
      candidates: [
        { packetKey: 'a', sourceValues: full(0) },
        { packetKey: 'b', sourceValues: missing },
      ],
    });
    expect(r).toMatchObject({ status: 'BLOCKED', scoreRows: null, reason: 'CANDIDATE_REJECTED' });
    if (r.status === 'BLOCKED') {
      expect(r.rejections).toEqual([{ packetKey: 'b', reason: 'SOURCE_FEATURE_MISSING:src_pagerank_score' }]);
    }
  });

  it('blocks without a manifest, without candidates, and on duplicate packet keys', () => {
    expect(buildXgboostScoreRowsV1({ manifest: null, candidates: [{ packetKey: 'a', sourceValues: full() }] }))
      .toMatchObject({ status: 'BLOCKED', reason: 'NO_PROJECTION_MANIFEST' });
    expect(buildXgboostScoreRowsV1({ manifest, candidates: [] }))
      .toMatchObject({ status: 'BLOCKED', reason: 'NO_CANDIDATES' });
    expect(buildXgboostScoreRowsV1({
      manifest,
      candidates: [{ packetKey: 'a', sourceValues: full() }, { packetKey: 'a', sourceValues: full() }],
    })).toMatchObject({ status: 'BLOCKED', reason: 'DUPLICATE_PACKET_KEY' });
  });

  it('blocks on a tampered manifest checksum', () => {
    const tampered = { ...manifest, projectionRevision: 'proj.other' };
    const r = buildXgboostScoreRowsV1({ manifest: tampered, candidates: [{ packetKey: 'a', sourceValues: full() }] });
    expect(r).toMatchObject({ status: 'BLOCKED', reason: 'CANDIDATE_REJECTED' });
  });

  it('bridges CandidateFeatureSnapshotV1 to scoreRows by ordinal and blocks on null snapshot features', () => {
    const snapshotManifest = buildXgboostSidecarFeatureProjectionV1({
      projectionRevision: 'proj.snap.v1',
      sourceFeatureRevision: 'feat:1',
      mappings: XGBOOST_SIDECAR_FEATURES.map((name) => ({
        targetName: name,
        sourceName: name === 'cosine_score' ? 'semanticRelevance' : name === 'bm25_rank_norm' ? 'lexicalRelevance' : `src_${name}`,
        derivationRevision: 'deriv.v1',
        evidenceRefs: ['snapshot'],
      })),
    });

    const baseRow = {
      schema: 'atlas.candidate-feature-row.v1' as const,
      candidateOrdinal: 0,
      canonicalId: 'canon-1',
      packetKey: 'pkt-1',
      sourceRef: 'src/a.ts',
      treeNodeId: null,
      symbolVersionId: null,
      workspaceRevision: 'ws:1',
      sourceRevision: 'src:1',
      graphRevision: null,
      semanticRevision: 'repr:1',
      featureRevision: 'feat:1',
      representationBindings: [],
      semanticRelevance: 0.88,
      lexicalRelevance: 0.72,
      astAffinity: null,
      graphAuthority: null,
      personalizedPageRank: null,
      communityAffinity: null,
      manifold4OrientationSimilarity: null,
      crossEncoderRawScore: null,
      crossEncoderCalibratedScore: null,
      crossEncoderAvailable: false,
      domainAffinity: null,
      executionUtility: null,
      memoryUtility: null,
      laneMask: ['semantic', 'lexical'] as const,
      degradedIdentity: false,
      evidenceRefs: ['ev:1'],
    };

    const makeSnapshot = (semanticRelevance: number | null) => {
      const rows = [{ ...baseRow, semanticRelevance }];
      const body = {
        schema: 'atlas.candidate-feature-snapshot.v1' as const,
        candidateSnapshotRevision: 'snap:1',
        ordinalMapChecksum: 'a'.repeat(64),
        workspaceRevision: 'ws:1',
        featureRevision: 'feat:1',
        rowCount: 1,
        rows,
        identityAuthority: false as const,
        canonicalOwnerChanged: false as const,
        producerRevision: 'prod:1',
      };
      const parsed = candidateFeatureSnapshotV1Schema.parse({ ...body, snapshotChecksum: 'a'.repeat(64) });
      return { ...parsed, snapshotChecksum: candidateFeatureSnapshotChecksum({
        candidateSnapshotRevision: parsed.candidateSnapshotRevision, ordinalMapChecksum: parsed.ordinalMapChecksum,
        workspaceRevision: parsed.workspaceRevision, featureRevision: parsed.featureRevision, rows: parsed.rows,
      }) };
    };

    const ok = buildXgboostScoreRowsFromSnapshotV1({
      manifest: snapshotManifest,
      snapshot: makeSnapshot(0.88),
      supplementsByPacketKey: { 'pkt-1': full(1) },
    });
    expect(ok).toMatchObject({ status: 'ADMITTED', projectionRevision: 'proj.snap.v1' });
    if (ok.status === 'ADMITTED') {
      expect(ok.scoreRows[0].cosine_score).toBe(0.88);
      expect(ok.scoreRows[0].bm25_rank_norm).toBe(0.72);
    }

    const blocked = buildXgboostScoreRowsFromSnapshotV1({
      manifest: snapshotManifest,
      snapshot: makeSnapshot(null),
      supplementsByPacketKey: { 'pkt-1': full(1) },
    });
    expect(blocked).toMatchObject({
      status: 'BLOCKED',
      scoreRows: null,
      reason: 'CANDIDATE_REJECTED',
      rejections: [{ packetKey: 'pkt-1', reason: 'SOURCE_FEATURE_MISSING:semanticRelevance' }],
    });
  });
});
