<script lang="ts">
	import JesterCompanionViewport from '$lib/components/ai/JesterCompanionViewport.svelte';

	let announcements = $state<string[]>([]);
	let watching = $state<number | null>(null);
	let gpu = $state(false);

	// Browser only: the first read is the baseline, later reads announce newly ticked boxes.
	$effect(() => {
		let version = '';
		let seen: Set<string> | null = null;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout>;
		const poll = async () => {
			try {
				const res = await fetch(`/demos/agentic-errors/openspec-completions?v=${encodeURIComponent(version)}`);
				const body: { version: string; tasks: { change: string; text: string }[] | null } = await res.json();
				if (!stopped && body.tasks) {
					const keys = body.tasks.map((t) => `${t.change}: ${t.text}`);
					const fresh = seen ? keys.filter((k) => !seen!.has(k)) : [];
					seen = new Set(keys);
					version = body.version;
					watching = seen.size;
					if (fresh.length) announcements = [...fresh, ...announcements].slice(0, 5);
				}
			} catch {
				// Server unreachable: try again on the next tick.
			}
			if (!stopped) timer = setTimeout(poll, 10_000);
		};
		void poll();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
</script>

<div class="mb-8 jester-block">
	<!-- A canvas keeps its first context type, so a backend change needs a new one. -->
	{#key gpu}
		<JesterCompanionViewport roam {gpu} stateLabel={announcements.length ? 'Concluded a task' : 'Wandering'} />
	{/key}
	<div role="status" aria-live="polite">
		{#if announcements.length}
			<div class="bubble">
				<strong>Done!</strong>
				{#each announcements as line}
					<p>{line}</p>
				{/each}
				<button type="button" onclick={() => (announcements = [])}>Dismiss</button>
			</div>
		{/if}
	</div>
	<p class="note">
		{watching === null ? 'Reading tasks…' : `Watching tasks.md files (${watching} already ticked).`}
		<button type="button" onclick={() => (announcements = ['Test notification, no task was ticked.'])}>Test bubble</button>
		<button type="button" aria-pressed={gpu} onclick={() => (gpu = !gpu)}>{gpu ? 'Use WebGL' : 'Use WebGPU'}</button>
	</p>
</div>

<style>
	.jester-block {
		position: relative;
		display: block;
		text-transform: none;
	}

	.bubble {
		position: absolute;
		top: 2.75rem;
		left: 50%;
		transform: translateX(-50%);
		z-index: 2;
		width: min(90%, 26rem);
		padding: 0.75rem 1rem;
		border: 2px solid #e0b45a;
		border-radius: 1rem;
		background: #fffaf0;
		color: #1f1b16;
		font-size: 0.875rem;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
		animation: pop 0.25s ease-out;
	}

	/* Tail pointing down toward the jester. */
	.bubble::after {
		content: '';
		position: absolute;
		top: 100%;
		left: 50%;
		margin-left: -10px;
		border: 10px solid transparent;
		border-top-color: #e0b45a;
	}

	.bubble p {
		margin: 0.25rem 0;
	}

	.bubble button,
	.note button {
		border: 1px solid rgba(0, 0, 0, 0.25);
		border-radius: 0.375rem;
		padding: 0.1rem 0.6rem;
		color: #1f1b16;
		background: transparent;
		cursor: pointer;
	}

	.note {
		margin: 0.35rem 0 0;
		color: #1f1b16;
		font-size: 0.875rem;
	}

	@keyframes pop {
		from {
			opacity: 0;
			transform: translateX(-50%) scale(0.85);
		}
	}
</style>
