import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createRetrieveTopKInputPortV1 } from './retrieve-topk-input-port-v1.js';

function makeUnitVec(): { vec: number[]; digest: string } {
  const vec = new Array<number>(768).fill(0);
  vec[0] = 1;
  const buf = Buffer.alloc(768 * 4);
  vec.forEach((v, i) => buf.writeFloatLE(v, i * 4));
  return { vec, digest: createHash('sha256').update(buf).digest('hex') };
}

const WS_REV = `sha256:${'a'.repeat(64)}`;
const Q_DIGEST = 'b'.repeat(64);
const { vec: QUERY_VEC, digest: VEC_DIGEST } = makeUnitVec();

function makeArgs(overrides: Record<string, unknown> = {}) {
  return {
    request: { requestId: 'req-1', query: 'find handler', workspaceId: '11111111-1111-4111-8111-111111111111', topK: 3 },
    scope: {
      status: 'AUTHORIZED' as const,
      actorId: 'actor-1',
      workspaceId: '11111111-1111-4111-8111-111111111111',
      workspaceRevision: WS_REV,
      repositoryIds: ['deeds-web-app'],
      allowedSourceRefs: ['src/allowed.ts'],
      authorityRef: 'auth-1',
    },
    queryRepresentation: {
      representationId: 'semantic_768_eg2_trt_rtx_v1' as const,
      modelRevision: 'model-1',
      recipeRevision: 'recipe-1',
      queryDigest: Q_DIGEST,
      vectorDigest: VEC_DIGEST,
      dimensions: 768 as const,
    },
    queryVector: QUERY_VEC,
    expectedQueryVectorSha256: `sha256:${VEC_DIGEST}`,
    ...overrides,
  };
}

const REP_REV = `sha256:${'d'.repeat(64)}`;

function makeRetrieved(overrides: Record<string, unknown> = {}) {
  return {
    representationRevision: REP_REV,
    queryRepresentationBinding: {
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      modelRevision: 'model-1',
      recipeRevision: 'recipe-1',
      queryDigest: Q_DIGEST,
      vectorDigest: VEC_DIGEST,
    },
    ordinalMap: {
      workspaceRevision: WS_REV,
      candidates: [{ candidateOrdinal: 0, canonicalId: 'c1', sourceRef: 'src/allowed.ts', semanticRevision: REP_REV }],
    },
    ...overrides,
  };
}

describe('createRetrieveTopKInputPortV1', () => {
  it('accepts matching query vector, workspace revision, representation, and allowed sourceRefs', async () => {
    const retrieved = makeRetrieved();
    const port = createRetrieveTopKInputPortV1({ executeRetrieval: async () => retrieved as never });
    expect(await port(makeArgs())).toBe(retrieved);
  });

  it('rejects tampered query vector digest before calling executor', async () => {
    const executeRetrieval = vi.fn();
    const port = createRetrieveTopKInputPortV1({ executeRetrieval });
    const badVec = [...QUERY_VEC];
    badVec[1] = 0.5;
    expect(await port(makeArgs({ queryVector: badVec }))).toBeNull();
    expect(executeRetrieval).not.toHaveBeenCalled();
  });

  it('rejects mismatched binding, workspace revision, representation, or unauthorized sourceRef', async () => {
    const port = (r: unknown) => createRetrieveTopKInputPortV1({ executeRetrieval: async () => r as never });
    expect(await port(makeRetrieved({ representationRevision: '' }))(makeArgs())).toBeNull();
    expect(await port(makeRetrieved({ representationRevision: `sha256:${'0'.repeat(64)}` }))(makeArgs())).toBeNull();
    expect(await port(makeRetrieved({ queryRepresentationBinding: null }))(makeArgs())).toBeNull();
    expect(await port(makeRetrieved({
      queryRepresentationBinding: { ...makeRetrieved().queryRepresentationBinding, modelRevision: 'wrong-model' },
    }))(makeArgs())).toBeNull();
    expect(await port(makeRetrieved({
      queryRepresentationBinding: { ...makeRetrieved().queryRepresentationBinding, recipeRevision: 'wrong-recipe' },
    }))(makeArgs())).toBeNull();
    expect(await port(makeRetrieved({
      ordinalMap: { workspaceRevision: `sha256:${'f'.repeat(64)}`, candidates: [{ sourceRef: 'src/allowed.ts', semanticRevision: REP_REV }] },
    }))(makeArgs())).toBeNull();
    expect(await port(makeRetrieved({
      ordinalMap: { workspaceRevision: WS_REV, candidates: [{ sourceRef: 'src/forbidden.ts', semanticRevision: REP_REV }] },
    }))(makeArgs())).toBeNull();
  });

  it('aborts cleanly when signal is already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const executeRetrieval = vi.fn();
    const port = createRetrieveTopKInputPortV1({ executeRetrieval });
    expect(await port(makeArgs({ signal: controller.signal }))).toBeNull();
    expect(executeRetrieval).not.toHaveBeenCalled();
  });
});
