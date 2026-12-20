import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveVerifiedEg2QueryV1, type VerifiedEg2QueryConfigV1 } from './verified-eg2-query-provider-v1.js';

const manifest = 'a25ef6d6cb982b1473105bfd8a0c7d6c4af9d8ff0266ca8a2d40f404fc7984f5';
const model = 'onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx';
const documentModelRevision = 'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd';
const config: VerifiedEg2QueryConfigV1 = {
  environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094', documentModelRevision,
  receiptBytes: readFileSync(resolve(process.cwd(), '../docs/reports/eg2-cpu-query-compat-receipt-v2.json')),
};
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
function worker(overrides: Record<string, unknown> = {}) {
  return vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
    if (String(url).endsWith('/health')) return Response.json({
      status: 'ok', model_id: model, native_dim: 768, artifact_manifest_sha256: manifest,
      provider_mode: 'cpu', providers: ['CPUExecutionProvider'], requested_providers: ['CPUExecutionProvider'],
      fallback_used: false, fallback_to_cpu: false, worker_source_sha256: 'bee4b1060429061ddec88d67629d1eba0788609d6e8ce2ff0edbb461613a2c8a', instance_id: 'instance', max_tokens: 512,
    });
    const body = JSON.parse(String(init?.body));
    return Response.json({
      model_id: model, instance_id: 'instance', artifact_manifest_sha256: manifest, worker_source_sha256: 'bee4b1060429061ddec88d67629d1eba0788609d6e8ce2ff0edbb461613a2c8a',
      input_sha256: [hash(body.texts[0])], count: 1, max_tokens: 512, token_counts: [8], truncated_count: 0,
      truncated_indices: [], execution_providers: ['CPUExecutionProvider'],
      embeddings: { '768': [[1, ...Array(767).fill(0)]] }, ...overrides,
    });
  }) as unknown as typeof fetch;
}
describe('verified EG2 query provider', () => {
  it('does not call the worker for a cancelled request', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = worker();
    expect(await resolveVerifiedEg2QueryV1('query', config, fetcher, controller.signal)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('passes cancellation to the worker and skips embedding after health cancellation', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async (_url: URL | RequestInfo, init?: RequestInit) => {
      controller.abort();
      expect(init?.signal?.aborted).toBe(true);
      return Response.json({ status: 'ok' });
    }) as unknown as typeof fetch;
    expect(await resolveVerifiedEg2QueryV1('query', config, fetcher, controller.signal)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('binds actual formatted input and finite normalized vector to the workstation receipt', async () => {
    const fetcher = worker();
    const result = await resolveVerifiedEg2QueryV1('find symbol', config, fetcher);
    expect(result?.representation).toMatchObject({ modelRevision: documentModelRevision, queryDigest: hash('find symbol'), dimensions: 768 });
    expect(result?.vector).toHaveLength(768);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(vi.mocked(fetcher).mock.calls[1][1]?.body)).texts).toEqual(['task: code retrieval | query: find symbol']);
  });
  it('rejects altered receipts, wrong scope, wrong document revision and remote workers before I/O', async () => {
    const fetcher = worker();
    for (const patch of [{ receiptBytes: Buffer.from('{}') }, { environment: 'production' },
      { documentModelRevision: 'other' }, { workerOrigin: 'http://example.com:8094' }]) {
      expect(await resolveVerifiedEg2QueryV1('query', { ...config, ...patch }, fetcher)).toBeNull();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects changed worker identity, input receipt, truncation and invalid vectors', async () => {
    for (const override of [{ instance_id: 'other' }, { input_sha256: ['a'.repeat(64)] },
      { truncated_count: 1 }, { embeddings: { '768': [[0]] } },
      { embeddings: { '768': [Array(768).fill(0)] } }, { execution_providers: ['CUDAExecutionProvider'] }]) {
      expect(await resolveVerifiedEg2QueryV1('query', config, worker(override))).toBeNull();
    }
  });
});
