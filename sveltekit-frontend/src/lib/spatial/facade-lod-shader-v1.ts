/**
 * Hybrid Facade LOD & Procedural 4 KiB Window Shader (`ASSET-02`, `ASSET-03`, `ASSET-05`, `ASSET-07`).
 *
 * Samples the exact same `4,096 B` shared blue-glass `DataTexture` from `shared-window-asset-v1.ts`
 * directly on instanced building box faces in **1 single draw call** with **0 separate window
 * meshes** and **0 window instance matrices**. Reuses the shell's instance matrix for scale.
 */
import * as THREE from 'three';

export type FacadeTournamentVariantIdV1 =
	| 'A_transparent_doubleside'
	| 'B_transparent_frontside'
	| 'C_opaque_frontside'
	| 'D_alphatest_frontside'
	| 'E_procedural_facade_4kb'
	| 'F_chr_bank_128kb'
	| 'hybrid';

export interface FacadeTournamentVariantV1 {
	readonly id: FacadeTournamentVariantIdV1;
	readonly shortLabel: string;
	readonly usesWindowMeshes: boolean;
	readonly textureBytes: number;
	readonly side: 'DoubleSide' | 'FrontSide';
	readonly transparent: boolean;
	readonly alphaTest: number;
}

export const FACADE_TOURNAMENT_VARIANTS_V1: readonly FacadeTournamentVariantV1[] = Object.freeze([
	{
		id: 'A_transparent_doubleside',
		shortLabel: 'A · Transp DoubleSide',
		usesWindowMeshes: true,
		textureBytes: 4096,
		side: 'DoubleSide',
		transparent: true,
		alphaTest: 0
	},
	{
		id: 'B_transparent_frontside',
		shortLabel: 'B · Transp FrontSide',
		usesWindowMeshes: true,
		textureBytes: 4096,
		side: 'FrontSide',
		transparent: true,
		alphaTest: 0
	},
	{
		id: 'C_opaque_frontside',
		shortLabel: 'C · Opaque FrontSide',
		usesWindowMeshes: true,
		textureBytes: 4096,
		side: 'FrontSide',
		transparent: false,
		alphaTest: 0
	},
	{
		id: 'D_alphatest_frontside',
		shortLabel: 'D · AlphaTest FrontSide',
		usesWindowMeshes: true,
		textureBytes: 4096,
		side: 'FrontSide',
		transparent: false,
		alphaTest: 0.5
	},
	{
		id: 'E_procedural_facade_4kb',
		shortLabel: 'E · Procedural 4 KB (1 draw)',
		usesWindowMeshes: false,
		textureBytes: 4096,
		side: 'FrontSide',
		transparent: false,
		alphaTest: 0
	},
	{
		id: 'F_chr_bank_128kb',
		shortLabel: 'F · CHR Bank 128 KB (1 draw)',
		usesWindowMeshes: false,
		textureBytes: 131072,
		side: 'FrontSide',
		transparent: false,
		alphaTest: 0
	},
	{
		id: 'hybrid',
		shortLabel: 'Hybrid LOD',
		usesWindowMeshes: true,
		textureBytes: 4096 + 131072,
		side: 'FrontSide',
		transparent: false,
		alphaTest: 0
	}
]);

export type FacadeLodTierV1 = 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3' | 'CULLED';

export const FACADE_LOD_THRESHOLDS_PX_V1 = Object.freeze({
	lod0MinPx: 300,
	lod1MinPx: 80,
	lod2MinPx: 16,
	hysteresisRatio: 0.1
});

/**
 * Manifest-driven projected-screen-height LOD selector with hysteresis to prevent popping.
 * Thresholds are initial tuning parameters, not hardware-qualified defaults.
 */
export function classifyFacadeLodV1(
	projectedHeightPx: number,
	options: {
		readonly inFrustum?: boolean;
		readonly prevTier?: FacadeLodTierV1;
		readonly hysteresisRatio?: number;
	} = {}
): FacadeLodTierV1 {
	if (options.inFrustum === false || !Number.isFinite(projectedHeightPx) || projectedHeightPx <= 0) {
		return 'CULLED';
	}
	const prev = options.prevTier;
	const ratio = options.hysteresisRatio ?? FACADE_LOD_THRESHOLDS_PX_V1.hysteresisRatio;
	const h = prev && prev !== 'CULLED' && Number.isFinite(ratio) ? Math.max(0, Math.min(0.49, ratio)) : 0;
	const { lod0MinPx, lod1MinPx, lod2MinPx } = FACADE_LOD_THRESHOLDS_PX_V1;
	const up0 = lod0MinPx * (prev === 'LOD0' ? 1 - h : 1 + h);
	const up1 = lod1MinPx * (prev === 'LOD1' || prev === 'LOD0' ? 1 - h : 1 + h);
	const up2 = lod2MinPx * (prev === 'LOD0' || prev === 'LOD1' || prev === 'LOD2' ? 1 - h : 1 + h);

	if (projectedHeightPx >= up0) return 'LOD0';
	if (projectedHeightPx >= up1) return 'LOD1';
	if (projectedHeightPx >= up2) return 'LOD2';
	return 'LOD3';
}

export interface FacadeMemoryComparisonV1 {
	readonly buildings: number;
	readonly totalWindowPanes: number;
	readonly detailedWindowPanes: number;
	readonly fp32MatricesBytes: number;
	readonly proposedPacked16Bytes: number;
	readonly proposedDict8Bytes: number;
	readonly proceduralScaleAttrBytes: number;
	readonly sharedGlassTextureBytes: number;
	readonly legacyChrTextureBytes: number;
	/** Explicitly false until a WGSL/GLSL shader directly consumes packed descriptors. */
	readonly packedGpuConsumed: false;
}

