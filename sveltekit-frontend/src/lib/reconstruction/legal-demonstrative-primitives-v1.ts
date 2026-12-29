/**
 * Unified legal-demonstrative `PrimitiveSpecV1` contract covering all 8 `pa:*` families
 * (12 verified representative primitives), each grounded at `y = 0` (or `snapToSupportId`),
 * carrying FRE 107 evidentiary classification (`STATIC | MOVING | ILLUSTRATIVE`), metric
 * sliders, optional dynamic `lodManifest`, `InstancedMesh` / `alphaTest` rules, and optional
 * convex BSP room cells + doorway portals for `BspTraversalCard.svelte`.
 *
 * Pure TypeScript — zero DOM/WebGL/DB imports.
 */
import type { BspItemInputV1 } from '$lib/spatial/bsp-tree-v1.js';

export type Fre107LayerTagV1 = 'STATIC' | 'MOVING' | 'ILLUSTRATIVE';

export type LegalPrimitiveFamilyV1 =
	| 'pa:space.*'
	| 'pa:roadway.*'
	| 'pa:structure.*'
	| 'pa:vehicle.*'
	| 'pa:actor.*'
	| 'pa:fixture.*'
	| 'pa:evidence.*'
	| 'pa:illustrative.*';

export interface LodManifestTierV1 {
	readonly tier: 'NEAR' | 'MID' | 'FAR' | 'IMPOSTOR';
	readonly tris: number;
	readonly bytes: number;
	readonly url: string;
	readonly distanceM: number;
	readonly hysteresis: number;
	readonly remeshVoxel?: boolean;
}

export interface PrimitiveSliderV1 {
	readonly key: string;
	readonly label: string;
	readonly unit: string;
	readonly min: number;
	readonly max: number;
	readonly step: number;
	readonly defaultValue: number;
}

export interface PrimitivePartV1 {
	readonly id: string;
	readonly shape: 'box' | 'cylinder' | 'cone' | 'sphere' | 'icosphere' | 'plane' | 'capsule' | 'wedge' | 'torus';
	readonly pos: readonly [number, number, number];
	readonly size: readonly [number, number, number];
	readonly rot?: readonly [number, number, number];
	readonly color: string;
	readonly glass?: boolean;
	readonly emissive?: string;
	readonly doubleSide?: boolean;
	readonly wireframe?: boolean;
	readonly alphaCutout?: boolean;
	readonly transparent?: boolean;
	readonly snapToSupportId?: string;
	readonly instancedOffsets?: ReadonlyArray<readonly [number, number, number]>;
	readonly pointLight?: { readonly color: string; readonly intensity: number; readonly distance: number };
	readonly fre107?: Fre107LayerTagV1;
}

export interface BspDoorwayPortalV1 {
	readonly id: string;
	readonly fromCellId: string;
	readonly toCellId: string;
	readonly x: number;
	readonly z: number;
	readonly widthM: number;
}

export interface PrimitiveSpecV1 {
	readonly id: string;
	readonly family: LegalPrimitiveFamilyV1;
	readonly label: string;
	readonly fre107: Fre107LayerTagV1;
	readonly singleShell: boolean;
	readonly sliders: readonly PrimitiveSliderV1[];
	readonly lodManifest: readonly LodManifestTierV1[];
	readonly gapNote: string | null;
	readonly build: (params: Record<string, number>) => {
		readonly parts: readonly PrimitivePartV1[];
		readonly aabb: { readonly widthM: number; readonly depthM: number; readonly heightM: number; readonly minY: number };
		readonly bspCells: readonly BspItemInputV1[];
		readonly portals: readonly BspDoorwayPortalV1[];
		readonly metricGridMajorM: number;
		readonly metricGridMinorM: number;
		readonly lightsCappedCount: number;
	};
}

function partHalfHeight(p: PrimitivePartV1): number {
	return partHalfExtents(p)[1];
}

function partHalfExtents(p: PrimitivePartV1): [number, number, number] {
	switch (p.shape) {
		case 'box':
		case 'wedge':
			return [Math.abs(p.size[0]) / 2, Math.abs(p.size[1]) / 2, Math.abs(p.size[2]) / 2];
		case 'cylinder':
		case 'cone': {
			const r = Math.max(Math.abs(p.size[0]), Math.abs(p.size[1]));
			if (p.rot && Math.abs(Math.abs(p.rot[0]) - Math.PI / 2) < 0.2) {
				return [r, r, Math.abs(p.size[2]) / 2];
			}
			if (p.rot && Math.abs(Math.abs(p.rot[2]) - Math.PI / 2) < 0.2) {
				return [Math.abs(p.size[2]) / 2, r, r];
			}
			return [r, Math.abs(p.size[2]) / 2, r];
		}
		case 'sphere':
		case 'icosphere': {
			const r = Math.abs(p.size[0]);
			return [r, r, r];
		}
		case 'capsule': {
			const r = Math.abs(p.size[0]);
			return [r, Math.abs(p.size[1]) / 2 + r, r];
		}
		case 'torus': {
			const e = Math.abs(p.size[0]) + Math.abs(p.size[1]);
			return [e, e, Math.abs(p.size[1])];
		}
		case 'plane':
			return p.rot && Math.abs(Math.abs(p.rot[0]) - Math.PI / 2) < 0.1
				? [Math.abs(p.size[0]) / 2, 0.005, Math.abs(p.size[1]) / 2]
				: [Math.abs(p.size[0]) / 2, Math.abs(p.size[1]) / 2, 0.01];
	}
}

