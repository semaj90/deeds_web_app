// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	pgQuery: vi.fn(),
}));

vi.mock('$lib/server/db/client', () => ({ pool: { query: h.pgQuery } }));
vi.mock('$lib/server/middleware/cache-headers.js', () => ({ cacheControl: { short: {} } }));

import { DELETE } from './+server.js';

const validId = '01932000-0000-8000-8000-00000000d0ca';

describe('DELETE /api/library/documents/[documentId] authorization', () => {
	beforeEach(() => {
		h.pgQuery.mockReset();
		h.pgQuery.mockResolvedValue({ rowCount: 1, rows: [] });
	});

	it('returns 401 without querying DB when signed out', async () => {
		const res = await DELETE({
			params: { documentId: validId },
			locals: {},
		} as never);
		expect(res.status).toBe(401);
		expect(h.pgQuery).not.toHaveBeenCalled();
	});

	it.each(['user', 'prosecutor', 'attorney', undefined])(
		'returns 403 without querying DB for non-admin role %s',
		async (role) => {
			const res = await DELETE({
				params: { documentId: validId },
				locals: { user: { id: '202', role } },
			} as never);
			expect(res.status).toBe(403);
			expect(h.pgQuery).not.toHaveBeenCalled();
		}
	);

	it('returns 400 without querying DB for admin with invalid UUID', async () => {
		const res = await DELETE({
			params: { documentId: 'not-a-uuid' },
			locals: { user: { id: '1', role: 'admin' } },
		} as never);
		expect(res.status).toBe(400);
		expect(h.pgQuery).not.toHaveBeenCalled();
	});

	it('allows admin with valid UUID to delete', async () => {
		const res = await DELETE({
			params: { documentId: validId },
			locals: { user: { id: '1', role: 'admin' } },
		} as never);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true });
		expect(h.pgQuery).toHaveBeenCalledWith(
			'DELETE FROM library_documents WHERE id = $1',
			[validId]
		);
	});
});
