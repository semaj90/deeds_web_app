<script lang="ts">
	import { evidenceCommandCenter } from '$lib/stores/evidenceCommandCenter.store.svelte';
	import { buildSetTheSceneHrefV1 } from '$lib/reconstruction/set-the-scene-workflow-v1.js';

	interface EvidenceRow {
		id: string;
		file_name?: string | null;
		evidence_type?: string | null;
		uploaded_at?: string | null;
		ai_summary?: string | null;
		ai_tags?: string[];
		tags?: string[];
		hasFile?: boolean;
	}

	interface Props {
		evidenceRows?: EvidenceRow[];
		caseId: string;
	}

	const { evidenceRows = [], caseId }: Props = $props();

	const toggleEvidenceSelection = (id: string) => {
		evidenceCommandCenter.toggleEvidenceSelection(id);
	};

	function reconstructionHref(evidenceId: string) {
		return buildSetTheSceneHrefV1({
			schema: 'parent-atlas.set-the-scene-request/v1',
			caseId,
			mode: 'evidence',
			prompt: 'Create a source-bound reconstruction proposal from this evidence. Keep inferred details provisional and cite the selected source.',
			sourceEvidenceIds: [evidenceId]
		});
	}
</script>

<div class="flex flex-col gap-3 h-full">
	<div class="flex-1 flex flex-col gap-2 overflow-hidden">
		<div class="flex items-center justify-between text-[11px] mb-1">
			<div class="uppercase tracking-[0.15em] text-[#ffdf6b]">
				Evidence Board
			</div>
			<div class="text-[10px] text-[#aaa]">
				Total: {evidenceRows.length}
			</div>
		</div>

		<div class="flex-1 overflow-auto pr-1">
			{#if evidenceRows.length === 0}
				<div class="flex flex-col items-start gap-2 text-[11px] text-[#ccc]">
					<p>No evidence has been added to this case yet.</p>
					<a
						href={`/cases/${encodeURIComponent(caseId)}/evidence/upload`}
						class="rounded border border-[#ffdf6b] px-3 py-2 text-[#ffdf6b] hover:bg-[#ffdf6b]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffdf6b]"
					>
						Upload evidence
					</a>
				</div>
			{:else}
				<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
					{#each evidenceRows as ev}
						<div
							class="group flex flex-col gap-1 p-2 rounded border border-[#f5f5f5] bg-[#101018] hover:bg-[#202030] cursor-pointer"
							role="button"
							tabindex="0"
							onclick={() => toggleEvidenceSelection(ev.id)}
							onkeydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									toggleEvidenceSelection(ev.id);
								}
							}}
						>
							<div class="flex items-start justify-between gap-1">
								<div class="flex items-start gap-2">
									<input
										type="checkbox"
										checked={evidenceCommandCenter.selectedEvidenceIds.has(ev.id)}
										class="mt-[2px] h-3 w-3"
										tabindex="-1"
									/>
									<div>
										<div class="text-[11px] font-semibold line-clamp-2">
											{ev.file_name ?? 'Untitled evidence'}
										</div>
										<div class="text-[9px] uppercase tracking-[0.15em] text-[#ffdf6b]">
											{ev.evidence_type ?? 'unspecified'}
										</div>
									</div>
								</div>
								<div class="text-[9px] text-[#aaa]">
									{#if ev.uploaded_at}
										{new Date(ev.uploaded_at).toLocaleDateString()}
									{/if}
								</div>
							</div>

							{#if ev.ai_summary}
								<p class="text-[10px] text-[#b5ff6b] line-clamp-3">
									{ev.ai_summary}
								</p>
							{/if}

							{#if ev.ai_tags?.length}
								<div class="flex flex-wrap gap-1 mt-1">
									{#each ev.ai_tags as tag}
										<span class="text-[9px] px-1 py-[1px] rounded bg-[#262636] text-[#b5ff6b]">
											#{tag}
										</span>
									{/each}
								</div>
							{:else if ev.tags?.length}
								<div class="flex flex-wrap gap-1 mt-1">
									{#each ev.tags as tag}
										<span class="text-[9px] px-1 py-[1px] rounded bg-[#262636] text-[#eee]">
											#{tag}
										</span>
									{/each}
								</div>
							{/if}

							<a
								href={`/cases/${encodeURIComponent(caseId)}/evidence/${encodeURIComponent(ev.id)}`}
								class="mt-1 mr-2 text-[9px] text-[#6bffdf] underline underline-offset-2"
							>
								Details
							</a>
							<a
								href={reconstructionHref(ev.id)}
								class="mt-1 mr-2 text-[9px] text-[#ffdf6b] underline underline-offset-2"
								aria-label={`Create reconstruction from evidence: ${ev.file_name ?? 'Untitled evidence'}`}
								onclick={(event) => event.stopPropagation()}
							>
								Create reconstruction from evidence
							</a>

							{#if ev.hasFile}
								<a
									href={`/api/evidence/${encodeURIComponent(ev.id)}/download?inline=1&caseId=${encodeURIComponent(caseId)}`}
									target="_blank"
									rel="noreferrer"
									class="mt-1 text-[9px] text-[#6bffdf] underline underline-offset-2"
								>
									View file
								</a>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</div>
</div>
