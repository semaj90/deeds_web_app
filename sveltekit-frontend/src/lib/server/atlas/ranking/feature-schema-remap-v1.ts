import { createHash } from 'node:crypto';
import { FEATURE_ROW_V1_NUMERIC_FIELDS } from './feature-row-v1.js';

export const FEATURE_SCHEMA_IDS_V1 = {
	canonical: 'atlas.feature-row.v1',
	lowrankRpc: 'atlas.lowrank-task-rpc-feature-row.v1',
	adaptiveMlpRnn: 'atlas.adaptive-mlp-rnn-input.v1',
} as const;

export type FeatureSchemaIdV1 = (typeof FEATURE_SCHEMA_IDS_V1)[keyof typeof FEATURE_SCHEMA_IDS_V1];

export const FEATURE_SCHEMA_LAYOUTS_V1: Record<FeatureSchemaIdV1, readonly string[]> = Object.freeze({
	[FEATURE_SCHEMA_IDS_V1.canonical]: FEATURE_ROW_V1_NUMERIC_FIELDS,
	[FEATURE_SCHEMA_IDS_V1.lowrankRpc]: [
		'lexical',
		'exact',
		'dense',
		'sparse',
		'rrf',
		'pagerank',
		'community',
		'pprAffinity',
		'crossEncoder',
		'finalScore',
	],
	[FEATURE_SCHEMA_IDS_V1.adaptiveMlpRnn]: [
		'centroidSim',
		'helperDensity',
		'okfOverlap',
		'mcpToolCount',
		'eg2Score',
		'm_centroidSim',
		'm_helperDensity',
		'm_okfOverlap',
		'm_mcpToolCount',
		'm_eg2Score',
	],
});

/** Explicit named crosswalks from source schema field names to target schema field names. */
const NAMED_CROSSWALKS: Record<string, Record<string, string>> = {
	[`${FEATURE_SCHEMA_IDS_V1.lowrankRpc}->${FEATURE_SCHEMA_IDS_V1.canonical}`]: {
		dense: 'dense',
		sparse: 'sparse',
		rrf: 'rrf',
		pagerank: 'pagerankAuthority',
		pprAffinity: 'pprAffinity',
		crossEncoder: 'crossEncoder',
		finalScore: 'executionUtility',
	},
	[`${FEATURE_SCHEMA_IDS_V1.canonical}->${FEATURE_SCHEMA_IDS_V1.adaptiveMlpRnn}`]: {
		dense: 'eg2Score',
		executionUtility: 'helperDensity',
		domainAffinity: 'okfOverlap',
	},
	[`${FEATURE_SCHEMA_IDS_V1.adaptiveMlpRnn}->${FEATURE_SCHEMA_IDS_V1.canonical}`]: {
		eg2Score: 'dense',
		helperDensity: 'executionUtility',
		okfOverlap: 'domainAffinity',
	},
};

export interface FeatureRemapProvenanceV1 {
	sourceFeatureSchema: FeatureSchemaIdV1;
	targetFeatureSchema: FeatureSchemaIdV1;
	sourceFeatureRevision: string;
	targetFeatureRevision: string;
	representationId: string;
	modelRevision: string;
	workspaceRevision: string;
	graphRevision: string;
	candidateOrdinalMapSha256: string;
	normalizationRecipe: string;
}

export interface RemappedFeatureRowV1 {
	schema: 'atlas.feature-schema-remap.v1';
	sourceFeatureSchema: FeatureSchemaIdV1;
	targetFeatureSchema: FeatureSchemaIdV1;
	orderedFeatureNames: readonly string[];
	values: Array<number | null>;
	float32Buffer: Float32Array;
	presenceMaskBitOrder: 'lsb0';
	presenceMaskBytes: Uint8Array;
	mappingRecipeSha256: string;
	provenance: FeatureRemapProvenanceV1;
}

const SHA256_RE = /^sha256:[a-f0-9]{64}$/i;

function assertValidProvenance(p: FeatureRemapProvenanceV1): void {
	if (!p.sourceFeatureRevision.trim() || !p.targetFeatureRevision.trim()) {
		throw new Error('FEATURE_REMAP_REVISION_REQUIRED');
	}
	if (!p.representationId.trim() || !p.modelRevision.trim() || !p.graphRevision.trim()) {
		throw new Error('FEATURE_REMAP_IDENTITY_REQUIRED');
	}
	if (!SHA256_RE.test(p.workspaceRevision) || !SHA256_RE.test(p.candidateOrdinalMapSha256)) {
		throw new Error('FEATURE_REMAP_SHA256_REQUIRED');
	}
}

/**
 * Remaps named feature values between registered 10-column schemas without positional
 * aliasing. Missing/null/non-finite inputs stay null and receive a 0 bit in presenceMaskBytes.
 */
export function remapFeatureRowByNameV1(input: {
	sourceValues: Readonly<Record<string, number | null | undefined>>;
	provenance: FeatureRemapProvenanceV1;
}): RemappedFeatureRowV1 {
	assertValidProvenance(input.provenance);
	const { sourceFeatureSchema, targetFeatureSchema } = input.provenance;
	const sourceFields = FEATURE_SCHEMA_LAYOUTS_V1[sourceFeatureSchema];
	const targetFields = FEATURE_SCHEMA_LAYOUTS_V1[targetFeatureSchema];
	if (!sourceFields || !targetFields) {
		throw new Error('FEATURE_SCHEMA_UNREGISTERED');
	}

	const key = `${sourceFeatureSchema}->${targetFeatureSchema}`;
	const crosswalk =
		sourceFeatureSchema === targetFeatureSchema
			? Object.fromEntries(sourceFields.map((f) => [f, f]))
			: NAMED_CROSSWALKS[key];
	if (!crosswalk) {
		throw new Error(`FEATURE_SCHEMA_CROSSWALK_UNREGISTERED:${key}`);
	}

	const targetByField = new Map<string, number | null>();
	for (const srcField of sourceFields) {
		const dstField = crosswalk[srcField];
		if (!dstField) continue;
		const raw = input.sourceValues[srcField];
		const clean = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
		targetByField.set(dstField, clean);
	}

	const values: Array<number | null> = targetFields.map((field) => targetByField.get(field) ?? null);
	const float32Buffer = new Float32Array(targetFields.length);
	const presenceMaskBytes = new Uint8Array(Math.ceil(targetFields.length / 8));

	for (let col = 0; col < targetFields.length; col++) {
		const v = values[col];
		if (v !== null) {
			float32Buffer[col] = v;
			presenceMaskBytes[col >> 3] |= 1 << (col & 7);
		} else {
			float32Buffer[col] = 0;
		}
	}

	const mappingRecipeSha256 = `sha256:${createHash('sha256')
		.update(JSON.stringify({ key, sourceFields, targetFields, crosswalk, normalizationRecipe: input.provenance.normalizationRecipe }))
		.digest('hex')}`;

	return {
		schema: 'atlas.feature-schema-remap.v1',
		sourceFeatureSchema,
		targetFeatureSchema,
		orderedFeatureNames: targetFields,
		values,
		float32Buffer,
		presenceMaskBitOrder: 'lsb0',
		presenceMaskBytes,
		mappingRecipeSha256,
		provenance: input.provenance,
	};
}
