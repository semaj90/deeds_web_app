/**
 * Shared Zod-validated event envelope (`atlas.agent-event.v1`) for
 * DSPy 3.5.0, A2A agents, Go Retrieval (:8100), MCP (:8788), and the
 * SvelteKit /admin/atlas live notification center.
 *
 * Keeps standard A2A protocol states strictly separate from Parent Atlas
 * internal validation/rollback states. Never persists hidden thoughts,
 * raw KV cache, or tensors.
 */
import { z } from 'zod';

export const A2A_PROTOCOL_STATES_V1 = [
	'SUBMITTED',
	'WORKING',
	'INPUT_REQUIRED',
	'COMPLETED',
	'FAILED',
	'CANCELED'
] as const;
export type A2AProtocolStateV1 = (typeof A2A_PROTOCOL_STATES_V1)[number];

export const ATLAS_WORKFLOW_STATES_V1 = [
	'VALIDATING',
	'ROLLBACK_REQUIRED',
	'ROLLED_BACK'
] as const;
export type AtlasWorkflowStateV1 = (typeof ATLAS_WORKFLOW_STATES_V1)[number];

export const atlasAgentEventV1Schema = z.object({
	schema: z.literal('atlas.agent-event.v1'),
	eventId: z.string().min(1).max(128),
	sequence: z.number().int().nonnegative(),
	timestamp: z.string().datetime({ offset: true }),
	taskId: z.string().min(1).max(128),
	contextId: z.string().min(1).max(128),
	correlationId: z.string().min(1).max(128),
	agentId: z.string().min(1).max(128),
	eventType: z.enum([
		'task.status',
		'artifact.created',
		'tool.started',
		'tool.completed',
		'validation.completed',
		'approval.required',
		'service.health',
		'deployment.progress',
		'rollback.completed',
		'runtime.discovered',
		'intent.extracted',
		'intent.classified',
		'intent.ambiguous',
		'policy.approval_required',
		'retrieval.started',
		'retrieval.completed',
		'ace.packet.created',
		'repair.proposed',
		'verification.failed',
		'verification.passed'
	]),
	severity: z.enum(['info', 'success', 'warning', 'error']),
	message: z.string().min(1).max(1000),
	protocolState: z.enum(A2A_PROTOCOL_STATES_V1).optional(),
	workflowState: z.enum(ATLAS_WORKFLOW_STATES_V1).optional(),
	progress: z.object({
		completed: z.number().int().nonnegative(),
		total: z.number().int().nonnegative(),
		unit: z.string().min(1).max(32)
	}).strict().optional(),
	runtime: z.object({
		dspyVersion: z.string().max(32).optional(),
		gepaVersion: z.string().max(32).optional(),
		modelId: z.string().max(128).optional(),
		serviceId: z.string().max(128).optional(),
		adapter: z.string().max(128).optional()
	}).strict().optional(),
	evidence: z.object({
		receiptId: z.string().min(1).max(128),
		receiptSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
		workspaceRevision: z.string().max(128).optional(),
		sourceRevision: z.string().max(128).optional(),
		representationRevision: z.string().max(128).optional(),
		projectionRevision: z.string().max(128).optional()
	}).strict().optional(),
	validation: z.object({
		status: z.string().min(1).max(64),
		canonicalAuthority: z.boolean(),
		trainingEligible: z.boolean()
	}).strict().optional()
}).strict();

export type AtlasAgentEventV1 = z.infer<typeof atlasAgentEventV1Schema>;

/**
 * Reconciles incoming SSE/replay events with existing state:
 * - Deduplicates by `eventId`
 * - Drops out-of-order state regressions for the same `taskId` (lower `sequence`)
 * - Sorts ascending by `sequence`, then `eventId` for determinism
 */
export function mergeAgentEventsSafeV1(
	existing: readonly AtlasAgentEventV1[],
	incoming: readonly AtlasAgentEventV1[]
): AtlasAgentEventV1[] {
	const seenIds = new Set(existing.map((e) => e.eventId));
	const maxSeqByTask = new Map<string, number>();
	for (const e of existing) {
		const prev = maxSeqByTask.get(e.taskId) ?? -1;
		if (e.sequence > prev) maxSeqByTask.set(e.taskId, e.sequence);
	}

	const merged = [...existing];
	for (const evt of incoming) {
		if (seenIds.has(evt.eventId)) continue;
		const maxSeq = maxSeqByTask.get(evt.taskId) ?? -1;
		if (evt.eventType === 'task.status' && evt.sequence < maxSeq) continue;
		seenIds.add(evt.eventId);
		if (evt.sequence > maxSeq) maxSeqByTask.set(evt.taskId, evt.sequence);
		merged.push(evt);
	}

	return merged.sort((a, b) => a.sequence - b.sequence || a.eventId.localeCompare(b.eventId));
}
