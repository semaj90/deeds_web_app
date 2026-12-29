// @vitest-environment node
import { getTableColumns, getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
	ASSET_BIN_BUCKET_SELECT_V1,
	ASSET_REGISTRY_SELECT_V1,
	assetBinBucketsV1,
	assetRegistryEntriesV1
} from './asset-bin-atlas-registry.js';

describe('asset-bin-atlas-registry Drizzle mirror (zero DDL)', () => {
	it('mirrors live PG 18.7 table and column names exactly', () => {
		expect(getTableName(assetBinBucketsV1)).toBe('asset_bin_buckets_v1');
		expect(getTableName(assetRegistryEntriesV1)).toBe('asset_registry_entries_v1');

		const bucketCols = Object.values(getTableColumns(assetBinBucketsV1)).map((c) => c.name);
		expect(bucketCols).toEqual([
			'bucket_id', 'bucket_name', 'object_key', 'format', 'grid_rows', 'grid_cols',
			'tile_width_px', 'tile_height_px', 'bpp', 'stride_bytes', 'total_bytes',
			'sha256', 'metadata', 'created_at'
		]);

		const entryCols = Object.values(getTableColumns(assetRegistryEntriesV1)).map((c) => c.name);
		expect(entryCols).toEqual([
			'entry_key', 'asset_kind', 'format', 'label', 'renderer', 'source_uri', 'sha256',
			'bucket_id', 'scene_asset_id', 'primitive_slug', 'blueprint_name', 'ontology_concept_id',
			'atlas_row', 'atlas_col', 'byte_offset', 'byte_length', 'width_px', 'height_px',
			'bpp', 'tri_count', 'tags', 'metadata', 'search_tsv', 'created_at'
		]);
	});

	it('excludes internal search_tsv from the read-only API projection', () => {
		expect('searchTsv' in ASSET_REGISTRY_SELECT_V1).toBe(false);
		expect(Object.keys(ASSET_REGISTRY_SELECT_V1)).toHaveLength(23);
		expect(Object.keys(ASSET_BIN_BUCKET_SELECT_V1)).toHaveLength(9);
	});
});
