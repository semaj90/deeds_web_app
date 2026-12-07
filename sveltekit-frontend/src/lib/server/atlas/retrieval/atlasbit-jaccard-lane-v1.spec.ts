import { describe, expect, it } from 'vitest';
import {
  buildVersionedFeatureDictionaryV1,
  encodeFeatureMaskToAlignedBitsetV1,
  hammingDistanceAlignedBitsetV1,
  scoreAtlasBitLaneV1,
} from './atlasbit-jaccard-lane-v1.js';

const OBO_FEATURES = [
  'ATLASDOM:database.postgresql',
  'ATLASDOM:retrieval',
  'ATLASDOM:graph',
  'ATLASPLAT:cuda',
  'ATLASHW:rtx_gpu',
  'ATLASDOM:gpu',
  'ATLASDOM:machine-learning',
  'ATLASISA:ptx',
];

describe('atlasbit-jaccard-lane-v1', () => {
  it('builds a deterministic SHA-256 versioned feature dictionary and rejects duplicates', () => {
    const dictA = buildVersionedFeatureDictionaryV1({
      dictionaryId: 'atlas-obo-core',
      revision: '2026-12-06',
      features: OBO_FEATURES,
    });
    const dictB = buildVersionedFeatureDictionaryV1({
      dictionaryId: 'atlas-obo-core',
      revision: '2026-12-06',
      features: OBO_FEATURES,
    });
    expect(dictA.dictionaryChecksum).toBe(dictB.dictionaryChecksum);
    expect(dictA.bitCount).toBe(8);
    expect(dictA.canonicalAuthority).toBe(false);

    expect(() =>
      buildVersionedFeatureDictionaryV1({
        dictionaryId: 'atlas-obo-core',
        revision: '2026-12-06',
        features: ['ATLASPLAT:cuda', 'ATLASPLAT:cuda'],
      }),
    ).toThrow(/DUPLICATE_FEATURE/);
  });

  it('matches exact CPU set-based Jaccard and Hamming oracle values (60% Jaccard, Hamming 2)', () => {
    const dict = buildVersionedFeatureDictionaryV1({
      dictionaryId: 'atlas-obo-core',
      revision: '2026-12-06',
      features: OBO_FEATURES,
    });
    // Query bits: 0, 1, 3, 5 (4 bits); Candidate bits: 0, 2, 3, 5 (4 bits)
    // Intersection = 3 (0,3,5), Union = 5 (0,1,2,3,5) -> Jaccard = 0.6, Hamming = 2
    const q = encodeFeatureMaskToAlignedBitsetV1(dict, [
      OBO_FEATURES[0],
      OBO_FEATURES[1],
      OBO_FEATURES[3],
      OBO_FEATURES[5],
      'ATLASNOPE:zzz',
    ]);
    const c = encodeFeatureMaskToAlignedBitsetV1(dict, [
      OBO_FEATURES[0],
      OBO_FEATURES[2],
      OBO_FEATURES[3],
      OBO_FEATURES[5],
    ]);

    expect(q.unknownFeatures).toEqual(['ATLASNOPE:zzz']);
    expect(hammingDistanceAlignedBitsetV1(q.blob, c.blob)).toBe(2);

    const res = scoreAtlasBitLaneV1({
      laneId: 'ast_obo_bitset_jaccard',
      metric: 'jaccard',
      dictionary: dict,
      queryFeatures: [OBO_FEATURES[0], OBO_FEATURES[1], OBO_FEATURES[3], OBO_FEATURES[5]],
      candidates: [
        { candidateId: 'cand-exact', features: [OBO_FEATURES[0], OBO_FEATURES[1], OBO_FEATURES[3], OBO_FEATURES[5]] },
        { candidateId: 'cand-overlap', blob: c.blob },
        { candidateId: 'cand-disjoint', features: [OBO_FEATURES[7]] },
      ],
      minScore: 0.1,
      topK: 5,
    });

    expect(res.authority).toBe('PROPOSAL_ONLY');
    expect(res.writesPerformed).toBe(false);
    expect(res.hits.map((h) => h.candidateId)).toEqual(['cand-exact', 'cand-overlap']);
    expect(res.hits[0].jaccardSimilarity).toBe(1);
    expect(res.hits[1].jaccardSimilarity).toBe(0.6);
    expect(res.hits[1].jaccardDistance).toBe(0.4);
    expect(res.hits[1].hammingDistance).toBe(2);
    expect(res.hits[1].intersectionCount).toBe(3);
    expect(res.hits[1].unionCount).toBe(5);
  });

  it('supports modular hamming metric parameterized by lane', () => {
    const dict = buildVersionedFeatureDictionaryV1({
      dictionaryId: 'atlas-obo-core',
      revision: '2026-12-06',
      features: OBO_FEATURES,
    });
    const res = scoreAtlasBitLaneV1({
      laneId: 'eg2_binary_hamming',
      metric: 'hamming',
      dictionary: dict,
      queryFeatures: [OBO_FEATURES[3], OBO_FEATURES[5]],
      candidates: [
        { candidateId: 'near', features: [OBO_FEATURES[3], OBO_FEATURES[5], OBO_FEATURES[4]] },
        { candidateId: 'far', features: [OBO_FEATURES[0], OBO_FEATURES[1], OBO_FEATURES[2]] },
      ],
      topK: 2,
    });

    expect(res.laneId).toBe('eg2_binary_hamming');
    expect(res.metric).toBe('hamming');
    expect(res.hits[0].candidateId).toBe('near');
    expect(res.hits[0].hammingDistance).toBe(1);
    expect(res.hits[0].score).toBe(0.875);
  });
});
