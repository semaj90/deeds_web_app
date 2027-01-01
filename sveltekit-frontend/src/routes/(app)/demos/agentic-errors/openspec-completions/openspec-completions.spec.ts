import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GET } from './+server.js';
import { GET as GET_EVENTS } from './events/+server.js';
import { appendTaskAttemptReceipt } from '$lib/server/atlas/openspec-board/receipt-store.js';

const authenticatedLocals = { user: { id: 1, role: 'admin' } };

describe('OpenSpec task progress read route', () => {
	it('returns ledger counts, advisory insights, and bounded receipt summaries', async () => {
		const response = await GET({ url: new URL('http://localhost/demos/agentic-errors/openspec-completions'), locals: authenticatedLocals } as Parameters<typeof GET>[0]);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.available).toBe(true);
		expect(body.version).toEqual(expect.any(String));
		expect(body.progress.length).toBeGreaterThan(0);
		for (const row of body.progress) {
			expect(row.total).toBe(row.done + row.partial + row.open);
		}
		expect(body.insights).toContain('Checkbox totals describe task-ledger state; they do not prove implementation or acceptance.');
		expect(body.receipts.length).toBeLessThanOrEqual(50);
		for (const receipt of body.receipts) {
			expect(receipt).toHaveProperty('logicalTaskKey');
			expect(receipt).not.toHaveProperty('patches');
			expect(receipt).not.toHaveProperty('hiddenThoughts');
		}
	});

	it('returns a stable not-modified shape for a matching version', async () => {
		const first = await GET({ url: new URL('http://localhost/demos/agentic-errors/openspec-completions'), locals: authenticatedLocals } as Parameters<typeof GET>[0]);
		const version = (await first.json()).version;
		const second = await GET({ url: new URL(`http://localhost/demos/agentic-errors/openspec-completions?v=${encodeURIComponent(version)}`), locals: authenticatedLocals } as Parameters<typeof GET>[0]);
		const body = await second.json();
		expect(body).toMatchObject({ version, available: true, tasks: null, progress: null, receipts: null, insights: null });
	});

	it('streams the current snapshot over SSE and closes when the client cancels', async () => {
		const request = new Request('http://localhost/demos/agentic-errors/openspec-completions/events');
		const response = await GET_EVENTS({
			url: new URL(request.url),
			request,
			fetch,
			locals: authenticatedLocals
		} as Parameters<typeof GET_EVENTS>[0]);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		const reader = response.body!.getReader();
		const frame = await reader.read();
		const text = new TextDecoder().decode(frame.value);
		expect(text).toContain('event: taskboard-snapshot');
		expect(text).toContain('"available":true');
		expect(text).toContain('id: ');
		await reader.cancel();
	});

	it('reads receipts from the same configured reports directory as the receipt writer', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'openspec-completions-'));
		const previousReportsDir = process.env.ATLAS_REPORTS_DIR;
		try {
			await writeFile(join(directory, 'openspec-execution-controller-v1.json'), '{}\n', 'utf8');
			process.env.ATLAS_REPORTS_DIR = directory;
			await appendTaskAttemptReceipt({
				logicalTaskKey: 'route-configured-receipt-test',
				taskRevision: 'sha256:test-revision',
				result: 'BLOCKED',
				blockerClass: 'NEEDS_OPERATOR_DECISION',
				evidenceRefs: ['test://configured-reports-dir']
			});

			const response = await GET({ url: new URL('http://localhost/demos/agentic-errors/openspec-completions'), locals: authenticatedLocals } as Parameters<typeof GET>[0]);
			const body = await response.json();
			expect(response.status).toBe(200);
			expect(body.receipts).toContainEqual(expect.objectContaining({
				logicalTaskKey: 'route-configured-receipt-test',
				taskRevision: 'sha256:test-revision',
				result: 'BLOCKED'
			}));
		} finally {
			if (previousReportsDir === undefined) delete process.env.ATLAS_REPORTS_DIR;
			else process.env.ATLAS_REPORTS_DIR = previousReportsDir;
			await rm(directory, { recursive: true, force: true });
		}
	});

	it('denies anonymous snapshot and SSE requests with the stable unavailable shape', async () => {
		const url = new URL('http://localhost/demos/agentic-errors/openspec-completions');
		const snapshot = await GET({ url, locals: { user: null } } as Parameters<typeof GET>[0]);
		const snapshotBody = await snapshot.json();
		expect(snapshot.status).toBe(401);
		expect(snapshotBody).toEqual({ version: '', tasks: null, progress: [], receipts: [], insights: [], available: false });

		const request = new Request(`${url}/events`);
		const events = await GET_EVENTS({ url: new URL(request.url), request, fetch, locals: { user: null } } as Parameters<typeof GET_EVENTS>[0]);
		expect(events.status).toBe(401);
		expect(events.headers.get('content-type')).toContain('application/json');
		expect(await events.json()).toEqual(snapshotBody);
	});
});
