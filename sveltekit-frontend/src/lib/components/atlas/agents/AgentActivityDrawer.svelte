<script lang="ts">
	/**
	 * Bits UI v2 notification bell + slide-over Agent Activity Drawer for /admin/atlas.
	 * Consumes authenticated read-only SSE `/api/atlas/events/stream` and reconciles
	 * incoming frames via `mergeAgentEventsSafeV1` (dedupe + order guard).
	 * Never fires LLM calls or mutating actions.
	 */
	import { onDestroy } from 'svelte';
	import { Dialog } from 'bits-ui';
	import {
		atlasAgentEventV1Schema,
		mergeAgentEventsSafeV1,
		type AtlasAgentEventV1
	} from '$lib/contracts/atlas-agent-event-v1.js';

	let {
		initialEvents = []
	}: {
		initialEvents?: readonly AtlasAgentEventV1[];
	} = $props();

	let open = $state(false);
	let events = $state.raw<AtlasAgentEventV1[]>([]);
	let streamState = $state<'idle' | 'connecting' | 'live' | 'snapshot' | 'error'>('idle');
	let streamError = $state('');
	let source: EventSource | null = null;

	$effect(() => {
		if (initialEvents.length > 0 && events.length === 0) {
			events = mergeAgentEventsSafeV1([], initialEvents);
		}
	});

	const warningCount = $derived(
		events.filter((e) => e.severity === 'warning' || e.severity === 'error').length
	);

	function severityClass(severity: AtlasAgentEventV1['severity']): string {
		if (severity === 'success') return 'border-[#7fae6b]/70 text-[#a8d394] bg-[#1e271d]';
		if (severity === 'warning') return 'border-[#d8b26a]/70 text-[#f2d08b] bg-[#2b2416]';
		if (severity === 'error') return 'border-[#c86b6b]/70 text-[#f0a8a8] bg-[#2b1a1a]';
		return 'border-[#5c594c] text-[#d1cdb8] bg-[#23221c]';
	}

	function connectStream() {
		if (typeof EventSource === 'undefined') return;
		source?.close();
		streamState = 'connecting';
		streamError = '';
		const es = new EventSource('/api/atlas/events/stream');
		source = es;

		const handleEnvelope = (raw: MessageEvent) => {
			try {
				const parsed = atlasAgentEventV1Schema.safeParse(JSON.parse(String(raw.data)));
				if (!parsed.success) return;
				events = mergeAgentEventsSafeV1(events, [parsed.data]);
				streamState = 'live';
			} catch {
				// Ignore malformed frame safely.
			}
		};

		for (const eventType of [
			'task.status',
			'artifact.created',
			'tool.started',
			'tool.completed',
			'validation.completed',
			'approval.required',
			'service.health',
			'deployment.progress',
			'rollback.completed'
		]) {
			es.addEventListener(eventType, handleEnvelope);
		}

		es.addEventListener('snapshot.end', () => {
			streamState = 'snapshot';
			es.close();
			if (source === es) source = null;
		});

		es.onerror = () => {
			if (streamState !== 'snapshot') {
				streamState = 'error';
				streamError = 'Event stream unavailable (authentication required or server offline).';
			}
			es.close();
			if (source === es) source = null;
		};
	}

	function handleOpenChange(next: boolean) {
		open = next;
		if (next) connectStream();
		else {
			source?.close();
			source = null;
		}
	}

	onDestroy(() => {
		source?.close();
		source = null;
	});
</script>

<Dialog.Root {open} onOpenChange={handleOpenChange}>
	<Dialog.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				class="px-2 py-1 border border-[#5c594c] bg-[#1c1b18] hover:border-[#d8b26a] text-[0.6rem] font-bold uppercase tracking-wider text-[#d1cdb8] whitespace-nowrap"
				data-testid="agent-activity-bell"
			>
				Agent Activity
				{#if events.length > 0}
					<span class="ml-1 font-mono text-[#a8d394]">({events.length})</span>
				{/if}
				{#if warningCount > 0}
					<span class="ml-1 font-mono text-[#f2d08b]">· {warningCount} alert</span>
				{/if}
			</button>
		{/snippet}
	</Dialog.Trigger>

	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/60" />
		<Dialog.Content
			class="fixed top-0 right-0 z-50 h-full w-full max-w-md border-l border-[#5c594c] bg-[#171612] text-[#efede4] p-4 overflow-y-auto space-y-3"
			data-testid="agent-activity-drawer"
		>
			<div class="flex items-start justify-between gap-2 border-b border-[#3f3e37] pb-2">
				<div>
					<Dialog.Title class="text-xs font-bold uppercase tracking-wider text-[#d8b26a]">
						Agent Activity &amp; Receipts
					</Dialog.Title>
					<Dialog.Description class="mt-0.5 text-[0.65rem] text-[#a39f90]">
						Read-only <code>atlas.agent-event.v1</code> stream · no auto-LLM calls · no canonical admission.
					</Dialog.Description>
				</div>
				<Dialog.Close>
					{#snippet child({ props })}
						<button
							{...props}
							type="button"
							class="px-2 py-0.5 border border-[#5c594c] text-[0.65rem] text-[#d1cdb8] hover:border-[#d8b26a]"
						>
							Close
						</button>
					{/snippet}
				</Dialog.Close>
			</div>

			<div class="flex items-center justify-between text-[0.65rem]">
				<span class="font-mono text-[#a39f90]">Stream: {streamState}</span>
				<button
					type="button"
					class="underline text-[#d8b26a]"
					onclick={connectStream}
				>
					Refresh stream
				</button>
			</div>

			{#if streamError}
				<p class="p-2 border border-[#c86b6b]/60 bg-[#2b1a1a] text-[0.65rem] text-[#f0a8a8]" role="alert">
					{streamError}
				</p>
			{/if}

			{#if events.length === 0}
				<p class="text-[0.68rem] text-[#a39f90]">No agent events loaded yet.</p>
			{:else}
				<ul class="space-y-2">
					{#each [...events].reverse() as evt (evt.eventId)}
						<li class="p-2.5 border text-[0.66rem] space-y-1 {severityClass(evt.severity)}" data-testid="agent-activity-event">
							<div class="flex items-center justify-between gap-2 font-mono text-[0.6rem]">
								<span class="uppercase font-bold">{evt.eventType}</span>
								<span>#{evt.sequence} · {evt.agentId}</span>
							</div>
							<p class="text-[#efede4] leading-snug">{evt.message}</p>
							<div class="flex flex-wrap gap-1.5 font-mono text-[0.58rem] opacity-90">
								{#if evt.protocolState}<span>A2A: {evt.protocolState}</span>{/if}
								{#if evt.workflowState}<span>WF: {evt.workflowState}</span>{/if}
								{#if evt.runtime?.dspyVersion}<span>dspy=={evt.runtime.dspyVersion}</span>{/if}
								{#if evt.validation}<span>{evt.validation.status}</span>{/if}
							</div>
							{#if evt.evidence}
								<p class="font-mono text-[0.56rem] text-[#a39f90] break-all">
									{evt.evidence.receiptId} · {evt.evidence.receiptSha256.slice(0, 19)}…
								</p>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
