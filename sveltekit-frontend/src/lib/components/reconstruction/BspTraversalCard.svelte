<script lang="ts">
	import {
		buildDemoBspTreeV1,
		computeBspTraversalSnapshotV1
	} from '$lib/spatial/bsp-viz-v1.js';

	const demoTree = buildDemoBspTreeV1();

	let viewerX = $state(-3.5);
	let viewerZ = $state(-4.5);
	let order = $state<'frontToBack' | 'backToFront'>('frontToBack');

	const snapshot = $derived(
		computeBspTraversalSnapshotV1(demoTree, [viewerX, viewerZ], order)
	);

	const ZONE_COLORS: Readonly<Record<string, string>> = {
		'zone-1-sw': '#3f5f82',
		'zone-2-se': '#607a49',
		'zone-3-nw': '#7d5f47',
		'zone-4-ne': '#7e6a3a'
	};

	const ZONE_SHORT: Readonly<Record<string, string>> = {
		'zone-1-sw': '1',
		'zone-2-se': '2',
		'zone-3-nw': '3',
		'zone-4-ne': '4'
	};

	const PAD = 14;
	const MAP_SIZE = 200;

	function toMapX(wx: number): number {
		const { minX, maxX } = snapshot.bounds;
		return PAD + ((wx - minX) / Math.max(0.01, maxX - minX)) * (MAP_SIZE - PAD * 2);
	}

	function toMapZ(wz: number): number {
		const { minZ, maxZ } = snapshot.bounds;
		// +Z points up in the 2D XZ plan diagram (NW/NE at top, SW/SE at bottom).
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
		viewerX = Number((minX + ((px - PAD) / span) * (maxX - minX)).toFixed(1));
		viewerZ = Number((maxZ - ((py - PAD) / span) * (maxZ - minZ)).toFixed(1));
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

<div class="bsp-card" aria-label="Interactive BSP Tree front-to-back traversal">
	<div class="bsp-head">
		<div>
			<h3>Doom-Style BSP Traversal (XZ, 64 B / Node)</h3>
			<p class="bsp-sub">
				Click the 2D XZ partition map to move the viewer. Walks <code>bsp-tree-v1.ts</code> nearest-side first.
			</p>
		</div>
		<div class="bsp-controls">
			<button
				type="button"
				class="mode-btn"
				class:active={order === 'frontToBack'}
				onclick={() => (order = 'frontToBack')}
			>
				Front-to-Back
			</button>
			<button
				type="button"
				class="mode-btn"
				class:active={order === 'backToFront'}
				onclick={() => (order = 'backToFront')}
			>
				Back-to-Front
			</button>
			<span class="tier-pill">{snapshot.budget.tier} · {snapshot.budget.packedBytes} B</span>
		</div>
	</div>

	<div class="bsp-grid">
		<!-- Left: 2D XZ convex partition map -->
		<div class="svg-box">
			<div class="svg-label">2D XZ Partition Map (viewer: {viewerX.toFixed(1)}, {viewerZ.toFixed(1)})</div>
			<svg
				viewBox="0 0 200 200"
				class="bsp-svg map-svg"
				role="button"
				tabindex="0"
				aria-label="Click to move BSP viewer coordinate"
				onclick={handleMapClick}
				onkeydown={(e) => {
					if (e.key === 'ArrowRight') viewerX = Math.min(9.5, viewerX + 2);
					if (e.key === 'ArrowLeft') viewerX = Math.max(-9.5, viewerX - 2);
					if (e.key === 'ArrowUp') viewerZ = Math.min(9.5, viewerZ + 2);
					if (e.key === 'ArrowDown') viewerZ = Math.max(-9.5, viewerZ - 2);
				}}
			>
				<rect x="0" y="0" width="200" height="200" fill="#161412" />
				{#each demoTree.items as item (item.id)}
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
							fill={ZONE_COLORS[item.id] ?? '#444'}
							fill-opacity={rank === 1 ? '0.92' : '0.68'}
							stroke={rank === 1 ? '#f59e0b' : '#b7a98f'}
							stroke-width={rank === 1 ? '2.5' : '1'}
						/>
						<text
							x={x + w / 2}
							y={y + h / 2 - 4}
							text-anchor="middle"
							dominant-baseline="central"
							fill="#faf8f3"
							font-size="14"
							font-weight="700"
							font-family="ui-monospace, monospace"
						>
							{ZONE_SHORT[item.id] ?? '?'}
						</text>
						<text
							x={x + w / 2}
							y={y + h / 2 + 12}
							text-anchor="middle"
							fill="#f4e6d8"
							font-size="8.5"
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

				<!-- Viewer marker -->
				<circle
					cx={toMapX(viewerX)}
					cy={toMapZ(viewerZ)}
					r="6.5"
					fill="#67140f"
					stroke="#faf8f3"
					stroke-width="2"
				/>
			</svg>
		</div>

		<!-- Right: Binary Tree SVG highlighting active nearest branch -->
		<div class="svg-box">
			<div class="svg-label">Binary Space Tree (active branch highlighted orange)</div>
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
							x={node.x - 9}
							y={node.y - 6.5}
							width="18"
							height="13"
							rx="2"
							fill={node.itemId ? (ZONE_COLORS[node.itemId] ?? '#444') : '#333'}
							stroke={node.isOnNearestPath ? '#f59e0b' : '#b7a98f'}
							stroke-width={node.isOnNearestPath ? '1.6' : '0.7'}
						/>
						<text
							x={node.x}
							y={node.y}
							text-anchor="middle"
							dominant-baseline="central"
							fill="#faf8f3"
							font-size="4.6"
							font-weight="700"
							font-family="ui-monospace, monospace"
						>
							{node.itemId ? `Z${ZONE_SHORT[node.itemId]} #${node.visitRank}` : '?'}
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
				#{idx + 1} Z{ZONE_SHORT[id] ?? id}
			</span>
		{/each}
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
		font-size: 0.75rem;
		color: #4e4942;
	}

	.bsp-controls {
		display: flex;
		gap: 0.35rem;
		align-items: center;
		flex-wrap: wrap;
	}

	.bsp-card .mode-btn {
		padding: 0.22rem 0.5rem;
		font-size: 0.7rem;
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
		font-size: 0.68rem;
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

	.stride-note {
		margin-left: auto;
		font-family: ui-monospace, monospace;
		font-size: 0.68rem;
		color: #5b554c;
	}
</style>
