/**
 * Shading for the ray-traced export: direct light, optional shadows and ambient occlusion, diffuse
 * bounces and N64 tiles, written here over the tracer's BVH so the tracer files stay unchanged.
 * Also writes the low-resolution inputs of `taau-resolve-v1`. All buffers are row-major, top row first.
 */
import { createRng, raycastBvh, type RtHit, type RtScene } from '../webgpu/mbvh4-raytracer-v1.js';
import type { Vec3 } from '../webgpu/mbvh4-accelerator.js';
import { buildProceduralTileV1, PROCEDURAL_TILE_REVISION_V1 } from '../courtroom/n64/procedural-tiles-v1.js';
import { decodeIndexed4BppToRgbaV1 } from '../splat/indexed-palette-texture-v1.js';
import type { RtSurfaceMaterialV1 } from './scene-rt-convert-v1.js';
import type { SceneRayTraceSettingsV1 } from './scene-rt-settings-v1.js';
import { rtProjectV1, rtRayV1, rtReversedDepthV1, type RtViewV1 } from './scene-rt-view-v1.js';

export interface RtTaauInputsV1 {
	width: number;
	height: number;
	/** Linear RGBA, not tone mapped or gamma encoded. */
	color: Float32Array<ArrayBuffer>;
	/** Reversed-Z window depth: 1 at near, 0 at far and for sky. */
	depth: Float32Array<ArrayBuffer>;
	/** `previousUV - currentUV`, two per pixel, unjittered, UV origin top-left. */
	motion: Float32Array<ArrayBuffer>;
	/** All zero: nothing here is transparent. */
	reactive: Uint8Array<ArrayBuffer>;
	/** Render pixels, +x right and +y down: pixel (x, y) is sampled at (x + 0.5 + jitterX, y + 0.5 + jitterY). */
	jitterX: number;
	jitterY: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: Vec3): Vec3 => {
	const length = Math.hypot(a[0], a[1], a[2]) || 1;
	return [a[0] / length, a[1] / length, a[2] / length];
};

/** N64 tiles used as brightness detail, so objects keep their own colour. `span` is world units per repeat. */
const TILE_RECIPES = {
	brick: { pattern: 'brick', seed: 829145, colors: [12, 5, 8], span: 2 },
	speckle: { pattern: 'speckle', seed: 16742, colors: [6, 5, 6], span: 4 }
} as const;
const TILE_SIDE = 64;
const tileCache = new Map<string, Float32Array>();

function tileGain(kind: keyof typeof TILE_RECIPES): Float32Array {
	const key = `${PROCEDURAL_TILE_REVISION_V1}:${kind}`;
	let gain = tileCache.get(key);
	if (gain) return gain;
	const { pattern, seed, colors } = TILE_RECIPES[kind];
	const tile = buildProceduralTileV1({ pattern, seed, colors, width: TILE_SIDE, height: TILE_SIDE });
	const rgba = decodeIndexed4BppToRgbaV1(tile.indexed);
	const linear = (v: number) => Math.pow(v / 255, 2.2);
	gain = new Float32Array(TILE_SIDE * TILE_SIDE);
	for (let i = 0; i < gain.length; i++) {
		gain[i] = 0.2126 * linear(rgba[i * 4]!) + 0.7152 * linear(rgba[i * 4 + 1]!) + 0.0722 * linear(rgba[i * 4 + 2]!);
	}
	const mean = gain.reduce((a, b) => a + b, 0) / gain.length;
	for (let i = 0; i < gain.length; i++) gain[i]! /= mean;
	tileCache.set(key, gain);
	return gain;
}

/** Planar mapping on the dominant axis of the normal, nearest texel. */
function albedoAt(material: RtSurfaceMaterialV1, point: Vec3, normal: Vec3, textured: boolean): Vec3 {
	if (!textured || !material.tile) return material.albedo;
	const [x, y, z] = [Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2])];
	const [u, v] = y >= x && y >= z ? [point[0], point[2]] : x >= z ? [point[2], -point[1]] : [point[0], -point[1]];
	const { span } = TILE_RECIPES[material.tile];
	const wrap = (w: number) => Math.floor(((((w / span) % 1) + 1) % 1) * TILE_SIDE);
	const gain = tileGain(material.tile)[wrap(v) * TILE_SIDE + wrap(u)]!;
	return [material.albedo[0] * gain, material.albedo[1] * gain, material.albedo[2] * gain];
}

function hemisphere(normal: Vec3, random: () => number): Vec3 {
	const r1 = random();
	const phi = 2 * Math.PI * random();
	const radius = Math.sqrt(r1);
	const x = radius * Math.cos(phi);
	const y = radius * Math.sin(phi);
	const z = Math.sqrt(1 - r1);
	const tangent = normalize(cross(Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], normal));
	const bitangent = cross(normal, tangent);
	return [
		tangent[0] * x + bitangent[0] * y + normal[0] * z,
		tangent[1] * x + bitangent[1] * y + normal[1] * z,
		tangent[2] * x + bitangent[2] * y + normal[2] * z
	];
}

export interface RtShadeInputV1 {
	scene: RtScene;
	materials: readonly RtSurfaceMaterialV1[];
	view: RtViewV1;
	previousView: RtViewV1;
	/** Column-major 4x4 taking a current world point of a moving surface to where it was one frame ago. */
	motions?: Readonly<Record<string, ArrayLike<number>>>;
	width: number;
	height: number;
	settings: SceneRayTraceSettingsV1;
	sky: Vec3;
	lightDirection?: Vec3;
	jitterX: number;
	jitterY: number;
	seed: number;
	signal?: AbortSignal;
}

