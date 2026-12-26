import { describe, expect, it } from 'vitest';
import { waitFor } from '@testing-library/svelte';
import { flushSync, mount, unmount } from 'svelte';
import RouteGraph from './RouteGraph.svelte';

const nodes = [
	{ id: 'a', label: 'a', type: 'util' as const, errorCount: 0, filePath: 'a' },
	{ id: 'b', label: 'b', type: 'util' as const, errorCount: 2, filePath: 'b' }
];
const edges: never[] = [];

describe('RouteGraph selection', () => {
	it('highlights the selected node without rebuilding the layout', async () => {
		const props = $state({ nodes, edges, selectedNode: null as string | null });
		const container = document.body.appendChild(document.createElement('div'));
		const component = mount(RouteGraph, { target: container, props });
		await waitFor(() => expect(container.querySelectorAll('circle.node-dot')).toHaveLength(2), { timeout: 10_000 });
		const layout = container.querySelector('.graph-container');
		flushSync(() => (props.selectedNode = 'b'));
		await waitFor(() => expect(container.querySelectorAll('circle.node-dot')[1].getAttribute('stroke')).toBe('#00d4ff'));
		expect(container.querySelector('.graph-container')).toBe(layout);
		await unmount(component);
	});
});
