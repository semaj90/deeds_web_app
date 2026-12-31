<script lang="ts">
	import { onMount } from 'svelte';
	import { z } from 'zod';
	import { mediaReviewItemV1Schema, mediaReviewRequestV1Schema, type MediaReviewItemV1 } from '$lib/shared/taskboard-media-review-v1.js';

	let { lane }: { lane: 'image_observation' | 'temporal_observation' } = $props();

	const responseSchema = z.discriminatedUnion('status', [
		z.object({ status: z.literal('VERIFIED'), item: mediaReviewItemV1Schema, error: z.null() }).strict(),
		z.object({ status: z.enum(['ABSTAINED', 'ERROR']), item: z.null(), error: z.string().max(256) }).strict(),
	]);
	let caseId = $state('');
	let evidenceId = $state('');
	let sourceRevision = $state('');
	let eventId = $state('');
	let item = $state<MediaReviewItemV1 | null>(null);
	let busy = $state(false);
	let error = $state('');
	let abstention = $state('');
	let decision = $state('');
	let draft = $state('');
	let correction = $state('');
	let annotation = $state('');
	let correctionKind = $state<'class' | 'box' | 'mask'>('class');
	const boxAxes = ['x', 'y', 'width', 'height'] as const;
	let box = $state<{
		x: number | undefined; y: number | undefined; width: number | undefined; height: number | undefined;
	}>({ x: undefined, y: undefined, width: undefined, height: undefined });
	let controller: AbortController | undefined;
	onMount(() => () => controller?.abort());

	function resetDraft() {
		decision = '';
		draft = '';
		error = '';
	}

	function selectAnnotation(event: Event) {
		resetDraft();
		if (item?.lane !== 'image_observation') return;
		annotation = (event.currentTarget as HTMLSelectElement).value;
		const detection = item.detections.find(({ id }) => id === annotation);
		const mask = item.masks.find(({ id }) => id === annotation);
		correction = detection?.label ?? mask?.label ?? '';
		correctionKind = mask ? 'mask' : 'class';
		if (detection) {
			const [x, y, right, bottom] = detection.bbox;
			box = { x, y, width: right - x, height: bottom - y };
		}
	}

	async function load(event: SubmitEvent) {
		event.preventDefault();
		controller?.abort();
		item = null;
		abstention = '';
		resetDraft();
		annotation = '';
		const parsed = mediaReviewRequestV1Schema.safeParse({
			lane, caseId: caseId.trim().toLowerCase(), evidenceId: evidenceId.trim().toLowerCase(),
			sourceRevision: sourceRevision.trim(), ...(lane === 'temporal_observation' ? { eventId: eventId.trim().toLowerCase() } : {}),
		});
		if (!parsed.success) {
			busy = false;
			error = 'Check the IDs and enter the pinned sha256 source revision.';
			return;
		}
		const request = new AbortController();
		controller = request;
		busy = true;
		try {
			const response = await fetch('/api/admin/atlas/media-review', {
				method: 'POST', headers: { 'content-type': 'application/json' },
				body: JSON.stringify(parsed.data), signal: request.signal,
			});
			const result = responseSchema.parse(await response.json());
			if (request.signal.aborted || controller !== request) return;
			if (result.status === 'ABSTAINED') {
				abstention = result.error;
				return;
			}
			if (result.status === 'ERROR') {
				error = result.error;
				return;
			}
			const current = result.item;
			if (!response.ok || current.lane !== parsed.data.lane || current.caseId !== parsed.data.caseId
				|| current.evidenceId !== parsed.data.evidenceId || current.sourceRevision !== parsed.data.sourceRevision
				|| (current.lane === 'temporal_observation' && parsed.data.lane === 'temporal_observation' && current.eventId !== parsed.data.eventId)) {
				throw new Error('Review response does not match the selected evidence');
			}
			item = current;
			correction = current.lane === 'temporal_observation' ? current.label : '';
		} catch {
			if (!request.signal.aborted && controller === request) error = 'Could not verify the selected evidence.';
		} finally {
			if (controller === request) busy = false;
		}
	}

	function recordDraft(event: SubmitEvent) {
		event.preventDefault();
		error = '';
		draft = '';
		if (!item || !['Confirm', 'Correct', 'Reject'].includes(decision)) return;
		if (item.lane === 'image_observation') {
			const detection = item.detections.find(({ id }) => id === annotation);
			const mask = item.masks.find(({ id }) => id === annotation);
			if (!detection && !mask) return;
			if (decision !== 'Correct') draft = `${decision} · ${detection?.label ?? mask?.label}`;
			else if (correctionKind === 'box' && detection) {
				const { x, y, width, height } = box;
				if (x === undefined || y === undefined || width === undefined || height === undefined
					|| ![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0
					|| width <= 0 || height <= 0 || x + width > item.width || y + height > item.height) {
					error = 'The corrected box must fit inside the original image.';
					return;
				}
				draft = `Correct box · x ${x}, y ${y}, width ${width}, height ${height}`;
			} else if (correctionKind === 'class' && detection && correction.trim()) {
				draft = `Correct class · ${correction.trim()}`;
			} else if (mask) {
				const replacement = item.masks.find(({ id }) => id === correction);
				if (replacement && replacement.id !== mask.id) draft = `Replace mask · ${replacement.label} · ${replacement.sha256}`;
			}
		} else if (decision !== 'Correct' || correction.trim()) {
			draft = `${decision} · ${decision === 'Correct' ? correction.trim() : item.label} · ${item.startMs}–${item.endMs} ms`;
		}
		if (!draft) error = 'Enter a correction before drafting the judgment.';
	}

	function frameUrl(item: Extract<MediaReviewItemV1, { lane: 'temporal_observation' }>, frame: typeof item.frames[number]) {
		const query = new URLSearchParams({ sourceRevision: item.sourceRevision, analysisRevision: item.producerRevision,
			artifactSha256: frame.sha256, timestampMs: String(frame.timestampMs), caseId: item.caseId });
		return `/api/evidence/${item.evidenceId}/video-frame/${frame.frameIndex}?${query}`;
	}

	function maskUrl(item: Extract<MediaReviewItemV1, { lane: 'image_observation' }>, maskId: string) {
		const query = new URLSearchParams({ maskObservation: maskId, sourceRevision: item.sourceRevision,
			analysisRevision: item.producerRevision, observationRevision: item.observationRevision, caseId: item.caseId });
		return `/api/evidence/${item.evidenceId}/multimodal-analysis?${query}`;
	}
</script>

<form onsubmit={load} oninput={() => { item = null; abstention = ''; resetDraft(); }}>
	<label>Case ID<input bind:value={caseId} disabled={busy} required /></label>
	<label>Evidence ID<input bind:value={evidenceId} disabled={busy} required /></label>
	<label>Source revision<input bind:value={sourceRevision} disabled={busy} placeholder="sha256:…" required /></label>
	{#if lane === 'temporal_observation'}
		<label>Video event ID<input bind:value={eventId} disabled={busy} required /></label>
	{/if}
	<button type="submit" disabled={busy}>{busy ? 'Checking evidence…' : 'Verify media evidence'}</button>
</form>
{#if error}<p role="alert">{error}</p>{/if}
{#if abstention}<p role="status">{abstention}</p>{/if}
{#if item}
	<section aria-label="Verified media review">
		<p>Source <code>{item.sourceRevision}</code></p>
		<p>Analysis revision <code>{item.producerRevision}</code> · {item.reviewStatus}</p>
		{#if item.lane === 'image_observation'}
			<p>Image · {item.width} × {item.height} · <code>{item.observationRevision}</code></p>
			<a href={`/api/evidence/${item.evidenceId}/download?${new URLSearchParams({ inline: '1', sourceRevision: item.sourceRevision, caseId: item.caseId })}`}
				target="_blank" rel="noreferrer">Open source image</a>
			<label>Image annotation
				<select value={annotation} onchange={selectAnnotation}>
					<option value="">Choose an annotation</option>
					{#each item.detections as detection (detection.id)}
						<option value={detection.id}>{detection.label} · box {detection.bbox.join(', ')}</option>
					{/each}
					{#each item.masks as mask (mask.id)}
						<option value={mask.id}>{mask.label} · mask</option>
					{/each}
				</select>
			</label>
			{#if item.masks.some(({ id }) => id === annotation)}
				<a href={maskUrl(item, annotation)} target="_blank" rel="noreferrer">Open verified mask</a>
			{/if}
		{:else}
			<p>{item.label} · {item.startMs}–{item.endMs} ms</p>
			<ul>
				{#each item.frames as frame (frame.frameIndex)}
					<li><a href={frameUrl(item, frame)} target="_blank" rel="noreferrer">Frame {frame.frameIndex} · {frame.timestampMs} ms</a></li>
				{/each}
			</ul>
		{/if}
		{#if item.lane === 'temporal_observation' || annotation}
			<form onsubmit={recordDraft} oninput={() => (draft = '')}>
				<label>Decision<select bind:value={decision} required>
					<option value="">Choose a decision</option>
					<option>Confirm</option><option>Correct</option><option>Reject</option>
				</select></label>
				{#if decision === 'Correct'}
					{#if item.lane === 'temporal_observation'}
						<label>Corrected event label<input bind:value={correction} maxlength="256" required /></label>
					{:else if item.detections.some(({ id }) => id === annotation)}
						<label>Correction<select bind:value={correctionKind}><option value="class">Class</option><option value="box">Box</option></select></label>
						{#if correctionKind === 'class'}
							<label>Corrected class<input bind:value={correction} maxlength="256" required /></label>
						{:else}
							{#each boxAxes as axis}
								<label>{axis}<input type="number" min="0" step="any" bind:value={box[axis]} required /></label>
							{/each}
						{/if}
					{:else}
						<label>Replacement mask<select bind:value={correction} required>
							<option value="">Choose a verified mask</option>
							{#each item.masks.filter(({ id }) => id !== annotation) as mask (mask.id)}
								<option value={mask.id}>{mask.label} · {mask.sha256.slice(7, 19)}</option>
							{/each}
						</select></label>
					{/if}
				{/if}
				<button type="submit">Draft judgment</button>
			</form>
		{/if}
		{#if draft}<p role="status">Unsaved review draft · {draft}</p>{/if}
	</section>
{/if}

<style>
	form, section { display: grid; gap: .75rem; }
	form { grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); align-items: end; }
	label { display: grid; gap: .25rem; }
	input, select, button { padding: .45rem; color: #eef2f5; background: #111722; border: 1px solid #546274; border-radius: 4px; }
	a { color: #9bdceb; }
	code { overflow-wrap: anywhere; }
</style>
