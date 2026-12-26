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

	it('fails a collinear check anchor', async () => {
		const result = await receipt([at('a', 0, 0), at('b', 10, 0), at('c', 5, 0)]);
		expect(result.status).toBe('FAIL');
		expect(result.failureReason).toBe('NO_INDEPENDENT_CHECK_ANCHOR');
	});
});
