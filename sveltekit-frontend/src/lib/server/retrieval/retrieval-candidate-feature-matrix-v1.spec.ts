// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  buildCandidateFeatureMatrix,
  exportCandidateFeatureRowsWithNullMask,
} from './retrieval-candidate-feature-matrix-v1.js';

describe('RetrievalCandidateFeatureMatrixV1 In-Memory Projection', () => {
  it('builds [C, 25] feature matrix and presence mask without recomputing features', () => {
    const candidates = [
      {
        packet_key: 'packet:03e3bacd7a74',
        semantic_similarity_768: 0.92,
        lexical_score: 0.85,
        authority_norm: 0.78,
        // execution_utility (col 18) left undefined
      },
      {
        packet_key: 'packet:41ae4f183768',
        semantic_similarity_768: 0.88,
        execution_utility: 0.95, // col 18 defined
      },
    ];

    const matrix = buildCandidateFeatureMatrix(candidates);

    expect(matrix.candidate_count).toBe(2);
    expect(matrix.feature_count).toBe(25);
    expect(matrix.candidate_packet_keys).toEqual(['packet:03e3bacd7a74', 'packet:41ae4f183768']);

    // Row 0, col 18 (execution_utility) -> missing -> presence_mask = 0
    expect(matrix.presence_mask[0 * 25 + 18]).toBe(0);
    expect(matrix.candidate_features[0 * 25 + 18]).toBe(0.0);

    // Row 1, col 18 (execution_utility) -> present -> presence_mask = 1
    expect(matrix.presence_mask[1 * 25 + 18]).toBe(1);
    expect(matrix.candidate_features[1 * 25 + 18]).toBeCloseTo(0.95, 4);
  });

  it('keeps measured zero distinct from null or absent values', () => {
    const matrix = buildCandidateFeatureMatrix([
      { packet_key: 'packet:zero', semantic_similarity_768: 0, lexical_score: null },
      { packet_key: 'packet:missing' },
    ]);

    expect(matrix.candidate_features[0]).toBe(0);
    expect(matrix.presence_mask[0]).toBe(1);
    expect(matrix.candidate_features[1]).toBe(0);
    expect(matrix.presence_mask[1]).toBe(0);
    expect(matrix.presence_mask[25]).toBe(0);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e100])(
    'rejects non-finite or Float32-overflow feature values (%s)', (value) => {
      expect(() => buildCandidateFeatureMatrix([
        { packet_key: 'packet:invalid', semantic_similarity_768: value },
      ])).toThrow('CANDIDATE_FEATURE_NON_FINITE:0:0');
    },
  );

  it('exports mask=0 entries as null and preserves measured 0.0 for Python/XGBoost', () => {
    const matrix = buildCandidateFeatureMatrix([
      {
        packet_key: 'packet:bridge-1',
        semantic_similarity_768: 0,
        lexical_score: null,
        community_fit: undefined,
        graph_distance: 2,
      },
    ]);
    const names = Array.from({ length: 25 }, (_, i) => `f_${i}`);
    names[0] = 'semantic_similarity_768';
    names[1] = 'lexical_score';
    names[5] = 'community_fit';
    names[19] = 'graph_distance';

    const rows = exportCandidateFeatureRowsWithNullMask(matrix, names);
    expect(rows).toHaveLength(1);
    expect(rows[0].packet_key).toBe('packet:bridge-1');
    expect(rows[0].semantic_similarity_768).toBe(0);
    expect(rows[0].lexical_score).toBeNull();
    expect(rows[0].community_fit).toBeNull();
    expect(rows[0].graph_distance).toBe(2);
  });

  it('rejects feature name length mismatch on export', () => {
    const matrix = buildCandidateFeatureMatrix([{ packet_key: 'packet:bad-names' }]);
    expect(() => exportCandidateFeatureRowsWithNullMask(matrix, ['only_one'])).toThrow(
      'CANDIDATE_FEATURE_NAMES_LEN_MISMATCH:1!=25'
    );
  });
});
