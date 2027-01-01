<script lang="ts">
	import Icon from '$lib/components/ui/Icon.svelte';

	type AnalysisType = 'summary' | 'legal_issues' | 'risks' | 'evidence_review';

	interface Props {
		caseId: string;
	}

	let { caseId }: Props = $props();

	let selectedType = $state<AnalysisType>('summary');
	let analysis = $state('');
	let isStreaming = $state(false);
	let error = $state<string | null>(null);
	let checklist = $state<{
		notice: string;
		completed: number;
		total: number;
		checks: { checkId: string; label: string; status: string; action: string | null }[];
	} | null>(null);
	let abortController = $state<AbortController | null>(null);

	const analysisTypes: { value: AnalysisType; label: string; icon: string; dot: string }[] = [
		{ value: 'summary', label: 'Summary', icon: 'yorha-precedent', dot: '#FFE59A' },
		{ value: 'legal_issues', label: 'Legal Issues', icon: 'yorha-law-book', dot: '#B7E1D1' },
		{ value: 'risks', label: 'Risk Flags', icon: 'yorha-warning', dot: '#F6C1C8' },
		{ value: 'evidence_review', label: 'Exhibit Audit', icon: 'yorha-evidence', dot: '#A9D3FF' }
	];

	async function startAnalysis() {
		if (isStreaming && abortController) {
			abortController.abort();
			isStreaming = false;
			return;
		}

		isStreaming = true;
		analysis = '';
		error = null;
		checklist = null;

		const controller = new AbortController();
		abortController = controller;

		try {
			const response = await fetch(`/api/cases/${caseId}/analyze/stream`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ analysisType: selectedType }),
				signal: controller.signal
			});

			if (!response.ok) {
				throw new Error(`Analysis request failed (${response.status})`);
			}

			const reader = response.body?.getReader();
			if (!reader) throw new Error('No response stream');

			const decoder = new TextDecoder();
			let buffer = '';

			while (true) {
				const { done, value } = await reader.read();
				if (done) break;

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split('\n');
				buffer = lines.pop() ?? '';

				for (const line of lines) {
					if (!line.startsWith('data: ')) continue;
					try {
						const data = JSON.parse(line.slice(6));
						if (data.type === 'token') {
							analysis += data.content;
						} else if (data.type === 'evidence_checklist') {
							checklist = data.result;
						} else if (data.type === 'error') {
							error = data.error;
						}
					} catch {
						// skip malformed SSE lines
					}
				}
			}
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') {
				// User cancelled
			} else {
				error = err instanceof Error ? err.message : 'Analysis failed';
			}
		} finally {
			isStreaming = false;
			abortController = null;
		}
	}
</script>

