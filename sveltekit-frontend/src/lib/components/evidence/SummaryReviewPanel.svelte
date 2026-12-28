<script lang="ts">


 interface Props { summaryId: string, holding: string;
 reasoning: string;
	citations: Array<{ text: string; caseId?: string }>;
 keywords: string[];
	confidence: number;
 onApprove: (data: { holding: string, reasoning: string;
citations: Array<{ text: string; caseId?: string }>;
 keywords: string[],
 }) => void;
 onReject: () => void;
 isApproving?: boolean;
 }

 let { summaryId, holding, reasoning, citations, keywords, confidence, onApprove, onReject, isApproving = false }: Props = $props();

 let editedHolding = $state('');
 let editedReasoning = $state('');
 let editedCitations = $state<Array<{ text: string; caseId?: string }>>([]);
 let editedKeywords = $state<string[]>([]);
 let showEditMode = $state(false);

 $effect(() => {
   editedHolding = holding;
   editedReasoning = reasoning;
   editedCitations = [...citations];
   editedKeywords = [...keywords];
 });

 const handleApprove = () => {
 onApprove({
 holding: editedHolding, reasoning: editedReasoning,
 citations: editedCitations, keywords: editedKeywords,
 });
 };

 const removeCitation = (index: number) => {
 editedCitations = editedCitations.filter((_, i) => i !== index);
 };

 const removeKeyword = (index: number) => {
 editedKeywords = editedKeywords.filter((_, i) => i !== index);
 };

 const addKeyword = (keyword: string) => {
 if (keyword && !editedKeywords.includes(keyword)) {
 editedKeywords = [...editedKeywords, keyword];
 }
 };
</script>

<div class="rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] p-5 text-[#141312]">
 <!-- Header -->
 <div class="flex items-center justify-between gap-3 border-0 border-b border-solid border-[#1A1917]/25 pb-3 mb-5">
 <div>
 <h3 class="m-0 text-base font-bold text-[#141312]" style="font-family: Georgia, 'Century Schoolbook', Cambria, serif;">AI Suggested Summary</h3>
 <p class="text-xs text-[#483D36] mt-1">
 Review and approve before adding to legal search
 </p>
 </div>
 <div class="text-right shrink-0">
 <div class="text-[11px] font-mono uppercase tracking-wider text-[#483D36]">AI Confidence</div>
 <div class="text-base font-mono font-bold text-[#67140F]">
 {(confidence * 100).toFixed(0)}%
 </div>
 </div>
 </div>

 <!-- Holding Section -->
 <div class="mb-5">
 <label for="holding-textarea" class="block text-xs font-mono uppercase tracking-wider font-semibold text-[#141312] mb-2">
 Legal Holding
 </label>
 {#if showEditMode}
 <textarea id="holding-textarea"
 bind:value={editedHolding}
 class="w-full rounded-[2px] border border-solid border-[#1A1917] bg-[#FFFFFF] px-3 py-2 text-sm text-[#141312] focus:outline-2 focus:outline-[#67140F]"
 rows="3"
 ></textarea>
 {:else}
 <div class="bg-[#F4F1EA] rounded-[2px] p-3.5 border border-solid border-[#1A1917]">
 <p class="m-0 text-sm text-[#141312] leading-relaxed" style="font-family: Georgia, 'Century Schoolbook', Cambria, serif;">{editedHolding}</p>
 </div>
 {/if}
 </div>

 <!-- Reasoning Section -->
 <div class="mb-5">
 <label for="reasoning-textarea" class="block text-xs font-mono uppercase tracking-wider font-semibold text-[#141312] mb-2">
 Reasoning
 </label>
 {#if showEditMode}
 <textarea id="reasoning-textarea"
 bind:value={editedReasoning}
 class="w-full rounded-[2px] border border-solid border-[#1A1917] bg-[#FFFFFF] px-3 py-2 text-sm text-[#141312] focus:outline-2 focus:outline-[#67140F]"
 rows="4"
 ></textarea>
 {:else}
 <div class="bg-[#F4F1EA] rounded-[2px] p-3.5 border border-solid border-[#1A1917]">
 <p class="m-0 text-sm text-[#141312] whitespace-pre-wrap leading-relaxed" style="font-family: Georgia, 'Century Schoolbook', Cambria, serif;">{editedReasoning}</p>
 </div>
 {/if}
 </div>

 <!-- Citations Section -->
 <div class="mb-5">
 <span class="block text-xs font-mono uppercase tracking-wider font-semibold text-[#141312] mb-2">
 Citations
 </span>
 <div class="space-y-2">
 {#each editedCitations as citation, index (index)}
 <div class="flex items-center justify-between bg-[#F4F1EA] p-3 rounded-[2px] border border-solid border-[#1A1917]">
 <div class="flex-1 min-w-0">
 <p class="m-0 text-sm font-semibold text-[#67140F]">{citation.text}</p>
 {#if citation.caseId}
 <p class="m-0 mt-0.5 text-xs font-mono text-[#483D36]">Case ID: {citation.caseId}</p>
 {/if}
 </div>
 {#if showEditMode}
 <button
 type="button"
 onclick={() => removeCitation(index)}
 class="ml-2 cursor-pointer text-[#67140F] underline hover:text-[#141312] text-xs font-mono font-semibold"
 >
 Remove
 </button>
 {/if}
 </div>
 {/each}
 </div>
 </div>

 <!-- Keywords Section -->
 <div class="mb-5">
 <span class="block text-xs font-mono uppercase tracking-wider font-semibold text-[#141312] mb-2">
 Keywords
 </span>
 <div class="flex flex-wrap gap-2">
 {#each editedKeywords as keyword, index (index)}
 <div class="flex items-center gap-2 bg-[#F4F1EA] border border-solid border-[#1A1917] px-2.5 py-1 rounded-[2px]">
 <span class="text-xs font-mono text-[#141312]">{keyword}</span>
 {#if showEditMode}
 <button
 type="button"
 onclick={() => removeKeyword(index)}
 class="cursor-pointer text-[#67140F] hover:text-[#141312] font-bold"
 >
 ×
 </button>
 {/if}
 </div>
 {/each}
 </div>
 </div>

 <!-- Edit Mode Toggle -->
 <div class="mb-5">
 <button
 type="button"
 onclick={() => (showEditMode = !showEditMode)}
 class="cursor-pointer text-xs font-mono uppercase tracking-wider font-semibold text-[#67140F] underline hover:text-[#141312]"
 >
 {showEditMode ? 'Done Editing' : 'Edit Summary'}
 </button>
 </div>

 <!-- Actions -->
 <div class="flex gap-2.5">
 <button
 type="button"
 onclick={handleApprove}
 disabled={isApproving}
 class="flex-1 cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#1A1917] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#FAF8F3] transition-colors hover:bg-[#342D26] disabled:cursor-not-allowed disabled:opacity-50"
 >
 {isApproving ? 'Approving...' : 'Approve & Save'}
 </button>
 <button
 type="button"
 onclick={ onReject }
 class="cursor-pointer rounded-[2px] border border-solid border-[#67140F] bg-[#FAF8F3] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#67140F] transition-colors hover:bg-[#FAECEB]"
 >
 Reject
 </button>
 </div>
</div>

<style>
 /* Additional styles if needed */
</style>




