/**
 * Shared low-memory blue-glass window asset (`32×32` RGBA = `4,096 B` uncompressed, zero mipmaps,
 * DOM-free) reused across vehicles (`CatalogMiniPreview3D.svelte`) and instanced building facades
 * (`procedural-world-canary/+page.svelte`).
 *
 * Ref-counted GPU texture + unit-quad geometry helper prevents per-instance/per-route duplication
 * and cuts texture VRAM by `96.9%` vs. repeating a `256×128` RGBA CHR bank (`131,072 B`).
 */
import * as THREE from 'three';

export const SHARED_WINDOW_TILE_SIZE_V1 = 32;
export const SHARED_WINDOW_TEXTURE_BYTES_V1 =
	SHARED_WINDOW_TILE_SIZE_V1 * SHARED_WINDOW_TILE_SIZE_V1 * 4; // 4,096 B
export const LEGACY_CHR_BANK_RGBA_BYTES_V1 = 256 * 128 * 4; // 131,072 B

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
 * Optionally stamps a crisp 1px dark outer rim (`withFrame: true`) when needed, while defaulting
 * to frameless glass so one exact buffer serves both car windows and instanced building panes.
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

let cachedTexture: THREE.DataTexture | null = null;
let textureRefCount = 0;

export interface SharedWindowTextureHandleV1 {
	readonly texture: THREE.DataTexture;
	readonly byteLength: number;
	readonly size: number;
	release: () => void;
}

/**
 * Ref-counted singleton `32×32` RGBA `THREE.DataTexture` (`4,096 B` GPU upload, zero mipmaps).
 * Every caller MUST invoke `handle.release()` once on unmount/dispose; never call
 * `handle.texture.dispose()` directly so sibling meshes/routes never see a freed GPU handle.
 */
export function acquireSharedWindowTextureV1(): SharedWindowTextureHandleV1 {
	if (!cachedTexture) {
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
		cachedTexture = tex;
	}
	textureRefCount += 1;
	const tex = cachedTexture;
	let released = false;
	return {
		texture: tex,
		byteLength: SHARED_WINDOW_TEXTURE_BYTES_V1,
		size: SHARED_WINDOW_TILE_SIZE_V1,
		release() {
			if (released) return;
			released = true;
			textureRefCount = Math.max(0, textureRefCount - 1);
			if (textureRefCount === 0 && cachedTexture) {
				cachedTexture.dispose();
				cachedTexture = null;
			}
		}
	};
}

export function getSharedWindowTextureStatsV1(): {
	readonly live: boolean;
	readonly refCount: number;
	readonly bytes: number;
	readonly savingsPctVsLegacyChr: number;
} {
	const savingsPctVsLegacyChr = Number(
		((1 - SHARED_WINDOW_TEXTURE_BYTES_V1 / LEGACY_CHR_BANK_RGBA_BYTES_V1) * 100).toFixed(1)
	);
	return {
		live: cachedTexture !== null,
		refCount: textureRefCount,
		bytes: cachedTexture ? SHARED_WINDOW_TEXTURE_BYTES_V1 : 0,
		savingsPctVsLegacyChr
	};
}

export function createSharedWindowMaterialV1(
	texture: THREE.Texture,
	options: {
		readonly wireframe?: boolean;
		readonly opacity?: number;
		readonly polygonOffset?: boolean;
	} = {}
): THREE.MeshStandardMaterial {
	return new THREE.MeshStandardMaterial({
		color: '#7cc4fa',
		map: texture,
		transparent: true,
		opacity: options.opacity ?? 0.78,
		roughness: 0.14,
		metalness: 0.45,
		depthWrite: false,
		wireframe: options.wireframe ?? false,
		side: THREE.DoubleSide,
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
 * Deterministic instanced window-pane placement across all 4 vertical faces of a building box.
 * Uses the exact same unit quad (`1×1`, 2 tris) and shared `4,096 B` blue-glass texture as vehicles.
 * Pure math — works in Node tests without Three.js or DOM.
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
