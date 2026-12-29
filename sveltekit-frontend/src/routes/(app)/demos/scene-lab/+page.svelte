<script lang="ts">
	import { onMount } from 'svelte';
	import {
		draftFromEnvironmentV1,
		emptySceneDraftV1,
		keywordCollisionsV1,
		planSceneDraftLodV1,
		validateSceneDraftV1,
		SCENE_DRAFT_CATEGORIES_V1,
		SCENE_DRAFT_ITEM_KINDS_V1,
		type SceneDraftV1
	} from '$lib/reconstruction/scene-taxonomy-draft-v1.js';
	import { WORLD_SCENE_ENVIRONMENTS_V1 } from '$lib/reconstruction/world-scene-taxonomy-v1.js';
	import type { TextureFormat128V1 } from '$lib/splat/nes-lod-budget-v1.js';

	type Hit = {
		id: string;
		kind: string;
		label: string;
		summary: string;
		source: string;
		meta: Record<string, any>;
	};

	const STORAGE_KEY = 'scene-lab-draft-v1';
	const KINDS = ['ontology', 'parametric_primitive', 'blueprint', 'authoring_primitive', 'shader'];
	const TIER_COLORS = { NEAR: '#4ade80', MID: '#facc15', FAR: '#fb923c', CULLED: '#6b7280' };
	const RINGS = [15, 45, 120];

	let query = $state('');
	let kind = $state('');
	let source = $state<'static' | 'pg'>('static');
	let hits = $state<Hit[]>([]);
	let total = $state(0);
	let counts = $state<Record<string, number>>({});
	let searchError = $state('');
	let selected = $state<Hit | null>(null);

	let draft = $state<SceneDraftV1>(emptySceneDraftV1());
	let keywordText = $state('');
	let ready = $state(false);
	let copyStatus = $state('');

	let extraCameraMeters = $state(0);
	let textureFormat = $state<TextureFormat128V1>('4bpp');
	let budgetKb = $state(384);

	const errors = $derived(validateSceneDraftV1(draft));
	const collisions = $derived(keywordCollisionsV1(draft.keywords));
	const lod = $derived(
		planSceneDraftLodV1(draft.items, {
			extraCameraMeters,
			textureFormat,
			l2WorkerBudgetBytes: Math.max(1, budgetKb || 1) * 1024
		})
	);
	const json = $derived(JSON.stringify(draft, null, 2));

	$effect(() => {
		const params = new URLSearchParams({ q: query, source, limit: '60' });
		if (kind) params.set('kind', kind);
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			try {
				const res = await fetch(`/api/reconstruction/catalog-search?${params}`, { signal: controller.signal });
				const body = await res.json();
				hits = body.hits ?? [];
				total = body.total ?? 0;
				counts = body.countsByKind ?? {};
				searchError = body.ok ? '' : (body.error ?? 'Search failed.');
			} catch (err) {
				if (!controller.signal.aborted) searchError = err instanceof Error ? err.message : 'Search failed.';
			}
		}, 200);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	onMount(() => {
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
			if (saved && Array.isArray(saved.items) && Array.isArray(saved.keywords)) load({ ...emptySceneDraftV1(), ...saved });
		} catch {
			// A broken saved draft is ignored; the page starts empty.
		}
		ready = true;
	});

	$effect(() => {
		const snapshot = json;
		if (ready) localStorage.setItem(STORAGE_KEY, snapshot);
	});

	function load(next: SceneDraftV1) {
		draft = next;
		keywordText = next.keywords.join(', ');
	}

	function startFrom(event: Event) {
		const select = event.currentTarget as HTMLSelectElement;
		const env = Object.values(WORLD_SCENE_ENVIRONMENTS_V1).find((entry) => entry.id === select.value);
		load(env ? draftFromEnvironmentV1(env) : emptySceneDraftV1());
		select.value = '';
	}

	function setKeywords(text: string) {
		keywordText = text;
		draft.keywords = text.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
	}

	function toggleCategory(category: (typeof SCENE_DRAFT_CATEGORIES_V1)[number]) {
		draft.categories = draft.categories.includes(category)
			? draft.categories.filter((entry) => entry !== category)
			: [...draft.categories, category];
	}

	function placeable(hit: Hit) {
		return (SCENE_DRAFT_ITEM_KINDS_V1 as readonly string[]).includes(hit.kind);
	}

	function addItem(hit: Hit) {
		const existing = draft.items.find((item) => item.ref === hit.id);
		if (existing) {
			existing.count = Math.min(100, existing.count + 1);
			return;
		}
		draft.items.push({
			ref: hit.id,
			kind: hit.kind as SceneDraftV1['items'][number]['kind'],
			label: hit.label,
			distanceMeters: 10,
			count: 1,
			estimatedTris: hit.meta?.estimatedTris ?? hit.meta?.triangleEstimates?.retro ?? null
		});
	}

	function download() {
		const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `${draft.id || 'scene-draft'}.json`;
		link.click();
		URL.revokeObjectURL(url);
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(json);
			copyStatus = 'Copied.';
		} catch {
			copyStatus = 'Copy failed.';
		}
	}

	/** Top-down position: distance sets the radius (square root scale), item order sets the angle. */
	function dot(index: number, distanceMeters: number) {
		const radius = Math.min(1, Math.sqrt(distanceMeters / 160)) * 96;
		const angle = index * 2.399963;
		return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
	}
