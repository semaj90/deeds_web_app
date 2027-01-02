import * as THREE from 'three';
import { z } from 'zod';
import {
	PROCEDURAL_MATERIAL_BANK_V1,
	buildRetroPbrProceduralMaterialV1,
	decodeCi4ToRgbaV1,
	generateMaterialIndicesV1
} from '$lib/spatial/procedural-material-bank-v1.js';
import type { NormalV1 } from '$lib/spatial/retro-pbr-material-texel-v1.js';
import { createRetroPbrWebGl2MaterialV1 } from '$lib/splat/indexed-palette-shader-v1.js';

const OCEAN_FOURIER_PALETTES_V1: Record<string, { paletteHex: readonly string[]; roughness: number; metalness: number }> = {
	ocean_mirror: {
		paletteHex: ['#071b2e', '#0b263d', '#0f324d', '#143f5e', '#194c6e', '#205a7e', '#28698e', '#32789d', '#3e88ac', '#4d98ba', '#5fa8c6', '#74b8d2', '#8cc8dc', '#a6d7e6', '#c2e5ef', '#e2f3f8'],
		roughness: 0.12,
		metalness: 0.35
	},
	ocean_sparkle: {
		paletteHex: ['#0b1320', '#141e30', '#202a3f', '#30394e', '#43475c', '#59576a', '#726977', '#8c7b82', '#a68f8c', '#bfa595', '#d6bc9d', '#e7d2a8', '#f3e4b8', '#faf1cb', '#fdf8e0', '#fffef4'],
		roughness: 0.08,
		metalness: 0.45
	},
	ocean_foam: {
		paletteHex: ['#0c2738', '#14384c', '#1e4b61', '#295e76', '#36728a', '#46869d', '#589ab0', '#6daec1', '#83c1d1', '#9ad2df', '#b1e0ea', '#c7ebf2', '#daf3f8', '#eaf9fc', '#f5fcfe', '#ffffff'],
		roughness: 0.65,
		metalness: 0.05
	}
};

export const VIEWPORT_SHADER_DROP_MIME_V1 = 'application/x-atlas-viewport-shader+json';

export const viewportShaderDropPayloadSchemaV1 = z.object({
	schema: z.literal('atlas.viewport-shader-drop.v1').default('atlas.viewport-shader-drop.v1'),
	shader_id: z.string().trim().min(1).max(128),
	title_id: z.string().trim().min(1).max(128),
	tile_id: z.string().trim().min(1).max(128).optional(),
	kind: z.enum(['shader', 'texture']).default('shader')
}).strict();

export type ViewportShaderDropPayloadV1 = z.infer<typeof viewportShaderDropPayloadSchemaV1>;

export interface ViewportShaderDropResultV1 {
	readonly meshName: string;
	readonly shader_id: string;
	readonly title_id: string;
	readonly tile_id: string | null;
	readonly kind: 'shader' | 'texture';
	readonly status: 'applied' | 'unsupported';
	readonly reason?: 'UNKNOWN_SHADER_ID';
}

export function serializeViewportShaderDropV1(payload: Omit<ViewportShaderDropPayloadV1, 'schema'>): string {
	return JSON.stringify(viewportShaderDropPayloadSchemaV1.parse({ schema: 'atlas.viewport-shader-drop.v1', ...payload }));
}

export function parseViewportShaderDropV1(raw: string | null | undefined): ViewportShaderDropPayloadV1 | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw);
		const checked = viewportShaderDropPayloadSchemaV1.safeParse(parsed);
		return checked.success ? checked.data : null;
	} catch {
		return null;
	}
}

export function resolveDropPayloadFromCatalogHitV1(hit: {
	id: string;
	label: string;
	kind: string;
}): ViewportShaderDropPayloadV1 | null {
	if (hit.kind !== 'shader' && hit.kind !== 'texture') return null;
	const shaderId = hit.id.includes(':') ? hit.id.split(':').slice(1).join(':') : hit.id;
	if (!shaderId) return null;
	return {
		schema: 'atlas.viewport-shader-drop.v1',
		shader_id: shaderId,
		title_id: hit.label || hit.id,
		tile_id: hit.kind === 'texture' ? hit.id : undefined,
		kind: hit.kind
	};
}

