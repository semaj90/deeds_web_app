import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRerankWithCrossEncoder } = vi.hoisted(() => ({
  mockRerankWithCrossEncoder: vi.fn(),
}));

const { mockGetRedis } = vi.hoisted(() => ({
  mockGetRedis: vi.fn(),
}));

vi.mock('$lib/server/retrieval/cross-encoder-reranker.js', () => ({
  rerankWithCrossEncoder: mockRerankWithCrossEncoder,
}));

vi.mock('./cross-encoder-reranker.js', () => ({
  rerankWithCrossEncoder: mockRerankWithCrossEncoder,
}));

vi.mock('$lib/server/redis.js', () => ({
  getRedis: mockGetRedis,
}));

import {
  buildCanonicalRerankCacheKey,
  canonicalEnvelopeToRerankCandidate,
  rerankCanonicalFeatureEnvelopes,
  retrievalOrderFallback,
  type CanonicalRerankEnvelope,
} from './canonical-rerank-executor.js';
import {
  XGBOOST_SIDECAR_FEATURES,
  xgboostSidecarFeatureSchemaRevision,
} from '../atlas/classification/xgboost-sidecar-feature-admission-v1.js';

const FEATURE_SCHEMA_REVISION = xgboostSidecarFeatureSchemaRevision();

