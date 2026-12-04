/**
 * Isolated Qdrant v1.20.2 `turbo8` quantization collection schema builders.
 *
 * Per AGENTS.md:
 *  - Keep Qdrant `turbo16` / `turbo8` collections isolated from canonical
 *    `semantic_768` / `atlas_codebase_eg2_mrl_v1` until full-corpus Recall@10
 *    and P95 latency gates pass.
 *  - Do not mutate or migrate live Qdrant collections from this module.
 */

export type QdrantDistance = 'Cosine' | 'Dot' | 'Euclid';

export interface Turbo8QuantizationConfig {
	scalar: {
		type: 'int8';
		quantile: number;
		always_ram: boolean;
	};
}

export interface Turbo8CollectionConfig {
	collectionName: string;
	schemaVersion: 'atlas.qdrant-turbo8-schema.v1';
	isolatedChallenger: true;
	vectors: Record<
		string,
		{
			size: number;
			distance: QdrantDistance;
			on_disk: boolean;
		}
	>;
	sparse_vectors?: Record<
		string,
		{
			modifier?: 'idf';
		}
	>;
	quantization_config: Turbo8QuantizationConfig;
	hnsw_config: {
		m: number;
		ef_construct: number;
		on_disk: boolean;
	};
	optimizers_config: {
		memmap_threshold: number;
	};
}

export interface BuildTurbo8Options {
	collectionName: string;
	denseVectors?: Record<string, { size: number; distance?: QdrantDistance; onDisk?: boolean }>;
	includeBm25Sparse?: boolean;
	quantile?: number;
	alwaysRam?: boolean;
	hnswM?: number;
	efConstruct?: number;
	memmapThresholdKb?: number;
}

export function buildTurbo8CollectionConfig(options: BuildTurbo8Options): Turbo8CollectionConfig {
	const name = options.collectionName.trim();
	if (!name) {
		throw new Error('QDRANT_TURBO8_COLLECTION_NAME_REQUIRED');
	}

	const quantile = options.quantile ?? 0.99;
	if (quantile <= 0 || quantile > 1) {
		throw new Error('QDRANT_TURBO8_QUANTILE_OUT_OF_RANGE');
	}

	const rawVectors = options.denseVectors ?? {
		content: { size: 768, distance: 'Cosine' as const, onDisk: true },
	};

	const vectors: Turbo8CollectionConfig['vectors'] = {};
	for (const [vecName, spec] of Object.entries(rawVectors)) {
		if (!Number.isInteger(spec.size) || spec.size <= 0) {
			throw new Error(`QDRANT_TURBO8_INVALID_DIM:${vecName}`);
		}
		vectors[vecName] = {
			size: spec.size,
			distance: spec.distance ?? 'Cosine',
			on_disk: spec.onDisk ?? true,
		};
	}

	const config: Turbo8CollectionConfig = {
		collectionName: name,
		schemaVersion: 'atlas.qdrant-turbo8-schema.v1',
		isolatedChallenger: true,
		vectors,
		quantization_config: {
			scalar: {
				type: 'int8',
				quantile,
				always_ram: options.alwaysRam ?? true,
			},
		},
		hnsw_config: {
			m: options.hnswM ?? 16,
			ef_construct: options.efConstruct ?? 128,
			on_disk: true,
		},
		optimizers_config: {
			memmap_threshold: options.memmapThresholdKb ?? 20_000,
		},
	};

	if (options.includeBm25Sparse) {
		config.sparse_vectors = {
			bm25_code: { modifier: 'idf' },
		};
	}

	return config;
}

export const ISOLATED_TURBO8_SCHEMAS = {
	codebase_chunks_768_turbo8_challenger: buildTurbo8CollectionConfig({
		collectionName: 'codebase_chunks_768_turbo8_challenger',
		denseVectors: {
			content: { size: 768, distance: 'Cosine', onDisk: true },
		},
	}),
	atlas_codebase_eg2_mrl_turbo8_challenger: buildTurbo8CollectionConfig({
		collectionName: 'atlas_codebase_eg2_mrl_turbo8_challenger',
		denseVectors: {
			eg2_256: { size: 256, distance: 'Cosine', onDisk: true },
			eg2_768: { size: 768, distance: 'Cosine', onDisk: true },
		},
		includeBm25Sparse: true,
	}),
} as const;
