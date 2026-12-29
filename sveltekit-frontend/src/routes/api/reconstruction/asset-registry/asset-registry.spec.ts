// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
vi.mock('$lib/server/db/client.js', () => ({
	pool: { query: (...args: unknown[]) => queryMock(...args) },
	withCanonicalReadOnlyQueryBudget: async (_ms: number, op: () => Promise<unknown>) => op()
}));

import { GET } from './+server.js';

describe('/api/reconstruction/asset-registry', () => {
	beforeEach(() => {
		queryMock.mockReset();
	});

	it('queries by (bucketId, row, col) and FTS with parameterized SQL', async () => {
		queryMock
			.mockResolvedValueOnce({
				rows: [
					{
						entryKey: 'image:oak-leaf-cluster-32',
						assetKind: 'image',
						format: 'canvas_rgba',
						label: 'Oak Leaf Alpha-Cutout 32x32',
						renderer: 'webgl2',
						sourceUri: 'src/lib/components/reconstruction/CatalogMiniPreview3D.svelte',
						sha256: 'a'.repeat(64),
						bucketId: 'atlas-procedural-32x32-v1',
						sceneAssetId: null,
						primitiveSlug: null,
						blueprintName: null,
						ontologyConceptId: null,
						atlasRow: 0,
						atlasCol: 1,
						byteOffset: '4096',
						byteLength: '4096',
						widthPx: 32,
						heightPx: 32,
						bpp: 32,
						triCount: null,
						tags: ['foliage', 'alpha-cutout'],
						metadata: { packedUploaded: false },
						rank: 0.2,
						createdAt: '2026-12-28T18:50:00.000Z'
					}
				]
			})
			.mockResolvedValueOnce({ rows: [{ assetKind: 'image', n: 1 }] })
			.mockResolvedValueOnce({
				rows: [
					{
						bucketId: 'atlas-procedural-32x32-v1',
						bucketName: 'procedural-in-memory',
						objectKey: 'atlas/procedural-32x32-v1.rgba',
						format: 'texture_atlas',
						gridRows: 4,
						gridCols: 4,
						tileWidthPx: 32,
						tileHeightPx: 32,
						strideBytes: 4096
					}
				]
			});

		const url = new URL(
			'http://localhost/api/reconstruction/asset-registry?q=oak&kind=image&format=canvas_rgba&renderer=webgl2&bucketId=atlas-procedural-32x32-v1&row=0&col=1&limit=10'
		);
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: true,
			query: 'oak',
			total: 1,
			countsByKind: { image: 1 },
			error: null
		});
		expect(body.entries[0]).toMatchObject({
			entryKey: 'image:oak-leaf-cluster-32',
			atlasRow: 0,
			atlasCol: 1,
			byteOffset: 4096,
			byteLength: 4096
		});

		const [entriesSql, entriesParams] = queryMock.mock.calls[0] as [string, unknown[]];
		expect(entriesSql).toContain("websearch_to_tsquery('english', $1)");
		expect(entriesSql).toContain('e.bucket_id = $5');
		expect(entriesSql).toContain('e.atlas_row = $6');
		expect(entriesSql).toContain('e.atlas_col = $7');
		expect(entriesParams).toEqual(['oak', 'image', 'canvas_rgba', 'webgl2', 'atlas-procedural-32x32-v1', 0, 1, 10]);
	});

	it('returns HTTP 400 with stable keys on invalid query params', async () => {
		const url = new URL('http://localhost/api/reconstruction/asset-registry?kind=invalid&row=-1');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(400);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: false,
			query: '',
			total: 0,
			countsByKind: {},
			buckets: [],
			entries: []
		});
		expect(typeof body.error).toBe('string');
		expect(queryMock).not.toHaveBeenCalled();
	});

	it('returns HTTP 200 with stable empty JSON shape on internal PG failure', async () => {
		queryMock.mockRejectedValueOnce(new Error('PG_TIMEOUT_SIMULATED'));
		queryMock.mockResolvedValueOnce({ rows: [] });
		queryMock.mockResolvedValueOnce({ rows: [] });
		const url = new URL('http://localhost/api/reconstruction/asset-registry?bucketId=atlas-procedural-32x32-v1&row=0&col=0');
		const res = await GET({ url } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: false,
			filters: {
				bucketId: 'atlas-procedural-32x32-v1',
				row: 0,
				col: 0
			},
			total: 0,
			countsByKind: {},
			buckets: [],
			entries: []
		});
		expect(body.error).toContain('PG_TIMEOUT_SIMULATED');
	});
});
