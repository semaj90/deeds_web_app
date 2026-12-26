import { describe, expect, it } from 'vitest';
import {
	createSparseSdfBrickStoreV1,
	extrudeBuildingMeshV1,
	fitAabbPrimitiveResidualV1,
	generateBoxMeshV1,
	generateCapsuleMeshV1,
	generateCylinderMeshV1,
	generatePlaneMeshV1,
	generateSphereMeshV1,
	generateStairsMeshV1,
	generateTorusMeshV1,
	generateWedgeMeshV1,
	measureProceduralMeshPacketBudgetV1,
	morton3D10,
	rankSpatialAssetCandidatesV1,
	sdfBox,
	sdfDifference,
	sdfIntersection,
	sdfSphere,
	sdfUnion,
	stepXpbdDistanceConstraintsV1,
} from './procedural-world-primitives-v1.js';

describe('procedural-world-primitives-v1', () => {
	it('generates deterministic primitive meshes with XYZ10 packing and valid bounds', () => {
		const box = generateBoxMeshV1(2, 3, 4);
		const plane = generatePlaneMeshV1(5, 5);
		const wedge = generateWedgeMeshV1(2, 2, 2);
		const stairs = generateStairsMeshV1(2, 2, 3, 6);
		const cyl = generateCylinderMeshV1(1, 1, 2, 12);
		const cone = generateCylinderMeshV1(1, 0, 2, 12);
		const sphere = generateSphereMeshV1(1, 6, 10);

		for (const m of [box, plane, wedge, stairs, cyl, cone, sphere]) {
			expect(m.vertexCount).toBeGreaterThan(0);
			expect(m.triangleCount).toBeGreaterThan(0);
			expect(m.packedXyz10.length).toBe(m.vertexCount);
			expect(m.bounds.max[0]).toBeGreaterThanOrEqual(m.bounds.min[0]);
		}
		expect(box.triangleCount).toBe(12);
		expect(plane.triangleCount).toBe(2);
		expect(cone.kind).toBe('cone');
	});

	it('extrudes a building mesh from BuildingDescriptorV1 resting at y=0 and preserves sourceClass', () => {
		const b = extrudeBuildingMeshV1({
			buildingId: 1, tileX: 0, tileY: 0, localXMm: 0, localZMm: 0,
			heightCm: 1850, floors: 6, roofArchetype: 2, facadeDictId: 1,
			paletteId: 0, sourceClass: 1, yawQ16: 0, roomTemplateId: 0, seed: 42,
		}, 12, 8);
		expect(b.bounds.min[1]).toBe(0);
		expect(b.bounds.max[1]).toBeCloseTo(18.5, 4);
		expect(b.sourceClass).toBe(1);
		expect(b.kind).toContain('roof_2');
	});

	it('evaluates SDF CSG booleans and sparse Morton-indexed 16³ bricks', () => {
		const boxD = sdfBox(0, 0, 0, 1, 1, 1);
		const sphD = sdfSphere(0.5, 0, 0, 0, 0, 0, 1);
		expect(sdfUnion(boxD, sphD)).toBe(Math.min(boxD, sphD));
		expect(sdfIntersection(boxD, sphD)).toBe(Math.max(boxD, sphD));
		expect(sdfDifference(boxD, sphD)).toBe(Math.max(boxD, -sphD));
		expect(morton3D10(1, 0, 0)).toBe(1);
		expect(morton3D10(0, 1, 0)).toBe(2);
		expect(morton3D10(0, 0, 1)).toBe(4);

		const store = createSparseSdfBrickStoreV1();
		const touched = store.stampSphereBrush(8, 8, 8, 4, 'union');
		expect(touched).toBe(1);
		const stats = store.memoryStats(128);
		expect(stats.activeBricks).toBe(1);
		expect(stats.reductionPct).toBeGreaterThan(99);
	});

	it('converges XPBD distance constraint cleanly with measurable residual', () => {
		const positions = new Float32Array([0, 0, 0, 2.0, 0, 0]);
		const invMass = new Float32Array([0, 1]);
		const constraints = [{ a: 0, b: 1, restLength: 1.0, compliance: 0, lambda: 0 }];
		const res = stepXpbdDistanceConstraintsV1({ positions, invMass, constraints, dt: 1 / 60, iterations: 8 });
		expect(res.maxResidual).toBeLessThan(1e-5);
		expect(positions[3]).toBeCloseTo(1.0, 4);
	});

	it('keeps compact 100-building shared-archetype packet well under 1 MB', () => {
		const meshes = Array.from({ length: 100 }, (_, i) =>
			extrudeBuildingMeshV1({
				buildingId: i + 1, tileX: 0, tileY: 0, localXMm: 0, localZMm: 0,
				heightCm: 500 + i * 20, floors: 1 + (i % 10), roofArchetype: i % 4,
				facadeDictId: i % 8, paletteId: i % 16, sourceClass: 0, yawQ16: 0,
				roomTemplateId: i % 16, seed: 100 + i,
			}),
		);
		const budget = measureProceduralMeshPacketBudgetV1(meshes);
		expect(budget.withinStrict1MB).toBe(true);
		expect(budget.compactTotalBytes).toBeLessThan(20_000);
	});

	it('generates capsule and torus primitives with valid XYZ10 buffers', () => {
		const cap = generateCapsuleMeshV1(0.3, 1.0, 4, 10);
		const tor = generateTorusMeshV1(0.5, 0.15, 8, 16);
		expect(cap.kind).toBe('capsule');
		expect(tor.kind).toBe('torus');
		expect(cap.packedXyz10.length).toBe(cap.vertexCount);
		expect(tor.packedXyz10.length).toBe(tor.vertexCount);
	});

	it('fits AABB primitive with explicit residual and inferred sourceClass', () => {
		const pts = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0, 2, 3, 4, 1, 1.5, 2]);
		const fit = fitAabbPrimitiveResidualV1(pts);
		expect(fit.sourceClass).toBe(1);
		expect(fit.pointCount).toBe(5);
		expect(fit.size).toEqual([2, 3, 4]);
		expect(fit.maxSurfaceResidual).toBeCloseTo(1.0, 5);
		expect(fit.meanSurfaceResidual).toBeCloseTo(0.2, 5);
	});

	it('ranks spatial asset candidates with hard rejection gates (separate from 13D ABI)', () => {
		const res = rankSpatialAssetCandidatesV1([
			{ assetId: 'bad_frame', dictionaryRevision: 'v1', coordinateFrameOk: false, dimensionsValid: true, evidenceRefResolved: true, semanticScore: 1, lexicalScore: 1, ontologyScore: 1, dimensionScore: 1, contextScore: 1, memoryCost: 0 },
			{ assetId: 'table', dictionaryRevision: 'v1', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true, semanticScore: 0.7, lexicalScore: 0.5, ontologyScore: 0.8, dimensionScore: 0.9, contextScore: 0.8, memoryCost: 0.2 },
			{ assetId: 'sofa', dictionaryRevision: 'v1', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true, semanticScore: 0.95, lexicalScore: 0.8, ontologyScore: 0.9, dimensionScore: 0.9, contextScore: 0.9, memoryCost: 0.3 },
		]);
		expect(res.canonicalAuthority).toBe(false);
		expect(res.rejected).toEqual([{ assetId: 'bad_frame', reason: 'INCOMPATIBLE_COORDINATE_FRAME' }]);
		expect(res.accepted.map((a) => a.assetId)).toEqual(['sofa', 'table']);
	});
});
