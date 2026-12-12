// Run: node --test scripts/atlas/lib/embedding-eg2-client-v1.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  requestEg2EmbeddingV1,
  EG2_REPRESENTATION_ID_V1,
  EG2_RTX_MODEL_ID_V1,
  EG2_TOOL_MANIFEST_INPUT_RECIPE_V1,
} from './embedding-api-client-v1.mjs';

const okVector = Array.from({ length: 768 }, (_, i) => i / 1000);

function fakeFetch(body, status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fetchImpl, calls };
}

function validWorkerReceipt(prompt) {
  return {
    embeddings: { '768': [okVector] },
    model_id: EG2_RTX_MODEL_ID_V1,
    artifact_manifest_sha256: 'a'.repeat(64),
    tokenizer_sha256: 'c'.repeat(64),
    input_sha256: [createHash('sha256').update(prompt).digest('hex')],
    execution_providers: ['NvTensorRTRTXExecutionProvider'],
    instance_id: 'eg2-rtx-test-instance',
    gpu_lease_id: 'lease-test',
    gpu_lease_generation: 78,
  };
}

test('posts the document prompt to the EG2 worker /embed and returns qualified provenance', async () => {
  const prompt = 'title: rule-x | text: hello';
  const { fetchImpl, calls } = fakeFetch(validWorkerReceipt(prompt));
  const out = await requestEg2EmbeddingV1({ text: '  hello  ', title: 'rule-x', fetchImpl });
  assert.equal(calls[0].url, 'http://127.0.0.1:18094/embed');
  const sent = JSON.parse(calls[0].init.body);
  assert.deepEqual(sent, { texts: ['title: rule-x | text: hello'], dims: [768] });
  assert.equal(out.embedding.length, 768);
  assert.equal(out.provenance.representation_id, EG2_REPRESENTATION_ID_V1);
  assert.equal(out.provenance.model_id, EG2_RTX_MODEL_ID_V1);
  assert.equal(out.provenance.input_recipe_revision, EG2_TOOL_MANIFEST_INPUT_RECIPE_V1);
  assert.equal(out.provenance.gpu_lease_generation, 78);
});

test('never calls Ollama or the legacy /api/embed route', async () => {
  const { fetchImpl, calls } = fakeFetch(validWorkerReceipt('title: untitled | text: x'));
  await requestEg2EmbeddingV1({ text: 'x', fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(/11434|api\/embed/.test(calls[0].url), false);
});

test('fails closed on HTTP error, wrong dimension, or non-finite values', async () => {
  await assert.rejects(requestEg2EmbeddingV1({ text: 'x', fetchImpl: fakeFetch({}, 503).fetchImpl }), {
    message: 'EG2_EMBED_HTTP_503',
  });
  await assert.rejects(
    requestEg2EmbeddingV1({ text: 'x', fetchImpl: fakeFetch({ embeddings: { '768': [[1, 2]] } }).fetchImpl }),
    { message: 'EG2_EMBED_VECTOR_INVALID' },
  );
  const nan = [...okVector];
  nan[0] = Number.NaN;
  await assert.rejects(
    requestEg2EmbeddingV1({ text: 'x', fetchImpl: fakeFetch({ embeddings: { '768': [nan] } }).fetchImpl }),
    { message: 'EG2_EMBED_VECTOR_INVALID' },
  );
});

test('rejects a mismatched model, input digest, provider, or missing GPU lease', async () => {
  const prompt = 'title: untitled | text: x';
  const cases = [
    { model_id: 'embeddinggemma:latest' },
    { input_sha256: ['d'.repeat(64)] },
    { execution_providers: ['CPUExecutionProvider'] },
    { gpu_lease_id: null },
  ];
  for (const override of cases) {
    await assert.rejects(
      requestEg2EmbeddingV1({
        text: 'x',
        fetchImpl: fakeFetch({ ...validWorkerReceipt(prompt), ...override }).fetchImpl,
      }),
      { message: 'EG2_EMBED_EXECUTION_RECEIPT_MISMATCH' },
    );
  }
});

test('rejects empty text before any network call', async () => {
  const { fetchImpl, calls } = fakeFetch({});
  await assert.rejects(requestEg2EmbeddingV1({ text: '   ', fetchImpl }), { message: 'EG2_EMBEDDING_TEXT_REQUIRED' });
  assert.equal(calls.length, 0);
});
