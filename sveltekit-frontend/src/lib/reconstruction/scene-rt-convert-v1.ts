/**
 * Converts a three.js scene seen by a perspective or orthographic camera into `createRtScene` input for the CPU tracer,
 * with polygon LOD by projected size under a triangle and memory budget. Pure: the source scene and
 * camera are only read. Every source triangle is either kept or counted in the report.
 *
 * Not carried over: textures (a DataTexture is reduced to its average colour), UVs, vertex colours, fog,
 * transparency, hemisphere and point lights, skinning and morph targets.
 */
import * as THREE from 'three';
import { RENDER_LIMITS, type RtMaterial, type RtTriangle } from '../webgpu/mbvh4-raytracer-v1.js';
import { rtViewFromCameraV1, type RtViewV1 } from './scene-rt-view-v1.js';
import type { Vec3 } from '../webgpu/mbvh4-accelerator.js';

/** Rough heap cost of one triangle in the tracer (input objects, typed arrays, BVH nodes). Not measured. */
export const RT_ESTIMATED_BYTES_PER_TRIANGLE_V1 = 600;
/** Smallest projected radius, in traced pixels, of each tier. Below `FAR` an object is dropped. */
export const RT_LOD_MIN_RADIUS_PX_V1 = { NEAR: 24, MID: 6, FAR: 0.35 } as const;

export type RtLodTierV1 = 'NEAR' | 'MID' | 'FAR';
const TIERS: readonly RtLodTierV1[] = ['NEAR', 'MID', 'FAR'];

export interface RtConvertOptionsV1 {
	/** Traced image size; the camera aspect follows it, not the on-screen canvas. */
	width: number;
	height: number;
	/** Capped at `RENDER_LIMITS.maxTriangles`. */
	maxTriangles?: number;
	maxBytes?: number;
	/** Per-object tag copied onto its materials, for tiles and motion vectors. */
	surfaceOf?: (object: THREE.Object3D) => RtSurfaceTagV1;
	/** Selected or evidence objects: full mesh while on screen, demoted or dropped only after all others. */
	isPriority?: (object: THREE.Object3D) => boolean;
	/** Off-screen objects can only matter to shadow, occlusion and bounce rays. Default true. */
	keepOffscreen?: boolean;
}

export interface RtSurfaceTagV1 {
	tile?: 'brick' | 'speckle';
	/** Name of a rigid motion the caller knows about. */
	motion?: string;
}

export type RtSurfaceMaterialV1 = RtMaterial & RtSurfaceTagV1;

export interface RtLodReportV1 {
	budgetTriangles: number;
	sourceTriangles: number;
	keptTriangles: number;
	droppedTriangles: number;
	/** `keptTriangles + droppedTriangles === sourceTriangles`. */
	dropped: {
		/** Removed by a coarser mesh of an object that is still drawn. */
		decimated: number;
		subPixel: number;
		beyondFar: number;
		/** Outside the frustum: culled, or left out to fit the budget. */
		offscreen: number;
		/** On-screen objects left out to fit the budget. */
		budget: number;
	};
	units: { total: number; near: number; mid: number; far: number; dropped: number; demotedForBudget: number };
	priority: { units: number; reducedOrDropped: number };
	estimatedBytes: number;
	texturesAveraged: number;
	texturesIgnored: number;
	unsupportedObjects: number;
}

export interface RtConvertResultV1 {
	view: RtViewV1;
	triangles: RtTriangle[];
	materials: RtSurfaceMaterialV1[];
	sky: Vec3;
	lightDirection: Vec3 | undefined;
	report: RtLodReportV1;
}

/** Flat local-space triangles, 9 numbers each, for one geometry range. */
function localSoup(geometry: THREE.BufferGeometry, start: number, count: number): Float64Array {
	const position = geometry.getAttribute('position');
	const index = geometry.index;
	const corners = index ? index.count : position.count;
	const end = Math.min(corners, start + count);
	const soup = new Float64Array(Math.max(0, Math.floor((end - start) / 3)) * 9);
	for (let i = 0; i < soup.length / 3; i++) {
		const v = index ? index.getX(start + i) : start + i;
		soup[i * 3] = position.getX(v);
		soup[i * 3 + 1] = position.getY(v);
		soup[i * 3 + 2] = position.getZ(v);
	}
	return soup;
}

