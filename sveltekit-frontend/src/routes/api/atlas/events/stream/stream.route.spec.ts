// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GET } from './+server.js';
import { atlasAgentEventV1Schema } from '$lib/contracts/atlas-agent-event-v1.js';

describe('GET /api/atlas/events/stream', () => {
	it('rejects unauthenticated requests with 401', async () => {
		const res = await GET({
			locals: {},
			request: new Request('http://localhost/api/atlas/events/stream')
		} as Parameters<typeof GET>[0]);
		expect(res.status).toBe(401);
	});

	it('streams valid AtlasAgentEventV1 SSE frames and honors Last-Event-ID', async () => {
		const res = await GET({
			locals: { user: { id: '1', role: 'admin' } },
			request: new Request('http://localhost/api/atlas/events/stream')
		} as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toContain('text/event-stream');

		const body = await res.text();
		expect(body).toContain('event: snapshot.end');
		const dataLines = body
			.split('\n')
			.filter((line) => line.startsWith('data: '))
			.map((line) => JSON.parse(line.slice(6)));
		const agentEvents = dataLines.filter((d) => d?.schema === 'atlas.agent-event.v1');
		for (const evt of agentEvents) {
			expect(atlasAgentEventV1Schema.safeParse(evt).success).toBe(true);
		}
		if (agentEvents.length >= 2) {
			const resReplay = await GET({
				locals: { user: { id: '1', role: 'admin' } },
				request: new Request('http://localhost/api/atlas/events/stream', {
					headers: { 'Last-Event-ID': agentEvents[0].eventId }
				})
			} as Parameters<typeof GET>[0]);
			const replayBody = await resReplay.text();
			expect(replayBody).not.toContain(`id: ${agentEvents[0].eventId}`);
			expect(replayBody).toContain(`id: ${agentEvents[1].eventId}`);
		}
	});
});
