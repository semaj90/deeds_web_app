import { describe, expect, it } from 'vitest';
import type { ColdObjectStorePort } from '@deeds/parent-atlas';
import { canonicalizeSceneLayoutV1 } from './scene-layout-seaweedfs-v1';
import {
	buildSpatialContextPromptFragmentV1,
	persistSceneLayoutEndToEndV1,
} from './scene-layout-e2e-bridge-v1';

describe('scene-layout-e2e-bridge-v1', () => {
	const store: ColdObjectStorePort = {
		async putObject(input) {
			return { etag: 'ok', bytesWritten: input.bytes.byteLength };
		},
		async getObject() {
			return new Uint8Array();
		},
		async headObject() {
			return { contentLength: 10, contentType: 'application/json', etag: 'ok' };
		},
	};

	const layout = canonicalizeSceneLayoutV1({
		case_id: 'case_001',
		render_policy: 'tekken_3d_hybrid',
		background: { type: 'spz_or_impostor', asset_key: 'cases/case_001/room.spz' },
		static_evidence: [
			{ id: 'ev_01', asset_key: 'cases/case_001/weapon.glb', pos: [1, 0, -2], quat: [0, 0, 0, 1], scale: [1, 1, 1], lut_byte: 4 },
		],
		video_tracks: [
			{ t_ms: 1000, actor_id: 'actor_01', pos: [0, 0, 0], yaw_rad: 0, source_frame: 'f1.jpg' },
		],
		camera: { pos: [0, 1.65, 3.2], target: [0, 0.9, -1], fov: 50 },
	});

	it('builds spatial prefill context and fails closed when scenePersistenceEnabled is false', async () => {
		const prefill = buildSpatialContextPromptFragmentV1(layout, 1000);
		expect(prefill.promptFragment).toContain('evidence ev_01');
		expect(prefill.promptFragment).toContain('actor actor_01');
		expect(prefill.canonicalAuthority).toBe(false);

		await expect(
			persistSceneLayoutEndToEndV1({ store, layout, scenePersistenceEnabled: false }),
		).rejects.toThrow('SCENE_PERSISTENCE_DISABLED');

		const res = await persistSceneLayoutEndToEndV1({
			store,
			layout,
			scenePersistenceEnabled: true,
			persistPg18Revision: async () => ({ revision: 7 }),
		});
		expect(res.pgRevision).toBe(7);
		expect(res.objectKey).toContain('cases/case_001/revisions/');
	});
});
