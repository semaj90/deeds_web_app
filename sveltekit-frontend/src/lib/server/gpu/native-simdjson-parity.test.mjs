// Native simdjson vs JSON.parse in the build the shared loader picks.
// node --test src/lib/server/gpu/native-simdjson-parity.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { assertCsrInput } from './csr-input-guard.mjs';
import { loadTensorrtBridge } from './native-addon-paths.mjs';

const { addon, path } = loadTensorrtBridge();
const skip = addon?.simdJsonToCSR ? false : 'no simdjson bridge';

/** Run one native CSR call in a child process, because bad input can terminate Node. */
const isolatedCsr = (json) =>
	spawnSync(
		process.execPath,
		['-e', 'try{require(process.argv[1]).simdJsonToCSR(process.argv[2]);console.log("RETURNED")}catch{console.log("THREW")}', path, json],
		{ encoding: 'utf8', timeout: 30_000 },
	).stdout.trim();

const referenceCsr = (rows) => {
	const rowPtr = [0];
	for (const row of rows) rowPtr.push(rowPtr.at(-1) + row.length);
	return { rowPtr, colIndices: rows.flat() };
};

describe('native simdjson parity', { skip }, () => {
	const valid = ['{"a":[1,2.5,-3,true,null,"é"],"b":{}}', '[]', '5', '"x"', '{"n":1e308}', `[${'1,'.repeat(5000)}1]`];
	const invalid = ['{"a":', '[1]x', '', '{a:1}', '[1,]', 'NaN'];

	it('parse and validate agree with JSON.parse', () => {
		for (const text of valid) {
			assert.equal(addon.simdJsonValidate(text), true, text.slice(0, 40));
			assert.deepEqual(JSON.parse(addon.simdJsonParse(text)), JSON.parse(text));
		}
		for (const text of invalid) {
			assert.equal(addon.simdJsonValidate(text), false, text);
			assert.throws(() => addon.simdJsonParse(text), text);
		}
	});

	it('CSR matches a JS reference for adjacency and edge lists', () => {
		const rows = Array.from({ length: 300 }, (_, i) => Array.from({ length: i % 7 }, (_, j) => (i * 31 + j * 17) % 300));
		const edges = rows.flatMap((row, u) => row.map((v) => [u, v]));
		for (const json of [JSON.stringify(rows), JSON.stringify({ numNodes: 300, edges })]) {
			const csr = addon.simdJsonToCSR(json);
			assert.deepEqual({ rowPtr: Array.from(csr.rowPtr), colIndices: Array.from(csr.colIndices) }, referenceCsr(rows));
		}
	});

	// Each of these once terminated Node or was silently accepted.
	for (const [name, json] of [
		['fractional neighbor', '[[0.5]]'],
		['string neighbor', '[["a"]]'],
		['fractional edge endpoint', '{"edges":[[0.5,1]]}'],
	]) {
		it(`${name} throws instead of terminating Node`, () => {
			assert.equal(isolatedCsr(json), 'THREW');
		});
	}
	for (const [name, json] of [
		['negative neighbor', '[[-1]]'],
		['edge beyond numNodes', '{"numNodes":2,"edges":[[0,9]]}'],
		['object-shaped edges', '{"edges":[{"src":0,"dst":1}]}'],
	]) {
		it(`${name} is rejected`, () => {
			assert.equal(isolatedCsr(json), 'THREW');
		});
	}
});

describe('CSR input guard', () => {
	it('accepts every supported format', () => {
		for (const json of ['[[1,2],[2],[]]', '[[[1,0.5]],[]]', '[]', '{"numNodes":3,"edges":[[0,1],[0,2,0.5]]}', '{"adjacency":[[1],[]],"weights":[[0.5],[]]}']) {
			assert.doesNotThrow(() => assertCsrInput(json), json);
		}
	});

	it('rejects what crashes or corrupts the native parser', () => {
		for (const json of ['[[0.5]]', '[["a"]]', '[[-1]]', '[[9]]', '[5]', '[[[]]]', '{"edges":[[0.5,1]]}', '{"numNodes":2,"edges":[[0,9]]}', '{"edges":[{"src":0,"dst":1}]}', '{}', '[[1,']) {
			assert.throws(() => assertCsrInput(json), json);
		}
	});
});

// SIMD-AUDIT-04: the byte entry point must reject malformed UTF-8, not repair it.
describe('native simdjson rejects raw malformed UTF-8 bytes', { skip }, () => {
	for (const bytes of [[0x80], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xf0, 0x9f, 0x98], [0xff], [0xf4, 0x90, 0x80, 0x80]]) {
		it(bytes.map((b) => b.toString(16)).join(' '), () => {
			const doc = Buffer.concat([Buffer.from('{"edges":[[0,1]],"s":"'), Buffer.from(bytes), Buffer.from('"}')]);
			assert.throws(() => addon.simdJsonToCSR(doc), /UTF8_ERROR/);
		});
	}
});
