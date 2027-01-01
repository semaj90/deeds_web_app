<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { useMachine } from '$lib/utils/xstate-svelte5.svelte.js';
	import { caseLocationMapMachine } from '$lib/investigation/case-location-map-machine-v1';
	import {
		DECISIONS, REPORT_TYPES, inTimeWindow, projectToView, summarizePlaces,
		type ReportType, type ReviewState
	} from '$lib/investigation/case-location-map-v1';

	const caseId = page.params.id ?? '';
	const machine = useMachine(caseLocationMapMachine, { input: { caseId } });
	const send = machine.send;
	// Read through the getter: destructuring `snapshot` would copy the first value and never update.
	const snapshot = $derived(machine.snapshot);

	const COLORS: Record<ReportType, string> = {
		EYEWITNESS_REPORTED: '#b45309', MEDIA_DERIVED: '#1d4ed8', SURVEYED: '#15803d', INFERRED: '#7e22ce'
	};
	const words = (value: string) => value.toLowerCase().replaceAll('_', ' ');

	let hydrated = $state(false);
	let from = $state('');
	let to = $state('');
	let selected = $state('');
	let reason = $state('');
	let form = $state({ evidenceId: '', reportType: 'EYEWITNESS_REPORTED' as ReportType, latitude: '', longitude: '', mention: '', observedAt: '', accuracyM: '' });
	onMount(() => { hydrated = true; });

	const iso = (local: string) => (local ? new Date(local).toISOString() : undefined);
	const window_ = $derived({ from: iso(from), to: iso(to) });
	const data = $derived(snapshot.context.data);
	const shown = $derived(data.observations.filter((o) => inTimeWindow(o.observedAt, window_)));
	const view = $derived(projectToView(shown));
	const places = $derived(summarizePlaces(data.observations, window_));
	const picked = $derived(shown.find((o) => o.id === selected));
	const busy = $derived(!hydrated || !snapshot.matches('ready'));
	const chosen = $derived(data.evidence.find((e) => e.id === form.evidenceId));

	const stateNote = (state: ReviewState, stale: boolean) => (stale ? 'source changed' : words(state));

	function addReport(event: SubmitEvent) {
		event.preventDefault();
		if (!chosen?.sourceRevision) return;
		send({
			type: 'WRITE',
			path: '',
			done: 'Report recorded as unreviewed.',
			body: {
				kind: 'REPORTED_PLACE', evidenceId: chosen.id, sourceRevision: chosen.sourceRevision, reportType: form.reportType,
				latitude: Number(form.latitude), longitude: Number(form.longitude), mention: form.mention,
				observedAt: iso(form.observedAt), accuracyM: form.accuracyM === '' || form.accuracyM === null ? undefined : Number(form.accuracyM)
			}
		});
	}

	function readGps() {
		if (!chosen?.sourceRevision) return;
		send({ type: 'WRITE', path: '', done: 'Photo GPS recorded as unreviewed.', body: { kind: 'EXIF_GPS', evidenceId: chosen.id, sourceRevision: chosen.sourceRevision } });
	}

	function decide(decision: string) {
		if (!picked || !reason.trim()) return;
		send({ type: 'WRITE', path: `/${picked.id}/decisions`, done: 'Decision recorded.', body: { decision, reason } });
	}
</script>

<svelte:head><title>Case location map</title></svelte:head>

