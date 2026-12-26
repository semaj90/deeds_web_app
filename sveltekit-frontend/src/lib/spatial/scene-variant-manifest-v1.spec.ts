import { describe, expect, it } from 'vitest';
import {
	addSceneVariantV1,
	createSceneImportSnapshotV1,
	createSceneVariantRegistryV1,
	detectRendererBackendV1,
	mulberry32V1,
	selectSceneVariantV1,
} from './scene-variant-manifest-v1.js';

const SHA_A = `sha256:${'a'.repeat(64)}`;
const SHA_B = `sha256:${'b'.repeat(64)}`;
const SHA_C = `sha256:${'c'.repeat(64)}`;

describe('scene-variant-manifest-v1', () => {
	it('produces identical sequences from the same seed via mulberry32V1', () => {
		const r1 = mulberry32V1(829145);
		const r2 = mulberry32V1(829145);
		const seq1 = [r1(), r1(), r1(), r1()];
		const seq2 = [r2(), r2(), r2(), r2()];
		expect(seq1).toEqual(seq2);
		expect(seq1.every((v) => v >= 0 && v < 1)).toBe(true);
	});

	it('manages immutable import snapshots and competing hypothesis variants without mutation', () => {
		const snap = createSceneImportSnapshotV1({
			snapshotId: 'snap-sf-01',
			sourceRef: 'geo/sf-block.geojson',
			sourceRevision: SHA_A,
			inputSha256: SHA_B,
			sourceClass: 1,
		});
		const reg0 = createSceneVariantRegistryV1(snap);
		const reg1 = addSceneVariantV1(reg0, {
			variantId: 'var-a',
			seed: 101,
			label: 'Baseline inferred',
			sourceClass: 1,
			configDigest: SHA_B,
		});
		const reg2 = addSceneVariantV1(reg1, {
			variantId: 'var-b',
			seed: 202,
			label: 'Synthetic interior',
			sourceClass: 0,
			configDigest: SHA_C,
		});
		expect(reg0.variants.length).toBe(0);
		expect(reg2.variants.length).toBe(2);
		expect(reg2.selectedVariantId).toBe('var-a');

		const reg3 = selectSceneVariantV1(reg2, 'var-b');
		expect(reg3.selectedVariantId).toBe('var-b');
		expect(reg3.canonicalAuthority).toBe(false);
		expect(() => selectSceneVariantV1(reg3, 'missing')).toThrow(/VARIANT_NOT_IN_SNAPSHOT/);
	});

	it('reports actual renderer backend from live instance properties', () => {
		expect(detectRendererBackendV1({ isWebGPURenderer: true, backend: { isWebGPUBackend: true } })).toBe('webgpu');
		expect(detectRendererBackendV1({ isWebGPURenderer: true, backend: { isWebGLBackend: true } })).toBe('webgl2');
		expect(detectRendererBackendV1({ capabilities: { isWebGL2: true } })).toBe('webgl2');
		expect(detectRendererBackendV1({ capabilities: { isWebGL2: false } })).toBe('webgl1');
		expect(detectRendererBackendV1(null)).toBe('unknown');
	});
});
