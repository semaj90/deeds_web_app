import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { applySimilarity3d } from './calibration.js';
import { parseSplatAnchorTextV1, placementToSimilarityV1, similarityToPlacementV1 } from './scene-splat-placement-v1.js';
import type { SceneSplatResidentV1 } from './scene-splat-set-v1.js';
import { applySceneSplatPlacementV1, createSceneSplatLayerV1, createSceneSplatObjectV1 } from './scene-splat-three-v1.js';
import { parseSpz } from './spz-loader.js';

describe('splat placement', () => {
	it('round-trips controls and matches the calibration convention', () => {
		const transform = placementToSimilarityV1({ position: [1, 2, 3], rotationDeg: [10, 40, -20], scale: 2 });
		const back = similarityToPlacementV1(transform);
		back.rotationDeg.forEach((v, i) => expect(v).toBeCloseTo([10, 40, -20][i]));
		const object = new THREE.Object3D();
		applySceneSplatPlacementV1(object, { transform, visible: false });
		const three = new THREE.Vector3(0.5, -1, 2).applyMatrix4(object.matrixWorld).toArray();
		applySimilarity3d(transform, [0.5, -1, 2]).forEach((v, i) => expect(three[i]).toBeCloseTo(v));
		expect(object.visible).toBe(false);
		expect(() => placementToSimilarityV1({ position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: 0 })).toThrow();
	});

	it('parses anchor lines and names the bad one', () => {
		const parsed = parseSplatAnchorTextV1('fit 0 0 0 1 1 1\n\ncheck,1,0,0,2,1,1');
		expect(parsed.fitAnchors).toHaveLength(1);
		expect(parsed.checkAnchors[0]).toMatchObject({ id: 'line-3', splat: [1, 0, 0], worldM: [2, 1, 1] });
		expect(() => parseSplatAnchorTextV1('fit 1 2 3')).toThrow('Line 1');
	});
});

describe('splat layer', () => {
	const resident = { assetId: 'a', transform: null } as SceneSplatResidentV1;

	it('attaches, updates, removes and disposes', async () => {
		const scene = new THREE.Scene();
		const dispose = vi.fn();
		const layer = createSceneSplatLayerV1(scene, { create: async () => ({ object: new THREE.Object3D(), dispose }) });
		await layer.add(resident);
		layer.update('a', { transform: null, visible: false });
		expect(scene.children[0].visible).toBe(false);
		layer.dispose();
		expect(scene.children).toHaveLength(0);
		expect(dispose).toHaveBeenCalledTimes(1);
	});

	it('disposes an object removed while it was being built', async () => {
		const scene = new THREE.Scene();
		const dispose = vi.fn();
		const layer = createSceneSplatLayerV1(scene, { create: async () => ({ object: new THREE.Object3D(), dispose }) });
		const pending = layer.add(resident);
		layer.remove('a');
		await pending;
		expect(scene.children).toHaveLength(0);
		expect(dispose).toHaveBeenCalledTimes(1);
	});
});

describe('real splat object', () => {
	it('builds a GaussianSplat from a decoded fixture and disposes it', async () => {
		const bytes = new Uint8Array(readFileSync('src/lib/splat/fixtures/niantic-official-degree0-5pt.spz'));
		const built = await createSceneSplatObjectV1({ assetId: 'f', transform: null, data: parseSpz(bytes) } as SceneSplatResidentV1);
		expect((built.object as { isGaussianSplat?: boolean }).isGaussianSplat).toBe(true);
		expect(() => built.dispose()).not.toThrow();
	});
});
