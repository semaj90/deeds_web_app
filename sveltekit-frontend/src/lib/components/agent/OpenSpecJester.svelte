<script lang="ts">
	import { Dialog } from 'bits-ui';
	import JesterCompanionViewport from '$lib/components/ai/JesterCompanionViewport.svelte';
	import {
		admitEvidenceProgressEventV1,
		caseEvidenceProgressEventUrlV1,
		parseEvidenceProgressControlCodeV1
	} from '$lib/components/evidence/evidence-progress-event-client-v1.js';

	type ProgressRow = { change: string; done: number; partial: number; open: number; total: number };
	type ReceiptRow = {
		logicalTaskKey: string;
		result: 'COMPLETED' | 'BLOCKED' | 'SUPERSEDED' | 'FAILED_VALIDATION';
		taskRevision: string | null;
		evidenceRefs: string[];
		blockerClass: string | null;
	};
	type Snapshot = {
		version: string;
		tasks: { change: string; text: string }[] | null;
		progress: ProgressRow[] | null;
		receipts: ReceiptRow[] | null;
		insights: string[] | null;
		available: boolean;
	};
	type CaseEvidenceLink = { id: string; title: string };
	type EvidenceProcessingJob = { jobId: string; evidenceId: string; jobType: string; status: 'queued' | 'running' | 'completed' | 'failed'; progress: string | null };
	type Props = {
		caseId?: string;
		caseTitle?: string;
		sourceEvidence?: CaseEvidenceLink[];
		processingJobs?: EvidenceProcessingJob[];
		activeJobCount?: number;
		initialMinimized?: boolean;
	};
	let { caseId, caseTitle = '', sourceEvidence = [], processingJobs = [], activeJobCount, initialMinimized = false }: Props = $props();

	let announcements = $state<string[]>([]);
	let progress = $state<ProgressRow[]>([]);
	let receipts = $state<ReceiptRow[]>([]);
	let insights = $state<string[]>([]);
	let watching = $state<number | null>(null);
	let available = $state(true);
	let minimized = $state(false);
	let detailsOpen = $state(false);
	let gpu = $state(false);
	let evidenceJobs = $state<EvidenceProcessingJob[]>([]);
	let evidenceProgressNote = $state('');
	$effect(() => {
		if (initialMinimized) minimized = true;
	});

	// Subscribe only to the bounded, case-authorized jobs supplied by SSR. Each frame is
	// admitted against its case, job and monotonic event cursor before touching UI state.
	$effect(() => {
		const activeJobs = processingJobs.filter((job) => job.status === 'queued' || job.status === 'running').slice(0, 8);
		evidenceJobs = activeJobs;
		if (!caseId || !activeJobs.length || typeof EventSource === 'undefined') return;
		const sources: EventSource[] = [];
		const cursors = new Map<string, bigint>();
		for (const job of activeJobs) {
			let source: EventSource;
			try { source = new EventSource(caseEvidenceProgressEventUrlV1(caseId, job.jobId)); }
			catch { evidenceProgressNote = 'Progress stream unavailable'; continue; }
			sources.push(source);
			source.addEventListener('analysis-progress', (event) => {
				const message = event as MessageEvent<string>;
				const admitted = admitEvidenceProgressEventV1({
					lastEventId: message.lastEventId,
					data: message.data,
					jobId: job.jobId,
					caseId,
					lastSequence: cursors.get(job.jobId) ?? 0n
				});
				if (!admitted.accepted || admitted.envelope.evidenceId.toLowerCase() !== job.evidenceId.toLowerCase()) return;
				cursors.set(job.jobId, admitted.sequence);
					evidenceJobs = evidenceJobs.map((current) => current.jobId === job.jobId
					? { ...current, status: admitted.envelope.status, progress: String(admitted.envelope.progress), jobType: admitted.envelope.stage }
					: current);
				if (admitted.envelope.status === 'completed' || admitted.envelope.status === 'failed') {
					source.close();
				}
			});
			for (const eventName of ['stream-error', 'stream-ended']) {
				source.addEventListener(eventName, (event) => {
					const code = parseEvidenceProgressControlCodeV1(eventName, (event as MessageEvent<string>).data);
					if (code) evidenceProgressNote = code === 'AUTHORIZATION_REVOKED' ? 'Case progress access ended' : 'Progress history unavailable';
					source.close();
				});
			}
		}
		return () => sources.forEach((source) => source.close());
	});

	// Taskboard snapshots arrive over the existing read-only owner. Fall back to its
	// conditional GET if EventSource is unavailable or the stream fails to open.
	$effect(() => {
		let version = '';
		let seen: Set<string> | null = null;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout>;
		let source: EventSource | null = null;
		let fallbackStarted = false;
		const applySnapshot = (body: Snapshot) => {
			if (!stopped && body.available) {
				if (body.tasks) {
					const keys = body.tasks.map((task) => `${task.change}: ${task.text}`);
					const fresh = seen ? keys.filter((key) => !seen!.has(key)) : [];
					seen = new Set(keys);
					if (fresh.length) announcements = [...fresh, ...announcements].slice(0, 5);
				}
				if (body.progress) progress = body.progress;
				if (body.receipts) receipts = body.receipts;
				if (body.insights) insights = body.insights;
				version = body.version;
				watching = progress.reduce((sum, row) => sum + row.done, 0);
				available = true;
			} else if (!stopped) available = false;
		};
		const poll = async () => {
			try {
				const res = await fetch(`/demos/agentic-errors/openspec-completions?v=${encodeURIComponent(version)}`);
				if (!res.ok) throw new Error('TASK_LEDGER_READ_FAILED');
				applySnapshot((await res.json()) as Snapshot);
			} catch {
				if (!stopped) available = false;
			}
			if (!stopped) timer = setTimeout(poll, 10_000);
		};
		if (typeof EventSource === 'undefined') {
			fallbackStarted = true;
			void poll();
		} else {
			try {
				source = new EventSource('/demos/agentic-errors/openspec-completions/events');
				source.addEventListener('taskboard-snapshot', (event) => {
					try { applySnapshot(JSON.parse((event as MessageEvent<string>).data) as Snapshot); }
					catch { available = false; }
				});
				source.onerror = () => {
					if (stopped || fallbackStarted) return;
					fallbackStarted = true;
					source?.close();
					source = null;
					void poll();
				};
			} catch {
				fallbackStarted = true;
				void poll();
			}
		}
		return () => {
			stopped = true;
			clearTimeout(timer);
			source?.close();
		};
	});

	const total = $derived(progress.reduce((sum, row) => sum + row.total, 0));
	const partial = $derived(progress.reduce((sum, row) => sum + row.partial, 0));
	const open = $derived(progress.reduce((sum, row) => sum + row.open, 0));
	function taskHref(taskKey: string) {
		return `/atlas/studio/openspec?task=${encodeURIComponent(taskKey)}`;
	}
	function caseSceneHref(anchor = 'scene-builder-title') {
		return caseId ? `/cases/${encodeURIComponent(caseId)}/crime-scene#${anchor}` : null;
	}
	// Active jobs beyond the 8 live-connection cap: SSR total minus those watched live.
		const watchedActiveCount = $derived(Math.min(8, processingJobs.filter((job) => job.status === 'queued' || job.status === 'running').length));
		const unwatchedActiveCount = $derived(Math.max(0, (activeJobCount ?? processingJobs.length) - watchedActiveCount));
		function caseEvidenceListHref() {
			return caseId ? `/cases/${encodeURIComponent(caseId)}/evidence` : null;
		}
		function caseEvidenceHref(evidenceId: string) {
		return caseId ? `/cases/${encodeURIComponent(caseId)}/evidence/${encodeURIComponent(evidenceId)}` : null;
	}
