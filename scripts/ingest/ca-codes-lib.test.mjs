import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { chunkSection, classifySection, corpusSourceHash, rejectReason } from './ca-codes-lib.mjs';

test('chunks carry the citation label, stay bounded and keep all text', () => {
	const text = `${'word '.repeat(700).trim()}.\nSecond paragraph.`;
	const chunks = chunkSection('LABEL', text);
	assert.ok(chunks.length > 1);
	for (const c of chunks) {
		assert.ok(c.startsWith('LABEL\n'));
		assert.ok(c.length <= 'LABEL\n'.length + 1501);
	}
	const strip = (v) => v.replace(/\s+/g, '');
	assert.equal(strip(chunks.map((c) => c.slice('LABEL\n'.length)).join('')), strip(text));
});

test('corpus hash ignores section order', () => {
	assert.equal(corpusSourceHash(['b', 'a']), createHash('sha256').update('ab').digest('hex'));
});

test('unusable rows are named, not silently dropped', () => {
	assert.equal(rejectReason({ law_code: 'XYZ', section_num: '1', text: 'a' }), 'unknownCode');
	assert.equal(rejectReason({ law_code: 'PEN', text: 'a' }), 'missingSectionNum');
	assert.equal(rejectReason({ law_code: 'PEN', section_num: '1', text: '' }), 'missingText');
	assert.equal(rejectReason({ law_code: 'PEN', section_num: '1', text: 'a' }), null);
});

test('changed sections are classified as skipped, never as new', () => {
	const existing = new Map([['PEN/1', 'x']]);
	assert.equal(classifySection(existing, 'PEN/1', 'x'), 'unchanged');
	assert.equal(classifySection(existing, 'PEN/1', 'y'), 'changedSkipped');
	assert.equal(classifySection(existing, 'PEN/2', 'y'), 'newNodes');
});
