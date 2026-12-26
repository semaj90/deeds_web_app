// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { MarkerDepthMismatchError, MarkerSourceMismatchError, createMarker, listSceneMarkers } from './move-marker.js';

const hash = `sha256:${'a'.repeat(64)}`;
const depth = `sha256:${'b'.repeat(64)}`;
const markerId = '11111111-1111-4111-8111-111111111111';

/** Minimal Drizzle stand-in: queued select results, one execute result, captured inserts. */
function fakeDb(selects: unknown[][], currentDepth: string | null = null) {
	const inserted: Record<string, unknown>[] = [];
	const chain = (rows: unknown[]) => {
		const node: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(rows).then(ok, no) };
		for (const name of ['from', 'where', 'limit', 'for', 'orderBy']) node[name] = () => node;
		return node;
	};
	const tx = {
		select: vi.fn(() => chain(selects.shift() ?? [])),
		execute: vi.fn(async () => ({ rows: [{ depth_sha256: currentDepth }] })),
		insert: vi.fn(() => ({ values: (row: Record<string, unknown>) => {
			inserted.push(row);
			return Object.assign(Promise.resolve(), { returning: async () => [{ id: 1 }] });
		} })),
	};
	return { db: { ...tx, transaction: (run: (t: typeof tx) => unknown) => run(tx) } as never, tx, inserted };
}

const command = {
	caseId: '22222222-2222-4222-8222-222222222222',
	sceneKey: 'evidence:x',
	markerId,
	evidenceId: '33333333-3333-4333-8333-333333333333',
	commandId: '44444444-4444-4444-8444-444444444444',
	position: { x: 0.25, y: 0.75, z: 0 },
	label: null,
	userId: 1,
	anchor: { kind: 'IMAGE_UV' as const, u: 0.25, v: 0.75 },
	sourceRevision: hash,
	sourceSha256: hash,
	depthSha256: depth,
};
const source = [{ hash, mimeType: 'image/png', fileType: null }];

describe('marker depth binding', () => {
	it('records the depth digest in the creation event when it is still current', async () => {
		const fake = fakeDb([[], source], 'b'.repeat(64));
		await createMarker(fake.db, command);
		expect(fake.inserted.find((row) => row.eventType === 'MARKER_CREATED')?.payload).toMatchObject({ depthSha256: depth, sourceRevision: hash });
	});

	it.each([['c'.repeat(64)], [null]])('refuses a stale or missing depth map (%s) and writes nothing', async (current) => {
		const fake = fakeDb([[], source], current);
		const failure = await createMarker(fake.db, command).catch((e: unknown) => e);
		expect(failure).toBeInstanceOf(MarkerDepthMismatchError);
		expect(failure).toBeInstanceOf(MarkerSourceMismatchError);
		expect(fake.inserted).toEqual([]);
	});

	it('leaves markers placed without a depth map unchanged', async () => {
		const fake = fakeDb([[], source]);
		await createMarker(fake.db, { ...command, depthSha256: undefined });
		expect(fake.tx.execute).not.toHaveBeenCalled();
		expect(fake.inserted.find((row) => row.eventType === 'MARKER_CREATED')?.payload).not.toHaveProperty('depthSha256');
	});

	it('lists the depth digest of the latest placement', async () => {
		const row = { id: markerId, evidenceId: command.evidenceId, label: null, revision: 2, posX: 0.25, posY: 0.75, posZ: 0,
			anchorKind: 'IMAGE_UV', anchorU: 0.25, anchorV: 0.75, anchorStatus: 'DRAFT', sourceRevision: hash, sourceSha256: hash };
		const fake = fakeDb([[row], [{ markerId, depthSha256: `sha256:${'c'.repeat(64)}` }, { markerId, depthSha256: depth }]]);
		const [marker] = await listSceneMarkers(fake.db, command.caseId, command.sceneKey);
		expect(marker.provenance).toEqual({ sourceRevision: hash, sourceSha256: hash, depthSha256: depth });
	});
});
