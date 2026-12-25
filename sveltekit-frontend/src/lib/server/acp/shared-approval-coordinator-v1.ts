/**
 * Shared Persistent Approval Coordinator (`A2A-APPROVAL-01` + `MCP-ELICITATION-01`).
 *
 * Single execution-approval policy owner shared across MCP elicitation
 * (`@modelcontextprotocol/sdk 1.22.0`), A2A `input-required` task states,
 * and ACP tool execution. Persists decisions exclusively through the existing
 * PostgreSQL 18 `workflow_approvals` owner (`recordApproval()` in
 * `trpc/agent-run-service.ts`) — never creates a duplicate approval table.
 */

import { z } from 'zod';

export const ApprovalDecisionSchema = z.enum(['approved', 'rejected']);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

export const SharedApprovalRequestSchema = z.object({
	runId: z.string().uuid(),
	approvalId: z.string().uuid(),
	taskId: z.string().min(1),
	userId: z.number().int().positive(),
	actionSummary: z.string().min(1).max(1000),
	policyReasons: z.array(z.string().min(1)).min(1),
	sourceRevision: z.string().min(1),
	workspaceRevision: z.string().min(1),
	targetPaths: z.array(z.string().min(1)).default([]),
});
export type SharedApprovalRequest = z.infer<typeof SharedApprovalRequestSchema>;

export const McpElicitationResponseSchema = z.object({
	action: z.enum(['accept', 'decline', 'cancel']),
	content: z
		.object({
			decision: ApprovalDecisionSchema.optional(),
			note: z.string().max(1000).optional(),
		})
		.optional(),
});
export type McpElicitationResponse = z.infer<typeof McpElicitationResponseSchema>;

export const A2AUserDecisionResponseSchema = z.object({
	taskId: z.string().min(1),
	approvalId: z.string().uuid(),
	decision: ApprovalDecisionSchema,
	note: z.string().max(1000).optional(),
});
export type A2AUserDecisionResponse = z.infer<typeof A2AUserDecisionResponseSchema>;

export type RecordApprovalFn = (opts: {
	runId: string;
	userId: number;
	approvalId: string;
	decision: ApprovalDecision;
	note?: string;
}) => Promise<{ decision: ApprovalDecision }>;

/**
 * Build an MCP `elicitation/create` payload compatible with `@modelcontextprotocol/sdk 1.22.0`.
 */
export function buildMcpElicitationRequestV1(input: SharedApprovalRequest) {
	const req = SharedApprovalRequestSchema.parse(input);
	return {
		method: 'elicitation/create' as const,
		params: {
			message: `Approval required for task ${req.taskId}: ${req.actionSummary} (reasons: ${req.policyReasons.join(', ')})`,
			requestedSchema: {
				type: 'object' as const,
				properties: {
					decision: {
						type: 'string' as const,
						title: 'Operator Decision',
						enum: ['approved', 'rejected'] as const,
					},
					note: {
						type: 'string' as const,
						title: 'Audit Note',
						maxLength: 1000,
					},
				},
				required: ['decision'] as const,
			},
			_meta: {
				runId: req.runId,
				approvalId: req.approvalId,
				taskId: req.taskId,
				sourceRevision: req.sourceRevision,
				workspaceRevision: req.workspaceRevision,
				targetPaths: req.targetPaths,
				approvalOwnerTable: 'workflow_approvals' as const,
			},
		},
	};
}

/**
 * Build a deterministic A2A `input-required` task-state handoff envelope.
 */
export function buildA2AInputRequiredTaskStateV1(input: SharedApprovalRequest) {
	const req = SharedApprovalRequestSchema.parse(input);
	return {
		schema: 'atlas.a2a-input-required.v1' as const,
		taskId: req.taskId,
		status: {
			state: 'input-required' as const,
			message: {
				role: 'agent' as const,
				parts: [
					{
						type: 'text' as const,
						text: `Operator confirmation required: ${req.actionSummary}`,
					},
					{
						type: 'data' as const,
						data: {
							runId: req.runId,
							approvalId: req.approvalId,
							policyReasons: req.policyReasons,
							allowedDecisions: ['approved', 'rejected'] as const,
							sourceRevision: req.sourceRevision,
							workspaceRevision: req.workspaceRevision,
							targetPaths: req.targetPaths,
							approvalOwnerTable: 'workflow_approvals' as const,
						},
					},
				],
			},
		},
	};
}

/**
 * Normalize an MCP elicitation response fail-closed: `decline`, `cancel`, or missing
 * explicit `approved` always resolves to `'rejected'`.
 */
export function normalizeMcpElicitationDecisionV1(raw: unknown): {
	decision: ApprovalDecision;
	note?: string;
} {
	const parsed = McpElicitationResponseSchema.parse(raw);
	if (parsed.action !== 'accept' || parsed.content?.decision !== 'approved') {
		return {
			decision: 'rejected',
			note: parsed.content?.note ?? `mcp_elicitation_${parsed.action}`,
		};
	}
	return {
		decision: 'approved',
		note: parsed.content.note,
	};
}

/**
 * Persist a verified MCP elicitation or A2A decision through the single existing
 * `workflow_approvals` owner (`recordApproval`).
 */
export async function resolveSharedApprovalDecisionV1(opts: {
	protocol: 'mcp_elicitation' | 'a2a_input_required' | 'acp';
	request: SharedApprovalRequest;
	mcpResponse?: unknown;
	a2aResponse?: unknown;
	recordApprovalFn: RecordApprovalFn;
}) {
	const req = SharedApprovalRequestSchema.parse(opts.request);
	let decision: ApprovalDecision;
	let note: string | undefined;

	if (opts.protocol === 'mcp_elicitation') {
		const norm = normalizeMcpElicitationDecisionV1(opts.mcpResponse);
		decision = norm.decision;
		note = norm.note;
	} else {
		const parsed = A2AUserDecisionResponseSchema.parse(opts.a2aResponse);
		if (parsed.approvalId !== req.approvalId || parsed.taskId !== req.taskId) {
			throw new Error('APPROVAL_IDENTITY_MISMATCH');
		}
		decision = parsed.decision;
		note = parsed.note;
	}

	const persisted = await opts.recordApprovalFn({
		runId: req.runId,
		userId: req.userId,
		approvalId: req.approvalId,
		decision,
		note: note ? `[${opts.protocol}] ${note}` : `[${opts.protocol}]`,
	});

	return {
		schema: 'atlas.shared-approval-receipt.v1' as const,
		protocol: opts.protocol,
		runId: req.runId,
		approvalId: req.approvalId,
		taskId: req.taskId,
		decision: persisted.decision,
		nextRunStatus: persisted.decision === 'approved' ? ('executing' as const) : ('cancelled' as const),
		approvalOwnerTable: 'workflow_approvals' as const,
		canonicalAuthority: false as const,
	};
}
