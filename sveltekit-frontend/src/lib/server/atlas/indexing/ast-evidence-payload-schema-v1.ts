import { z } from 'zod';

/** Zod mirror of python/atlas_ast_evidence_emitter_v1.py `AstEvidencePayloadV1` (proposal only, no authority). */
export const AST_EVIDENCE_PAYLOAD_SCHEMA_ID = 'atlas.ast-evidence-payload.v1';

export const astEvidencePayloadSchemaV1 = z
	.object({
		schema_id: z.literal(AST_EVIDENCE_PAYLOAD_SCHEMA_ID),
		source_ref: z.string().min(1),
		source_sha256: z.string().regex(/^[a-f0-9]{64}$/),
		workspace_revision: z.string().min(1).nullable(),
		workspace_revision_status: z.enum(['PROVIDED', 'NOT_PROVIDED']),
		parser_revision: z.string().min(1),
		byte_start: z.number().int().nonnegative(),
		byte_end: z.number().int().nonnegative(),
		symbol_kind: z.string(),
		symbol_name: z.string(),
		line_number: z.number().int().min(1),
		domain_proposal: z.string().regex(/^ATLASDOM:/).nullable(),
		ontology_revision: z.string().min(1).nullable(),
		ontology_revision_status: z.enum(['PROVIDED', 'NOT_PROVIDED']),
		evidence_refs: z.array(z.string()),
		canonical_authority: z.literal(false),
	})
	.strict()
	.refine((v) => v.byte_end >= v.byte_start, { message: 'byte_end < byte_start' })
	.refine((v) => (v.workspace_revision === null) === (v.workspace_revision_status === 'NOT_PROVIDED'), {
		message: 'workspace_revision/status disagree',
	})
	.refine((v) => (v.ontology_revision === null) === (v.ontology_revision_status === 'NOT_PROVIDED'), {
		message: 'ontology_revision/status disagree',
	});

export type AstEvidencePayloadV1 = z.infer<typeof astEvidencePayloadSchemaV1>;
