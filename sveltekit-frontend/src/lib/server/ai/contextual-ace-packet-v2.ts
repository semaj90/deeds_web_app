import { z } from 'zod';
import { canonicalSha256V1 } from '$lib/server/atlas/prefill/canonical-hash-v1.js';
import { ContextManifestV2Schema } from '$lib/server/atlas/graph/context-manifest-v2.js';
import { isFsmActionState, legalActionsForState, type FsmActionState } from './fsm-action-mask-v1.js';
import type { ContextualProposalV1 } from './contextual-proposals-v1.js';

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const scalar = z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()]);
const forbiddenKey = /(?:hidden.?thought|chain.?of.?thought|kv.?cache|activation|tensor|gpu.?pointer)/i;

export const ContextualAceVariableV2Schema = z.object({
	key: z.string().trim().min(1).max(128).refine((key) => !forbiddenKey.test(key)),
	value: scalar,
	valueType: z.enum(['string', 'number', 'boolean', 'null']),
	available: z.boolean(),
	mask: z.union([z.literal(0), z.literal(1)]),
	origin: z.enum(['USER_QUERY', 'WORKSPACE', 'RETRIEVAL', 'ONTOLOGY', 'EG2_WORKER']),
	sourceRef: z.string().trim().min(1).max(1024).nullable(),
	sourceRevision: sha256.nullable(),
}).strict().superRefine((value, ctx) => {
	if (value.mask !== Number(value.available)) ctx.addIssue({ code: 'custom', path: ['mask'], message: 'MASK_AVAILABILITY_MISMATCH' });
	if (value.available !== (value.value !== null) || value.valueType !== (value.value === null ? 'null' : typeof value.value)) {
		ctx.addIssue({ code: 'custom', path: ['value'], message: 'VARIABLE_VALUE_TYPE_OR_AVAILABILITY_MISMATCH' });
	}
	if (value.origin !== 'USER_QUERY' && value.available && (!value.sourceRef || !value.sourceRevision)) {
		ctx.addIssue({ code: 'custom', path: ['sourceRef'], message: 'SOURCE_DERIVED_VARIABLE_REQUIRES_SOURCE_BINDING' });
	}
});

const ontologyCandidateSchema = z.object({
	externalId: z.string().trim().min(1).max(512),
	label: z.string().trim().min(1).max(512),
	namespace: z.string().trim().min(1).max(256),
	evidenceRefs: z.array(z.string().trim().min(1).max(1024)).min(1).max(64),
	canonicalAuthority: z.literal(false),
}).strict();

export const ContextualAcePacketV2Schema = z.object({
	schema: z.literal('atlas.contextual-ace-packet.v2'),
	status: z.literal('PROPOSAL_ONLY'),
	canonicalAuthority: z.literal(false),
	writesPerformed: z.literal(false),
	synthesisAllowed: z.literal(false),
	taskId: z.string().trim().min(1).max(512).nullable(),
	workspaceRevision: sha256.nullable(),
	fsmState: z.enum(['RETRIEVAL_COMPLETE', 'TASK_BLOCKED']).nullable(),
	allowedActions: z.array(z.string().min(1).max(128)),
	variables: z.array(ContextualAceVariableV2Schema).max(128),
	ontology: z.object({
		status: z.enum(['NOT_REQUESTED', 'UNAVAILABLE', 'INVALID_RESPONSE', 'AVAILABLE']),
		ontologyRevision: sha256.nullable(),
		producerRevision: z.string().trim().min(1).max(512).nullable(),
		candidates: z.array(ontologyCandidateSchema).max(256),
		canonicalAuthority: z.literal(false),
	}).strict().superRefine((value, ctx) => {
		if (value.status === 'AVAILABLE' && (!value.ontologyRevision || !value.producerRevision)) {
			ctx.addIssue({ code: 'custom', path: ['ontologyRevision'], message: 'ONTOLOGY_REVISION_AND_PRODUCER_REQUIRED' });
		}
		if (value.status !== 'AVAILABLE' && value.candidates.length > 0) {
			ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'UNAVAILABLE_ONTOLOGY_CANNOT_CARRY_CANDIDATES' });
		}
		if (new Set(value.candidates.map((candidate) => candidate.externalId)).size !== value.candidates.length) {
			ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'DUPLICATE_ONTOLOGY_CANDIDATE' });
		}
	}),
	eg2Query: z.object({
		status: z.enum(['NOT_QUERIED', 'UNAVAILABLE', 'INCOMPATIBLE', 'QUALIFIED']),
		worker: z.literal('tensorrt-rtx-18094').nullable(),
		representationId: z.literal('semantic_768_eg2_trt_rtx_v1').nullable(),
		representationRevision: z.string().trim().min(1).max(256).nullable(),
		modelRevision: z.string().trim().min(1).max(512).nullable(),
		recipeSha256: sha256.nullable(),
		inputSha256: sha256.nullable(),
		vectorSha256: sha256.nullable(),
		vectorDimensions: z.literal(768).nullable(),
		vector: z.never().optional(),
	}).strict().superRefine((value, ctx) => {
		if (value.status === 'QUALIFIED' && (!value.worker || !value.representationId || !value.representationRevision
			|| !value.modelRevision || !value.recipeSha256 || !value.inputSha256 || !value.vectorSha256 || value.vectorDimensions !== 768)) {
			ctx.addIssue({ code: 'custom', path: ['status'], message: 'QUALIFIED_EG2_QUERY_REQUIRES_COMPLETE_IDENTITY_AND_CHECKSUMS' });
		}
		if (value.status !== 'QUALIFIED' && [value.worker, value.representationId, value.representationRevision, value.modelRevision,
			value.recipeSha256, value.inputSha256, value.vectorSha256, value.vectorDimensions].some((field) => field !== null)) {
			ctx.addIssue({ code: 'custom', path: ['status'], message: 'UNQUALIFIED_EG2_QUERY_MUST_NOT_CARRY_PARTIAL_IDENTITY' });
		}
	}),
	contextManifest: ContextManifestV2Schema.nullable(),
	manifestUse: z.literal('REFERENCE_ONLY_NOT_ADMISSION'),
	proposals: z.array(z.object({
		proposalId: z.string().min(1),
		candidateId: z.string().min(1),
		actionId: z.string().min(1),
		rank: z.number().int().positive(),
		relativeScoreShare: z.number().finite().min(0).max(1).nullable(),
		confidence: z.null(),
		evidenceRefs: z.array(z.string().min(1)).min(1),
		sourceRevision: sha256,
		workspaceRevision: sha256.nullable(),
		status: z.literal('PROPOSAL_ONLY'),
		executionAllowed: z.literal(false),
	}).strict()).max(4),
	packetSha256: sha256,
}).strict();