/** Two-pass snapping: resolves `snapToSupportId` roofs/canopies to `support.maxY`, then grounds base at `minY === 0`. */
export function resolveGroundedPartsV1(rawParts: readonly PrimitivePartV1[]): {
	parts: PrimitivePartV1[];
	aabb: { widthM: number; depthM: number; heightM: number; minY: number };
	lightsCappedCount: number;
} {
	const resolved = rawParts.map((p) => ({ ...p, pos: [...p.pos] as [number, number, number] }));
	const maxYById = new Map<string, number>();
	let globalMinY = Infinity;

	// Pass 1: base parts (no snapToSupportId)
	for (const p of resolved) {
		if (p.snapToSupportId) continue;
		const hh = partHalfHeight(p);
		maxYById.set(p.id, p.pos[1] + hh);
		const offsets = p.instancedOffsets && p.instancedOffsets.length > 0 ? p.instancedOffsets : [[0, 0, 0] as const];
		for (const off of offsets) {
			const minY = p.pos[1] + off[1] - hh;
			if (minY < globalMinY) globalMinY = minY;
		}
	}

	// Shift pass-1 parts so lowest base rests strictly at y === 0
	const dy = Number.isFinite(globalMinY) ? -globalMinY : 0;
	if (Math.abs(dy) > 1e-9) {
		for (const p of resolved) {
			if (!p.snapToSupportId) {
				p.pos[1] += dy;
				maxYById.set(p.id, (maxYById.get(p.id) ?? 0) + dy);
			}
		}
	}

	// Pass 2: elevated parts snap bottom (pos.y - halfHeight) onto max(support.maxY)
	for (const p of resolved) {
		if (!p.snapToSupportId) continue;
		const supIds = p.snapToSupportId.split(',').map((s) => s.trim()).filter(Boolean);
		let topY = 0;
		for (const sid of supIds) {
			topY = Math.max(topY, maxYById.get(sid) ?? 0);
		}
		p.pos[1] = topY + partHalfHeight(p);
		maxYById.set(p.id, p.pos[1] + partHalfHeight(p));
	}

	// Compute metric AABB + cap PointLights at 6 max
	let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
	let lightCount = 0;
	const finalParts: PrimitivePartV1[] = [];
	for (const p of resolved) {
		const [hx, hy, hz] = partHalfExtents(p);
		const offsets = p.instancedOffsets && p.instancedOffsets.length > 0 ? p.instancedOffsets : [[0, 0, 0] as const];
		for (const off of offsets) {
			minX = Math.min(minX, p.pos[0] + off[0] - hx);
			maxX = Math.max(maxX, p.pos[0] + off[0] + hx);
			minY = Math.min(minY, p.pos[1] + off[1] - hy);
			maxY = Math.max(maxY, p.pos[1] + off[1] + hy);
			minZ = Math.min(minZ, p.pos[2] + off[2] - hz);
			maxZ = Math.max(maxZ, p.pos[2] + off[2] + hz);
		}
		if (p.pointLight) {
			if (lightCount < 6) {
				lightCount += 1;
				finalParts.push(p);
			} else {
				const { pointLight: _dropped, ...withoutLight } = p;
				finalParts.push(withoutLight);
			}
		} else {
			finalParts.push(p);
		}
	}

	return {
		parts: finalParts,
		aabb: {
			widthM: Number((maxX - minX).toFixed(2)),
			depthM: Number((maxZ - minZ).toFixed(2)),
			heightM: Number((maxY - minY).toFixed(2)),
			minY: Math.abs(minY) < 1e-6 ? 0 : Number(minY.toFixed(4))
		},
		lightsCappedCount: lightCount
	};
}

export function defaultParamsForSpecV1(spec: PrimitiveSpecV1): Record<string, number> {
	const out: Record<string, number> = {};
	for (const s of spec.sliders) out[s.key] = s.defaultValue;
	return out;
}

const val = (params: Record<string, number>, key: string, fallback: number): number => {
	const n = params[key];
	return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};

