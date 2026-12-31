import { describe, expect, it } from 'vitest';
import { expandOboIdsToPgLinkedTupleKeysV1 } from './atlas-kv-obo-lookup-keys-v1.js';

describe('expandOboIdsToPgLinkedTupleKeysV1', () => {
	it('maps ATLASALG:bm25 to ATLASDOM:retrieval and live PG18 linked-tuple namespaces', () => {
		const res = expandOboIdsToPgLinkedTupleKeysV1(['ATLASALG:bm25']);
		expect(res.status).toBe('PROPOSAL_ONLY');
		expect(res.canonicalAuthority).toBe(false);
		expect(res.resolvedAtlasdomIds).toEqual(['ATLASDOM:retrieval']);
		expect(res.pgOntologyIds).toEqual(['atlas_domain_ontology:retrieval']);
		expect(res.pgConceptIds).toEqual(['domain:retrieval']);
		expect(res.pgLookupKeys).toEqual([
			'ATLASALG:bm25',
			'ATLASDOM:retrieval',
			'atlas_domain_ontology:retrieval',
			'domain:retrieval'
		]);
	});

	it('normalizes dotted ATLASDOM subdomains and deduplicates repeated inputs', () => {
		const res = expandOboIdsToPgLinkedTupleKeysV1([
			'ATLASDOM:database.postgresql',
			'ATLASDOM:database',
			'ATLASALG:hnsw',
			'ATLASALG:hnsw'
		]);
		expect(res.resolvedAtlasdomIds).toEqual([
			'ATLASDOM:database',
			'ATLASDOM:database.postgresql',
			'ATLASDOM:retrieval'
		]);
		expect(res.pgOntologyIds).toEqual([
			'atlas_domain_ontology:database',
			'atlas_domain_ontology:retrieval'
		]);
		expect(res.pgConceptIds).toEqual(['domain:database', 'domain:retrieval']);
	});

	it('leaves unknown prefixes untouched without inventing PG18 domain IDs', () => {
		const res = expandOboIdsToPgLinkedTupleKeysV1(['ATLASISA:ptx']);
		expect(res.resolvedAtlasdomIds).toEqual([]);
		expect(res.pgOntologyIds).toEqual([]);
		expect(res.pgConceptIds).toEqual([]);
		expect(res.pgLookupKeys).toEqual(['ATLASISA:ptx']);
	});
});
