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
});
