import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { chunkSection, classifySection, corpusSourceHash, rejectReason, sectionLabel, sectionPath } from './ca-codes-lib.mjs';

test('constitution sections carry the article; codes do not', () => {
	const cons = { law_code: 'CONS', article: 'XIII A', section_num: '2', text: 'a' };
	assert.equal(sectionPath(cons), 'CONS/XIII A/2');
	assert.equal(sectionLabel('Cal. Const.', cons), 'Cal. Const., art. XIII A, § 2');
	assert.equal(rejectReason(cons), null);
	assert.equal(rejectReason({ ...cons, article: null }), 'missingArticle');
	const code = { law_code: 'CIV', article: null, section_num: '1950.5' };
	assert.equal(sectionPath(code), 'CIV/1950.5');
	assert.equal(sectionLabel('Cal. Civ. Code', code), 'Cal. Civ. Code § 1950.5');
});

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
