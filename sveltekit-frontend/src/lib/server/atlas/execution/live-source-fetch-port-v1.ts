import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { resolve, normalize, isAbsolute, relative, sep } from 'node:path';
import type { CandidateSourceSpanV1, SourceFetchPortV1 } from './topk-evidence-fetch-v1.js';

export interface LiveSourceFetchOptionsV1 {
  baseDirectories?: readonly string[];
  /** Hard ceiling applied before allocation and checked again after reading. */
  maxBytes?: number;
  spanResolver?: (candidate: {
    ordinal: number;
    canonicalId: string;
    packetKey: string | null;
    treeNodeId: string | null;
    symbolVersionId: string | null;
  }) => CandidateSourceSpanV1 | null;
}

const UNSAFE_SOURCE_REF = /\0|\.\.|\/\//;

/**
 * Read-only, bounded SourceFetchPortV1 implementation.
 * Safely resolves relative sourceRef paths against configured repository boundaries.
 * Production callers must pass exactly one trusted, authorized repository root.
 */
export class LiveSourceFetchPortV1 implements SourceFetchPortV1 {
  private readonly searchRoots: readonly string[];
  private readonly spanResolver?: LiveSourceFetchOptionsV1['spanResolver'];
  private readonly maxBytes: number;

  constructor(options: LiveSourceFetchOptionsV1 = {}) {
    const cwd = process.cwd();
    this.searchRoots = (options.baseDirectories && options.baseDirectories.length > 0)
      ? options.baseDirectories.map((dir) => resolve(dir))
      : [
          resolve(cwd),
          resolve(cwd, 'sveltekit-frontend'),
          resolve(cwd, '..'),
          resolve(cwd, '..', 'sveltekit-frontend'),
        ];
    this.spanResolver = options.spanResolver;
    this.maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
    if (!Number.isSafeInteger(this.maxBytes) || this.maxBytes <= 0) {
      throw new Error('LIVE_SOURCE_FETCH_MAX_BYTES_INVALID');
    }
  }

  readBytes(sourceRef: string): Uint8Array | null {
    if (!sourceRef || typeof sourceRef !== 'string') return null;
    if (UNSAFE_SOURCE_REF.test(sourceRef)) return null;

    // Reject windows drive letters or root paths in sourceRef
    if (isAbsolute(sourceRef) || /^[A-Za-z]:/.test(sourceRef)) return null;

    const normalizedRelative = normalize(sourceRef).replace(/^(\.[\/\\])+/, '');

    for (const root of this.searchRoots) {
      try {
        const canonicalRoot = realpathSync(root);
        const canonicalPath = realpathSync(resolve(canonicalRoot, normalizedRelative));
        const relativePath = relative(canonicalRoot, canonicalPath);
        // Compare canonical paths so prefix collisions and symlinks cannot escape the root.
        if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) continue;
        const fd = openSync(canonicalPath, 'r');
        let buffer: Buffer | null = null;
        try {
          const stat = fstatSync(fd);
          if (!stat.isFile() || stat.size > this.maxBytes) return null;
          const chunks: Buffer[] = [];
          const scratch = Buffer.allocUnsafe(Math.min(64 * 1024, this.maxBytes + 1));
          let total = 0;
          while (total <= this.maxBytes) {
            const requested = Math.min(scratch.byteLength, this.maxBytes + 1 - total);
            const bytesRead = readSync(fd, scratch, 0, requested, total);
            if (bytesRead === 0) break;
            total += bytesRead;
            if (total > this.maxBytes) return null;
            chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
          }
          buffer = Buffer.concat(chunks, total);
        } finally {
          closeSync(fd);
        }
        if (!buffer || buffer.byteLength > this.maxBytes) return null;
        return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      } catch {
        // Missing roots/files and non-file targets are not source evidence.
        continue;
      }
    }

    return null;
  }

  lookupSpan(candidate: {
    ordinal: number;
    canonicalId: string;
    packetKey: string | null;
    treeNodeId: string | null;
    symbolVersionId: string | null;
  }): CandidateSourceSpanV1 | null {
    if (this.spanResolver) {
      return this.spanResolver(candidate);
    }
    return null;
  }
}

export function createLiveSourceFetchPortV1(options: LiveSourceFetchOptionsV1 = {}): SourceFetchPortV1 {
  return new LiveSourceFetchPortV1(options);
}
