import { describe, expect, it, vi } from 'vitest';
import {
	buildA2AInputRequiredTaskStateV1,
	buildMcpElicitationRequestV1,
	resolveSharedApprovalDecisionV1,
	type SharedApprovalRequest,
} from './shared-approval-coordinator-v1.js';

const SAMPLE_REQ: SharedApprovalRequest = {
	runId: '11111111-1111-4111-8111-111111111111',
	approvalId: '22222222-2222-4222-8222-222222222222',
	taskId: 'DOCPIPE-07',
	userId: 7,
	actionSummary: 'Admit reviewed OBO terms into atlas_ontology_concepts',
	policyReasons: ['EXECUTION_APPROVAL_REQUIRED_WORKFLOW_APPROVALS'],
	sourceRevision: 'sha256:src123',
	workspaceRevision: 'sha256:ws456',
	targetPaths: ['.okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo'],
};

describe('Shared persistent approval coordinator (A2A-APPROVAL-01 + MCP-ELICITATION-01)', () => {
	it('builds valid MCP elicitation/create and A2A input-required payloads targeting workflow_approvals', () => {
		const mcp = buildMcpElicitationRequestV1(SAMPLE_REQ);
		expect(mcp.method).toBe('elicitation/create');
		expect(mcp.params.requestedSchema.required).toEqual(['decision']);
		expect(mcp.params._meta.approvalOwnerTable).toBe('workflow_approvals');

		const a2a = buildA2AInputRequiredTaskStateV1(SAMPLE_REQ);
		expect(a2a.status.state).toBe('input-required');
		expect(a2a.taskId).toBe('DOCPIPE-07');
	});

	it('persists MCP accept+approved via recordApproval and fails closed on decline/cancel', async () => {
		const recordApprovalFn = vi.fn(async (opts) => ({ decision: opts.decision }));

		const ok = await resolveSharedApprovalDecisionV1({
			protocol: 'mcp_elicitation',
			request: SAMPLE_REQ,
			mcpResponse: { action: 'accept', content: { decision: 'approved', note: 'verified' } },
			recordApprovalFn,
		});
		expect(ok.decision).toBe('approved');
		expect(ok.nextRunStatus).toBe('executing');
		expect(ok.approvalOwnerTable).toBe('workflow_approvals');
		expect(recordApprovalFn).toHaveBeenCalledTimes(1);

		const declined = await resolveSharedApprovalDecisionV1({
			protocol: 'mcp_elicitation',
			request: SAMPLE_REQ,
			mcpResponse: { action: 'cancel' },
			recordApprovalFn,
		});
		expect(declined.decision).toBe('rejected');
		expect(declined.nextRunStatus).toBe('cancelled');
	});

	it('persists A2A decisions and rejects mismatched approvalId/taskId fail-closed', async () => {
		const recordApprovalFn = vi.fn(async (opts) => ({ decision: opts.decision }));

		const res = await resolveSharedApprovalDecisionV1({
			protocol: 'a2a_input_required',
			request: SAMPLE_REQ,
			a2aResponse: {
				taskId: SAMPLE_REQ.taskId,
				approvalId: SAMPLE_REQ.approvalId,
				decision: 'rejected',
				note: 'needs more evidence',
			},
			recordApprovalFn,
		});
		expect(res.decision).toBe('rejected');
		expect(res.nextRunStatus).toBe('cancelled');

		await expect(
			resolveSharedApprovalDecisionV1({
				protocol: 'a2a_input_required',
				request: SAMPLE_REQ,
				a2aResponse: {
					taskId: 'WRONG-TASK',
					approvalId: SAMPLE_REQ.approvalId,
					decision: 'approved',
				},
				recordApprovalFn,
			})
		).rejects.toThrow('APPROVAL_IDENTITY_MISMATCH');
	});
});
