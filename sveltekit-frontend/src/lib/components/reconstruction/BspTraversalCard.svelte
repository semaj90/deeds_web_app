<script lang="ts">
	import {
		buildBspTreeV1,
		type BspItemInputV1
	} from '$lib/spatial/bsp-tree-v1.js';
	import { computeBspTraversalSnapshotV1 } from '$lib/spatial/bsp-viz-v1.js';
	import {
		buildDynamicBspPresetV1,
		type BspDoorwayPortalV1
	} from '$lib/reconstruction/legal-demonstrative-primitives-v1.js';

	type BspPresetId = 'demo4' | 'living_kitchen' | 'hallway' | 'gas_station';

	let {
		cellsOverride = null,
		portalsOverride = [],
		titleOverride = null
	}: {
		cellsOverride?: readonly BspItemInputV1[] | null;
		portalsOverride?: readonly BspDoorwayPortalV1[];
		titleOverride?: string | null;
	} = $props();

	let selectedPreset = $state<BspPresetId>('living_kitchen');
	let viewerX = $state(-1.4);
	let viewerZ = $state(-0.6);
	let order = $state<'frontToBack' | 'backToFront'>('frontToBack');

	const activeScene = $derived.by(() => {
		if (cellsOverride && cellsOverride.length > 0) {
			return {
				title: titleOverride ?? 'Active Scene BSP Partition',
				cells: cellsOverride,
				portals: portalsOverride
			};
		}
		return buildDynamicBspPresetV1(selectedPreset);
	});

	const activeTree = $derived(buildBspTreeV1(activeScene.cells, { maxLeafItems: 1, maxDepth: 8 }));

	const clampedViewer = $derived.by((): readonly [number, number] => {
		const root = activeTree.nodes[0];
		if (!root) return [0, 0];
		return [
			Math.min(Math.max(viewerX, root.minX + 0.1), root.maxX - 0.1),
			Math.min(Math.max(viewerZ, root.minZ + 0.1), root.maxZ - 0.1)
		];
	});

	const snapshot = $derived(
		computeBspTraversalSnapshotV1(activeTree, clampedViewer, order)
	);

	const PALETTE = ['#3f5f82', '#607a49', '#7d5f47', '#7e6a3a', '#64486b', '#3a6e6a'];

	function cellColor(index: number): string {
		return PALETTE[index % PALETTE.length]!;
	}

	const PAD = 16;
	const MAP_SIZE = 200;

	function toMapX(wx: number): number {
		const { minX, maxX } = snapshot.bounds;
		return PAD + ((wx - minX) / Math.max(0.01, maxX - minX)) * (MAP_SIZE - PAD * 2);
	}

	function toMapZ(wz: number): number {
		const { minZ, maxZ } = snapshot.bounds;
		return PAD + ((maxZ - wz) / Math.max(0.01, maxZ - minZ)) * (MAP_SIZE - PAD * 2);
	}

	function handleMapClick(ev: MouseEvent): void {
		const svg = ev.currentTarget as SVGSVGElement;
		const rect = svg.getBoundingClientRect();
		const nx = (ev.clientX - rect.left) / Math.max(1, rect.width);
		const nz = (ev.clientY - rect.top) / Math.max(1, rect.height);
		const { minX, maxX, minZ, maxZ } = snapshot.bounds;
		const span = MAP_SIZE - PAD * 2;
		const px = Math.min(Math.max(nx * MAP_SIZE, PAD), MAP_SIZE - PAD);
		const py = Math.min(Math.max(nz * MAP_SIZE, PAD), MAP_SIZE - PAD);
		viewerX = Number((minX + ((px - PAD) / span) * (maxX - minX)).toFixed(2));
		viewerZ = Number((maxZ - ((py - PAD) / span) * (maxZ - minZ)).toFixed(2));
	}

	function selectPreset(preset: BspPresetId): void {
		selectedPreset = preset;
		if (preset === 'demo4') {
			viewerX = -3.5;
			viewerZ = -4.5;
		} else {
			viewerX = -1.4;
			viewerZ = -0.6;
		}
	}

	const treeEdges = $derived.by(() => {
		const byIdx = new Map(snapshot.treeLayout.map((n) => [n.index, n]));
		return snapshot.treeLayout
			.filter((n) => n.parentIndex !== null)
			.map((n) => {
				const p = byIdx.get(n.parentIndex!)!;
				return {
					key: `${p.index}->${n.index}`,
					x1: p.x,
					y1: p.y,
					x2: n.x,
					y2: n.y,
					active: p.isOnNearestPath && n.isOnNearestPath
				};
			});
	});
