// node --test scripts/atlas/prepare-web-documents-collection-v1.test.mjs   (fake Qdrant only)
import assert from 'node:assert/strict';
import test from 'node:test';
import { COLLECTIONS, PAYLOAD_INDEXES, run } from './prepare-web-documents-collection-v1.mjs';

function fakeQdrant({ exists = false, points = 0, dropIndex } = {}) {
	const state = { exists, points, indexes: {}, writes: [] };
	const reply = (status, result) => ({ status, json: async () => ({ result }) });
	state.fetch = async (url, { method = 'GET', body } = {}) => {
		const path = new URL(url).pathname;
		if (path.endsWith('/points/count')) return reply(200, { count: state.points });
		if (method !== 'GET') state.writes.push(`${method} ${path}`);
		if (method === 'PUT' && path.endsWith('/index')) {
			const { field_name, field_schema } = JSON.parse(body);
			if (field_name !== dropIndex) state.indexes[field_name] = field_schema;
			return reply(200, {});
		}
		if (method === 'PUT') { state.exists = true; return reply(200, true); }
		if (method === 'DELETE') { state.exists = false; return reply(200, true); }
		return state.exists
			? reply(200, { config: { params: { vectors: { content: { size: 768, distance: 'Cosine' } } } }, payload_schema: state.indexes })
			: reply(404, null);
	};
	return state;
}
const opts = (q, mode, env = {}) => ({ mode, env, fetchImpl: q.fetch, base: 'http://qdrant.test' });
const APPLY = { WEB_COLLECTION_APPLY_AUTHORIZED: '1' };
const ROLLBACK = { WEB_COLLECTION_ROLLBACK_AUTHORIZED: '1' };

test('each domain targets only its own collection, and unknown domains are refused', async () => {
	assert.equal(new Set(Object.values(COLLECTIONS)).size, 2);
	assert.ok(!Object.values(COLLECTIONS).includes('legal_documents'));
	const q = fakeQdrant();
	await run({ ...opts(q, 'apply', APPLY), domain: 'legal' });
	assert.ok(q.writes.every((w) => w.includes(`/collections/${COLLECTIONS.legal}`)));
	await assert.rejects(run({ ...opts(fakeQdrant(), 'plan'), domain: 'evidence' }), /UNKNOWN_DOMAIN/);
});

test('plan writes nothing', async () => {
	const q = fakeQdrant();
	assert.equal((await run(opts(q, 'plan'))).writesPerformed, false);
	assert.deepEqual(q.writes, []);
});

test('apply and rollback are refused without their own authorization', async () => {
	const q = fakeQdrant({ exists: true });
	await assert.rejects(run(opts(q, 'apply')), /REFUSED/);
	await assert.rejects(run(opts(q, 'rollback', APPLY)), /REFUSED/);
	assert.deepEqual(q.writes, []);
});

test('apply creates every index and verifies', async () => {
	const q = fakeQdrant();
	assert.equal((await run(opts(q, 'apply', APPLY))).verified, true);
	assert.deepEqual(q.indexes, PAYLOAD_INDEXES);
});

test('apply never touches an existing collection, and a missing index fails the postcheck', async () => {
	const existing = fakeQdrant({ exists: true });
	await assert.rejects(run(opts(existing, 'apply', APPLY)), /already exists/);
	assert.deepEqual(existing.writes, []);
	await assert.rejects(run(opts(fakeQdrant({ dropIndex: 'access_scope' }), 'apply', APPLY)), /POSTCHECK_FAILED missing=access_scope/);
});

test('rollback removes only an empty collection', async () => {
	const used = fakeQdrant({ exists: true, points: 3 });
	await assert.rejects(run(opts(used, 'rollback', ROLLBACK)), /not verifiably empty/);
	assert.deepEqual(used.writes, []);
	const empty = fakeQdrant({ exists: true });
	assert.equal((await run(opts(empty, 'rollback', ROLLBACK))).verified, true);
	assert.equal(empty.exists, false);
});
