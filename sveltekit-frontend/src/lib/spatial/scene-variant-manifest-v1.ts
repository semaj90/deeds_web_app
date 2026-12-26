/**
 * Clean-room immutable scene import snapshot, deterministic variant registry,
 * seeded PRNG, and live renderer backend detector (v1).
 *
 * Concepts adapted cleanly for Parent Atlas PSW (zero third-party code copied):
 *  - Immutable import snapshot (`sourceRevision` + `inputSha256`) decoupled from AI
 *  - Cheap deterministic scene variants (`variantNo`, `seed`, `sourceClass`) for
 *    comparing competing reconstructions without mutating canonical evidence
 *  - Live renderer backend inspection (reads instance capabilities, not config flags)
 */
import type { WorldSourceClassV1 } from './chr3d-world-tile-codec-v1.js';

export type ActualRendererBackendV1 = 'webgpu' | 'webgl2' | 'webgl1' | 'unknown';

export interface SceneImportSnapshotV1 {
	readonly schema: 'atlas.scene-import-snapshot.v1';
	readonly snapshotId: string;
	readonly sourceRef: string;
	readonly sourceRevision: string;
	readonly inputSha256: string;
	readonly sourceClass: WorldSourceClassV1;
	readonly canonicalAuthority: false;
}

export interface SceneVariantV1 {
	readonly variantId: string;
	readonly snapshotId: string;
	readonly variantNo: number;
	readonly seed: number;
	readonly label: string;
	readonly sourceClass: WorldSourceClassV1;
	readonly configDigest: string;
}

export interface SceneVariantRegistryV1 {
	readonly schema: 'atlas.scene-variant-registry.v1';
	readonly snapshot: SceneImportSnapshotV1;
	readonly variants: readonly SceneVariantV1[];
	readonly selectedVariantId: string | null;
	readonly canonicalAuthority: false;
}

/** Deterministic 32-bit seeded PRNG (Mulberry32) — forbids Math.random() in scene builders. */
export function mulberry32V1(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function assertSha256(value: string, field: string): void {
	if (!/^sha256:[a-f0-9]{64}$/.test(value)) {
		throw new Error(`INVALID_SHA256:${field}`);
	}
}

/** 0 synthetic < 1 inferred < 2 observed. */
function assertSourceClass(value: number): void {
	if (value !== 0 && value !== 1 && value !== 2) throw new Error(`INVALID_SOURCE_CLASS:${value}`);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Snapshot of the exact imported bytes. `inputSha256` is computed here, and `snapshotId` is derived
 * from (sourceRef, sourceRevision, inputSha256, sourceClass), so importing the same input again
 * yields the same ID and a unique constraint can deduplicate it.
 */
export async function createSceneImportSnapshotFromBytesV1(opts: {
	sourceRef: string;
	sourceRevision: string;
	bytes: Uint8Array;
	sourceClass: WorldSourceClassV1;
}): Promise<SceneImportSnapshotV1> {
	if (opts.bytes.byteLength === 0) throw new Error('EMPTY_IMPORT');
	const inputSha256 = `sha256:${await sha256Hex(opts.bytes)}`;
	const identity = JSON.stringify([opts.sourceRef, opts.sourceRevision, inputSha256, opts.sourceClass]);
	const snapshotId = `snapshot:${await sha256Hex(new TextEncoder().encode(identity))}`;
	const { bytes: _bytes, ...rest } = opts;
	return createSceneImportSnapshotV1({ ...rest, snapshotId, inputSha256 });
}

export function createSceneImportSnapshotV1(opts: {
	snapshotId: string;
	sourceRef: string;
	sourceRevision: string;
	inputSha256: string;
	sourceClass: WorldSourceClassV1;
}): SceneImportSnapshotV1 {
	if (!opts.snapshotId.trim() || !opts.sourceRef.trim()) {
		throw new Error('SNAPSHOT_IDENTITY_REQUIRED');
	}
	assertSha256(opts.sourceRevision, 'sourceRevision');
	assertSha256(opts.inputSha256, 'inputSha256');
	assertSourceClass(opts.sourceClass);
	return Object.freeze({
		schema: 'atlas.scene-import-snapshot.v1',
		snapshotId: opts.snapshotId,
		sourceRef: opts.sourceRef,
		sourceRevision: opts.sourceRevision,
		inputSha256: opts.inputSha256,
		sourceClass: opts.sourceClass,
		canonicalAuthority: false,
	});
}

export function createSceneVariantRegistryV1(snapshot: SceneImportSnapshotV1): SceneVariantRegistryV1 {
	return Object.freeze({
		schema: 'atlas.scene-variant-registry.v1',
		snapshot,
		variants: Object.freeze([]),
		selectedVariantId: null,
		canonicalAuthority: false,
	});
}

/** Add a new immutable variant without mutating the snapshot or prior variants. */
export function addSceneVariantV1(
	registry: SceneVariantRegistryV1,
	opts: { variantId: string; seed: number; label: string; sourceClass: WorldSourceClassV1; configDigest: string },
): SceneVariantRegistryV1 {
	if (!opts.variantId.trim()) throw new Error('VARIANT_ID_REQUIRED');
	if (registry.variants.some((v) => v.variantId === opts.variantId)) {
		throw new Error(`DUPLICATE_VARIANT_ID:${opts.variantId}`);
	}
	assertSha256(opts.configDigest, 'configDigest');
	assertSourceClass(opts.sourceClass);
	// A variant is derived from its snapshot, so it can never claim stronger provenance.
	if (opts.sourceClass > registry.snapshot.sourceClass) {
		throw new Error(`VARIANT_SOURCE_CLASS_EXCEEDS_SNAPSHOT:${opts.sourceClass}>${registry.snapshot.sourceClass}`);
	}
	const next: SceneVariantV1 = Object.freeze({
		variantId: opts.variantId,
		snapshotId: registry.snapshot.snapshotId,
		variantNo: registry.variants.length + 1,
		seed: opts.seed >>> 0,
		label: opts.label,
		sourceClass: opts.sourceClass,
		configDigest: opts.configDigest,
	});
	return Object.freeze({
		...registry,
		variants: Object.freeze([...registry.variants, next]),
		selectedVariantId: registry.selectedVariantId ?? next.variantId,
	});
}

/** Select an existing variant by ID (fails closed if missing). */
export function selectSceneVariantV1(
	registry: SceneVariantRegistryV1,
	variantId: string,
): SceneVariantRegistryV1 {
	const found = registry.variants.find((v) => v.variantId === variantId);
	if (!found || found.snapshotId !== registry.snapshot.snapshotId) {
		throw new Error(`VARIANT_NOT_IN_SNAPSHOT:${variantId}`);
	}
	return Object.freeze({ ...registry, selectedVariantId: variantId });
}

/**
 * Inspect a live Three.js renderer instance to report the ACTUAL backend used,
 * never trusting a build/config flag (WebGPURenderer can silently fall back to WebGL2).
 */
export function detectRendererBackendV1(renderer: {
	isWebGPURenderer?: boolean;
	backend?: { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
	capabilities?: { isWebGL2?: boolean };
} | null | undefined): ActualRendererBackendV1 {
	if (!renderer) return 'unknown';
	if (renderer.isWebGPURenderer) {
		if (renderer.backend?.isWebGPUBackend) return 'webgpu';
		if (renderer.backend?.isWebGLBackend) return 'webgl2';
		return 'unknown';
	}
	if (renderer.capabilities?.isWebGL2 === true) return 'webgl2';
	if (renderer.capabilities?.isWebGL2 === false) return 'webgl1';
	return 'unknown';
}
