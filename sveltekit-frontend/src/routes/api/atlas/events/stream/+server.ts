/**
 * Read-only SSE endpoint streaming validated `AtlasAgentEventV1` status
 * envelopes derived from existing receipts/logs (no DB writes, no LLM calls,
 * no raw vectors/tensors). Reuses canonical `createSSEResponse`.
 */
import type { RequestHandler } from './$types';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createSSEResponse, type SSEEvent } from '$lib/server/streaming/sse-contract.js';
import { findRepoRoot } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
import {
	atlasAgentEventV1Schema,
	type AtlasAgentEventV1
} from '$lib/contracts/atlas-agent-event-v1.js';

const sha256Prefixed = (bytes: Buffer | string) =>
	'sha256:' + createHash('sha256').update(bytes).digest('hex');

async function loadCurrentStatusEvents(root: string): Promise<AtlasAgentEventV1[]> {
	const events: AtlasAgentEventV1[] = [];
	const nowIso = new Date().toISOString();

	// 1. Read DSPy 3.5.0 JSONAdapter canary receipt (read-only)
	try {
		const canaryPath = join(root, '.tmp', 'review', 'dspy-json-adapter-8090-canary-v1.json');
		const raw = await readFile(canaryPath);
		const parsed = JSON.parse(raw.toString('utf8')) as { status?: string; elapsedMs?: number };
		events.push(
			atlasAgentEventV1Schema.parse({
				schema: 'atlas.agent-event.v1',
				eventId: 'receipt-dspy-json-adapter-canary-v1',
				sequence: 1,
				timestamp: nowIso,
				taskId: 'dspy-json-adapter-canary-v1',
				contextId: 'ctx-admin-atlas',
				correlationId: 'corr-dspy-canary-v1',
				agentId: 'dspy-eval-agent',
				eventType: 'validation.completed',
				severity: 'success',
				message: `DSPy 3.5.0 JSONAdapter canary: ${parsed.status ?? 'PRESENT'} (PROPOSAL_ONLY, zero canonical admission)`,
				protocolState: 'COMPLETED',
				runtime: {
					dspyVersion: '3.5.0',
					gepaVersion: '0.1.4',
					modelId: 'ornith-1.5-9b',
					adapter: 'JSONAdapter'
				},
				evidence: {
					receiptId: 'dspy-json-adapter-8090-canary-v1',
					receiptSha256: sha256Prefixed(raw)
				},
				validation: {
					status: parsed.status ?? 'PROPOSAL_ONLY',
					canonicalAuthority: false,
					trainingEligible: false
				}
			})
		);
	} catch {
		// Receipt optional / absent.
	}

	// 2. Read :8100 switch log (read-only) — never claim b2f3f976 promoted without proof.
	try {
		const logPath = join(root, '.tmp', 'atlas', 'eg2-b2f3-switch-2.log');
		const raw = await readFile(logPath);
		const text = raw.toString('utf8');
		const rolledBack = text.includes('ROLLBACK_HEALTHY');
		events.push(
			atlasAgentEventV1Schema.parse({
				schema: 'atlas.agent-event.v1',
				eventId: rolledBack ? 'deploy-8100-b2f3-rolled-back-v1' : 'deploy-8100-b2f3-in-progress-v1',
				sequence: 2,
				timestamp: nowIso,
				taskId: 'deploy-8100-b2f3',
				contextId: 'ctx-admin-atlas',
				correlationId: 'corr-8100-b2f3',
				agentId: 'deployment-agent',
				eventType: rolledBack ? 'rollback.completed' : 'deployment.progress',
				severity: rolledBack ? 'warning' : 'info',
				message: rolledBack
					? ':8100 b2f3f976 switch failed (503) and auto-rolled back to the previous healthy pair.'
					: ':8100 b2f3f976 deployment log present; promotion not yet proven.',
				protocolState: rolledBack ? 'FAILED' : 'WORKING',
				workflowState: rolledBack ? 'ROLLED_BACK' : 'VALIDATING',
				runtime: {
					serviceId: 'legal-ai-go-retrieval:8100'
				},
				evidence: {
					receiptId: 'eg2-b2f3-switch-2.log',
					receiptSha256: sha256Prefixed(raw)
				},
				validation: {
					status: rolledBack ? 'ROLLED_BACK_HEALTHY' : 'PENDING_VALIDATION',
					canonicalAuthority: false,
					trainingEligible: false
				}
			})
		);
	} catch {
		// Switch log optional / absent.
	}

	return events;
}

export const GET: RequestHandler = async ({ locals, request }) => {
	if (!locals.user) {
		return new Response(JSON.stringify({ error: 'Authentication required' }), {
			status: 401,
			headers: { 'content-type': 'application/json' }
		});
	}

	const lastEventId = request.headers.get('last-event-id')?.trim() || '';
	const root = findRepoRoot();
	const events = await loadCurrentStatusEvents(root);

	async function* stream(): AsyncGenerator<SSEEvent, void, unknown> {
		let skip = lastEventId.length > 0;
		for (const evt of events) {
			if (skip) {
				if (evt.eventId === lastEventId) skip = false;
				continue;
			}
			yield {
				id: evt.eventId,
				event: evt.eventType,
				data: evt
			};
		}
		yield {
			event: 'snapshot.end',
			data: { count: events.length, lastEventId: events.at(-1)?.eventId ?? null }
		};
	}

	return createSSEResponse(stream(), { timeout: 15_000, keepAliveInterval: 10_000 });
};
