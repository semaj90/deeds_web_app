import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandFor, buildIndex, extractAnchors, nextPrompt, parseOpenTasks, rank, scoreTask } from './task-existence-score-v1.mjs';

const FILES = {
	'sveltekit-frontend/src/lib/a/loader.ts': 'export function loadThingSafely() {}',
	'sveltekit-frontend/src/lib/a/loader.spec.ts': 'loadThingSafely(); onlyInTestSymbol();',
	'sveltekit-frontend/src/routes/(app)/api/things/[id]/+server.ts': 'export const GET = 1;',
	'scripts/backups/old.ts': 'function archivedOnlyHelper() {}',
};
const index = (wanted) => buildIndex(Object.keys(FILES), (file) => FILES[file] ?? null, new Set(wanted));
const score = (text) => {
	const anchors = extractAnchors(text);
	const result = scoreTask(anchors, index(anchors.symbols));
	return { ...result, band: bandFor({ ...result, text }) };
};

test('takes paths, routes and code symbols from backticks, not statuses or common fields', () => {
	const anchors = extractAnchors('Edit `lib/a/loader.ts:12`, call `loadThingSafely()` on `GET /api/things/{id}`; keep `PROPOSAL_ONLY`, `source_revision`, `draft`.');
	assert.deepEqual(anchors, { paths: ['lib/a/loader.ts'], routes: ['/api/things/{id}'], symbols: ['loadThingSafely'] });
});

test('parses only open tasks and joins wrapped lines', () => {
	const tasks = parseOpenTasks('- [x] done `a.ts`\n- [ ] T2 first\n  second line\n  - 2026 note\n');
	assert.deepEqual(tasks, [{ line: 2, text: 'T2 first second line' }]);
});

test('everything named and tested scores 100', () => {
	const result = score('`lib/a/loader.ts` `loadThingSafely` `/api/things/:id`');
	assert.equal(result.score, 100);
	assert.equal(result.band, 'VERIFY');
});

test('a file with no named symbol cannot pass 60', () => {
	const result = score('Change `lib/a/loader.ts`.');
	assert.equal(result.score, 60);
	assert.equal(result.band, 'FINISH');
});

test('symbols found only in tests or backups count as missing', () => {
	const result = score('Add `onlyInTestSymbol` and `archivedOnlyHelper`.');
	assert.equal(result.score, 0);
	assert.equal(result.band, 'BUILD');
	assert.deepEqual(result.missing, ['onlyInTestSymbol', 'archivedOnlyHelper']);
});

test('a task that names nothing is unscored, ranked last, and asks for anchors', () => {
	const bare = { source: 'x/tasks.md', line: 1, text: 'Make it better', ...score('Make it better') };
	const built = { source: 'x/tasks.md', line: 2, text: 't', ...score('`missingThingHere`') };
	assert.equal(bare.score, null);
	assert.deepEqual(rank([bare, built]).map((item) => item.line), [2, 1]);
	assert.match(nextPrompt(bare), /names no file or symbol/);
});

test('waiting tasks, relocations and untested code are not quick wins', () => {
	assert.equal(score('BLOCKED on `lib/a/loader.ts` `loadThingSafely`').band, 'WAITING');
	assert.equal(score('Move `lib/a/loader.ts` `loadThingSafely` elsewhere').band, 'FINISH');
	assert.equal(score('`/api/things/:id` `lib/a/loader.ts`').band, 'FINISH');
});

test('a same-name test without the symbol, an absence claim or a benchmark is not VERIFY', () => {
	const files = { 'a/x.ts': 'export const alphaThing = 1, betaThing = 2;', 'a/x.spec.ts': 'unrelated' };
	const anchors = extractAnchors('`a/x.ts` `alphaThing` `betaThing`');
	const stemOnly = scoreTask(anchors, buildIndex(Object.keys(files), (file) => files[file], new Set(anchors.symbols)));
	assert.equal(stemOnly.score, 100);
	assert.equal(bandFor({ ...stemOnly, text: 'Use them' }), 'FINISH');
	assert.equal(score('`lib/a/loader.ts` `loadThingSafely` does not exist').band, 'FINISH');
	assert.equal(score('NE-1 benchmark `lib/a/loader.ts` `loadThingSafely`').band, 'FINISH');
});

test('a name found in many files is neither found nor missing', () => {
	const files = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`a/f${i}.ts`, 'sharedName']));
	const anchors = extractAnchors('Use `sharedName`.');
	const result = scoreTask(anchors, buildIndex(Object.keys(files), (file) => files[file], new Set(anchors.symbols)));
	assert.deepEqual([result.score, result.found, result.missing], [null, [], []]);
});

test('file::symbol names both; a test name after a test file is not counted', () => {
	assert.deepEqual(extractAnchors('Fix `a/x.ts::estimateThingMB`; keep `tests/test_y.py::test_thing_holds`.'),
		{ paths: ['a/x.ts', 'tests/test_y.py'], routes: [], symbols: ['estimateThingMB'] });
});
