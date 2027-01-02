// @vitest-environment node
// Live, read-only: runs the real route against PostgreSQL. Skips when no saved primitive exists.
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { desc, eq } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { decodeSpatialArtifactV1 } from '$lib/spatial/spatial-artifact-codec-v1.js';
import { cases, evidence, spatialPrimitivesV1 } from '$lib/server/db/schema.js';
import { GET, POST } from './[evidenceId]/+server.js';

// The route reads through `db`; the two-revision case points it at a transaction that is rolled back.
const handle = vi.hoisted(() => ({ tx: null as unknown }));
vi.mock('$lib/server/db/client', async (original) => {
	const real = await original<typeof import('$lib/server/db/client')>();
	return { ...real, db: new Proxy(real.db, { get: (t, k) => Reflect.get((handle.tx ?? t) as object, k) }) };
});

const [saved] = await db
	.select({ evidenceId: evidence.id, caseId: cases.id, ownerId: cases.userId, vertexCount: spatialPrimitivesV1.vertexCount })
	.from(spatialPrimitivesV1)
	.innerJoin(evidence, eq(evidence.id, spatialPrimitivesV1.evidenceId))
	.innerJoin(cases, eq(cases.id, evidence.caseId))
	.limit(1);

async function call(userId: number | null, caseId: string, evidenceId: string, handler: typeof GET = GET) {
	const response = await handler({
		params: { id: caseId, evidenceId },
		locals: { user: userId === null ? null : { id: String(userId) } }
	} as never);
	const binary = response.headers.get('content-type') === 'application/octet-stream';
	return {
		status: response.status,
		cache: response.headers.get('cache-control'),
		headers: response.headers,
		bytes: binary ? new Uint8Array(await response.arrayBuffer()) : null,
		body: binary ? null : await response.json()
	};
}

describe.skipIf(!saved)('saved spatial primitive route (live database)', () => {
	it('returns the mesh to the case owner with private caching', async () => {
		const result = await call(saved.ownerId, saved.caseId, saved.evidenceId);
		expect(result.status).toBe(200);
		expect(result.cache).toBe('private, no-store');
		const digest = `sha256:${createHash('sha256').update(result.bytes!).digest('hex')}`;
		expect(result.headers.get('x-spatial-artifact-sha256')).toBe(digest);
		const mesh = decodeSpatialArtifactV1(result.bytes!, JSON.parse(result.headers.get('x-spatial-bounds')!));
		expect(mesh.positions).toHaveLength(saved.vertexCount * 3);
	});

	it('hides the mesh from another user and from a different case', async () => {
		for (const [userId, caseId] of [
			[2_000_000_000, saved.caseId],
			[saved.ownerId, '00000000-0000-4000-8000-000000000000']
		] as const) {
			const result = await call(userId, caseId, saved.evidenceId);
			expect(result.status).toBe(404);
			expect(result.body.primitive).toBeNull();
			expect(result.bytes).toBeNull();
		}
	});

	it('serves the newest of two revisions (rolled back)', async () => {
		const rollback = new Error('ROLLBACK');
		await expect(
			db.transaction(async (tx) => {
				const [current] = await tx.select().from(spatialPrimitivesV1)
					.where(eq(spatialPrimitivesV1.evidenceId, saved.evidenceId))
					.orderBy(desc(spatialPrimitivesV1.createdAt)).limit(1);
				const artifact = Buffer.from(current!.artifact);
				artifact[8] = artifact[8]! ^ 1; // move one quantized coordinate by one step
				const artifactSha256 = `sha256:${createHash('sha256').update(artifact).digest('hex')}`;
				const { id: _id, ...copy } = current!;
				await tx.insert(spatialPrimitivesV1).values({
					...copy,
					artifact,
					artifactSha256,
					createdAt: new Date(new Date(current!.createdAt).getTime() + 60_000)
				});
				handle.tx = tx;
				try {
					const result = await call(saved.ownerId, saved.caseId, saved.evidenceId);
					expect(result.status).toBe(200);
					expect(result.headers.get('x-spatial-artifact-sha256')).toBe(artifactSha256);
				} finally {
					handle.tx = null;
				}
				throw rollback;
			})
		).rejects.toBe(rollback);
	});

	it('refuses to create for signed-out, other-user and other-case callers', async () => {
		expect((await call(null, saved.caseId, saved.evidenceId, POST)).status).toBe(401);
		expect((await call(2_000_000_000, saved.caseId, saved.evidenceId, POST)).status).toBe(404);
		expect((await call(saved.ownerId, '00000000-0000-4000-8000-000000000000', saved.evidenceId, POST)).status).toBe(404);
	});

	it('creates from the stored image and reads it back (real depth model, rolled back)', async () => {
		const rollback = new Error('ROLLBACK');
		await expect(
			db.transaction(async (tx) => {
				handle.tx = tx;
				try {
					const created = await call(saved.ownerId, saved.caseId, saved.evidenceId, POST);
					expect(['CREATED', 'EXISTS']).toContain(created.body.status);
					const read = await call(saved.ownerId, saved.caseId, saved.evidenceId);
					expect(read.status).toBe(200);
					if (created.body.status === 'CREATED') {
						expect(read.headers.get('x-spatial-artifact-sha256')).toBe(created.body.artifactSha256);
					}
					process.stdout.write(`CREATE ${created.body.status} ${created.body.artifactSha256}\n`);
				} finally {
					handle.tx = null;
				}
				throw rollback;
			})
		).rejects.toBe(rollback);
	}, 600_000);

	it('rejects signed-out and malformed requests', async () => {
		expect((await call(null, saved.caseId, saved.evidenceId)).status).toBe(401);
		expect((await call(saved.ownerId, saved.caseId, 'not-a-uuid')).status).toBe(400);
	});
});
