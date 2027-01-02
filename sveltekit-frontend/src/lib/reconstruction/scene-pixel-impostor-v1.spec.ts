import { describe, expect, it } from 'vitest';
import * as THREE_GPU from 'three/webgpu';
import * as THREE from 'three';
import {
	applyPixelBakeCellToTextureV1,
	createPixelSpriteTslMaterialV1,
	pixelBakeManifestV1Schema,
	selectPixelBakeCellV1,
	setPixelRepresentationV1,
	type PixelBakeManifestV1
} from './scene-pixel-impostor-v1.js';

const hash = 'a'.repeat(64);
const fixture = (): PixelBakeManifestV1 => ({
	schema: 'atlas.synthetic-pixel-bake.draft.v1', canonicalAuthority: false, sourceClass: 'SYNTHETIC_FIXTURE',
	sourceBlendSHA256: hash, sourceObjectId: 'car-red', conceptId: 'pa:object.transport.car', blenderVersion: '4.3.2',
	cellPixels: [64, 64], cameraProjection: 'orthographic', elevationDeg: 28,
	frames: ['dawn', 'day', 'night'].flatMap((profileId, row) => Array.from({ length: 8 }, (_, column) => ({
		file: `sprites/${profileId}_${String(column * 45).padStart(3, '0')}.png`, profileId: profileId as 'dawn' | 'day' | 'night',
		azimuthDeg: column * 45, row, column, sourceObjectId: 'car-red', sha256: hash
	})))
});

describe('scene pixel impostor v1', () => {
	it('validates all 24 profile and directional bindings and rejects mismatched object IDs', () => {
		const manifest = pixelBakeManifestV1Schema.parse(fixture());
		expect(manifest.frames).toHaveLength(24);
		const changed = fixture();
		changed.frames[0] = { ...changed.frames[0]!, sourceObjectId: 'car-blue' };
		expect(() => pixelBakeManifestV1Schema.parse(changed)).toThrow();
	});

	it('maps Three.js Y-up view directions and object yaw to the nearest Blender bake column', () => {
		const point = [0, 0, 0] as const;
		expect(selectPixelBakeCellV1({ profile: 'dawn', objectPosition: point, cameraPosition: [10, 0, 0], objectRotationY: 0 })).toMatchObject({ row: 0, column: 0 });
		expect(selectPixelBakeCellV1({ profile: 'day', objectPosition: point, cameraPosition: [0, 0, -10], objectRotationY: 0 })).toMatchObject({ row: 1, column: 2 });
		expect(selectPixelBakeCellV1({ profile: 'night', objectPosition: point, cameraPosition: [0, 0, -10], objectRotationY: Math.PI / 2 })).toMatchObject({ row: 2, column: 0 });
	});

	it('applies cell UVs and switches representations without moving or replacing the stable anchor', () => {
		const texture = new THREE.Texture();
		applyPixelBakeCellToTextureV1(texture, { row: 2, column: 7 });
		expect(texture.repeat.toArray()).toEqual([1 / 8, 1 / 3]);
		expect(texture.offset.x).toBeCloseTo(7 / 8);
		expect(texture.offset.y).toBeCloseTo(0);
		const anchor = new THREE.Group();
		anchor.position.set(3, 2, -4);
		anchor.userData.objectId = 'car-red';
		const mesh = new THREE.Group();
		const sprite = new THREE.Sprite();
		setPixelRepresentationV1({ anchor, mesh, sprite, mode: 'sprite' });
		expect(anchor.position.toArray()).toEqual([3, 2, -4]);
		expect(anchor.userData.objectId).toBe('car-red');
		expect([mesh.visible, sprite.visible]).toEqual([false, true]);
		setPixelRepresentationV1({ anchor, mesh, sprite, mode: 'mesh' });
		expect([mesh.visible, sprite.visible]).toEqual([true, false]);
	});

	it('builds a TSL sprite material that can run on WebGPU or the WebGL2 fallback backend', () => {
		const texture = new THREE.Texture();
		const material = createPixelSpriteTslMaterialV1(THREE_GPU, texture) as THREE.Material & { isSpriteNodeMaterial?: boolean; colorNode?: unknown; opacityNode?: unknown };
		expect(material.isSpriteNodeMaterial).toBe(true);
		expect(material.colorNode).toBeDefined();
		expect(material.opacityNode).toBeDefined();
		expect(material.userData.shaderRevision).toBe('atlas.pixel-sprite-tsl.v1');
	});
});
