/**
 * Pure read-only crosswalk helper mapping local OBO IDs (`ATLASDOM:*`, `ATLASALG:*`)
 * to the live `public.atlas_ontology_linked_tuples` namespace
 * (`atlas_domain_ontology:<slug>` and `domain:<slug>`).
 *
 * Strictly `PROPOSAL_ONLY` (`canonicalAuthority: false`). Does not mutate
 * `.okf/ontologies/` or PostgreSQL, and never replaces DOCPIPE-07 admission.
 */

export const ATLASALG_TO_ATLASDOM_PROPOSAL_V1: Readonly<Record<string, readonly string[]>> = {
	'ATLASALG:bm25': ['ATLASDOM:retrieval'],
	'ATLASALG:centroid': ['ATLASDOM:cache', 'ATLASDOM:retrieval'],
	'ATLASALG:hnsw': ['ATLASDOM:retrieval', 'ATLASDOM:database'],
	'ATLASALG:pagerank': ['ATLASDOM:graph']
};

export interface AtlasKvOboLookupExpansionV1 {
	readonly inputOboIds: readonly string[];
	readonly resolvedAtlasdomIds: readonly string[];
	readonly pgOntologyIds: readonly string[];
	readonly pgConceptIds: readonly string[];
	readonly pgLookupKeys: readonly string[];
	readonly status: 'PROPOSAL_ONLY';
	readonly canonicalAuthority: false;
}

function normalizeAtlasdomSlug(atlasdomId: string): string | null {
	if (!atlasdomId.startsWith('ATLASDOM:')) return null;
	const slug = atlasdomId.slice('ATLASDOM:'.length).split('.', 1)[0]?.trim().toLowerCase() ?? '';
	return /^[a-z0-9-]+$/.test(slug) ? slug : null;
}

/**
 * Expands a bounded list of OBO CURIEs into deterministic, de-duplicated
 * PostgreSQL `atlas_ontology_linked_tuples` lookup keys for read-only GIN queries.
 */
export function expandOboIdsToPgLinkedTupleKeysV1(oboIds: readonly string[]): AtlasKvOboLookupExpansionV1 {
	const inputOboIds = [...new Set(oboIds.map((id) => id.trim()).filter((id) => id.length > 0))].sort();
	const atlasdomSet = new Set<string>();
	const pgOntologySet = new Set<string>();
	const pgConceptSet = new Set<string>();

	for (const id of inputOboIds) {
		if (id.startsWith('ATLASDOM:')) {
			atlasdomSet.add(id);
		} else {
			const mapped = ATLASALG_TO_ATLASDOM_PROPOSAL_V1[id];
			if (mapped) {
				for (const dom of mapped) atlasdomSet.add(dom);
			}
		}
	}

	const resolvedAtlasdomIds = [...atlasdomSet].sort();
	for (const domId of resolvedAtlasdomIds) {
		const slug = normalizeAtlasdomSlug(domId);
		if (!slug) continue;
		pgOntologySet.add(`atlas_domain_ontology:${slug}`);
		pgConceptSet.add(`domain:${slug}`);
	}

	const pgOntologyIds = [...pgOntologySet].sort();
	const pgConceptIds = [...pgConceptSet].sort();
	const pgLookupKeys = [...new Set([...inputOboIds, ...resolvedAtlasdomIds, ...pgOntologyIds, ...pgConceptIds])].sort();

	return {
		inputOboIds,
		resolvedAtlasdomIds,
		pgOntologyIds,
		pgConceptIds,
		pgLookupKeys,
		status: 'PROPOSAL_ONLY',
		canonicalAuthority: false
	};
}
