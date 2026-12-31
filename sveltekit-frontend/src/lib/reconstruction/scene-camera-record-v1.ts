/**
 * PROPOSAL ONLY: a fixed 64-byte little-endian record of one evaluated camera frame. Nothing
 * produces or consumes it yet, and it carries no authority. It is not part of the CHR3D tile
 * codec or the PSW1 world packet, which own other data.
 *
 * | Offset | Type    | Field |
 * |  0     | u64     | framePtsUs, microseconds from clip start |
 * |  8     | f32 x 3 | position |
 * | 20     | f32 x 4 | quaternion x, y, z, w |
 * | 36     | f32     | vertical fov, degrees |
 * | 40     | f32     | near |
 * | 44     | f32     | far |
 * | 48     | f32     | orthoHeight, 0 for perspective |
 * | 52     | u32     | cameraId |
 * | 56     | u32     | keyframeIndex |
 * | 60     | u32     | bits 0-7 projection (0 perspective, 1 orthographic), 8-23 flags (reserved, 0), 24-31 version |
 */
import type { EvaluatedCameraV1 } from './scene-camera-spline-v1.js';

export const CAMERA_RECORD_BYTES_V1 = 64;
export const CAMERA_RECORD_VERSION_V1 = 1;

export type CameraRecordV1 = Pick<
	EvaluatedCameraV1, 'position' | 'quaternion' | 'fov' | 'near' | 'far' | 'orthoHeight' | 'projection'
> & { framePtsUs: bigint; cameraId: number; keyframeIndex: number };

const fail = (reason: string): never => {
	throw Error(`CAMERA_RECORD_${reason}`);
};

function check(r: CameraRecordV1): void {
	if (r.framePtsUs < 0n || r.framePtsUs >= 1n << 64n) fail('BAD_PTS');
	const floats = [...r.position, ...r.quaternion, r.fov, r.near, r.far, r.orthoHeight];
	if (r.position.length !== 3 || r.quaternion.length !== 4 || !floats.every((v) => Number.isFinite(Math.fround(v)))) fail('NOT_FINITE');
	if (Math.abs(Math.hypot(...r.quaternion) - 1) > 1e-3) fail('BAD_QUATERNION');
	if (!(r.near > 0 && r.far > r.near && r.fov > 0 && r.fov < 180)) fail('BAD_LENS');
	if (r.projection === 'orthographic' ? !(r.orthoHeight > 0) : r.orthoHeight !== 0) fail('BAD_ORTHO_HEIGHT');
	for (const id of [r.cameraId, r.keyframeIndex]) if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) fail('BAD_ID');
}

/** Floats are narrowed to f32. */
export function encodeCameraRecordV1(record: CameraRecordV1): Uint8Array {
	check(record);
	const bytes = new Uint8Array(CAMERA_RECORD_BYTES_V1);
	const view = new DataView(bytes.buffer);
	view.setBigUint64(0, record.framePtsUs, true);
	[...record.position, ...record.quaternion, record.fov, record.near, record.far, record.orthoHeight]
		.forEach((v, i) => view.setFloat32(8 + i * 4, v, true));
	view.setUint32(52, record.cameraId, true);
	view.setUint32(56, record.keyframeIndex, true);
	view.setUint32(60, (CAMERA_RECORD_VERSION_V1 * 0x1000000 + (record.projection === 'orthographic' ? 1 : 0)) >>> 0, true);
	return bytes;
}

export function decodeCameraRecordV1(bytes: Uint8Array): CameraRecordV1 {
	if (bytes.byteLength !== CAMERA_RECORD_BYTES_V1) fail('BAD_LENGTH');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const word = view.getUint32(60, true);
	if (word >>> 24 !== CAMERA_RECORD_VERSION_V1) fail('BAD_VERSION');
	if ((word & 0x00ffff00) !== 0) fail('RESERVED_FLAGS');
	if ((word & 0xff) > 1) fail('BAD_PROJECTION');
	const f = (offset: number) => view.getFloat32(offset, true);
	const record: CameraRecordV1 = {
		framePtsUs: view.getBigUint64(0, true),
		position: [f(8), f(12), f(16)],
		quaternion: [f(20), f(24), f(28), f(32)],
		fov: f(36),
		near: f(40),
		far: f(44),
		orthoHeight: f(48),
		cameraId: view.getUint32(52, true),
		keyframeIndex: view.getUint32(56, true),
		projection: (word & 0xff) === 1 ? 'orthographic' : 'perspective'
	};
	check(record);
	return record;
}
