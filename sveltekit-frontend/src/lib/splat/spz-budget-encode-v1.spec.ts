// @vitest-environment node
import { readFileSync } from 'node:fs';
import * as zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { encodeSpzWithinBudgetV1, SPZ_ENCODER_REVISION_V1, type SpzEncodeProfileV1 } from './spz-budget-encode-v1.js';
import { spzEncodeManifestSchemaV1 } from './spz-encode-manifest-v1.js';
import { SPZ_FIXED_VIEW_MAX_PSNR_DB } from './spz-fixed-view-quality-v1.js';
import { admitSceneRightsV1 } from './scene-rights-admission-v1.js';
import { parseSpz } from './spz-loader.js';
import { serializeSpz } from './spz-serializer.js';

const { zstdCompressSync } = zlib as unknown as { zstdCompressSync: (data: Uint8Array) => Uint8Array };
const compress = (data: Uint8Array) => zstdCompressSync(data);
const profile = (patch: Partial<SpzEncodeProfileV1>): SpzEncodeProfileV1 => ({
	profileId: 'fixture', byteBudget: 1_000_000, minimumPsnrDb: 30, maximumAttempts: 6, thresholdReview: 'UNREVIEWED', ...patch,
});

/** A lattice of opaque points plus the same number of nearly transparent ones that pruning can drop. */
function fixtureSource(side = 12) {
	const total = side ** 3 * 2;
	const positions = new Float32Array(total * 3);
	const colors = new Float32Array(total * 3);
	const alphas = new Float32Array(total);
	const scales = new Float32Array(total * 3).fill(-2.5);
	for (let point = 0; point < total; point += 1) {
		const cell = point % side ** 3;
		const at = [cell % side, Math.floor(cell / side) % side, Math.floor(cell / side ** 2)];
		at.forEach((value, axis) => {
			positions[point * 3 + axis] = value / side + (point >= side ** 3 ? 0.013 * ((point * 7919) % 5) : 0);
			colors[point * 3 + axis] = ((point * (axis + 3) * 31) % 97) / 97;
		});
		alphas[point] = point < side ** 3 ? 0.95 : 0.004;
	}
	return parseSpz(serializeSpz({ numPoints: total, positions, colors, alphas, scales }, compress));
}

describe('bounded SPZ encode loop', () => {
	it('keeps every point when the first encoding passes both limits', async () => {
		const source = fixtureSource();
		const result = await encodeSpzWithinBudgetV1(source, profile({}), { compress });
		expect(result.status).toBe('BUDGET_MET');
		expect(result.attempts).toHaveLength(1);
		expect(result.pointCount).toBe(source.numPoints);
		expect(result.quality.minimumPsnrDb).toBe(SPZ_FIXED_VIEW_MAX_PSNR_DB);
		const decoded = parseSpz(result.bytes);
		expect(decoded.positions).toEqual(source.positions);
		expect(decoded.colors).toEqual(source.colors);
	});

	it('prunes to the budget, reports measured bytes and is deterministic', async () => {
		const source = fixtureSource();
		const full = await encodeSpzWithinBudgetV1(source, profile({}), { compress });
		const limits = profile({ byteBudget: Math.floor(full.bytes.byteLength * 0.7) });
		const result = await encodeSpzWithinBudgetV1(source, limits, { compress });
		expect(result.status).toBe('BUDGET_MET');
		expect(result.bytes.byteLength).toBeLessThanOrEqual(limits.byteBudget);
		expect(result.attempts[0]).toMatchObject({ pointCount: source.numPoints, withinBudget: false });
		expect(result.attempts.at(-1)).toMatchObject({ byteLength: result.bytes.byteLength, pointCount: parseSpz(result.bytes).numPoints });
		const again = await encodeSpzWithinBudgetV1(source, limits, { compress });
		expect(again.bytes).toEqual(result.bytes);
	});

	it('reports BUDGET_NOT_MET with measurements when pruning would cross the quality floor', async () => {
		const result = await encodeSpzWithinBudgetV1(fixtureSource(), profile({ byteBudget: 1_500, minimumPsnrDb: 45 }), { compress });
		expect(result.status).toBe('BUDGET_NOT_MET');
		expect(result.attempts.length).toBeLessThanOrEqual(6);
		expect(result.attempts.some((attempt) => attempt.withinBudget && !attempt.meetsQuality)).toBe(true);
	});

	it('reports QUALITY_NOT_MET when the unpruned encoding misses the floor', async () => {
		const result = await encodeSpzWithinBudgetV1(fixtureSource(), profile({ minimumPsnrDb: 100 }), { compress });
		expect(result.status).toBe('QUALITY_NOT_MET');
		expect(result.attempts).toHaveLength(1);
	});

	it('encodes official Niantic fixtures and drops higher SH degrees', async () => {
		const source = parseSpz(readFileSync('src/lib/splat/fixtures/niantic-official-degree4-3pt.spz'));
		const slice = vi.fn(async () => {});
		const result = await encodeSpzWithinBudgetV1(source, profile({}), { compress, slice });
		expect(result.status).toBe('BUDGET_MET');
		expect(parseSpz(result.bytes)).toMatchObject({ numPoints: source.numPoints, shDegree: 0 });
		expect(slice).toHaveBeenCalled();
	});

	it('refuses positions that do not fit the 24-bit format', async () => {
		const source = fixtureSource(2);
		source.positions[0] = 1e6;
		await expect(encodeSpzWithinBudgetV1(source, profile({}), { compress })).rejects.toThrow('SPZ_ENCODE_POSITION_OUT_OF_RANGE');
	});
});

