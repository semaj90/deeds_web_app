/**
 * Pose clip at 16 bytes per sample, little endian: position 3 x u16, rotation 32 bits (largest component
 * dropped, three at 10 bits), scale 3 x u16. Lossy, for illustrative animation only; never for measurements.
 */
export type PoseV1 = readonly [x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, sx: number, sy: number, sz: number];
/** Position xyz then scale xyz. */
export type PoseBoundsV1 = readonly [number, number, number, number, number, number];
export const PACKED_POSE_BYTES_V1 = 16;
const CACHED_POSES = 8;
const LINEAR = [0, 1, 2, 7, 8, 9] as const;
const OFFSETS = [0, 2, 4, 10, 12, 14] as const;

export function packPoseV1(pose: PoseV1, lo: PoseBoundsV1, hi: PoseBoundsV1): Uint8Array {
	const rotation = pose.slice(3, 7);
	const length = Math.hypot(...rotation);
	if (pose.length !== 10 || !pose.every(Number.isFinite) || !length) throw new Error('PACKED_POSE_INVALID');
	const view = new DataView(new ArrayBuffer(PACKED_POSE_BYTES_V1));
	const largest = rotation.reduce((best, value, i) => (Math.abs(value) > Math.abs(rotation[best]!) ? i : best), 0);
	let word = largest;
	rotation.forEach((value, i) => {
		if (i !== largest) word = word * 1024 + Math.round(((value * Math.sign(rotation[largest]!)) / length / Math.SQRT1_2 + 1) * 511.5);
	});
	view.setUint32(6, word, true);
	LINEAR.forEach((source, i) => {
		const value = pose[source]!;
		if (!(value >= lo[i]! && value <= hi[i]!)) throw new RangeError('PACKED_POSE_OUT_OF_BOUNDS');
		const range = hi[i]! - lo[i]!;
		view.setUint16(OFFSETS[i]!, range ? Math.round(((value - lo[i]!) / range) * 65535) : 0, true);
	});
	return new Uint8Array(view.buffer);
}

export function unpackPoseV1(bytes: Uint8Array, lo: PoseBoundsV1, hi: PoseBoundsV1): PoseV1 {
	if (bytes.byteLength !== PACKED_POSE_BYTES_V1) throw new RangeError('PACKED_POSE_LENGTH_INVALID');
	const view = new DataView(bytes.buffer, bytes.byteOffset, PACKED_POSE_BYTES_V1);
	const out = new Array<number>(10);
	let word = view.getUint32(6, true);
	const largest = word >>> 30;
	let squares = 0;
	for (let i = 3; i >= 0; i--) {
		if (i === largest) continue;
		const value = ((word & 1023) / 511.5 - 1) * Math.SQRT1_2;
		squares += value * value;
		out[3 + i] = value;
		word >>>= 10;
	}
	out[3 + largest] = Math.sqrt(Math.max(0, 1 - squares));
	LINEAR.forEach((target, i) => (out[target] = lo[i]! + ((hi[i]! - lo[i]!) * view.getUint16(OFFSETS[i]!, true)) / 65535));
	return out as unknown as PoseV1;
}

/** Evenly spaced keyframes for a scene-dynamics keyframe actor. Keeps position and heading; tilt and scale are dropped. */
export function packedPoseKeyframesV1(clip: { data: Uint8Array; read(index: number): PoseV1 }, stepMs: number) {
	return Array.from({ length: clip.data.byteLength / PACKED_POSE_BYTES_V1 }, (_, i) => {
		const [x, y, z, qx, qy, qz, qw] = clip.read(i);
		return { tMs: i * stepMs, positionMeters: [x, y, z] as [number, number, number], yawRad: Math.atan2(2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy)) };
	});
}

/** Packs the samples and keeps the most recently used unpacked poses, with hit and miss counts. */
export function createPackedPoseClipV1(samples: readonly PoseV1[], lo: PoseBoundsV1, hi: PoseBoundsV1) {
	const data = new Uint8Array(samples.length * PACKED_POSE_BYTES_V1);
	samples.forEach((sample, i) => data.set(packPoseV1(sample, lo, hi), i * PACKED_POSE_BYTES_V1));
	const cache = new Map<number, PoseV1>();
	const stats = { hits: 0, misses: 0 };
	return {
		data,
		stats: stats as Readonly<typeof stats>,
		read(index: number): PoseV1 {
			if (!Number.isInteger(index) || index < 0 || index >= samples.length) throw new RangeError('PACKED_POSE_INDEX_INVALID');
			let pose = cache.get(index);
			if (pose) {
				stats.hits++;
				cache.delete(index);
			} else {
				stats.misses++;
				pose = Object.freeze(unpackPoseV1(data.subarray(index * PACKED_POSE_BYTES_V1, (index + 1) * PACKED_POSE_BYTES_V1), lo, hi));
				if (cache.size >= CACHED_POSES) cache.delete(cache.keys().next().value!);
			}
			cache.set(index, pose);
			return pose;
		}
	};
}
