// Byte-exact segmentation of a Tree-sitter-style CST.
// Mirror of scripts/atlas/lib/tree-sitter-byte-exact-v1.mjs (main repo is canonical).
// Keep the two in sync; any divergence must be recorded in the owning tasks.md.
//
// Leaves may not cover every source byte (whitespace and some punctuation fall between
// nodes), so uncovered ranges become `gap` segments. Concatenating segments reproduces the
// original bytes; the caller verifies this against the original SHA-256.

import { createHash } from 'node:crypto';

export const TREE_SITTER_BYTE_EXACT_VERSION = 'tree-sitter-byte-exact.v1';

export interface CstLeaf {
  startByte: number;
  endByte: number;
  type?: string;
  isNamed?: boolean;
}

export interface ByteSegment {
  kind: 'token' | 'gap';
  start: number;
  end: number;
  type: string | null;
  isNamed: boolean | null;
}

export type ByteExactFailure = { ok: false; reason: string; detail: string };

export type ByteExactSegmentsResult =
  | { ok: true; segments: ByteSegment[]; sourceSha256: string; byteLength: number; version: string }
  | ByteExactFailure;

export type ByteExactVerdict = { ok: true; byteLength: number } | ByteExactFailure;

export function buildByteExactSegmentsV1(sourceBytes: Uint8Array, leaves: readonly CstLeaf[]): ByteExactSegmentsResult {
  if (!(sourceBytes instanceof Uint8Array)) {
    return fail('SOURCE_NOT_BYTES', 'sourceBytes must be a Buffer or Uint8Array');
  }
  const n = sourceBytes.byteLength;
  const sorted = [...leaves].sort((a, b) => a.startByte - b.startByte || a.endByte - b.endByte);

  for (const leaf of sorted) {
    if (!Number.isInteger(leaf.startByte) || !Number.isInteger(leaf.endByte)) {
      return fail('LEAF_NOT_INTEGER_RANGE', JSON.stringify(leaf));
    }
    if (leaf.startByte < 0 || leaf.endByte > n) {
      return fail('LEAF_OUT_OF_BOUNDS', `${leaf.startByte}..${leaf.endByte} of ${n}`);
    }
    if (leaf.endByte <= leaf.startByte) {
      return fail('LEAF_ZERO_WIDTH', `${leaf.startByte}..${leaf.endByte}`);
    }
  }

  const segments: ByteSegment[] = [];
  let cursor = 0;
  for (const leaf of sorted) {
    if (leaf.startByte < cursor) {
      return fail('LEAF_OVERLAP', `leaf starts at ${leaf.startByte} before cursor ${cursor}`);
    }
    if (leaf.startByte > cursor) {
      segments.push({ kind: 'gap', start: cursor, end: leaf.startByte, type: null, isNamed: null });
    }
    segments.push({
      kind: 'token',
      start: leaf.startByte,
      end: leaf.endByte,
      type: leaf.type ?? null,
      isNamed: typeof leaf.isNamed === 'boolean' ? leaf.isNamed : null,
    });
    cursor = leaf.endByte;
  }
  if (cursor < n) {
    segments.push({ kind: 'gap', start: cursor, end: n, type: null, isNamed: null });
  }

  return {
    ok: true,
    segments,
    sourceSha256: sha256Hex(sourceBytes),
    byteLength: n,
    version: TREE_SITTER_BYTE_EXACT_VERSION,
  };
}

// expectedSha256 must be the SHA-256 of the ORIGINAL source (from buildByteExactSegmentsV1).
export function verifyByteExactReconstructionV1(
  sourceBytes: Uint8Array,
  segments: readonly ByteSegment[],
  expectedSha256: string = sha256Hex(sourceBytes),
): ByteExactVerdict {
  const parts: Buffer[] = [];
  let cursor = 0;
  for (const seg of segments) {
    if (seg.start !== cursor || seg.end <= seg.start) {
      return fail('SEGMENT_NOT_CONTIGUOUS', `segment ${seg.start}..${seg.end} after cursor ${cursor}`);
    }
    parts.push(Buffer.from(sourceBytes.subarray(seg.start, seg.end)));
    cursor = seg.end;
  }
  if (cursor !== sourceBytes.byteLength) {
    return fail('SEGMENTS_DO_NOT_COVER_SOURCE', `covered ${cursor} of ${sourceBytes.byteLength}`);
  }
  const rebuilt = Buffer.concat(parts);
  return sha256Hex(rebuilt) === expectedSha256
    ? { ok: true, byteLength: rebuilt.byteLength }
    : fail('RECONSTRUCTION_SHA256_MISMATCH', 'rebuilt bytes differ from source');
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function fail(reason: string, detail: string): ByteExactFailure {
  return { ok: false, reason, detail };
}