/** Vertex clustering on a `cells`-per-axis grid; collapsed and repeated triangles are removed. */
export function clusterDecimateV1(soup: Float64Array, cells: number): Float64Array {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < soup.length; i++) {
		lo[i % 3] = Math.min(lo[i % 3]!, soup[i]!);
		hi[i % 3] = Math.max(hi[i % 3]!, soup[i]!);
	}
	const step = [0, 1, 2].map((a) => (hi[a]! - lo[a]!) / cells || 1);
	const keys: string[] = [];
	const sums = new Map<string, [number, number, number, number]>();
	for (let i = 0; i < soup.length; i += 3) {
		const key = [0, 1, 2].map((a) => Math.min(cells - 1, Math.floor((soup[i + a]! - lo[a]!) / step[a]!))).join(',');
		keys.push(key);
		const sum = sums.get(key) ?? [0, 0, 0, 0];
		for (let a = 0; a < 3; a++) sum[a] += soup[i + a]!;
		sum[3]++;
		sums.set(key, sum);
	}
	const seen = new Set<string>();
	const out: number[] = [];
	for (let t = 0; t < keys.length; t += 3) {
		const corner = keys.slice(t, t + 3);
		if (new Set(corner).size < 3) continue;
		const id = [...corner].sort().join('|');
		if (seen.has(id)) continue;
		seen.add(id);
		for (const key of corner) {
			const [x, y, z, n] = sums.get(key)!;
			out.push(x / n, y / n, z / n);
		}
	}
	return Float64Array.from(out);
}

/** Four triangles spanning the bounds, for shapes that clustering collapses completely. */
function tetrahedronProxy(box: THREE.Box3): Float64Array {
	const { min: a, max: b } = box;
	const p = [[a.x, a.y, a.z], [b.x, a.y, b.z], [b.x, b.y, a.z], [a.x, b.y, b.z]];
	return Float64Array.from([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2].flatMap((i) => p[i]!));
}

interface Part {
	lods: Record<RtLodTierV1, Float64Array>;
	center: THREE.Vector3;
	radius: number;
}

/** Keyed by geometry and position version, so repeated frames of one scene reuse the coarse meshes. */
const partCache = new WeakMap<THREE.BufferGeometry, Map<string, Part>>();

function partOf(geometry: THREE.BufferGeometry, start: number, count: number): Part {
	const version = (geometry.getAttribute('position') as THREE.BufferAttribute).version ?? 0;
	const key = `${start}:${count}:${version}`;
	let cache = partCache.get(geometry);
	if (!cache) partCache.set(geometry, (cache = new Map()));
	let part = cache.get(key);
	if (part) return part;
	const near = localSoup(geometry, start, count);
	const box = new THREE.Box3();
	const point = new THREE.Vector3();
	for (let i = 0; i < near.length; i += 3) box.expandByPoint(point.set(near[i]!, near[i + 1]!, near[i + 2]!));
	const coarser = (finer: Float64Array, cells: number) => {
		let soup = clusterDecimateV1(near, cells);
		if (!soup.length && near.length > 36) soup = tetrahedronProxy(box);
		return soup.length && soup.length < finer.length ? soup : finer;
	};
	const mid = coarser(near, 4);
	const far = coarser(mid, 2);
	const center = box.getCenter(new THREE.Vector3());
	part = { lods: { NEAR: near, MID: mid, FAR: far }, center, radius: box.getSize(new THREE.Vector3()).length() / 2 };
	cache.set(key, part);
	return part;
}

interface Unit {
	part: Part;
	matrix: THREE.Matrix4;
	material: number;
	radiusPx: number;
	onScreen: boolean;
	beyondFar: boolean;
	order: number;
	priority: boolean;
	tier: RtLodTierV1 | null;
	demoted: boolean;
}

const trianglesOf = (unit: Unit, tier: RtLodTierV1) => unit.part.lods[tier].length / 9;

/** World matrix computed without writing to the source objects. */
function worldMatrixOf(object: THREE.Object3D, parent: THREE.Matrix4): THREE.Matrix4 {
	const local = object.matrixAutoUpdate
		? new THREE.Matrix4().compose(object.position, object.quaternion, object.scale)
		: object.matrix;
	return new THREE.Matrix4().multiplyMatrices(parent, local);
}

function averageDataTexture(texture: THREE.Texture): THREE.Color | null {
	const data = (texture.image as { data?: Uint8Array | Uint8ClampedArray } | undefined)?.data;
	if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length < 4) return null;
	const sum = new THREE.Color(0, 0, 0);
	const texel = new THREE.Color();
	for (let i = 0; i + 3 < data.length; i += 4) {
		texel.setRGB(data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255, texture.colorSpace || THREE.NoColorSpace);
		sum.add(texel);
	}
	return sum.multiplyScalar(4 / data.length);
}

