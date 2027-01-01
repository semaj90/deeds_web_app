/**
 * Proposal-only crosswalk from scene concept ids to existing builders (scaffold, unwired).
 * Reuses the renderable-recipe resolver and the modular prefab components. It builds no
 * geometry and never adds a concept the catalog does not have.
 */
import catalog from './scene-ontology-catalog-v1.json';
import { resolveRenderableOntologyRecipeV1 } from './scene-plan-ontology-bridge-v1.js';
import { ASSET_FACTORY_REVISION_V1 } from '../../reconstruction/procedural-asset-factory-v1.js';
import { buildOfficePrefabV1 } from '../../reconstruction/scene-modular-p0-recipes-v1.js';

const CATALOG_IDS = new Set<string>(catalog.concepts.map((concept) => concept.id));

export type RoomConceptBindingV1 = {
	conceptId: string;
	status: 'PROPOSED' | 'UNMAPPED' | 'SEMANTIC_ONLY' | 'UNKNOWN_CONCEPT';
	resolverRecipeKey: string | null;
	prefabRecipeIds: string[];
};

export function buildRoomConceptCrosswalkV1(conceptIds: readonly string[], catalogChecksum: string) {
	if (!/^sha256:[0-9a-f]{64}$/.test(catalogChecksum)) throw new TypeError('catalogChecksum must be sha256:<64 hex>');
	const components = buildOfficePrefabV1().prefab.components;

	const bindings: RoomConceptBindingV1[] = conceptIds.map((conceptId) => {
		const none = { conceptId, resolverRecipeKey: null, prefabRecipeIds: [] };
		if (!CATALOG_IDS.has(conceptId)) return { ...none, status: 'UNKNOWN_CONCEPT' };
		const resolved = resolveRenderableOntologyRecipeV1(conceptId);
		if (resolved.semanticOnlyReason === 'NON_RENDERABLE_SEMANTIC_CONCEPT') return { ...none, status: 'SEMANTIC_ONLY' };
		const prefabRecipeIds = [
			...new Set(components.filter((c) => c.conceptId === conceptId).map((c) => c.recipeId)),
		];
		const resolverRecipeKey = resolved.recipeKey ?? null;
		return {
			conceptId,
			status: resolverRecipeKey || prefabRecipeIds.length ? 'PROPOSED' : 'UNMAPPED',
			resolverRecipeKey,
			prefabRecipeIds,
		};
	});

	return {
		schema: 'atlas.room-concept-crosswalk.v1' as const,
		catalogSchema: catalog.schema,
		catalogChecksum,
		assetFactoryRevision: ASSET_FACTORY_REVISION_V1,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		bindings,
	};
}
