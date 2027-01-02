import {
	RETRO_PBR_MATERIAL_REVISION_V1,
	unpackRetroPbrToMapsV1,
	validateRetroPbrMaterialV1,
	type RetroPbrMaterialAssetV1
} from '../spatial/retro-pbr-material-texel-v1.js';
import {
	INDEXED_PALETTE16_V1,
	INDEXED_PALETTE_TEXTURE_REVISION_V1,
	type IndexedTexture4BppV1
} from './indexed-palette-texture-v1.js';
import {
	IDENTITY_MODE7_UV_AFFINE_V1,
	parseMode7UvAffineV1,
	type Mode7UvAffineV1,
} from './mode7-uv-affine-v1.js';

export const INDEXED_PALETTE_SHADER_REVISION_V1 = 'atlas-indexed-palette-shader-v1' as const;

export interface IndexedPaletteShaderTexturesV1 {
	readonly packedIndexTexture: any;
	readonly paletteTexture: any;
	readonly packedTextureWidth: number;
	readonly packedTextureHeight: number;
	readonly gpuTexelBytes: number;
	dispose(): void;
}

export interface IndexedPaletteShaderMaterialV1 {
	readonly material: any;
	readonly textures: IndexedPaletteShaderTexturesV1;
}

/**
 * Uploads the existing low-nibble-first 4bpp stream as an R8 texture plus a
 * 16-entry RGBA palette. The byte stream is laid into a bounded 2D texture;
 * the shader reconstructs the original row-major pixel ordinal before nibble
 * selection, so odd image widths retain the codec's cross-row nibble order.
 */
export function createIndexedPaletteShaderTexturesV1(
	three: any,
	indexed: IndexedTexture4BppV1,
	maxTextureSize = 4096
): IndexedPaletteShaderTexturesV1 {
	if (indexed.format !== INDEXED_PALETTE_TEXTURE_REVISION_V1
		|| indexed.paletteRevision !== INDEXED_PALETTE_TEXTURE_REVISION_V1
		|| !Number.isSafeInteger(indexed.width) || indexed.width <= 0
		|| !Number.isSafeInteger(indexed.height) || indexed.height <= 0
		|| indexed.pixelCount !== indexed.width * indexed.height
		|| indexed.packedIndices.byteLength !== Math.ceil(indexed.pixelCount / 2)) {
		throw new RangeError('INDEXED_PALETTE_SHADER_INPUT_INVALID');
	}
	if (!Number.isSafeInteger(maxTextureSize) || maxTextureSize < 1) {
		throw new RangeError('INDEXED_PALETTE_SHADER_MAX_TEXTURE_SIZE_INVALID');
	}
	if (!three?.DataTexture || three.RedFormat === undefined || three.RGBAFormat === undefined) {
		throw new Error('INDEXED_PALETTE_SHADER_THREE_DATA_TEXTURE_UNAVAILABLE');
	}

	const byteCount = indexed.packedIndices.byteLength;
	const packedTextureWidth = Math.max(1, Math.min(maxTextureSize, Math.ceil(Math.sqrt(byteCount))));
	const packedTextureHeight = Math.max(1, Math.ceil(byteCount / packedTextureWidth));
	if (packedTextureHeight > maxTextureSize) {
		throw new RangeError('INDEXED_PALETTE_SHADER_TEXTURE_EXCEEDS_DEVICE_LIMIT');
	}

	const packedBytes = new Uint8Array(packedTextureWidth * packedTextureHeight);
	packedBytes.set(indexed.packedIndices);
	const packedIndexTexture = new three.DataTexture(
		packedBytes,
		packedTextureWidth,
		packedTextureHeight,
		three.RedFormat,
		three.UnsignedByteType
	);
	packedIndexTexture.name = `${INDEXED_PALETTE_SHADER_REVISION_V1} · packed 4bpp indices`;
	packedIndexTexture.colorSpace = three.NoColorSpace;
	packedIndexTexture.flipY = false;
	packedIndexTexture.unpackAlignment = 1;
	packedIndexTexture.magFilter = three.NearestFilter;
	packedIndexTexture.minFilter = three.NearestFilter;
	packedIndexTexture.wrapS = three.ClampToEdgeWrapping;
	packedIndexTexture.wrapT = three.ClampToEdgeWrapping;
	packedIndexTexture.generateMipmaps = false;
	packedIndexTexture.needsUpdate = true;

	const paletteBytes = new Uint8Array(INDEXED_PALETTE16_V1.length * 4);
	for (const entry of INDEXED_PALETTE16_V1) {
		paletteBytes.set(entry.rgba, entry.index * 4);
	}
	const paletteTexture = new three.DataTexture(
		paletteBytes,
		INDEXED_PALETTE16_V1.length,
		1,
		three.RGBAFormat,
		three.UnsignedByteType
	);
	paletteTexture.name = `${INDEXED_PALETTE_SHADER_REVISION_V1} · ${INDEXED_PALETTE_TEXTURE_REVISION_V1}`;
	paletteTexture.colorSpace = three.SRGBColorSpace;
	paletteTexture.magFilter = three.NearestFilter;
	paletteTexture.minFilter = three.NearestFilter;
	paletteTexture.wrapS = three.ClampToEdgeWrapping;
	paletteTexture.wrapT = three.ClampToEdgeWrapping;
	paletteTexture.generateMipmaps = false;
	paletteTexture.needsUpdate = true;

	let disposed = false;
	return {
		packedIndexTexture,
		paletteTexture,
		packedTextureWidth,
		packedTextureHeight,
		gpuTexelBytes: packedBytes.byteLength + paletteBytes.byteLength,
		dispose() {
			if (disposed) return;
			disposed = true;
			packedIndexTexture.dispose();
			paletteTexture.dispose();
		}
	};
}