export const LEGAL_DEMONSTRATIVE_PRIMITIVES_V1: readonly PrimitiveSpecV1[] = Object.freeze([
	// 1. pa:space.* — Corridor hallway (2 convex BSP cells + doorway portal)
	{
		id: 'pa:space.corridor.hallway',
		family: 'pa:space.*',
		label: 'Corridor Hallway (Multi-Cell + Portal)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'width', label: 'Width', unit: 'm', min: 1.2, max: 3.6, step: 0.1, defaultValue: 1.8 },
			{ key: 'depth', label: 'Length', unit: 'm', min: 3.0, max: 10.0, step: 0.25, defaultValue: 6.0 },
			{ key: 'cutawayHeight', label: 'Cutaway Height', unit: 'm', min: 1.2, max: 3.0, step: 0.1, defaultValue: 2.2 },
			{ key: 'doorOffset', label: 'Door Offset', unit: 'm', min: -1.5, max: 1.5, step: 0.1, defaultValue: 0.0 }
		],
		gapNote: null,
		build: (params) => {
			const w = val(params, 'width', 1.8);
			const d = val(params, 'depth', 6.0);
			const h = val(params, 'cutawayHeight', 2.2);
			const doorZ = val(params, 'doorOffset', 0.0);
			const g = resolveGroundedPartsV1([
				{ id: 'floor', shape: 'box', pos: [0, 0.04, 0], size: [w, 0.08, d], color: '#b39a7d' },
				{ id: 'wall-l', shape: 'box', pos: [-w / 2 + 0.05, 0.08 + h / 2, 0], size: [0.1, h, d], color: '#efe8dc' },
				{ id: 'wall-r-a', shape: 'box', pos: [w / 2 - 0.05, 0.08 + h / 2, -d * 0.28 + doorZ * 0.2], size: [0.1, h, d * 0.44], color: '#e5ddce' },
				{ id: 'wall-r-b', shape: 'box', pos: [w / 2 - 0.05, 0.08 + h / 2, d * 0.28 + doorZ * 0.2], size: [0.1, h, d * 0.44], color: '#e5ddce' },
				{ id: 'door-threshold', shape: 'box', pos: [w / 2 - 0.06, 0.095, doorZ * 0.2], size: [0.12, 0.03, 0.9], color: '#67140f' }
			]);
			return {
				...g,
				bspCells: [
					{ id: 'hall-north', minX: -w / 2, maxX: w / 2, minZ: 0, maxZ: d / 2, massKg: 180 },
					{ id: 'hall-south', minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: 0, massKg: 180 }
				],
				portals: [{ id: 'portal-side-door', fromCellId: 'hall-north', toCellId: 'hall-south', x: w / 2, z: doorZ * 0.2, widthM: 0.9 }],
				metricGridMajorM: 1.0,
				metricGridMinorM: 0.25
			};
		}
	},

	// 2. pa:space.* — Living / Kitchen cutaway (2 rooms + doorway portal)
	{
		id: 'pa:space.room.living_kitchen',
		family: 'pa:space.*',
		label: 'Living / Kitchen Cutaway',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'width', label: 'Width', unit: 'm', min: 3.6, max: 9.0, step: 0.2, defaultValue: 6.4 },
			{ key: 'depth', label: 'Depth', unit: 'm', min: 3.0, max: 7.0, step: 0.2, defaultValue: 4.4 },
			{ key: 'cutawayHeight', label: 'Cutaway Height', unit: 'm', min: 1.2, max: 3.0, step: 0.1, defaultValue: 2.3 },
			{ key: 'doorOffset', label: 'Portal Offset', unit: 'm', min: -1.0, max: 1.0, step: 0.1, defaultValue: 0.0 }
		],
		gapNote: null,
		build: (params) => {
			const w = val(params, 'width', 6.4);
			const d = val(params, 'depth', 4.4);
			const h = val(params, 'cutawayHeight', 2.3);
			const dz = val(params, 'doorOffset', 0.0);
			const g = resolveGroundedPartsV1([
				{ id: 'floor', shape: 'box', pos: [0, 0.05, 0], size: [w, 0.1, d], color: '#b39a7d' },
				{ id: 'wall-back', shape: 'box', pos: [0, 0.1 + h / 2, -d / 2 + 0.06], size: [w, h, 0.12], color: '#efe8dc' },
				{ id: 'wall-left', shape: 'box', pos: [-w / 2 + 0.06, 0.1 + h / 2, 0], size: [0.12, h, d], color: '#e5ddce' },
				{ id: 'divider-a', shape: 'box', pos: [0, 0.1 + h / 2, -d * 0.28 + dz * 0.2], size: [0.12, h, d * 0.36], color: '#e5ddce' },
				{ id: 'divider-b', shape: 'box', pos: [0, 0.1 + h / 2, d * 0.32 + dz * 0.2], size: [0.12, h, d * 0.28], color: '#e5ddce' },
				{ id: 'sofa', shape: 'box', pos: [-w * 0.26, 0.42, 0.1], size: [1.9, 0.64, 0.9], color: '#4d647d' },
				{ id: 'rug', shape: 'box', pos: [-w * 0.24, 0.115, 0.35], size: [2.2, 0.02, 1.4], color: '#7a3430' },
				{ id: 'counter', shape: 'box', pos: [w * 0.26, 0.54, -d / 2 + 0.42], size: [w * 0.38, 0.88, 0.65], color: '#d8d0c2' },
				{ id: 'fridge', shape: 'box', pos: [w * 0.42, 0.98, -d * 0.12], size: [0.8, 1.76, 0.72], color: '#e3e5e6' }
			]);
			return {
				...g,
				bspCells: [
					{ id: 'living', minX: -w / 2, maxX: 0, minZ: -d / 2, maxZ: d / 2, massKg: 420 },
					{ id: 'kitchen', minX: 0, maxX: w / 2, minZ: -d / 2, maxZ: d / 2, massKg: 510 }
				],
				portals: [{ id: 'portal-living-kitchen', fromCellId: 'living', toCellId: 'kitchen', x: 0, z: dz * 0.2, widthM: 1.3 }],
				metricGridMajorM: 1.0,
				metricGridMinorM: 0.25
			};
		}
	},

	// 3. pa:roadway.* — 4-way intersection with InstancedMesh crosswalks lifted +0.005 m
	{
		id: 'pa:roadway.intersection_4way',
		family: 'pa:roadway.*',
		label: '4-Way Intersection (Instanced Crosswalks)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'laneCount', label: 'Lanes/Dir', unit: '', min: 1, max: 3, step: 1, defaultValue: 2 },
			{ key: 'laneWidth', label: 'Lane Width', unit: 'm', min: 2.8, max: 4.0, step: 0.1, defaultValue: 3.3 },
			{ key: 'curbHeight', label: 'Curb Height', unit: 'm', min: 0.08, max: 0.25, step: 0.01, defaultValue: 0.15 }
		],
		gapNote: 'Uses instanced crosswalk strips lifted +0.005 m above y=0 asphalt to eliminate Z-fighting.',
		build: (params) => {
			const lanes = Math.round(val(params, 'laneCount', 2));
			const lw = val(params, 'laneWidth', 3.3);
			const ch = val(params, 'curbHeight', 0.15);
			const roadW = lanes * lw;
			const span = roadW + 8;
			const stripeOffsets: Array<[number, number, number]> = [];
			for (let i = -Math.floor(lanes); i <= Math.floor(lanes); i++) {
				stripeOffsets.push([i * (lw * 0.45), 0.005, -roadW / 2 - 1.0]);
				stripeOffsets.push([i * (lw * 0.45), 0.005, roadW / 2 + 1.0]);
			}
			const g = resolveGroundedPartsV1([
				{ id: 'asphalt', shape: 'box', pos: [0, 0.04, 0], size: [span, 0.08, span], color: '#353432' },
				{ id: 'curb-nw', shape: 'box', pos: [-roadW / 2 - 2.0, 0.08 + ch / 2, -roadW / 2 - 2.0], size: [4.0, ch, 4.0], color: '#9a9690' },
				{ id: 'curb-ne', shape: 'box', pos: [roadW / 2 + 2.0, 0.08 + ch / 2, -roadW / 2 - 2.0], size: [4.0, ch, 4.0], color: '#9a9690' },
				{ id: 'curb-sw', shape: 'box', pos: [-roadW / 2 - 2.0, 0.08 + ch / 2, roadW / 2 + 2.0], size: [4.0, ch, 4.0], color: '#9a9690' },
				{ id: 'curb-se', shape: 'box', pos: [roadW / 2 + 2.0, 0.08 + ch / 2, roadW / 2 + 2.0], size: [4.0, ch, 4.0], color: '#9a9690' },
				{ id: 'crosswalk-inst', shape: 'box', pos: [0, 0.09, 0], size: [0.45, 0.01, 2.2], color: '#efeae0', instancedOffsets: stripeOffsets }
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 1.0, metricGridMinorM: 0.25 };
		}
	},

	// 4. pa:roadway.* — Roundabout
	{
		id: 'pa:roadway.roundabout',
		family: 'pa:roadway.*',
		label: 'Roundabout (Modular Instanced Tiles)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'radius', label: 'Island Radius', unit: 'm', min: 2.0, max: 6.0, step: 0.25, defaultValue: 3.5 },
			{ key: 'laneWidth', label: 'Lane Width', unit: 'm', min: 3.0, max: 5.0, step: 0.2, defaultValue: 3.8 },
			{ key: 'curbHeight', label: 'Curb Height', unit: 'm', min: 0.1, max: 0.25, step: 0.01, defaultValue: 0.16 }
		],
		gapNote: 'EXT_mesh_gpu_instancing-compatible radial apron markers.',
		build: (params) => {
			const r = val(params, 'radius', 3.5);
			const lw = val(params, 'laneWidth', 3.8);
			const ch = val(params, 'curbHeight', 0.16);
			const outer = r + lw;
			const tileOffsets: Array<[number, number, number]> = [];
			for (let i = 0; i < 12; i++) {
				const a = (i / 12) * Math.PI * 2;
				tileOffsets.push([Math.cos(a) * (r + lw * 0.5), 0.005, Math.sin(a) * (r + lw * 0.5)]);
			}
			const g = resolveGroundedPartsV1([
				{ id: 'apron', shape: 'cylinder', pos: [0, 0.05, 0], size: [outer, outer, 0.1], color: '#353432' },
				{ id: 'island', shape: 'cylinder', pos: [0, 0.1 + ch / 2, 0], size: [r - 0.1, r, ch], color: '#4d7c3f' },
				{ id: 'dash-tiles', shape: 'box', pos: [0, 0.105, 0], size: [0.45, 0.01, 0.45], color: '#efeae0', instancedOffsets: tileOffsets }
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 1.0, metricGridMinorM: 0.25 };
		}
	},

	// 5. pa:structure.* — Gas station canopy with TWO-PASS snapping (`snapToSupportId`)
	{
		id: 'pa:structure.canopy_gas_station',
		family: 'pa:structure.*',
		label: 'Gas Station Canopy (Two-Pass Snap)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'width', label: 'Canopy Width', unit: 'm', min: 6.0, max: 16.0, step: 0.5, defaultValue: 12.0 },
			{ key: 'depth', label: 'Canopy Depth', unit: 'm', min: 4.0, max: 10.0, step: 0.5, defaultValue: 7.0 },
			{ key: 'canopyClearance', label: 'Clearance', unit: 'm', min: 3.6, max: 5.8, step: 0.1, defaultValue: 4.4 },
			{ key: 'pillarInset', label: 'Pillar Inset', unit: 'm', min: 0.8, max: 3.0, step: 0.1, defaultValue: 1.8 }
		],
		gapNote: 'Two-pass grounding: canopy roof snaps to max(pillar-l.max.y, pillar-r.max.y).',
		build: (params) => {
			const w = val(params, 'width', 12.0);
			const d = val(params, 'depth', 7.0);
			const clr = val(params, 'canopyClearance', 4.4);
			const inset = Math.min(w * 0.4, val(params, 'pillarInset', 1.8));
			const g = resolveGroundedPartsV1([
				{ id: 'slab', shape: 'box', pos: [0, 0.05, 0], size: [w + 2, 0.1, d + 3], color: '#3a3836' },
				{ id: 'pillar-l', shape: 'cylinder', pos: [-w / 2 + inset, 0.1 + clr / 2, 0], size: [0.22, 0.25, clr], color: '#cfc9bc' },
				{ id: 'pillar-r', shape: 'cylinder', pos: [w / 2 - inset, 0.1 + clr / 2, 0], size: [0.22, 0.25, clr], color: '#cfc9bc' },
				{ id: 'pump-l', shape: 'box', pos: [-1.8, 0.1 + 0.9, 0], size: [0.9, 1.8, 0.6], color: '#b03a2e' },
				{ id: 'pump-r', shape: 'box', pos: [1.8, 0.1 + 0.9, 0], size: [0.9, 1.8, 0.6], color: '#b03a2e' },
				{
					id: 'canopy-roof',
					shape: 'box',
					pos: [0, 0, 0],
					size: [w, 0.6, d],
					color: '#e5dfd2',
					snapToSupportId: 'pillar-l,pillar-r',
					emissive: '#3a352a',
					pointLight: { color: '#ffe4b5', intensity: 4.5, distance: 18 }
				}
			]);
			return {
				...g,
				bspCells: [
					{ id: 'bay-west', minX: -w / 2, maxX: 0, minZ: -d / 2, maxZ: d / 2, massKg: 1400 },
					{ id: 'bay-east', minX: 0, maxX: w / 2, minZ: -d / 2, maxZ: d / 2, massKg: 1400 }
				],
				portals: [{ id: 'canopy-center-lane', fromCellId: 'bay-west', toCellId: 'bay-east', x: 0, z: 0, widthM: d }],
				metricGridMajorM: 1.0,
				metricGridMinorM: 0.25
			};
		}
	},

	// 6. pa:vehicle.* — Real-world metric Sedan (1.9 × 4.4 × 1.4 m) with wheel pivots & heading arrow
	{
		id: 'pa:vehicle.sedan',
		family: 'pa:vehicle.*',
		label: 'Sedan (1.9 × 4.4 × 1.4 m, Wheel Pivots)',
		fre107: 'MOVING',
		singleShell: false,
		lodManifest: [],
		sliders: [
			{ key: 'length', label: 'Length', unit: 'm', min: 3.6, max: 5.2, step: 0.1, defaultValue: 4.4 },
			{ key: 'width', label: 'Width', unit: 'm', min: 1.6, max: 2.2, step: 0.05, defaultValue: 1.9 },
			{ key: 'height', label: 'Height', unit: 'm', min: 1.2, max: 1.8, step: 0.05, defaultValue: 1.4 },
			{ key: 'steerAngle', label: 'Steer Deg', unit: '°', min: -35, max: 35, step: 5, defaultValue: 0 }
		],
		gapNote: 'No discrete Blender Voxel-Remesh vehicle LOD GLB baked yet (use --far-remesh-voxel).',
		build: (params) => {
			const L = val(params, 'length', 4.4);
			const W = val(params, 'width', 1.9);
			const H = val(params, 'height', 1.4);
			const steerRad = (val(params, 'steerAngle', 0) * Math.PI) / 180;
			const wr = 0.34;
			const bodyH = H * 0.44;
			const cabH = H * 0.38;
			const g = resolveGroundedPartsV1([
				{ id: 'chassis', shape: 'box', pos: [0, wr + bodyH * 0.42, 0], size: [L, bodyH, W], color: '#a83226' },
				{ id: 'cabin', shape: 'box', pos: [-L * 0.06, wr + bodyH * 0.85 + cabH / 2 - 0.05, 0], size: [L * 0.52, cabH, W * 0.86], color: '#a83226' },
				{ id: 'windshield', shape: 'box', pos: [L * 0.19, wr + bodyH * 0.85 + cabH * 0.42, 0], size: [0.08, cabH * 0.72, W * 0.78], color: '#7cc4fa', glass: true },
				{ id: 'rear-glass', shape: 'box', pos: [-L * 0.31, wr + bodyH * 0.85 + cabH * 0.42, 0], size: [0.08, cabH * 0.72, W * 0.78], color: '#7cc4fa', glass: true },
				{ id: 'wheel-fl', shape: 'cylinder', pos: [L * 0.31, wr, W / 2 - 0.12], size: [wr, wr, 0.24], rot: [Math.PI / 2, steerRad, 0], color: '#24211d' },
				{ id: 'wheel-fr', shape: 'cylinder', pos: [L * 0.31, wr, -W / 2 + 0.12], size: [wr, wr, 0.24], rot: [Math.PI / 2, steerRad, 0], color: '#24211d' },
				{ id: 'wheel-rl', shape: 'cylinder', pos: [-L * 0.31, wr, W / 2 - 0.12], size: [wr, wr, 0.24], rot: [Math.PI / 2, 0, 0], color: '#24211d' },
				{ id: 'wheel-rr', shape: 'cylinder', pos: [-L * 0.31, wr, -W / 2 + 0.12], size: [wr, wr, 0.24], rot: [Math.PI / 2, 0, 0], color: '#24211d' },
				{ id: 'heading-arrow', shape: 'cone', pos: [L / 2 + 0.36, wr + 0.2, 0], size: [0.01, 0.22, 0.45], rot: [0, 0, -Math.PI / 2], color: '#e6b822', emissive: '#c89b1e' }
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 1.0, metricGridMinorM: 0.25 };
		}
	},

	// 7. pa:actor.* — Pedestrian adult (1.75 m default + eye-height sightline toggle)
	{
		id: 'pa:actor.pedestrian_adult',
		family: 'pa:actor.*',
		label: 'Pedestrian Adult (1.75 m + Sightline)',
		fre107: 'MOVING',
		singleShell: false,
		lodManifest: [],
		sliders: [
			{ key: 'height', label: 'Height', unit: 'm', min: 1.2, max: 2.0, step: 0.05, defaultValue: 1.75 },
			{ key: 'showSightline', label: 'Sightline Cone', unit: '', min: 0, max: 1, step: 1, defaultValue: 1 }
		],
		gapNote: 'Static proxy; rigged SkinnedMeshBVH animation pending.',
		build: (params) => {
			const H = val(params, 'height', 1.75);
			const eyeH = H * 0.92;
			const showRay = val(params, 'showSightline', 1) >= 0.5;
			const parts: PrimitivePartV1[] = [
				{ id: 'leg-l', shape: 'capsule', pos: [-0.1, H * 0.24, 0], size: [0.08, H * 0.32, 0], color: '#3a414a' },
				{ id: 'leg-r', shape: 'capsule', pos: [0.1, H * 0.24, 0], size: [0.08, H * 0.32, 0], color: '#3a414a' },
				{ id: 'torso', shape: 'box', pos: [0, H * 0.62, 0], size: [0.42, H * 0.34, 0.22], color: '#4a627a' },
				{ id: 'head', shape: 'sphere', pos: [0, H * 0.91, 0], size: [H * 0.09, 12, 8], color: '#d9ad8b' }
			];
			if (showRay) {
				parts.push({
					id: 'sightline',
					shape: 'cone',
					pos: [1.1, eyeH, 0],
					size: [0.02, 0.42, 2.2],
					rot: [0, 0, Math.PI / 2],
					color: '#f59e0b',
					glass: true,
					wireframe: true,
					fre107: 'ILLUSTRATIVE'
				});
			}
			const g = resolveGroundedPartsV1(parts);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 0.5, metricGridMinorM: 0.25 };
		}
	},

	// 8. pa:fixture.* — Streetlight (emissive lens + capped PointLight)
	{
		id: 'pa:fixture.streetlight',
		family: 'pa:fixture.*',
		label: 'Streetlight (Emissive Lens + Capped Light)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'height', label: 'Pole Height', unit: 'm', min: 3.0, max: 8.0, step: 0.25, defaultValue: 5.5 },
			{ key: 'lightIntensity', label: 'Intensity', unit: '', min: 0, max: 8, step: 0.5, defaultValue: 4 }
		],
		gapNote: 'Dynamic PointLights are strictly capped at 6 per scene.',
		build: (params) => {
			const h = val(params, 'height', 5.5);
			const intensity = val(params, 'lightIntensity', 4);
			const g = resolveGroundedPartsV1([
				{ id: 'base', shape: 'cylinder', pos: [0, 0.25, 0], size: [0.16, 0.2, 0.5], color: '#3b3936' },
				{ id: 'pole', shape: 'cylinder', pos: [0, 0.5 + h / 2, 0], size: [0.06, 0.09, h], color: '#2f2d2a' },
				{ id: 'arm', shape: 'box', pos: [0.65, 0.5 + h - 0.1, 0], size: [1.3, 0.08, 0.08], color: '#2f2d2a' },
				{
					id: 'lens',
					shape: 'box',
					pos: [1.2, 0.5 + h - 0.2, 0],
					size: [0.42, 0.1, 0.22],
					color: '#ffe4b5',
					emissive: '#ffcf66',
					pointLight: intensity > 0 ? { color: '#ffe4b5', intensity, distance: 18 } : undefined
				}
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 1.0, metricGridMinorM: 0.25 };
		}
	},

	// 9. pa:fixture.* — Fuel Pump
	{
		id: 'pa:fixture.fuel_pump',
		family: 'pa:fixture.*',
		label: 'Fuel Pump (Metric Blockout)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [{ key: 'height', label: 'Height', unit: 'm', min: 1.5, max: 2.3, step: 0.05, defaultValue: 1.85 }],
		gapNote: null,
		build: (params) => {
			const h = val(params, 'height', 1.85);
			const g = resolveGroundedPartsV1([
				{ id: 'island', shape: 'box', pos: [0, 0.08, 0], size: [1.3, 0.16, 0.9], color: '#9a9690' },
				{ id: 'body', shape: 'box', pos: [0, 0.16 + h / 2, 0], size: [0.9, h, 0.6], color: '#b03a2e' },
				{ id: 'screen', shape: 'box', pos: [0, 0.16 + h * 0.72, 0.31], size: [0.54, 0.26, 0.03], color: '#e6f5ea', emissive: '#6ad18c' },
				{ id: 'header', shape: 'box', pos: [0, 0.16 + h + 0.1, 0], size: [0.96, 0.2, 0.66], color: '#efe8dc' }
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 0.5, metricGridMinorM: 0.25 };
		}
	},

	// 10. pa:evidence.* — Camera Frustum
	{
		id: 'pa:evidence.camera_frustum',
		family: 'pa:evidence.*',
		label: 'Camera Frustum (FOV Wedge)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [
			{ key: 'fovDeg', label: 'FOV', unit: '°', min: 20, max: 110, step: 5, defaultValue: 55 },
			{ key: 'far', label: 'Range', unit: 'm', min: 1.5, max: 8.0, step: 0.25, defaultValue: 4.0 }
		],
		gapNote: 'Excluded from TAAU ghosting in live WebGPU compositor.',
		build: (params) => {
			const fov = val(params, 'fovDeg', 55);
			const far = val(params, 'far', 4.0);
			const halfW = Math.tan(((fov / 2) * Math.PI) / 180) * far;
			const g = resolveGroundedPartsV1([
				{ id: 'tripod', shape: 'cylinder', pos: [0, 0.65, 0], size: [0.05, 0.24, 1.3], color: '#2f2d2a' },
				{ id: 'cam-body', shape: 'box', pos: [0, 1.36, 0], size: [0.34, 0.22, 0.24], color: '#1a1917' },
				{
					id: 'frustum',
					shape: 'cone',
					pos: [far / 2 + 0.17, 1.36, 0],
					size: [0.06, Math.min(3.5, halfW), far],
					rot: [0, 0, Math.PI / 2],
					color: '#e6b822',
					wireframe: true
				}
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 1.0, metricGridMinorM: 0.25 };
		}
	},

	// 11. pa:evidence.* — Metric Scale Bar
	{
		id: 'pa:evidence.scale_bar',
		family: 'pa:evidence.*',
		label: 'Metric Scale Bar (0.25 m Ticks)',
		fre107: 'STATIC',
		singleShell: true,
		lodManifest: [],
		sliders: [{ key: 'length', label: 'Length', unit: 'm', min: 0.5, max: 4.0, step: 0.25, defaultValue: 1.5 }],
		gapNote: null,
		build: (params) => {
			const L = val(params, 'length', 1.5);
			const segs = Math.max(2, Math.round(L / 0.25));
			const segW = L / segs;
			const parts: PrimitivePartV1[] = [];
			for (let i = 0; i < segs; i++) {
				parts.push({
					id: `tick-${i}`,
					shape: 'box',
					pos: [-L / 2 + segW * (i + 0.5), 0.02, 0],
					size: [segW, 0.04, 0.12],
					color: i % 2 === 0 ? '#161412' : '#faf8f3'
				});
			}
			const g = resolveGroundedPartsV1(parts);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 0.5, metricGridMinorM: 0.25 };
		}
	},

	// 12. pa:illustrative.* — Tree Cluster (`InstancedMesh` + `alphaTest`, NEVER `transparent: true`)
	{
		id: 'pa:illustrative.tree_cluster',
		family: 'pa:illustrative.*',
		label: 'Tree Cluster (Instanced + alphaTest)',
		fre107: 'ILLUSTRATIVE',
		singleShell: false,
		lodManifest: [],
		sliders: [
			{ key: 'trunkHeight', label: 'Trunk H', unit: 'm', min: 1.5, max: 4.5, step: 0.25, defaultValue: 2.6 },
			{ key: 'canopyRadius', label: 'Canopy R', unit: 'm', min: 0.8, max: 2.6, step: 0.1, defaultValue: 1.5 }
		],
		gapNote: 'Uses alphaTest: 0.5 + DoubleSide (never transparent: true); hidden by single FRE 107 toggle.',
		build: (params) => {
			const th = val(params, 'trunkHeight', 2.6);
			const cr = val(params, 'canopyRadius', 1.5);
			const treeOffsets: ReadonlyArray<readonly [number, number, number]> = [
				[-2.1, 0, -1.2],
				[0, 0, 0],
				[2.2, 0, -0.8],
				[-0.9, 0, 1.9]
			];
			const g = resolveGroundedPartsV1([
				{ id: 'trunks', shape: 'cylinder', pos: [0, th / 2, 0], size: [0.16, 0.24, th], color: '#5e4028', instancedOffsets: treeOffsets, fre107: 'ILLUSTRATIVE' },
				{ id: 'canopy-cards', shape: 'plane', pos: [0, th + cr * 0.45, 0], size: [cr * 2, cr * 1.8, 0], color: '#477540', doubleSide: true, alphaCutout: true, instancedOffsets: treeOffsets, fre107: 'ILLUSTRATIVE' },
				{ id: 'canopy-cards-b', shape: 'plane', pos: [0, th + cr * 0.45, 0], size: [cr * 2, cr * 1.8, 0], rot: [0, Math.PI / 2, 0], color: '#3c6637', doubleSide: true, alphaCutout: true, instancedOffsets: treeOffsets, fre107: 'ILLUSTRATIVE' }
			]);
			return { ...g, bspCells: [], portals: [], metricGridMajorM: 1.0, metricGridMinorM: 0.25 };
		}
	}
]);

