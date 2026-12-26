/**
 * Versioned manifest for a re-encoded SPZ. The output is a derived rendering aid, never evidence:
 * `evidentiary` is always false and the original file stays the record.
 */
import { z } from 'zod';
import { SPZ_ENCODER_REVISION_V1 } from './spz-budget-encode-v1.js';
import { SPZ_FIXED_VIEW_QUALITY_REVISION_V1 } from './spz-fixed-view-quality-v1.js';
import { admitSceneRightsV1, sceneRightsDeclarationSchemaV1, type SceneRightsDeclarationV1 } from './scene-rights-admission-v1.js';

export const SPZ_ENCODE_MANIFEST_REVISION_V1 = 'atlas.spz-encode-manifest.v1' as const;
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const count = z.number().int().positive();
const decibels = z.number().finite();

const manifestFieldsSchema = z.object({
	schema: z.literal(SPZ_ENCODE_MANIFEST_REVISION_V1),
	caseId: z.uuid(),
	evidentiary: z.literal(false),
	/** A model-made source stays an illustration; a captured source gives a derived copy. */
	representation: z.enum(['DERIVED_FROM_CAPTURE', 'MODEL_GENERATED_ILLUSTRATION']),
	source: z.object({
		evidenceId: z.uuid(), sha256: digest, format: z.literal('SPZ'), formatVersion: z.literal(4),
		byteLength: count, pointCount: count, shDegree: z.number().int().min(0).max(4),
	}).strict(),
	rights: sceneRightsDeclarationSchemaV1.extend({ declaredBy: z.number().int().positive() }).strict(),
	encoder: z.object({ revision: z.literal(SPZ_ENCODER_REVISION_V1), zstdVersion: z.string().min(1).max(50) }).strict(),
	settings: z.object({
		profileId: z.string().min(1), byteBudget: count, minimumPsnrDb: decibels, maximumAttempts: count,
		thresholdReview: z.enum(['UNREVIEWED', 'REVIEWED']),
		shDegree: z.literal(0), fractionalBits: z.number().int().min(0).max(23), antialiased: z.boolean(),
	}).strict(),
	output: z.object({
		sha256: digest, format: z.literal('SPZ'), formatVersion: z.literal(4), byteLength: count, pointCount: count,
		/** Only an output that passed both limits is written to the artifact store. */
		stored: z.boolean(),
	}).strict(),
	budgetStatus: z.enum(['BUDGET_MET', 'BUDGET_NOT_MET', 'QUALITY_NOT_MET']),
	quality: z.object({
		revision: z.literal(SPZ_FIXED_VIEW_QUALITY_REVISION_V1), minimumPsnrDb: decibels,
		views: z.array(z.object({ viewId: z.string().min(1), psnrDb: decibels }).strict()).min(1),
	}).strict(),
	attempts: z.array(z.object({
		attempt: count, pointCount: count, byteLength: count, withinBudget: z.boolean(),
		minimumPsnrDb: decibels, meetsQuality: z.boolean(),
	}).strict()).min(1),
	/** READY_FOR_REVIEW is the highest state a job can reach. A person promotes. */
	eligibility: z.enum(['READY_FOR_REVIEW', 'NOT_ELIGIBLE']),
}).strict();
export type SpzEncodeManifestV1 = z.infer<typeof manifestFieldsSchema>;

export const spzEncodeManifestSchemaV1 = manifestFieldsSchema.superRefine((manifest: SpzEncodeManifestV1, context) => {
	const issue = (message: string, ...path: string[]) => context.addIssue({ code: 'custom', message, path });
	const met = manifest.budgetStatus === 'BUDGET_MET';
	const withinLimits = manifest.output.byteLength <= manifest.settings.byteBudget
		&& manifest.quality.minimumPsnrDb >= manifest.settings.minimumPsnrDb;
	if (met !== withinLimits) issue('Budget status must follow the measured size and quality', 'budgetStatus');
	if (manifest.output.stored !== met) issue('Only an output within both limits may be stored', 'output', 'stored');
	if ((manifest.eligibility === 'READY_FOR_REVIEW') !== met) issue('Eligibility must follow the budget status', 'eligibility');
	if ((manifest.rights.model !== null) !== (manifest.representation === 'MODEL_GENERATED_ILLUSTRATION')) {
		issue('A model-made source must be labelled as an illustration', 'representation');
	}
	const { declaredBy: _declaredBy, ...declaration } = manifest.rights;
	if (admitSceneRightsV1(declaration as SceneRightsDeclarationV1).status !== 'ADMITTED') issue('Rights are not admitted', 'rights');
	const last = manifest.attempts.at(-1);
	if (last?.byteLength !== manifest.output.byteLength || last?.pointCount !== manifest.output.pointCount) {
		issue('The output must be the last measured attempt', 'attempts');
	}
});
