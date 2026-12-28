import { describe, expect, it } from 'vitest';
import { POST } from './+server.js';

async function receipt(anchors: unknown[], toleranceM = 0.5) {
	const request = new Request('http://atlas.test/api/splat/calibrate', {
		method: 'POST',
		body: JSON.stringify({ splat: { format: 'spz', sha256: 'a'.repeat(64) }, anchors, toleranceM })
	});
	const response = await POST({ request, locals: { user: { id: '1' } } } as unknown as Parameters<typeof POST>[0]);
	return response.json();
}

const at = (id: string, x: number, z: number, worldY = 0) => ({ id, splat: [x, 0, z], worldM: [x, worldY, z] });

describe('POST /api/splat/calibrate receipt', () => {
	it('changes when a check anchor or its residual changes, with the same transform', async () => {
		const base = await receipt([at('a', 0, 0), at('b', 10, 0), at('c', 5, 3)]);
		const moved = await receipt([at('a', 0, 0), at('b', 10, 0), at('c', 5, 4)]);
		const offset = await receipt([at('a', 0, 0), at('b', 10, 0), at('c', 5, 3, 0.1)]);
		expect(moved.transform).toEqual(base.transform);
		expect(offset.transform).toEqual(base.transform);
		expect(new Set([base, moved, offset].map((r) => r.receiptSha256)).size).toBe(3);
		expect(base.receiptRevision).toBe('atlas.splat-calibration-receipt.v2');
	});

	it('keeps the V1 response recorded before V2 was added', async () => {
		const anchors = [
			{ id: 'a', splat: [0, 0, 0], worldM: [1, 2, 3] },
			{ id: 'b', splat: [1, 0, 0], worldM: [1, 2, 1] },
			{ id: 'c', splat: [0, 0, 1], worldM: [3, 2, 3] }
		];
		const result = await receipt(anchors, 0.02);
		expect(result.receiptSha256).toBe('20e6c5e0abeaa00a4a3b5500709dc2c7269df6e307277e68e0c7300083b71af2');
		expect(result.transform).toEqual({ scale: 2, yawRad: Math.PI / 2, translation: [1, 2, 3] });
		expect(result).not.toHaveProperty('contractVersion');
	});

	it('fails a collinear check anchor', async () => {
		const result = await receipt([at('a', 0, 0), at('b', 10, 0), at('c', 5, 0)]);
		expect(result.status).toBe('FAIL');
		expect(result.failureReason).toBe('NO_INDEPENDENT_CHECK_ANCHOR');
	});
});

describe('POST /api/splat/calibrate V2', () => {
	// Splat rolled a quarter turn about +X, then scaled by 2 and moved to (1, 2, 3).
	const point = (id: string, [x, y, z]: number[]) => ({ id, splat: [x, y, z], worldM: [2 * x + 1, -2 * z + 2, 2 * y + 3] });
	const fitAnchors = [point('a', [0, 0, 0]), point('b', [2, 0, 0]), point('c', [0, 2, 0])];
	const body = {
		contractVersion: 'atlas.splat-calibration.v2',
		splat: { format: 'spz', sha256: 'a'.repeat(64) },
		fitAnchors,
		checkAnchors: [point('d', [1, 1, 1])]
	};

	async function post(payload: unknown, user: { id: string } | null = { id: '1' }) {
		const request = new Request('http://atlas.test/api/splat/calibrate', { method: 'POST', body: JSON.stringify(payload) });
		const response = await POST({ request, locals: { user } } as unknown as Parameters<typeof POST>[0]);
		return { status: response.status, body: await response.json() };
	}

	it('returns the quaternion transform and residuals', async () => {
		const { status, body: result } = await post(body);
		expect(status).toBe(200);
		expect(result.status).toBe('PASS');
		expect(result.contractVersion).toBe('atlas.splat-calibration.v2');
		expect(result.transform.scale).toBeCloseTo(2, 9);
		result.transform.rotation.forEach((value: number, i: number) => expect(value).toBeCloseTo([Math.SQRT1_2, 0, 0, Math.SQRT1_2][i], 9));
		expect(result.residualsM.map((r: { role: string }) => r.role)).toEqual(['fit', 'fit', 'fit', 'check']);
		expect(result.maxResidualM).toBeLessThan(1e-8);
		expect(result.rmsResidualM).toBeLessThan(1e-8);
		expect(result.receiptSha256).toMatch(/^[a-f0-9]{64}$/);
		expect(result.canonicalAuthority).toBe(false);
	});

	it('fails without a check anchor', async () => {
		const { body: result } = await post({ ...body, checkAnchors: undefined });
		expect(result.status).toBe('FAIL');
		expect(result.failureReason).toBe('NO_INDEPENDENT_CHECK_ANCHOR');
	});

	it('keeps authorization and rejects invalid or degenerate input', async () => {
		expect((await post(body, null)).status).toBe(401);
		expect((await post({ ...body, contractVersion: 'atlas.splat-calibration.v9' })).status).toBe(400);
		expect((await post({ ...body, fitAnchors: fitAnchors.slice(0, 2) })).status).toBe(400);
		expect((await post({ ...body, anchors: fitAnchors })).status).toBe(400);
		const line = [point('a', [0, 0, 0]), point('b', [1, 1, 1]), point('c', [2, 2, 2])];
		const degenerate = await post({ ...body, fitAnchors: line });
		expect(degenerate.status).toBe(422);
		expect(degenerate.body.error).toBe('CALIBRATION_FIT_ANCHORS_DEGENERATE_IN_SPLAT_SPACE');
	});
});
