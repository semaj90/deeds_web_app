/**
 * Shared low-memory blue-glass window asset (`32×32` RGBA = `4,096 B` uncompressed, zero mipmaps,
 * DOM-free) reused across vehicles (`CatalogMiniPreview3D.svelte`) and building facades
 * (`procedural-world-canary/+page.svelte` via instanced panes or procedural facade shader).
 *
 * Renderer-context-aware WeakMap ref-counting ensures separate WebGL/WebGPU contexts never
 * share or prematurely dispose another context's GPU upload, while multiple consumers inside
 * the same renderer context share exactly one `4,096 B` texture allocation.
 */
import * as THREE from 'three';

export const SHARED_WINDOW_TILE_SIZE_V1 = 32;
export const SHARED_WINDOW_TEXTURE_BYTES_V1 =
	SHARED_WINDOW_TILE_SIZE_V1 * SHARED_WINDOW_TILE_SIZE_V1 * 4; // 4,096 B
export const LEGACY_CHR_BANK_RGBA_BYTES_V1 = 256 * 128 * 4; // 131,072 B

export const SHARED_WINDOW_ASSET_META_V1 = Object.freeze({
	assetId: 'atlas.texture.blue-glass-32',
	revision: 'v1',
	width: SHARED_WINDOW_TILE_SIZE_V1,
	height: SHARED_WINDOW_TILE_SIZE_V1,
	byteLength: SHARED_WINDOW_TEXTURE_BYTES_V1,
	format: 'rgba8-unorm-srgb',
	sha256: 'c13b0b2ea5f8585057609e6df509bbd8d72bf1816ce68ed2ba5165c0a5b105bf'
});

interface ColorStop {
	readonly pos: number;
	readonly rgba: readonly [number, number, number, number];
}

// Exact diagonal sheen stops originally tuned for the sedan glass in CatalogMiniPreview3D.svelte
const BLUE_GLASS_STOPS_V1: readonly ColorStop[] = [
	{ pos: 0.0, rgba: [72, 148, 214, 184] },
	{ pos: 0.38, rgba: [128, 198, 245, 204] },
	{ pos: 0.46, rgba: [228, 246, 255, 235] },
	{ pos: 0.56, rgba: [110, 184, 238, 194] },
	{ pos: 1.0, rgba: [34, 88, 148, 199] }
];

function lerpChannel(a: number, b: number, t: number): number {
	return Math.round(a + (b - a) * t);
}

function sampleStops(t: number): readonly [number, number, number, number] {
	const clamped = Math.max(0, Math.min(1, t));
	for (let i = 0; i < BLUE_GLASS_STOPS_V1.length - 1; i++) {
		const a = BLUE_GLASS_STOPS_V1[i]!;
		const b = BLUE_GLASS_STOPS_V1[i + 1]!;
		if (clamped >= a.pos && clamped <= b.pos) {
			const span = b.pos - a.pos || 1;
			const u = (clamped - a.pos) / span;
			return [
				lerpChannel(a.rgba[0], b.rgba[0], u),
				lerpChannel(a.rgba[1], b.rgba[1], u),
				lerpChannel(a.rgba[2], b.rgba[2], u),
				lerpChannel(a.rgba[3], b.rgba[3], u)
			];
		}
	}
	return BLUE_GLASS_STOPS_V1[BLUE_GLASS_STOPS_V1.length - 1]!.rgba;
}

/**
 * Pure deterministic `32×32` RGBA diagonal blue-glass sheen buffer (`4,096 B`, zero DOM/Canvas).
 */
export function generateBlueGlassWindowRgbaV1(
	size = SHARED_WINDOW_TILE_SIZE_V1,
	options: { readonly withFrame?: boolean } = {}
): Uint8Array {
	const out = new Uint8Array(size * size * 4);
	const denom = Math.max(1, (size - 1) * 2);
	const withFrame = options.withFrame ?? false;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const off = (y * size + x) * 4;
			if (withFrame && (x === 0 || y === 0 || x === size - 1 || y === size - 1)) {
				out[off] = 24;
				out[off + 1] = 32;
				out[off + 2] = 48;
				out[off + 3] = 245;
				continue;
			}
			const [r, g, b, a] = sampleStops((x + y) / denom);
			out[off] = r;
			out[off + 1] = g;
			out[off + 2] = b;
			out[off + 3] = a;
		}
	}
	return out;
}

