import { describe, expect, it } from 'vitest';
import {
	autoLayout,
	linkPath,
	nextExhibitForCanvas,
	restoreBoard,
	toggleLink
} from './detective-board-tools';

const node = (id: string, x = 0, y = 0, w?: number) => ({ id, title: id, type: 'document', x, y, w });

describe('detective board tools', () => {
	it('toggles a link in either direction and rejects self-links', () => {
		const one = toggleLink([], 'a', 'b');
		expect(one).toEqual([{ from: 'a', to: 'b' }]);
		expect(toggleLink(one, 'b', 'a')).toEqual([]);
		expect(toggleLink(one, 'a', 'a')).toBe(one);
	});

	it('draws a cable only when both ends exist', () => {
		const nodes = [node('a', 0, 0, 100), node('b', 200, 100, 100)];
		expect(linkPath(nodes, { from: 'a', to: 'b' })).toBe('M 50 60 C 150 60, 150 160, 250 160');
		expect(linkPath(nodes, { from: 'a', to: 'missing' })).toBeNull();
	});

	it('lays nodes out without overlapping columns and does not mutate input', () => {
		const input = [node('a', 9, 9, 480), node('b'), node('c'), node('d')];
		const out = autoLayout(input);
		expect(out.map((n) => [n.x, n.y])).toEqual([
			[40, 40],
			[560, 40],
			[1080, 40],
			[40, 380]
		]);
		expect(input[0].x).toBe(9);
	});

	it('picks the selected free exhibit, then the first free one, then nothing', () => {
		const exhibits = [{ id: 'e1' }, { id: 'e2' }];
		expect(nextExhibitForCanvas(exhibits, [], 'e2')?.id).toBe('e2');
		expect(nextExhibitForCanvas(exhibits, [{ id: 'e2' }], 'e2')?.id).toBe('e1');
		expect(nextExhibitForCanvas(exhibits, exhibits, 'e1')).toBeNull();
	});

	it('restores positions and extra nodes, dropping invalid entries and dangling links', () => {
		const current = [node('a', 1, 1)];
		const restored = restoreBoard(current, {
			nodes: [
				{ ...node('a', 5, 6), title: 'stale title' },
				node('new', 7, 8),
				{ id: 'bad', title: 'bad', type: 'document', x: 'NaN', y: 0 }
			],
			connections: [
				{ from: 'a', to: 'new' },
				{ from: 'a', to: 'bad' },
				null
			]
		});
		expect(restored.nodes.map((n) => [n.id, n.title, n.x, n.y])).toEqual([
			['a', 'a', 5, 6],
			['new', 'new', 7, 8]
		]);
		expect(restored.links).toEqual([{ from: 'a', to: 'new' }]);
	});

	it('leaves the board unchanged for a malformed saved layout', () => {
		const current = [node('a', 1, 1)];
		expect(restoreBoard(current, { nodes: 'x', connections: 3 })).toEqual({ nodes: current, links: [] });
	});
});
