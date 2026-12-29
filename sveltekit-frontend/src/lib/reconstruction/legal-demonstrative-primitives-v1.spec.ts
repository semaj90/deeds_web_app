// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	LEGAL_DEMONSTRATIVE_PRIMITIVES_V1,
	buildDynamicBspPresetV1,
	defaultParamsForSpecV1,
	findLegalDemonstrativePrimitiveV1
} from './legal-demonstrative-primitives-v1.js';

describe('legal-demonstrative-primitives-v1', () => {
	it('covers all 8 legal demonstrative families grounded strictly at y === 0', () => {
		const families = new Set(LEGAL_DEMONSTRATIVE_PRIMITIVES_V1.map((p) => p.family));
		expect(families.size).toBe(8);
		expect(LEGAL_DEMONSTRATIVE_PRIMITIVES_V1.length).toBeGreaterThanOrEqual(12);

		for (const spec of LEGAL_DEMONSTRATIVE_PRIMITIVES_V1) {
			const built = spec.build(defaultParamsForSpecV1(spec));
			expect(built.aabb.minY, `${spec.id} minY`).toBe(0);
			expect(built.aabb.widthM, `${spec.id} widthM`).toBeGreaterThan(0);
			expect(built.aabb.depthM, `${spec.id} depthM`).toBeGreaterThan(0);
			expect(built.aabb.heightM, `${spec.id} heightM`).toBeGreaterThan(0);
			expect(built.lightsCappedCount).toBeLessThanOrEqual(6);
			expect(built.parts.length).toBeGreaterThan(0);
		}
	});

	it('enforces two-pass canopy snap onto max(pillar.max.y) and alphaTest (never transparent) foliage', () => {
		const canopy = findLegalDemonstrativePrimitiveV1('pa:structure.canopy_gas_station')!;
		const cBuilt = canopy.build({ width: 12, depth: 7, canopyClearance: 5.2, pillarInset: 1.8 });
		const pillar = cBuilt.parts.find((p) => p.id === 'pillar-l')!;
		const roof = cBuilt.parts.find((p) => p.id === 'canopy-roof')!;
		const pillarTop = pillar.pos[1] + pillar.size[2] / 2;
		const roofBottom = roof.pos[1] - roof.size[1] / 2;
		expect(roofBottom).toBeCloseTo(pillarTop, 4);

		const trees = findLegalDemonstrativePrimitiveV1('pa:illustrative.tree_cluster')!;
		expect(trees.fre107).toBe('ILLUSTRATIVE');
		const tBuilt = trees.build(defaultParamsForSpecV1(trees));
		for (const p of tBuilt.parts) {
			if (p.alphaCutout) {
				expect(p.transparent).not.toBe(true);
				expect(p.doubleSide).toBe(true);
			}
		}

		const sedan = findLegalDemonstrativePrimitiveV1('pa:vehicle.sedan')!;
		expect(sedan.fre107).toBe('MOVING');
		const sBuilt = sedan.build(defaultParamsForSpecV1(sedan));
		expect(sBuilt.aabb.depthM).toBeCloseTo(1.9, 1);
		expect(sBuilt.aabb.heightM).toBeCloseTo(1.4, 1);
	});

	it('exposes multi-room BSP cells and doorway portals for BspTraversalCard', () => {
		const lk = buildDynamicBspPresetV1('living_kitchen');
		expect(lk.cells).toHaveLength(2);
		expect(lk.portals).toHaveLength(1);
		const hall = buildDynamicBspPresetV1('hallway');
		expect(hall.cells).toHaveLength(2);
		expect(hall.portals).toHaveLength(1);
	});
});
