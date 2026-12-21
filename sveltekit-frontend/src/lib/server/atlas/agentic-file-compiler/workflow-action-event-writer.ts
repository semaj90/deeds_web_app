import {
	writeCanonicalWorkflowActionAtomically,
	type ActionWriteResult,
} from '$lib/server/agent/action-writer.js';

import { workflowEventToCanonicalActionWriterRequest } from './workflow-action-event-adapter.js';
import type { WorkflowActionEventV1 } from './contracts.js';

/**
 * Single compiler persistence seam. The existing action/outbox writer remains
 * the transaction owner; this wrapper performs no alternate persistence.
 */
export async function persistWorkflowActionEventV1(
	event: WorkflowActionEventV1,
	context: Parameters<typeof workflowEventToCanonicalActionWriterRequest>[1] & {
		/** Server-owned readback of the current program and source binding. */
		resolveTaskBinding?: (taskKey: string, workPackageId: string) => Promise<{
			taskKey: string; taskRevision: string; workPackageId: string; programRevision: string;
		} | null>;
	},
): Promise<ActionWriteResult> {
	if (context.taskBinding) {
		if (!context.resolveTaskBinding) throw new Error('WORKFLOW_TASK_BINDING_AUTHORITY_REQUIRED');
		const current = await context.resolveTaskBinding(context.taskBinding.taskKey, context.taskBinding.workPackageId);
		if (!current || current.taskKey !== context.taskBinding.taskKey || current.taskRevision !== context.taskBinding.taskRevision
			|| current.workPackageId !== context.taskBinding.workPackageId || current.programRevision !== context.taskBinding.programRevision) {
			throw new Error('WORKFLOW_TASK_BINDING_STALE');
		}
	}
	const request = workflowEventToCanonicalActionWriterRequest(event, context);
	return writeCanonicalWorkflowActionAtomically(request);
}
