import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVocabulary, proposePairs, spokenTerms, termKey } from './video_transcript_symbol_links_v1.mjs';

const row = (id, sourceRef, ...names) => ({
	id, source_ref: sourceRef, line_start: 1, excerpt: '',
	ast_symbols: names.map((name) => ({ kind: 'function', name })),
});

test('only compound names become terms', () => {
	assert.equal(termKey('buildVocabulary'), 'buildvocabulary');
	assert.equal(termKey('server'), null);
	assert.equal(termKey('getX'), null);
});

test('spoken words are joined, and imports are ignored', () => {
	const vocabulary = buildVocabulary([
		{ ...row('1', 'a.ts', 'createSignedUrl'), ast_symbols: [{ kind: 'function', name: 'createSignedUrl' }, { kind: 'import', name: 'lodashDebounce' }] },
	]);
	assert.deepEqual([...spokenTerms('we create signed URL then lodash debounce', vocabulary).keys()], ['createsignedurl']);
});

test('the pair points at the code chunk sharing the most names', () => {
	const vocabulary = buildVocabulary([row('1', 'a.ts', 'vectorSearch'), row('2', 'b.ts', 'vectorSearch', 'rankResults')]);
	const chunks = Array.from({ length: 100 }, (_, i) => ({
		segment_key: `s${i}`, title: `v${i}`, transcript_text: i === 0 ? 'the vector search then rank results' : 'hello there',
	}));
	const { picked } = proposePairs(chunks, vocabulary, 10);
	assert.equal(picked.length, 1);
	assert.equal(picked[0].row.id, '2');
});
