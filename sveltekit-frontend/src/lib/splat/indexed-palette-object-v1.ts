import type { IndexedTexture4BppV1 } from './indexed-palette-texture-v1.js';
import {
	IDENTITY_MODE7_UV_AFFINE_V1,
	parseMode7UvAffineV1,
	type Mode7UvAffineV1,
} from './mode7-uv-affine-v1.js';
import {
	createIndexedPaletteShaderMaterialV1,
	createIndexedPaletteShaderTexturesV1,
	createIndexedPaletteTslMaterialV1,
	type IndexedPaletteShaderTexturesV1
} from './indexed-palette-shader-v1.js';
import {
	selectIndexedPaletteRendererPathV1,
	type IndexedPaletteBackendV1,
	type IndexedPaletteRendererPathV1
} from './indexed-palette-renderer-paths-v1.js';

/**
 * Applies the packed indexed-palette material to every UV-mapped mesh under an imported
 * object (OBJ/FBX/GLB), using the renderer path for the active backend (openspec 11.44.3).
 *
 * One packed index texture and palette are created for the whole object and shared by all
 * materials (the optimization that keeps GPU texel bytes independent of mesh count).
 * The rgbaTexture is the expanded RGBA image used by the compatibility path and as the
 * source map that the shader builders clone from. Original materials are kept for restore().
 */
export type IndexedPaletteSkipReasonV1 = 'NO_UV_ATTRIBUTE' | 'MATERIAL_ARRAY_UNSUPPORTED';

export interface IndexedPaletteSkippedMeshV1 {
	readonly name: string;
	readonly reason: IndexedPaletteSkipReasonV1;
}

export interface IndexedPaletteObjectApplicationV1 {
	readonly path: IndexedPaletteRendererPathV1;
	/** Meshes that received the packed or compatibility material. */
	readonly meshCount: number;
	/** Meshes left unchanged: no UVs, or multi-material meshes. Equals skippedMeshes.length. */
	readonly skippedMeshCount: number;
	/** Explicit per-mesh skip status, so a skipped mesh is never silently untextured. */
	readonly skippedMeshes: readonly IndexedPaletteSkippedMeshV1[];
	/** Meshes already carrying a material from an earlier application; not wrapped twice. */
	readonly alreadyAppliedMeshCount: number;
	readonly textures: IndexedPaletteShaderTexturesV1 | null;
	restore(): void;
	dispose(): void;
}

/**
 * Non-colour slots that the TSL builder does not copy (it only carries colour, roughness,
 * metalness, opacity). They are carried by reference so emissive and other maps stay intact.
 */
const TSL_CARRIED_SLOTS = [
	'emissive', 'emissiveIntensity', 'emissiveMap',
	'normalMap', 'normalScale', 'roughnessMap', 'metalnessMap',
	'aoMap', 'aoMapIntensity', 'alphaMap', 'bumpMap', 'bumpScale',
	'displacementMap', 'displacementScale', 'lightMap', 'lightMapIntensity',
] as const;

function carryNonColourSlots(source: any, next: any): void {
	for (const key of TSL_CARRIED_SLOTS) {
		if (source[key] !== undefined) next[key] = source[key];
	}
	next.needsUpdate = true;
}

/** Materials created by this module. Used to detect double application. */
const managedMaterials = new WeakSet<object>();

/**
 * Converts a UV affine so the packed shader can sample a texture with flipY=false
 * (glTF convention: v=0 is the first image row). The packed path always maps
 * pixel row = (1 - v) for flipY=true sources (OBJ/FBX/three default), so the
 * composed affine maps V' = 1 - V.
 */
export function uvAffineForTextureFlipV1(
	uvAffine: Mode7UvAffineV1,
	flipY: boolean | undefined,
): Mode7UvAffineV1 {
	const [a, b, tx, c, d, ty] = parseMode7UvAffineV1(uvAffine);
	if (flipY !== false) return [a, b, tx, c, d, ty] as const;
	// 0 - x (not -x) so a zero coefficient stays +0 rather than -0.
	return [a, b, tx, 0 - c, 0 - d, 1 - ty] as const;
}