export function findLegalDemonstrativePrimitiveV1(id: string): PrimitiveSpecV1 | null {
	return LEGAL_DEMONSTRATIVE_PRIMITIVES_V1.find((p) => p.id === id) ?? null;
}

export function buildDynamicBspPresetV1(presetId: 'demo4' | 'living_kitchen' | 'hallway' | 'gas_station'): {
	title: string;
	cells: readonly BspItemInputV1[];
	portals: readonly BspDoorwayPortalV1[];
} {
	if (presetId === 'living_kitchen') {
		const spec = findLegalDemonstrativePrimitiveV1('pa:space.room.living_kitchen')!;
		const built = spec.build(defaultParamsForSpecV1(spec));
		return { title: 'Living / Kitchen (2 rooms + doorway portal)', cells: built.bspCells, portals: built.portals };
	}
	if (presetId === 'hallway') {
		const spec = findLegalDemonstrativePrimitiveV1('pa:space.corridor.hallway')!;
		const built = spec.build(defaultParamsForSpecV1(spec));
		return { title: 'Corridor Hallway (2 cells + doorway portal)', cells: built.bspCells, portals: built.portals };
	}
	if (presetId === 'gas_station') {
		const spec = findLegalDemonstrativePrimitiveV1('pa:structure.canopy_gas_station')!;
		const built = spec.build(defaultParamsForSpecV1(spec));
		return { title: 'Gas Station Canopy Bays (two-pass snap)', cells: built.bspCells, portals: built.portals };
	}
	return {
		title: 'Demo 4-Zone Courtroom/Site Layout',
		cells: [
			{ id: 'zone-1-sw', minX: -10, minZ: -10, maxX: -0.4, maxZ: -0.4, massKg: 120 },
			{ id: 'zone-2-se', minX: 0.4, minZ: -10, maxX: 10, maxZ: -0.4, massKg: 240 },
			{ id: 'zone-3-nw', minX: -10, minZ: 0.4, maxX: -0.4, maxZ: 10, massKg: 180 },
			{ id: 'zone-4-ne', minX: 0.4, minZ: 0.4, maxX: 10, maxZ: 10, massKg: 95 }
		],
		portals: []
	};
}
