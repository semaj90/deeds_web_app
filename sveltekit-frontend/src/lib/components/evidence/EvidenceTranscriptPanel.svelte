<!-- EvidenceTranscriptPanel.svelte — YouTube-Style Interactive Video Transcript Panel -->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import Icon from '$lib/components/ui/Icon.svelte';

	interface TranscriptSegment {
		id: string;
		startMs: number;
		endMs: number;
		text: string;
		words?: Array<{ startMs: number; endMs: number; text: string }>;
		modelText?: string | null;
		speakerId?: string | null;
		confidence?: number;
		model?: string | null;
		sourceRevision?: string;
		analysisRevision?: string | null;
		reviewStatus?: 'approved' | 'unreviewed_proposal' | 'rejected';
	}

	interface TranscriptJobProgress {
		step: string;
		progress: number;
		message: string;
		createdAt: string;
		updatedAt: string;
	}

	interface Props {
		evidenceId: string;
		caseId?: string;
		videoTitle?: string;
		currentTimeMs?: number;
		initialOpen?: boolean;
		onSeek?: (timestampMs: number) => void;
		onSegmentReviewed?: (segmentId: string, status: 'approved' | 'rejected') => void;
	}

	let {
		evidenceId,
		caseId,
		videoTitle = 'Evidence Video',
		currentTimeMs = 0,
		initialOpen = false,
		onSeek,
		onSegmentReviewed
	}: Props = $props();

	// Component State
	let isOpen = $state(false);
	let segments = $state<TranscriptSegment[]>([]);
	let sourceRevision = $state<string | null>(null);
	let analysisRevision = $state<string | null>(null);
	let jobProgress = $state<TranscriptJobProgress | null>(null);
	let elapsedNow = $state(Date.now());
	let isLoading = $state(false);
	let status = $state<'completed' | 'no_audio' | 'processing' | 'failed' | 'empty' | 'unavailable' | 'idle'>('idle');
	let reviewEnabled = $state(false);
	let editingSegmentId = $state<string | null>(null);
	let correctionDraft = $state('');
	let isSavingCorrection = $state(false);
	let reviewError = $state<string | null>(null);
	let searchQuery = $state('');
	let selectedSpeaker = $state<string>('all');
	type ReadingFontKey = 'georgia' | 'century-schoolbook' | 'garamond' | 'cambria' | 'calibri';
	const READING_FONTS: Record<ReadingFontKey, { label: string; family: string; size: string; lineHeight: string }> = {
		georgia: { label: 'Georgia', family: "Georgia, 'Century Schoolbook', Cambria, serif", size: '0.96rem', lineHeight: '1.65' },
		'century-schoolbook': { label: 'Century Schoolbook', family: "'Century Schoolbook', Georgia, Cambria, serif", size: '0.95rem', lineHeight: '1.68' },
		garamond: { label: 'Garamond', family: "Garamond, 'EB Garamond', Georgia, serif", size: '1.05rem', lineHeight: '1.7' },
		cambria: { label: 'Cambria', family: "Cambria, Georgia, serif", size: '0.95rem', lineHeight: '1.62' },
		calibri: { label: 'Calibri', family: "Calibri, 'Segoe UI', system-ui, sans-serif", size: '0.93rem', lineHeight: '1.58' },
	};
	let readingFont = $state<ReadingFontKey>('georgia');
	const activeReadingFont = $derived(READING_FONTS[readingFont]);
	let autoScrollEnabled = $state(true);
	let isUserScrolling = $state(false);
	let userScrollTimer: ReturnType<typeof setTimeout> | null = null;
	let scrollContainer = $state<HTMLDivElement | null>(null);
	let activeCueElement = $state<HTMLDivElement | null>(null);
	let transcriptPollTimer: ReturnType<typeof setTimeout> | null = null;
	let transcriptPollCount = 0;
	let elapsedTimer: ReturnType<typeof setInterval> | null = null;
	const transcriptPollLimit = 50;

	function stopTranscriptPolling() {
		if (transcriptPollTimer) clearTimeout(transcriptPollTimer);
		transcriptPollTimer = null;
		transcriptPollCount = 0;
	}

	function syncElapsedTimer() {
		if (status === 'processing' && !elapsedTimer) {
			elapsedTimer = setInterval(() => (elapsedNow = Date.now()), 1000);
		} else if (status !== 'processing' && elapsedTimer) {
			clearInterval(elapsedTimer);
			elapsedTimer = null;
		}
	}

	const elapsedSeconds = $derived.by(() => {
		const started = jobProgress?.createdAt ? Date.parse(jobProgress.createdAt) : Number.NaN;
		return Number.isFinite(started) ? Math.max(0, Math.floor((elapsedNow - started) / 1000)) : null;
	});

	function formatElapsed(seconds: number): string {
		const minutes = Math.floor(seconds / 60);
		const remainder = seconds % 60;
		return minutes > 0 ? `${minutes}m ${String(remainder).padStart(2, '0')}s` : `${remainder}s`;
	}

	function scheduleTranscriptPoll() {
		if (!isOpen || status !== 'processing' || transcriptPollTimer || transcriptPollCount >= transcriptPollLimit) return;
		const delayMs = transcriptPollCount < 3 ? 2000 : transcriptPollCount < 8 ? 5000 : 15000;
		transcriptPollTimer = setTimeout(() => {
			transcriptPollTimer = null;
			transcriptPollCount += 1;
			void loadTranscript();
		}, delayMs);
	}

	// Fetch transcript segments from API
	async function loadTranscript() {
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evidenceId)) {
			stopTranscriptPolling();
			status = 'unavailable';
			segments = [];
			return;
		}
		isLoading = true;
		try {
			const res = await fetch(`/api/evidence/${encodeURIComponent(evidenceId)}/transcript`);
			if (!res.ok) {
				if (res.status === 404) status = 'empty';
				else status = 'failed';
				return;
			}
			const data = await res.json();
			if (data.ok) {
				segments = data.segments || [];
				jobProgress = data.jobProgress && typeof data.jobProgress === 'object' ? data.jobProgress : null;
				sourceRevision = typeof data.sourceRevision === 'string' ? data.sourceRevision : null;
				analysisRevision = typeof data.analysisRevision === 'string' ? data.analysisRevision : null;
				reviewEnabled = data.reviewEnabled === true;
				status = data.status || (segments.length > 0 ? 'completed' : 'empty');
			} else {
				status = 'failed';
			}
		} catch {
			status = 'failed';
		} finally {
			isLoading = false;
			if (status === 'processing') scheduleTranscriptPoll();
			else stopTranscriptPolling();
			syncElapsedTimer();
		}
	}

	onMount(() => {
		if (initialOpen) {
			isOpen = true;
			void loadTranscript();
		} else if (isOpen) {
			void loadTranscript();
		}
	});

	function toggleOpen() {
		isOpen = !isOpen;
		if (!isOpen) stopTranscriptPolling();
		if (isOpen && segments.length === 0 && (status === 'idle' || status === 'processing')) {
			transcriptPollCount = 0;
			void loadTranscript();
		}
	}

	onDestroy(() => {
		stopTranscriptPolling();
		if (elapsedTimer) clearInterval(elapsedTimer);
	});

	// Distinct speakers for filtering
	const availableSpeakers = $derived(
		Array.from(
			new Set(
				segments
					.map((s) => s.speakerId)
					.filter((sp): sp is string => typeof sp === 'string' && sp.trim().length > 0)
			)
		)
	);

	// Filtered segments matching search & speaker
	const filteredSegments = $derived(
		segments.filter((s) => {
			if (selectedSpeaker !== 'all' && s.speakerId !== selectedSpeaker) return false;
			if (searchQuery.trim().length > 0 && !s.text.toLowerCase().includes(searchQuery.toLowerCase())) {
				return false;
			}
			return true;
		})
	);

	// Currently active segment based on video playback currentTimeMs
	const activeSegmentId = $derived.by(() => {
		if (typeof currentTimeMs !== 'number' || currentTimeMs < 0) return null;
		const match = segments.find((s) => currentTimeMs >= s.startMs && currentTimeMs < s.endMs);
		return match ? match.id : null;
	});

	// Auto-scroll to active cue without disrupting manual scrolling
	$effect(() => {
		if (!autoScrollEnabled || isUserScrolling || !activeSegmentId || !scrollContainer) return;
		void tick().then(() => {
			const el = scrollContainer?.querySelector(`[data-segment-id="${activeSegmentId}"]`) as HTMLElement;
			if (el && typeof el.scrollIntoView === 'function') {
				el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
			}
		});
	});

	function handleScroll() {
		isUserScrolling = true;
		if (userScrollTimer) clearTimeout(userScrollTimer);
		userScrollTimer = setTimeout(() => {
			isUserScrolling = false;
		}, 2500);
	}

	function handleCueClick(startMs: number) {
		onSeek?.(startMs);
	}

	function formatTime(ms: number): string {
		const totalSecs = Math.max(0, Math.floor(ms / 1000));
		const m = Math.floor(totalSecs / 60);
		const s = totalSecs % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	}

	async function reviewSegment(segmentId: string, newStatus: 'approved' | 'rejected') {
		reviewError = null;
		try {
			const res = await fetch(`/api/evidence/${evidenceId}/transcript`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ segmentId, reviewStatus: newStatus })
			});
			if (res.ok) {
				segments = segments.map((s) => (s.id === segmentId ? { ...s, reviewStatus: newStatus } : s));
				onSegmentReviewed?.(segmentId, newStatus);
			} else {
				reviewError = 'Could not save this review. Reload the transcript and try again.';
			}
		} catch (err) {
			console.error('Failed to review segment:', err);
			reviewError = 'Could not save this review. Check the connection and try again.';
		}
	}

	function beginCorrection(cue: TranscriptSegment) {
		reviewError = null;
		editingSegmentId = cue.id;
		correctionDraft = cue.text;
	}

	async function saveCorrection(cue: TranscriptSegment) {
		const correctedText = correctionDraft.trim();
		if (!correctedText || correctedText.length > 10_000) {
			reviewError = 'Enter a correction between 1 and 10,000 characters.';
			return;
		}
		isSavingCorrection = true;
		reviewError = null;
		try {
			const res = await fetch(`/api/evidence/${evidenceId}/transcript`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ segmentId: cue.id, reviewStatus: 'approved', correctedText }),
			});
			if (!res.ok) throw new Error('Transcript correction was rejected');
			segments = segments.map((segment) => segment.id === cue.id
				? { ...segment, modelText: segment.modelText ?? segment.text, text: correctedText, reviewStatus: 'approved' }
				: segment);
			editingSegmentId = null;
			onSegmentReviewed?.(cue.id, 'approved');
		} catch (err) {
			console.error('Failed to correct transcript segment:', err);
			reviewError = 'Could not save this correction. Check the connection and try again.';
		} finally {
			isSavingCorrection = false;
		}
	}

	function handleExport(format: 'vtt' | 'srt' | 'txt' | 'json') {
		if (status === 'unavailable') return;
		window.open(`/api/evidence/${encodeURIComponent(evidenceId)}/transcript?export=${format}`, '_blank');
	}
