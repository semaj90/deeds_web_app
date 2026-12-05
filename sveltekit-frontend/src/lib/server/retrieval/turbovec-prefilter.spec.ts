import { afterEach, describe, expect, it, vi } from 'vitest';
import { turbovecSearch } from './turbovec-prefilter.js';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('turbovecSearch response validation', () => {
	it('preserves shaped provenance and drops malformed rows without granting fusion identity', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
			backend: 'python',
			candidates: [
				{
					id: 'point-1',
					score: 0.91,
					cluster: 4,
					identity: {
						packetKey: 'packet-advisory',
						sourceRef: 'src/a.ts',
						sourceRevision: 'sha256:source',
						workspaceRevision: 'sha256:workspace',
						unexpectedAuthority: true,
					},
				},
				{ id: 'bad-score', score: '0.4', cluster: 1 },
				{ id: '', score: 0.5, cluster: 1 },
			],
		}), { status: 200, headers: { 'content-type': 'application/json' } })));

		const result = await turbovecSearch(Array.from({ length: 64 }, () => 0.25), {
			baseUrl: 'http://fixture.invalid',
			useGrpc: false,
		});

		expect(result.backend).toBe('python');
		expect(result.candidates).toEqual([{
			id: 'point-1',
			score: 0.91,
			cluster: 4,
			identity: {
				packetKey: 'packet-advisory',
				sourceRef: 'src/a.ts',
				sourceRevision: 'sha256:source',
				workspaceRevision: 'sha256:workspace',
			},
		}]);
	});
});
