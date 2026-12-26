import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ATLAS_RANK_FEATURE_NAMES_V1,
  ATLAS_RANK_FEATURE_DEFINITIONS_V1,
  CANDIDATE_FEATURE_NAMES_25,
  CONTEXTUAL_FEATURE_DEFINITIONS_25_V1,
  CONTEXTUAL_25_TO_RANK_13_V1,
  projectContextual25ToRank13V1,
  atlasRankFeatureSchemaSha256V1,
} from './contextual-25-to-rank-13-v1.js';

const REPO_ROOT = resolve(process.cwd(), '..');

describe('contextual-25-to-rank-13-v1', () => {
  it('pins the canonical Python FourHead schema fingerprint', () => {
    expect(atlasRankFeatureSchemaSha256V1()).toBe('9e8694089dfbfe2b0b7dea2ce07003148f35f24b7a679e85141362e10d2326a3');
  });

  it('defines every canonical feature with its evidence requirement', () => {
    expect(Object.keys(CONTEXTUAL_FEATURE_DEFINITIONS_25_V1)).toEqual([...CANDIDATE_FEATURE_NAMES_25]);
    expect(Object.keys(ATLAS_RANK_FEATURE_DEFINITIONS_V1)).toEqual([...ATLAS_RANK_FEATURE_NAMES_V1]);
    for (const definition of Object.values(ATLAS_RANK_FEATURE_DEFINITIONS_V1)) {
      expect(definition.meaning.length).toBeGreaterThan(0);
      expect(definition.evidence.length).toBeGreaterThan(0);
    }
  });
  it('rejects blank identities and leaves blank evidence unavailable', () => {
    const identity = { canonicalId: 'c1', sourceRevision: 's1', workspaceRevision: 'w1', queryDigest: 'q1' };
    const observation = { ...identity, qualification: 'QUALIFIED', producerRevision: 'p1', evidenceRef: ' ', value: 0.5 };
    expect(() => projectContextual25ToRank13V1({ contextual: Array(25).fill(0.5), identity: { ...identity, queryDigest: ' ' } }))
      .toThrow(/CONTEXTUAL_RANK_IDENTITY_INVALID/);
    const result = projectContextual25ToRank13V1({ contextual: Array(25).fill(0.5), identity,
      observations: { eg2_768_cos: observation, obo_overlap: { ...observation, evidenceRef: 'r1', producerRevision: ' ' } } });
    expect(result.availability.some(Boolean)).toBe(false);
  });
  it('matches both JS audit script and Python FourHead 13D ABI order exactly', () => {
    const jsSrc = readFileSync(
      resolve(REPO_ROOT, 'scripts/atlas/audit-embedding-contextual-mlp-aten-v1.mjs'),
      'utf8',
    );
    const js25Match = jsSrc.match(/export const CANDIDATE_FEATURE_NAMES_25 = \[([\s\S]*?)\];/);
    expect(js25Match).toBeTruthy();
    const js25 = [...js25Match![1]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
    expect([...CANDIDATE_FEATURE_NAMES_25]).toEqual(js25);
    expect(CANDIDATE_FEATURE_NAMES_25[2]).toBe('exact_symbol_match');

    const pySrc = readFileSync(
      resolve(REPO_ROOT, 'python/atlas_graph_runtime/tree_node_ppr_hmm_multihead_ranker_v1.py'),
      'utf8',
    );
    const py13Match = pySrc.match(/ATLAS_RANK_FEATURE_NAMES_V1: tuple\[str, \.\.\.\] = \(([\s\S]*?)\n\)/);
    expect(py13Match).toBeTruthy();
    const py13 = [...py13Match![1]!.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
    expect([...ATLAS_RANK_FEATURE_NAMES_V1]).toEqual(py13);
    expect(CONTEXTUAL_25_TO_RANK_13_V1.map((m) => m.rank)).toEqual(py13);

    expect(CONTEXTUAL_25_TO_RANK_13_V1.map((m) => ({
      rank: m.rank,
      direct: m.direct ?? null,
      proxies: [...(m.proxies ?? [])],
    }))).toEqual([
      { rank: 'eg2_768_cos', direct: 'semantic_similarity_768', proxies: [] },
      { rank: 'eg2_512_cos', direct: null, proxies: [] },
      { rank: 'eg2_256_cos', direct: null, proxies: [] },
      { rank: 'eg2_128_cos', direct: null, proxies: [] },
      { rank: 'bm25_csr_norm', direct: 'lexical_score', proxies: [] },
      { rank: 'byte_ngram_csr_norm', direct: null, proxies: [] },
      { rank: 'obo_overlap', direct: null, proxies: ['concept_fit'] },
      { rank: 'tree_graphsage_cos', direct: null, proxies: [] },
      { rank: 'ppr_score', direct: null, proxies: ['authority_norm', 'graph_distance'] },
      { rank: 'explicit_symbol_hit', direct: 'exact_symbol_match', proxies: [] },
      { rank: 'user_term_weight_norm', direct: null, proxies: [] },
      { rank: 'ast_depth_norm', direct: null, proxies: ['ast_signal'] },
      { rank: 'byte_span_log_norm', direct: null, proxies: [] },
    ]);

    expect(CONTEXTUAL_25_TO_RANK_13_V1.filter((m) => m.direct).length).toBe(3);
    expect(CONTEXTUAL_25_TO_RANK_13_V1.filter((m) => m.proxies).length).toBe(3);
    expect(CONTEXTUAL_25_TO_RANK_13_V1.filter((m) => !m.direct && !m.proxies).length).toBe(7);
  });

  it('projects only independently qualified observations and fails closed on mismatch or invalid values', () => {
    const identity = {
      canonicalId: 'c1',
      sourceRevision: 's1',
      workspaceRevision: 'w1',
      queryDigest: 'q1',
    };
    const obs = {
      ...identity,
      qualification: 'QUALIFIED',
      producerRevision: 'p1',
      evidenceRef: 'receipt:1',
      value: 0.7,
    };
    const result = projectContextual25ToRank13V1({
      contextual: Array<number>(25).fill(0.7),
      identity,
      observations: {
        eg2_768_cos: obs,
        obo_overlap: { ...obs, sourceRevision: 'stale' },
      },
    });
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);
    expect(result.values[0]).toBe(0.7);
    expect(result.values[6]).toBeNull();
    expect(result.availability.filter(Boolean)).toHaveLength(1);
    expect(result.dispositions[6]?.correspondence).toBe('PROXY_ONLY');
    expect(result.dispositions[1]?.correspondence).toBe('MISSING_FROM_CONTEXTUAL');

    expect(() => projectContextual25ToRank13V1({
      contextual: Array<number>(25).fill(0.9),
      identity,
      observations: { eg2_768_cos: obs },
    })).toThrow(/CONTEXTUAL_RANK_DIRECT_VALUE_MISMATCH/);

    expect(() => projectContextual25ToRank13V1({
      contextual: Array<number>(25).fill(0),
      identity,
      observations: { explicit_symbol_hit: { ...obs, value: 0.4 } },
    })).toThrow(/CONTEXTUAL_RANK_VALUE_INVALID/);
  });
});
