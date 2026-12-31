<script lang="ts">
	import type { SceneObjectEntry } from './CrimeSceneViewer3D.svelte';

	interface Props {
		objects: readonly SceneObjectEntry[];
		selectedKey?: string | null;
		onSelect: (key: string) => void;
		addLabel?: string | null;
		onAdd?: () => void;
	}

	let { objects, selectedKey = null, onSelect, addLabel = null, onAdd }: Props = $props();

	const KIND_LABEL: Record<SceneObjectEntry['kind'], string> = {
		evidence: 'Evidence',
		marker: 'Marker tent',
		actor: 'Figure',
		'case-marker': 'Saved marker',
		model: 'Added model'
	};
</script>

<details class="scene-object-list">
	<summary>Objects ({objects.length})</summary>
	{#if objects.length === 0}
		<p>No selectable objects in this scene.</p>
	{:else}
		<ul>
			{#each objects as object (object.key)}
				<li>
					<button type="button" aria-pressed={object.key === selectedKey} onclick={() => onSelect(object.key)}>
						<span>{object.label}</span>
						<small>{KIND_LABEL[object.kind]}</small>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if addLabel && onAdd}
		<button type="button" class="add" onclick={onAdd}>{addLabel}</button>
	{/if}
</details>

<style>
	.scene-object-list {
		position: absolute;
		/* Lower right: the layer panels and the orbit dock use the left side. */
		right: 0.75rem;
		bottom: 0.75rem;
		z-index: 20;
		max-width: 16rem;
		padding: 0.5rem 0.75rem;
		background: var(--dossier-bg-card, #faf6f0);
		color: var(--dossier-text-main, #141312);
		border-radius: 6px;
		font-size: 0.8rem;
	}
	summary { cursor: pointer; }
	p { margin: 0.35rem 0 0; }
	ul { list-style: none; margin: 0.35rem 0 0; padding: 0; max-height: 12rem; overflow-y: auto; }
	button {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		width: 100%;
		padding: 0.25rem 0.4rem;
		background: none;
		border: 1px solid transparent;
		border-radius: 4px;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	button:hover { border-color: currentColor; }
	button[aria-pressed='true'] { border-color: var(--color-accent, #c99b4a); font-weight: 600; }
	small { opacity: 0.7; white-space: nowrap; }
	button.add { margin-top: 0.4rem; justify-content: center; border-color: currentColor; }
</style>
