import { describe, expect, it } from 'vitest';
import {
	ISOLATED_TURBO8_SCHEMAS,
	buildTurbo8CollectionConfig,
} from './qdrant-schemas.js';

describe('Isolated Qdrant turbo8 schemas', () => {
	it('defines isolated int8 scalar quantization without mutating canonical collections', () => {
		const cfg = ISOLATED_TURBO8_SCHEMAS.atlas_codebase_eg2_mrl_turbo8_challenger;
		expect(cfg.isolatedChallenger).toBe(true);
		expect(cfg.quantization_config.scalar).toEqual({
			type: 'int8',
			quantile: 0.99,
			always_ram: true,
		});
		expect(cfg.vectors.eg2_256.size).toBe(256);
		expect(cfg.vectors.eg2_768.size).toBe(768);
		expect(cfg.sparse_vectors?.bm25_code?.modifier).toBe('idf');
	});

	it('rejects out-of-range quantile or invalid vector dimensions', () => {
		expect(() =>
			buildTurbo8CollectionConfig({
				collectionName: 'bad_q',
				quantile: 1.5,
			})
		).toThrow('QDRANT_TURBO8_QUANTILE_OUT_OF_RANGE');

		expect(() =>
			buildTurbo8CollectionConfig({
				collectionName: 'bad_dim',
				denseVectors: { content: { size: 0 } },
			})
		).toThrow('QDRANT_TURBO8_INVALID_DIM:content');
	});
});
