// @vitest-environment node
// Live, read-only: runs the real route against PostgreSQL. Skips when no saved primitive exists.
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { cases, evidence, spatialPrimitivesV1 } from '$lib/server/db/schema.js';
import { GET } from './[evidenceId]/+server.js';

const [saved] = await db
	.select({ evidenceId: evidence.id, caseId: cases.id, ownerId: cases.userId, vertexCount: spatialPrimitivesV1.vertexCount })
	.from(spatialPrimitivesV1)
	.innerJoin(evidence, eq(evidence.id, spatialPrimitivesV1.evidenceId))
	.innerJoin(cases, eq(cases.id, evidence.caseId))
	.limit(1);

async function call(userId: number | null, caseId: string, evidenceId: string) {
	const response = await GET({
		params: { id: caseId, evidenceId },
		locals: { user: userId === null ? null : { id: String(userId) } }
	} as never);
	return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
}

describe.skipIf(!saved)('saved spatial primitive route (live database)', () => {
	it('returns the mesh to the case owner with private caching', async () => {
		const result = await call(saved.ownerId, saved.caseId, saved.evidenceId);
		expect(result.status).toBe(200);
		expect(result.cache).toBe('private, no-store');
		expect(result.body.primitive.vertexCount).toBe(saved.vertexCount);
		expect(result.body.primitive.positions).toHaveLength(saved.vertexCount * 3);
	});

	it('hides the mesh from another user and from a different case', async () => {
		for (const [userId, caseId] of [
			[2_000_000_000, saved.caseId],
			[saved.ownerId, '00000000-0000-4000-8000-000000000000']
		] as const) {
			const result = await call(userId, caseId, saved.evidenceId);
			expect(result.status).toBe(404);
			expect(result.body.primitive).toBeNull();
		}
	});

	it('rejects signed-out and malformed requests', async () => {
		expect((await call(null, saved.caseId, saved.evidenceId)).status).toBe(401);
		expect((await call(saved.ownerId, saved.caseId, 'not-a-uuid')).status).toBe(400);
	});
});
