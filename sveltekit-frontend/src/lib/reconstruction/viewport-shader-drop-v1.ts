import * as THREE from 'three';
import { z } from 'zod';
import {
	PROCEDURAL_MATERIAL_BANK_V1,
	decodeCi4ToRgbaV1,
	generateMaterialIndicesV1
} from '$lib/spatial/procedural-material-bank-v1.js';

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

function buildMaterialForDrop(payload: ViewportShaderDropPayloadV1): THREE.Material {
	const sid = payload.shader_id.toLowerCase();

	if (payload.kind === 'texture') {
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
	const mat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.45, metalness: 0.15 });
	mat.userData.__atlasShaderDropOwned = true;
	return mat;
}

export function applyShaderDropToThreeMeshV1(
	mesh: THREE.Mesh,
	payload: ViewportShaderDropPayloadV1
): ViewportShaderDropResultV1 {
	const validated = viewportShaderDropPayloadSchemaV1.parse(payload);
	const prev = mesh.material;
	const disposeOne = (m: THREE.Material) => {
		if (!m.userData?.__atlasShaderDropOwned) return;
		const tex = m.userData.__atlasShaderDropTex as THREE.Texture | undefined;
		tex?.dispose();
		m.dispose();
	};
	if (Array.isArray(prev)) {
		for (const m of prev) disposeOne(m);
	} else if (prev) {
		disposeOne(prev);
	}

	const nextMat = buildMaterialForDrop(validated);
	mesh.material = nextMat;
	mesh.userData.appliedShaderId = validated.shader_id;
	mesh.userData.appliedTitleId = validated.title_id;
	mesh.userData.appliedTileId = validated.tile_id ?? null;

	return {
		meshName: mesh.name || mesh.uuid,
		shader_id: validated.shader_id,
		title_id: validated.title_id,
		tile_id: validated.tile_id ?? null,
		kind: validated.kind
	};
}