interface TextureSlot {
	texture: THREE.DataTexture;
	refCount: number;
}

const DEFAULT_CONTEXT_KEY: object = Object.freeze({ context: 'default-shared-window-context' });
const slotsByContext = new WeakMap<object, TextureSlot>();

export interface SharedWindowTextureHandleV1 {
	readonly assetId: string;
	readonly revision: string;
	readonly texture: THREE.DataTexture;
	readonly byteLength: number;
	readonly size: number;
	release: () => void;
}

/**
 * Renderer-context-scoped ref-counted `32×32` RGBA `THREE.DataTexture` (`4,096 B`, zero mipmaps).
 * Pass the owning `THREE.WebGLRenderer` (or context token) so separate GPU contexts keep
 * isolated allocations; omitting `contextKey` shares the default singleton.
 * Every caller MUST call `handle.release()` (idempotent, zero underflow).
 */
export function acquireSharedWindowTextureV1(
	contextKey: object = DEFAULT_CONTEXT_KEY
): SharedWindowTextureHandleV1 {
	let slot = slotsByContext.get(contextKey);
	if (!slot) {
		const rgba = generateBlueGlassWindowRgbaV1(SHARED_WINDOW_TILE_SIZE_V1);
		const tex = new THREE.DataTexture(
			rgba,
			SHARED_WINDOW_TILE_SIZE_V1,
			SHARED_WINDOW_TILE_SIZE_V1,
			THREE.RGBAFormat
		);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.flipY = false;
		tex.generateMipmaps = false;
		tex.minFilter = THREE.LinearFilter;
		tex.magFilter = THREE.LinearFilter;
		tex.needsUpdate = true;
		slot = { texture: tex, refCount: 0 };
		slotsByContext.set(contextKey, slot);
	}
	slot.refCount += 1;
	const ownedSlot = slot;
	let released = false;
	return {
		assetId: SHARED_WINDOW_ASSET_META_V1.assetId,
		revision: SHARED_WINDOW_ASSET_META_V1.revision,
		texture: ownedSlot.texture,
		byteLength: SHARED_WINDOW_TEXTURE_BYTES_V1,
		size: SHARED_WINDOW_TILE_SIZE_V1,
		release() {
			if (released) return;
			released = true;
			ownedSlot.refCount = Math.max(0, ownedSlot.refCount - 1);
			if (ownedSlot.refCount === 0 && slotsByContext.get(contextKey) === ownedSlot) {
				slotsByContext.delete(contextKey);
				ownedSlot.texture.dispose();
			}
		}
	};
}

export function getSharedWindowTextureStatsV1(
	contextKey: object = DEFAULT_CONTEXT_KEY
): {
	readonly live: boolean;
	readonly refCount: number;
	readonly bytes: number;
	readonly savingsPctVsLegacyChr: number;
} {
	const slot = slotsByContext.get(contextKey);
	const savingsPctVsLegacyChr = Number(
		((1 - SHARED_WINDOW_TEXTURE_BYTES_V1 / LEGACY_CHR_BANK_RGBA_BYTES_V1) * 100).toFixed(1)
	);
	return {
		live: Boolean(slot),
		refCount: slot?.refCount ?? 0,
		bytes: slot ? SHARED_WINDOW_TEXTURE_BYTES_V1 : 0,
		savingsPctVsLegacyChr
	};
}

