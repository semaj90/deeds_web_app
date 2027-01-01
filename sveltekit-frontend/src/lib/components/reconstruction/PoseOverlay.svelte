<script lang="ts">
	import { humanCoco17PoseSchemaV1 } from '$lib/shared/pose-skeleton-schema-v1.js';
	import type { PosePointV1 } from '$lib/characters/human-pose-anchors-v1.js';

	let { width, height, figures }: { width: number; height: number; figures: PosePointV1[][] } = $props();

	// The figure's left is amber and its right is cyan, so a swapped side is visible at a glance.
	const colour = (name: string) => (name.startsWith('left_') ? '#f5b942' : name.startsWith('right_') ? '#4fd1e0' : '#ffffff');
</script>

<svg class="pose-overlay" viewBox="0 0 {width} {height}" preserveAspectRatio="none" data-testid="pose-overlay" aria-label="COCO-17 keypoints">
	{#each figures as points}
		{#each humanCoco17PoseSchemaV1.bones as [from, to]}
			{@const a = points[from]}
			{@const b = points[to]}
			{#if a && b && a.x !== null && a.y !== null && b.x !== null && b.y !== null}
				<line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colour(b.name)} stroke-width="1.5"
					stroke-dasharray={a.visibility === 'visible' && b.visibility === 'visible' ? undefined : '4 3'} />
			{/if}
		{/each}
		{#each points as point (point.index)}
			{#if point.x !== null && point.y !== null}
				<circle cx={point.x} cy={point.y} r="3.5" stroke={colour(point.name)} stroke-width="1.5"
					fill={point.visibility === 'visible' ? colour(point.name) : 'none'} data-joint={point.name} data-visibility={point.visibility}>
					<title>{point.name} · {point.visibility}{point.estimated ? ' · hand-placed estimate' : ''}</title>
				</circle>
			{/if}
		{/each}
	{/each}
</svg>

<style>
	.pose-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