/**
 * Creates a cloned lit Three.js material whose map fragment samples packed
 * palette indices. Use only with the WebGL2 backend; WebGPU keeps the expanded
 * RGBA compatibility preview until a matching TSL node-material path exists.
 */
export function createIndexedPaletteShaderMaterialV1(
	three: any,
	sourceMaterial: any,
	indexed: IndexedTexture4BppV1,
	maxTextureSize = 4096,
	sharedTextures?: IndexedPaletteShaderTexturesV1,
	uvAffine: Mode7UvAffineV1 = IDENTITY_MODE7_UV_AFFINE_V1,
): IndexedPaletteShaderMaterialV1 {
	if (!sourceMaterial?.map) throw new Error('INDEXED_PALETTE_SHADER_REQUIRES_UV_MAPPED_SOURCE_MATERIAL');
	const [a, b, tx, c, d, ty] = parseMode7UvAffineV1(uvAffine);
	const textures = sharedTextures ?? createIndexedPaletteShaderTexturesV1(three, indexed, maxTextureSize);
	const material = sourceMaterial.clone();
	const priorCompile = material.onBeforeCompile;
	const priorCacheKey = material.customProgramCacheKey?.bind(material) ?? (() => '');

	material.onBeforeCompile = (shader: any, renderer: any) => {
		priorCompile?.call(material, shader, renderer);
		if (!shader.fragmentShader.includes('#include <map_fragment>')) {
			throw new Error('INDEXED_PALETTE_SHADER_MAP_CHUNK_NOT_FOUND');
		}
		shader.uniforms.uAtlasPackedIndices = { value: textures.packedIndexTexture };
		shader.uniforms.uAtlasPalette = { value: textures.paletteTexture };
		shader.uniforms.uAtlasSourceSize = { value: new three.Vector2(indexed.width, indexed.height) };
		shader.uniforms.uAtlasPackedSize = { value: new three.Vector2(textures.packedTextureWidth, textures.packedTextureHeight) };
		shader.uniforms.uAtlasUvAffine0 = { value: new three.Vector3(a, b, tx) };
		shader.uniforms.uAtlasUvAffine1 = { value: new three.Vector3(c, d, ty) };
		shader.fragmentShader = shader.fragmentShader.replace(
			'#include <common>',
			`#include <common>\n` +
			'uniform sampler2D uAtlasPackedIndices;\n' +
			'uniform sampler2D uAtlasPalette;\n' +
			'uniform vec2 uAtlasSourceSize;\n' +
			'uniform vec2 uAtlasPackedSize;\n' +
			'uniform vec3 uAtlasUvAffine0;\n' +
			'uniform vec3 uAtlasUvAffine1;'
		);
		shader.fragmentShader = shader.fragmentShader.replace(
			'#include <map_fragment>',
			`#ifdef USE_MAP
	vec2 atlasUv = vec2(dot(uAtlasUvAffine0, vec3(vMapUv, 1.0)), dot(uAtlasUvAffine1, vec3(vMapUv, 1.0)));
	vec2 atlasPixel = vec2(
		floor(clamp(atlasUv.x, 0.0, 0.999999) * uAtlasSourceSize.x),
		floor(clamp(1.0 - atlasUv.y, 0.0, 0.999999) * uAtlasSourceSize.y)
	);
	float atlasPixelOrdinal = atlasPixel.y * uAtlasSourceSize.x + atlasPixel.x;
	float atlasByteOrdinal = floor(atlasPixelOrdinal * 0.5);
	vec2 atlasByteCoordinate = vec2(
		mod(atlasByteOrdinal, uAtlasPackedSize.x),
		floor(atlasByteOrdinal / uAtlasPackedSize.x)
	);
	vec2 atlasByteUv = vec2(
		(atlasByteCoordinate.x + 0.5) / uAtlasPackedSize.x,
		(atlasByteCoordinate.y + 0.5) / uAtlasPackedSize.y
	);
	float atlasPackedByte = floor(texture2D(uAtlasPackedIndices, atlasByteUv).r * 255.0 + 0.5);
	float atlasPaletteIndex = mod(atlasPixelOrdinal, 2.0) < 1.0
		? mod(atlasPackedByte, 16.0)
		: floor(atlasPackedByte / 16.0);
	vec4 sampledDiffuseColor = texture2D(uAtlasPalette, vec2((atlasPaletteIndex + 0.5) / 16.0, 0.5));
	diffuseColor *= sampledDiffuseColor;
#endif`
		);
	};
	material.customProgramCacheKey = () => `${priorCacheKey()}|${INDEXED_PALETTE_SHADER_REVISION_V1}|${indexed.format}|${indexed.paletteRevision}`;
	material.name = `${sourceMaterial.name || 'Material'} · ${INDEXED_PALETTE_SHADER_REVISION_V1}`;
	material.userData = {
		...material.userData,
		atlasIndexedPaletteShaderRevision: INDEXED_PALETTE_SHADER_REVISION_V1,
		atlasIndexedPaletteFormat: indexed.format,
		atlasIndexedPaletteRevision: indexed.paletteRevision,
		atlasIndexedPaletteUvAffine: [a, b, tx, c, d, ty],
	};
	material.needsUpdate = true;
	return { material, textures };
}