</script>

<section class="jester-shell" aria-label="OpenSpec task companion">
	<!-- Keep the renderer mounted while the assistant is minimized so its selected backend survives. -->
	<div class="viewport-wrap" hidden={minimized}>
		{#key gpu}
			<JesterCompanionViewport roam {gpu} stateLabel={announcements.length ? 'Task ledger updated' : 'Watching task progress'} />
		{/key}
	</div>

	{#if minimized}
		<div class="mini-bubble-wrap">
			{#if caseId && caseSceneHref()}<a class="bubble-link" href={caseSceneHref()!}>Open scene proposal</a>{/if}
			<button class="mini-bubble" type="button" aria-label="Open task companion" onclick={() => (minimized = false)}>
				<span aria-hidden="true">♟</span> {caseId ? 'Case assistant' : 'Task companion'} · {evidenceJobs.filter((job) => job.status === 'queued' || job.status === 'running').length ? `${evidenceJobs.filter((job) => job.status === 'queued' || job.status === 'running').length} processing` : announcements.length ? `${announcements.length} new` : 'status'}
			</button>
		</div>
	{:else}
		<div class="companion-panel">
			<div class="panel-heading">
				<div>
					<strong>Task ledger</strong>
					<p>{available
						? `${watching ?? 0} checked · ${partial} partial · ${open} open · ${total} total`
						: 'Task status unavailable'}</p>
				</div>
				<div class="panel-actions">
					<Dialog.Root bind:open={detailsOpen}>
						<Dialog.Trigger class="panel-button">Task details & receipts</Dialog.Trigger>
						<Dialog.Portal>
							<Dialog.Overlay class="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" />
							<Dialog.Content class="fixed left-1/2 top-1/2 z-50 max-h-[82vh] w-[min(92vw,48rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-amber-700/30 bg-[#fffaf0] p-5 text-stone-900 shadow-2xl">
								<Dialog.Title class="text-xl font-bold">Task progress and execution receipts</Dialog.Title>
								<Dialog.Description class="mb-4 mt-1 text-sm text-stone-600">
									Checkboxes show the OpenSpec ledger state. A checked task is not independently verified by this panel.
								</Dialog.Description>
								<section aria-label="Progress by change">
									<h3 class="mb-2 font-semibold">Progress by change</h3>
									<div class="max-h-52 overflow-auto rounded border border-stone-300">
										<table class="w-full text-left text-sm">
											<thead><tr><th>Change</th><th>Checked</th><th>Partial</th><th>Open</th><th>Total</th></tr></thead>
											<tbody>
												{#each progress as row (row.change)}
													<tr><td class="font-mono">{row.change}</td><td>{row.done}</td><td>{row.partial}</td><td>{row.open}</td><td>{row.total}</td></tr>
												{/each}
											</tbody>
										</table>
									</div>
								</section>
								<section class="mt-4" aria-label="Contextual insights">
									<h3 class="mb-2 font-semibold">Contextual notes</h3>
									<ul class="list-disc space-y-1 pl-5 text-sm">
						{#each insights as insight}<li><a class="text-blue-800 underline" href="/atlas/studio/openspec">{insight}</a></li>{/each}
									</ul>
								</section>
				{#if caseId}
					<section class="mt-4 rounded border border-amber-300 bg-amber-50 p-3" aria-label="Current case context">
						<h3 class="font-semibold">Case reconstruction · {caseTitle || caseId}</h3>
						<p class="text-sm">{sourceEvidence.length} authorized evidence item(s) are available to the case scene workspace. The assistant can suggest edits there; it cannot admit evidence or complete tasks.</p>
						{#if caseSceneHref()}<a class="text-blue-800 underline" href={caseSceneHref()!}>Open scene proposal and review changes</a>{/if}
						{#if sourceEvidence.length}
							<ul class="mt-2 list-disc pl-5 text-sm" aria-label="Case evidence references">
								{#each sourceEvidence.slice(0, 8) as evidence (evidence.id)}
									<li><a class="text-blue-800 underline" href={caseEvidenceHref(evidence.id)!}>{evidence.title || evidence.id}</a></li>
								{/each}
							</ul>
						{/if}
						{#if unwatchedActiveCount > 0}
							<p class="mt-3 text-sm" role="note">{unwatchedActiveCount} more active evidence job(s) in this case are not watched live. <a class="text-blue-800 underline" href={caseEvidenceListHref()!}>Find them on the case evidence page</a>.</p>
							{/if}
							{#if evidenceJobs.length || evidenceProgressNote}
							<div class="mt-3" aria-label="Evidence processing progress" aria-live="polite">
								<strong>Evidence processing</strong>
								{#if evidenceProgressNote}<p>{evidenceProgressNote}</p>{/if}
								<ul class="mt-1 list-disc pl-5 text-sm">
									{#each evidenceJobs as job (job.jobId)}
										<li>{sourceEvidence.find((item) => item.id === job.evidenceId)?.title ?? 'Case evidence'} · {job.jobType} · {job.status} · {job.progress ?? '0'}%</li>
									{/each}
								</ul>
							</div>
						{/if}
					</section>
				{/if}
								<section class="mt-4" aria-label="Execution receipts">
									<h3 class="mb-2 font-semibold">Recent execution receipts ({receipts.length})</h3>
									{#if receipts.length}
										<ul class="space-y-2 text-sm">
											{#each receipts as receipt (`${receipt.logicalTaskKey}:${receipt.taskRevision}`)}
												<li class="rounded border border-stone-300 p-2">
									<strong>{receipt.result}</strong> · <a class="font-mono text-blue-800 underline" href={taskHref(receipt.logicalTaskKey)} aria-label={`Open OpenSpec task reference ${receipt.logicalTaskKey}`}>{receipt.logicalTaskKey}</a>
													{#if receipt.blockerClass}<p>Blocker: {receipt.blockerClass}</p>{/if}
													{#if receipt.evidenceRefs.length}<p class="break-all">Evidence: {receipt.evidenceRefs.join(' · ')}</p>{/if}
												</li>
											{/each}
										</ul>
									{:else}<p class="text-sm text-stone-600">No task-attempt receipts are recorded.</p>{/if}
								</section>
								<div class="mt-5 flex justify-end">
									<Dialog.Close class="panel-button">Close details</Dialog.Close>
								</div>
							</Dialog.Content>
						</Dialog.Portal>
					</Dialog.Root>
					<button class="panel-button" type="button" aria-label="Minimize task companion" onclick={() => (minimized = true)}>Minimize</button>
				</div>
			</div>
			<div class="announcement" role="status" aria-live="polite">
				{#if announcements.length}
					<strong>Ledger update</strong>
					{#each announcements as line}<p>{line}</p>{/each}
					<button class="panel-button" type="button" onclick={() => (announcements = [])}>Dismiss</button>
				{:else}
					<p>{available ? 'No new checked ledger rows.' : 'Unable to read task ledger right now.'}</p>
				{/if}
			</div>
			<div class="panel-footer">
				<span>{receipts.filter((receipt) => receipt.result === 'BLOCKED').length} blocked receipts · ledger state only</span>
				<button class="panel-button" type="button" aria-pressed={gpu} onclick={() => (gpu = !gpu)}>{gpu ? 'Use WebGL' : 'Try WebGPU'}</button>
				<button class="panel-button" type="button" onclick={() => (announcements = ['Test notice: no task state changed.'])}>Test notice</button>
			</div>
		</div>
	{/if}
</section>

<style>
	.jester-shell { position: relative; margin-bottom: 2rem; text-transform: none; }
	.viewport-wrap { min-height: 5rem; }
	.viewport-wrap[hidden] { display: none; }
	.companion-panel { margin-top: 0.5rem; border: 1px solid rgba(0,0,0,.2); border-radius: .65rem; background: #fffaf0; color: #211d18; padding: .7rem .9rem; }
	.panel-heading, .panel-actions, .panel-footer { display: flex; align-items: center; justify-content: space-between; gap: .6rem; flex-wrap: wrap; }
	.panel-heading p, .announcement p { margin: .15rem 0; font-size: .85rem; color: rgba(0,0,0,.68); }
	.panel-actions { justify-content: flex-end; }
	.panel-button, .mini-bubble { border: 1px solid rgba(0,0,0,.3); border-radius: .4rem; padding: .3rem .65rem; background: #fff; color: #211d18; cursor: pointer; }
	.announcement { margin-top: .45rem; min-height: 1.6rem; }
	.panel-footer { border-top: 1px solid rgba(0,0,0,.12); margin-top: .45rem; padding-top: .45rem; font-size: .75rem; color: rgba(0,0,0,.66); }
	.mini-bubble-wrap { position: fixed; right: 1rem; bottom: 1rem; z-index: 30; display: grid; justify-items: end; gap: .35rem; }
	.mini-bubble { padding: .65rem .9rem; border: 2px solid #b4822e; border-radius: 999px; background: #fffaf0; color: #211d18; box-shadow: 0 6px 18px rgba(0,0,0,.25); }
	.bubble-link { padding: .35rem .65rem; border: 1px solid rgba(0,0,0,.3); border-radius: .45rem; background: #fffaf0; color: #211d18; text-decoration: underline; box-shadow: 0 4px 12px rgba(0,0,0,.18); }
	th, td { padding: .25rem .45rem; border-bottom: 1px solid rgba(0,0,0,.1); vertical-align: top; }
</style>
