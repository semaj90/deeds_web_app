import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.hoisted(() => vi.fn());

vi.mock('$lib/server/db/client', () => ({
	pool: { query: queryMock },
}));

vi.mock('$lib/server/library/library-document-access-v1.js', () => ({
	authorizeLibraryDocumentV1: vi.fn(),
}));

import { DELETE } from './+server';

const DOC_ID = '820605fc-ff1f-4992-aee6-cea600031b9c';

function makeEvent(role = 'admin', userId: string | null = 'u-1', documentId = DOC_ID) {
	return {
		params: { documentId },
		locals: { user: userId ? { id: userId, role } : undefined },
	} as unknown as Parameters<typeof DELETE>[0];
}

describe('DELETE /api/library/documents/[documentId] orphan guard (LC-DATA-04)', () => {
	beforeEach(() => {
		queryMock.mockReset();
	});

	it('returns 401 when unauthenticated', async () => {
		const res = await DELETE(makeEvent('admin', null));
		expect(res.status).toBe(401);
		expect(queryMock).not.toHaveBeenCalled();
	});

	it('returns 403 when non-admin', async () => {
		const res = await DELETE(makeEvent('user'));
		expect(res.status).toBe(403);
		expect(queryMock).not.toHaveBeenCalled();
	});

	it('returns 400 for invalid UUID', async () => {
		const res = await DELETE(makeEvent('admin', 'u-1', 'not-a-uuid'));
		expect(res.status).toBe(400);
		expect(queryMock).not.toHaveBeenCalled();
	});

	it('returns 409 and refuses delete when legal_nodes or legal_chunks exist', async () => {
		queryMock.mockResolvedValueOnce({ rows: [{ node_count: 5745, chunk_count: 10200 }] });
		const res = await DELETE(makeEvent());
		expect(res.status).toBe(409);
		const body = await res.json();
		expect(body.deleted).toBe(false);
		expect(body.nodeCount).toBe(5745);
		expect(body.chunkCount).toBe(10200);
		expect(queryMock).toHaveBeenCalledTimes(1);
	});

	it('returns 404 when unlinked document does not exist', async () => {
		queryMock
			.mockResolvedValueOnce({ rows: [{ node_count: 0, chunk_count: 0 }] })
			.mockResolvedValueOnce({ rowCount: 0 });
		const res = await DELETE(makeEvent());
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: 'Not found', deleted: false });
		expect(queryMock).toHaveBeenCalledTimes(2);
	});

	it('deletes and returns 200 when no nodes or chunks reference the document', async () => {
		queryMock
			.mockResolvedValueOnce({ rows: [{ node_count: 0, chunk_count: 0 }] })
			.mockResolvedValueOnce({ rowCount: 1 });
		const res = await DELETE(makeEvent());
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true, deleted: true });
		expect(queryMock).toHaveBeenCalledTimes(2);
	});
});