export function estimateFacadeMemoryComparisonV1(
	buildings: number,
	totalWindowPanes: number,
	detailedFraction = 0.1
): FacadeMemoryComparisonV1 {
	const detailedWindowPanes = Math.ceil(totalWindowPanes * Math.max(0, Math.min(1, detailedFraction)));
	return {
		buildings,
		totalWindowPanes,
		detailedWindowPanes,
		fp32MatricesBytes: totalWindowPanes * 64,
		proposedPacked16Bytes: buildings * 32 + detailedWindowPanes * 16 + 4096,
		proposedDict8Bytes: buildings * 32 + detailedWindowPanes * 8 + 4096,
		proceduralScaleAttrBytes: 0,
		sharedGlassTextureBytes: 4096,
		legacyChrTextureBytes: 131072,
		packedGpuConsumed: false
	};
}

export const PROCEDURAL_FACADE_VERT_GLSL_V1 = /* glsl */ `
varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vWorldNormal;
varying vec3 vInstScale;
varying vec3 vInstColor;

void main() {
	vObjPos = position;
	vObjNormal = normal;
	vInstScale = vec3(1.0);
	#ifdef USE_INSTANCING_COLOR
		vInstColor = instanceColor;
	#else
		vInstColor = vec3(1.0);
	#endif
	vec4 worldPos = vec4(position, 1.0);
	#ifdef USE_INSTANCING
		worldPos = instanceMatrix * worldPos;
		vInstScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
		vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
	#else
		vWorldNormal = normalize(mat3(modelMatrix) * normal);
	#endif
	worldPos = modelMatrix * worldPos;
	gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const PROCEDURAL_FACADE_FRAG_GLSL_V1 = /* glsl */ `
uniform sampler2D uGlassTex;
uniform vec3 uSunDir;
uniform float uToonBands;
uniform float uToonEnabled;

varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vWorldNormal;
varying vec3 vInstScale;
varying vec3 vInstColor;

void main() {
	vec3 n = normalize(vWorldNormal);
	float ndotl = clamp(dot(n, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
	float shade = uToonEnabled > 0.5
		? (0.34 + 0.66 * (floor(ndotl * uToonBands) / max(1.0, uToonBands - 1.0)))
		: (0.36 + 0.64 * ndotl);

	// Roof / ground caps remain concrete without windows
	if (abs(vObjNormal.y) > 0.5) {
		vec3 roofCol = mix(vInstColor, vec3(0.18, 0.20, 0.24), 0.28);
		gl_FragColor = vec4(roofCol * shade, 1.0);
		return;
	}

// Metric wall coordinates derived from the existing shell instance matrix.
	float span = abs(vObjNormal.z) > 0.5 ? vInstScale.x : vInstScale.z;
	float uCoord = abs(vObjNormal.z) > 0.5 ? (vObjPos.x + 0.5) : (vObjPos.z + 0.5);
	float vCoord = vObjPos.y + 0.5;

	float cols = 2.0;
	float rows = clamp(floor(vInstScale.y / 3.0 + 0.5), 1.0, 5.0);

	// Keep narrow vertical & base/top margins as painted building shell
	float inBandU = step(0.11, uCoord) * step(uCoord, 0.89);
	float inBandV = step(0.11, vCoord) * step(vCoord, 0.93);
	float colPos = fract(((uCoord - 0.11) / 0.78) * cols);
	float rowPos = fract(((vCoord - 0.11) / 0.82) * rows);

	float inPane = inBandU * inBandV
		* step(0.19, colPos) * step(colPos, 0.81)
		* step(0.22, rowPos) * step(rowPos, 0.78);
	float inFrame = inBandU * inBandV
		* step(0.14, colPos) * step(colPos, 0.86)
		* step(0.16, rowPos) * step(rowPos, 0.84)
		* (1.0 - inPane);

	// Sample exact same 4,096 B shared blue-glass diagonal sheen texture inside each pane
	vec2 glassUv = vec2((colPos - 0.19) / 0.62, (rowPos - 0.22) / 0.56);
	vec3 glassRgb = texture2D(uGlassTex, clamp(glassUv, 0.0, 1.0)).rgb * vec3(0.76, 0.90, 1.05);
	vec3 wallRgb = vInstColor * shade;
	vec3 frameRgb = vec3(0.09, 0.11, 0.15) * shade;

	// Subtle horizontal concrete spandrel trim per floor
	float spandrel = step(rowPos, 0.06) * inBandV;
	wallRgb = mix(wallRgb, wallRgb * 0.78, spandrel * 0.5);

	vec3 finalRgb = mix(wallRgb, frameRgb, inFrame);
	finalRgb = mix(finalRgb, glassRgb * (0.68 + 0.32 * shade), inPane);

	// Slight edge hint on narrow buildings to avoid flat-plane vanishing
	if (span < 2.0) finalRgb = wallRgb;

	gl_FragColor = vec4(finalRgb, 1.0);
}
`;

export function createProceduralFacadeMaterialV1(
	sharedGlassTexture: THREE.Texture,
	options: { readonly toonBands?: number; readonly toonEnabled?: boolean } = {}
): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		vertexShader: PROCEDURAL_FACADE_VERT_GLSL_V1,
		fragmentShader: PROCEDURAL_FACADE_FRAG_GLSL_V1,
		uniforms: {
			uGlassTex: { value: sharedGlassTexture },
			uSunDir: { value: new THREE.Vector3(70, 120, 50).normalize() },
			uToonBands: { value: options.toonBands ?? 4.0 },
			uToonEnabled: { value: (options.toonEnabled ?? true) ? 1.0 : 0.0 }
		},
		side: THREE.FrontSide,
		transparent: false,
		depthWrite: true
	});
}
