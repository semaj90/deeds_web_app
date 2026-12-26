/**
 * Compares a re-encoded splat cloud with its source from three fixed orthographic views.
 * This is a CPU proxy for pruning and quantization loss. It is not a photographic or expert quality
 * measure, and a passing value says nothing about whether the scene matches a real place.
 */
import { shDcToRgb, type SpzData } from './spz-loader.js';

export const SPZ_FIXED_VIEW_QUALITY_REVISION_V1 = 'atlas.spz.fixed-view-ortho-psnr.v1' as const;
export const SPZ_FIXED_VIEW_SIZE_V1 = 96;
/** Reported when both renders are identical, because infinity cannot be stored in JSON. */
export const SPZ_FIXED_VIEW_MAX_PSNR_DB = 99;

const SLICE_POINTS = 50_000;
const DEPTH_BUCKETS = 65_536;
const VIEWS = [
	{ viewId: 'front', u: 0, v: 1, depth: 2 },
	{ viewId: 'side', u: 2, v: 1, depth: 0 },
	{ viewId: 'top', u: 0, v: 2, depth: 1 }
] as const;

type Axis = 0 | 1 | 2;
type Frame = { min: [number, number, number]; span: number };
export type SpzViewQualityV1 = { viewId: string; psnrDb: number };
export type SpzFixedViewReferenceV1 = { frame: Frame; views: Float32Array[] };
type Slice = () => Promise<void>;

/** Central 98% of the source positions, so a few stray points cannot shrink the scene to a dot. */
function sourceFrame(cloud: SpzData): Frame {
	const step = Math.max(1, Math.floor(cloud.numPoints / 4096));
	const min: [number, number, number] = [0, 0, 0];
	let span = 1e-6;
	for (const axis of [0, 1, 2] as const) {
		const sample: number[] = [];
		for (let point = 0; point < cloud.numPoints; point += step) sample.push(cloud.positions[point * 3 + axis]);
		sample.sort((a, b) => a - b);
		const low = sample[Math.floor((sample.length - 1) * 0.01)] ?? 0;
		const high = sample[Math.ceil((sample.length - 1) * 0.99)] ?? 0;
		min[axis] = low;
		span = Math.max(span, high - low);
	}
	return { min, span };
}

function depthOrder(cloud: SpzData, axis: Axis, frame: Frame): Uint32Array {
	const bucketOf = (point: number) => {
		const unit = (cloud.positions[point * 3 + axis] - frame.min[axis]) / frame.span;
		return DEPTH_BUCKETS - 1 - Math.floor(Math.max(0, Math.min(1, unit)) * (DEPTH_BUCKETS - 1));
	};
	const offsets = new Uint32Array(DEPTH_BUCKETS + 1);
	for (let point = 0; point < cloud.numPoints; point += 1) offsets[bucketOf(point) + 1] += 1;
	for (let bucket = 0; bucket < DEPTH_BUCKETS; bucket += 1) offsets[bucket + 1] += offsets[bucket];
	const order = new Uint32Array(cloud.numPoints);
	for (let point = 0; point < cloud.numPoints; point += 1) order[offsets[bucketOf(point)]++] = point;
	return order;
}

/** RGB plus coverage per pixel, composited front to back over black. */
async function renderView(cloud: SpzData, view: (typeof VIEWS)[number], frame: Frame, slice: Slice): Promise<Float32Array> {
	const size = SPZ_FIXED_VIEW_SIZE_V1;
	const pixels = new Float32Array(size * size * 4);
	const pixelsPerUnit = (size - 1) / frame.span;
	const order = depthOrder(cloud, view.depth, frame);
	for (let index = 0; index < order.length; index += 1) {
		if (index > 0 && index % SLICE_POINTS === 0) await slice();
		const point = order[index];
		const base = point * 3;
		const opacity = 1 / (1 + Math.exp(-cloud.alphas[point]));
		const u = (cloud.positions[base + view.u] - frame.min[view.u]) * pixelsPerUnit;
		const v = (cloud.positions[base + view.v] - frame.min[view.v]) * pixelsPerUnit;
		const logScale = (cloud.scales[base] + cloud.scales[base + 1] + cloud.scales[base + 2]) / 3;
		const sigma = Math.max(0.5, Math.min(4, Math.exp(logScale) * pixelsPerUnit));
		const radius = Math.ceil(2 * sigma);
		if (u < -radius || v < -radius || u > size + radius || v > size + radius) continue;
		const red = shDcToRgb(cloud.colors[base]);
		const green = shDcToRgb(cloud.colors[base + 1]);
		const blue = shDcToRgb(cloud.colors[base + 2]);
		const falloff = -0.5 / (sigma * sigma);
		for (let y = Math.max(0, Math.round(v) - radius); y <= Math.min(size - 1, Math.round(v) + radius); y += 1) {
			for (let x = Math.max(0, Math.round(u) - radius); x <= Math.min(size - 1, Math.round(u) + radius); x += 1) {
				const pixel = (y * size + x) * 4;
				const remaining = 1 - pixels[pixel + 3];
				if (remaining < 1e-3) continue;
				const weight = remaining * opacity * Math.exp(falloff * ((x - u) ** 2 + (y - v) ** 2));
				pixels[pixel] += weight * red;
				pixels[pixel + 1] += weight * green;
				pixels[pixel + 2] += weight * blue;
				pixels[pixel + 3] += weight;
			}
		}
	}
	return pixels;
}

async function renderViews(cloud: SpzData, frame: Frame, slice: Slice): Promise<Float32Array[]> {
	const views: Float32Array[] = [];
	for (const view of VIEWS) {
		views.push(await renderView(cloud, view, frame, slice));
		await slice();
	}
	return views;
}

export async function createSpzFixedViewReferenceV1(source: SpzData, slice: Slice): Promise<SpzFixedViewReferenceV1> {
	const frame = sourceFrame(source);
	return { frame, views: await renderViews(source, frame, slice) };
}

export async function measureSpzFixedViewQualityV1(
	reference: SpzFixedViewReferenceV1, candidate: SpzData, slice: Slice
): Promise<{ minimumPsnrDb: number; views: SpzViewQualityV1[] }> {
	const rendered = await renderViews(candidate, reference.frame, slice);
	const views = rendered.map((pixels, index): SpzViewQualityV1 => {
		const expected = reference.views[index];
		let squared = 0;
		for (let at = 0; at < pixels.length; at += 1) squared += (pixels[at] - expected[at]) ** 2;
		const mse = squared / pixels.length;
		const psnr = mse === 0 ? SPZ_FIXED_VIEW_MAX_PSNR_DB : Math.min(SPZ_FIXED_VIEW_MAX_PSNR_DB, -10 * Math.log10(mse));
		return { viewId: VIEWS[index].viewId, psnrDb: Math.round(psnr * 100) / 100 };
	});
	return { minimumPsnrDb: Math.min(...views.map((view) => view.psnrDb)), views };
}