describe('canonical rerank executor', () => {
  const envelopes: CanonicalRerankEnvelope[] = [
    {
      chunk_id: 'chunk-1',
      packet_key: 'packet-1',
      feature_id: 'feature-1',
      source_ref: 'src/lib/example.ts',
      relative_path: 'src/lib/example.ts',
      content: 'example content',
      retrieved_rank: 4,
      dense: {
        name: 'dense',
        score: 0.92,
        qdrant_point_id: 'q-1',
        metric: 'cosine',
        confidence: 0.9,
      },
      lexical: {
        name: 'lexical',
        score: 0.83,
        matched_terms: ['example'],
        query_coverage: 0.5,
        confidence: 0.8,
      },
      authority: {
        name: 'authority',
        score: 0.72,
        page_rank: 0.41,
        confidence: 0.7,
      },
    },
    {
      chunk_id: 'chunk-2',
      packet_key: 'packet-2',
      feature_id: 'feature-2',
      source_ref: 'src/lib/other.ts',
      relative_path: 'src/lib/other.ts',
      content: 'other content',
      retrieved_rank: 5,
      dense: {
        name: 'dense',
        score: 0.72,
        qdrant_point_id: 'q-2',
        metric: 'cosine',
        confidence: 0.7,
      },
    },
  ];

  beforeEach(() => {
    mockRerankWithCrossEncoder.mockReset();
    mockGetRedis.mockReset();
    vi.unstubAllGlobals();
    // Existing cross-encoder contract tests explicitly exercise the transitional
    // lane. Production/default behavior is covered by the opt-in guard test.
    process.env.MIXEDBREAD_RERANK_MODE = 'active';
  });

  it('keeps the transitional Mixedbread lane disabled by default', async () => {
    delete process.env.MIXEDBREAD_RERANK_MODE;
    const get = vi.fn().mockResolvedValue(null);
    const setex = vi.fn().mockResolvedValue('OK');
    const del = vi.fn().mockResolvedValue(1);
    mockGetRedis.mockReturnValue({ get, setex, del });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('xgboost unavailable')));

    const result = await rerankCanonicalFeatureEnvelopes('query', envelopes, {
      cachePolicy: 'disabled',
    });

    expect(mockRerankWithCrossEncoder).not.toHaveBeenCalled();
    expect(result.provenance.crossEncoderAttempted).toBe(false);
    expect(result.provenance.crossEncoderUsed).toBe(false);
    expect(result.provenance.modelVersion).toBe('deterministic-local-fallback-v1');
    expect(result.results.every((row) => row.model_version !== 'mixedbread-ai/mxbai-rerank-base-v2')).toBe(true);
  });

  it('retains both proven siblings under their shared packet key', async () => {
    delete process.env.MIXEDBREAD_RERANK_MODE;
    const siblings = envelopes.map((envelope, index) => ({
      ...envelope,
      packet_key: 'shared-packet',
      canonical_chunk_id: `fullrepo:src/lib/example.ts:${index}`,
      source_ref: 'src/lib/example.ts',
      source_revision: `sha256:${'a'.repeat(64)}`,
      workspace_revision: `sha256:${'b'.repeat(64)}`,
    }));

    const result = await rerankCanonicalFeatureEnvelopes('query', siblings, { cachePolicy: 'disabled', topK: 2 });

    expect(result.results.map(row => row.packet_key)).toEqual(['shared-packet', 'shared-packet']);
    expect(result.results.map(row => row.canonical_chunk_id)).toEqual(siblings.map(row => row.canonical_chunk_id));
    expect(result.results.map(row => row.rank_after)).toEqual([1, 2]);
  });

  it('hydrates the canonical envelope spine and writes a cache entry on miss', async () => {
    const get = vi.fn().mockResolvedValue(null);
    const setex = vi.fn().mockResolvedValue('OK');
    const del = vi.fn().mockResolvedValue(1);
    mockGetRedis.mockReturnValue({ get, setex, del });

    mockRerankWithCrossEncoder.mockResolvedValue({
      results: [
        {
          doc: { documentId: 'packet-1' },
          rerankScore: 0.94,
          cached: false,
        },
        {
          doc: { documentId: 'packet-2' },
          rerankScore: 0.81,
          cached: false,
        },
      ],
      stats: {
        l0Hit: false,
        l1Hits: 0,
        l1Misses: 2,
        freshScored: 2,
      },
    });

    const candidate = canonicalEnvelopeToRerankCandidate(envelopes[0]);
    expect(candidate.packetKey).toBe('packet-1');
    expect(candidate.sourceRef).toBe('src/lib/example.ts');
    expect(candidate.content).toBe('example content');
    expect(candidate.retrievedRank).toBe(4);

    const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', [...envelopes], {
      authScope: 'scope-a',
      rendererVersion: 'renderer-v1',
      maxLength: 256,
      topK: 20,
    });

    expect(mockRerankWithCrossEncoder).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(setex).toHaveBeenCalledTimes(1);
    expect(ranked.provenance.cacheStatus).toBe('miss');
    expect(ranked.provenance.crossEncoderAttempted).toBe(true);
    expect(ranked.provenance.crossEncoderUsed).toBe(true);
    expect(ranked.provenance.fallbackUsed).toBe(false);
    expect(ranked.results).toHaveLength(2);
    expect(ranked.results[0]?.packet_key).toBe('packet-1');
    expect(ranked.results[0]?.cross_encoder_score).toBeCloseTo(0.94, 2);
    expect(ranked.results[0]?.rank_after).toBe(1);
    expect(ranked.results[0]?.model_version).toBe('mixedbread-ai/mxbai-rerank-base-v2');
    expect(ranked.results[1]?.packet_key).toBe('packet-2');
    expect(ranked.results[1]?.rank_after).toBe(2);
  });

  it('refuses partial cross-encoder results and falls back without inventing scores', async () => {
    const input = [...envelopes];
    mockGetRedis.mockReturnValue({
      get: vi.fn().mockResolvedValue(null),
      setex: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
    });
    mockRerankWithCrossEncoder.mockResolvedValue({
      results: [{
        doc: { documentId: input[0]!.packet_key },
        rerankScore: 0.91,
        cached: false,
      }],
      stats: {},
    });

    const output = await rerankCanonicalFeatureEnvelopes('partial rerank', input, {
      cachePolicy: 'disabled',
    });

    expect(output.results).toHaveLength(input.length);
    expect(output.results.map((row) => row.packet_key)).toEqual(input.map((row) => row.packet_key));
    expect(output.provenance.crossEncoderUsed).toBe(false);
    expect(output.provenance.fallbackUsed).toBe(true);
    expect(output.provenance.fallbackReason).toBe('xgboost_feature_snapshot_unavailable');
    expect(output.results.every((row) => row.cross_encoder_score === undefined)).toBe(true);
  });

  it('does not synthesize a retrieval score when a candidate has no dense or lexical score', async () => {
    const input = [...envelopes];
    input[1] = { ...input[1]!, dense: undefined, lexical: undefined };
    mockGetRedis.mockReturnValue({
      get: vi.fn().mockResolvedValue(null),
      setex: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
    });

    const output = await rerankCanonicalFeatureEnvelopes('missing retrieval score', input, {
      cachePolicy: 'disabled',
    });

    expect(mockRerankWithCrossEncoder).not.toHaveBeenCalled();
    expect(output.results).toHaveLength(input.length);
    expect(output.results.map((row) => row.packet_key)).toEqual(input.map((row) => row.packet_key));
    expect(output.provenance.crossEncoderUsed).toBe(false);
    expect(output.provenance.fallbackUsed).toBe(true);
    expect(output.provenance.fallbackReason).toBe('xgboost_feature_snapshot_unavailable');
  });

  it('routes the fast tier through the configured Mixedbread model without changing the canonical executor owner', async () => {
    const get = vi.fn().mockResolvedValue(null);
    const setex = vi.fn().mockResolvedValue('OK');
    const del = vi.fn().mockResolvedValue(1);
    mockGetRedis.mockReturnValue({ get, setex, del });

    mockRerankWithCrossEncoder.mockResolvedValue({
      results: [
        {
          doc: { documentId: 'packet-1' },
          rerankScore: 0.77,
          cached: false,
        },
        {
          doc: { documentId: 'packet-2' },
          rerankScore: 0.66,
          cached: false,
        },
      ],
      stats: {
        l0Hit: false,
        l1Hits: 0,
        l1Misses: 2,
        freshScored: 2,
      },
    });

    const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', [...envelopes], {
      authScope: 'scope-a',
      rendererVersion: 'renderer-v1',
      maxLength: 256,
      topK: 20,
      rerankTier: 'fast',
    });

    expect(mockRerankWithCrossEncoder).toHaveBeenCalledTimes(1);
    expect(mockRerankWithCrossEncoder).toHaveBeenCalledWith(
      'find canonical rerank',
      expect.any(Array),
      expect.objectContaining({
        noFallback: true,
        rerankTier: 'fast',
        modelVersion: 'mixedbread-ai/mxbai-rerank-base-v2',
      }),
    );
    expect(ranked.provenance.modelVersion).toBe('mixedbread-ai/mxbai-rerank-base-v2');
    expect(ranked.results[0]?.packet_key).toBe('packet-1');
    expect(ranked.results[0]?.model_version).toBe('mixedbread-ai/mxbai-rerank-base-v2');
  });

  it('returns a cached canonical rerank response without recomputing', async () => {
    const cachedPayload = {
      schemaVersion: 2,
      modelVersion: 'mixedbread-ai/mxbai-rerank-base-v2',
      rendererVersion: 'renderer-v1',
      authScope: 'scope-a',
      maxLength: 256,
      topK: 20,
      queryHash: 'query-hash',
      candidateHash: 'candidate-hash',
      createdAt: new Date().toISOString(),
      results: [
        {
          packetKey: 'packet-1',
          score: 0.94,
          crossEncoderScore: 0.72,
          outputRank: 1,
        },
        {
          packetKey: 'packet-2',
          score: 0.81,
          crossEncoderScore: 0.61,
          outputRank: 2,
        },
      ],
    };
    const get = vi.fn().mockResolvedValue(JSON.stringify(cachedPayload));
    const setex = vi.fn().mockResolvedValue('OK');
    const del = vi.fn().mockResolvedValue(1);
    mockGetRedis.mockReturnValue({ get, setex, del });

    const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', [...envelopes], {
      authScope: 'scope-a',
      rendererVersion: 'renderer-v1',
      maxLength: 256,
      topK: 20,
    });

    expect(mockRerankWithCrossEncoder).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
    expect(setex).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
    expect(ranked.provenance.cacheStatus).toBe('hit');
    expect(ranked.provenance.crossEncoderAttempted).toBe(false);
    expect(ranked.provenance.fallbackUsed).toBe(false);
    expect(ranked.results[0]?.packet_key).toBe('packet-1');
    expect(ranked.results[0]?.cross_encoder_score).toBe(0.72);
    expect(ranked.results[0]?.blended_score).toBe(0.94);
    expect(ranked.results[0]?.rank_after).toBe(1);
  });

  it('deletes an invalid cache payload and recomputes', async () => {
    const get = vi.fn().mockResolvedValue(JSON.stringify({
      schemaVersion: 1,
      modelVersion: 'mixedbread-ai/mxbai-rerank-base-v2',
      rendererVersion: 'renderer-v1',
      authScope: 'scope-a',
      maxLength: 256,
      topK: 20,
      queryHash: 'query-hash',
      candidateHash: 'candidate-hash',
      createdAt: new Date().toISOString(),
      results: [
        {
          packetKey: 'packet-1',
          score: 0.94,
          outputRank: 1,
        },
        {
          packetKey: 'packet-9',
          score: 0.51,
          outputRank: 2,
        },
      ],
    }));
    const setex = vi.fn().mockResolvedValue('OK');
    const del = vi.fn().mockResolvedValue(1);
    mockGetRedis.mockReturnValue({ get, setex, del });

    mockRerankWithCrossEncoder.mockResolvedValue({
      results: [
        {
          doc: { documentId: 'packet-1' },
          rerankScore: 0.94,
          cached: false,
        },
        {
          doc: { documentId: 'packet-2' },
          rerankScore: 0.81,
          cached: false,
        },
      ],
      stats: {
        l0Hit: false,
        l1Hits: 0,
        l1Misses: 2,
        freshScored: 2,
      },
    });

    const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', [...envelopes], {
      authScope: 'scope-a',
      rendererVersion: 'renderer-v1',
      maxLength: 256,
      topK: 20,
    });

    expect(del).toHaveBeenCalledTimes(1);
    expect(mockRerankWithCrossEncoder).toHaveBeenCalledTimes(1);
    expect(ranked.provenance.cacheStatus).toBe('miss');
    expect(ranked.results[0]?.packet_key).toBe('packet-1');
  });

  it('treats candidate mismatch as cache rejection and rewrites the entry', async () => {
    const get = vi.fn().mockResolvedValue(JSON.stringify({
      schemaVersion: 1,
      modelVersion: 'mixedbread-ai/mxbai-rerank-base-v2',
      rendererVersion: 'renderer-v1',
      authScope: 'scope-a',
      maxLength: 256,
      topK: 20,
      queryHash: 'query-hash',
      candidateHash: 'candidate-hash',
      createdAt: new Date().toISOString(),
      results: [
        {
          packetKey: 'packet-9',
          score: 0.94,
          outputRank: 1,
        },
      ],
    }));
    const setex = vi.fn().mockResolvedValue('OK');
    const del = vi.fn().mockResolvedValue(1);
    mockGetRedis.mockReturnValue({ get, setex, del });

    mockRerankWithCrossEncoder.mockResolvedValue({
      results: [
        {
          doc: { documentId: 'packet-1' },
          rerankScore: 0.94,
          cached: false,
        },
        {
          doc: { documentId: 'packet-2' },
          rerankScore: 0.81,
          cached: false,
        },
      ],
      stats: {
        l0Hit: false,
        l1Hits: 0,
        l1Misses: 2,
        freshScored: 2,
      },
    });

    const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', [...envelopes], {
      authScope: 'scope-a',
      rendererVersion: 'renderer-v1',
      maxLength: 256,
      topK: 20,
    });

    expect(del).toHaveBeenCalledTimes(1);
    expect(mockRerankWithCrossEncoder).toHaveBeenCalledTimes(1);
    expect(setex).toHaveBeenCalledTimes(1);
    expect(ranked.provenance.cacheStatus).toBe('miss');
  });

  it('invalidates cache keys when model, order, or auth scope changes', () => {
    const base = {
      query: 'find canonical rerank',
      candidates: [
        { packetKey: 'packet-1', contentHash: 'content-a' },
        { packetKey: 'packet-2', contentHash: 'content-b' },
      ],
      modelVersion: 'mixedbread-ai/mxbai-rerank-base-v2',
      rendererVersion: 'renderer-v1',
      authScope: 'scope-a',
      maxLength: 256,
      topK: 20,
    };

    const same = buildCanonicalRerankCacheKey(base);
    const differentModel = buildCanonicalRerankCacheKey({ ...base, modelVersion: 'mixedbread-ai/mxbai-rerank-large-v2' });
    const differentOrder = buildCanonicalRerankCacheKey({
      ...base,
      candidates: [...base.candidates].reverse(),
    });
    const differentScope = buildCanonicalRerankCacheKey({ ...base, authScope: 'scope-b' });

    expect(same).not.toEqual(differentModel);
    expect(same).not.toEqual(differentOrder);
    expect(same).not.toEqual(differentScope);
  });

  it('binds the actual candidate scores, source revision and scoring configuration to the cache key', async () => {
    mockRerankWithCrossEncoder.mockRejectedValue(new Error('offline'));
    const opts = { cachePolicy: 'disabled' as const, rerankTier: 'fast' as const };
    const baseline = await rerankCanonicalFeatureEnvelopes('q', envelopes, opts);
    const changedScore = await rerankCanonicalFeatureEnvelopes('q', [
      { ...envelopes[0], dense: { ...envelopes[0].dense!, score: 0.1 } }, envelopes[1],
    ], opts);
    const changedRevision = await rerankCanonicalFeatureEnvelopes('q', [
      { ...envelopes[0], source_revision: 'revision-2' }, envelopes[1],
    ], opts);
    const changedTier = await rerankCanonicalFeatureEnvelopes('q', envelopes, { ...opts, rerankTier: 'deep' });
    expect(baseline.provenance.cacheKey).not.toBe(changedScore.provenance.cacheKey);
    expect(baseline.provenance.cacheKey).not.toBe(changedRevision.provenance.cacheKey);
    expect(baseline.provenance.cacheKey).not.toBe(changedTier.provenance.cacheKey);
  });

  it('refuses learned scoring without an admitted snapshot in active mode', async () => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    process.env.XGBOOST_RERANK_MODE = 'active';
    try {
      const get = vi.fn().mockResolvedValue(null);
      const setex = vi.fn().mockResolvedValue('OK');
      const del = vi.fn().mockResolvedValue(1);
      mockGetRedis.mockReturnValue({ get, setex, del });

      mockRerankWithCrossEncoder.mockRejectedValue(new Error('crossencoder unavailable'));
      let scoredRows: Array<Record<string, number>> = [];

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              status: 'ok',
              model_loaded: true,
              modelType: 'xgboost',
              modelRevision: 'xgboost-sidecar',
              featureSchemaRevision: FEATURE_SCHEMA_REVISION,
              features: [...XGBOOST_SIDECAR_FEATURES],
              objective: 'reg:squarederror',
              scoreSemantics: 'REGRESSION_SCORE',
              calibrated: false,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/score')) {
          scoredRows = JSON.parse(String(init?.body)).rows;
          return new Response(
            JSON.stringify({ rawScores: [0.88, 0.64], modelType: 'xgboost', modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION, calibrated: false }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const candidates = [...envelopes];
      candidates[1] = { ...candidates[1]!, authority: { name: 'authority', score: 0.72 } };
      candidates[0] = { ...candidates[0]!, page_rank_score: 0.41 };
      const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', candidates, {
        authScope: 'scope-a',
        rendererVersion: 'renderer-v1',
        maxLength: 256,
        topK: 20,
      });

      expect(mockRerankWithCrossEncoder).toHaveBeenCalledTimes(1);
      expect(ranked.provenance.crossEncoderAttempted).toBe(true);
      expect(ranked.provenance.crossEncoderUsed).toBe(false);
      expect(ranked.provenance.fallbackUsed).toBe(true);
      expect(ranked.provenance.fallbackReason).toBe('xgboost_feature_snapshot_unavailable');
      expect(scoredRows).toEqual([]);
      expect(ranked.results[0]?.model_version).not.toBe('xgboost-sidecar');
      expect((ranked.results[0] as any).cross_encoder_score).toBeUndefined();
      expect(setex).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });

  it('does not contact a sidecar without an admitted feature snapshot', async () => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    process.env.XGBOOST_RERANK_MODE = 'active';
    try {
      mockGetRedis.mockReturnValue({ get: vi.fn().mockResolvedValue(null), setex: vi.fn(), del: vi.fn() });
      mockRerankWithCrossEncoder.mockRejectedValue(new Error('crossencoder unavailable'));
      const requestedUrls: string[] = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({
          status: 'ok', model_loaded: true, modelType: 'xgboost',
          modelRevision: 'xgboost-sidecar', featureSchemaRevision: 'features:v1',
        }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const ranked = await rerankCanonicalFeatureEnvelopes('schema mismatch', [...envelopes], {
        cachePolicy: 'disabled',
      });

      expect(requestedUrls.some((url) => url.endsWith('/score'))).toBe(false);
      expect(ranked.results[0]?.model_version).not.toBe('xgboost-sidecar');
      expect(ranked.provenance.fallbackUsed).toBe(true);
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });

  it('does not rely on sidecar schema claims without an admitted feature snapshot', async () => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    process.env.XGBOOST_RERANK_MODE = 'active';
    try {
      mockGetRedis.mockReturnValue({ get: vi.fn().mockResolvedValue(null), setex: vi.fn(), del: vi.fn() });
      mockRerankWithCrossEncoder.mockRejectedValue(new Error('crossencoder unavailable'));
      const requestedUrls: string[] = [];
      const mismatchedFeatures = [...XGBOOST_SIDECAR_FEATURES];
      [mismatchedFeatures[0], mismatchedFeatures[1]] = [mismatchedFeatures[1]!, mismatchedFeatures[0]!];
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({
          status: 'ok', model_loaded: true, modelType: 'xgboost',
          modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION,
          features: mismatchedFeatures,
        }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const ranked = await rerankCanonicalFeatureEnvelopes('feature names mismatch', [...envelopes], {
        cachePolicy: 'disabled',
      });

      expect(requestedUrls.some((url) => url.endsWith('/score'))).toBe(false);
      expect(ranked.results[0]?.model_version).not.toBe('xgboost-sidecar');
      expect(ranked.provenance.fallbackUsed).toBe(true);
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });

  it.each([
    ['missing score feature-schema revision', { modelRevision: 'xgboost-sidecar' }],
    ['changed score feature-schema revision', { modelRevision: 'xgboost-sidecar', featureSchemaRevision: 'features:v1' }],
    ['changed score model revision', { modelRevision: 'xgboost-sidecar-next', featureSchemaRevision: FEATURE_SCHEMA_REVISION }],
  ])('does not request score response with %s before admission', async (_label, scoreIdentity) => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    process.env.XGBOOST_RERANK_MODE = 'active';
    try {
      mockGetRedis.mockReturnValue({ get: vi.fn().mockResolvedValue(null), setex: vi.fn(), del: vi.fn() });
      mockRerankWithCrossEncoder.mockRejectedValue(new Error('crossencoder unavailable'));
      const requestedUrls: string[] = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({
            status: 'ok', model_loaded: true, modelType: 'xgboost',
            modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION,
            features: [...XGBOOST_SIDECAR_FEATURES],
          }), { status: 200 });
        }
        return new Response(JSON.stringify({ rawScores: [0.9, 0.8], ...scoreIdentity }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const ranked = await rerankCanonicalFeatureEnvelopes('score identity mismatch', [...envelopes], {
        cachePolicy: 'disabled',
      });

      expect(requestedUrls.some((url) => url.endsWith('/score'))).toBe(false);
      expect(ranked.results[0]?.model_version).not.toBe('xgboost-sidecar');
      expect(ranked.provenance.fallbackUsed).toBe(true);
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });

  it('refuses shadow scoring and receipt writes without an admitted snapshot', async () => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    delete process.env.XGBOOST_RERANK_MODE; // exercise the real default
    try {
      const get = vi.fn().mockResolvedValue(null);
      const setex = vi.fn().mockResolvedValue('OK');
      const del = vi.fn().mockResolvedValue(1);
      const xadd = vi.fn().mockResolvedValue('1-0');
      mockGetRedis.mockReturnValue({ get, setex, del, xadd });

      mockRerankWithCrossEncoder.mockRejectedValue(new Error('crossencoder unavailable'));

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ status: 'ok', model_loaded: true, modelType: 'xgboost', modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION, features: [...XGBOOST_SIDECAR_FEATURES] }),
            { status: 200 },
          );
        }
        if (url.endsWith('/score')) {
          return new Response(JSON.stringify({ rawScores: [0.88, 0.64], modelType: 'xgboost', modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const ranked = await rerankCanonicalFeatureEnvelopes('find canonical rerank', [...envelopes], {
        authScope: 'scope-a',
        rendererVersion: 'renderer-v1',
        maxLength: 256,
        topK: 20,
        cachePolicy: 'disabled',
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(xadd).not.toHaveBeenCalled();
      expect(ranked.results[0]?.model_version).not.toBe('xgboost-sidecar');
      expect(ranked.provenance.fallbackUsed).toBe(true);

      xadd.mockClear();
      await rerankCanonicalFeatureEnvelopes('read-only shadow evaluation', [...envelopes], {
        authScope: 'scope-a',
        rendererVersion: 'renderer-v1',
        maxLength: 256,
        topK: 20,
        cachePolicy: 'disabled',
        shadowReceiptPolicy: 'disabled',
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(xadd).not.toHaveBeenCalled();
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });
});

describe('rerank fail-open contract (Session 188)', () => {
  const makeEnvelopes = (count: number): CanonicalRerankEnvelope[] =>
    Array.from({ length: count }, (_, index) => ({
      chunk_id: `chunk-${index + 1}`,
      packet_key: `packet-${index + 1}`,
      feature_id: `feature-${index + 1}`,
      source_ref: `src/lib/mod-${index + 1}.ts`,
      relative_path: `src/lib/mod-${index + 1}.ts`,
      content: `content for module ${index + 1}`,
      retrieved_rank: index + 1,
      dense: {
        name: 'dense' as const,
        score: 0.9 - index * 0.01,
        qdrant_point_id: `q-${index + 1}`,
        metric: 'cosine' as const,
        confidence: 0.8,
      },
    }));

  beforeEach(() => {
    mockRerankWithCrossEncoder.mockReset();
    mockGetRedis.mockReset();
    vi.unstubAllGlobals();
    mockGetRedis.mockReturnValue({
      get: vi.fn().mockResolvedValue(null),
      setex: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
    });
    // XGBoost sidecar unavailable in every test here
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
  });

  it('never converts non-empty retrieval into an empty result (both rerankers unavailable)', async () => {
    const input = makeEnvelopes(33);
    mockRerankWithCrossEncoder.mockRejectedValue(new Error('unavailable'));

    const output = await rerankCanonicalFeatureEnvelopes('test', input, {
      cachePolicy: 'disabled',
    });

    expect(output.results).toHaveLength(33);
    expect(output.results.every((row) => typeof row.rank_after === 'number')).toBe(true);
    expect(output.provenance.crossEncoderUsed).toBe(false);
    expect(output.provenance.fallbackUsed).toBe(true);
  });

  it('cross-encoder returning zero scored documents still yields the full ranked set', async () => {
    const input = makeEnvelopes(33);
    mockRerankWithCrossEncoder.mockResolvedValue({ results: [], stats: {} });

    const output = await rerankCanonicalFeatureEnvelopes('test', input, {
      cachePolicy: 'disabled',
    });

    expect(output.results).toHaveLength(33);
    expect(output.results.every((row) => typeof row.rank_after === 'number')).toBe(true);
  });

  it('preserves all candidate identities during reranking (topK does not truncate)', async () => {
    const input = makeEnvelopes(33);
    mockRerankWithCrossEncoder.mockResolvedValue({
      results: input.map((env, index) => ({
        doc: { documentId: env.packet_key },
        rerankScore: 0.9 - index * 0.01,
        cached: false,
      })),
      stats: {},
    });

    const output = await rerankCanonicalFeatureEnvelopes('test', input, {
      cachePolicy: 'disabled',
      topK: 3,
    });

    expect(new Set(output.results.map((row) => row.packet_key))).toEqual(
      new Set(input.map((row) => row.packet_key)),
    );
  });

  it('rejects duplicate reranker identities and survives via fallback', async () => {
    // Two envelopes with the same packet_key create duplicate identities in
    // the cross-encoder output → CROSS_ENCODER_INVALID_IDENTITY → fallback.
    const input = makeEnvelopes(2).map((env) => ({ ...env, packet_key: 'dup', feature_id: undefined }));
    mockRerankWithCrossEncoder.mockResolvedValue({
      results: [{ doc: { documentId: 'dup' }, rerankScore: 0.9, cached: false }],
      stats: {},
    });

    const output = await rerankCanonicalFeatureEnvelopes('test', input, {
      cachePolicy: 'disabled',
    });

    expect(output.results).toHaveLength(2);
    expect(output.provenance.crossEncoderUsed).toBe(false);
    expect(output.provenance.fallbackUsed).toBe(true);
  });

  it('fallback scores are finite and identities unchanged', async () => {
    const input = makeEnvelopes(10);
    mockRerankWithCrossEncoder.mockRejectedValue(new Error('unavailable'));

    const output = await rerankCanonicalFeatureEnvelopes('test', input, {
      cachePolicy: 'disabled',
    });

    expect(output.results).toHaveLength(10);
    for (const row of output.results) {
      expect(Number.isFinite(row.blended_score)).toBe(true);
      expect(Number.isFinite(row.rank_after)).toBe(true);
    }
    expect(new Set(output.results.map((row) => row.packet_key))).toEqual(
      new Set(input.map((row) => row.packet_key)),
    );
  });

  it('does not label an unavailable cross-encoder score as zero in the retrieval-order fallback', () => {
    const candidate = canonicalEnvelopeToRerankCandidate(makeEnvelopes(1)[0]!, 0, 1024);
    const fallback = retrievalOrderFallback([candidate], 'reranker_unavailable');

    expect(fallback.ranked[0]?.scoreMethod).toBe('RETRIEVAL_ORDER_FALLBACK');
    expect(fallback.ranked[0]?.crossEncoderScore).toBeUndefined();
    expect(fallback.ranked[0]?.rankAfter).toBe(1);
  });

  it('preserves candidates with missing content without fabricating learned features', async () => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    process.env.XGBOOST_RERANK_MODE = 'active';
    try {
      const input = makeEnvelopes(5).map((env) => ({ ...env, content: undefined }));
      mockRerankWithCrossEncoder.mockRejectedValue(new Error('unavailable'));
      vi.stubGlobal('fetch', vi.fn().mockImplementation(async (rawInput: any) => {
        const url = String(rawInput);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ status: 'ok', model_loaded: true, modelType: 'xgboost', modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION, features: [...XGBOOST_SIDECAR_FEATURES] }),
            { status: 200 },
          );
        }
        if (url.endsWith('/score')) {
          return new Response(
            JSON.stringify({ rawScores: [0.9, 0.8, 0.7, 0.6, 0.5], modelType: 'xgboost', modelRevision: 'xgboost-sidecar', featureSchemaRevision: FEATURE_SCHEMA_REVISION }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      }));

      const output = await rerankCanonicalFeatureEnvelopes('test', input, {
        cachePolicy: 'disabled',
      });

      expect(output.results).toHaveLength(5);
      expect(output.provenance.fallbackUsed).toBe(true);
      expect(output.provenance.modelVersion).not.toBe('xgboost-sidecar');
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });

  it('threads policy provenance through the empty-input fast path', async () => {
    const output = await rerankCanonicalFeatureEnvelopes('test', [], {
      policyDecision: {
        revision: 'parent-atlas.policy-decision.v1',
        action: 'INSPECT_SOURCE',
        model: 'NO_LLM',
        budget: 'SMALL',
        maxParallelToolCalls: 3,
        rankedActions: [{ action: 'INSPECT_SOURCE', score: 1 }],
        stateHint: 'UNDERSTAND',
      },
      executionBudget: {
        tier: 'SMALL',
        maxParallelToolCalls: 3,
        maxActiveLanes: 3,
        maxInitialCandidates: 80,
        maxGraphSeeds: 8,
        maxGraphDepth: 1,
        maxGraphNodes: 40,
        maxFastRerankCandidates: 24,
        maxDeepRerankCandidates: 0,
        maxContextTokens: 3000,
        maxGpuBytes: 0,
        maxPinnedHostBytes: 0,
        maxLatencyMs: 1500,
      },
    });

    expect(output.provenance.policyAction).toBe('INSPECT_SOURCE');
    expect(output.provenance.policyBudget).toBe('SMALL');
    expect(output.provenance.policyStateHint).toBe('UNDERSTAND');
  });

  it('forwards explicit qualified options.scoreRows to learned reranker fallback in active mode', async () => {
    const previousMode = process.env.XGBOOST_RERANK_MODE;
    process.env.XGBOOST_RERANK_MODE = 'active';
    try {
      const input = makeEnvelopes(4);
      mockGetRedis.mockReturnValue({ get: vi.fn().mockResolvedValue(null), setex: vi.fn(), del: vi.fn() });
      mockRerankWithCrossEncoder.mockRejectedValue(new Error('crossencoder unavailable'));
      const scoreRows = input.map((_, idx) => {
        const row = {} as Record<(typeof XGBOOST_SIDECAR_FEATURES)[number], number>;
        for (const f of XGBOOST_SIDECAR_FEATURES) row[f] = idx === input.length - 1 ? 0.99 : 0.1;
        return row;
      });
      const requestedUrls: string[] = [];
      const fetchMock = vi.fn(async (inputUrl: RequestInfo | URL) => {
        const url = String(inputUrl);
        requestedUrls.push(url);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({
            status: 'ok',
            model_loaded: true,
            modelType: 'xgboost',
            modelRevision: 'xgboost-sidecar',
            featureSchemaRevision: FEATURE_SCHEMA_REVISION,
            features: [...XGBOOST_SIDECAR_FEATURES],
            objective: 'binary:logistic',
            scoreSemantics: 'BINARY_PROBABILITY_UNCALIBRATED',
            calibrated: false,
          }), { status: 200 });
        }
        return new Response(JSON.stringify({
          modelVersion: 'xgboost-sidecar',
          modelRevision: 'xgboost-sidecar',
          featureSchemaRevision: FEATURE_SCHEMA_REVISION,
          scoreSemantics: 'BINARY_PROBABILITY_UNCALIBRATED',
          calibrated: false,
          scores: input.map((_, idx) => (idx === input.length - 1 ? 0.99 : 0.1)),
        }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const output = await rerankCanonicalFeatureEnvelopes('qualified scoreRows', input, {
        cachePolicy: 'disabled',
        scoreRows,
      });

      expect(requestedUrls.some((u) => u.endsWith('/score'))).toBe(true);
      expect(output.provenance.modelVersion).toBe('xgboost-sidecar');
      expect(output.results[0]?.packet_key).toBe(input[input.length - 1]?.packet_key);
      expect(output.results[0]?.learned_reranker_is_probability).toBe(true);
      expect(output.results[0]?.learned_reranker_calibrated).toBe(false);
      expect(output.results[0]?.learned_reranker_score_semantics).toBe('BINARY_PROBABILITY_UNCALIBRATED');
    } finally {
      if (previousMode === undefined) delete process.env.XGBOOST_RERANK_MODE; else process.env.XGBOOST_RERANK_MODE = previousMode;
    }
  });
});