export function convertSceneForRtV1(
	scene: THREE.Scene,
	sourceCamera: THREE.Camera,
	options: RtConvertOptionsV1
): RtConvertResultV1 {
	const { width, height } = options;
	const view = rtViewFromCameraV1(sourceCamera, width, height);
	const budget = Math.max(0, Math.floor(Math.min(
		options.maxTriangles ?? RENDER_LIMITS.maxTriangles,
		RENDER_LIMITS.maxTriangles,
		(options.maxBytes ?? Infinity) / RT_ESTIMATED_BYTES_PER_TRIANGLE_V1
	)));

	const eye = new THREE.Vector3(...view.position);
	const forward = new THREE.Vector3(...view.forward);
	const right = new THREE.Vector3(...view.right);
	const up = new THREE.Vector3(...view.up);
	const { orthographic, halfWidth, halfHeight } = view;

	const materials: RtSurfaceMaterialV1[] = [];
	const materialIds = new Map<string, number>();
	let texturesAveraged = 0;
	let texturesIgnored = 0;
	let unsupportedObjects = 0;
	const materialId = (material: THREE.Material, tag: RtSurfaceTagV1): number => {
		const key = `${material.uuid}:${tag.tile ?? ''}:${tag.motion ?? ''}`;
		let id = materialIds.get(key);
		if (id !== undefined) return id;
		const source = material as THREE.MeshLambertMaterial & { uniforms?: { uBaseColor?: { value: THREE.Color } } };
		const albedo = (source.color ?? source.uniforms?.uBaseColor?.value ?? new THREE.Color(0.5, 0.5, 0.5)).clone();
		if (source.map) {
			const average = averageDataTexture(source.map);
			if (average) {
				albedo.multiply(average);
				texturesAveraged++;
			} else texturesIgnored++;
		}
		const emission = source.emissive?.clone().multiplyScalar(source.emissiveIntensity ?? 1);
		id = materials.length;
		materials.push({
			...tag,
			albedo: [albedo.r, albedo.g, albedo.b],
			...(emission && emission.r + emission.g + emission.b > 0
				? { emission: [emission.r, emission.g, emission.b] as Vec3 }
				: {})
		});
		materialIds.set(key, id);
		return id;
	};

	const units: Unit[] = [];
	const center = new THREE.Vector3();
	const addUnit = (part: Part, matrix: THREE.Matrix4, material: number, priority: boolean) => {
		center.copy(part.center).applyMatrix4(matrix);
		const radius = part.radius * matrix.getMaxScaleOnAxis();
		center.sub(eye);
		const depth = center.dot(forward);
		// Sphere against the side planes; a perspective plane is slanted, hence the hypot factor.
		const inside = (axis: THREE.Vector3, half: number) =>
			Math.abs(center.dot(axis)) - radius * (orthographic ? 1 : Math.hypot(1, half)) <=
			(orthographic ? half : depth * half);
		const onScreen = depth + radius > view.near && inside(right, halfWidth) && inside(up, halfHeight);
		const distance = orthographic ? 1 : Math.max(view.near, center.length() - radius);
		units.push({
			part, matrix, material, onScreen, priority,
			radiusPx: (radius / (distance * halfHeight)) * (height / 2),
			beyondFar: depth - radius > view.far,
			order: units.length,
			tier: null,
			demoted: false
		});
	};

	const visit = (object: THREE.Object3D, parent: THREE.Matrix4) => {
		if (!object.visible) return;
		const world = worldMatrixOf(object, parent);
		const mesh = object as THREE.Mesh;
		if (mesh.isMesh && mesh.geometry?.getAttribute('position')) {
			const geometry = mesh.geometry;
			const corners = geometry.index?.count ?? geometry.getAttribute('position').count;
			const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
			const groups = Array.isArray(mesh.material)
				? geometry.groups
				: [{ start: 0, count: corners, materialIndex: 0 }];
			const instanced = mesh as THREE.InstancedMesh;
			const matrices: THREE.Matrix4[] = [];
			if (instanced.isInstancedMesh) {
				for (let i = 0; i < instanced.count; i++) {
					const own = new THREE.Matrix4();
					instanced.getMatrixAt(i, own);
					matrices.push(own.premultiply(world));
				}
			} else matrices.push(world);
			for (const group of groups) {
				const material = list[group.materialIndex ?? 0];
				if (!material || material.visible === false) continue;
				const part = partOf(geometry, group.start, group.count);
				if (!part.lods.NEAR.length) continue;
				const id = materialId(material, options.surfaceOf?.(object) ?? {});
				const priority = options.isPriority?.(object) ?? false;
				for (const matrix of matrices) addUnit(part, matrix, id, priority);
			}
		} else if ((object as THREE.Points).isPoints || (object as THREE.Line).isLine || (object as THREE.Sprite).isSprite) {
			unsupportedObjects++;
		}
		for (const child of object.children) visit(child, world);
	};
	visit(scene, new THREE.Matrix4());

	const dropped = { decimated: 0, subPixel: 0, beyondFar: 0, offscreen: 0, budget: 0 };
	let used = 0;
	for (const unit of units) {
		if (unit.beyondFar) dropped.beyondFar += trianglesOf(unit, 'NEAR');
		else if (!unit.onScreen && options.keepOffscreen === false) dropped.offscreen += trianglesOf(unit, 'NEAR');
		else if (!unit.priority && unit.radiusPx < RT_LOD_MIN_RADIUS_PX_V1.FAR) dropped.subPixel += trianglesOf(unit, 'NEAR');
		else {
			unit.tier = !unit.onScreen ? 'FAR'
				: unit.priority || unit.radiusPx >= RT_LOD_MIN_RADIUS_PX_V1.NEAR ? 'NEAR'
					: unit.radiusPx >= RT_LOD_MIN_RADIUS_PX_V1.MID ? 'MID' : 'FAR';
			used += trianglesOf(unit, unit.tier);
		}
	}

	// Least important first: off-screen, then on-screen by size on the image, then priority objects.
	const ranked = units
		.filter((u) => u.tier)
		.sort((a, b) =>
			Number(a.priority) - Number(b.priority) || Number(a.onScreen) - Number(b.onScreen) ||
			a.radiusPx - b.radiusPx || a.order - b.order);
	const drop = (unit: Unit, reason: 'offscreen' | 'budget') => {
		used -= trianglesOf(unit, unit.tier!);
		unit.tier = null;
		dropped[reason] += trianglesOf(unit, 'NEAR');
	};
	// Every other object gives up its detail and then its place before a priority object is touched.
	for (const priority of [false, true]) {
		const group = ranked.filter((u) => u.priority === priority);
		for (const unit of group) if (used > budget && !unit.onScreen) drop(unit, 'offscreen');
		for (const from of [0, 1]) {
			for (const unit of group) {
				if (used <= budget) break;
				if (unit.tier !== TIERS[from]) continue;
				const next = TIERS[from + 1]!;
				const saved = trianglesOf(unit, unit.tier) - trianglesOf(unit, next);
				if (saved <= 0) continue;
				used -= saved;
				unit.tier = next;
				unit.demoted = true;
			}
		}
		for (const unit of group) if (used > budget && unit.tier) drop(unit, 'budget');
	}

	const triangles: RtTriangle[] = [];
	const point = new THREE.Vector3();
	for (const unit of units) {
		if (!unit.tier) continue;
		const soup = unit.part.lods[unit.tier];
		dropped.decimated += trianglesOf(unit, 'NEAR') - soup.length / 9;
		const corner = (i: number): Vec3 => {
			point.set(soup[i]!, soup[i + 1]!, soup[i + 2]!).applyMatrix4(unit.matrix);
			return [point.x, point.y, point.z];
		};
		for (let i = 0; i < soup.length; i += 9) {
			triangles.push({ a: corner(i), b: corner(i + 3), c: corner(i + 6), material: unit.material });
		}
	}

	const background = scene.background as THREE.Color | null;
	const sky: Vec3 = background?.isColor ? [background.r, background.g, background.b] : [0, 0, 0];
	let lightDirection: Vec3 | undefined;
	scene.traverseVisible((object) => {
		const light = object as THREE.DirectionalLight;
		if (lightDirection || !light.isDirectionalLight || light.intensity <= 0) return;
		const d = light.position.clone().sub(light.target.position).normalize();
		lightDirection = [d.x, d.y, d.z];
	});

	const sourceTriangles = units.reduce((sum, u) => sum + trianglesOf(u, 'NEAR'), 0);
	const count = (tier: RtLodTierV1) => units.filter((u) => u.tier === tier).length;
	return {
		view,
		triangles,
		materials,
		sky,
		lightDirection,
		report: {
			budgetTriangles: budget,
			sourceTriangles,
			keptTriangles: triangles.length,
			droppedTriangles: sourceTriangles - triangles.length,
			dropped,
			units: {
				total: units.length,
				near: count('NEAR'),
				mid: count('MID'),
				far: count('FAR'),
				dropped: units.filter((u) => !u.tier).length,
				demotedForBudget: units.filter((u) => u.demoted && u.tier).length
			},
			priority: {
				units: units.filter((u) => u.priority).length,
				reducedOrDropped: units.filter((u) => u.priority && u.onScreen && u.tier !== 'NEAR').length
			},
			estimatedBytes: triangles.length * RT_ESTIMATED_BYTES_PER_TRIANGLE_V1,
			texturesAveraged,
			texturesIgnored,
			unsupportedObjects
		}
	};
}
