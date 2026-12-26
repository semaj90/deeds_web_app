// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), evidenceRows: vi.fn(), segmentRows: vi.fn(), chat: vi.fn() }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.authorize }));
vi.mock('$lib/server/ollama.js', () => ({ bifrostChat: mocks.chat }));
vi.mock('$lib/server/db/client.js', () => ({ db: { select: () => ({ from: () => ({ where: () => ({
	then: (resolve: (rows: unknown) => void, reject: (error: unknown) => void) => mocks.evidenceRows().then(resolve, reject),
	orderBy: () => ({ limit: mocks.segmentRows }),
}) }) }) } }));

import { POST } from './+server.js';

const caseId = '00000000-0000-4000-8000-0000000000bb';
const evidenceId = '00000000-0000-4000-8000-0000000000aa';
const sourceRevision = `sha256:${'a'.repeat(64)}`;
const segment = { id: 'seg-1', evidenceId, startMs: 1000, endMs: 4000, text: 'I heard the door.', sourceRevision };
const cite = (patch: Record<string, unknown> = {}) => ({
	source: 'transcript_segment', evidence_id: evidenceId, source_revision: sourceRevision, start_ms: 1000, end_ms: 4000, ...patch,
});
const actor = { actor_id: 'a1', role: 'unknown', label: 'Unidentified speaker' };
const event = (id: string, citations: unknown[]) => ({
	id, time_s: 0, duration_s: 3, who: [actor], what: 'A speaker reports a door sound.', how: 'Check the recording.',
	action: 'idle', confidence: 'low', kind: 'measured', citations,
});
const answer = (events: unknown[]) => JSON.stringify({
	scene_id: 's1', title: 'Draft', duration_s: 20, environment: { city: 'unspecified' }, actors: [actor], events,
});
async function call(body: Record<string, unknown> = {}) {
	const response = await POST({
		locals: { user: { id: '7' } }, fetch,
		request: new Request('http://x', { method: 'POST', body: JSON.stringify({ narrative: 'Review', caseId, evidenceIds: [evidenceId], ...body }) }),
	} as never);
	return response.json();
}

describe('scene-intent cited beats', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.authorize.mockResolvedValue({ id: caseId });
		mocks.evidenceRows.mockResolvedValue([{ id: evidenceId, hash: 'a'.repeat(64) }]);
		mocks.segmentRows.mockResolvedValue([segment]);
	});

	it('keeps cited beats as hypotheses and returns rejected beats and the raw output', async () => {
		const raw = answer([
			event('cited', [cite()]), event('uncited', []), event('invented', [cite({ start_ms: 9000, end_ms: 9500 })]),
			event('stale', [cite({ source_revision: `sha256:${'b'.repeat(64)}` })]),
		]);
		mocks.chat.mockResolvedValue(raw);
		const body = await call();
		expect(body.ok).toBe(true);
		expect(body.sceneIntent.events.map(({ id, kind }: { id: string; kind: string }) => [id, kind])).toEqual([['cited', 'hypothesis']]);
		expect(body.beatReview.rejected.map(({ eventId, reason }: { eventId: string; reason: string }) => [eventId, reason])).toEqual([
			['uncited', 'UNCITED'], ['invented', 'CITATION_NOT_SUPPLIED'], ['stale', 'SOURCE_REVISION_MISMATCH'],
		]);
		expect(body.diagnostics.rawOutput).toBe(raw);
		expect(mocks.chat.mock.calls[0][0][1].content).toContain('I heard the door.');
	});

	it('returns the labelled fixture when no beat is cited', async () => {
		mocks.chat.mockResolvedValue(answer([event('uncited', [])]));
		const body = await call();
		expect(body).toMatchObject({ ok: false, source: 'fixture-degraded', diagnostics: { parseError: 'NO_CITED_BEATS' } });
		expect(body.beatReview.rejected).toHaveLength(1);
	});

	it('never sends transcript text for a case the user does not own, or from an old revision', async () => {
		mocks.chat.mockResolvedValue(answer([event('uncited', [])]));
		mocks.authorize.mockResolvedValue(null);
		const body = await call();
		expect(body.beatReview).toBeUndefined();
		expect(body.beatReviewSkipped).toBe('CASE_NOT_AVAILABLE');
		mocks.authorize.mockResolvedValue({ id: caseId });
		mocks.segmentRows.mockResolvedValue([{ ...segment, sourceRevision: `sha256:${'c'.repeat(64)}` }]);
		expect((await call()).beatReviewSkipped).toBe('NO_CURRENT_SEGMENTS');
		for (const [messages] of mocks.chat.mock.calls) expect(messages[1].content).not.toContain('I heard the door.');
	});

	it('says the citation check did not run when the transcript lookup fails', async () => {
		mocks.chat.mockResolvedValue(answer([event('uncited', [])]));
		mocks.segmentRows.mockRejectedValue(new Error('database down'));
		const body = await call();
		expect(body.beatReview).toBeUndefined();
		expect(body.beatReviewSkipped).toBe('LOOKUP_FAILED');
	});
});
