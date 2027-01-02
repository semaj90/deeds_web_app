// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	auditTaxonomyCoverageV1,
	buildTaxonomyPrimitiveRecipeV1
} from './taxonomy-primitive-builders-v1.js';

describe('taxonomy-primitive-builders-v1', () => {
	it('covers 100% of visualizable pa:* concepts with zero unhandled leaves', () => {
		const catalogPath = path.resolve(
			process.cwd(),
			'src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json'
		);
		const cat = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as {
			concepts: Array<{ id: string }>;
		};
		const report = auditTaxonomyCoverageV1(cat.concepts);

		expect(report.totalConcepts).toBe(508);
		expect(report.unhandledIds).toEqual([]);
		expect(report.countsByStatus.dedicated).toBe(127);
		expect(report.countsByStatus.material_swatch).toBe(16);
		expect(report.previewableCount).toBe(
			report.countsByStatus.dedicated +
				report.countsByStatus.shared_family +
				report.countsByStatus.material_swatch
		);
		expect(report.previewableCount).toBeGreaterThanOrEqual(210);
		console.log('TAXONOMY_COVERAGE_REPORT', JSON.stringify(report.countsByStatus), `${report.previewableCount}/508 (${report.coveragePct}%)`);
	});

	it('aligns trajectory-line arrowhead coaxially at the shaft endpoint', () => {
		const traj = buildTaxonomyPrimitiveRecipeV1('pa:object.evidence-proxy.trajectory-line');
		expect(traj.parts).toHaveLength(2);
		const [shaft, head] = traj.parts;
		const rotZ = shaft!.rot?.[2] ?? 0;
		expect(head!.rot?.[2]).toBeCloseTo(rotZ, 5);
		expect(head!.pos[0]).toBeCloseTo(-Math.sin(rotZ) * (shaft!.size[2] / 2), 2);
		expect(head!.pos[1]).toBeCloseTo(Math.cos(rotZ) * (shaft!.size[2] / 2), 2);
	});

	it('builds an anonymous four-sphere generated head with a separate mouth primitive', () => {
		const head = buildTaxonomyPrimitiveRecipeV1('pa:actor.representation.generated-head');
		expect(head.parts.filter((part) => part.shape === 'sphere')).toHaveLength(4);
		expect(head.parts).toHaveLength(5);
		expect(head.parts.at(-1)?.shape).toBe('cylinder');
		expect(head.gapNote).toMatch(/not an identity likeness/i);
	});

	it('builds valid closed-form parts for all 6 world environments', () => {
		for (const envId of [
			'street_intersection',
			'gas_station',
			'residential_interior',
			'courtyard',
			'courtroom',
			'beach_shore',
			'env:street_intersection',
			'env:gas_station',
			'env:residential_interior',
			'env:courtyard',
			'env:courtroom',
			'env:beach_shore'
		]) {
			const r = buildTaxonomyPrimitiveRecipeV1(envId);
			expect(r.status).toBe('dedicated');
			expect(r.parts.length).toBeGreaterThanOrEqual(4);
			expect(r.estimatedTris).toBeGreaterThan(0);
		}
	});
});
