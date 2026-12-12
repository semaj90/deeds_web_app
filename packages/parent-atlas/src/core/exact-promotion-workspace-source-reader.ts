import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  ExactPromotionSourceBytesV1,
  ExactPromotionSourceReadRequestV1,
  ExactPromotionSourceReaderV1,
} from './exact-promotion-postgres-executor.js';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function normalizeSourceRef(sourceRef: string): string {
  return sourceRef.replace(/\\/g, '/').replace(/^\.\/+/, '').trim();
}


function sourceRefIsSafe(sourceRef: string): boolean {
  return Boolean(sourceRef) && !path.isAbsolute(sourceRef) && !path.win32.isAbsolute(sourceRef)
    && !/^[a-zA-Z]:/.test(sourceRef)
    && !sourceRef.startsWith('//') && !sourceRef.includes('\0')
    && !sourceRef.split('/').includes('..');
}

/** One contained filesystem read routine used by metadata and byte-spanned evidence. */
async function readContainedWorkspaceFile(
  repoRoot: string,
  sourceRef: string,
  maxSourceBytes?: number,
): Promise<Uint8Array | null> {
  const ref = normalizeSourceRef(sourceRef);
  if (!sourceRefIsSafe(ref)) return null;
  try {
    const root = await realpath(path.resolve(repoRoot));
    const candidate = await realpath(path.resolve(root, ref));
    if (candidate === root || !candidate.startsWith(root + path.sep)) return null;
    const fileStat = await stat(candidate);
    if (!fileStat.isFile() || (maxSourceBytes !== undefined && fileStat.size > maxSourceBytes)) return null;
    const bytes = await readFile(candidate);
    if (maxSourceBytes !== undefined && bytes.byteLength > maxSourceBytes) return null;
    return bytes;
  } catch {
    return null;
  }
}

function unavailable(): ExactPromotionSourceBytesV1 {
  return {
    file_found: false,
    file_sha256: null,
    file_byte_length: null,
    span_found: false,
    span_sha256: null,
    span_byte_length: null,
    span_utf8_valid: false,
    evidence_ref: null,
  };
}

/**
 * Build a source-byte reader rooted at one explicit repository/workspace path.
 * Tree-sitter offsets are byte offsets, so this reader hashes Buffer slices and
 * never converts source text to JS character offsets before selecting the span.
 */
export function createWorkspaceExactPromotionSourceReader(
  repoRoot: string,
): ExactPromotionSourceReaderV1 {
  if (!repoRoot.trim()) throw new Error('EXACT_PROMOTION_REPO_ROOT_REQUIRED');

  return async (request: ExactPromotionSourceReadRequestV1): Promise<ExactPromotionSourceBytesV1> => {
    const sourceRef = normalizeSourceRef(request.source_ref);
    if (!sourceRefIsSafe(sourceRef)) {
      return unavailable();
    }
    if (!Number.isSafeInteger(request.span_start) || !Number.isSafeInteger(request.span_end)
      || request.span_start < 0 || request.span_end < request.span_start) {
      return unavailable();
    }

    const bytes = await readContainedWorkspaceFile(repoRoot, sourceRef);
    if (!bytes || request.span_end > bytes.byteLength) return unavailable();
    const span = bytes.subarray(request.span_start, request.span_end);
    let spanUtf8Valid = true;
    try {
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(span);
    } catch {
      spanUtf8Valid = false;
    }
    return {
      file_found: true,
      file_sha256: sha256(bytes),
      file_byte_length: bytes.byteLength,
      span_found: true,
      span_sha256: sha256(span),
      span_byte_length: span.byteLength,
      span_utf8_valid: spanUtf8Valid,
      evidence_ref: 'workspace-bytes:' + sourceRef + ':' + request.span_start + '-' + request.span_end,
    };
  };
}

/**
 * Exact-byte readback for an ALREADY authenticated task, admitted workspace, and
 * granted + source-bound candidate. This helper does not authorize a principal
 * and does not seal or promote an ACE packet.
 */