</script>

<svelte:head><title>Scene Lab</title></svelte:head>

<div class="lab">
	<header>
		<h1>Scene Lab</h1>
		<p>Search the catalog, draft a world scene entry and test its LOD budget. Illustrative blockouts only, not evidence. Nothing is written to a database.</p>
	</header>

	<div class="columns">
		<section aria-labelledby="search-title">
			<h2 id="search-title">Catalog</h2>
			<input type="search" bind:value={query} placeholder="Search concepts, primitives, shaders" aria-label="Search catalog" />
			<label>Source
				<select bind:value={source}>
					<option value="static">Built in</option>
					<option value="pg">PostgreSQL</option>
				</select>
			</label>
			<div class="chips">
				<button type="button" aria-pressed={kind === ''} onclick={() => (kind = '')}>all</button>
				{#each KINDS as entry (entry)}
					<button type="button" aria-pressed={kind === entry} onclick={() => (kind = entry)}>{entry.replace('_', ' ')} {counts[entry] ?? 0}</button>
				{/each}
			</div>
			{#if searchError}<p class="error" role="alert">{searchError}</p>{/if}
			<p class="hint" role="status">Showing {hits.length} of {total}</p>
			<ul class="hits">
				{#each hits as hit (hit.kind + hit.id)}
					<li>
						<button type="button" class="hit" onclick={() => (selected = hit)}>
							<strong>{hit.label}</strong>
							<span class="hint">{hit.kind} · {hit.summary}</span>
						</button>
						{#if placeable(hit)}
							<button type="button" onclick={() => addItem(hit)} aria-label={`Add ${hit.label}`}>Add</button>
						{/if}
						{#if hit.id.startsWith('pa:')}
							<button type="button" onclick={() => (draft.ontologyConceptId = hit.id)}>Use as concept</button>
						{/if}
					</li>
				{/each}
			</ul>
			{#if selected}
				<h3>{selected.id}</h3>
				<pre>{JSON.stringify({ source: selected.source, ...selected.meta }, null, 2)}</pre>
			{/if}
		</section>

		<section aria-labelledby="draft-title">
			<h2 id="draft-title">World scene draft</h2>
			<label>Start from
				<select onchange={startFrom}>
					<option value="">choose…</option>
					<option value="blank">Blank draft</option>
					{#each Object.values(WORLD_SCENE_ENVIRONMENTS_V1) as env (env.id)}
						<option value={env.id}>{env.label}</option>
					{/each}
				</select>
			</label>
			<label>Id <input bind:value={draft.id} /></label>
			<label>Label <input bind:value={draft.label} /></label>
			<label>Environment concept <input bind:value={draft.conceptId} /></label>
			<label>Ontology concept <input bind:value={draft.ontologyConceptId} placeholder="pa:…" /></label>
			<label>Keywords <input value={keywordText} oninput={(event) => setKeywords((event.currentTarget as HTMLInputElement).value)} placeholder="comma separated" /></label>
			<div class="chips" role="group" aria-label="Categories">
				{#each SCENE_DRAFT_CATEGORIES_V1 as category (category)}
					<button type="button" aria-pressed={draft.categories.includes(category)} onclick={() => toggleCategory(category)}>{category.replace('_', ' ')}</button>
				{/each}
			</div>
			<div class="row">
				<label>Sky <input type="color" bind:value={draft.defaultSkyColor} /></label>
				<label>Ground <input type="color" bind:value={draft.defaultGroundColor} /></label>
				<label>Tile
					<select bind:value={draft.tilePreset.pattern}>
						<option value="speckle">speckle</option>
						<option value="brick">brick</option>
					</select>
				</label>
				<label>Seed <input type="number" min="0" bind:value={draft.tilePreset.seed} /></label>
			</div>

			<h3>Items</h3>
			{#if draft.items.length === 0}
				<p class="hint">Add items from the catalog.</p>
			{:else}
				<div class="table-wrap"><table>
					<thead><tr><th>Item</th><th>Metres</th><th>Count</th><th>Tris</th><th></th></tr></thead>
					<tbody>
						{#each draft.items as item, index (item.ref)}
							<tr>
								<td>{item.label}</td>
								<td><input type="number" min="0" max="1000" bind:value={item.distanceMeters} aria-label={`Distance of ${item.label}`} /></td>
								<td><input type="number" min="1" max="100" bind:value={item.count} aria-label={`Count of ${item.label}`} /></td>
								<td>{item.estimatedTris ?? 'unknown'}</td>
								<td><button type="button" onclick={() => draft.items.splice(index, 1)}>Remove</button></td>
							</tr>
						{/each}
					</tbody>
				</table></div>
			{/if}

			{#if errors.length}
				<ul class="error">{#each errors as message (message)}<li>{message}</li>{/each}</ul>
			{:else}
				<p class="ok">Draft is valid.</p>
			{/if}
			{#if collisions.length}
				<p class="warn">Shared keywords: {collisions.map((c) => `${c.keyword} (${c.environmentId})`).join(', ')}</p>
			{/if}
			<div class="row">
				<button type="button" onclick={download} disabled={errors.length > 0}>Download JSON</button>
				<button type="button" onclick={copy} disabled={errors.length > 0}>Copy JSON</button>
				<span class="hint" role="status">{copyStatus}</span>
			</div>
		</section>

		<section aria-labelledby="lod-title">
			<h2 id="lod-title">LOD test</h2>
			<label>Move camera back: {extraCameraMeters} m
				<input type="range" min="0" max="150" bind:value={extraCameraMeters} />
			</label>
			<div class="row">
				<label>Texture
					<select bind:value={textureFormat}>
						<option value="4bpp">4bpp</option>
						<option value="8bpp">8bpp</option>
						<option value="rgba8">rgba8</option>
					</select>
				</label>
				<label>Budget KB <input type="number" min="1" bind:value={budgetKb} /></label>
			</div>

			<svg viewBox="-100 -100 200 200" role="img" aria-label="Top-down view of LOD tiers">
				{#each RINGS as ring (ring)}
					<circle r={Math.sqrt(ring / 160) * 96} fill="none" stroke="currentColor" opacity="0.25" />
				{/each}
				<circle r="3" fill="currentColor" />
				{#each lod.plan.decisions as decision, index (decision.id)}
					{@const point = dot(index, decision.distanceMeters)}
					<circle cx={point.x} cy={point.y} r="2.5" fill={TIER_COLORS[decision.tier]}><title>{decision.id}: {decision.tier}</title></circle>
				{/each}
			</svg>
			<p class="hint">Camera in the middle. Rings at 15, 45 and 120 m. Green near, yellow mid, orange far, grey culled.</p>

			<dl>
				<dt>Instances visible</dt><dd>{lod.plan.totals.objectsVisible} of {lod.plan.totals.objectsIn}</dd>
				<dt>Demoted to fit</dt><dd>{lod.plan.totals.demotedCount}</dd>
				<dt>Tier triangles</dt><dd>{lod.plan.totals.totalTriangles.toLocaleString()}</dd>
				<dt>Memory</dt><dd>{(lod.plan.totals.totalBytesAligned64 / 1024).toFixed(1)} KB of {(lod.plan.totals.l2WorkerBudgetBytes / 1024).toFixed(0)} KB</dd>
			</dl>
			<p class="hint">The planner gives every object the same triangles per tier (1100, 400, 136), not the item's own mesh.</p>
			{#if lod.overNearTriangles.length}
				<p class="warn">Above the near tier's 1100 triangles: {lod.overNearTriangles.map((item) => item.label).join(', ')}</p>
			{/if}
			{#if lod.overSceneObjectCap}<p class="warn">More than 100 objects in the scene.</p>{/if}
			{#if lod.truncatedInstances}<p class="warn">{lod.truncatedInstances} instances were left out of the test.</p>{/if}
		</section>
	</div>
</div>

<style>
	.lab { padding: 1rem; display: flex; flex-direction: column; gap: 1rem; color: #e5e7eb; background: #111827; min-height: 100vh; }
	.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: 1rem; align-items: start; }
	section { background: #1f2937; border-radius: 0.5rem; padding: 0.75rem; display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
	label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.85rem; }
	input, select, button { background: #374151; color: inherit; border: 1px solid #4b5563; border-radius: 0.3rem; padding: 0.3rem 0.5rem; }
	button { cursor: pointer; }
	button:disabled { opacity: 0.5; cursor: default; }
	/* Global button and heading styles are stronger than these scoped rules. */
	button[aria-pressed='true'] { background: #2563eb !important; color: #fff !important; border-color: #60a5fa; }
	.lab :is(h1, h2, h3, dt, dd) { color: #f9fafb !important; }
	header p { color: #cbd5e1 !important; }
	.table-wrap { overflow-x: auto; }
	.chips, .row { display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: end; }
	.hits { list-style: none; margin: 0; padding: 0; max-height: 26rem; overflow: auto; }
	.hits li { display: flex; gap: 0.3rem; align-items: center; margin-bottom: 0.3rem; }
	.hit { flex: 1; display: flex; flex-direction: column; text-align: left; min-width: 0; }
	table { width: 100%; font-size: 0.85rem; }
	td input { width: 4rem; }
	table :is(th, td) { padding: 0.25rem; }
	pre { max-height: 12rem; overflow: auto; font-size: 0.75rem; }
	svg { width: 100%; max-width: 22rem; align-self: center; }
	dl { display: grid; grid-template-columns: auto 1fr; gap: 0.2rem 0.75rem; margin: 0; }
	dd { margin: 0; }
	.hint { color: #cbd5e1 !important; font-size: 0.8rem; }
	.hit .hint { color: #374151 !important; }
	.error, .error li { color: #fca5a5 !important; }
	.warn { color: #fcd34d !important; }
	.ok { color: #86efac !important; }
</style>