export type ContextualAceVariableV2 = z.infer<typeof ContextualAceVariableV2Schema>;
export type ContextualAcePacketV2 = z.infer<typeof ContextualAcePacketV2Schema>;

export interface BuildContextualAcePacketV2Input {
	taskId?: string | null;
	workspaceRevision?: string | null;
	fsmState?: FsmActionState | null;
	variables?: readonly ContextualAceVariableV2[];
	ontology?: {
		status: 'NOT_REQUESTED' | 'UNAVAILABLE' | 'INVALID_RESPONSE' | 'AVAILABLE';
		ontologyRevision: string | null;
		producerRevision: string | null;
		candidates: readonly z.infer<typeof ontologyCandidateSchema>[];
	};
	eg2Query?: z.input<typeof ContextualAcePacketV2Schema>['eg2Query'];
	contextManifest?: z.input<typeof ContextManifestV2Schema> | null;
	proposals?: readonly ContextualProposalV1[];
}

/**
 * Build a deterministic JSON-safe context descriptor from already qualified owners.
 * It is deliberately not an ACE admission or Gemma injection path: admission and prompt
 * compilation remain with ContextManifestV2's existing owners.
 */
export function buildContextualAcePacketV2(input: BuildContextualAcePacketV2Input): ContextualAcePacketV2 {
	const fsmState = isFsmActionState(input.fsmState) ? input.fsmState : null;
	const allowedActions = fsmState ? [...legalActionsForState(fsmState)].sort() : [];
	const proposals = fsmState
		? [...(input.proposals ?? [])]
			.filter((proposal) => allowedActions.includes(proposal.actionId)
				&& proposal.status === 'PROPOSAL_ONLY' && proposal.executionAllowed === false
				&& input.workspaceRevision != null && proposal.workspaceRevision === input.workspaceRevision
				&& proposal.taskId === (input.taskId ?? null))
			.sort((a, b) => a.rank - b.rank || a.actionId.localeCompare(b.actionId) || a.candidateId.localeCompare(b.candidateId))
			.slice(0, 4)
			.map(({ proposalId, candidateId, actionId, rank, relativeScoreShare, confidence, evidenceRefs, sourceRevision, workspaceRevision, status, executionAllowed }) => ({
				proposalId, candidateId, actionId, rank, relativeScoreShare, confidence, evidenceRefs: [...evidenceRefs].sort(),
				sourceRevision, workspaceRevision, status, executionAllowed,
			}))
		: [];
	const variables = [...(input.variables ?? [])].sort((a, b) => a.key.localeCompare(b.key));
	if (new Set(variables.map((variable) => variable.key)).size !== variables.length) throw new Error('CONTEXTUAL_ACE_DUPLICATE_VARIABLE_KEY');
	const ontology = input.ontology ?? {
		status: 'NOT_REQUESTED' as const,
		ontologyRevision: null,
		producerRevision: null,
		candidates: [],
	};
	const body = {
		schema: 'atlas.contextual-ace-packet.v2' as const,
		status: 'PROPOSAL_ONLY' as const,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		synthesisAllowed: false as const,
		taskId: input.taskId ?? null,
		workspaceRevision: input.workspaceRevision ?? null,
		fsmState,
		allowedActions,
		variables,
		ontology: { ...ontology, candidates: [...ontology.candidates].sort((a, b) => a.externalId.localeCompare(b.externalId)), canonicalAuthority: false as const },
		eg2Query: input.eg2Query ?? {
			status: 'NOT_QUERIED' as const, worker: null, representationId: null, representationRevision: null,
			modelRevision: null, recipeSha256: null, inputSha256: null, vectorSha256: null, vectorDimensions: null,
		},
		contextManifest: input.contextManifest ?? null,
		manifestUse: 'REFERENCE_ONLY_NOT_ADMISSION' as const,
		proposals,
	};
	const packetSha256 = `sha256:${canonicalSha256V1(body)}`;
	return ContextualAcePacketV2Schema.parse({ ...body, packetSha256 });
}
