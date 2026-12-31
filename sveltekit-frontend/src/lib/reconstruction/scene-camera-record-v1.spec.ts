// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CAMERA_RECORD_BYTES_V1, decodeCameraRecordV1, encodeCameraRecordV1, type CameraRecordV1 } from './scene-camera-record-v1.js';
import { cameraPathSamplerV1 } from './scene-camera-spline-v1.js';

const record: CameraRecordV1 = {
	framePtsUs: 0x0102030405060708n, position: [1.5, -2, 3.25], quaternion: [0, 0, 0, 1],
	fov: 45, near: 0.5, far: 500, orthoHeight: 0, cameraId: 7, keyframeIndex: 3, projection: 'perspective'
};

describe('camera record v1 (proposal)', () => {
	it('round-trips at 64 little-endian bytes', () => {
		for (const r of [record, { ...record, projection: 'orthographic' as const, orthoHeight: 12.5 }]) {
			const bytes = encodeCameraRecordV1(r);
			expect(bytes).toHaveLength(CAMERA_RECORD_BYTES_V1);
			expect(decodeCameraRecordV1(bytes)).toEqual(r);
		}
		const bytes = encodeCameraRecordV1(record);
		expect([...bytes.slice(0, 8)]).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
		expect([...bytes.slice(8, 12)]).toEqual([0, 0, 0xc0, 0x3f]);
		expect([...bytes.slice(52, 64)]).toEqual([7, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 1]);
	});

	it('round-trips an evaluated pose within f32 precision, from an unaligned view', () => {
		const pose = cameraPathSamplerV1([
			{ position: [10, 5, 0], lookAt: [0, 0, 0] }, { position: [0, 6, 10], lookAt: [0, 1, 0] }
		])(1234);
		const shifted = new Uint8Array(65);
		shifted.set(encodeCameraRecordV1({ ...pose, framePtsUs: 1_234_000n, cameraId: 1, keyframeIndex: pose.keyIndex }), 1);
		const out = decodeCameraRecordV1(shifted.subarray(1));
		out.quaternion.forEach((v, i) => expect(v).toBeCloseTo(pose.quaternion[i]!, 6));
		out.position.forEach((v, i) => expect(v).toBeCloseTo(pose.position[i]!, 5));
	});

	it('refuses bad records', () => {
		for (const bad of [
			{ framePtsUs: -1n }, { fov: Number.NaN }, { near: 0 }, { quaternion: [0, 0, 0, 2] as CameraRecordV1['quaternion'] },
			{ orthoHeight: 1 }, { cameraId: -1 }
		]) expect(() => encodeCameraRecordV1({ ...record, ...bad })).toThrow('CAMERA_RECORD_');
		const good = encodeCameraRecordV1(record);
		expect(() => decodeCameraRecordV1(good.slice(0, 63))).toThrow('BAD_LENGTH');
		for (const [offset, value, code] of [[63, 2, 'BAD_VERSION'], [61, 1, 'RESERVED_FLAGS'], [60, 2, 'BAD_PROJECTION']] as const) {
			const bytes = good.slice();
			bytes[offset] = value;
			expect(() => decodeCameraRecordV1(bytes)).toThrow(code);
		}
	});
});
