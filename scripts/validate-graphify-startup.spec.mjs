import assert from 'node:assert/strict';
import test from 'node:test';
import { validateEg2WorkerReadinessV1 } from './validate-graphify-startup.mjs';

const readyEg2Worker = {
  status: 'ok',
  model_id: 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx',
  native_dim: 768,
  provider_mode: 'trt_rtx',
  requested_providers: ['NvTensorRTRTXExecutionProvider'],
  providers: ['NvTensorRTRTXExecutionProvider'],
  fallback_to_cpu: false,
  fallback_used: false,
  gpu_lease_valid: true,
  gpu_lease_id: 'lease-fixture',
  gpu_lease_generation: 78,
  gpu_execution_proven: false,
  execution_proof_status: 'PROFILE_REQUIRED',
};

test('EG2 worker startup readiness pins model, RTX provider, dimension and a valid lease', () => {
  const result = validateEg2WorkerReadinessV1(readyEg2Worker);
  assert.equal(result.ok, true);
  assert.equal(result.schema.model, readyEg2Worker.model_id);
  assert.equal(result.schema.dim, 768);
  assert.equal(result.schema.gpuLeaseGeneration, 78);
  assert.equal(result.schema.writeAdmission, false);
  assert.equal(result.schema.gpuExecutionProven, false);
  assert.match(result.msg, /inference proof=PROFILE_REQUIRED \(not proven by health\)/);
});

test('EG1, CPU fallback, missing lease and wrong dimensions fail the EG2 readiness gate', () => {
  const badCases = [
    { ...readyEg2Worker, model_id: 'embeddinggemma:latest' },
    { ...readyEg2Worker, provider_mode: 'cpu', providers: ['CPUExecutionProvider'] },
    { ...readyEg2Worker, fallback_used: true },
    { ...readyEg2Worker, gpu_lease_valid: false },
    { ...readyEg2Worker, gpu_lease_generation: null },
    { ...readyEg2Worker, native_dim: 512 },
    { ...readyEg2Worker, requested_providers: [] },
  ];
  for (const data of badCases) assert.equal(validateEg2WorkerReadinessV1(data).ok, false);
});
