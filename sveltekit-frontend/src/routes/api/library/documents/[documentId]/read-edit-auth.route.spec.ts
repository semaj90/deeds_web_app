// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/server/db/client', () => ({ pool: { query: h.query } }));
vi.mock('$lib/server/db/client.js', () => ({ pool: { query: h.query } }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: vi.fn() }));

import { GET, PUT } from './+server.js';

const documentId = '01932000-0000-4000-8000-00000000d0ca';
/** `uploaded_by` of the stored row: null = shared, a number = private upload, undefined = no such row. */
let uploadedBy: number | null | undefined;

const event = (user: unknown, body: unknown = { title: 'New title' }) => ({
	params: { documentId }, locals: user ? { user } : {},
	request: new Request('http://x', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }),
}) as never;
const ran = (text: string) => h.query.mock.calls.filter(([sql]) => String(sql).includes(text));
const user = { id: '7', role: 'user' };
const admin = { id: '1', role: 'admin' };

beforeEach(() => {
	uploadedBy = null;
	h.query.mockReset();
	h.query.mockImplementation(async (sql: string, params: unknown[]) => {
		if (sql.includes('ld.uploaded_by, ld.source_hash')) {
			const visible = uploadedBy === null || (uploadedBy !== undefined && uploadedBy === params[1]);
			return { rows: visible ? [{ uploaded_by: uploadedBy, source_hash: null, revision_id: null }] : [] };
		}
		if (sql.includes('SELECT ld.*')) return { rowCount: 1, rows: [{ id: documentId, title: 'Doc', minio_key: 'k' }] };
		return { rowCount: 1, rows: [] };
	});
});

describe('library document details', () => {
	it('shows a shared item to any signed-in user', async () => {
		const res = await GET(event(user));
		expect(res.status).toBe(200);
		expect((await res.json()).document.title).toBe('Doc');
	});

	it('shows a private upload to its owner without shared caching', async () => {
		uploadedBy = 7;
		const res = await GET(event(user));
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toContain('private');
	});

	it.each([[8, 'another user'], [undefined, 'a missing item']])('answers 404 for uploaded_by %s (%s) and reads no details', async (owner) => {
		uploadedBy = owner as number | undefined;
		const res = await GET(event(user));
		expect(res.status).toBe(404);
		expect(ran('SELECT ld.*')).toHaveLength(0);
	});
});

describe('library document edit', () => {
	it('lets an admin edit a shared item', async () => {
		expect((await PUT(event(admin))).status).toBe(200);
		expect(ran('UPDATE library_documents')).toHaveLength(1);
	});

	it('lets an owner edit their own upload', async () => {
		uploadedBy = 7;
		expect((await PUT(event(user))).status).toBe(200);
		expect(ran('UPDATE library_documents')).toHaveLength(1);
	});

	it.each([
		['signed out', null, null, 401],
		['a user editing a shared item', user, null, 403],
		['a user editing someone else\'s upload', user, 8, 404],
		['an admin editing someone else\'s upload', admin, 8, 404],
	])('refuses %s and writes nothing', async (_name, actor, owner, status) => {
		uploadedBy = owner;
		expect((await PUT(event(actor))).status).toBe(status);
		expect(ran('UPDATE')).toHaveLength(0);
	});

	it('answers 400 for a body that is not JSON', async () => {
		expect((await PUT(event(admin, 'not json'))).status).toBe(400);
		expect(ran('UPDATE')).toHaveLength(0);
	});
});
