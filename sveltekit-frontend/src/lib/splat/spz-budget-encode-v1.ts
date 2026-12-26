/**
 * Bounded prune, encode, measure loop for one decoded SPZ source.
 * Sizes and quality always come from the bytes that were produced, never from a requested point count.
 */
import { SH_C0, parseSpz, type SpzData } from './spz-loader.js';
import { serializeSpz, type ZstdCompressor } from './spz-serializer.js';
import {
	createSpzFixedViewReferenceV1, measureSpzFixedViewQualityV1, SPZ_FIXED_VIEW_QUALITY_REVISION_V1, type SpzViewQualityV1
} from './spz-fixed-view-quality-v1.js';

export const SPZ_ENCODER_REVISION_V1 = 'atlas.spz-serializer.v4.sh0.v1' as const;
const POSITION_LIMIT = 2 ** 23 - 1;

export type SpzEncodeProfileV1 = Readonly<{
	profileId: string;
	byteBudget: number;
	minimumPsnrDb: number;
	maximumAttempts: number;
	/** UNREVIEWED until a person approves the quality measure and threshold (task 3.3). */
	thresholdReview: 'UNREVIEWED' | 'REVIEWED';
}>;

export type SpzEncodeAttemptV1 = {
	attempt: number; pointCount: number; byteLength: number;
	withinBudget: boolean; minimumPsnrDb: number; meetsQuality: boolean;
};
export type SpzBudgetStatusV1 = 'BUDGET_MET' | 'BUDGET_NOT_MET' | 'QUALITY_NOT_MET';
export type SpzBudgetEncodeResultV1 = {
	status: SpzBudgetStatusV1;
	bytes: Uint8Array;
	pointCount: number;
	attempts: SpzEncodeAttemptV1[];
	quality: { revision: typeof SPZ_FIXED_VIEW_QUALITY_REVISION_V1; minimumPsnrDb: number; views: SpzViewQualityV1[] };
};

/** Keep the most visible points: opacity times the area of the two largest axes. Source order is preserved. */
function importanceOrder(source: SpzData): Uint32Array {
	const scores = new Float32Array(source.numPoints);
	for (let point = 0; point < source.numPoints; point += 1) {
		const base = point * 3;
		const [a, b, c] = [source.scales[base], source.scales[base + 1], source.scales[base + 2]];
		scores[point] = a + b + c - Math.min(a, b, c) - Math.log1p(Math.exp(-source.alphas[point]));
	}
	return Uint32Array.from({ length: source.numPoints }, (_, point) => point)
		.sort((left, right) => scores[right] - scores[left] || left - right);
}

function encodePoints(source: SpzData, points: Uint32Array, compress: ZstdCompressor): Uint8Array {
	const count = points.length;
	const positions = new Float32Array(count * 3);
	const colors = new Float32Array(count * 3);
	const alphas = new Float32Array(count);
	const scales = new Float32Array(count * 3);
	const rotations = new Float32Array(count * 4);
	const limit = POSITION_LIMIT / 2 ** source.fractionalBits;
	for (let index = 0; index < count; index += 1) {
		const point = points[index];
		for (let axis = 0; axis < 3; axis += 1) {
			const position = source.positions[point * 3 + axis];
			if (!Number.isFinite(position) || Math.abs(position) > limit) throw new Error('SPZ_ENCODE_POSITION_OUT_OF_RANGE');
			positions[index * 3 + axis] = position;
			colors[index * 3 + axis] = source.colors[point * 3 + axis] * SH_C0 + 0.5;
			scales[index * 3 + axis] = source.scales[point * 3 + axis];
		}
		alphas[index] = 1 / (1 + Math.exp(-source.alphas[point]));
		rotations.set(source.rotations.subarray(point * 4, point * 4 + 4), index * 4);
	}
	return serializeSpz({
		numPoints: count, positions, colors, alphas, scales, rotations,
		fractionalBits: source.fractionalBits, antialiased: source.antialiased
	}, compress);
}

/**
 * BUDGET_MET: one encoding passed both limits.
 * QUALITY_NOT_MET: the unpruned encoding already misses the quality floor, so size was not the cause.
 * BUDGET_NOT_MET: the size limit was not reached without crossing the quality floor, within the attempt limit.
 */
export async function encodeSpzWithinBudgetV1(
	source: SpzData, profile: SpzEncodeProfileV1,
	options: { compress: ZstdCompressor; slice?: () => Promise<void> }
): Promise<SpzBudgetEncodeResultV1> {
	if (source.numPoints < 1) throw new Error('SPZ_ENCODE_SOURCE_EMPTY');
	if (!Number.isInteger(profile.maximumAttempts) || profile.maximumAttempts < 1) throw new Error('SPZ_ENCODE_PROFILE_INVALID');
	const slice = options.slice ?? (async () => {});
	const reference = await createSpzFixedViewReferenceV1(source, slice);
	const attempts: SpzEncodeAttemptV1[] = [];
	let order: Uint32Array | null = null;
	let count = source.numPoints;
	let tooLarge = source.numPoints + 1;
	let tooPoor = 0;
	let last: Omit<SpzBudgetEncodeResultV1, 'status' | 'attempts'> | null = null;

	for (let attempt = 1; attempt <= profile.maximumAttempts; attempt += 1) {
		if (count < source.numPoints) order ??= importanceOrder(source);
		const points = order ? order.slice(0, count).sort() : Uint32Array.from({ length: count }, (_, point) => point);
		const bytes = encodePoints(source, points, options.compress);
		await slice();
		const quality = await measureSpzFixedViewQualityV1(reference, parseSpz(bytes, { maxPoints: count }), slice);
		const withinBudget = bytes.byteLength <= profile.byteBudget;
		const meetsQuality = quality.minimumPsnrDb >= profile.minimumPsnrDb;
		attempts.push({ attempt, pointCount: count, byteLength: bytes.byteLength, withinBudget, minimumPsnrDb: quality.minimumPsnrDb, meetsQuality });
		last = { bytes, pointCount: count, quality: { revision: SPZ_FIXED_VIEW_QUALITY_REVISION_V1, ...quality } };
		if (withinBudget && meetsQuality) return { status: 'BUDGET_MET', attempts, ...last };
		if (!meetsQuality && count === source.numPoints) return { status: 'QUALITY_NOT_MET', attempts, ...last };

		if (withinBudget) tooPoor = Math.max(tooPoor, count);
		else tooLarge = Math.min(tooLarge, count);
		// Too large and too poor at once: no smaller count can pass quality, so stop.
		if (!withinBudget && !meetsQuality) break;
		const estimate = tooPoor > 0 ? Math.floor((tooPoor + tooLarge) / 2) : Math.floor(count * (profile.byteBudget / bytes.byteLength) * 0.98);
		const next = Math.max(tooPoor + 1, Math.min(tooLarge - 1, estimate));
		if (next < 1 || next >= tooLarge || next <= tooPoor) break;
		count = next;
	}
	return { status: 'BUDGET_NOT_MET', attempts, ...last! };
}
