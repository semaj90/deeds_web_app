import { describe, expect, it } from 'vitest';
import {
	FEATURE_SCHEMA_IDS_V1,
	remapFeatureRowByNameV1,
	type FeatureRemapProvenanceV1,
} from './feature-schema-remap-v1.js';

const BASE_PROVENANCE: Omit<FeatureRemapProvenanceV1, 'sourceFeatureSchema' | 'targetFeatureSchema'> = {
	sourceFeatureRevision: 'lowrank-v3',
	targetFeatureRevision: 'feature-row-v1',
	representationId: 'semantic_768_eg2_trt_rtx_v1',
	modelRevision: 'eg2-trt-epcontext@sha256:' + 'a'.repeat(64),
	workspaceRevision: 'sha256:' + 'b'.repeat(64),
	graphRevision: 'graph-rev-1',
	candidateOrdinalMapSha256: 'sha256:' + 'c'.repeat(64),
	normalizationRecipe: 'identity-preserves-null',
};

describe('feature-schema-remap-v1', () => {
	it('remaps lowrank RPC fields by name instead of position and preserves null dense as 0 bit', () => {
		const remapped = remapFeatureRowByNameV1({
			sourceValues: {
				lexical: 0.91,
				exact: 1.0,
				dense: null, // unavailable EG2
				sparse: 0.5,
				rrf: 0.032,
				pagerank: 0.77,
				community: 4,
				pprAffinity: 0.42,
				crossEncoder: Number.NaN, // non-finite must become null + 0 bit
				finalScore: 0.88,
			},
			provenance: {
				...BASE_PROVENANCE,
				sourceFeatureSchema: FEATURE_SCHEMA_IDS_V1.lowrankRpc,
				targetFeatureSchema: FEATURE_SCHEMA_IDS_V1.canonical,
			},
		});

		// In canonical layout: col 0 is dense (null), col 1 is sparse (0.5), col 4 is pagerankAuthority (0.77)
		expect(remapped.orderedFeatureNames[0]).toBe('dense');
		expect(remapped.values[0]).toBeNull();
		expect(remapped.float32Buffer[0]).toBe(0);
		// LSB0 bit 0 (dense) and bit 8 (crossEncoder) must be 0; bit 1 (sparse) must be 1
		expect(remapped.presenceMaskBytes[0] & (1 << 0)).toBe(0);
		expect(remapped.presenceMaskBytes[0] & (1 << 1)).not.toBe(0);
		expect(remapped.presenceMaskBytes[1] & (1 << 0)).toBe(0); // bit 8 = byte 1, bit 0
		expect(remapped.values[4]).toBe(0.77); // pagerank -> pagerankAuthority
		expect(remapped.values[9]).toBe(0.88); // finalScore -> executionUtility
		expect(remapped.mappingRecipeSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it('rejects missing SHA256 workspaceRevision or unregistered crosswalks', () => {
		expect(() =>
			remapFeatureRowByNameV1({
				sourceValues: { dense: 0.5 },
				provenance: {
					...BASE_PROVENANCE,
					workspaceRevision: 'not-a-sha256',
					sourceFeatureSchema: FEATURE_SCHEMA_IDS_V1.canonical,
					targetFeatureSchema: FEATURE_SCHEMA_IDS_V1.adaptiveMlpRnn,
				},
			}),
		).toThrow('FEATURE_REMAP_SHA256_REQUIRED');

		expect(() =>
			remapFeatureRowByNameV1({
				sourceValues: { lexical: 0.5 },
				provenance: {
					...BASE_PROVENANCE,
					sourceFeatureSchema: FEATURE_SCHEMA_IDS_V1.lowrankRpc,
					targetFeatureSchema: FEATURE_SCHEMA_IDS_V1.adaptiveMlpRnn,
				},
			}),
		).toThrow('FEATURE_SCHEMA_CROSSWALK_UNREGISTERED');
	});
});
