import { describe, expect, it } from 'vitest';
import { buildBlockoutFromPromptV1 } from './prompt-blockout-v1.js';

describe('prompt blockout v1', () => {
	it('builds a wooden table standing on the chosen floor point', () => {
		const mesh = buildBlockoutFromPromptV1('Generate a rectangular wooden table at the center of the scene.', [2, 1, -3]);
		if (mesh.status !== 'RESOLVED') throw new Error(mesh.reason);
		expect(mesh.conceptId).toBe('pa:object.furniture.table');
		expect(mesh.provenance).toBe('SYNTHETIC');
		// top + four legs, each a 24-vertex, 12-triangle box
		expect(mesh.positions.length).toBe(5 * 24 * 3);
		expect(mesh.indices.length).toBe(5 * 12 * 3);
		expect(mesh.trianglePart.length).toBe(60);
		expect(Math.max(...mesh.indices)).toBe(mesh.positions.length / 3 - 1);

		const axis = (a: number) => [...mesh.positions].filter((_, i) => i % 3 === a);
		expect(Math.min(...axis(1))).toBeCloseTo(1, 5);
		expect((Math.min(...axis(0)) + Math.max(...axis(0))) / 2).toBeCloseTo(2, 5);
		expect((Math.min(...axis(2)) + Math.max(...axis(2))) / 2).toBeCloseTo(-3, 5);
	});

	it('refuses what it cannot resolve exactly', () => {
		const reason = (prompt: string, point: [number, number, number] = [0, 0, 0]) => {
			const out = buildBlockoutFromPromptV1(prompt, point);
			return out.status === 'UNRESOLVED' ? out.reason : out.status;
		};
		expect(reason('add a tablet')).toBe('NO_KNOWN_OBJECT');
		expect(reason('a table and a desk')).toBe('SEVERAL_OBJECTS');
		expect(reason('a glass table')).toBe('UNSUPPORTED_MATERIAL');
		expect(reason('a table', [0, Number.NaN, 0])).toBe('INVALID_POSITION');
	});
});
