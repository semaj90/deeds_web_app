// @vitest-environment node
// Stand-in database and storage: checks the loader's branching, not the SQL or SeaweedFS.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rows, read } = vi.hoisted(() => ({ rows: vi.fn(), read: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({
	db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => rows() }) }) }) }
}));
vi.mock('$lib/server/scene-assets-v1.js', () => ({ readSceneGlbV1: read }));
vi.mock('$lib/character-animation/glb-mesh-ids-v1.js', () => ({ glbTriangleCountsV1: () => new Map([['node:0:0', 2]]) }));

import { loadMeshTriangleCountsV1 } from './mesh-asset-triangles-v1.js';

const ref = (sha: string) => ({ caseId: 'case', assetId: 'asset', assetSha256: sha.repeat(64) });

describe('loadMeshTriangleCountsV1', () => {
	beforeEach(() => {
		rows.mockReset().mockReturnValue([{ sceneId: 'scene' }]);
		read.mockReset();
	});

	it('returns null without reading storage when the case has no such GLB', async () => {
		rows.mockReturnValue([]);
		await expect(loadMeshTriangleCountsV1(ref('a'))).resolves.toBeNull();
		expect(read).not.toHaveBeenCalled();
	});

	it('reads the file once per hash and still checks the case every time', async () => {
		read.mockResolvedValue({ bytes: new Uint8Array(), sha256: 'b'.repeat(64) });
		await expect(loadMeshTriangleCountsV1(ref('b'))).resolves.toEqual(new Map([['node:0:0', 2]]));
		await loadMeshTriangleCountsV1(ref('b'));
		expect(read).toHaveBeenCalledTimes(1);
		rows.mockReturnValue([]);
		await expect(loadMeshTriangleCountsV1(ref('b'))).resolves.toBeNull();
	});

	it('returns null for other bytes and passes a failed verification on', async () => {
		read.mockResolvedValue({ bytes: new Uint8Array(), sha256: 'd'.repeat(64) });
		await expect(loadMeshTriangleCountsV1(ref('c'))).resolves.toBeNull();
		read.mockRejectedValue(new Error('SCENE_ASSET_READBACK_MISMATCH'));
		await expect(loadMeshTriangleCountsV1(ref('c'))).rejects.toThrow('SCENE_ASSET_READBACK_MISMATCH');
	});
});
