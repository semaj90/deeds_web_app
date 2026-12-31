// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { conceptForTriangleV1, meshConceptLabelsSchemaV1, partIndexPerTriangleV1 } from './mesh-concept-labels-v1.js';

const base = 'static/models/reconstruction/keyframe-08ae3f97-relief-v1';
const raw = JSON.parse(readFileSync(`${base}.labels.json`, 'utf8'));

describe('mesh concept labels', () => {
	it('accepts the figure labels and matches them to the exact model bytes', () => {
		const labels = meshConceptLabelsSchemaV1.parse(raw);
		const sha = createHash('sha256').update(readFileSync(`${base}.glb`)).digest('hex');
		expect(labels.modelSha256).toBe(`sha256:${sha}`);
		const part = labels.labels.find((l) => l.scope === 'triangles')!;
		if (part.scope !== 'triangles') throw new Error('no part label');
		expect(conceptForTriangleV1(labels, part.primitive, part.triangleRanges[0][0])).toBe(part.conceptId);
		expect(conceptForTriangleV1(labels, 99, 0)).toBe('pa:geometry.composite.person-proxy');
	});

	it('rejects a concept that is not in the catalog', () => {
		const bad = { ...raw, labels: [{ scope: 'mesh', conceptId: 'pa:object.made-up', status: 'PROPOSED', producer: 'test' }] };
		expect(meshConceptLabelsSchemaV1.safeParse(bad).success).toBe(false);
	});

	it('marks each labelled triangle with its part and leaves the rest at -1', () => {
		const labels = meshConceptLabelsSchemaV1.parse({
			...raw,
			labels: [{ scope: 'triangles', conceptId: 'pa:actor.component.head', status: 'PROPOSED', producer: 'test', primitive: 0, triangleRanges: [[1, 2], [4, 9]] }]
		});
		expect([...partIndexPerTriangleV1(labels, ['pa:actor.component.head'], 0, 6)]).toEqual([-1, 0, 0, -1, 0, 0]);
		expect([...partIndexPerTriangleV1(labels, ['pa:actor.component.head'], 1, 2)]).toEqual([-1, -1]);
	});
});
