// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeCase: vi.fn(), execute: vi.fn(), resolveTarget: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.authorizeCase }));
vi.mock('$lib/server/db/client.js', () => ({
	pgRows: (result: { rows?: unknown[] } | unknown[]) => Array.isArray(result) ? result : result.rows ?? [],
	db: { execute: mocks.execute }
}));
vi.mock('$lib/server/llm/runtime-contract.js', () => ({ resolveLlamaInferenceTarget: mocks.resolveTarget }));

import { POST } from './+server.js';

function event(body: string, user: { id: string } | null = { id: '10' }) {
	return {
		request: new Request('http://localhost/api/ai/yorha/context-chat', {
			method: 'POST', headers: { 'content-type': 'application/json' }, body
		}),
		locals: { user: user ?? undefined }
	} as never;
}

describe('POST /api/ai/yorha/context-chat', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.authorizeCase.mockResolvedValue({ id: '986b5214-1962-43b2-aff9-c132cdf21e69' });
		mocks.execute.mockResolvedValue({ rows: [{ title: 'Authorized case', status: 'open' }] });
		mocks.resolveTarget.mockResolvedValue({ baseUrl: 'http://llama.test', model: 'gemma4-test' });
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
			model: 'gemma4-test', choices: [{ message: { content: 'A bounded answer.' } }]
		}), { status: 200, headers: { 'content-type': 'application/json' } })));
	});
	afterEach(() => vi.unstubAllGlobals());

	it('rejects unauthenticated and malformed requests before model calls', async () => {
		expect((await POST(event('{', null))).status).toBe(401);
		expect((await POST(event('{'))).status).toBe(400);
		expect(mocks.resolveTarget).not.toHaveBeenCalled();
	});

	it('denies an unowned case before loading case text or calling inference', async () => {
		mocks.authorizeCase.mockResolvedValueOnce(null);
		const response = await POST(event(JSON.stringify({ caseId: '986b5214-1962-43b2-aff9-c132cdf21e69', message: 'Summarize it.' })));
		expect(response.status).toBe(404);
		expect(mocks.execute).not.toHaveBeenCalled();
		expect(mocks.resolveTarget).not.toHaveBeenCalled();
	});

	it('sends the original query to the resolved model and returns no invented proposals', async () => {
		const fetchMock = vi.mocked(fetch);
		const response = await POST(event(JSON.stringify({ caseId: '986b5214-1962-43b2-aff9-c132cdf21e69', message: 'Check chain of custody.' })));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ response: 'A bounded answer.', context: { proposals: [], suggestions: [], model: 'gemma4-test' } });
		expect(fetchMock).toHaveBeenCalledWith('http://llama.test/v1/chat/completions', expect.objectContaining({
			body: expect.stringContaining('Check chain of custody.')
		}));
	});

	it('rejects malformed and empty upstream outputs rather than returning success', async () => {
		vi.mocked(fetch).mockResolvedValueOnce(new Response('not-json', { status: 200 }));
		expect((await POST(event(JSON.stringify({ message: 'question' })))).status).toBe(502);
		vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: ' ' } }] }), { status: 200 }));
		expect((await POST(event(JSON.stringify({ message: 'question' })))).status).toBe(502);
	});

	it('maps inference timeouts to 504', async () => {
		vi.mocked(fetch).mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
		expect((await POST(event(JSON.stringify({ message: 'question' })))).status).toBe(504);
	});
});
