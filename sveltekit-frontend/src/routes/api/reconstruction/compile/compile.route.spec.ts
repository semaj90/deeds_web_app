// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
	buildForensicPrimitivesGroupV1,
	decodeInstanceMatricesV1,
	type ForensicPrimitivesWireV1,
} from '$lib/reconstruction/forensic-primitives-three-v1.js';
import { fictionalBankCaseSeedV1 } from '$lib/server/reconstruction/fixtures/fictional-bank-case-seed-v1.js';
import { POST } from './+server.js';

const cone = { id: 'c1', apex: [1, 2, 3], direction: [1, 0, 0], halfAngleDeg: 5, length_m: 4, evidence_ids: ['E-1'] };
const camera = {
	id: 'v1', position: [0, 0, 2], direction: [0, 1, 0], up: [0, 0, 1],
	horizontalFovDeg: 90, verticalFovDeg: 90, near_m: 1, far_m: 10, evidence_ids: ['E-2'],
};

async function post(extra: Record<string, unknown> = {}, user: unknown = { id: '1' }) {
	const intent = fictionalBankCaseSeedV1.scenes[0].intent;
	const request = new Request('http://t/api/reconstruction/compile', {
		method: 'POST',
		body: JSON.stringify({ ...intent, ...extra }),
	});
	return POST({ request, locals: { user } } as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
}
const wireOf = async (extra?: Record<string, unknown>) =>
	(await (await post(extra)).json()) as { plan_hash: string; forensicInputHash: string; forensicPrimitives: ForensicPrimitivesWireV1 };

/** World position of a local point of one instance, after the group's Y-up rotation. */
function worldPoint(wire: ForensicPrimitivesWireV1, name: string, local: [number, number, number]) {
	const { group, dispose } = buildForensicPrimitivesGroupV1(wire);
	group.updateMatrixWorld(true);
	const mesh = group.getObjectByName(name) as THREE.InstancedMesh;
	const matrix = new THREE.Matrix4();
	mesh.getMatrixAt(0, matrix);
	const point = new THREE.Vector3(...local).applyMatrix4(matrix).applyMatrix4(mesh.matrixWorld);
	dispose();
	return point.toArray();
}
const expectPoint = (actual: number[], expected: number[]) =>
	expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 4));

describe('POST /api/reconstruction/compile forensic primitives', () => {
	it('keeps the plain SceneIntent body working and labels the output', async () => {
		const body = await wireOf();
		expect(body.forensicPrimitives).toMatchObject({
			frame: 'PLAN_Z_UP_METRES', label: 'ILLUSTRATION_NOT_MEASURED', evidenceIdsVerified: false,
			trajectoryCones: { count: 0 }, cameraViews: { count: 0 }, cameraNearPlanes: { count: 0 },
		});
	});

	it('returns supplied cones and views without changing the plan hash', async () => {
		const plain = await wireOf();
		const body = await wireOf({ forensicInput: { trajectoryCones: [cone], cameraViews: [camera] } });
		expect(body.plan_hash).toBe(plain.plan_hash);
		expect(body.forensicInputHash).not.toBe(plain.forensicInputHash);
		expect(body.forensicPrimitives.trajectoryCones).toMatchObject({ count: 1, ids: ['c1'], evidenceIds: [['E-1']] });
		expect(decodeInstanceMatricesV1(body.forensicPrimitives.trajectoryCones)).toHaveLength(16);
	});

	it('draws in the Y-up frame: (x, y, z) becomes (x, z, -y)', async () => {
		const { forensicPrimitives: wire } = await wireOf({ forensicInput: { trajectoryCones: [cone], cameraViews: [camera] } });
		expectPoint(worldPoint(wire, 'trajectory-cones', [0, 0.5, 0]), [1, 3, -2]);
		expectPoint(worldPoint(wire, 'camera-views', [0, 0, 0]), [0, 2, 0]);
		expectPoint(worldPoint(wire, 'camera-views', [0, 0, 1]), [0, 2, -10]);
		expectPoint(worldPoint(wire, 'camera-near-planes', [0, 0, 0]), [0, 2, -1]);
	});

	it('scales the near plane to the field of view and omits it when not stated', async () => {
		const { near_m: _near, ...noNear } = camera;
		const { forensicPrimitives: wire } = await wireOf({ forensicInput: { cameraViews: [camera, { ...noNear, id: 'v2' }] } });
		expect(wire.cameraNearPlanes.ids).toEqual(['v1']);
		const [x, y] = worldPoint(wire, 'camera-near-planes', [1, 1, 0]);
		expect(Math.abs(x)).toBeCloseTo(1, 4);
		expect(Math.abs(y - 2)).toBeCloseTo(1, 4);
	});

	it.each([
		['a cone without evidence', { trajectoryCones: [{ ...cone, evidence_ids: [] }] }],
		['a near plane past the far plane', { cameraViews: [{ ...camera, near_m: 11 }] }],
		['an unknown key', { gunshot: true }],
	])('rejects %s with 400', async (_name, forensicInput) => {
		await expect(post({ forensicInput })).rejects.toMatchObject({ status: 400 });
	});

	it('requires a session', async () => {
		await expect(post({}, null)).rejects.toMatchObject({ status: 401 });
	});

	it('rejects a truncated buffer', async () => {
		const { forensicPrimitives: wire } = await wireOf({ forensicInput: { trajectoryCones: [cone] } });
		expect(() => decodeInstanceMatricesV1({ ...wire.trajectoryCones, count: 2 })).toThrow('FORENSIC_BUFFER_SIZE_MISMATCH');
	});
});