export interface IndexedPaletteTslMaterialV1 {
	readonly material: any;
	readonly textures: IndexedPaletteShaderTexturesV1;
}

/**
 * WebGPU path: the same packed R8 index texture and 16-entry palette as the GLSL path,
 * decoded with a TSL node graph on a MeshStandardNodeMaterial. Requires the
 * `three/webgpu` namespace (`three.TSL`, `three.MeshStandardNodeMaterial`).
 * The index formula mirrors GLSL line-for-line: clamp(uv) * source size, row-major
 * ordinal, byte = ordinal / 2, even ordinal = low nibble.
 */
export function createIndexedPaletteTslMaterialV1(
	three: any,
	sourceMaterial: any,
	indexed: IndexedTexture4BppV1,
	maxTextureSize = 4096,
	sharedTextures?: IndexedPaletteShaderTexturesV1,
	uvAffine: Mode7UvAffineV1 = IDENTITY_MODE7_UV_AFFINE_V1,
): IndexedPaletteTslMaterialV1 {
	if (!sourceMaterial?.map) throw new Error('INDEXED_PALETTE_TSL_REQUIRES_UV_MAPPED_SOURCE_MATERIAL');
	const tsl = three?.TSL;
	if (!tsl || !three.MeshStandardNodeMaterial) throw new Error('INDEXED_PALETTE_TSL_UNAVAILABLE');
	const [a, b, tx, c, d, ty] = parseMode7UvAffineV1(uvAffine);
	const textures = sharedTextures ?? createIndexedPaletteShaderTexturesV1(three, indexed, maxTextureSize);
	const { texture, uv, uniform, vec2, vec3, float, select, mod, floor, clamp } = tsl;

	const sourceSize = uniform(new three.Vector2(indexed.width, indexed.height));
	const packedSize = uniform(new three.Vector2(textures.packedTextureWidth, textures.packedTextureHeight));
	const packedTexture = texture(textures.packedIndexTexture);
	const paletteTexture = texture(textures.paletteTexture);

	const coord = uv();
	const atlasU = coord.x.mul(a).add(coord.y.mul(b)).add(tx);
	const atlasV = coord.x.mul(c).add(coord.y.mul(d)).add(ty);
	const pixelX = floor(clamp(atlasU, float(0), float(0.999999)).mul(sourceSize.x));
	const pixelY = floor(clamp(float(1).sub(atlasV), float(0), float(0.999999)).mul(sourceSize.y));
	const ordinal = pixelY.mul(sourceSize.x).add(pixelX);
	const byteOrdinal = floor(ordinal.mul(0.5));
	const byteU = mod(byteOrdinal, packedSize.x).add(0.5).div(packedSize.x);
	const byteV = floor(byteOrdinal.div(packedSize.x)).add(0.5).div(packedSize.y);
	const packedByte = floor(packedTexture.sample(vec2(byteU, byteV)).r.mul(255).add(0.5));
	const paletteIndex = select(
		mod(ordinal, 2).lessThan(1),
		mod(packedByte, 16),
		floor(packedByte.div(16))
	);
	const paletteColor = paletteTexture.sample(vec2(paletteIndex.add(0.5).div(16), 0.5));

	const material = new three.MeshStandardNodeMaterial();
	material.colorNode = paletteColor.rgb.mul(vec3(sourceMaterial.color.r, sourceMaterial.color.g, sourceMaterial.color.b));
	// Phong sources (the OBJ loader default) have no roughness/metalness; copying undefined renders black.
	material.roughness = Number.isFinite(sourceMaterial.roughness) ? sourceMaterial.roughness : 0.85;
	material.metalness = Number.isFinite(sourceMaterial.metalness) ? sourceMaterial.metalness : 0;
	material.side = sourceMaterial.side ?? 0;
	material.transparent = Boolean(sourceMaterial.transparent);
	material.opacity = Number.isFinite(sourceMaterial.opacity) ? sourceMaterial.opacity : 1;
	material.name = `${sourceMaterial.name || 'Material'} · ${INDEXED_PALETTE_SHADER_REVISION_V1} · TSL`;
	material.userData = {
		...(sourceMaterial.userData ?? {}),
		atlasIndexedPaletteShaderRevision: INDEXED_PALETTE_SHADER_REVISION_V1,
		atlasIndexedPaletteFormat: indexed.format,
		atlasIndexedPaletteRevision: indexed.paletteRevision,
		atlasIndexedPaletteRendererPath: 'webgpu-tsl-packed',
		atlasIndexedPaletteUvAffine: [a, b, tx, c, d, ty],
	};
	material.needsUpdate = true;
	return { material, textures };
}