describe('scene rights gate', () => {
	const cleared = { status: 'VERIFIED' as const, reference: 'agreement-1' };
	const model = { modelId: 'open-model', modelRevision: 'r1', ...cleared };

	it('admits only recorded, compatible rights', () => {
		expect(admitSceneRightsV1({ intendedUse: 'PRODUCT', source: cleared, model: null })).toEqual({ status: 'ADMITTED' });
		expect(admitSceneRightsV1({ intendedUse: 'PRODUCT', source: { status: 'UNKNOWN', reference: null }, model: null }))
			.toEqual({ status: 'RIGHTS_BLOCKED', reasons: ['SOURCE_RIGHTS_UNVERIFIED'] });
		expect(admitSceneRightsV1({ intendedUse: 'PRODUCT', source: { status: 'VERIFIED', reference: null }, model: null }).status).toBe('RIGHTS_BLOCKED');
		expect(admitSceneRightsV1({ intendedUse: 'PRODUCT', source: cleared, model: { ...model, status: 'RESEARCH_ONLY' } }))
			.toEqual({ status: 'RIGHTS_BLOCKED', reasons: ['MODEL_RIGHTS_RESEARCH_ONLY'] });
	});

	it('does not let a declaration clear SHARP or Flash3D for product use', () => {
		for (const modelId of ['apple/ml-sharp', 'SHARP', 'eldar/flash3d']) {
			expect(admitSceneRightsV1({ intendedUse: 'PRODUCT', source: cleared, model: { ...model, modelId } }))
				.toEqual({ status: 'RIGHTS_BLOCKED', reasons: ['MODEL_NOT_ADMITTED_FOR_PRODUCT'] });
		}
	});
});

describe('SPZ encode manifest', () => {
	const hash = `sha256:${'a'.repeat(64)}`;
	const manifest = {
		schema: 'atlas.spz-encode-manifest.v1', caseId: '10000000-0000-4000-8000-000000000001', evidentiary: false,
		representation: 'DERIVED_FROM_CAPTURE',
		source: { evidenceId: '20000000-0000-4000-8000-000000000002', sha256: hash, format: 'SPZ', formatVersion: 4, byteLength: 900, pointCount: 9, shDegree: 3 },
		rights: { intendedUse: 'PRODUCT', source: { status: 'VERIFIED', reference: 'agreement-1' }, model: null, declaredBy: 7 },
		encoder: { revision: SPZ_ENCODER_REVISION_V1, zstdVersion: '1.5.7' },
		settings: { profileId: 'p', byteBudget: 500, minimumPsnrDb: 30, maximumAttempts: 5, thresholdReview: 'UNREVIEWED', shDegree: 0, fractionalBits: 12, antialiased: false },
		output: { sha256: hash, format: 'SPZ', formatVersion: 4, byteLength: 400, pointCount: 8, stored: true },
		budgetStatus: 'BUDGET_MET',
		quality: { revision: 'atlas.spz.fixed-view-ortho-psnr.v1', minimumPsnrDb: 40, views: [{ viewId: 'front', psnrDb: 40 }] },
		attempts: [{ attempt: 1, pointCount: 8, byteLength: 400, withinBudget: true, minimumPsnrDb: 40, meetsQuality: true }],
		eligibility: 'READY_FOR_REVIEW',
	};
	const accepts = (patch: Record<string, unknown>) => spzEncodeManifestSchemaV1.safeParse({ ...manifest, ...patch }).success;

	it('accepts a consistent manifest and rejects claims the measurements do not support', () => {
		expect(accepts({})).toBe(true);
		expect(accepts({ evidentiary: true })).toBe(false);
		expect(accepts({ budgetStatus: 'BUDGET_NOT_MET' })).toBe(false);
		expect(accepts({ settings: { ...manifest.settings, byteBudget: 300 } })).toBe(false);
		expect(accepts({ eligibility: 'NOT_ELIGIBLE' })).toBe(false);
		expect(accepts({ output: { ...manifest.output, byteLength: 399 } })).toBe(false);
	});

	it('requires a model-made source to be labelled as an illustration', () => {
		const rights = { ...manifest.rights, model: { modelId: 'open-model', modelRevision: 'r1', status: 'VERIFIED', reference: 'license-1' } };
		expect(accepts({ rights })).toBe(false);
		expect(accepts({ rights, representation: 'MODEL_GENERATED_ILLUSTRATION' })).toBe(true);
	});
});
