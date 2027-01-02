import { resolveRenderableOntologyRecipeV1 } from '$lib/splat/scene-ontology/scene-plan-ontology-bridge-v1.js';
import { buildTaxonomyPrimitiveRecipeV1, type TaxonomyCoverageStatusV1 } from './taxonomy-primitive-builders-v1.js';

export const TAXONOMY_RENDERABLE_BRIDGE_AUDIT_SCHEMA_V1 = 'atlas.taxonomy-renderable-bridge-audit.v1' as const;

export type TaxonomyConceptRoleV1 =
	| 'renderable_object'
	| 'material'
	| 'object_part'
	| 'spatial_relationship'
	| 'abstract_concept'
	| 'spatial_or_shape_concept'
	| 'render_setting'
	| 'scene_setting'
	| 'taxonomy_category'
	| 'uncategorized';

export interface TaxonomyRenderableBridgeAuditEntryV1 {
	readonly conceptId: string;
	readonly role: TaxonomyConceptRoleV1;
	readonly recipeStatus: TaxonomyCoverageStatusV1;
	readonly hasPreviewRecipe: boolean;
	readonly hasExplicitBridge: boolean;
	readonly recipeKey: string | null;
	readonly bridgeReason: 'NON_RENDERABLE_SEMANTIC_CONCEPT' | 'UNMAPPED_CONCEPT' | null;
}

export interface TaxonomyRenderableBridgeAuditV1 {
	readonly schema: typeof TAXONOMY_RENDERABLE_BRIDGE_AUDIT_SCHEMA_V1;
	readonly totalConcepts: number;
	readonly roleCounts: Readonly<Record<TaxonomyConceptRoleV1, number>>;
	readonly recipeCounts: Readonly<Record<TaxonomyCoverageStatusV1, number>>;
	readonly explicitBridgeCount: number;
	readonly previewableNotBridgedCount: number;
	readonly nonGeometricCount: number;
	readonly entries: readonly TaxonomyRenderableBridgeAuditEntryV1[];
}

function classifyConceptRoleV1(id: string): TaxonomyConceptRoleV1 {
	const normalized = id.startsWith('pa:') ? id.slice(3) : id;
	if (['actor', 'event', 'geometry', 'material', 'object', 'observation', 'provenance', 'render', 'safety', 'scene-context', 'space', 'workflow'].includes(normalized)) return 'taxonomy_category';
	if (normalized.startsWith('material.')) return 'material';
	if (normalized.startsWith('part.') || normalized.startsWith('object.part.')) return 'object_part';
	if (normalized.startsWith('relation.') || normalized.startsWith('spatial.relation.')) return 'spatial_relationship';
	if (/^(event|observation|evidence|provenance|time|claim|review|safety|workflow)\./.test(normalized)) return 'abstract_concept';
	if (normalized.startsWith('object.') || normalized.startsWith('actor.')) return 'renderable_object';
	if (normalized.startsWith('space.') || normalized.startsWith('geometry.')) return 'spatial_or_shape_concept';
	if (normalized.startsWith('render.')) return 'render_setting';
	if (normalized.startsWith('scene-context.')) return 'scene_setting';
	return 'uncategorized';
}

/**
 * Reconciles recipe availability with the deliberately narrower scene-plan bridge.
 * A preview recipe without an explicit bridge is a review candidate, not a missing mesh claim.
 */
export function auditTaxonomyRenderableBridgeV1(
	concepts: readonly { readonly id: string }[]
): TaxonomyRenderableBridgeAuditV1 {
	const roleCounts: Record<TaxonomyConceptRoleV1, number> = {
		renderable_object: 0,
		material: 0,
		object_part: 0,
		spatial_relationship: 0,
		abstract_concept: 0,
		spatial_or_shape_concept: 0,
		render_setting: 0,
		scene_setting: 0,
		taxonomy_category: 0,
		uncategorized: 0
	};
	const recipeCounts: Record<TaxonomyCoverageStatusV1, number> = {
		dedicated: 0,
		shared_family: 0,
		material_swatch: 0,
		not_geometric: 0
	};
	const entries = concepts.map(({ id }): TaxonomyRenderableBridgeAuditEntryV1 => {
		const role = classifyConceptRoleV1(id);
		const recipe = buildTaxonomyPrimitiveRecipeV1(id);
		const bridge = resolveRenderableOntologyRecipeV1(id);
		const hasPreviewRecipe = recipe.status !== 'not_geometric';
		roleCounts[role] += 1;
		recipeCounts[recipe.status] += 1;
		return {
			conceptId: id,
			role,
			recipeStatus: recipe.status,
			hasPreviewRecipe,
			hasExplicitBridge: bridge.renderable,
			recipeKey: bridge.recipeKey ?? null,
			bridgeReason: bridge.semanticOnlyReason ?? null
		};
	});
	const explicitBridgeCount = entries.filter((entry) => entry.hasExplicitBridge).length;
	const previewableNotBridgedCount = entries.filter((entry) => entry.hasPreviewRecipe && !entry.hasExplicitBridge).length;
	return {
		schema: TAXONOMY_RENDERABLE_BRIDGE_AUDIT_SCHEMA_V1,
		totalConcepts: entries.length,
		roleCounts,
		recipeCounts,
		explicitBridgeCount,
		previewableNotBridgedCount,
		nonGeometricCount: recipeCounts.not_geometric,
		entries
	};
}
