import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildSceneLodReportV1 } from './scene-lod-report-v1.js';

describe('scene LOD report', () => {
	it('measures source bytes and reports targets without changing geometry', () => {
		const geometry = new THREE.SphereGeometry(1, 64, 32);
		const texture = new THREE.DataTexture(new Uint8Array(256 * 256 * 4), 256, 256);
		const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture }));
		const group = new THREE.Group().add(mesh, mesh.clone());
		const before = geometry.index!.count;

		const [report] = buildSceneLodReportV1([{ id: 'ball', object: group, distanceMeters: 5 }]).objects;
		const bytes = Object.values(geometry.attributes).reduce((s, a) => s + a.array.byteLength, 0);
		expect(report.measured.triangles).toBe((before / 3) * 2);
		expect(report.measured.geometryBytes).toBe(bytes + geometry.index!.array.byteLength);
		expect(report.measured).toMatchObject({ textureCount: 1, textureBytes: 256 * 256 * 4, maxTextureEdge: 256 });
		expect(report.plannedTier).toBe('NEAR');
		expect(report.targets.FAR).toMatchObject({ targetTriangles: 136, textureEdge: 32, fitsWithoutChange: false });
		expect(geometry.index!.count).toBe(before);
	});

	it('marks an unreadable texture instead of counting it as zero-cost', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: new THREE.Texture() }));
		const [report] = buildSceneLodReportV1([{ id: 'box', object: mesh, distanceMeters: 500 }]).objects;
		expect(report.measured.unmeasuredTextures).toBe(1);
		expect(report.plannedTier).toBe('CULLED');
		expect(report.targets.NEAR.fitsWithoutChange).toBe(false);
	});

	it('rejects duplicate ids', () => {
		const object = new THREE.Group();
		const entry = { id: 'x', object, distanceMeters: 1 };
		expect(() => buildSceneLodReportV1([entry, entry])).toThrow('SCENE_LOD_IDS_NOT_UNIQUE');
	});
});
