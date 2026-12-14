import path from 'node:path';
import { z } from 'zod';
import { sha256HexSchema } from '../prefill/canonical-hash-v1.js';
import {
  buildAtlasNativeBackendReceiptV1,
  type AtlasNativeBackendReceiptV1,
} from './atlas-kernel-execution-receipts.js';

export const NativeBackendPackageManifestV1Schema = z.object({
  schema: z.literal('atlas.native-backend-package.v1'),
  backendId: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  backendKind: z.enum(['CUBLASLT', 'LIBTORCH', 'CUVS', 'CUTILE', 'CPU_FALLBACK']),
  atlasAbiVersion: z.string().regex(/^\d+\.\d+$/),
  platform: z.enum(['win32-x64', 'linux-x64']),
  libraryRelPath: z.string().regex(/^native\/backends\/[a-z0-9._-]+\/atlas_backend\.(dll|so)$/),
  binarySha256: sha256HexSchema,
  compilerRuntime: z.string().min(1),
  cudaRevision: z.string().min(1).nullable(),
  cudnnRevision: z.string().min(1).nullable(),
  computeCapability: z.string().min(1).nullable(),
  exportedCapabilities: z.array(z.string().min(1)).min(1),
}).strict();
export type NativeBackendPackageManifestV1 = z.infer<typeof NativeBackendPackageManifestV1Schema>;

export function resolveAbsoluteBackendLibraryPath(repoRoot: string, manifest: NativeBackendPackageManifestV1): string {
  const parsed = NativeBackendPackageManifestV1Schema.parse(manifest);
  const resolved = path.resolve(repoRoot, parsed.libraryRelPath);
  const expectedDir = path.resolve(repoRoot, 'native', 'backends', parsed.backendId);
  if (!resolved.startsWith(expectedDir + path.sep)) {
    throw new Error(`NATIVE_BACKEND_PATH_ESCAPE:${parsed.libraryRelPath}`);
  }
  return resolved;
}

export function buildPackageManifestBackendReceipt(input: {
  manifest: NativeBackendPackageManifestV1;
  operation: string;
  linkedManifestChecksum: string;
  fallbackReason?: string | null;
}): AtlasNativeBackendReceiptV1 {
  const m = NativeBackendPackageManifestV1Schema.parse(input.manifest);
  return buildAtlasNativeBackendReceiptV1({
    backendKind: m.backendKind,
    operation: input.operation,
    backendRevision: `${m.backendId}@abi-${m.atlasAbiVersion}:${m.binarySha256.slice(0, 12)}`,
    linkedManifestChecksum: input.linkedManifestChecksum,
    fallbackReason: input.fallbackReason ?? null,
  });
}

export function verifyBackendPackageCompatibility(input: {
  manifest: NativeBackendPackageManifestV1;
  actualBinarySha256: string;
  hostPlatform: 'win32-x64' | 'linux-x64';
  hostCudaRevision: string | null;
}): void {
  const m = NativeBackendPackageManifestV1Schema.parse(input.manifest);
  if (m.backendKind === 'CUVS' && input.hostPlatform === 'win32-x64') {
    throw new Error('UNSUPPORTED_PLATFORM:CUVS_REQUIRES_LINUX_WSL2');
  }
  if (m.platform !== input.hostPlatform) {
    throw new Error(`DEPENDENCY_PLATFORM_MISMATCH:${m.platform}!=${input.hostPlatform}`);
  }
  if (m.binarySha256 !== input.actualBinarySha256) {
    throw new Error(`BINARY_CHECKSUM_MISMATCH:${m.backendId}`);
  }
  if (m.cudaRevision !== null && m.cudaRevision !== input.hostCudaRevision) {
    throw new Error(`INCOMPATIBLE_CUDA_RUNTIME:${m.cudaRevision}!=${input.hostCudaRevision ?? 'none'}`);
  }
}
