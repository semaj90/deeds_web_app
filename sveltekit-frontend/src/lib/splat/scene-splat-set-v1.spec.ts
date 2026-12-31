import { zstdCompressSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { alignSplatAssets, applySimilarity3d, type CalibrationAnchor, type Vec3 } from './calibration.js';
import { createSceneSplatSetV1, type SceneSplatSetOptionsV1 } from './scene-splat-set-v1.js';
import { sha256Hex } from './spz-loader.js';

/** Minimal degree-0 SPZ v4: zeroed streams of the sizes the loader expects. */
function spz(points: number): Uint8Array {
	const sizes = [9, 1, 3, 3, 4].map((n) => n * points);
	const frames = sizes.map((n) => new Uint8Array(zstdCompressSync(new Uint8Array(n))));
	const out = new Uint8Array(32 + 16 * sizes.length + frames.reduce((s, f) => s + f.length, 0));
	const dv = new DataView(out.buffer);
	dv.setUint32(0, 0x5053474e, true);
	dv.setUint32(4, 4, true);
	dv.setUint32(8, points, true);
	out.set([0, 12, 0, sizes.length], 12);
	dv.setUint32(16, 32, true);
	let cursor = 32 + 16 * sizes.length;
	frames.forEach((frame, i) => {
		dv.setBigUint64(32 + 16 * i, BigInt(frame.length), true);
		dv.setBigUint64(40 + 16 * i, BigInt(sizes[i]), true);
		out.set(frame, cursor);
		cursor += frame.length;
	});
	return out;
}

const bytes = spz(4);
const asset = async (assetId: string) => ({ assetId, sha256: await sha256Hex(bytes), sourceBinding: null });
const make = (extra: Partial<SceneSplatSetOptionsV1> = {}) =>
	createSceneSplatSetV1({
		scope: {
			authorizationScopeId: 'scope',
			caseId: '11111111-1111-4111-8111-111111111111',
			sceneId: '22222222-2222-4222-8222-222222222222',
			sceneRevision: 1,
			rendererBackend: 'webgl2'
		},
		fetchBytes: async () => bytes,
		...extra
	});

describe('scene splat set', () => {
	it('loads, enforces the aggregate budget and disposes', async () => {
		const onDispose = vi.fn();
		const set = make({ maxTotalPoints: 9, onDispose });
		await set.load(await asset('a'));
		await set.load(await asset('b'));
		await expect(set.load(await asset('c'))).rejects.toMatchObject({ code: 'SCENE_SPLAT_POINT_BUDGET' });
		expect(set.totals()).toEqual({ assets: 2, points: 8, decodedBytes: 8 * 14 * 4 });
		set.dispose();
		expect(onDispose).toHaveBeenCalledTimes(2);
		expect(set.totals()).toEqual({ assets: 0, points: 0, decodedBytes: 0 });
		await expect(set.load(await asset('a'))).rejects.toMatchObject({ code: 'SCENE_SPLAT_SET_DISPOSED' });
	});

	it('holds the byte budget across concurrent loads', async () => {
		const set = make({ maxTotalDecodedBytes: 4 * 14 * 4 });
		const results = await Promise.allSettled([set.load(await asset('a')), set.load(await asset('b'))]);
		expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
		expect(set.totals().assets).toBe(1);
	});

	it('rejects a wrong pin', async () => {
		const set = make();
		await expect(set.load({ assetId: 'a', sha256: '0'.repeat(64), sourceBinding: null })).rejects.toMatchObject({
			code: 'SCENE_SPLAT_SHA256_MISMATCH'
		});
		expect(set.totals().assets).toBe(0);
	});

	it('drops superseded, removed and aborted loads', async () => {
		const pending: Array<() => void> = [];
		const signals: AbortSignal[] = [];
		const set = make({
			fetchBytes: (_a, signal) => {
				signals.push(signal);
				return new Promise((resolve) => pending.push(() => resolve(bytes)));
			}
		});
		const first = set.load(await asset('a'));
		const second = set.load(await asset('a'));
		const controller = new AbortController();
		const third = set.load(await asset('b'), controller.signal);
		controller.abort();
		expect(signals.map((s) => s.aborted)).toEqual([true, false, true]);
		pending.forEach((resolve) => resolve());
		expect(await first).toBeNull();
		expect((await second)?.pointCount).toBe(4);
		expect(await third).toBeNull();
		expect(set.totals()).toMatchObject({ assets: 1, points: 4 });
		expect(set.remove('a')).toBe(true);
		expect(set.totals().assets).toBe(0);
	});
});

describe('aligning several assets into one frame', () => {
	const points: Vec3[] = [[0, 0, 0], [4, 0, 0], [0, 0, 3], [0, 2, 0], [3, 3, 3]];
	const s = Math.SQRT1_2;
	const a = { scale: 2, rotation: [0, s, 0, s] as const, translation: [10, 1, -5] as const };
	const bToA = { scale: 0.5, rotation: [s, 0, 0, s] as const, translation: [1, 2, 3] as const };
	const anchors = (map: (p: Vec3) => Vec3): CalibrationAnchor[] =>
		points.map((p, i) => ({ id: `p${i}`, splat: p, worldM: map(p) }));
	const split = (all: CalibrationAnchor[]) => ({ fitAnchors: all.slice(0, 4), checkAnchors: all.slice(4) });

	it('places a surveyed asset and one linked to it in scene metres', () => {
		const result = alignSplatAssets(
			[
				{ assetId: 'b', relativeTo: 'a', ...split(anchors((p) => applySimilarity3d(bToA, p))) },
				{ assetId: 'a', ...split(anchors((p) => applySimilarity3d(a, p))) }
			],
			0.02
		);
		const b = result.get('b')!;
		expect(b.pass).toBe(true);
		expect(b.transform.scale).toBeCloseTo(1, 9);
		const expected = applySimilarity3d(a, applySimilarity3d(bToA, [1, 1, 1]));
		applySimilarity3d(b.transform, [1, 1, 1]).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 9));
	});

	it('fails a linked asset when its reference fails, and rejects cycles', () => {
		const bad = anchors((p) => applySimilarity3d(a, p));
		bad[4] = { ...bad[4], worldM: [0, 0, 0] };
		const result = alignSplatAssets(
			[
				{ assetId: 'a', ...split(bad) },
				{ assetId: 'b', relativeTo: 'a', ...split(anchors((p) => p)) }
			],
			0.02
		);
		expect(result.get('b')).toMatchObject({ pass: false, referencePass: false });
		const loop = split(anchors((p) => p));
		expect(() =>
			alignSplatAssets([{ assetId: 'a', relativeTo: 'b', ...loop }, { assetId: 'b', relativeTo: 'a', ...loop }], 0.02)
		).toThrow('CALIBRATION_REFERENCE_CYCLE');
	});
});
