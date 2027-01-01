// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), results: [] as unknown[][], inserted: [] as unknown[], read: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.access }));
vi.mock('$lib/server/storage/seaweed.js', () => ({ getFileFromSeaweed: mocks.read }));
vi.mock('$lib/server/db/client', () => {
	const query = (): unknown => {
		const chain: Record<string, unknown> = {};
		for (const name of ['from', 'where', 'orderBy', 'innerJoin']) chain[name] = () => chain;
		chain.limit = async () => mocks.results.shift() ?? [];
		return chain;
	};
	return {
		db: {
			select: query,
			insert: () => ({
				values: (value: unknown) => {
					mocks.inserted.push(value);
					const done = Promise.resolve();
					return Object.assign(done, { onConflictDoNothing: () => ({ returning: async () => [{ id: 'new' }] }) });
				}
			})
		}
	};
});

import { GET, POST } from './+server.js';
import { POST as DECIDE } from './[observationId]/decisions/+server.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const evidenceId = '22222222-2222-4222-8222-222222222222';
const observationId = '33333333-3333-4333-8333-333333333333';
const revision = `sha256:${'a'.repeat(64)}`;
const source = { hash: revision, fileUrl: '', fileName: 'a.txt', mimeType: 'text/plain', fileType: null, text: 'Seen at the north gate.' };
const report = {
	kind: 'REPORTED_PLACE', evidenceId, sourceRevision: revision, reportType: 'EYEWITNESS_REPORTED',
	latitude: 10, longitude: 20, mention: 'north gate', span: { startChar: 12, endChar: 22 }
};
const event = (body?: unknown, user: unknown = { id: '7' }) => ({
	params: { id: caseId, observationId },
	locals: { user },
	request: new Request('http://x', { method: 'POST', body: JSON.stringify(body ?? {}) })
}) as never;
const read = async (response: Response) => ({ code: response.status, body: await response.json() });

describe('case location observations routes', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.results.length = 0;
		mocks.inserted.length = 0;
		mocks.access.mockResolvedValue({ id: caseId });
	});

	it('denies a user without access to the case on all three methods, writing nothing', async () => {
		mocks.access.mockResolvedValue(null);
		expect((await read(await GET(event()))).body).toEqual({ observations: [], evidence: [], available: false });
		expect((await POST(event(report))).status).toBe(404);
		expect((await DECIDE(event({ decision: 'CONFIRMED', reason: 'x' }))).status).toBe(404);
		expect((await POST(event(report, null))).status).toBe(401);
		expect(mocks.inserted).toHaveLength(0);
	});

	it('refuses evidence from another case, a stale revision and a span that does not match', async () => {
		mocks.results.push([]);
		expect((await read(await POST(event(report)))).body.error).toBe('EVIDENCE_NOT_IN_CASE');
		mocks.results.push([{ ...source, hash: `sha256:${'b'.repeat(64)}` }]);
		expect((await read(await POST(event(report)))).body.error).toBe('STALE_SOURCE_REVISION');
		mocks.results.push([source]);
		expect((await read(await POST(event({ ...report, span: { startChar: 0, endChar: 10 } })))).body.error).toBe('SPAN_DOES_NOT_MATCH_TEXT');
		expect(mocks.inserted).toHaveLength(0);
	});

	it('appends a report bound to the case, actor, revision and text span', async () => {
		mocks.results.push([source]);
		expect((await POST(event(report))).status).toBe(201);
		expect(mocks.inserted[0]).toMatchObject({
			caseId, evidenceId, createdBy: 7, sourceRevision: revision, startChar: 12, endChar: 22,
			reportType: 'EYEWITNESS_REPORTED', observationSha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/)
		});
	});

	it('copies coordinates only into a confirmation, and will not confirm a stale observation', async () => {
		const row = { latitude: 10, longitude: 20, sourceRevision: revision, hash: revision };
		mocks.results.push([row], [row], [{ ...row, hash: `sha256:${'b'.repeat(64)}` }], []);
		await DECIDE(event({ decision: 'CONFIRMED', reason: 'matches survey' }));
		await DECIDE(event({ decision: 'DISPUTED', reason: 'second account differs' }));
		expect(mocks.inserted).toMatchObject([
			{ decision: 'CONFIRMED', latitude: 10, longitude: 20, reviewerId: 7 },
			{ decision: 'DISPUTED', latitude: null, longitude: null }
		]);
		expect((await DECIDE(event({ decision: 'CONFIRMED', reason: 'x' }))).status).toBe(409);
		expect((await DECIDE(event({ decision: 'REJECTED', reason: 'x' }))).status).toBe(404);
		expect(mocks.inserted).toHaveLength(2);
	});
});
