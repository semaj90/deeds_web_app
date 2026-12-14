import { z } from 'zod';

export const ATLAS_NATIVE_ABI_V1 = (1 << 16) | 0;

export const ATLAS_STATUS_NAMES = {
  0: 'ATLAS_STATUS_OK',
  1: 'ATLAS_STATUS_INVALID_ARGUMENT',
  2: 'ATLAS_STATUS_ABI_INCOMPATIBLE',
  3: 'ATLAS_STATUS_STRUCT_SIZE_INVALID',
  4: 'ATLAS_STATUS_OWNERSHIP_AMBIGUOUS',
  5: 'ATLAS_STATUS_DEVICE_MISMATCH',
  6: 'ATLAS_STATUS_ALIGNMENT_INVALID',
  7: 'ATLAS_STATUS_NOT_SUPPORTED',
  8: 'ATLAS_STATUS_OUT_OF_MEMORY',
  9: 'ATLAS_STATUS_INTERNAL_ERROR',
} as const;

export type AtlasStatusCodeNumber = keyof typeof ATLAS_STATUS_NAMES;
export type AtlasStatusName = (typeof ATLAS_STATUS_NAMES)[AtlasStatusCodeNumber];

export class AtlasNativeAbiStatusError extends Error {
  readonly code: number;
  readonly statusName: string;

  constructor(code: number, message?: string) {
    const statusName =
      code in ATLAS_STATUS_NAMES
        ? ATLAS_STATUS_NAMES[code as AtlasStatusCodeNumber]
        : 'ATLAS_STATUS_UNKNOWN';
    super(message ? `${statusName}: ${message}` : statusName);
    this.name = 'AtlasNativeAbiStatusError';
    this.code = code;
    this.statusName = statusName;
  }
}

export function assertAtlasAbiStatusOk(code: number, detail?: string): void {
  if (code !== 0) {
    throw new AtlasNativeAbiStatusError(code, detail);
  }
}

export const CallerOwnedTensorViewMetaSchema = z.object({
  dtype: z.enum(['F32', 'U32', 'I32', 'U64']),
  device: z.literal('CPU_HOST'),
  callerOwned: z.literal(true),
  shape: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  byteLength: z.number().int().positive(),
}).strict();
export type CallerOwnedTensorViewMeta = z.infer<typeof CallerOwnedTensorViewMetaSchema>;

export function createCallerOwnedTensorViewMeta(
  buffer: Float32Array | Uint32Array | Int32Array,
  rows: number,
  cols: number,
): CallerOwnedTensorViewMeta {
  if (rows * cols !== buffer.length) {
    throw new AtlasNativeAbiStatusError(1, `shape [${rows}, ${cols}] != length ${buffer.length}`);
  }
  const dtype =
    buffer instanceof Float32Array
      ? 'F32'
      : buffer instanceof Uint32Array
        ? 'U32'
        : 'I32';
  return CallerOwnedTensorViewMetaSchema.parse({
    dtype,
    device: 'CPU_HOST',
    callerOwned: true,
    shape: [rows, cols],
    byteLength: buffer.byteLength,
  });
}

export interface OptionalNativeBackendResult<T> {
  backendUsed: 'NATIVE_C_ABI' | 'CPU_SERVICE_FALLBACK';
  fallbackReason: string | null;
  value: T;
}

export function runOptionalNativeWithFallback<T>(input: {
  loadAndRunNative: () => T;
  runFallback: () => T;
}): OptionalNativeBackendResult<T> {
  try {
    return {
      backendUsed: 'NATIVE_C_ABI',
      fallbackReason: null,
      value: input.loadAndRunNative(),
    };
  } catch (err) {
    return {
      backendUsed: 'CPU_SERVICE_FALLBACK',
      fallbackReason: err instanceof Error ? err.message : 'NATIVE_BACKEND_LOAD_FAILED',
      value: input.runFallback(),
    };
  }
}
