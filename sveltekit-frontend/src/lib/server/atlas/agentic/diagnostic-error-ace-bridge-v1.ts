import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canonicalErrorJoinKeyV1 } from '../../features/ai/ace/error-fingerprint.js';

export const diagnosticEvidenceSpanV1Schema = z.object({
	chunkId: z.string().min(1),
	sourceRef: z.string().min(1),
	score: z.number().finite(),
	snippet: z.string().max(512),
});

export const diagnosticRepairProposalV1Schema = z.object({
	proposalId: z.string().min(1),
	title: z.string().min(1).max(160),
	targetPath: z.string().min(1),
	rationale: z.string().min(1).max(400),
	authority: z.literal('PROPOSAL_ONLY'),
});

export const diagnosticAcePacketV1Schema = z.object({
	schema: z.literal('atlas.agent09-diagnostic-ace-packet.v1'),
	authority: z.literal('PROPOSAL_ONLY'),
	canonicalAuthority: z.literal(false),
	writesPerformed: z.literal(false),
	canonicalErrorKey: z.string().regex(/^errkey:[a-f0-9]{32}$/),
	errorCode: z.string().min(1),
	occurrences: z.number().int().positive(),
	workspaceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	representationId: z.enum(['eg2_768', 'semantic_768']),
	projectionRevision: z.string().min(1),
	taskId: z.string().min(1).optional(),
	admittedEvidence: z.array(diagnosticEvidenceSpanV1Schema).min(1).max(4),
	proposedActions: z.array(diagnosticRepairProposalV1Schema).min(1).max(4),
	packetSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
});

export type DiagnosticAcePacketV1 = z.infer<typeof diagnosticAcePacketV1Schema>;

export interface BuildDiagnosticAcePacketInputV1 {
	errorCode: string;
	message: string;
	file?: string | null;
	routePath?: string | null;
	occurrences: number;
	workspaceRevision: string;
	representationId: 'eg2_768' | 'semantic_768';
	projectionRevision: string;
	taskId?: string;
	evidenceHits: Array<{
		chunkId: string;
		sourceRef: string;
		score: number;
		snippet: string;
	}>;
}

/**
 * Connects `canonicalErrorJoinKeyV1` diagnostics to bounded EG2/SearchRuntime
 * evidence and 1-4 grounded `PROPOSAL_ONLY` repair proposals for AGENT-09.
 * Fails closed when workspace/projection revisions or evidence are missing.
 */
export function buildDiagnosticAcePacketV1(
	input: BuildDiagnosticAcePacketInputV1
): { ok: true; packet: DiagnosticAcePacketV1 } | { ok: false; error: string } {
	if (!/^sha256:[a-f0-9]{64}$/.test(input.workspaceRevision)) {
		return { ok: false, error: 'DIAGNOSTIC_ACE_WORKSPACE_REVISION_INVALID' };
	}
	if (!input.projectionRevision.trim()) {
		return { ok: false, error: 'DIAGNOSTIC_ACE_PROJECTION_REVISION_REQUIRED' };
	}
	if (!Array.isArray(input.evidenceHits) || input.evidenceHits.length === 0) {
		return { ok: false, error: 'DIAGNOSTIC_ACE_EVIDENCE_REQUIRED' };
	}

	const canonicalErrorKey = canonicalErrorJoinKeyV1({
		file: input.file,
		routePath: input.routePath,
		code: input.errorCode,
		message: input.message,
	});

	const admittedEvidence = input.evidenceHits.slice(0, 4).map((hit) => ({
		chunkId: hit.chunkId,
		sourceRef: hit.sourceRef,
		score: Number(hit.score.toFixed(6)),
		snippet: hit.snippet.slice(0, 512),
	}));

	const uniqueTargets = [...new Set(admittedEvidence.map((e) => e.sourceRef))].slice(0, 4);
	const proposedActions = uniqueTargets.map((targetPath, idx) => ({
		proposalId: `prop-${idx + 1}-${canonicalErrorKey.slice(7, 15)}`,
		title: `Inspect ${input.errorCode} at ${targetPath}`,
		targetPath,
		rationale: `Grounded by ${canonicalErrorKey} (${input.occurrences} occurrences) and EG2/semantic evidence span.`,
		authority: 'PROPOSAL_ONLY' as const,
	}));

	const unsigned = {
		schema: 'atlas.agent09-diagnostic-ace-packet.v1' as const,
		authority: 'PROPOSAL_ONLY' as const,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		canonicalErrorKey,
		errorCode: input.errorCode.trim() || 'UNKNOWN_ERROR',
		occurrences: Math.max(1, Math.trunc(input.occurrences)),
		workspaceRevision: input.workspaceRevision,
		representationId: input.representationId,
		projectionRevision: input.projectionRevision,
		...(input.taskId ? { taskId: input.taskId } : {}),
		admittedEvidence,
		proposedActions,
	};

	const packetSha256 = `sha256:${createHash('sha256').update(JSON.stringify(unsigned), 'utf8').digest('hex')}`;
	const parsed = diagnosticAcePacketV1Schema.safeParse({ ...unsigned, packetSha256 });
	if (!parsed.success) {
		return { ok: false, error: `DIAGNOSTIC_ACE_SCHEMA_INVALID:${parsed.error.issues[0]?.message ?? 'unknown'}` };
	}
	return { ok: true, packet: parsed.data };
}