</script>

<div class="evidence-transcript-wrapper" role="region" aria-label="Evidence Video Transcript">
	<!-- Top Bar Toggle Header -->
	<div class="transcript-header-bar">
		<button
			type="button"
			class="btn-transcript-toggle"
			onclick={toggleOpen}
			aria-expanded={isOpen}
			aria-controls="transcript-panel-body"
		>
			<span class="toggle-icon">{isOpen ? '▼' : '▶'}</span>
			<span class="toggle-title">Transcript ({segments.length})</span>
			{#if status === 'no_audio'}
				<span class="badge-status status-no-audio">Silent Video · No Audio</span>
			{:else if status === 'unavailable'}
				<span class="badge-status">Preview only</span>
			{:else if status === 'processing'}
				<span class="badge-status status-processing">Transcribing…</span>
			{:else if status === 'failed'}
				<span class="badge-status status-failed">Transcription Failed</span>
			{:else if segments.length > 0}
				<span class="badge-status status-ready">Synchronized</span>
			{/if}
		</button>
		{#if isOpen && sourceRevision}
			<p class="transcript-provenance" data-testid="transcript-provenance">
				Source {sourceRevision}{analysisRevision ? ` · Analysis ${analysisRevision}` : ''}
			</p>
		{/if}

		{#if isOpen && segments.length > 0}
			<div class="header-export-actions">
				<label class="autoscroll-toggle">
					<input type="checkbox" bind:checked={autoScrollEnabled} />
					<span>Auto-scroll</span>
				</label>
				{#if status !== 'unavailable'}
				<div class="export-dropdown-group">
					<span class="export-label">Export:</span>
					<button type="button" class="btn-export-pill" onclick={() => handleExport('vtt')}>VTT</button>
					<button type="button" class="btn-export-pill" onclick={() => handleExport('srt')}>SRT</button>
					<button type="button" class="btn-export-pill" onclick={() => handleExport('txt')}>TXT</button>
					<button type="button" class="btn-export-pill" onclick={() => handleExport('json')}>JSON</button>
				</div>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Expandable Transcript Content Body -->
	{#if isOpen}
		<div id="transcript-panel-body" class="transcript-panel-body">
			{#if status === 'unavailable'}
				<div class="empty-transcript-state">
					<span class="state-icon">ℹ️</span>
					<p class="state-msg">Transcript is available after this exhibit is saved to the case. This local preview has no persisted evidence ID.</p>
				</div>
			{:else if status === 'no_audio'}
				<div class="empty-transcript-state">
					<span class="state-icon">🔇</span>
					<p class="state-msg">No audio stream detected. This file is a silent video recording.</p>
				</div>
			{:else if status === 'processing'}
				<div class="empty-transcript-state">
					<span class="state-icon spin">⏳</span>
					<p class="state-msg">{jobProgress?.message || 'Video analysis is in progress.'}</p>
					{#if jobProgress}
						<div class="transcript-progress" role="group" aria-label="Video analysis progress">
							<div class="transcript-progress-label"><span>{jobProgress.step.replaceAll('-', ' ')}</span><span>{Math.max(0, Math.min(100, Math.round(jobProgress.progress)))}%</span></div>
							<progress max="100" value={Math.max(0, Math.min(100, jobProgress.progress))} aria-label="Video analysis progress"></progress>
							<p>{#if elapsedSeconds !== null}Elapsed {formatElapsed(elapsedSeconds)} · ETA unavailable during this stage{:else}Elapsed time unavailable · ETA unavailable{/if}</p>
						</div>
					{:else}
						<p class="state-msg">Refreshing analysis status automatically.</p>
					{/if}
				</div>
			{:else if status === 'failed'}
				<div class="empty-transcript-state error">
					<span class="state-icon">⚠️</span>
					<p class="state-msg">Transcription failed. The original evidence video is safely retained.</p>
					<button type="button" class="btn-retry" onclick={loadTranscript}>Retry Transcript Load</button>
				</div>
			{:else if isLoading}
				<div class="empty-transcript-state">
					<p class="state-msg">Loading transcript cues…</p>
				</div>
			{:else if segments.length === 0}
				<div class="empty-transcript-state">
					<span class="state-icon">📝</span>
					<p class="state-msg">No transcript segments available for this video yet.</p>
				</div>
			{:else}
				<!-- Search and Filter Toolbar -->
				<div class="transcript-filter-bar">
					<div class="search-box">
						<span class="search-icon">🔍</span>
						<input
							type="search"
							placeholder="Search transcript text…"
							bind:value={searchQuery}
							aria-label="Search transcript"
						/>
						{#if searchQuery}
							<button type="button" class="btn-clear-search" onclick={() => (searchQuery = '')}>✕</button>
						{/if}
					</div>

					{#if availableSpeakers.length > 0}
						<div class="speaker-filter-box">
							<label for="speaker-select" class="filter-lbl">Speaker:</label>
							<select id="speaker-select" bind:value={selectedSpeaker}>
								<option value="all">All Speakers ({segments.length})</option>
								{#each availableSpeakers as spk}
									<option value={spk}>{spk}</option>
								{/each}
							</select>
						</div>
					{/if}
					<div class="speaker-filter-box">
						<label for="transcript-font-select" class="filter-lbl">Font:</label>
						<select id="transcript-font-select" bind:value={readingFont} aria-label="Reading font">
							{#each Object.entries(READING_FONTS) as [key, font]}
								<option value={key}>{font.label}</option>
							{/each}
						</select>
					</div>
				</div>
				{#if reviewError}
					<p class="review-error" role="alert">{reviewError}</p>
				{/if}

				<!-- Scrollable Transcript Cues -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex: keyboard scrolling is intentional for the cue list -->
				<div
					bind:this={scrollContainer}
					onscroll={handleScroll}
					class="transcript-cue-list"
					style="--transcript-reading-font: {activeReadingFont.family}; --transcript-reading-size: {activeReadingFont.size}; --transcript-reading-lh: {activeReadingFont.lineHeight};"
					tabindex="0"
					role="region"
					aria-label="Transcript Cues"
				>
					{#if filteredSegments.length === 0}
						<div class="no-matches-msg">No transcript cues match "{searchQuery}"</div>
					{:else}
						{#each filteredSegments as cue (cue.id)}
							{@const isActive = cue.id === activeSegmentId}
							<div
								data-segment-id={cue.id}
								class="transcript-cue-card"
								class:active={isActive}
								class:unreviewed={cue.reviewStatus === 'unreviewed_proposal'}
								role="article"
								aria-current={isActive ? 'true' : undefined}
							>
								<!-- Cue Header / Timestamp Button -->
								<div class="cue-left-col">
									<button
										type="button"
										class="cue-timestamp-btn"
										class:active={isActive}
										onclick={() => handleCueClick(cue.startMs)}
										title={`Seek video to ${formatTime(cue.startMs)}`}
										aria-label={`Seek to ${formatTime(cue.startMs)}`}
									>
										{formatTime(cue.startMs)}
									</button>
								</div>

								<!-- Cue Content -->
								<div class="cue-body-col">
									<div class="cue-meta-line">
										{#if cue.speakerId}
											<span class="speaker-badge">{cue.speakerId}</span>
										{/if}
										{#if cue.reviewStatus === 'unreviewed_proposal'}
											<span class="unreviewed-pill" title="Model generated transcript cue — awaiting verification">
												Unreviewed
											</span>
										{:else if cue.reviewStatus === 'rejected'}
											<span class="unreviewed-pill" title="A reviewer rejected this cue">Rejected</span>
										{:else if cue.reviewStatus === 'approved'}
											<span class="approved-pill">✓ Verified</span>
										{/if}
										{#if cue.confidence}
											<span class="confidence-tag">{Math.round(cue.confidence * 100)}%</span>
										{/if}
									</div>
									{#if editingSegmentId === cue.id}
										<textarea aria-label={`Correct transcript at ${formatTime(cue.startMs)}`} bind:value={correctionDraft} maxlength="10000"></textarea>
										{#if cue.modelText}
											<small class="model-transcript-text">Original model text: {cue.modelText}</small>
										{/if}
										<div class="cue-actions-col">
											<button type="button" class="btn-verify-cue" disabled={isSavingCorrection} onclick={() => saveCorrection(cue)}>{isSavingCorrection ? 'Saving…' : 'Save correction'}</button>
											<button type="button" class="btn-cancel-correction" disabled={isSavingCorrection} onclick={() => (editingSegmentId = null)}>Cancel</button>
										</div>
									{:else}
										<button
											type="button"
											class="cue-text-btn"
											onclick={() => handleCueClick(cue.startMs)}
											title={`Seek to ${formatTime(cue.startMs)}`}
										>
											{cue.text}
										</button>
						{#if cue.words?.length}
							<div class="word-timing-row" aria-label="Word-level transcript timings">
								{#each cue.words as word, wordIndex (`${word.startMs}-${wordIndex}`)}
									<button type="button" class="word-timing-btn" onclick={() => handleCueClick(word.startMs)} title={`Seek to ${formatTime(word.startMs)}–${formatTime(word.endMs)}`} aria-label={`Seek to ${formatTime(word.startMs)}: ${word.text}`}>
										<time>{formatTime(word.startMs)}</time> {word.text}
									</button>
								{/each}
							</div>
						{/if}
										{#if cue.modelText}
											<small class="model-transcript-text">Corrected from: {cue.modelText}</small>
										{/if}
									{/if}
								</div>

								<!-- Verification Action -->
								{#if reviewEnabled && editingSegmentId !== cue.id}
									<div class="cue-actions-col">
										<button type="button" class="btn-correct-cue" title="Correct transcript cue" onclick={() => beginCorrection(cue)}>Edit</button>
										{#if cue.reviewStatus === 'unreviewed_proposal'}
										<button
											type="button"
											class="btn-verify-cue"
											title="Verify transcript cue"
											onclick={() => reviewSegment(cue.id, 'approved')}
										>
											Approve
										</button>
										{/if}
									</div>
								{/if}
							</div>
						{/each}
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.evidence-transcript-wrapper {
		width: 100%;
		max-width: 100%;
		min-width: 0;
		box-sizing: border-box;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		background: #FAF8F3;
		color: #141312;
		overflow: hidden;
		margin-top: 0.75rem;
		font-family: Calibri, Cambria, 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
	}

	.transcript-header-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem 0.75rem;
		min-width: 0;
		box-sizing: border-box;
		padding: 0.6rem 0.85rem;
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
		color: #141312;
	}

	.transcript-provenance {
		margin: 0;
		flex: 1 1 100%;
		min-width: 0;
		max-width: 100%;
		font-size: 0.7rem;
		line-height: 1.4;
		color: #483D36;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.btn-transcript-toggle {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
		max-width: 100%;
		text-align: left;
		background: transparent;
		border: none;
		color: #141312;
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.88rem;
		font-weight: 700;
		cursor: pointer;
		padding: 0;
	}
	.btn-transcript-toggle:hover {
		color: #67140F;
	}

	.toggle-icon {
		font-size: 0.7rem;
		color: #483D36;
	}

	.badge-status {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 0.14rem 0.42rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FAF8F3;
		color: #141312;
	}
	.status-ready {
		background: #E1F5EC;
		border-color: #166534;
		color: #166534;
	}
	.status-no-audio {
		background: #EFEBE5;
		border-color: #6B6150;
		color: #483D36;
	}
	.status-processing {
		background: #EEF2FF;
		border-color: #245F9E;
		color: #245F9E;
	}
	.status-failed {
		background: #FAECEB;
		border-color: #67140F;
		color: #67140F;
	}

	.header-export-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.85rem;
		min-width: 0;
		max-width: 100%;
	}

	.autoscroll-toggle {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.75rem;
		color: #483D36;
		cursor: pointer;
		white-space: nowrap;
	}

	.export-dropdown-group {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem;
		min-width: 0;
	}

	.export-label {
		font-size: 0.75rem;
		color: #483D36;
	}

	.btn-export-pill {
		background: #FAF8F3;
		color: #141312;
		border: 1px solid #1A1917;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.66rem;
		font-weight: 700;
		padding: 0.14rem 0.42rem;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
		transition: background-color 0.14s ease, color 0.14s ease;
	}
	.btn-export-pill:hover {
		background: #1A1917;
		color: #FAF8F3;
	}

	.transcript-panel-body {
		display: flex;
		flex-direction: column;
		min-height: 220px;
		max-height: min(65vh, 460px);
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		background: #FAF8F3;
	}

	.transcript-filter-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		min-width: 0;
		box-sizing: border-box;
		padding: 0.5rem 0.85rem;
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
		gap: 0.5rem 0.75rem;
	}

	.search-box {
		display: flex;
		align-items: center;
		background: #FFFFFF;
		border: 1px solid #1A1917;
		border-radius: 2px;
		padding: 0.25rem 0.5rem;
		flex: 1 1 180px;
		min-width: 0;
		max-width: 380px;
		box-sizing: border-box;
		gap: 0.4rem;
		color: #141312;
	}

	.search-box input {
		background: transparent;
		border: none;
		color: #141312;
		font-size: 0.78rem;
		min-width: 0;
		width: 100%;
		outline: none;
	}

	.btn-clear-search {
		background: transparent;
		border: none;
		color: #483D36;
		font-size: 0.72rem;
		cursor: pointer;
	}

	.speaker-filter-box {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
		max-width: 100%;
	}

	.filter-lbl {
		font-size: 0.75rem;
		color: #483D36;
		font-weight: 600;
		white-space: nowrap;
	}

	.speaker-filter-box select {
		background: #FFFFFF;
		color: #141312;
		border: 1px solid #1A1917;
		border-radius: 2px;
		font-size: 0.75rem;
		padding: 0.2rem 0.4rem;
		min-width: 0;
		max-width: 100%;
	}

	.transcript-cue-list {
		flex: 1 1 auto;
		min-height: 0;
		min-width: 0;
		max-width: 100%;
		overflow-y: auto;
		overflow-x: hidden;
		box-sizing: border-box;
		padding: 0.6rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		background: #FAF8F3;
	}

	.transcript-cue-card {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 0.6rem 0.75rem;
		min-width: 0;
		max-width: 100%;
		box-sizing: border-box;
		padding: 0.55rem 0.7rem;
		border-radius: 2px;
		background: #FAF8F3;
		border: 1px solid rgba(26, 25, 23, 0.2);
		box-shadow: none;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}
	.transcript-cue-card:hover {
		background: #F4F1EA;
		border-color: #1A1917;
	}
	.transcript-cue-card.active {
		background: #F4F1EA;
		border-color: #1A1917;
		border-left: 3px solid #67140F;
		box-shadow: none;
	}
	.cue-timestamp-btn {
		background: #F4F1EA;
		color: #67140F;
		border: 1px solid #1A1917;
		font-size: 0.72rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-weight: 700;
		padding: 0.2rem 0.45rem;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
		white-space: nowrap;
	}
	.cue-timestamp-btn:hover {
		background: #1A1917;
		color: #FAF8F3;
	}
	.cue-timestamp-btn.active {
		background: #1A1917;
		color: #FAF8F3;
		border-color: #67140F;
	}

	.cue-left-col {
		flex: 0 0 auto;
	}

	.cue-body-col {
		flex: 1 1 12rem;
		min-width: 0;
		max-width: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.cue-meta-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
	}

	.speaker-badge {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.66rem;
		font-weight: 700;
		background: #EFEBE5;
		color: #141312;
		border: 1px solid #1A1917;
		padding: 0.08rem 0.35rem;
		border-radius: 2px;
		max-width: 100%;
		overflow-wrap: anywhere;
	}

	.unreviewed-pill {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.64rem;
		background: #FFF3CC;
		color: #73510A;
		border: 1px solid #8A5A00;
		padding: 0.08rem 0.3rem;
		border-radius: 2px;
		font-weight: 700;
	}

	.approved-pill {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.64rem;
		background: #E1F5EC;
		color: #166534;
		border: 1px solid #166534;
		padding: 0.08rem 0.3rem;
		border-radius: 2px;
		font-weight: 700;
	}

	.confidence-tag {
		font-size: 0.65rem;
		color: #483D36;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	}

	.cue-text-btn {
		width: 100%;
		max-width: 68ch;
		background: transparent;
		border: none;
		text-align: left;
		padding: 0;
		font-size: var(--transcript-reading-size, 0.96rem);
		color: #141312;
		margin: 0;
		line-height: var(--transcript-reading-lh, 1.65);
		cursor: pointer;
		font-family: var(--transcript-reading-font, Georgia, 'Century Schoolbook', Cambria, serif);
		white-space: normal;
		overflow-wrap: anywhere;
		word-break: break-word;
	}
	.cue-text-btn:hover {
		color: #67140F;
	}
	.word-timing-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin-top: 0.2rem;
		min-width: 0;
		max-width: 100%;
	}
	.word-timing-btn {
		border: 1px solid rgba(26, 25, 23, 0.35);
		border-radius: 2px;
		background: #F4F1EA;
		color: #141312;
		padding: 0.12rem 0.3rem;
		font: inherit;
		font-size: 0.68rem;
		max-width: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
		text-align: left;
		cursor: pointer;
	}
	.word-timing-btn time {
		color: #67140F;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	}
	.word-timing-btn:hover,
	.word-timing-btn:focus-visible {
		border-color: #67140F;
		background: #EBE6DA;
		color: #141312;
	}

	.cue-actions-col {
		display: flex;
		flex: 0 0 auto;
		flex-wrap: wrap;
		align-items: center;
		align-self: flex-start;
		gap: 0.3rem;
	}

	.cue-body-col textarea {
		width: 100%;
		max-width: 100%;
		min-height: 4.5rem;
		box-sizing: border-box;
		padding: 0.45rem 0.55rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FFFFFF;
		color: #141312;
		font-family: var(--transcript-reading-font, Georgia, 'Century Schoolbook', Cambria, serif);
		font-size: var(--transcript-reading-size, 0.96rem);
		line-height: var(--transcript-reading-lh, 1.65);
		resize: vertical;
	}

	.model-transcript-text {
		display: block;
		margin-top: 0.25rem;
		color: #483D36;
		font-size: 0.7rem;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.review-error {
		margin: 0.5rem 0.85rem;
		color: #67140F;
		font-size: 0.78rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.btn-correct-cue,
	.btn-cancel-correction {
		padding: 0.16rem 0.48rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FAF8F3;
		color: #141312;
		font-size: 0.68rem;
		font-weight: 600;
		box-shadow: none;
		cursor: pointer;
	}
	.btn-correct-cue:hover,
	.btn-cancel-correction:hover {
		background: #1A1917;
		color: #FAF8F3;
	}

	.btn-verify-cue {
		background: #1A1917;
		color: #FAF8F3;
		border: 1px solid #1A1917;
		font-size: 0.68rem;
		font-weight: 600;
		padding: 0.16rem 0.48rem;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
	}
	.btn-verify-cue:hover {
		background: #67140F;
		border-color: #67140F;
		color: #FAF8F3;
	}

	.empty-transcript-state {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		color: #483D36;
		background: #FAF8F3;
		padding: 1.5rem;
		text-align: center;
		gap: 0.5rem;
	}

	.state-icon {
		font-size: 1.75rem;
	}

	.state-msg {
		font-size: 0.85rem;
		color: #483D36;
		margin: 0;
	}

	.transcript-progress {
		width: min(100%, 25rem);
		margin-top: 0.5rem;
		text-align: left;
		color: #141312;
	}
	.transcript-progress-label {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 0.35rem;
		font-size: 0.75rem;
		text-transform: capitalize;
	}
	.transcript-progress progress {
		width: 100%;
		height: 0.65rem;
		accent-color: #67140F;
	}
	.transcript-progress p {
		margin: 0.35rem 0 0;
		font-size: 0.72rem;
		color: #483D36;
	}

	.btn-retry {
		background: #1A1917;
		color: #FAF8F3;
		border: 1px solid #1A1917;
		padding: 0.3rem 0.75rem;
		font-size: 0.78rem;
		font-weight: 600;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
	}
	.btn-retry:hover {
		background: #67140F;
		border-color: #67140F;
	}

	.no-matches-msg {
		color: #483D36;
		font-size: 0.8rem;
		text-align: center;
		padding: 1.5rem 0;
	}
</style>