export function createSharedWindowMaterialV1(
	texture: THREE.Texture,
	options: {
		readonly wireframe?: boolean;
		readonly opacity?: number;
		readonly polygonOffset?: boolean;
		readonly transparent?: boolean;
		readonly depthWrite?: boolean;
		readonly side?: THREE.Side;
		readonly alphaTest?: number;
		readonly basic?: boolean;
	} = {}
): THREE.Material {
	if (options.basic) {
		return new THREE.MeshBasicMaterial({
			map: texture,
			color: '#9fd4ff',
			side: options.side ?? THREE.FrontSide,
			transparent: options.transparent ?? false,
			alphaTest: options.alphaTest ?? 0,
			depthWrite: options.depthWrite ?? true,
			depthTest: true,
			wireframe: options.wireframe ?? false,
			polygonOffset: options.polygonOffset ?? false,
			polygonOffsetFactor: options.polygonOffset ? -1 : 0,
			polygonOffsetUnits: options.polygonOffset ? -1 : 0
		});
	}
	const transparent = options.transparent ?? true;
	return new THREE.MeshStandardMaterial({
		color: '#7cc4fa',
		map: texture,
		transparent,
		opacity: transparent ? (options.opacity ?? 0.78) : 1,
		alphaTest: options.alphaTest ?? 0,
		roughness: 0.14,
		metalness: 0.45,
		depthWrite: options.depthWrite ?? !transparent,
		wireframe: options.wireframe ?? false,
		side: options.side ?? THREE.DoubleSide,
		polygonOffset: options.polygonOffset ?? false,
		polygonOffsetFactor: options.polygonOffset ? -1 : 0,
		polygonOffsetUnits: options.polygonOffset ? -1 : 0
	});
}

export interface BuildingWindowBoxV1 {
	readonly x: number;
	readonly z: number;
	readonly width: number;
	readonly depth: number;
	readonly height: number;
	readonly floors: number;
}

export interface BuildingWindowInstanceTransformV1 {
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly rotY: number;
	readonly scaleX: number;
	readonly scaleY: number;
}

/**
 * Deterministic instanced window-pane placement across all 4 outward-facing vertical faces.
 * Unit plane +Y/+Z normal faces strictly outward for `FrontSide` culling compatibility.
 */
export function buildBuildingWindowInstancesV1(
	buildings: readonly BuildingWindowBoxV1[],
	options: {
		readonly maxRowsPerBuilding?: number;
		readonly colsPerFace?: number;
		readonly faceOffsetM?: number;
	} = {}
): BuildingWindowInstanceTransformV1[] {
	const maxRows = Math.max(1, options.maxRowsPerBuilding ?? 5);
	const cols = Math.max(1, options.colsPerFace ?? 2);
	const eps = options.faceOffsetM ?? 0.04;
	const out: BuildingWindowInstanceTransformV1[] = [];

	for (const b of buildings) {
		const rows = Math.max(1, Math.min(maxRows, Math.round(b.floors)));
		const rowStep = (b.height * 0.82) / rows;
		const baseY = b.height * 0.11;
		const paneH = Math.max(0.65, rowStep * 0.56);

		const pushFace = (
			span: number,
			outX: number,
			outZ: number,
			tangentX: number,
			tangentZ: number,
			rotY: number
		) => {
			const usableW = span * 0.78;
			const colStep = usableW / cols;
			const paneW = Math.max(0.7, colStep * 0.62);
			for (let r = 0; r < rows; r++) {
				const wy = baseY + (r + 0.5) * rowStep;
				for (let c = 0; c < cols; c++) {
					const offsetT = -usableW / 2 + (c + 0.5) * colStep;
					out.push({
						x: b.x + outX + tangentX * offsetT,
						y: wy,
						z: b.z + outZ + tangentZ * offsetT,
						rotY,
						scaleX: paneW,
						scaleY: paneH
					});
				}
			}
		};

		// +Z (front), -Z (back), +X (right), -X (left)
		pushFace(b.width, 0, b.depth / 2 + eps, 1, 0, 0);
		pushFace(b.width, 0, -(b.depth / 2 + eps), 1, 0, Math.PI);
		pushFace(b.depth, b.width / 2 + eps, 0, 0, 1, Math.PI / 2);
		pushFace(b.depth, -(b.width / 2 + eps), 0, 0, 1, -Math.PI / 2);
	}
	return out;
}
