// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	BUNDLED_CATALOG_MODELS_V1,
	findBundledCatalogModelV1,
	formatBundledModelSizeV1
} from './bundled-catalog-models-v1.js';

describe('bundled-catalog-models-v1', () => {
	it('lists unique verified static .glb and .obj files matching exact byte counts on disk', () => {
		const staticRoot = path.resolve(process.cwd(), 'static');
		const ids = new Set<string>();
		for (const model of BUNDLED_CATALOG_MODELS_V1) {
			expect(ids.has(model.id)).toBe(false);
			ids.add(model.id);
			const diskPath = path.join(staticRoot, model.url.replace(/^\//, ''));
			expect(fs.existsSync(diskPath), `missing ${diskPath}`).toBe(true);
			expect(fs.statSync(diskPath).size).toBe(model.bytes);
			expect(model.url.endsWith(`.${model.format}`)).toBe(true);
		}
		expect(BUNDLED_CATALOG_MODELS_V1).toHaveLength(15);
		expect(BUNDLED_CATALOG_MODELS_V1.filter((m) => m.format === 'obj')).toHaveLength(2);
		expect(BUNDLED_CATALOG_MODELS_V1.filter((m) => m.format === 'glb')).toHaveLength(13);
		const jesterFar = findBundledCatalogModelV1('jester-lod2-far');
		expect(jesterFar?.bytes).toBe(18096);
		expect(jesterFar?.lodManifest?.map((t) => t.tris)).toEqual([1099, 400, 218]);
		expect(jesterFar?.lodManifest?.find((t) => t.tier === 'FAR')?.remeshVoxel).toBe(true);
	});

	it('finds entries by id and formats byte sizes cleanly', () => {
		expect(findBundledCatalogModelV1('detective-actor-v1')?.url).toBe('/models/detective-actor-v1.glb');
		expect(findBundledCatalogModelV1('missing-id')).toBeNull();
		expect(formatBundledModelSizeV1(16044)).toBe('16 KB');
		expect(formatBundledModelSizeV1(1034856)).toBe('1011 KB');
		expect(formatBundledModelSizeV1(1048576)).toBe('1.00 MB');
	});
});