</script>

<div class="bsp-card" aria-label="Interactive dynamic BSP Tree front-to-back traversal">
	<div class="bsp-head">
		<div>
			<h3>Dynamic BSP Early-Z Traversal (XZ, 64 B / Node)</h3>
			<p class="bsp-sub">
				{activeScene.title} — click the 2D XZ plan to move the viewer through real cells &amp; doorway portals.
			</p>
		</div>
		<div class="bsp-controls">
			{#if !cellsOverride}
				<div class="preset-group" role="group" aria-label="BSP scene source">
					<button type="button" class="mode-btn" class:active={selectedPreset === 'living_kitchen'} onclick={() => selectPreset('living_kitchen')}>
						Living/Kitchen
					</button>
					<button type="button" class="mode-btn" class:active={selectedPreset === 'hallway'} onclick={() => selectPreset('hallway')}>
						Hallway
					</button>
					<button type="button" class="mode-btn" class:active={selectedPreset === 'gas_station'} onclick={() => selectPreset('gas_station')}>
						Gas Station
					</button>
					<button type="button" class="mode-btn" class:active={selectedPreset === 'demo4'} onclick={() => selectPreset('demo4')}>
						4-Zone Demo
					</button>
				</div>
			{/if}
			<button type="button" class="mode-btn" class:active={order === 'frontToBack'} onclick={() => (order = 'frontToBack')}>
				Front-to-Back
			</button>
			<button type="button" class="mode-btn" class:active={order === 'backToFront'} onclick={() => (order = 'backToFront')}>
				Back-to-Front
			</button>
			<span class="tier-pill">{snapshot.budget.tier} · {snapshot.budget.packedBytes} B</span>
		</div>
	</div>

	<div class="bsp-grid">
		<div class="svg-box">
			<div class="svg-label">2D XZ Cells &amp; Portals (viewer: {clampedViewer[0].toFixed(2)}m, {clampedViewer[1].toFixed(2)}m)</div>
			<svg
				viewBox="0 0 200 200"
				class="bsp-svg map-svg"
				role="button"
				tabindex="0"
				aria-label="Click to move BSP viewer coordinate"
				onclick={handleMapClick}
				onkeydown={(e) => {
					if (e.key === 'ArrowRight') viewerX += 0.8;
					if (e.key === 'ArrowLeft') viewerX -= 0.8;
					if (e.key === 'ArrowUp') viewerZ += 0.8;
					if (e.key === 'ArrowDown') viewerZ -= 0.8;
				}}
			>
				<rect x="0" y="0" width="200" height="200" fill="#161412" />
				{#each activeTree.items as item, idx (item.id)}
					{@const x = toMapX(item.minX)}
					{@const y = toMapZ(item.maxZ)}
					{@const w = Math.max(8, toMapX(item.maxX) - x)}
					{@const h = Math.max(8, toMapZ(item.minZ) - y)}
					{@const rank = snapshot.visitRankById[item.id] ?? 0}
					<g>
						<rect
							{x}
							{y}
							width={w}
							height={h}
							fill={cellColor(idx)}
							fill-opacity={rank === 1 ? '0.92' : '0.68'}
							stroke={rank === 1 ? '#f59e0b' : '#b7a98f'}
							stroke-width={rank === 1 ? '2.5' : '1'}
						/>
						<text
							x={x + w / 2}
							y={y + h / 2 - 5}
							text-anchor="middle"
							dominant-baseline="central"
							fill="#faf8f3"
							font-size="9.5"
							font-weight="700"
							font-family="ui-monospace, monospace"
						>
							{item.id}
						</text>
						<text
							x={x + w / 2}
							y={y + h / 2 + 10}
							text-anchor="middle"
							fill="#f4e6d8"
							font-size="8"
							font-family="ui-monospace, monospace"
						>
							visit #{rank}
						</text>
					</g>
				{/each}

				{#each snapshot.splitSegments as seg (seg.nodeIndex)}
					<line
						x1={toMapX(seg.x1)}
						y1={toMapZ(seg.z1)}
						x2={toMapX(seg.x2)}
						y2={toMapZ(seg.z2)}
						stroke={seg.isActivePath ? '#f59e0b' : '#faf8f3'}
						stroke-width={seg.isActivePath ? '2' : '1.2'}
						stroke-dasharray="4 3"
					/>
				{/each}

				{#each activeScene.portals as portal (portal.id)}
					<g>
						<rect
							x={toMapX(portal.x) - 5}
							y={toMapZ(portal.z) - 5}
							width="10"
							height="10"
							fill="#10b981"
							stroke="#faf8f3"
							stroke-width="1.2"
						/>
						<text
							x={toMapX(portal.x)}
							y={toMapZ(portal.z) - 9}
							text-anchor="middle"
							fill="#6ee7b7"
							font-size="6.5"
							font-family="ui-monospace, monospace"
						>
							portal ({portal.widthM.toFixed(1)}m)
						</text>
					</g>
				{/each}

				<circle
					cx={toMapX(clampedViewer[0])}
					cy={toMapZ(clampedViewer[1])}
					r="6"
					fill="#67140f"
					stroke="#faf8f3"
					stroke-width="2"
				/>
			</svg>
		</div>

		<div class="svg-box">
			<div class="svg-label">Binary Space Tree ({activeTree.nodes.length} nodes, active branch orange)</div>
			<svg viewBox="0 0 100 100" class="bsp-svg tree-svg" aria-label="BSP binary tree diagram">
				<rect x="0" y="0" width="100" height="100" fill="#161412" />
				{#each treeEdges as edge (edge.key)}
					<line
						x1={edge.x1}
						y1={edge.y1}
						x2={edge.x2}
						y2={edge.y2}
						stroke={edge.active ? '#f59e0b' : '#6f675b'}
						stroke-width={edge.active ? '1.8' : '0.9'}
					/>
				{/each}
				{#each snapshot.treeLayout as node (node.index)}
					{#if node.isLeaf}
						<rect
							x={node.x - 14}
							y={node.y - 6.5}
							width="28"
							height="13"
							rx="2"
							fill="#2a3d4d"
							stroke={node.isOnNearestPath ? '#f59e0b' : '#b7a98f'}
							stroke-width={node.isOnNearestPath ? '1.6' : '0.7'}
						/>
						<text
							x={node.x}
							y={node.y}
							text-anchor="middle"
							dominant-baseline="central"
							fill="#faf8f3"
							font-size="3.9"
							font-weight="700"
							font-family="ui-monospace, monospace"
						>
							{node.itemId ? `${node.itemId.slice(0, 8)} #${node.visitRank}` : '?'}
						</text>
					{:else}
						<circle
							cx={node.x}
							cy={node.y}
							r="6"
							fill="#221f1c"
							stroke={node.isOnNearestPath ? '#f59e0b' : '#d6d0c4'}
							stroke-width={node.isOnNearestPath ? '1.6' : '0.9'}
						/>
						<text
							x={node.x}
							y={node.y}
							text-anchor="middle"
							dominant-baseline="central"
							fill={node.isOnNearestPath ? '#fbbf24' : '#faf8f3'}
							font-size="4.6"
							font-weight="700"
							font-family="ui-monospace, monospace"
						>
							{node.axisLabel}
						</text>
					{/if}
				{/each}
			</svg>
		</div>
	</div>

	<div class="visit-strip">
		<span class="visit-label">{order === 'frontToBack' ? 'Draw / early-Z order:' : 'Painter alpha order:'}</span>
		{#each snapshot.visitIds as id, idx (id)}
			<span class="visit-chip" class:first={idx === 0}>
				#{idx + 1} {id}
			</span>
		{/each}
		{#if activeScene.portals.length > 0}
			<span class="portal-chip">{activeScene.portals.length} portal link</span>
		{/if}
		<span class="stride-note">
			{snapshot.budget.nodeCount} nodes × {snapshot.budget.nodeStrideBytes} B stride · WebGPU pitch {snapshot.budget.webgpuRowPitchBytes} B
		</span>
	</div>
</div>

<style>
	.bsp-card {
		border: 1px solid #1a1917;
		background: #ffffff;
		padding: 0.9rem 1rem;
		color: #1a1917;
	}

	.bsp-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
		flex-wrap: wrap;
		margin-bottom: 0.7rem;
	}

	.bsp-card h3 {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 700;
		color: #1a1917 !important;
	}

	.bsp-sub {
		margin: 0.2rem 0 0;
		font-size: 0.74rem;
		color: #4e4942;
	}

	.bsp-controls,
	.preset-group {
		display: flex;
		gap: 0.3rem;
		align-items: center;
		flex-wrap: wrap;
	}

	.bsp-card .mode-btn {
		padding: 0.2rem 0.45rem;
		font-size: 0.68rem;
		border: 1px solid #1a1917 !important;
		background: #faf8f3 !important;
		color: #1a1917 !important;
		cursor: pointer;
	}

	.bsp-card .mode-btn.active {
		background: #161412 !important;
		background-color: #161412 !important;
		color: #faf8f3 !important;
		border-bottom: 2px solid #f59e0b !important;
	}

	.tier-pill {
		font-size: 0.68rem;
		font-weight: 700;
		padding: 0.2rem 0.45rem;
		background: #161412;
		color: #fbbf24 !important;
		font-family: ui-monospace, monospace;
	}

	.bsp-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
		gap: 0.75rem;
	}

	@media (max-width: 820px) {
		.bsp-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	.svg-box {
		border: 1px solid #1a1917;
		background: #161412;
		padding: 0.45rem;
	}

	.svg-label {
		font-size: 0.67rem;
		color: #d6d0c4;
		margin-bottom: 0.3rem;
		font-family: ui-monospace, monospace;
	}

	.bsp-svg {
		display: block;
		width: 100%;
		height: 195px;
	}

	.map-svg {
		cursor: crosshair;
	}

	.visit-strip {
		margin-top: 0.6rem;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.72rem;
	}

	.visit-label {
		font-weight: 700;
		color: #3a352f;
	}

	.visit-chip {
		padding: 0.14rem 0.42rem;
		border: 1px solid #c9c1b2;
		background: #efe7d6;
		color: #1a1917;
		font-family: ui-monospace, monospace;
		font-size: 0.7rem;
	}

	.visit-chip.first {
		background: #67140f;
		border-color: #67140f;
		color: #faf8f3 !important;
		font-weight: 700;
	}

	.portal-chip {
		padding: 0.14rem 0.42rem;
		background: #064e3b;
		color: #a7f3d0 !important;
		font-family: ui-monospace, monospace;
		font-size: 0.68rem;
		font-weight: 700;
	}

	.stride-note {
		margin-left: auto;
		font-family: ui-monospace, monospace;
		font-size: 0.68rem;
		color: #5b554c;
	}
</style>