/** Experimental packed Retro-PBR path; existing CI4 renderer remains untouched.
 * Uses RGBA8 upload for portability (two packed bytes in R/G, B=0, A=255).
 * GPU allocation is reported independently, not as the CHR3D storage size.
 * UVs must be present and tangent-space convention must agree with authoring.
 */
export function createRetroPbrTslMaterialV1(three: any, asset: RetroPbrMaterialAssetV1, normalStrength = 1) {
	validateRetroPbrMaterialV1(asset);
	if (!Number.isFinite(normalStrength) || normalStrength < 0 || normalStrength > 2) throw new RangeError('Invalid normal strength');
	const tsl = three?.TSL;
	if (!tsl?.normalMap || !three.MeshStandardNodeMaterial || !three.DataTexture) throw new Error('RETRO_PBR_TSL_UNAVAILABLE');
	const { texture, uv, vec2, float, mod, floor, clamp, normalMap } = tsl;
	const rgba = new Uint8Array(asset.width * asset.height * 4);
	for (let i = 0; i < asset.width * asset.height; i++) {
		rgba.set([asset.texelsLE[i * 2]!, asset.texelsLE[i * 2 + 1]!, 0, 255], i * 4);
	}
	const textures: any[] = [];
	function upload(bytes: Uint8Array, width: number, height: number, colorSpace: any) {
		const t = new three.DataTexture(bytes, width, height, three.RGBAFormat, three.UnsignedByteType);
		textures.push(t);
		t.colorSpace = colorSpace;
		t.flipY = false; t.unpackAlignment = 1;
		t.magFilter = t.minFilter = three.NearestFilter;
		t.wrapS = t.wrapT = three.ClampToEdgeWrapping;
		t.generateMipmaps = false; t.needsUpdate = true;
		return t;
	}
	let material: any;
	try {
		const packed = upload(rgba, asset.width, asset.height, three.NoColorSpace);
		const color = upload(asset.colorPalette.slice(), 16, 1, three.SRGBColorSpace);
		const normals = upload(asset.normalPalette.slice(), 16, 1, three.NoColorSpace);
		const coord = uv();
		const x = floor(clamp(coord.x, float(0), float(0.999999)).mul(asset.width));
		const y = floor(clamp(float(1).sub(coord.y), float(0), float(0.999999)).mul(asset.height));
		const p = texture(packed).sample(vec2(x.add(0.5).div(asset.width), y.add(0.5).div(asset.height)));
		const lo = floor(p.r.mul(255).add(0.5));
		const hi = floor(p.g.mul(255).add(0.5));
		const paletteUv = (index: any) => vec2(index.add(0.5).div(16), 0.5);
		material = new three.MeshStandardNodeMaterial();
		material.colorNode = texture(color).sample(paletteUv(mod(lo, 16))).rgb;
		material.normalNode = normalMap(texture(normals).sample(paletteUv(floor(lo.div(16)))).rgb, vec2(normalStrength));
		material.roughnessNode = mod(hi, 16).div(15);
		material.aoNode = floor(hi.div(16)).div(15);
		material.metalness = 0;
		material.name = RETRO_PBR_MATERIAL_REVISION_V1;
		material.userData = { atlasMaterialRevision: asset.revision, atlasMaterialProvenance: asset.provenance };
		material.needsUpdate = true;
		return { material, textures, gpuTexelBytes: rgba.byteLength + 128,
			dispose() { material.dispose(); textures.forEach(t => t.dispose()); } };
	} catch (error) {
		material?.dispose();
		textures.forEach(t => t.dispose());
		throw error;
	}
}

