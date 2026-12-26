// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EVIDENCE_SYNTHESIS_PROMPT_REVISION } from '$lib/server/analysis/analysis-cache-identity-v1.js';

const mocks = vi.hoisted(() => ({ execute: vi.fn(), get: vi.fn(), set: vi.fn(), memory: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({ db: { execute: mocks.execute }, pgRows: (value: unknown) => value }));
vi.mock('$lib/server/db/client', () => ({ db: { execute: mocks.execute }, pgRows: (value: unknown) => value }));
vi.mock('$lib/server/redis.js', () => ({ getRedis: () => ({ get: mocks.get }), redis: { get: mocks.get } }));
vi.mock('$lib/server/cache.js', () => ({ getFromMemoryCache: mocks.memory, setCache: mocks.set }));

vi.mock('$lib/server/ai/local-llama-provider.js', () => ({ LOCAL_VLM_MODEL: 'model-a' }));

const { GET } = await import('./+server.js');
const evidenceId = '11111111-1111-4111-8111-111111111111';
const oldRevision = `sha256:${'a'.repeat(64)}`;
const newRevision = `sha256:${'b'.repeat(64)}`;

const call = () =>
	GET({
		url: new URL(`http://localhost/api/evidence/analysis/cache?evidenceId=${evidenceId}`),
		locals: { user: { id: '7' } }
	} as never) as Promise<Response>;

beforeEach(() => {
	vi.clearAllMocks();
	mocks.get.mockResolvedValue(null);
	mocks.set.mockResolvedValue(undefined);
	mocks.memory.mockReturnValue({ found: false });
});

describe('GET /api/evidence/analysis/cache', () => {
	it('checks access before any cache lookup', async () => {
		mocks.execute.mockResolvedValueOnce([{ authorized: false, revision_scope: newRevision }]);
		const response = await call();
		expect(response.status).toBe(404);
		expect(mocks.memory).not.toHaveBeenCalled();
		expect(mocks.get).not.toHaveBeenCalled();
	});

	it('keys the cache by source revision and drops analysis of earlier bytes or an older model', async () => {
		const row = (id: string, sourceRevision?: string, synthesisModel = 'model-a') => ({
			id,
			result: sourceRevision ? {
						yolo: null,
						synthesis: {},
						analysisIdentity: {
							sourceRevision,
							detectorRevision: 'unpinned',
							synthesisModel,
							promptRevision: EVIDENCE_SYNTHESIS_PROMPT_REVISION
						}
					}
				: {},
			current_source_revision: newRevision
		});
		mocks.execute
			.mockResolvedValueOnce([{ authorized: true, revision_scope: newRevision }])
			.mockResolvedValueOnce([row('current', newRevision), row('stale', oldRevision), row('old-model', newRevision, 'model-old'), row('legacy')]);
		const body = await (await call()).json();
		expect(body.data.map((r: { id: string; revision_state: string }) => [r.id, r.revision_state])).toEqual([
			['current', 'CURRENT'],
			['legacy', 'UNVERIFIED']
		]);
		expect(mocks.get.mock.calls[0][0]).toContain(newRevision);
		expect(mocks.set.mock.calls[0][0]).toBe(mocks.get.mock.calls[0][0]);
	});
});
