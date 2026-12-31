<script lang="ts">
	import { isTaauShortcutV1 } from '$lib/webgpu/taau-scene-adapter-v1.js';

	let {
		enabled = $bindable(false),
		unavailableReason = '',
		shortcut = 'u',
		onchange
	}: {
		enabled?: boolean;
		/** Set when TAAU cannot run; shown to the user and disables the button. */
		unavailableReason?: string;
		shortcut?: string;
		onchange?: (enabled: boolean) => void;
	} = $props();

	function toggle() {
		if (unavailableReason) return;
		enabled = !enabled;
		onchange?.(enabled);
	}

	function onkeydown(event: KeyboardEvent) {
		if (!isTaauShortcutV1(event, shortcut)) return;
		event.preventDefault();
		toggle();
	}
</script>

<svelte:window {onkeydown} />

<button
	type="button"
	aria-pressed={enabled && !unavailableReason}
	aria-keyshortcuts={shortcut}
	disabled={!!unavailableReason}
	onclick={toggle}
>
	TAAU upscale: {enabled && !unavailableReason ? 'on' : 'off'} <kbd>{shortcut.toUpperCase()}</kbd>
</button>
{#if unavailableReason}
	<p role="status">{unavailableReason}. Showing the normal WebGL view.</p>
{/if}
