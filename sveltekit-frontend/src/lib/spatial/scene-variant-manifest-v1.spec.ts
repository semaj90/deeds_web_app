import { describe, expect, it } from 'vitest';
import {
	addSceneVariantV1,
	createSceneImportSnapshotFromBytesV1,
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

describe('import snapshot provenance', () => {
	const input = {
		sourceRef: 'overture/footprints.json',
		sourceRevision: `sha256:${'a'.repeat(64)}`,
		sourceClass: 0 as const,
	};
	const bytes = (text: string) => new TextEncoder().encode(text);

	it('hashes the imported bytes and gives the same ID for the same input', async () => {
		const first = await createSceneImportSnapshotFromBytesV1({ ...input, bytes: bytes('abc') });
		expect(first.inputSha256).toBe('sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		expect(await createSceneImportSnapshotFromBytesV1({ ...input, bytes: bytes('abc') })).toEqual(first);
		const edited = await createSceneImportSnapshotFromBytesV1({ ...input, bytes: bytes('abd') });
		expect(edited.snapshotId).not.toBe(first.snapshotId);
		await expect(createSceneImportSnapshotFromBytesV1({ ...input, bytes: bytes('') })).rejects.toThrow(/EMPTY_IMPORT/);
	});

	it('never lets a variant claim stronger provenance than its snapshot', async () => {
		const snapshot = await createSceneImportSnapshotFromBytesV1({ ...input, bytes: bytes('abc') });
		const registry = createSceneVariantRegistryV1(snapshot);
		const variant = { variantId: 'v', seed: 1, label: 'x', configDigest: input.sourceRevision };
		expect(() => addSceneVariantV1(registry, { ...variant, sourceClass: 2 })).toThrow(
			/VARIANT_SOURCE_CLASS_EXCEEDS_SNAPSHOT/,
		);
		expect(() => addSceneVariantV1(registry, { ...variant, sourceClass: 7 as 0 })).toThrow(/INVALID_SOURCE_CLASS/);
		expect(addSceneVariantV1(registry, { ...variant, sourceClass: 0 }).variants).toHaveLength(1);
	});
});
