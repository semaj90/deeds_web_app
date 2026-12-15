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
    const addonPath = path.join(repoRoot, 'simd-bridge', 'build-x64-cuda', 'cpp', 'Release', 'tensorrt_bridge.node');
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
         // EG2 768D alignment check (would fail if alignment_bytes were wrongly set to dim=768)
         const d768 = 768, n768 = 4, k768 = 2;
         const q768 = new Float32Array(d768);
         q768[0] = 1; q768[767] = 0.5;
         const c768 = new Float32Array(n768 * d768);
         c768[1 * d768 + 0] = 1; c768[1 * d768 + 767] = 0.5;
         c768[2 * d768 + 0] = 0.5; c768[2 * d768 + 1] = 0.5;
         c768[3 * d768 + 767] = 1;
         c768[0 * d768 + 10] = 1;
         process.env.ATLAS_NATIVE_BACKEND_PATH = ${JSON.stringify(cpuDllPath)};
         const r768 = addon.batchCosineTopK(q768, c768, n768, d768, k768);
         assert.equal(r768.backend, 'atlas_c_abi');
         assert.equal(r768.indices[0], 1);
         assert.ok(Math.abs(r768.scores[0] - 1.0) < 1e-5);
         // Drive-relative Windows path must be rejected by atlas_load_backend_by_path_v1 and fall back cleanly
         process.env.ATLAS_NATIVE_BACKEND_PATH = 'C:backend.dll';
         const rDriveRel = addon.batchCosineTopKMasked(q, corpus, n, dim, 2, new Uint32Array([0b1111]), undefined, undefined, 1);
         assert.equal(rDriveRel.backend, 'cpu_masked_bitset');
         process.stdout.write('CPU_C_ABI_COSINE_SIM_AND_768D_OK');`,
      ],
      { encoding: 'utf8' },
    );
    expect(simOut).toBe('CPU_C_ABI_COSINE_SIM_AND_768D_OK');
  }, 20_000);

  it('proves scalar-vs-AVX2/AVX512 parity for rotate4dQuaternions and oracle parity for hammingRangeFilter (10.3 precondition)', () => {
    const repoRoot = path.resolve(process.cwd(), '..');
    const addonPath = path.join(repoRoot, 'simd-bridge', 'build-x64-cuda', 'cpp', 'Release', 'tensorrt_bridge.node');
    expect(fs.existsSync(addonPath), `native addon missing: ${addonPath}`).toBe(true);

    const out = execFileSync(
      process.execPath,
      [
        '-e',
        `const assert = require('node:assert/strict');
         const addon = require(${JSON.stringify(addonPath)});

         // 1. rotate4dQuaternions: scalar(1) vs AVX2(2) vs AVX512F(3, if available) vs auto(0) + inverse round-trip
         const info = addon.getRotate4dBackendInfo();
         const qL = Float32Array.from([0.5, 0.5, 0.5, 0.5]);
         const qR = Float32Array.from([0.6, 0.0, 0.8, 0.0]);
         for (const n of [0, 1, 7, 16, 65, 257]) {
           const vecs = new Float32Array(n * 4);
           for (let i = 0; i < vecs.length; i++) vecs[i] = Math.sin(i * 0.73 + 1.1) * 3.5;
           const ref = addon.rotate4dQuaternions(vecs, qL, qR, n, 0, 1, 1);
           const autoOut = addon.rotate4dQuaternions(vecs, qL, qR, n, 0, 0, 0);
           assert.equal(ref.length, n * 4);
           assert.equal(autoOut.length, n * 4);
           for (let i = 0; i < ref.length; i++) {
             assert.ok(Math.abs(autoOut[i] - ref[i]) < 1e-5, 'auto mismatch at n=' + n + ' i=' + i);
           }
           if (info.avx2) {
             const avx2Out = addon.rotate4dQuaternions(vecs, qL, qR, n, 0, 0, 2);
             for (let i = 0; i < ref.length; i++) {
               assert.ok(Math.abs(avx2Out[i] - ref[i]) < 1e-5, 'avx2 mismatch at n=' + n + ' i=' + i);
             }
           }
           if (info.avx512) {
             const avx512Out = addon.rotate4dQuaternions(vecs, qL, qR, n, 0, 0, 3);
             for (let i = 0; i < ref.length; i++) {
               assert.ok(Math.abs(avx512Out[i] - ref[i]) < 1e-5, 'avx512 mismatch at n=' + n + ' i=' + i);
             }
           }
           // Inverse round-trip: rotate(rotate(v, qL, qR, 0), qL, qR, 1) == v
           const rt = addon.rotate4dQuaternions(autoOut, qL, qR, n, 1, 0, 0);
           for (let i = 0; i < vecs.length; i++) {
             assert.ok(Math.abs(rt[i] - vecs[i]) < 1e-4, 'inverse round-trip mismatch at n=' + n + ' i=' + i);
           }
         }
         // Non-unit and NaN quaternion rejection
         assert.throws(() => addon.rotate4dQuaternions(new Float32Array(4), Float32Array.from([2,0,0,0]), qR, 1), TypeError);
         assert.throws(() => addon.rotate4dQuaternions(new Float32Array(4), Float32Array.from([NaN,0,0,0]), qR, 1), TypeError);

         // 2. hammingRangeFilter: exact JS popcount oracle across 64-bit (wpr=2) and 768-bit (wpr=24) rows
         function popcnt32(x) {
           x = x >>> 0;
           let c = 0;
           while (x) { x &= (x - 1) >>> 0; c++; }
           return c;
         }
         for (const [n, wpr, maxDist] of [[0, 2, 0], [1, 2, 0], [33, 2, 18], [257, 24, 380]]) {
           const qWords = new Uint32Array(wpr);
           for (let w = 0; w < wpr; w++) qWords[w] = ((w + 1) * 0x9e3779b1) >>> 0;
           const cWords = new Uint32Array(n * wpr);
           const expIdx = [];
           const expDist = [];
           for (let i = 0; i < n; i++) {
             let d = 0;
             for (let w = 0; w < wpr; w++) {
               const val = i === 0 ? qWords[w] : (((i * 2654435761) ^ (w * 0x85ebca6b)) >>> 0);
               cWords[i * wpr + w] = val;
               d += popcnt32(qWords[w] ^ val);
             }
             if (d <= maxDist) { expIdx.push(i); expDist.push(d); }
           }
           const res = addon.hammingRangeFilter(qWords, cWords, n, wpr, maxDist);
           assert.equal(res.count, expIdx.length);
           assert.deepEqual(Array.from(res.indices), expIdx);
           assert.deepEqual(Array.from(res.distances), expDist);
         }
         assert.throws(() => addon.hammingRangeFilter(new Uint32Array(1), new Uint32Array(4), 2, 2, 1), TypeError);

         // 3. mrlPrefixRenormF32 + rotate4dQuaternions + hammingRangeFilter via C-ABI v1.2 CPU DLL
         const cpuDllPath = ${JSON.stringify(path.join(repoRoot, '.tmp', 'atlas', 'atlas_backend_cpu_topk_v1.dll'))};
         process.env.ATLAS_NATIVE_BACKEND_PATH = cpuDllPath;
         const vCabi = Float32Array.from([1.5, -2.0, 0.75, 3.25, -0.5, 4.0, 1.25, -1.75]);
         const rCabi = addon.rotate4dQuaternions(vCabi, qL, qR, 2, 0, 0, 0);
         const rRef2 = addon.rotate4dQuaternions(vCabi, qL, qR, 2, 0, 1, 1);
         for (let i = 0; i < rCabi.length; i++) {
           assert.ok(Math.abs(rCabi[i] - rRef2[i]) < 1e-5, 'rotate4d cabi mismatch at ' + i);
         }
         const qH = Uint32Array.from([0xdeadbeef, 0x12345678]);
         const cH = Uint32Array.from([0xdeadbeef, 0x12345678, 0xdeadbeee, 0x12345678, 0xffffffff, 0xffffffff]);
         const hCabi = addon.hammingRangeFilter(qH, cH, 3, 2, 2);
         assert.deepEqual(Array.from(hCabi.indices), [0, 1]);
         assert.deepEqual(Array.from(hCabi.distances), [0, 1]);

         // nesLutFilterMask via C-ABI v1.3 matches scalar + AVX2 bit-exact
         const lut = Uint8Array.from([0, 1, 2, 3, 10, 11, 255, 2, 5, 1]);
         const lutCabi = addon.nesLutFilterMask(lut, 0b000001000010111); // bits 0,1,2,4,6 -> bit 0 cleared!
         const lutScalar = addon.nesLutFilterMaskScalar(lut, 0b000001000010111);
         assert.equal(lutCabi.backend, 'atlas_c_abi');
         assert.deepEqual(Array.from(lutCabi.indices), Array.from(lutScalar.indices));
         assert.equal(lutCabi.count, lutScalar.count);

         const rows = 8, inDim = 768;
         const mrlIn = new Float32Array(rows * inDim);
         for (let i = 0; i < mrlIn.length; i++) mrlIn[i] = Math.cos(i * 0.13 + 0.5);
         for (const outDim of [512, 256, 128]) {
           delete process.env.ATLAS_NATIVE_BACKEND_PATH;
           const yAvx2 = addon.mrlPrefixRenormF32(mrlIn, rows, inDim, outDim);
           process.env.ATLAS_NATIVE_BACKEND_PATH = cpuDllPath;
           const yCabi = addon.mrlPrefixRenormF32(mrlIn, rows, inDim, outDim);
           assert.equal(yCabi.length, rows * outDim);
           for (let i = 0; i < yCabi.length; i++) {
             assert.ok(Math.abs(yCabi[i] - yAvx2[i]) < 1e-5, 'mrl mismatch outDim=' + outDim + ' i=' + i);
           }
         }
         // NaN row must fail cleanly via C-ABI
         const badMrl = new Float32Array(mrlIn);
         badMrl[3] = NaN;
         process.env.ATLAS_NATIVE_BACKEND_PATH = cpuDllPath;
         assert.throws(() => addon.mrlPrefixRenormF32(badMrl, rows, inDim, 256), /MRL_PREFIX_C_ABI_FAILED/);
         delete process.env.ATLAS_NATIVE_BACKEND_PATH;
         process.stdout.write('ROTATE4D_HAMMING_AND_MRL_PARITY_OK');`,
      ],
      { encoding: 'utf8' },
    );
    expect(out).toBe('ROTATE4D_HAMMING_AND_MRL_PARITY_OK');
  }, 20_000);

  it.skip('proves cuBLASLt C-ABI parity only after the existing GPU lease gate is integrated', () => {});
});
