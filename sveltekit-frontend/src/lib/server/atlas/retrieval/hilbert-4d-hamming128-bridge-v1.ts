/**
 * Dynamic 4D Hilbert topology interval-cover + exact coordinate filter,
 * reusing `hilbertIndexND` from `tetris-6d-hilbert-step1.ts` while keeping
 * exact SHA-256 identity separate from Hilbert/Hamming locality keys.
 */
import { hilbertIndexND } from '../tensors/tetris-6d-hilbert-step1.js';

export type Hilbert4dBitsV1 = 4 | 8 | 12 | 16;

export interface Topology4dCandidateV1 {
	id: string;
	sha256Identity: string;
	coords4d: readonly [number, number, number, number];
}

export interface Hilbert4dRangeFilterResultV1 {
	schema: 'atlas.hilbert4d-range-filter.v1';
	bitsPerAxis: Hilbert4dBitsV1;
	intervalMin: bigint;
	intervalMax: bigint;
	intervals: Array<{ min: bigint; max: bigint }>;
	coverMode: 'ENUMERATED' | 'FULL_KEYSPACE_FALLBACK';
	intervalCoverIds: string[];
	exactFilteredIds: string[];
	exactFilteredIdentities: Array<{ id: string; sha256Identity: string }>;
	localityOnly: true;
	canonicalAuthority: false;
}

const MAX_ENUMERATED_CELLS = 4096;
const MAX_INTERVALS = 256;
const SHA256_IDENTITY = /^sha256:[a-f0-9]{64}$/;

export function encodeTopology4dHilbertKeyV1(
	coords4d: readonly [number, number, number, number],
	bitsPerAxis: Hilbert4dBitsV1 = 8,
): bigint {
	return hilbertIndexND(coords4d, bitsPerAxis);
}

export function filterTopology4dHilbertRangeV1(args: {
	candidates: readonly Topology4dCandidateV1[];
	minBox: readonly [number, number, number, number];
	maxBox: readonly [number, number, number, number];
	bitsPerAxis?: Hilbert4dBitsV1;
	limits?: { maxCandidateRows?: number; maxEnumeratedCells?: number; maxIntervals?: number };
}): Hilbert4dRangeFilterResultV1 {
	const bitsPerAxis = args.bitsPerAxis ?? 8;
	if (![4, 8, 12, 16].includes(bitsPerAxis)) throw new Error('HILBERT_BITS_PER_AXIS_INVALID');
	if (args.minBox.length !== 4 || args.maxBox.length !== 4) throw new Error('HILBERT_RANGE_BOUNDS_INVALID');
	const { maxCandidateRows, maxEnumeratedCells = MAX_ENUMERATED_CELLS, maxIntervals = MAX_INTERVALS } = args.limits ?? {};
	if ((maxCandidateRows !== undefined && (!Number.isSafeInteger(maxCandidateRows) || maxCandidateRows < 0)) ||
		!Number.isSafeInteger(maxEnumeratedCells) || maxEnumeratedCells < 0 || maxEnumeratedCells > MAX_ENUMERATED_CELLS ||
		!Number.isSafeInteger(maxIntervals) || maxIntervals < 1 || maxIntervals > MAX_INTERVALS) {
		throw new Error('HILBERT_RANGE_LIMITS_INVALID');
	}
	if (maxCandidateRows !== undefined && args.candidates.length > maxCandidateRows) {
		throw new Error('HILBERT_CANDIDATE_BUDGET_EXCEEDED');
	}
	const axisMax = 2 ** bitsPerAxis - 1;
	const widths = args.minBox.map((min, axis) => {
		const max = args.maxBox[axis];
		if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min || max > axisMax) {
			throw new Error('HILBERT_RANGE_BOUNDS_INVALID');
		}
		return max - min + 1;
	});
	const volume = widths.reduce((product, width) => product * width, 1);
	const fullMax = (1n << BigInt(bitsPerAxis * 4)) - 1n;
	let intervals: Array<{ min: bigint; max: bigint }>;
	let coverMode: Hilbert4dRangeFilterResultV1['coverMode'];
	if (volume > maxEnumeratedCells) {
		intervals = [{ min: 0n, max: fullMax }];
		coverMode = 'FULL_KEYSPACE_FALLBACK';
	} else {
		const keys: bigint[] = [];
		for (let x = args.minBox[0]; x <= args.maxBox[0]; x++) {
			for (let y = args.minBox[1]; y <= args.maxBox[1]; y++) {
				for (let z = args.minBox[2]; z <= args.maxBox[2]; z++) {
					for (let w = args.minBox[3]; w <= args.maxBox[3]; w++) {
						keys.push(hilbertIndexND([x, y, z, w], bitsPerAxis));
					}
				}
			}
		}
		keys.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
		intervals = [];
		coverMode = 'ENUMERATED';
		for (const key of keys) {
			const last = intervals[intervals.length - 1];
			if (last && key <= last.max + 1n) last.max = key;
			else if (intervals.length === maxIntervals) {
				intervals = [{ min: 0n, max: fullMax }];
				coverMode = 'FULL_KEYSPACE_FALLBACK';
				break;
			} else intervals.push({ min: key, max: key });
		}
	}
	const lo = intervals[0]?.min ?? 0n;
	const hi = intervals[intervals.length - 1]?.max ?? fullMax;

	const intervalCoverIds: string[] = [];
	const exactFilteredIds: string[] = [];
	const exactFilteredIdentities: Array<{ id: string; sha256Identity: string }> = [];

	for (const cand of args.candidates) {
		if (!SHA256_IDENTITY.test(cand.sha256Identity)) throw new Error('HILBERT_CANDIDATE_IDENTITY_INVALID');
		const key = hilbertIndexND(cand.coords4d, bitsPerAxis);
		if (intervals.some((interval) => key >= interval.min && key <= interval.max)) {
			intervalCoverIds.push(cand.id);
			const inside = cand.coords4d.every(
				(c, axis) => c >= args.minBox[axis] && c <= args.maxBox[axis],
			);
			if (inside) {
				exactFilteredIds.push(cand.id);
				exactFilteredIdentities.push({ id: cand.id, sha256Identity: cand.sha256Identity });
			}
		}
	}

	return {
		schema: 'atlas.hilbert4d-range-filter.v1',
		bitsPerAxis,
		intervalMin: lo,
		intervalMax: hi,
		intervals,
		coverMode,
		intervalCoverIds,
		exactFilteredIds,
		exactFilteredIdentities,
		localityOnly: true,
		canonicalAuthority: false,
	};
}
