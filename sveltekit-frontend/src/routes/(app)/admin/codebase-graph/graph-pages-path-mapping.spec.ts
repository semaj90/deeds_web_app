/**
 * BATCH-06: /api/codebase-index/graph names a node's file `path`; both graph pages search `filePath`.
 * Mounts the real pages so dropping either mapping fails here. The graph canvas is stubbed.
 */
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const graph = vi.hoisted(() => ({ props: null as null | { nodes: { id: string; filePath: string }[] } }));
const stub = vi.hoisted(() => () => {});
const graphStub = vi.hoisted(() => (_anchor: unknown, props: unknown) => {
	graph.props = props as typeof graph.props;
});

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/components/codebase/RouteGraph.svelte', () => ({ default: graphStub }));
vi.mock('$lib/components/codebase/CodeEvidenceBoard.svelte', () => ({ default: stub }));
vi.mock('$lib/components/codebase/NodeDetailPanel.svelte', () => ({ default: stub }));
vi.mock('$lib/components/codebase/GraphExport.svelte', () => ({ default: stub }));
vi.mock('$lib/components/codebase', () => ({ RouteGraph: graphStub, NodeDetailPanel: stub }));

import AdminGraphPage from './+page.svelte';
import CommandCenterGraphPage from '../../command-center/codebase/graph/+page.svelte';

const apiNode = (id: string, path: string) => ({ id, label: id, path, type: 'service', errorCount: 0 });
const apiGraph = {
	nodes: [apiNode('alpha', 'src/lib/server/alpha.ts'), apiNode('beta', 'src/routes/beta.ts')],
	edges: [],
};

beforeEach(() => {
	graph.props = null;
	vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(apiGraph), { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
	['admin/codebase-graph', AdminGraphPage],
	['command-center/codebase/graph', CommandCenterGraphPage],
])('%s', (_name, Page) => {
	it('maps API path to filePath, so searching by path filters the graph', async () => {
		const target = document.body.appendChild(document.createElement('div'));
		const page = mount(Page, { target });
		try {
			await vi.waitFor(() => expect(graph.props?.nodes).toHaveLength(2));
			expect(graph.props!.nodes.map((n) => n.filePath)).toEqual(apiGraph.nodes.map((n) => n.path));

			const search = [...target.querySelectorAll('input')].find((i) => /search/i.test(i.placeholder));
			expect(search).toBeDefined();
			search!.value = 'lib/server';
			search!.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			expect(graph.props!.nodes.map((n) => n.id)).toEqual(['alpha']);
		} finally {
			await unmount(page);
			target.remove();
		}
	});
});
