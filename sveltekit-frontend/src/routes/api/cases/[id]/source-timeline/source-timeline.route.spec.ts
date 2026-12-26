import { flushSync, mount, unmount } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorized: true, rows: [] as unknown[] }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: vi.fn(async () => (mocks.authorized ? { id: 'case' } : null)) }));
vi.mock('$lib/server/db/client.js', () => {
	const chain = { select: () => chain, from: () => chain, where: () => chain, orderBy: () => chain, limit: async () => mocks.rows };
	return { db: chain };
});

import { VIDEO_EVENT_FUSION_BUCKET_MS_V1, VIDEO_EVENT_FUSION_REVISION_V1, videoEventTimelineV1Schema } from '$lib/server/features/evidence/video/video-event-fusion-v1.js';
import CaseSourceTimeline from '$lib/components/evidence/CaseSourceTimeline.svelte';
import { GET, POST } from './+server.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const uuid = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const event = (n: number, startMs: number, reviewStatus = 'APPROVED') => ({ eventId: uuid(n), startMs, endMs: startMs + 1000, label: `event ${n}`, reviewStatus });

/** The event schema has its own specs; here only the fields the loader reads matter. */
function video(n: number, events: unknown[], sourceHash = 'a'.repeat(64)) {
	return {
		id: uuid(n), title: `Camera ${n}`, hash: 'a'.repeat(64),
		eventTimeline: {
			schema: 'atlas.video-event-timeline.v1', processingRevision: VIDEO_EVENT_FUSION_REVISION_V1, bucketWidthMs: VIDEO_EVENT_FUSION_BUCKET_MS_V1,
			evidenceId: uuid(n), caseId, sourceRevision: `sha256:${sourceHash}`, events,
		},
	};
}
type Args = Parameters<typeof POST>[0];
const get = (user: unknown = { id: '7' }) => GET({ params: { id: caseId }, locals: { user } } as unknown as Args) as Promise<Response>;
const post = (body: unknown) => POST({
	params: { id: caseId }, locals: { user: { id: '7' } },
	request: new Request('http://t/', { method: 'POST', body: JSON.stringify(body) }),
} as unknown as Args) as Promise<Response>;
const revision = `sha256:${'a'.repeat(64)}`;
const proposal = {
	proposalId: uuid(90), from: { laneId: `video:${uuid(1)}`, eventId: uuid(11), edge: 'start' }, to: { laneId: `video:${uuid(2)}`, eventId: uuid(21), edge: 'start' },
	fromSourceRevision: revision, toSourceRevision: revision, statedOffsetMs: null, matchUncertaintyMs: 500, rationale: 'Same door slam',
};

beforeEach(() => {
	mocks.authorized = true;
	mocks.rows = [video(1, [event(11, 5000), event(12, 1000, 'UNREVIEWED_PROPOSAL')]), video(2, [event(21, 2000)])];
	vi.spyOn(videoEventTimelineV1Schema, 'safeParse').mockImplementation((value) => ({ success: true, data: value }) as never);
});

describe('case source timeline', () => {
	it('keeps one unaligned lane per video with only approved events', async () => {
		const { timeline, laneTitles } = await (await get()).json();
		expect(timeline.lanes.map((lane: { events: unknown[] }) => lane.events.length)).toEqual([1, 1]);
		expect(timeline.lanes[0]).toMatchObject({ timeBasis: 'MEDIA_ELAPSED', uncertaintyMs: null });
		expect(timeline.unalignedLaneIds).toHaveLength(2);
		expect(timeline.alignedGroups).toEqual([]);
		expect(laneTitles[`video:${uuid(1)}`]).toBe('Camera 1');
	});

	it('leaves out a video whose events belong to an older file', async () => {
		mocks.rows = [video(1, [event(11, 5000)], 'b'.repeat(64))];
		const body = await (await get()).json();
		expect(body.timeline.lanes).toEqual([]);
		expect(body.excludedEvidenceIds).toEqual([uuid(1)]);
	});

	it('refuses signed-out users and other people\'s cases with the same shape', async () => {
		expect((await get(null)).status).toBe(401);
		mocks.authorized = false;
		const response = await get();
		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ timeline: null, laneTitles: {}, excludedEvidenceIds: [], truncated: false });
	});

	it('previews an offset as a proposal and never aligns the lanes', async () => {
		const { timeline } = await (await post({ proposals: [proposal] })).json();
		expect(timeline.offsets).toEqual([expect.objectContaining({ offsetMs: -3000, uncertaintyMs: null, state: 'PROPOSED' })]);
		expect(timeline.alignedGroups).toEqual([]);
	});

	it('rejects client-sent decisions or reviewer ids, and anchors that are not current', async () => {
		expect((await post({ proposals: [proposal], decisions: [] })).status).toBe(400);
		expect((await post({ proposals: [{ ...proposal, proposedBy: 1 }] })).status).toBe(400);
		expect((await post({ proposals: [{ ...proposal, from: { ...proposal.from, eventId: uuid(12) } }] })).status).toBe(409);
	});

	it('renders the lists separately and previews through the real handler', async () => {
		vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => (init?.body ? post(JSON.parse(String(init.body))) : get())));
		const view = mount(CaseSourceTimeline, { target: document.body, props: { caseId } });
		await vi.waitFor(() => { flushSync(); expect(document.querySelectorAll('[data-lane]')).toHaveLength(2); });
		const [from, to] = [...document.querySelectorAll('select')];
		from.value = `video:${uuid(1)}|${uuid(11)}`;
		to.value = `video:${uuid(2)}|${uuid(21)}`;
		for (const select of [from, to]) select.dispatchEvent(new Event('change', { bubbles: true }));
		const why = document.querySelector<HTMLInputElement>('input[maxlength]')!;
		why.value = 'Same door slam';
		why.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		await vi.waitFor(() => { flushSync(); expect(document.querySelector('[data-testid=offset-preview]')?.textContent).toMatch(/not saved or accepted[\s\S]*− 3 s[\s\S]*unknown/); });
		expect(document.querySelectorAll('[data-lane]')).toHaveLength(2);
		await unmount(view);
	});
});
