import test from 'node:test';
import assert from 'node:assert/strict';
import { buildByteExactSegmentsV1, verifyByteExactReconstructionV1 } from '../dist/core/tree-sitter-byte-exact-v1.js';

const src = Buffer.from('const  x = 1;\n\nfoo(x)\n', 'utf8');

test('tiles the source with token and gap segments and reconstructs exact bytes', () => {
	// tokens: const(0..5) x(7..8) =(9..10) 1(11..12) ;(12..13) foo(15..18) ((18..19) x(19..20) )(20..21)
	const leaves = [
		{ startByte: 0, endByte: 5, type: 'const', isNamed: false },
		{ startByte: 7, endByte: 8, type: 'identifier', isNamed: true },
		{ startByte: 9, endByte: 10, type: '=', isNamed: false },
		{ startByte: 11, endByte: 12, type: 'number', isNamed: true },
		{ startByte: 12, endByte: 13, type: ';', isNamed: false },
		{ startByte: 15, endByte: 18, type: 'identifier', isNamed: true },
		{ startByte: 18, endByte: 19, type: '(', isNamed: false },
		{ startByte: 19, endByte: 20, type: 'identifier', isNamed: true },
		{ startByte: 20, endByte: 21, type: ')', isNamed: false },
	];
	const r = buildByteExactSegmentsV1(src, leaves);
	assert.equal(r.ok, true);
	assert.equal(r.byteLength, src.byteLength);
	const verdict = verifyByteExactReconstructionV1(src, r.segments);
	assert.equal(verdict.ok, true);
	const gaps = r.segments.filter((s) => s.kind === 'gap').map((s) => src.subarray(s.start, s.end).toString('utf8'));
	assert.deepEqual(gaps, ['  ', ' ', ' ', '\n\n', '\n']);
});

test('a source with no leaves becomes one gap segment', () => {
	const r = buildByteExactSegmentsV1(src, []);
	assert.equal(r.ok, true);
	assert.equal(r.segments.length, 1);
	assert.equal(r.segments[0].kind, 'gap');
	assert.equal(verifyByteExactReconstructionV1(src, r.segments).ok, true);
});

test('preserves multi-byte UTF-8 exactly (byte offsets, not characters)', () => {
	const utf = Buffer.from('é = 1;', 'utf8'); // é is 2 bytes
	const r = buildByteExactSegmentsV1(utf, [{ startByte: 0, endByte: 2, type: 'identifier' }]);
	assert.equal(r.ok, true);
	assert.equal(verifyByteExactReconstructionV1(utf, r.segments).ok, true);
});

test('fails closed on overlapping, out-of-bounds, zero-width and non-integer leaves', () => {
	assert.equal(buildByteExactSegmentsV1(src, [{ startByte: 0, endByte: 5 }, { startByte: 3, endByte: 8 }]).reason, 'LEAF_OVERLAP');
	assert.equal(buildByteExactSegmentsV1(src, [{ startByte: 0, endByte: 999 }]).reason, 'LEAF_OUT_OF_BOUNDS');
	assert.equal(buildByteExactSegmentsV1(src, [{ startByte: 4, endByte: 4 }]).reason, 'LEAF_ZERO_WIDTH');
	assert.equal(buildByteExactSegmentsV1(src, [{ startByte: 0.5, endByte: 4 }]).reason, 'LEAF_NOT_INTEGER_RANGE');
	assert.equal(buildByteExactSegmentsV1('not bytes', []).reason, 'SOURCE_NOT_BYTES');
});

test('detects a reconstruction that drops or alters bytes', () => {
	const r = buildByteExactSegmentsV1(src, [{ startByte: 0, endByte: 5 }]);
	const dropped = r.segments.slice(0, 1); // loses the trailing gap
	assert.equal(verifyByteExactReconstructionV1(src, dropped).reason, 'SEGMENTS_DO_NOT_COVER_SOURCE');
	const tampered = Buffer.from(src);
	tampered[0] = 0x43; // 'C'
	assert.equal(verifyByteExactReconstructionV1(tampered, r.segments, r.sourceSha256).reason, 'RECONSTRUCTION_SHA256_MISMATCH');
	assert.equal(verifyByteExactReconstructionV1(src, r.segments, r.sourceSha256).ok, true);
});
