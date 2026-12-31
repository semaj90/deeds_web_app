/**
 * Read-only LOD report: measures each object's source triangles, geometry bytes and texture bytes, then
 * states near/mid/far targets against the tiers of `nes-lod-budget-v1`. Nothing is decimated or resized.
 */
import type { Object3D } from 'three';
import {
	CACHE_BUDGET_BYTES_V1,
	LOD_TRIANGLES_V1,
	planNesLodBudgetV1,
	type MeshLodTierV1
} from '../splat/nes-lod-budget-v1.js';

/** Largest texture edge offered per tier. NEAR matches the planner's 128px tile; MID and FAR halve it. */
export const LOD_TEXTURE_EDGE_V1 = { NEAR: 128, MID: 64, FAR: 32 } as const;

type TypedArrayLike = { byteLength: number };
type AttributeLike = { count: number; array?: TypedArrayLike; data?: { array: TypedArrayLike } };
type TextureLike = {
	isTexture?: boolean;
	isCompressedTexture?: boolean;
	generateMipmaps?: boolean;
	image?: { width?: number; height?: number; videoWidth?: number; videoHeight?: number };
	mipmaps?: ReadonlyArray<{ data?: TypedArrayLike }>;
};
type MeshLike = {
	isMesh?: boolean;
	isInstancedMesh?: boolean;
	count?: number;
	geometry?: { index: AttributeLike | null; attributes: Record<string, AttributeLike> };
	material?: object | object[];
};

export interface SceneLodObjectMeasureV1 {
	/** Instances included. */
	triangles: number;
	/** Unique vertex and index buffers. */
	geometryBytes: number;
	/** Uploaded size estimate: compressed mip data, else RGBA8 (with mips when generated). */
	textureBytes: number;
	textureCount: number;
	/** Textures with no readable size; `textureBytes` excludes them. */
	unmeasuredTextures: number;
	maxTextureEdge: number;
}

function measureTexture(texture: TextureLike): { bytes: number; edge: number } | null {
	const width = texture.image?.videoWidth ?? texture.image?.width;
	const height = texture.image?.videoHeight ?? texture.image?.height;
	const edge = width && height ? Math.max(width, height) : 0;
	if (texture.isCompressedTexture) {
		const bytes = (texture.mipmaps ?? []).reduce((sum, m) => sum + (m.data?.byteLength ?? 0), 0);
		return bytes ? { bytes, edge } : null;
	}
	if (!width || !height) return null;
	const base = width * height * 4;
	return { bytes: texture.generateMipmaps === false ? base : Math.ceil((base * 4) / 3), edge };
}

export function measureSceneObjectV1(root: Object3D): SceneLodObjectMeasureV1 {
	let triangles = 0;
	let geometryBytes = 0;
	const buffers = new Set<TypedArrayLike>();
	const textures = new Set<TextureLike>();

	root.traverse((node) => {
		const mesh = node as unknown as MeshLike;
		if (!mesh.isMesh || !mesh.geometry) return;
		const { index, attributes } = mesh.geometry;
		const corners = index?.count ?? attributes.position?.count ?? 0;
		triangles += Math.floor(corners / 3) * (mesh.isInstancedMesh ? (mesh.count ?? 1) : 1);
		for (const attribute of [...Object.values(attributes), ...(index ? [index] : [])]) {
			const array = attribute.data?.array ?? attribute.array;
			if (!array || buffers.has(array)) continue;
			buffers.add(array);
			geometryBytes += array.byteLength;
		}
		for (const material of [mesh.material ?? []].flat()) {
			const uniforms = (material as { uniforms?: Record<string, { value?: unknown }> }).uniforms;
			const values = [...Object.values(material), ...Object.values(uniforms ?? {}).map((u) => u.value)];
			for (const value of values) {
				if ((value as TextureLike | null)?.isTexture) textures.add(value as TextureLike);
			}
		}
	});

	const measured = [...textures].map(measureTexture);
	return {
		triangles,
		geometryBytes,
		textureBytes: measured.reduce((sum, t) => sum + (t?.bytes ?? 0), 0),
		textureCount: textures.size,
		unmeasuredTextures: measured.filter((t) => t === null).length,
		maxTextureEdge: Math.max(0, ...measured.map((t) => t?.edge ?? 0))
	};
}

export interface SceneLodTargetV1 {
	targetTriangles: number;
	/** Fraction of source triangles to keep; 1 means the source already fits. */
	triangleKeepRatio: number;
	/** Never above the measured source edge; 0 when the object has no measurable texture. */
	textureEdge: number;
	fitsWithoutChange: boolean;
}

export interface SceneLodObjectReportV1 {
	id: string;
	measured: SceneLodObjectMeasureV1;
	plannedTier: MeshLodTierV1;
	demotedForBudget: boolean;
	targets: Record<'NEAR' | 'MID' | 'FAR', SceneLodTargetV1>;
}

export function buildSceneLodReportV1(
	objects: ReadonlyArray<{ id: string; object: Object3D; distanceMeters: number }>,
	budgetBytes: number = CACHE_BUDGET_BYTES_V1.L2_WORKER_SAFE_BYTES
) {
	if (new Set(objects.map((o) => o.id)).size !== objects.length) throw new Error('SCENE_LOD_IDS_NOT_UNIQUE');
	if (objects.some((o) => !Number.isFinite(o.distanceMeters) || o.distanceMeters < 0)) {
		throw new Error('SCENE_LOD_DISTANCE_INVALID');
	}
	const plan = planNesLodBudgetV1(
		objects.map(({ id, distanceMeters }) => ({ id, distanceMeters })),
		{ l2WorkerBudgetBytes: budgetBytes }
	);
	const decisions = new Map(plan.decisions.map((d) => [d.id, d]));

	const reports: SceneLodObjectReportV1[] = objects.map(({ id, object }) => {
		const measured = measureSceneObjectV1(object);
		const target = (tier: 'NEAR' | 'MID' | 'FAR'): SceneLodTargetV1 => {
			const targetTriangles = Math.min(measured.triangles, LOD_TRIANGLES_V1[tier]);
			const textureEdge = Math.min(measured.maxTextureEdge, LOD_TEXTURE_EDGE_V1[tier]);
			return {
				targetTriangles,
				triangleKeepRatio: measured.triangles ? targetTriangles / measured.triangles : 1,
				textureEdge,
				fitsWithoutChange:
					targetTriangles === measured.triangles &&
					textureEdge === measured.maxTextureEdge &&
					measured.unmeasuredTextures === 0
			};
		};
		const decision = decisions.get(id)!;
		return {
			id,
			measured,
			plannedTier: decision.tier,
			demotedForBudget: decision.demotedForBudget,
			targets: { NEAR: target('NEAR'), MID: target('MID'), FAR: target('FAR') }
		};
	});

	return {
		objects: reports,
		/** Planner totals use its fixed per-tier size estimates, not the measured source bytes. */
		plan: plan.totals
	};
}