export interface WorkspaceVerifiedSourceSpanRequestV1 {
  source_ref: string;
  span_start: number;
  span_end: number;
  expected_source_revision: string;
  expected_span_sha256: string;
}
export type WorkspaceVerifiedSourceSpanRejectionV1 =
  | 'INVALID_SOURCE_REF' | 'INVALID_EXPECTED_DIGEST' | 'INVALID_SPAN_RANGE'
  | 'SOURCE_UNAVAILABLE_OR_OVERSIZE' | 'STALE_SOURCE_REVISION'
  | 'SPAN_DIGEST_MISMATCH' | 'INVALID_UTF8_SPAN';
export type WorkspaceVerifiedSourceSpanResultV1 =
  | {
      schema: 'atlas.workspace-verified-source-span.v1';
      status: 'BLOCKED';
      reason: WorkspaceVerifiedSourceSpanRejectionV1;
      authorized: false;
      writesPerformed: false;
    }
  | {
      schema: 'atlas.workspace-verified-source-span.v1';
      status: 'SOURCE_BYTES_VERIFIED_NOT_AUTHORIZED';
      sourceRef: string;
      sourceRevision: string;
      sourceByteLength: number;
      spanStartByte: number;
      spanEndByte: number;
      spanSha256: string;
      spanBytes: Uint8Array;
      spanText: string;
      authorized: false;
      writesPerformed: false;
    };

const SOURCE_BYTES_MAX = 8 * 1024 * 1024;
const SPAN_BYTES_MAX = 128 * 1024;
const SOURCE_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

/** Expected digests MUST come from the independently admitted source and span owners. */
export async function readWorkspaceVerifiedSourceSpanV1(
  repoRoot: string,
  request: WorkspaceVerifiedSourceSpanRequestV1,
): Promise<WorkspaceVerifiedSourceSpanResultV1> {
  if (!repoRoot.trim()) throw new Error('EXACT_PROMOTION_REPO_ROOT_REQUIRED');
  const reject = (reason: WorkspaceVerifiedSourceSpanRejectionV1): WorkspaceVerifiedSourceSpanResultV1 => ({
    schema: 'atlas.workspace-verified-source-span.v1',
    status: 'BLOCKED', reason, authorized: false, writesPerformed: false,
  });
  const sourceRef = normalizeSourceRef(request.source_ref);
  if (!sourceRefIsSafe(sourceRef)) return reject('INVALID_SOURCE_REF');
  if (!SOURCE_DIGEST_PATTERN.test(request.expected_source_revision)
    || !SOURCE_DIGEST_PATTERN.test(request.expected_span_sha256)) return reject('INVALID_EXPECTED_DIGEST');
  if (!Number.isSafeInteger(request.span_start) || !Number.isSafeInteger(request.span_end)
    || request.span_start < 0 || request.span_end <= request.span_start
    || request.span_end - request.span_start > SPAN_BYTES_MAX) return reject('INVALID_SPAN_RANGE');
  const bytes = await readContainedWorkspaceFile(repoRoot, sourceRef, SOURCE_BYTES_MAX);
  if (!bytes || request.span_end > bytes.length) return reject('SOURCE_UNAVAILABLE_OR_OVERSIZE');
  const fileDigest = 'sha256:' + sha256(bytes);
  if (fileDigest !== request.expected_source_revision) return reject('STALE_SOURCE_REVISION');
  const spanBytes = new Uint8Array(bytes.subarray(request.span_start, request.span_end));
  const spanDigest = 'sha256:' + sha256(spanBytes);
  if (spanDigest !== request.expected_span_sha256) return reject('SPAN_DIGEST_MISMATCH');
  let spanText: string;
  try {
    spanText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(spanBytes);
  } catch {
    return reject('INVALID_UTF8_SPAN');
  }
  return {
    schema: 'atlas.workspace-verified-source-span.v1',
    status: 'SOURCE_BYTES_VERIFIED_NOT_AUTHORIZED',
    sourceRef,
    sourceRevision: fileDigest,
    sourceByteLength: bytes.length,
    spanStartByte: request.span_start,
    spanEndByte: request.span_end,
    spanSha256: spanDigest,
    spanBytes,
    spanText,
    authorized: false,
    writesPerformed: false,
  };
}
