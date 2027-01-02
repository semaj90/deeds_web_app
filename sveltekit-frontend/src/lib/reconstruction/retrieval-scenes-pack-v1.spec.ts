// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PACK_DIR = resolve(process.cwd(), 'static/parent-atlas/retrieval-scenes-v1');

describe('retrieval-scenes-pack-v1 integrity', () => {
	it('verifies all 4 staged GLB files match retrieval-manifest.json SHA-256, byteLength, glTF v2 magic, and focus bounds', () => {
		const manifest = JSON.parse(readFileSync(resolve(PACK_DIR, 'retrieval-manifest.json'), 'utf8')) as {
			schema: string;
			scenes: Array<{
				sceneId: string;
				conceptId: string;
				artifact: string;
				sha256: string;
				byteLength: number;
				objects: Array<{
					objectId: string;
					conceptId: string;
					bounds: { min: number[]; max: number[] };
					focus: { position: number[]; lookAt: number[]; fov: number; aspect: number; margin: number };
				}>;
			}>;
		};

		expect(manifest.schema).toBe('atlas.scene-retrieval-demo-pack.v1');
		expect(manifest.scenes).toHaveLength(4);

		let totalObjects = 0;
		for (const scene of manifest.scenes) {
			const glbBytes = readFileSync(resolve(PACK_DIR, scene.artifact));
			expect(glbBytes.byteLength).toBe(scene.byteLength);
			// glTF 2.0 binary magic "glTF" + version 2 LE
			expect(glbBytes.subarray(0, 4).toString('ascii')).toBe('glTF');
			expect(glbBytes.readUInt32LE(4)).toBe(2);
			expect(glbBytes.readUInt32LE(8)).toBe(glbBytes.byteLength);

			const digest = `sha256:${createHash('sha256').update(glbBytes).digest('hex')}`;
			expect(digest).toBe(scene.sha256);

			expect(scene.objects.length).toBeGreaterThan(0);
			totalObjects += scene.objects.length;
			for (const obj of scene.objects) {
				expect(obj.conceptId.startsWith('pa:')).toBe(true);
				expect(obj.bounds.min).toHaveLength(3);
				expect(obj.bounds.max).toHaveLength(3);
				for (let i = 0; i < 3; i++) {
					expect(obj.bounds.min[i]!).toBeLessThanOrEqual(obj.bounds.max[i]!);
				}
				expect(obj.focus.position.every(Number.isFinite)).toBe(true);
				expect(obj.focus.lookAt.every(Number.isFinite)).toBe(true);
				expect(obj.focus.fov).toBeGreaterThan(0);
			}
		}
		expect(totalObjects).toBe(48);
	});
});
