<script lang="ts">
	type Props = { caseId: string; evidenceId: string; hasText?: boolean };
	let { caseId, evidenceId, hasText = false }: Props = $props();

	type Result = {
		status: string;
		captureLocationCandidate: { coordinates: { latitude: number; longitude: number } } | null;
		textMentionCandidates: { mention: string; startChar: number; endChar: number }[];
	};
	const MESSAGES: Record<string, string> = {
		NO_CANDIDATES: 'No location was found in this image.',
		SOURCE_HASH_MISMATCH: 'The stored image does not match its recorded hash. No location was read.',
		SOURCE_HASH_MISSING: 'This image has no recorded hash, so its location cannot be checked.',
		UNSUPPORTED_MEDIA: 'Location checks work on images only.',
	};
	let result = $state<Result | null>(null);
	let message = $state('');
	let busy = $state(false);
	const headingId = $props.id();

	async function check() {
		busy = true;
		result = null;
		message = '';
		try {
			const path = `/api/cases/${encodeURIComponent(caseId)}/evidence/${encodeURIComponent(evidenceId)}/location-candidates`;
			const response = await fetch(hasText ? `${path}?text=1` : path);
			const body = (await response.json()) as Result;
			if (response.ok && body.status === 'CANDIDATES') result = body;
			else message = MESSAGES[body.status] ?? 'The location check is unavailable. Try again later.';
		} catch {
			message = 'The location check is unavailable. Try again later.';
		} finally {
			busy = false;
		}
	}
</script>

<section class="mb-4" aria-labelledby={headingId}>
	<h2 id={headingId} class="mb-2 text-sm font-bold">Location clues</h2>
	<button type="button" class="btn-base" onclick={check} disabled={busy}>{busy ? 'Checking…' : 'Check image for a location'}</button>
	<div aria-live="polite" class="mt-2 text-sm">
		{#if message}<p>{message}</p>{/if}
		{#if result}
			<p>Unreviewed. These are clues from the file, not a confirmed crime location.</p>
			<dl>
				{#if result.captureLocationCandidate}
					<dt class="font-bold">GPS stored in the photo</dt>
					<dd>{result.captureLocationCandidate.coordinates.latitude}, {result.captureLocationCandidate.coordinates.longitude}</dd>
				{/if}
				{#if result.textMentionCandidates.length}
					<dt class="font-bold">Places named in the text</dt>
					{#each result.textMentionCandidates as candidate (`${candidate.startChar}-${candidate.endChar}`)}
						<dd>{candidate.mention} (characters {candidate.startChar}–{candidate.endChar})</dd>
					{/each}
				{/if}
			</dl>
		{/if}
	</div>
	<p class="mt-2 text-sm"><strong>Confirmed crime location:</strong> none recorded.</p>
</section>
