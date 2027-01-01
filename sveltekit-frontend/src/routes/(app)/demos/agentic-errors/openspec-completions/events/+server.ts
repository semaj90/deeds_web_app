import type { RequestHandler } from './$types';
import { GET as readSnapshot } from '../+server.js';

const POLL_INTERVAL_MS = 10_000;

/**
 * Streams changed OpenSpec board snapshots from the existing read-only owner.
 * This is change detection over the current snapshot, not a durable event log.
 */
export const GET: RequestHandler = async ({ request, url, fetch, locals }) => {
	if (!locals.user) {
		return new Response(JSON.stringify({ version: '', tasks: null, progress: [], receipts: [], insights: [], available: false }), {
			status: 401,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
		});
	}
	const encoder = new TextEncoder();
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let lastVersion = '';

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			const close = () => {
				if (closed) return;
				closed = true;
				if (timer) clearTimeout(timer);
				try { controller.close(); } catch { /* already closed by the client */ }
			};
			request.signal.addEventListener('abort', close, { once: true });

			const sendNext = async () => {
				if (closed) return;
				try {
					const snapshotUrl = new URL(url);
					if (lastVersion) snapshotUrl.searchParams.set('v', lastVersion);
					const response = await readSnapshot({ url: snapshotUrl, fetch, locals } as Parameters<typeof readSnapshot>[0]);
					const body = await response.json();
					if (body.available && body.version && body.version !== lastVersion) {
						lastVersion = body.version;
						controller.enqueue(encoder.encode(`id: ${lastVersion}\nevent: taskboard-snapshot\ndata: ${JSON.stringify(body)}\n\n`));
					}
				} catch {
					if (!closed) controller.enqueue(encoder.encode('event: stream-status\ndata: {"available":false}\n\n'));
				}
				if (!closed) timer = setTimeout(sendNext, POLL_INTERVAL_MS);
			};
			void sendNext();
		},
		cancel() {
			closed = true;
			if (timer) clearTimeout(timer);
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream; charset=utf-8',
			'cache-control': 'no-cache, no-transform',
			'connection': 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
