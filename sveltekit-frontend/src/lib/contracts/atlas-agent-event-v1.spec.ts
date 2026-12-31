import { describe, expect, it } from 'vitest';
import {
	atlasAgentEventV1Schema,
	mergeAgentEventsSafeV1,
	type AtlasAgentEventV1
} from './atlas-agent-event-v1.js';

const baseEvent = (overrides: Partial<AtlasAgentEventV1> = {}): AtlasAgentEventV1 => ({
	schema: 'atlas.agent-event.v1',
	eventId: 'evt-1',
	sequence: 1,
	timestamp: '2026-12-30T21:55:00Z',
	taskId: 'task-dspy-eval-01',
	contextId: 'ctx-admin-atlas',
	correlationId: 'corr-001',
	agentId: 'dspy-eval-agent',
	eventType: 'task.status',
	severity: 'info',
	message: 'DSPy 3.5.0 JSONAdapter canary submitted',
	protocolState: 'SUBMITTED',
	runtime: {
		dspyVersion: '3.5.0',
		gepaVersion: '0.1.4',
		modelId: 'ornith-1.5-9b',
		adapter: 'JSONAdapter'
	},
	validation: {
		status: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		trainingEligible: false
	},
	...overrides
});

describe('atlasAgentEventV1Schema & mergeAgentEventsSafeV1', () => {
	it('validates a compliant A2A + Parent Atlas event and rejects invalid receipt digests', () => {
		expect(atlasAgentEventV1Schema.safeParse(baseEvent()).success).toBe(true);
		const badDigest = baseEvent({
			evidence: { receiptId: 'r-1', receiptSha256: 'not-a-sha256' }
		});
		expect(atlasAgentEventV1Schema.safeParse(badDigest).success).toBe(false);
	});

	it('deduplicates repeated eventIds and drops out-of-order task.status regressions', () => {
		const e1 = baseEvent({ eventId: 'evt-1', sequence: 1, protocolState: 'SUBMITTED' });
		const e2 = baseEvent({ eventId: 'evt-2', sequence: 3, workflowState: 'ROLLED_BACK', protocolState: 'FAILED', severity: 'warning' });
		const dup = baseEvent({ eventId: 'evt-2', sequence: 3, message: 'duplicate' });
		const stale = baseEvent({ eventId: 'evt-stale', sequence: 2, protocolState: 'WORKING' });

		const merged = mergeAgentEventsSafeV1([e1, e2], [dup, stale]);
		expect(merged.map((e) => e.eventId)).toEqual(['evt-1', 'evt-2']);
	});

	it('validates structured intent and verification event types with receipt evidence', () => {
		const intentEvt = baseEvent({
			eventId: 'evt-intent-1',
			eventType: 'intent.classified',
			message: 'Ordered intent proposal: EXPLAIN -> REVIEW (READ_ONLY)'
		});
		const verFailEvt = baseEvent({
			eventId: 'evt-ver-1',
			eventType: 'verification.failed',
			severity: 'warning',
			protocolState: 'FAILED',
			message: 'KernelDagCandidate 3/3 proposals failed numeric edge-case verification',
			evidence: {
				receiptId: 'kernel-dag-verified-repair-receipt-v1',
				receiptSha256: 'sha256:61e587d232580ac86bd00f8a9d73dffe1b350e3324d2683e3679a393887e3b1d'
			}
		});
		expect(atlasAgentEventV1Schema.safeParse(intentEvt).success).toBe(true);
		expect(atlasAgentEventV1Schema.safeParse(verFailEvt).success).toBe(true);
	});
});
