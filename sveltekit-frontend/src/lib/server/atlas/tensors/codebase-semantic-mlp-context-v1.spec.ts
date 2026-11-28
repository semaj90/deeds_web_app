import { describe, expect, it } from 'vitest';
import {
	CODEBASE_MLP_CONTEXT_REVISION_V1,
	CONTEXTUAL_VECTOR_DIM_V1,
	buildAgenticDenseMlpIndexPacketV1,
	buildAgenticDenseSearchQueryV1,
} from './codebase-semantic-mlp-context-v1';

describe('codebase-semantic-mlp-context-v1', () => {
	const raw768 = Array.from({ length: 768 }, (_, idx) => ((idx % 17) + 1) * 0.05);

	it('builds an isolated EG2 contextual 792D packet with exact code prefixes and L2 MRL slices', () => {
		const packet = buildAgenticDenseMlpIndexPacketV1({
			representationId: 'eg2_768',
			vector768: raw768,
			input: {
				id: 'chunk-1',
				relativePath: 'sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts',
				content: 'export function fuseRrf() { return 1; }',
				symbol: 'fuseRrf',
				domain: 'retrieval',
				topology4d: [0.1, 0.2, -0.3, 0.4],
				cstSpan: [0, 39],
				graphDegree: 5,
				pagerank: 0.31,
			},
		});

		expect(packet.featureRevision).toBe(CODEBASE_MLP_CONTEXT_REVISION_V1);
		expect(packet.contextual792).toHaveLength(CONTEXTUAL_VECTOR_DIM_V1);
		expect(packet.mrl256).toHaveLength(256);
		expect(packet.mrl128).toHaveLength(128);
		expect(packet.eg2DocumentPrompt).toBe(
			'title: sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts | text: export function fuseRrf() { return 1; }',
		);
		expect(packet.canonicalAuthority).toBe(false);
		expect(packet.derivedOnly).toBe(true);
		const norm128 = Math.sqrt(packet.mrl128.reduce((s, v) => s + v * v, 0));
		expect(norm128).toBeCloseTo(1, 5);
	});

	it('uses asymmetric EG2 code retrieval prefix for eg2_768 queries only', () => {
		expect(buildAgenticDenseSearchQueryV1('fuseRrf', 'eg2_768')).toBe(
			'task: code retrieval | query: fuseRrf',
		);
		expect(buildAgenticDenseSearchQueryV1('fuseRrf', 'semantic_768')).toBe('fuseRrf');
	});
});