<main class="mx-auto max-w-4xl p-4" data-hydrated={hydrated}>
	<h1 class="text-lg font-bold">Case location map</h1>
	<p class="text-sm">
		Where evidence and reports place things. A schematic plot (north up), not a basemap. It does not show where anyone is or will be.
	</p>
	<p class="mt-2 text-sm" aria-live="polite">{snapshot.matches('loading') ? 'Loading…' : snapshot.context.notice}</p>

	<fieldset class="my-3 flex flex-wrap gap-3 text-sm">
		<label>From <input type="datetime-local" bind:value={from} disabled={!hydrated} /></label>
		<label>To <input type="datetime-local" bind:value={to} disabled={!hydrated} /></label>
	</fieldset>

	{#if shown.length}
		<svg viewBox="0 0 400 400" class="w-full max-w-lg border" role="group" aria-label="Schematic plot of case observations">
			{#each shown as item, i (item.id)}
				<circle
					cx={view.points[i].x} cy={view.points[i].y} r={item.id === selected ? 11 : 7}
					fill={item.state === 'CONFIRMED' && !item.stale ? COLORS[item.reportType] : '#fff'}
					stroke={COLORS[item.reportType]} stroke-width="3"
					stroke-dasharray={item.state === 'DISPUTED' || item.stale ? '3 2' : undefined}
					opacity={item.state === 'REJECTED' || item.state === 'WITHDRAWN' ? 0.3 : 1}
					role="button" tabindex="0"
					aria-label={`${words(item.reportType)}, ${stateNote(item.state, item.stale)}: ${item.mention ?? item.evidenceTitle}`}
					onclick={() => (selected = item.id)}
					onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), (selected = item.id))}
				/>
			{/each}
		</svg>
		<p class="text-sm">View is about {Math.round(view.spanMetres)} m across. Filled: confirmed. Hollow: not confirmed. Dashed: disputed or changed source.</p>
		<ul class="text-sm">
			{#each REPORT_TYPES as type (type)}<li style:color={COLORS[type]}>● {words(type)}</li>{/each}
		</ul>
	{:else if data.available}
		<p class="text-sm">No observations{from || to ? ' in this time window' : ' recorded for this case'}.</p>
	{/if}

	{#if picked}
		<section class="my-3 border p-3 text-sm" aria-label="Selected observation">
			<h2 class="font-bold">{picked.mention ?? 'GPS stored in the photo'}</h2>
			<p>{words(picked.reportType)} · {stateNote(picked.state, picked.stale)}</p>
			<p>{picked.latitude}, {picked.longitude}{picked.accuracyM === null ? ' · accuracy not stated' : ` · within ${picked.accuracyM} m`}</p>
			<p>{picked.observedAt ? new Date(picked.observedAt).toLocaleString() : 'Time not recorded'}</p>
			<p>
				Source: <a class="underline" href={`/cases/${caseId}/evidence/${picked.evidenceId}`}>{picked.evidenceTitle}</a>
				{#if picked.startChar !== null}(characters {picked.startChar}–{picked.endChar}){/if}
			</p>
			<label class="mt-2 block">Reason for your decision <input class="w-full" bind:value={reason} maxlength="2000" /></label>
			<div class="mt-2 flex flex-wrap gap-2">
				{#each DECISIONS as decision (decision)}
					<button type="button" class="btn-base" disabled={busy || !reason.trim()} onclick={() => decide(decision)}>{words(decision)}</button>
				{/each}
			</div>
		</section>
	{/if}

	<h2 class="mt-4 font-bold">Confirmed places</h2>
	{#if places.length}
		<ul class="text-sm">
			{#each places as place (place.observationIds[0])}
				<li>
					<button type="button" class="underline" onclick={() => (selected = place.observationIds[0])}>
						{place.latitude.toFixed(5)}, {place.longitude.toFixed(5)}
					</button>
					— {place.count} observation{place.count === 1 ? '' : 's'} from {place.distinctSources} source{place.distinctSources === 1 ? '' : 's'}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="text-sm">None yet. Only confirmed observations are counted.</p>
	{/if}

	<h2 class="mt-4 font-bold">Add an observation</h2>
	<form class="flex flex-col gap-2 text-sm" onsubmit={addReport}>
		<label>Evidence
			<select bind:value={form.evidenceId} required disabled={!hydrated}>
				<option value="">Choose…</option>
				{#each data.evidence as item (item.id)}
					<option value={item.id} disabled={!item.sourceRevision}>{item.title}{item.sourceRevision ? '' : ' (no recorded hash)'}</option>
				{/each}
			</select>
		</label>
		{#if chosen?.isImage}
			<button type="button" class="btn-base self-start" disabled={busy} onclick={readGps}>Record GPS stored in this photo</button>
		{/if}
		<label>Report type
			<select bind:value={form.reportType} disabled={!hydrated}>
				{#each REPORT_TYPES as type (type)}<option value={type}>{words(type)}</option>{/each}
			</select>
		</label>
		<label>Place as described <input bind:value={form.mention} required maxlength="500" /></label>
		<label>Latitude <input type="number" step="any" min="-90" max="90" bind:value={form.latitude} required /></label>
		<label>Longitude <input type="number" step="any" min="-180" max="180" bind:value={form.longitude} required /></label>
		<label>Time it describes <input type="datetime-local" bind:value={form.observedAt} required /></label>
		<label>Accuracy in metres (optional) <input type="number" min="0" max="100000" bind:value={form.accuracyM} /></label>
		<button type="submit" class="btn-base self-start" disabled={busy}>Record observation</button>
	</form>
</main>
