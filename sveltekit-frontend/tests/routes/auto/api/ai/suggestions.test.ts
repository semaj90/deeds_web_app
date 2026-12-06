// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('$lib/server/retrieval/search-runtime.js', () => ({
	createSearchRuntime: () => ({ search: mocks.search })
}));

import { GET } from '../../../../../src/routes/api/ai/suggestions/+server.js';

function event(url: string, user: { id: string } | null = { id: '10' }) {
	return { request: new Request(url), locals: { user }, url: new URL(url), params: {} } as never;
}

describe('GET /api/ai/suggestions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.search.mockResolvedValue({ packets: [] });
	});
	afterEach(() => vi.unstubAllGlobals());

	it('requires an authenticated user', async () => {
		const response = await GET(event('http://localhost/api/ai/suggestions?query=source&currentRoute=%2Fadmin%2Fatlas', null));
		expect(response.status).toBe(401);
		expect(mocks.search).not.toHaveBeenCalled();
	});

	it('does not retrieve codebase evidence from non-Parent-Atlas routes', async () => {
		const response = await GET(event('http://localhost/api/ai/suggestions?query=source&currentRoute=%2Fcases%2Fabc'));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ proposals: [], suggestions: [], reason: 'ROUTE_NOT_IN_PARENT_ATLAS_RECOMMENDATION_SCOPE' });
		expect(mocks.search).not.toHaveBeenCalled();
	});

	it('returns no invented suggestions when SearchRuntime has no qualified candidates', async () => {
		const response = await GET(event('http://localhost/api/ai/suggestions?query=source&currentRoute=%2Fadmin%2Fatlas'));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ proposals: [], suggestions: [], reason: 'NO_QUALIFIED_RETRIEVAL_CANDIDATES', proposalAuthority: 'PROPOSAL_ONLY' });
	});

	it('returns deterministic proposal-only candidates for canonical revision-pinned SearchRuntime hits', async () => {
		mocks.search.mockResolvedValue({ packets: [{
			packetKey: 'packet-1', sourceRef: 'scripts/atlas/search.mts', identityStatus: 'canonical',
			sourceRevision: `sha256:${'a'.repeat(64)}`, workspaceRevision: `sha256:${'b'.repeat(64)}`,
			score: 0.8, title: 'Search pipeline'
		}] });
		const url = 'http://localhost/api/ai/suggestions?query=search&currentRoute=%2Fadmin%2Fatlas';
		const a = await (await GET(event(url))).json();
		const b = await (await GET(event(url))).json();
		expect(a).toEqual(b);
		expect(a.proposals).toHaveLength(1);
		expect(a.proposals[0]).toMatchObject({ actionId: 'AST_EXPAND', confidence: null, status: 'PROPOSAL_ONLY', executionAllowed: false });
		expect(a.suggestions).toEqual([a.proposals[0].title]);
		expect(mocks.search).toHaveBeenCalledTimes(2);
	});

	it('abstains on stale or projection-only hits', async () => {
		mocks.search.mockResolvedValue({ packets: [
			{ packetKey: 'old', sourceRef: 'src/a.ts', identityStatus: 'canonical', sourceRevision: 'stale', workspaceRevision: 'stale', score: 1 },
			{ packetKey: 'alias', sourceRef: 'src/b.ts', identityStatus: 'projection_exact', sourceRevision: `sha256:${'c'.repeat(64)}`, workspaceRevision: `sha256:${'d'.repeat(64)}`, score: 1 }
		] });
		const response = await GET(event('http://localhost/api/ai/suggestions?query=source&currentRoute=%2Fadmin%2Fatlas'));
		expect((await response.json()).proposals).toEqual([]);
	});
});
