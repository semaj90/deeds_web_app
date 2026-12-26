// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), search: vi.fn(), manifest: vi.fn(), query: vi.fn(), model: vi.fn(), propose: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.access }));
vi.mock('$lib/server/db/client.js', () => ({ pool: { query: mocks.query } }));
vi.mock('$lib/server/legal/statute-search-v1.js', () => ({ searchCaseLinkedAuthorityChunksV1: mocks.search }));
vi.mock('$lib/server/library/library-citation-provenance-v1.js', () => ({ createLibraryCitationContextManifestV1: mocks.manifest }));
vi.mock('$lib/server/ai/llama-server-model-resolver.js', () => ({ observeServedChatModelIdV1: mocks.model }));
vi.mock('$lib/server/reconstruction/propose-reconstruction-json-v1.js', () => ({ proposeReconstructionJsonV1: mocks.propose }));

import { POST } from './+server.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const documentId = '33333333-3333-4333-8333-333333333333';
// Placeholder text, not a real statute.
const entry = {
	chunkId: 'chunk-1', ordinal: 1, documentId, documentTitle: 'FIXTURE CODE', sourceHash: 'e'.repeat(64),
	documentRevision: 'rev-1', pageStart: 1, pageEnd: 1, charStart: 10, charEnd: 60, chunkHash: 'f'.repeat(64),
	quote: 'Fixture passage for tests only.', authority: { jurisdiction: 'ca', kind: 'statute', citation: 'FIXTURE § 1' },
};
async function call(body: unknown = { question: 'fixture question', jurisdiction: 'ca' }, user: unknown = { id: '7' }) {
	const response = await POST({
		params: { id: caseId }, locals: { user },
		request: new Request('http://x', { method: 'POST', body: JSON.stringify(body) }),
	} as never);
	return { code: response.status, body: await response.json() };
}

describe('research-draft route', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.access.mockResolvedValue({ id: caseId });
		mocks.search.mockResolvedValue([{ chunkId: 'chunk-1', score: 0.9 }]);
		mocks.manifest.mockResolvedValue({ entries: new Map([[1, entry]]) });
		mocks.query.mockResolvedValue({ rows: [{ id: documentId, effective_date: '2020-01-01', level: 'state' }] });
		mocks.model.mockResolvedValue('test-model');
	});

	it('returns the exact span but never calls an unchecked authority controlling', async () => {
		const { code, body } = await call();
		expect(code).toBe(200);
		expect(body).toMatchObject({ status: 'NO_RECOMMENDATION', reasons: ['NO_QUALIFIED_SOURCE'], draft: null, writesPerformed: false });
		expect(body.authorities).toHaveLength(1);
		expect(body.authorities[0]).toMatchObject({
			label: 'SUPERSEDED_OR_UNCERTAIN', reasons: ['CURRENTNESS_UNKNOWN'], quote: entry.quote, charStart: 10, charEnd: 10 + entry.quote.length,
		});
		expect(mocks.propose).not.toHaveBeenCalled();
	});

	it('labels an undated source as not verified and drops one with no jurisdiction level', async () => {
		mocks.query.mockResolvedValue({ rows: [{ id: documentId, effective_date: null, level: 'state' }] });
		expect((await call()).body.authorities[0]).toMatchObject({ label: 'NOT_VERIFIED', reasons: ['DATE_UNKNOWN'] });
		mocks.query.mockResolvedValue({ rows: [{ id: documentId, effective_date: null, level: null }] });
		expect((await call()).body.authorities).toEqual([]);
	});

	it('leaks nothing when access is denied or revoked during the request', async () => {
		mocks.access.mockResolvedValue(null);
		const denied = await call();
		expect(denied).toMatchObject({ code: 404, body: { authorities: [], draft: null } });
		expect(mocks.search).not.toHaveBeenCalled();
		mocks.access.mockResolvedValueOnce({ id: caseId }).mockResolvedValueOnce({ id: caseId }).mockResolvedValue(null);
		const revoked = await call();
		expect(revoked.code).toBe(404);
		expect(JSON.stringify(revoked.body)).not.toContain('FIXTURE CODE');
	});

	it('scopes the search to the case and rejects bad input', async () => {
		await call();
		expect(mocks.search.mock.calls[0][1]).toEqual({ caseId, actorId: 7, question: 'fixture question', jurisdiction: 'ca' });
		expect((await call({ question: '', jurisdiction: 'ca' })).code).toBe(400);
		expect((await call({ question: 'q', jurisdiction: 'ca' }, null)).code).toBe(401);
	});
});
