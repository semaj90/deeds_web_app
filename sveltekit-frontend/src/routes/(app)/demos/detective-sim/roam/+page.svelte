<script lang="ts">
	// Fictional characters on an invented map. Nothing here describes a real person or place.
	import { onMount } from 'svelte';
	import { fromPromise } from 'xstate';
	import { useMachine } from '$lib/utils/xstate-svelte5.svelte.js';
	import {
		fictionalRoamGraphV1 as graph,
		replayFictionalRoamV1,
		type FictionalRoamRunV1
	} from '$lib/investigation/fictional-roam-game-v1.js';
	import { fictionalRoamMachineV1, type RoamHistoryV1 } from '$lib/investigation/fictional-roam-machine-v1.js';

	const ENDPOINT = '/api/demos/fictional-sim/runs';
	async function request<T>(init?: RequestInit): Promise<T> {
		const response = await fetch(ENDPOINT, init);
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return response.json();
	}
	const machine = useMachine(
		fictionalRoamMachineV1.provide({
			actors: {
				history: fromPromise<RoamHistoryV1>(() => request()),
				save: fromPromise<{ created: boolean }, FictionalRoamRunV1>(({ input }) =>
					request({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
				)
			}
		})
	);

	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
	});

	const ctx = $derived(machine.snapshot.context);
	const game = $derived(replayFictionalRoamV1({ seed: ctx.seed, actions: ctx.actions }));
	const saving = $derived(machine.snapshot.matches('saving'));
	const over = $derived(game.caught || ctx.actions.length >= 200);
	const name = (id: string) => graph.nodes.find((n) => n.id === id)?.name ?? id;
	const percent = (x: number) => `${Math.round(x * 100)}%`;
	// Local map projection for the invented coordinates (equirectangular, north up).
	const point = (c: readonly number[]) => ({ x: 40 + c[0]! * 6400, y: 400 - c[1]! * 6400 });
	const xy = (id: string) => point(graph.nodes.find((n) => n.id === id)!.coordinates);

	function exportRun() {
		const blob = new Blob(
			[JSON.stringify({ schema: 'atlas.fictional-roam-export.v1', worldSha256: game.worldSha256, seed: ctx.seed, actions: ctx.actions }, null, 2)],
			{ type: 'application/json' }
		);
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = `roam-seed-${ctx.seed}-turn-${game.turn}.json`;
		link.click();
		URL.revokeObjectURL(url);
	}
</script>

<main class="mx-auto max-w-5xl p-4 text-sm" data-testid="roam" data-hydrated={hydrated}>
	<h1 class="text-xl font-semibold">Roaming detective: find the wandering jester</h1>
	<p>A made-up character on an invented map. Wait for a witness, or search a place. The jester moves every turn.</p>

	<div class="mt-3 grid gap-4 lg:grid-cols-[1fr_18rem]">
		<svg viewBox="-20 0 460 420" class="w-full rounded border border-solid border-gray-400 bg-emerald-50 text-black" role="group" aria-label="Invented island map">
			{#each graph.edges as edge (edge.id)}
				<line x1={xy(edge.from).x} y1={xy(edge.from).y} x2={xy(edge.to).x} y2={xy(edge.to).y} stroke="#8a7a55" stroke-width={4 / edge.cost + 1} />
			{/each}
			{#each graph.nodes as node (node.id)}
				{@const p = point(node.coordinates)}
				<circle cx={p.x} cy={p.y} r={10 + (game.belief[node.id] ?? 0) * 26} fill="#c2410c" fill-opacity={0.2 + (game.belief[node.id] ?? 0) * 0.8} stroke="#431407" />
				<text x={p.x} y={p.y - 30} text-anchor="middle" font-size="13" fill="currentColor">{node.name} {percent(game.belief[node.id] ?? 0)}</text>
			{/each}
		</svg>

		<section class="flex flex-col gap-2">
			<p class="m-0 font-semibold" aria-live="polite" data-testid="status">
				{game.caught ? `Found on turn ${game.turn}!` : `Turn ${game.turn}. Try ${name(game.suggestedSearch)} next.`}
			</p>
			<div class="flex flex-wrap gap-1">
				<button type="button" class="cursor-pointer rounded px-2 py-1" disabled={!hydrated || over} onclick={() => machine.send({ type: 'MOVE', action: { type: 'wait' } })}>Wait for a witness</button>
				{#each graph.nodes as node (node.id)}
					<button type="button" class="cursor-pointer rounded px-2 py-1" disabled={!hydrated || over} onclick={() => machine.send({ type: 'MOVE', action: { type: 'search', nodeId: node.id } })}>Search {node.name}</button>
				{/each}
			</div>
			<div class="flex flex-wrap gap-1">
				<button type="button" class="cursor-pointer rounded px-2 py-1" disabled={!hydrated || saving || game.turn === 0} onclick={() => machine.send({ type: 'SAVE' })}>{saving ? 'Saving…' : 'Save run'}</button>
				<button type="button" class="cursor-pointer rounded px-2 py-1" disabled={!hydrated || game.turn === 0} onclick={exportRun}>Export JSON</button>
				<button type="button" class="cursor-pointer rounded px-2 py-1" disabled={!hydrated} onclick={() => machine.send({ type: 'RESET' })}>New game</button>
			</div>
			<p class="m-0" role="status" data-testid="notice">{ctx.notice}</p>

			<h2 class="m-0 text-base font-semibold">Reports</h2>
			<ol class="m-0 max-h-40 overflow-auto pl-5" data-testid="reports">
				{#each game.reports as report (report.turn)}
					<li value={report.turn} style="color:#1a1917">
						{report.kind === 'sighting' ? `A witness says: ${name(report.nodeId)}` : report.kind === 'caught' ? `You found them at ${name(report.nodeId)}` : `Nobody at ${name(report.nodeId)}`}
					</li>
				{/each}
			</ol>

			<h2 class="m-0 text-base font-semibold">Saved runs</h2>
			{#if !ctx.available}<p class="m-0">Saved runs are unavailable.</p>{/if}
			<ul class="m-0 list-none p-0" data-testid="saved">
				{#each ctx.runs as run (run.id)}
					<li><button type="button" class="cursor-pointer rounded px-2 py-1" disabled={!hydrated} onclick={() => machine.send({ type: 'LOAD', run })}>Seed {run.seed}, {run.turns} turn{run.turns === 1 ? "" : "s"}{run.caught ? ', found' : ''}</button></li>
				{/each}
			</ul>
			{#if ctx.playersToday !== null}<p class="m-0 text-xs">About {ctx.playersToday} player(s) saved a run today.</p>{/if}
		</section>
	</div>
</main>
