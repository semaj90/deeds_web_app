import { describe, expect, it } from 'vitest';
import { readAceAnalyticsRepresentationV1 } from './analytics-representation-identity-v1.js';

describe('ACE analytics representation identity', () => {
  it('does not infer identity from ordinary projection payload fields', () => {
    expect(readAceAnalyticsRepresentationV1({
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      modelRevision: 'eg2-v1',
      representation_id: 'semantic_768_eg2_trt_rtx_v1',
      model_revision: 'eg2-v1',
    })).toEqual({ representationId: null, modelRevision: null });
  });

  it('keeps unqualified or unknown executor envelopes null', () => {
    expect(readAceAnalyticsRepresentationV1({
      analyticsRepresentationIdentity: {
        qualified: false,
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        modelRevision: 'eg2-v1',
      },
    })).toEqual({ representationId: null, modelRevision: null });
    expect(readAceAnalyticsRepresentationV1({
      analyticsRepresentationIdentity: {
        qualified: true,
        representationId: 'semantic_768_eg2_unregistered',
        modelRevision: 'eg2-v1',
      },
    })).toEqual({ representationId: null, modelRevision: null });
  });

  it('requires the exact EG2 model revision and preserves the qualified identity', () => {
    expect(readAceAnalyticsRepresentationV1({
      analyticsRepresentationIdentity: {
        qualified: true,
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        modelRevision: 'eg2-trt-rtx@sha256:abc',
      },
    })).toEqual({
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      modelRevision: 'eg2-trt-rtx@sha256:abc',
    });
    expect(readAceAnalyticsRepresentationV1({
      analyticsRepresentationIdentity: {
        qualified: true,
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        modelRevision: null,
      },
    })).toEqual({ representationId: null, modelRevision: null });
  });

  it('allows canonical semantic identity without inventing a model revision', () => {
    expect(readAceAnalyticsRepresentationV1({
      analyticsRepresentationIdentity: {
        qualified: true,
        representationId: 'semantic_768',
        modelRevision: null,
      },
    })).toEqual({ representationId: 'semantic_768', modelRevision: null });
  });
});