export async function shadeRtFrameV1(input: RtShadeInputV1): Promise<RtTaauInputsV1> {
	const { scene, materials, view, previousView, width, height, settings, sky, jitterX, jitterY, signal } = input;
	const { near, far, forward } = view;
	const toLight = normalize(input.lightDirection ?? [0.4, 0.8, 0.6]);
	const ray = rtRayV1(view, width, height);

	const shade = (origin: Vec3, dir: Vec3, hit: RtHit | null, bounce: number, random: () => number): Vec3 => {
		if (!hit) return sky;
		const material = materials[scene.materialIds[hit.triangle]!]!;
		const p = scene.positions;
		const o = hit.triangle * 9;
		const a: Vec3 = [p[o]!, p[o + 1]!, p[o + 2]!];
		let normal = normalize(cross(sub([p[o + 3]!, p[o + 4]!, p[o + 5]!], a), sub([p[o + 6]!, p[o + 7]!, p[o + 8]!], a)));
		if (dot(normal, dir) > 0) normal = [-normal[0], -normal[1], -normal[2]];
		const point: Vec3 = [origin[0] + dir[0] * hit.t, origin[1] + dir[1] * hit.t, origin[2] + dir[2] * hit.t];
		const above: Vec3 = [point[0] + normal[0] * 1e-4, point[1] + normal[1] * 1e-4, point[2] + normal[2] * 1e-4];
		const albedo = albedoAt(material, point, normal, settings.n64Textures);

		let diffuse = Math.max(0, dot(normal, toLight));
		if (diffuse > 0 && settings.shadows && raycastBvh(scene, above, toLight)) diffuse = 0;
		let ambient: Vec3 = [0.25, 0.25, 0.25];
		if (settings.bounces > 1) {
			if (bounce < settings.bounces) {
				const next = hemisphere(normal, random);
				ambient = shade(above, next, raycastBvh(scene, above, next), bounce + 1, random);
			}
		} else if (settings.ambientOcclusion) {
			let open = 0;
			for (let i = 0; i < settings.aoSamples; i++) {
				if (!raycastBvh(scene, above, hemisphere(normal, random), 0, settings.aoRadius)) open++;
			}
			const value = (0.25 * open) / settings.aoSamples;
			ambient = [value, value, value];
		}
		const emission = material.emission ?? [0, 0, 0];
		return [
			emission[0] + albedo[0] * (0.75 * diffuse + ambient[0]),
			emission[1] + albedo[1] * (0.75 * diffuse + ambient[1]),
			emission[2] + albedo[2] * (0.75 * diffuse + ambient[2])
		];
	};

	const color = new Float32Array(width * height * 4);
	const depth = new Float32Array(width * height);
	const motion = new Float32Array(width * height * 2);
	let lastYield = performance.now();
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			const random = createRng((input.seed + Math.imul(i + 1, 0x9e3779b1)) >>> 0);
			const sum: [number, number, number] = [0, 0, 0];
			for (let s = 0; s < settings.samplesPerPixel; s++) {
				const { origin, dir } = s === 0
					? ray(x + 0.5 + jitterX, y + 0.5 + jitterY)
					: ray(x + random(), y + random());
				// Near and far are depths along the view axis, not distances along the ray.
				const cos = dot(dir, forward);
				const hit = raycastBvh(scene, origin, dir, near / cos, far / cos);
				const value = shade(origin, dir, hit, 1, random);
				for (let c = 0; c < 3; c++) sum[c] += value[c]!;
				if (s !== 0) continue;
				// Sky is at the far plane for parallel rays, and a pure direction from a perspective eye.
				const t = hit ? hit.t : far / cos;
				const point: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
				let before = point;
				if (hit) {
					depth[i] = rtReversedDepthV1(view, hit.t * cos);
					const m = input.motions?.[materials[scene.materialIds[hit.triangle]!]!.motion ?? ''];
					if (m) {
						const moved = (r: number) => m[r]! * point[0] + m[r + 4]! * point[1] + m[r + 8]! * point[2] + m[r + 12]!;
						before = [moved(0), moved(1), moved(2)];
					}
				} else if (!view.orthographic) {
					const eye = previousView.position;
					before = [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]];
				}
				const a = rtProjectV1(view, point);
				const b = rtProjectV1(previousView, before);
				// Behind the previous camera: point outside the image so the resolve drops history.
				motion[i * 2] = a && b ? b[0] - a[0] : 2;
				motion[i * 2 + 1] = a && b ? b[1] - a[1] : 2;
			}
			const n = settings.samplesPerPixel;
			color.set([sum[0] / n, sum[1] / n, sum[2] / n, 1], i * 4);
			if (performance.now() - lastYield > 100) {
				await new Promise((resolve) => setTimeout(resolve, 0));
				lastYield = performance.now();
				if (signal?.aborted) throw new DOMException('Render aborted', 'AbortError');
			}
		}
	}
	if (signal?.aborted) throw new DOMException('Render aborted', 'AbortError');
	return { width, height, color, depth, motion, reactive: new Uint8Array(width * height), jitterX, jitterY };
}
