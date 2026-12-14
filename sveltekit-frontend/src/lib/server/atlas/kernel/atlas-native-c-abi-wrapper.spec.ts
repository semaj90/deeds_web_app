import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import {
  assertAtlasAbiStatusOk,
  AtlasNativeAbiStatusError,
  createCallerOwnedTensorViewMeta,
  runOptionalNativeWithFallback,
} from './atlas-native-c-abi-wrapper.js';

describe('Section 10: Thin Node-API / C-ABI TypeScript Wrapper (10.4, 10.6)', () => {
  it('maps C-ABI status codes to typed JS errors without exposing raw pointers (10.4)', () => {
    expect(() => assertAtlasAbiStatusOk(0)).not.toThrow();
    expect(() => assertAtlasAbiStatusOk(4, 'missing CALLER_OWNED flag')).toThrow(AtlasNativeAbiStatusError);
    try {
      assertAtlasAbiStatusOk(2, 'major 2 != 1');
    } catch (err) {
      expect(err).toBeInstanceOf(AtlasNativeAbiStatusError);
      expect((err as AtlasNativeAbiStatusError).statusName).toBe('ATLAS_STATUS_ABI_INCOMPATIBLE');
      expect((err as AtlasNativeAbiStatusError).code).toBe(2);
    }

    const buf = new Float32Array(8);
    const meta = createCallerOwnedTensorViewMeta(buf, 2, 4);
    expect(meta).toEqual({
      dtype: 'F32',
      device: 'CPU_HOST',
      callerOwned: true,
      shape: [2, 4],
      byteLength: 32,
    });
    expect('data_ptr' in meta).toBe(false);
  });

  it('degrades cleanly to CPU/service fallback when optional native backend fails to load (10.6)', () => {
    const fallback = runOptionalNativeWithFallback({
      loadAndRunNative: () => {
        throw new Error('DLL_NOT_FOUND: atlas_native_core.node');
      },
      runFallback: () => ({ topK: [0, 3], backend: 'cpu' }),
    });
    expect(fallback).toEqual({
      backendUsed: 'CPU_SERVICE_FALLBACK',
      fallbackReason: 'DLL_NOT_FOUND: atlas_native_core.node',
      value: { topK: [0, 3], backend: 'cpu' },
    });
  });

  it('survives concurrent worker_threads + high-churn buffer allocation and clean worker teardown (10.5)', async () => {
    const turbovecPath = path.resolve(process.cwd(), '../crates/turbovec-napi/wrapper.js');
    const atlasCorePath = path.resolve(process.cwd(), '../packages/atlas-native-core/build/Release/atlas_native_core.node');
    expect(fs.existsSync(turbovecPath)).toBe(true);
    expect(fs.existsSync(atlasCorePath)).toBe(true);

    const workerScript = `
      const { parentPort, workerData } = require('node:worker_threads');
      const assert = require('node:assert/strict');
      const turbovec = require(workerData.turbovecPath);
      const atlasCore = require(workerData.atlasCorePath);

      const wsRev = 0x1122334455667788n;
      const srcRev = 0x99aabbccddeeff00n;
      const affine = Float32Array.from([1.5, -0.25, 10.0, 0.25, 1.5, -4.0]);
      const values96 = Float32Array.from({ length: 96 }, (_, i) => Math.sin(i * 0.37) * 1.25 + (i % 6) * 0.4);

      for (let iter = 0; iter < 50; iter++) {
        const a = new BigUint64Array(3);
        a[0] = (1n << 0n) | (1n << 63n);
        a[1] = 1n << 63n;
        const b = new BigUint64Array(3);
        b[0] = 1n << 63n;
        b[1] = 1n << 0n;
        const bitRes = turbovec.bitsetOpLe('AND', 'sha256:c1', 'sha256:d1', 130, a, b);
        assert.equal(bitRes.popcount, 1);
        assert.deepEqual(Array.from(bitRes.activeOrdinals), [63]);

        const thBuf = atlasCore.encodeTensorHandle4x4x6V1(values96, iter, 3, 127, wsRev, srcRev, affine, 3, 2);
        assert.equal(thBuf.readUInt32LE(0), 0x54485631);
        const decoded = atlasCore.decodeTensorHandle4x4x6V1(thBuf, wsRev);
        assert.equal(decoded.length, 96);
        // Allocate temporary churn buffers to stress caller-owned lifetime
        const churn = Buffer.allocUnsafe(4096);
        churn.fill(iter & 0xff);
        if (typeof global.gc === 'function' && iter % 10 === 0) {
          global.gc();
        }
      }
      if (typeof global.gc === 'function') global.gc();
      parentPort.postMessage({ ok: true, workerId: workerData.workerId });
    `;

    const results = await Promise.all(
      [0, 1, 2, 3].map(
        (workerId) =>
          new Promise<{ ok: boolean; workerId: number }>((resolve, reject) => {
            const w = new Worker(workerScript, {
              eval: true,
              workerData: { workerId, turbovecPath, atlasCorePath },
            });
            w.on('message', resolve);
            w.on('error', reject);
            w.on('exit', (code) => {
              if (code !== 0) reject(new Error(`Worker ${workerId} exited with code ${code}`));
            });
          }),
      ),
    );
    expect(results).toHaveLength(4);
    for (const r of results) expect(r.ok).toBe(true);

    // Also run explicit --expose-gc child-process GC stress across both .node addons
    const gcOut = execFileSync(
      process.execPath,
      [
        '--expose-gc',
        '-e',
        `const assert = require('node:assert/strict');
         const turbovec = require(${JSON.stringify(turbovecPath)});
         const atlasCore = require(${JSON.stringify(atlasCorePath)});
         const wsRev = 0x1122334455667788n;
         const srcRev = 0x99aabbccddeeff00n;
         const affine = Float32Array.from([1.5, -0.25, 10.0, 0.25, 1.5, -4.0]);
         const values96 = Float32Array.from({ length: 96 }, (_, i) => Math.sin(i * 0.37) * 1.25);
         for (let i = 0; i < 25; i++) {
           const th = atlasCore.encodeTensorHandle4x4x6V1(values96, i, 3, 127, wsRev, srcRev, affine, 3, 2);
           const dec = atlasCore.decodeTensorHandle4x4x6V1(th, wsRev);
           assert.equal(dec.length, 96);
           const a = new BigUint64Array([1n << 63n, 1n << 63n, 0n]);
           const b = new BigUint64Array([1n << 63n, 1n, 0n]);
           assert.equal(turbovec.bitsetOpLe('AND', 'sha256:c1', 'sha256:d1', 130, a, b).popcount, 1);
           global.gc();
         }
         process.stdout.write('GC_STRESS_OK');`,
      ],
      { encoding: 'utf8' },
    );
    expect(gcOut).toBe('GC_STRESS_OK');
  }, 20_000);

  it('proves CPU C-ABI batchCosineTopKMasked parity without requiring a GPU backend', () => {
    const repoRoot = path.resolve(process.cwd(), '..');
    const addonPath = path.join(repoRoot, 'simd-bridge', 'cpp', 'build-x64-cuda', 'Release', 'tensorrt_bridge.node');
    const cpuDllPath = path.join(repoRoot, '.tmp', 'atlas', 'atlas_backend_cpu_topk_v1.dll');
    expect(fs.existsSync(addonPath), `native addon missing: ${addonPath}`).toBe(true);
    expect(fs.existsSync(cpuDllPath), `CPU C-ABI backend missing: ${cpuDllPath}`).toBe(true);

    const out = execFileSync(
      process.execPath,
      [
        '-e',
        `const assert = require('node:assert/strict');
         const addon = require(${JSON.stringify(addonPath)});
         const dim = 16, n = 6, k = 3;
         const q = new Float32Array(dim);
         q[0] = 1; q[1] = 0.5; q[2] = 0.25;
         const corpus = new Float32Array(n * dim);
         corpus[0 * dim + 0] = 1; corpus[0 * dim + 1] = 0.5; corpus[0 * dim + 2] = 0.25;
         corpus[1 * dim + 0] = 0.2; corpus[1 * dim + 3] = 1.0;
         corpus[2 * dim + 0] = 1.0;
         corpus[3 * dim + 0] = 1; corpus[3 * dim + 1] = 0.5; corpus[3 * dim + 2] = 0.25;
         corpus[4 * dim + 0] = 1.0; corpus[4 * dim + 4] = 0.5;
         corpus[5 * dim + 0] = 1; corpus[5 * dim + 1] = 0.5; corpus[5 * dim + 2] = 0.25;
         const mask = new Uint32Array([0b111010]);
         function run(envPath, forceScalar) {
           if (envPath) process.env.ATLAS_NATIVE_BACKEND_PATH = envPath;
           else delete process.env.ATLAS_NATIVE_BACKEND_PATH;
           return addon.batchCosineTopKMasked(q, corpus, n, dim, k, mask, undefined, undefined, forceScalar);
         }
         const rScalar = run(null, 1);
         const rAvx2   = run(null, 0);
         const rCpuAbi = run(${JSON.stringify(cpuDllPath)}, 0);
         assert.equal(rScalar.backend, 'cpu_masked_bitset');
         assert.equal(rAvx2.backend, 'cpu_masked_bitset_avx2');
         assert.equal(rCpuAbi.backend, 'atlas_c_abi_masked');
         for (const r of [rScalar, rAvx2, rCpuAbi]) {
           assert.equal(r.count, 3);
           assert.equal(r.evaluatedCount, 4);
           assert.deepEqual(Array.from(r.indices), [3, 5, 4]);
           for (let i = 0; i < 3; i++) {
             assert.ok(Math.abs(r.scores[i] - rScalar.scores[i]) < 1e-5);
           }
         }
         process.stdout.write('CPU_C_ABI_MASKED_PARITY_OK');`,
      ],
      { encoding: 'utf8' },
    );
    expect(out).toBe('CPU_C_ABI_MASKED_PARITY_OK');

    const simOut = execFileSync(
      process.execPath,
      [
        '-e',
        `const assert = require('node:assert/strict');
         const addon = require(${JSON.stringify(addonPath)});
         const dim = 8, n = 4;
         const q = Float32Array.from([1, 0.5, 0.25, 0, 0, 0, 0, 0]);
         const corpus = new Float32Array(n * dim);
         corpus.set([1, 0.5, 0.25, 0, 0, 0, 0, 0], 0 * dim);
         corpus.set([0, 1, 0, 0, 0, 0, 0, 0], 1 * dim);
         corpus.set([-1, -0.5, -0.25, 0, 0, 0, 0, 0], 2 * dim);
         corpus.set([0.5, 0.5, 0.5, 0.5, 0, 0, 0, 0], 3 * dim);
         function runSim(envPath) {
           if (envPath) process.env.ATLAS_NATIVE_BACKEND_PATH = envPath;
           else delete process.env.ATLAS_NATIVE_BACKEND_PATH;
           const scores = new Float32Array(n);
           const rc = addon.batchCosineSimilarity(q, dim, corpus, n, scores, n);
           assert.equal(rc, 0);
           return Array.from(scores);
         }
         const sLegacy = runSim(null);
         const sCpuAbi = runSim(${JSON.stringify(cpuDllPath)});
         for (let i = 0; i < n; i++) {
           assert.ok(Math.abs(sCpuAbi[i] - sLegacy[i]) < 1e-5, 'cpu mismatch at ' + i);
         }
         assert.throws(() => addon.batchCosineSimilarity(q, dim, corpus, n, new Float32Array(2), 2), TypeError);
         process.stdout.write('CPU_C_ABI_COSINE_SIM_PARITY_OK');`,
      ],
      { encoding: 'utf8' },
    );
    expect(simOut).toBe('CPU_C_ABI_COSINE_SIM_PARITY_OK');
  }, 20_000);

  it.skip('proves cuBLASLt C-ABI parity only after the existing GPU lease gate is integrated', () => {});
});
