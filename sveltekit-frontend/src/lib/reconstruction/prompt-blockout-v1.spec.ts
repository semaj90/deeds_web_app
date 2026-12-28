// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SCENE_PRIMITIVE_KINDS_V1 } from '$lib/splat/scene-primitive-registry-v1.js';
import {
	PROMPT_BLOCKOUT_AUTHORITY_V1,
	PROMPT_BLOCKOUT_SCHEMA_V1,
	buildPromptBlockoutSystemPrompt,
	parsePromptBlockoutV1
} from './prompt-blockout-v1.js';

const baseMeta = { modelId: 'ornith-1.5-9b', prompt: 'Crosswalk with two cars and a tree' };

describe('prompt-blockout-v1', () => {
	it('parses fenced JSON, keeps primitive kinds valid, and forces scenery illustrative=true', () => {
		const raw = [
			'```json',
			JSON.stringify({
				summary: 'Two-car crosswalk blockout',
				groundColor: '#889977',
				skyColor: '#a9d3ee',
				items: [
					{
						id: 'Car_A',
						label: 'Sedan A',
						kind: 'box',
						material: 'steel',
						color: '#d94848',
						position: [-4, 0.75, 2],
						size: [2, 1.5, 4.2],
						rotationYDeg: 90,
						layer: 'vehicle',
						illustrative: false
					},
					{
						id: 'tree_1',
						label: 'Sidewalk tree',
						kind: 'cone',
						material: 'dark-leather',
						color: '#4e8b62',
						position: [8, 2, -5],
						size: [2.5, 4, 2.5],
						layer: 'scenery',
						illustrative: false
					}
				]
			}),
			'```'
		].join('\n');

		const plan = parsePromptBlockoutV1(raw, baseMeta);
		expect(plan.schema).toBe(PROMPT_BLOCKOUT_SCHEMA_V1);
		expect(plan.authority).toBe(PROMPT_BLOCKOUT_AUTHORITY_V1);
		expect(plan.modelId).toBe('ornith-1.5-9b');
		expect(plan.items[0]?.id).toBe('car_a');
		expect(plan.items[0]?.illustrative).toBe(false);
		expect(plan.items[1]?.illustrative).toBe(true);
	});

	it('includes every canonical primitive kind in the system prompt', () => {
		const sys = buildPromptBlockoutSystemPrompt();
		for (const kind of SCENE_PRIMITIVE_KINDS_V1) {
			expect(sys).toContain(kind);
		}
	});

	it('fails closed on unknown kinds, out-of-range coords, duplicate ids, and bad JSON', () => {
		expect(() => parsePromptBlockoutV1('not json', baseMeta)).toThrow('BLOCKOUT_JSON_PARSE_FAILED');

		expect(() =>
			parsePromptBlockoutV1(
				JSON.stringify({
					summary: 'Bad kind',
					items: [{ id: 'a', label: 'A', kind: 'teapot', position: [0, 1, 0], size: [1, 1, 1] }]
				}),
				baseMeta
			)
		).toThrow('BLOCKOUT_SCHEMA_INVALID');

		expect(() =>
			parsePromptBlockoutV1(
				JSON.stringify({
					summary: 'Out of range',
					items: [{ id: 'a', label: 'A', kind: 'box', position: [999, 1, 0], size: [1, 1, 1] }]
				}),
				baseMeta
			)
		).toThrow('BLOCKOUT_SCHEMA_INVALID');

		expect(() =>
			parsePromptBlockoutV1(
				JSON.stringify({
					summary: 'Duplicate id',
					items: [
						{ id: 'dup', label: 'A', kind: 'box', position: [0, 1, 0], size: [1, 1, 1] },
						{ id: 'DUP', label: 'B', kind: 'sphere', position: [2, 1, 0], size: [1, 1, 1] }
					]
				}),
				baseMeta
			)
		).toThrow('BLOCKOUT_DUPLICATE_ID');

		expect(() =>
			parsePromptBlockoutV1(JSON.stringify({ summary: 'Empty', items: [] }), baseMeta)
		).toThrow('BLOCKOUT_SCHEMA_INVALID');
	});
});
