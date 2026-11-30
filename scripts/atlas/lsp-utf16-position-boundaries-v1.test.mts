// Run from the repo root: npx --prefix sveltekit-frontend tsx --test scripts/atlas/lsp-utf16-position-boundaries-v1.test.mts
// Expected offsets match python AstChunkDomainRouter.lsp_utf16_to_utf8_byte_offset on the same inputs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lspPositionToUtf8ByteOffset } from '../../packages/parent-atlas/src/core/lsp-semantic-observation.ts';
import { lspPositionToUtf8ByteOffset as scriptLspPositionToUtf8ByteOffset } from './lib/lsp-utf16-utf8-coordinate-v1.mjs';

const offset = (source: string, line: number, character: number) =>
	lspPositionToUtf8ByteOffset(source, { line, character }, 'utf-16');

test('converts UTF-16 columns to UTF-8 byte offsets', () => {
	assert.equal(offset('ab', 0, 1), 1);
	assert.equal(offset('é x', 0, 1), 2);
	assert.equal(offset('😀x', 0, 2), 4);
});

test('accepts the boundary between two adjacent surrogate pairs', () => {
	assert.equal(offset('😀😀', 0, 2), 4);
	assert.equal(offset('a\r\n😀😀z', 1, 2), 7);
});

test('the package and script coordinate owners agree on shared valid UTF-16 positions', () => {
	const cases = [
		{ source: 'é😀z', line: 0, character: 3, expected: 6 },
		{ source: '😀😀', line: 0, character: 2, expected: 4 },
		{ source: 'a\r\n😀😀z', line: 1, character: 2, expected: 7 },
		{ source: '\uFEFFx', line: 0, character: 1, expected: 3 },
	];
	for (const { source, line, character, expected } of cases) {
		assert.equal(offset(source, line, character), expected, `package helper: ${JSON.stringify(source)}`);
		assert.equal(
			scriptLspPositionToUtf8ByteOffset(source, { line, character }),
			expected,
			`script helper: ${JSON.stringify(source)}`,
		);
	}
});

test('rejects a column inside a surrogate pair', () => {
	assert.throws(() => offset('😀x', 0, 1), /LSP_POSITION_SPLITS_CODE_POINT/);
	assert.throws(() => offset('😀😀', 0, 3), /LSP_POSITION_SPLITS_CODE_POINT/);
});