function buildMaterialForDrop(payload: ViewportShaderDropPayloadV1): THREE.Material | null {
	const sid = payload.shader_id.toLowerCase();

	if (sid.includes('retro-pbr') || sid.includes('retro_pbr')) {
		const spec = PROCEDURAL_MATERIAL_BANK_V1.find((m) => sid.includes(m.id));
		if (!spec) return null;
		const size = 32 as const;
		const count = size * size;
		const normals: NormalV1[] = new Array(count);
		const roughness = new Float32Array(count);
		const ao = new Float32Array(count);
		const baseRough = spec.roughness / 255;
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const i = y * size + x;
				const nx = Math.sin((x / size) * Math.PI * 4) * 0.25;
				const ny = Math.cos((y / size) * Math.PI * 4) * 0.25;
				normals[i] = [nx, ny, Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny))];
				roughness[i] = Math.min(1, Math.max(0, baseRough));
				ao[i] = (x % 8 === 0 || y % 8 === 0) ? 0.55 : 0.9;
			}
		}
		const { asset } = buildRetroPbrProceduralMaterialV1(spec, size, { normals, roughness, ao }, spec.defaultSeed);
		const built = createRetroPbrWebGl2MaterialV1(THREE, asset, 1.0);
		built.material.userData.__atlasShaderDropOwned = true;
		built.material.userData.__atlasShaderDropDispose = built.dispose;
		return built.material;
	}

	if (payload.kind === 'texture') {
		const oceanVariant = OCEAN_FOURIER_PALETTES_V1[sid];
		if (oceanVariant) {
			const indices = generateMaterialIndicesV1('ocean_swell', 64, sid === 'ocean_sparkle' ? 77 : sid === 'ocean_foam' ? 99 : 42);
			const rgba = decodeCi4ToRgbaV1(indices, oceanVariant.paletteHex);
			const tex = new THREE.DataTexture(rgba, 64, 64, THREE.RGBAFormat);
			tex.colorSpace = THREE.SRGBColorSpace;
			tex.wrapS = THREE.RepeatWrapping;
			tex.wrapT = THREE.RepeatWrapping;
			tex.magFilter = THREE.NearestFilter;
			tex.minFilter = THREE.NearestFilter;
			tex.needsUpdate = true;
			const mat = new THREE.MeshStandardMaterial({
				map: tex,
				roughness: oceanVariant.roughness,
				metalness: oceanVariant.metalness
			});
			mat.userData.__atlasShaderDropOwned = true;
			mat.userData.__atlasShaderDropTex = tex;
			mat.userData.__atlasOceanVariant = sid;
			return mat;
		}
		const spec = PROCEDURAL_MATERIAL_BANK_V1.find((m) => m.id === payload.shader_id);
		if (spec) {
			const indices = generateMaterialIndicesV1(spec.id, 64, spec.defaultSeed);
			const rgba = decodeCi4ToRgbaV1(indices, spec.paletteHex);
			const tex = new THREE.DataTexture(rgba, 64, 64, THREE.RGBAFormat);
			tex.colorSpace = THREE.SRGBColorSpace;
			tex.wrapS = THREE.RepeatWrapping;
			tex.wrapT = THREE.RepeatWrapping;
			tex.magFilter = THREE.NearestFilter;
			tex.minFilter = THREE.NearestFilter;
			tex.needsUpdate = true;
			const mat = new THREE.MeshStandardMaterial({
				map: tex,
				roughness: spec.roughness / 255,
				metalness: spec.metallic / 255
			});
			mat.userData.__atlasShaderDropOwned = true;
			mat.userData.__atlasShaderDropTex = tex;
			return mat;
		}
		return null;
	}

	if (sid.includes('wireframe') || sid.includes('debug')) {
		const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true });
		mat.userData.__atlasShaderDropOwned = true;
		return mat;
	}
	if (sid.includes('comic') || sid.includes('toon') || sid.includes('cel')) {
		const mat = new THREE.MeshToonMaterial({ color: sid.includes('comic') ? 0xf59e0b : 0x5eead4 });
		mat.userData.__atlasShaderDropOwned = true;
		return mat;
	}
	if (sid.includes('n64') || sid.includes('ps1') || sid.includes('snes') || sid.includes('nes')) {
		const color = sid.includes('n64') ? 0x60a5fa : sid.includes('ps1') ? 0xa78bfa : sid.includes('snes') ? 0x34d399 : 0xf87171;
		const mat = new THREE.MeshLambertMaterial({ color, flatShading: true });
		mat.userData.__atlasShaderDropOwned = true;
		return mat;
	}
	if (sid.includes('phong')) {
		const mat = new THREE.MeshPhongMaterial({ color: 0x38bdf8, shininess: 64 });
		mat.userData.__atlasShaderDropOwned = true;
		return mat;
	}
	return null;
}

export function applyShaderDropToThreeMeshV1(
	mesh: THREE.Mesh,
	payload: ViewportShaderDropPayloadV1
): ViewportShaderDropResultV1 {
	const validated = viewportShaderDropPayloadSchemaV1.parse(payload);
	const nextMat = buildMaterialForDrop(validated);
	if (!nextMat) {
		return {
			meshName: mesh.name || mesh.uuid,
			shader_id: validated.shader_id,
			title_id: validated.title_id,
			tile_id: validated.tile_id ?? null,
			kind: validated.kind,
			status: 'unsupported',
			reason: 'UNKNOWN_SHADER_ID'
		};
	}
	const prev = mesh.material;
	const disposeOne = (m: THREE.Material) => {
		if (!m.userData?.__atlasShaderDropOwned) return;
		const customDispose = m.userData.__atlasShaderDropDispose as (() => void) | undefined;
		if (customDispose) {
			customDispose();
			return;
		}
		const tex = m.userData.__atlasShaderDropTex as THREE.Texture | undefined;
		tex?.dispose();
		m.dispose();
	};
	if (Array.isArray(prev)) {
		for (const m of prev) disposeOne(m);
	} else if (prev) {
		disposeOne(prev);
	}

	mesh.material = nextMat;
	mesh.userData.appliedShaderId = validated.shader_id;
	mesh.userData.appliedTitleId = validated.title_id;
	mesh.userData.appliedTileId = validated.tile_id ?? null;

	return {
		meshName: mesh.name || mesh.uuid,
		shader_id: validated.shader_id,
		title_id: validated.title_id,
		tile_id: validated.tile_id ?? null,
		kind: validated.kind,
		status: 'applied'
	};
}
