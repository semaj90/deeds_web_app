import { describe, expect, it } from 'vitest';
import type { ColdObjectStorePort } from '@deeds/parent-atlas';
import {
	buildPs1OrderingTablePacketsV1,
	canonicalizeSceneLayoutV1,
	restoreTurboVecIndexFromSeaweedV1,
	saveSceneLayoutToSeaweedV1,
	snapshotTurboVecIndexToSeaweedV1,
} from './scene-layout-seaweedfs-v1';

function createMemoryStore(): ColdObjectStorePort {
	const map = new Map<string, { bytes: Uint8Array; contentType?: string }>();
	return {
		async putObject(input) {
			map.set(`${input.bucket}/${input.objectKey}`, { bytes: input.bytes, contentType: input.contentType });
			return { etag: 'mem', bytesWritten: input.bytes.byteLength };
		},
		async getObject(input) {
			const hit = map.get(`${input.bucket}/${input.objectKey}`);
			if (!hit) throw new Error('NOT_FOUND');
			return hit.bytes;
		},
		async headObject(input) {
			const hit = map.get(`${input.bucket}/${input.objectKey}`);
			return { contentLength: hit?.bytes.byteLength ?? 0, contentType: hit?.contentType ?? null, etag: hit ? 'mem' : null };
		},
	};
}

describe('scene-layout-seaweedfs-v1', () => {
	it('canonicalizes layout.json, orders PS1 packets, and round-trips via SeaweedFS ColdObjectStorePort', async () => {
		const store = createMemoryStore();
		const layout = canonicalizeSceneLayoutV1({
			case_id: 'case_001',
			render_policy: 'tekken_3d_hybrid',
			background: { type: 'spz_or_impostor', asset_key: 'cases/case_001/room.spz' },
			static_evidence: [
				{ id: 'ev_01', asset_key: 'cases/case_001/weapon.glb', pos: [1.42, 0.85, -2.1], quat: [0, 0.38, 0, 0.92], scale: [1, 1, 1], lut_byte: 4 },
			],
			video_tracks: [
				{ t_ms: 12400, actor_id: 'actor_01', pos: [0.5, 0, -1.2], yaw_rad: 1.57, speaker_id: 'spk_0', source_frame: 'keyframes/f_00124.jpg' },
			],
			camera: { pos: [0, 1.65, 3.2], target: [0.5, 0.9, -1.2], fov: 50 },
		});

		expect(layout.revision_sha256).toMatch(/^sha256:[a-f0-9]{64}$/);
		const packets = buildPs1OrderingTablePacketsV1(layout);
		expect(packets.map((p) => p.kind)).toEqual(['background', 'static_evidence', 'video_track']);

		const saved = await saveSceneLayoutToSeaweedV1({ store, layout });
		expect(saved.objectKey).toContain('cases/case_001/revisions/');

		const indexBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
		const snap = await snapshotTurboVecIndexToSeaweedV1({ store, indexBytes, idMapJson: '{"0":"chunk-1"}' });
		const restored = await restoreTurboVecIndexFromSeaweedV1({ store, expectedSha256: snap.indexSha256 });
		expect(Array.from(restored.indexBytes)).toEqual(Array.from(indexBytes));
		expect(restored.idMapJson).toBe('{"0":"chunk-1"}');
	});
});
