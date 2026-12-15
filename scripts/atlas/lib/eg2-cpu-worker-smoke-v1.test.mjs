// Run: node --test scripts/atlas/lib/eg2-cpu-worker-smoke-v1.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertEg2CpuWorkerUrlV1,
  runEg2CpuWorkerSmokeV1,
  EG2_CPU_EXPECTED_MODEL_ID_V1,
} from './eg2-cpu-worker-smoke-v1.mjs';

const digest = (char) => char.repeat(64);
const workerSourceSha256 = digest('d');
const vectorNorm = Math.sqrt(Array.from({ length: 768 }, (_, i) => (i + 1) ** 2).reduce((sum, value) => sum + value, 0));
const vector = Array.from({ length: 768 }, (_, i) => (i + 1) / vectorNorm);
const mrl512Norm = Math.sqrt(vector.slice(0, 512).reduce((sum, value) => sum + value * value, 0));
const mrl512 = vector.slice(0, 512).map((value) => value / mrl512Norm);

function health(overrides = {}) {
  return {
    status: 'ok',
    model_id: EG2_CPU_EXPECTED_MODEL_ID_V1,
    native_dim: 768,
    ownership: 'EXPERIMENT',
    provider_mode: 'cpu',
    fallback_to_cpu: false,
    fallback_used: false,
    providers: ['CPUExecutionProvider'],
    dims: [768, 512, 256, 128],
    max_batch: 4,
    max_tokens: 512,
    artifact_manifest_sha256: digest('a'),
    worker_source_sha256: workerSourceSha256,
    tokenizer_sha256: digest('b'),
    instance_id: 'cpu-worker-test-instance',
    ...overrides,
  };
}

function result(overrides = {}) {
  return {
    model_id: EG2_CPU_EXPECTED_MODEL_ID_V1,
    instance_id: 'cpu-worker-test-instance',
    artifact_manifest_sha256: digest('a'),
    worker_source_sha256: workerSourceSha256,
    tokenizer_sha256: digest('b'),
    input_sha256: [digest('c')],
    dims: [768, 512],
    execution_providers: ['CPUExecutionProvider'],
    count: 1,
    embeddings: { '768': [vector], '512': [mrl512] },
    ...overrides,
  };
}

function fakeFetch(healthPayload = health(), embedPayload = result()) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const payload = String(url).endsWith('/health') ? healthPayload : embedPayload;
    return { ok: true, status: 200, json: async () => payload };
  };
  return { fetchImpl, calls };
}

test('limits the CPU challenger smoke to loopback port 8094', () => {
  assert.equal(assertEg2CpuWorkerUrlV1('http://127.0.0.1:8094'), 'http://127.0.0.1:8094');
  assert.throws(() => assertEg2CpuWorkerUrlV1('http://localhost:8094'), /LOOPBACK_8094_REQUIRED/);
  assert.throws(() => assertEg2CpuWorkerUrlV1('http://127.0.0.1:18094'), /LOOPBACK_8094_REQUIRED/);
});

test('posts one synthetic request and returns lineage metadata without the vector', async () => {
  const { fetchImpl, calls } = fakeFetch();
  const receipt = await runEg2CpuWorkerSmokeV1({ fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'http://127.0.0.1:8094/health');
  assert.equal(calls[1].url, 'http://127.0.0.1:8094/embed');
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    texts: ['parent atlas cpu onnx smoke query'],
    dims: [768, 512],
    reject_over_context: true,
    expected_artifact_manifest_sha256: digest('a'),
    expected_worker_source_sha256: workerSourceSha256,
    expected_instance_id: 'cpu-worker-test-instance',
  });
  assert.equal(receipt.provider, 'CPUExecutionProvider');
  assert.equal(receipt.workerSourceSha256, workerSourceSha256);
  assert.deepEqual(receipt.dimensions, [768, 512]);
  assert.ok(Math.abs(receipt.l2Norm - 1) < 1e-6);
  assert.ok(Math.abs(receipt.mrl512L2Norm - 1) < 1e-6);
  assert.ok(receipt.maxMrl512PrefixDelta < 1e-6);
  assert.equal(receipt.writesPerformed, false);
  assert.equal('vector' in receipt, false);
});

test('accepts the worker tokenizer digest in the nested artifacts health shape', async () => {
  const nestedHealth = health();
  delete nestedHealth.tokenizer_sha256;
  nestedHealth.artifacts = { tokenizer_sha256: digest('b') };
  const { fetchImpl, calls } = fakeFetch(nestedHealth);
  const receipt = await runEg2CpuWorkerSmokeV1({ fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 });
  assert.equal(calls.length, 2);
  assert.equal(receipt.tokenizerSha256, digest('b'));
});

test('refuses stale health without artifact lineage before embedding', async () => {
  const { fetchImpl, calls } = fakeFetch(health({ artifact_manifest_sha256: null }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_HEALTH_LINEAGE_MISSING',
  });
  assert.equal(calls.length, 1);
});

test('refuses GPU fallback or a non-CPU execution provider', async () => {
  const fallback = fakeFetch(health({ fallback_used: true }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl: fallback.fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_CPU_CHALLENGER_PROFILE_REQUIRED',
  });
  const provider = fakeFetch(health(), result({ execution_providers: ['CUDAExecutionProvider'] }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl: provider.fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_RESPONSE_LINEAGE_MISMATCH',
  });
});

test('refuses mismatched lineage, malformed vector, or non-normalized output', async () => {
  const mismatch = fakeFetch(health(), result({ instance_id: 'other-instance' }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl: mismatch.fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_RESPONSE_LINEAGE_MISMATCH',
  });
  const badVector = fakeFetch(health(), result({ embeddings: { '768': [[1, 2]] } }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl: badVector.fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_VECTOR_INVALID',
  });
  const unnormalized = fakeFetch(health(), result({ embeddings: { '768': [Array(768).fill(0)] } }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl: unnormalized.fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_VECTOR_NOT_L2_NORMALIZED',
  });
  const badTransform = fakeFetch(health(), result({ embeddings: {
    '768': [vector],
    '512': [Array(512).fill(1 / Math.sqrt(512))],
  } }));
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl: badTransform.fetchImpl, expectedWorkerSourceSha256: workerSourceSha256 }), {
    message: 'EG2_CPU_SMOKE_MRL512_TRANSFORM_MISMATCH',
  });
});

test('refuses a worker whose served source differs from this checkout', async () => {
  const { fetchImpl, calls } = fakeFetch();
  await assert.rejects(runEg2CpuWorkerSmokeV1({ fetchImpl, expectedWorkerSourceSha256: digest('e') }), {
    message: 'EG2_CPU_SMOKE_WORKER_SOURCE_MISMATCH',
  });
  assert.equal(calls.length, 1);
});
