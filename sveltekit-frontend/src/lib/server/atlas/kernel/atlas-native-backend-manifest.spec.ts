import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPackageManifestBackendReceipt,
  NativeBackendPackageManifestV1Schema,
  resolveAbsoluteBackendLibraryPath,
  verifyBackendPackageCompatibility,
} from './atlas-native-backend-manifest.js';

describe('Section 11: Native Backend Package Manifest & Receipt (11.1, 11.4)', () => {
  it('validates versioned native/backends/<id>/atlas_backend.{dll|so} layout and emits AtlasNativeBackendReceiptV1', () => {
    const manifest = NativeBackendPackageManifestV1Schema.parse({
      schema: 'atlas.native-backend-package.v1',
      backendId: 'libtorch-2.8-cu128',
      backendKind: 'LIBTORCH',
      atlasAbiVersion: '1.0',
      platform: 'win32-x64',
      libraryRelPath: 'native/backends/libtorch-2.8-cu128/atlas_backend.dll',
      binarySha256: 'a'.repeat(64),
      compilerRuntime: 'clang-19/msvc-19.44',
      cudaRevision: '12.8',
      cudnnRevision: '9.8',
      computeCapability: '8.6',
      exportedCapabilities: ['CUDA_COMPUTE', 'BATCH_COSINE_TOPK'],
    });

    const absPath = resolveAbsoluteBackendLibraryPath('C:\\repo', manifest);
    expect(absPath).toBe(path.resolve('C:\\repo', 'native/backends/libtorch-2.8-cu128/atlas_backend.dll'));

    const receipt = buildPackageManifestBackendReceipt({
      manifest,
      operation: 'batch_cosine_topk',
      linkedManifestChecksum: 'b'.repeat(64),
    });
    expect(receipt.schema).toBe('atlas.native-backend-receipt.v1');
    expect(receipt.backendKind).toBe('LIBTORCH');
    expect(receipt.canonicalAuthority).toBe(false);
    expect(receipt.backendRevision).toContain('libtorch-2.8-cu128@abi-1.0');

    expect(() =>
      verifyBackendPackageCompatibility({
        manifest,
        actualBinarySha256: 'c'.repeat(64),
        hostPlatform: 'win32-x64',
        hostCudaRevision: '12.8',
      }),
    ).toThrow(/BINARY_CHECKSUM_MISMATCH/);

    expect(() =>
      verifyBackendPackageCompatibility({
        manifest,
        actualBinarySha256: 'a'.repeat(64),
        hostPlatform: 'win32-x64',
        hostCudaRevision: '11.8',
      }),
    ).toThrow(/INCOMPATIBLE_CUDA_RUNTIME/);

    expect(() =>
      verifyBackendPackageCompatibility({
        manifest: {
          ...manifest,
          backendKind: 'CUVS',
          platform: 'linux-x64',
          libraryRelPath: 'native/backends/libtorch-2.8-cu128/atlas_backend.so',
        },
        actualBinarySha256: 'a'.repeat(64),
        hostPlatform: 'win32-x64',
        hostCudaRevision: '12.8',
      }),
    ).toThrow(/UNSUPPORTED_PLATFORM:CUVS_REQUIRES_LINUX_WSL2/);
  });

  it('verifies packaged libtorch-2.8-cu128 and cublaslt-13.0 DLL sha256 manifests on disk', () => {
    const tmpAtlasRoot = path.resolve(process.cwd(), '../.tmp/atlas');
    const checks: Array<{ id: string; cuda: string }> = [
      { id: 'libtorch-2.8-cu128', cuda: '12.8' },
      { id: 'cublaslt-13.0', cuda: '13.0' },
    ];
    for (const { id, cuda } of checks) {
      const manifestPath = path.join(tmpAtlasRoot, 'native', 'backends', id, 'manifest.json');
      expect(fs.existsSync(manifestPath)).toBe(true);
      const manifest = NativeBackendPackageManifestV1Schema.parse(
        JSON.parse(fs.readFileSync(manifestPath, 'utf8')),
      );
      const dllPath = resolveAbsoluteBackendLibraryPath(tmpAtlasRoot, manifest);
      expect(fs.existsSync(dllPath)).toBe(true);
      const actualSha256 = createHash('sha256').update(fs.readFileSync(dllPath)).digest('hex');
      expect(() =>
        verifyBackendPackageCompatibility({
          manifest,
          actualBinarySha256: actualSha256,
          hostPlatform: 'win32-x64',
          hostCudaRevision: cuda,
        }),
      ).not.toThrow();
    }
  });
});