<div class="bento-botanical-card">
	<div class="bento-inner-filigree" aria-hidden="true"></div>
	<span class="bento-flourish bento-tl" aria-hidden="true">❖</span>
	<span class="bento-flourish bento-tr" aria-hidden="true">❖</span>
	<span class="bento-flourish bento-bl" aria-hidden="true">❖</span>
	<span class="bento-flourish bento-br" aria-hidden="true">❖</span>

	<div class="bento-card-header">
		<span class="ryuo-plaque">
			<Icon name="yorha-ai-assistant" size={13} class="text-[#FFE59A] shrink-0" />
			<span class="ryuo-plaque-text">AI Case Synthesis</span>
		</span>
		<span class="bento-soft-tag">SSE · Ornith</span>
	</div>

	<div class="bento-card-body">
		<!-- Soft Rounded 2x2 Bento Lens Pills -->
		<div class="grid grid-cols-2 gap-2 mb-3" role="radiogroup" aria-label="Analysis mode">
			{#each analysisTypes as type (type.value)}
				{@const active = selectedType === type.value}
				<button
					type="button"
					data-unstyled
					role="radio"
					aria-checked={active}
					onclick={() => (selectedType = type.value)}
					disabled={isStreaming}
					class={['miyama-lens-pill', active ? 'miyama-lens-active' : 'miyama-lens-idle']}
				>
					<span class="flex items-center gap-2 min-w-0">
						<span class="miyama-dot" style={`background:${type.dot}`} aria-hidden="true"></span>
						<span class="truncate">{type.label}</span>
					</span>
					<span class="miyama-mini-arrow" aria-hidden="true">›</span>
				</button>
			{/each}
		</div>

		<!-- Miyama Soft Full-Pill Primary Button with Butter-Gold Arrow Circle -->
		<button
			type="button"
			data-unstyled
			onclick={startAnalysis}
			class={['miyama-primary-pill', isStreaming && 'miyama-primary-stop']}
		>
			<span>{isStreaming ? 'Halt Synthesis Stream' : 'Execute Synthesis'}</span>
			<span class="miyama-arrow-circle" aria-hidden="true">
				{isStreaming ? '✕' : '→'}
			</span>
		</button>

		{#if error}
			<div class="mt-3 px-3.5 py-2.5 bg-[#FAECEB] border border-[#67140F] rounded-[2px] text-xs text-[#67140F]">
				{error}
			</div>
		{/if}

		{#if analysis}
			<div class="mt-3 p-3.5 bg-[#FFFFFF] rounded-[2px] border border-[#1A1917] max-h-[340px] overflow-y-auto">
				<div class="text-[13px] leading-relaxed text-[#141312] whitespace-pre-wrap">{analysis}</div>
			</div>
		{:else if !isStreaming && !error}
			<div class="bento-lens-hint">
				<p>
					Choose an analysis lens above and click <strong>Execute Synthesis</strong> for grounded brief insights.
				</p>
			</div>
		{/if}

		{#if checklist}
			<section class="mt-3 p-3 bg-[#FFFFFF] rounded-[2px] border border-[#1A1917] text-[12px]" data-testid="evidence-checklist">
				<h4 class="m-0 font-semibold">Evidence checklist: {checklist.completed} of {checklist.total}</h4>
				<ul class="list-none p-0 my-2">
					{#each checklist.checks as item (item.checkId)}
						<li class="py-1 border-b border-[#E5E0D5]">
							<span aria-hidden="true">{item.action ? '☐' : '☑'}</span>
							{item.label} <span class="text-[10px] text-[#483D36]">{item.status}</span>
							{#if item.action}<div class="pl-4 text-[#67140F]">{item.action}</div>{/if}
						</li>
					{/each}
				</ul>
				<p class="m-0 text-[10px] text-[#483D36]">{checklist.notice}</p>
			</section>
		{/if}

		{#if isStreaming}
			<div class="flex items-center justify-center gap-2 mt-3 py-2 bg-[#F4F1EA] border border-[#1A1917] rounded-[2px]">
				<div class="flex gap-1">
					<span class="w-1.5 h-1.5 bg-[#67140F] rounded-[2px] animate-bounce"></span>
					<span class="w-1.5 h-1.5 bg-[#1A1917] rounded-[2px] animate-bounce" style="animation-delay: 0.1s"></span>
					<span class="w-1.5 h-1.5 bg-[#C9A86A] rounded-[2px] animate-bounce" style="animation-delay: 0.2s"></span>
				</div>
				<span class="text-[11px] font-medium tracking-wider uppercase text-[#483D36]">Streaming counsel brief…</span>
			</div>
		{/if}
	</div>
</div>

<style>
	.bento-botanical-card {
		position: relative;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		border-radius: 2px;
		box-shadow: none;
		color: #141312;
		font-family: 'Inter', 'InterLocal', system-ui, -apple-system, sans-serif;
		overflow: hidden;
	}

	.bento-inner-filigree,
	.bento-flourish {
		display: none;
	}

	.bento-card-header {
		position: relative;
		z-index: 2;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.65rem 0.9rem;
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
	}

	/* Dark Editorial Dossier Plaque */
	.ryuo-plaque {
		display: inline-flex;
		align-items: center;
		gap: 0.42rem;
		padding: 0.24rem 0.65rem;
		border-radius: 2px;
		background: #1A1917;
		border: 1px solid #1A1917;
		box-shadow: none;
	}

	.ryuo-plaque-text {
		font-family: Georgia, 'Century Schoolbook', Cambria, serif;
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #FAF8F3;
	}

	.bento-soft-tag {
		padding: 0.18rem 0.5rem;
		border-radius: 2px;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.62rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #483D36;
	}

	.bento-card-body {
		position: relative;
		z-index: 2;
		padding: 0.85rem 0.9rem 0.95rem;
	}

	.miyama-lens-pill {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		height: 34px;
		padding: 0 0.65rem;
		border-radius: 2px;
		font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
		font-size: 0.73rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		cursor: pointer;
		box-shadow: none;
		transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
	}

	.miyama-lens-idle {
		background: #FFFFFF;
		border: 1px solid #1A1917;
		color: #141312;
		box-shadow: none;
	}
	.miyama-lens-idle:hover:not(:disabled) {
		background: #F4F1EA;
		border-color: #67140F;
		color: #67140F;
	}

	.miyama-lens-active {
		background: #1A1917;
		border: 1px solid #1A1917;
		color: #FAF8F3;
		box-shadow: none;
	}

	.miyama-dot {
		width: 7px;
		height: 7px;
		border-radius: 2px;
		border: 1px solid rgba(26, 25, 23, 0.35);
		flex-shrink: 0;
	}

	.miyama-mini-arrow {
		font-size: 0.85rem;
		opacity: 0.75;
	}

	/* Flat Primary Action Button */
	.miyama-primary-pill {
		width: 100%;
		height: 38px;
		padding: 0 0.45rem 0 0.9rem;
		border-radius: 2px;
		background: #1A1917;
		border: 1px solid #1A1917;
		color: #FAF8F3;
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
		font-size: 0.74rem;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		cursor: pointer;
		box-shadow: none;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}
	.miyama-primary-pill:hover {
		background: #67140F;
		border-color: #67140F;
	}
	.miyama-primary-stop {
		background: #67140F;
		border-color: #67140F;
	}
	.miyama-primary-stop:hover {
		background: #52100C;
		border-color: #52100C;
	}

	.miyama-arrow-circle {
		width: 24px;
		height: 24px;
		border-radius: 2px;
		background: #FAF8F3;
		border: 1px solid #1A1917;
		color: #141312;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.8rem;
		font-weight: 700;
		flex-shrink: 0;
	}

	.bento-lens-hint {
		margin-top: 0.7rem;
		padding-top: 0.6rem;
		border-top: 1px dashed rgba(26, 25, 23, 0.35);
		text-align: center;
	}
	.bento-lens-hint p {
		margin: 0;
		font-size: 0.74rem;
		line-height: 1.5;
		color: #483D36;
	}
	.bento-lens-hint strong {
		color: #141312;
		font-weight: 600;
	}
</style>
