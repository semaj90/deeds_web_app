// Byte-exact segmentation of a Tree-sitter-style CST.
//
// Tree-sitter leaves do not cover every source byte: whitespace and some punctuation
// may fall between nodes. This helper takes the leaf nodes (startByte/endByte) and
// produces an ordered list of segments that tiles the whole source: each leaf is a
// `token` segment and each uncovered byte range is a `gap` segment. Concatenating the
// segments reproduces the original bytes exactly; the caller verifies this with SHA-256.
//
// Pure and dependency-free. It does not parse source; any parser that yields byte ranges works.
// Fails closed on out-of-range, overlapping or zero-width leaves.

import { createHash } from 'node:crypto';

export const TREE_SITTER_BYTE_EXACT_VERSION = 'tree-sitter-byte-exact.v1';

/**
 * @typedef {{ startByte: number, endByte: number, type?: string, isNamed?: boolean }} CstLeaf
 * @typedef {{ kind: 'token' | 'gap', start: number, end: number, type: string | null, isNamed: boolean | null }} ByteSegment
 */

/**
 * @param {Buffer | Uint8Array} sourceBytes
 * @param {CstLeaf[]} leaves
 * @returns {{ ok: true, segments: ByteSegment[], sourceSha256: string, byteLength: number, version: string }
 *   | { ok: false, reason: string, detail: string }}
 */
export function buildByteExactSegmentsV1(sourceBytes, leaves) {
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

	const segments = [];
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

/**
 * Rebuild the source from segments and check it against the original SHA-256.
 * @param {Buffer | Uint8Array} sourceBytes bytes to rebuild from (may differ from the original)
 * @param {ByteSegment[]} segments
 * @param {string} [expectedSha256] SHA-256 of the ORIGINAL source (from buildByteExactSegmentsV1)
 */
export function verifyByteExactReconstructionV1(sourceBytes, segments, expectedSha256 = sha256Hex(sourceBytes)) {
	const parts = [];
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
	const match = sha256Hex(rebuilt) === expectedSha256;
	return match
		? { ok: true, byteLength: rebuilt.byteLength }
		: fail('RECONSTRUCTION_SHA256_MISMATCH', 'rebuilt bytes differ from source');
}

function sha256Hex(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

function fail(reason, detail) {
	return { ok: false, reason, detail };
}