export function applyIndexedPaletteToObjectV1(
	three: any,
	root: any,
	indexed: IndexedTexture4BppV1,
	rgbaTexture: any,
	backend: IndexedPaletteBackendV1,
	maxTextureSize = 4096,
	uvAffine: Mode7UvAffineV1 = IDENTITY_MODE7_UV_AFFINE_V1,
): IndexedPaletteObjectApplicationV1 {
	if (!root || typeof root.traverse !== 'function') throw new TypeError('INDEXED_PALETTE_OBJECT_ROOT_INVALID');
	if (!rgbaTexture) throw new TypeError('INDEXED_PALETTE_OBJECT_RGBA_TEXTURE_REQUIRED');
	const tslAvailable = Boolean(three?.TSL && three?.MeshStandardNodeMaterial);
	const path = selectIndexedPaletteRendererPathV1(backend, tslAvailable);
	// SkinnedMesh and InstancedMesh both report isMesh; they keep their skinning/instancing
	// because the replacement is a material swap and the geometry is untouched.
	const sampleAffine = uvAffineForTextureFlipV1(uvAffine, rgbaTexture.flipY);

	const meshes: any[] = [];
	const skippedMeshes: IndexedPaletteSkippedMeshV1[] = [];
	let alreadyAppliedMeshCount = 0;
	root.traverse((object: any) => {
		if (!object.isMesh) return;
		const name = String(object.name ?? '');
		if (Array.isArray(object.material)) {
			skippedMeshes.push({ name, reason: 'MATERIAL_ARRAY_UNSUPPORTED' });
			return;
		}
		if (!object.geometry?.attributes?.uv) {
			skippedMeshes.push({ name, reason: 'NO_UV_ATTRIBUTE' });
			return;
		}
		if (object.material && managedMaterials.has(object.material)) {
			alreadyAppliedMeshCount += 1;
			return;
		}
		meshes.push(object);
	});

	const originals = new Map<any, any>();
	const created: any[] = [];
	const replacements = new Map<any, any>();
	const textures = path === 'rgba-compat' || meshes.length === 0
		? null
		: createIndexedPaletteShaderTexturesV1(three, indexed, maxTextureSize);

	for (const mesh of meshes) {
		const original = mesh.material;
		originals.set(mesh, original);
		// Meshes that share one original material get one shared replacement (created and disposed once).
		const shareable = original?.isMaterial === true;
		if (shareable && replacements.has(original)) {
			mesh.material = replacements.get(original);
			continue;
		}
		const source = shareable ? original.clone() : new three.MeshStandardMaterial();
		// Only the map slot is replaced; emissive, normal, roughness and other maps stay on the clone.
		source.map = rgbaTexture;
		source.needsUpdate = true;

		let next: any;
		if (path === 'webgl2-glsl-packed') {
			next = createIndexedPaletteShaderMaterialV1(three, source, indexed, maxTextureSize, textures!, sampleAffine).material;
		} else if (path === 'webgpu-tsl-packed') {
			next = createIndexedPaletteTslMaterialV1(three, source, indexed, maxTextureSize, textures!, sampleAffine).material;
		} else {
			next = source;
		}
		if (path === 'webgpu-tsl-packed') carryNonColourSlots(source, next);
		if (next !== source) source.dispose?.();
		managedMaterials.add(next);
		created.push(next);
		if (shareable) replacements.set(original, next);
		mesh.material = next;
	}

	let restored = false;
	let disposed = false;
	return {
		path,
		meshCount: meshes.length,
		skippedMeshCount: skippedMeshes.length,
		skippedMeshes,
		alreadyAppliedMeshCount,
		textures,
		restore() {
			if (restored) return;
			restored = true;
			for (const [mesh, original] of originals) mesh.material = original;
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			this.restore();
			// Only materials created here are disposed. Original materials and the caller's
			// rgbaTexture (and any original map) are not owned by this adapter.
			for (const material of created) material.dispose?.();
			textures?.dispose();
		}
	};
}