/** WebGL2 compatibility fallback for RetroPbrMaterialAssetV1.
 * Unpacks to RGBA8 albedo (sRGB), tangent normal (UNORM), roughness (linear), and AO (linear)
 * DataTextures matching the exact bit-unpack and color-space conventions of createRetroPbrTslMaterialV1.
 */
export function createRetroPbrWebGl2MaterialV1(three: any, asset: RetroPbrMaterialAssetV1, normalStrength = 1) {
	validateRetroPbrMaterialV1(asset);
	if (!Number.isFinite(normalStrength) || normalStrength < 0 || normalStrength > 2) {
		throw new RangeError('Invalid normal strength');
	}
	if (!three?.MeshStandardMaterial || !three?.DataTexture || !three?.Vector2) {
		throw new Error('RETRO_PBR_WEBGL2_UNAVAILABLE');
	}
	const maps = unpackRetroPbrToMapsV1(asset);
	const textures: any[] = [];
	function upload(bytes: Uint8Array, colorSpace: any) {
		const t = new three.DataTexture(bytes, maps.width, maps.height, three.RGBAFormat, three.UnsignedByteType);
		textures.push(t);
		t.colorSpace = colorSpace;
		t.flipY = false;
		t.unpackAlignment = 1;
		t.magFilter = t.minFilter = three.NearestFilter;
		t.wrapS = t.wrapT = three.ClampToEdgeWrapping;
		t.generateMipmaps = false;
		t.needsUpdate = true;
		return t;
	}
	let material: any;
	try {
		const albedoTex = upload(maps.albedoRgba, three.SRGBColorSpace);
		const normalTex = upload(maps.normalRgba, three.NoColorSpace);
		const roughnessTex = upload(maps.roughnessRgba, three.NoColorSpace);
		const aoTex = upload(maps.aoRgba, three.NoColorSpace);
		material = new three.MeshStandardMaterial({
			map: albedoTex,
			normalMap: normalTex,
			normalScale: new three.Vector2(normalStrength, normalStrength),
			roughnessMap: roughnessTex,
			roughness: 1,
			aoMap: aoTex,
			aoMapIntensity: 1,
			metalness: 0
		});
		material.name = `${RETRO_PBR_MATERIAL_REVISION_V1} · WebGL2`;
		material.userData = {
			atlasMaterialRevision: asset.revision,
			atlasMaterialProvenance: asset.provenance,
			atlasRetroPbrRendererPath: 'webgl2-unpacked-fallback'
		};
		material.needsUpdate = true;
		const gpuTexelBytes =
			maps.albedoRgba.byteLength +
			maps.normalRgba.byteLength +
			maps.roughnessRgba.byteLength +
			maps.aoRgba.byteLength;
		return {
			material,
			textures,
			maps,
			gpuTexelBytes,
			dispose() {
				material.dispose();
				textures.forEach((t) => t.dispose());
			}
		};
	} catch (error) {
		material?.dispose();
		textures.forEach((t) => t.dispose());
		throw error;
	}
}
