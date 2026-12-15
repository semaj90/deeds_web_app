import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  devGpuChatProfile,
  devGpuChatAlias,
  hasLocalEg2OnnxBundle,
  onnxCpuEvidenceEnv,
  parseDevGpuCliOptions,
} from './dev-gpu-runtime.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');

test('devGpuChatProfile defaults to ornith-1.5 and ornith-1.5-vlm when vision is enabled', () => {
  assert.equal(devGpuChatProfile({}, {}), 'ornith-1.5');
  assert.equal(devGpuChatAlias({}, {}), 'ornith-1.5-9b');
  assert.equal(devGpuChatProfile({ DEV_GPU_VISION: 'true' }, {}), 'ornith-1.5-vlm');
  assert.equal(devGpuChatAlias({ DEV_GPU_VISION: 'true' }, {}), 'ornith-1.5-9b');
  assert.equal(devGpuChatProfile({ TURBO_STARTUP_PROFILE: 'gemma4-legal-iq4xs' }, {}), 'gemma4-legal-iq4xs');
});

test('hasLocalEg2OnnxBundle requires all three EG2 ONNX encoders (text, vision, audio)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg2-onnx-bundle-'));
  try {
    const onnxDir = path.join(tmpDir, 'onnx');
    fs.mkdirSync(onnxDir, { recursive: true });
    fs.writeFileSync(path.join(onnxDir, 'model_quantized.onnx'), 'stub');
    fs.writeFileSync(path.join(onnxDir, 'model_quantized.onnx_data'), 'stub');
    fs.writeFileSync(path.join(onnxDir, 'vision_encoder_quantized.onnx'), 'stub');
    fs.writeFileSync(path.join(onnxDir, 'vision_encoder_quantized.onnx_data'), 'stub');
    assert.equal(hasLocalEg2OnnxBundle({ ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR: tmpDir }), false);

    fs.writeFileSync(path.join(onnxDir, 'audio_encoder_quantized.onnx'), 'stub');
    fs.writeFileSync(path.join(onnxDir, 'audio_encoder_quantized.onnx_data'), 'stub');
    assert.equal(hasLocalEg2OnnxBundle({ ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR: tmpDir }), true);

    const env = onnxCpuEvidenceEnv({ ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR: tmpDir });
    assert.equal(env.EVIDENCE_TEXT_EMBEDDING_LANE, 'embeddinggemma2_onnx');
    assert.equal(env.ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR, tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('opencode.json and .opencode/opencode.jsonc both default to llama-server/ornith-1.5-9b', () => {
  const rootOpencode = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'opencode.json'), 'utf8'));
  assert.equal(rootOpencode.model, 'llama-server/ornith-1.5-9b');
  assert.equal(rootOpencode.small_model, 'llama-server/ornith-1.5-9b');

  const jsonc = fs.readFileSync(path.join(REPO_ROOT, '.opencode', 'opencode.jsonc'), 'utf8');
  assert.match(jsonc, /"model":\s*"llama-server\/ornith-1\.5-9b"/);
  assert.match(jsonc, /"small_model":\s*"llama-server\/ornith-1\.5-9b"/);
});

test('parseDevGpuCliOptions preserves default mode and enforces headless/profile isolation', () => {
  const def = parseDevGpuCliOptions([]);
  assert.equal(def.profile, 'default');
  assert.equal(def.headless, false);
  assert.equal(def.startSvelteKit, true);

  const cpu = parseDevGpuCliOptions(['--headless', '--profile=cpu']);
  assert.equal(cpu.profile, 'cpu');
  assert.equal(cpu.headless, true);
  assert.equal(cpu.startSvelteKit, false);
  assert.equal(cpu.startBrowser, false);
  assert.equal(cpu.browserWorkers, false);
  assert.equal(cpu.canonicalWrites, false);
  assert.equal(cpu.autoEvictLlm, false);
  assert.equal(cpu.action, 'CPU_WORKER_SMOKE');
  assert.equal(cpu.authority, 'EXPERIMENT');

  const status = parseDevGpuCliOptions(['--status']);
  assert.equal(status.statusOnly, true);
  assert.equal(status.headless, true);
  assert.equal(status.startSvelteKit, false);
  assert.equal(status.action, 'STATUS_ONLY');

  const retrieval = parseDevGpuCliOptions(['--profile=retrieval']);
  assert.equal(retrieval.headless, true);
  assert.equal(retrieval.action, 'STATUS_ONLY');
  assert.equal(retrieval.canonicalWrites, false);

  assert.throws(() => parseDevGpuCliOptions(['--profile=invalid']), /DEV_GPU_UNSUPPORTED_PROFILE:invalid/);
});
