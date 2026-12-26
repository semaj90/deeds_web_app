/**
 * Rights gate for encoding or generating splat scenes. It records what a person declared and refuses
 * anything missing or incompatible. It does not check a license itself.
 */
import { z } from 'zod';

const reference = z.string().trim().min(1).max(500);
export const sceneRightsRecordSchemaV1 = z.object({
	status: z.enum(['VERIFIED', 'RESEARCH_ONLY', 'UNKNOWN']),
	/** Where the grant is recorded: a license text, agreement or case authorization. */
	reference: reference.nullable(),
}).strict();
export const sceneRightsDeclarationSchemaV1 = z.object({
	intendedUse: z.enum(['PRODUCT', 'RESEARCH']),
	source: sceneRightsRecordSchemaV1,
	/** Null when the file came from a capture and no generative model produced it. */
	model: sceneRightsRecordSchemaV1.extend({
		modelId: z.string().trim().min(1).max(200),
		modelRevision: z.string().trim().min(1).max(200),
	}).strict().nullable(),
}).strict();
export type SceneRightsDeclarationV1 = z.infer<typeof sceneRightsDeclarationSchemaV1>;

/** Task 1.1 records these as research-only or unlicensed, so a declaration cannot clear them for product use. */
const MODELS_BLOCKED_FOR_PRODUCT = /(^|[^a-z0-9])(ml-)?sharp([^a-z0-9]|$)|flash-?3d/i;

export type SceneRightsBlockReasonV1 =
	| 'SOURCE_RIGHTS_UNVERIFIED' | 'SOURCE_RIGHTS_RESEARCH_ONLY'
	| 'MODEL_RIGHTS_UNVERIFIED' | 'MODEL_RIGHTS_RESEARCH_ONLY' | 'MODEL_NOT_ADMITTED_FOR_PRODUCT';

export function admitSceneRightsV1(declaration: SceneRightsDeclarationV1):
	{ status: 'ADMITTED' } | { status: 'RIGHTS_BLOCKED'; reasons: SceneRightsBlockReasonV1[] } {
	const reasons: SceneRightsBlockReasonV1[] = [];
	const check = (record: { status: string; reference?: string | null }, subject: 'SOURCE' | 'MODEL') => {
		if (record.status === 'UNKNOWN' || !record.reference) reasons.push(`${subject}_RIGHTS_UNVERIFIED`);
		else if (record.status === 'RESEARCH_ONLY' && declaration.intendedUse === 'PRODUCT') reasons.push(`${subject}_RIGHTS_RESEARCH_ONLY`);
	};
	check(declaration.source, 'SOURCE');
	if (declaration.model) {
		check(declaration.model, 'MODEL');
		if (declaration.intendedUse === 'PRODUCT' && MODELS_BLOCKED_FOR_PRODUCT.test(declaration.model.modelId)) {
			reasons.push('MODEL_NOT_ADMITTED_FOR_PRODUCT');
		}
	}
	return reasons.length ? { status: 'RIGHTS_BLOCKED', reasons } : { status: 'ADMITTED' };
}
