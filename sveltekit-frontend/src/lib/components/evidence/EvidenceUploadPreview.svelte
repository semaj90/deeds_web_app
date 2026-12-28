<script lang="ts">


 // Migrated to $effect

 interface Props {
 evidenceId: string;
	fileName: string;
 documentType: string;
	confidence?: number | null;
	metadata?: Record<string, unknown> | null;
 onGenerateSummary: () => void;
 onReject: () => void;
 isGenerating?: boolean;
 }

	let { evidenceId, fileName, documentType, confidence = null, metadata = null, onGenerateSummary, onReject, isGenerating = false }: Props = $props();

 let extractedText = $state('');
 let showFullText = $state(false);
	let validConfidence = $derived(typeof confidence === 'number' && Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : null);
	let fileSizeMb = $derived.by(() => {
		const rawSize = metadata?.fileSize ?? metadata?.sizeBytes ?? metadata?.size;
		const bytes = typeof rawSize === 'number' ? rawSize : typeof rawSize === 'string' && rawSize.trim() ? Number(rawSize) : Number.NaN;
		return Number.isFinite(bytes) && bytes >= 0 ? (bytes / 1024 / 1024).toFixed(2) : null;
	});
	let pageCount = $derived.by(() => {
		const rawCount = metadata?.pageCount;
		const count = typeof rawCount === 'number' ? rawCount : typeof rawCount === 'string' && rawCount.trim() ? Number(rawCount) : Number.NaN;
		return Number.isFinite(count) && count > 0 ? Math.trunc(count) : null;
	});

 $effect(() => {

 (async () => {
 // Extract preview from metadata
		if (typeof metadata?.extractedText === 'string') {
			extractedText = metadata.extractedText;
 }

})();
 });

	const confidenceColor = (conf: number | null) => {
		if (conf === null) return 'text-[#66564b]';
		if (conf >= 0.9) return 'text-[#17634a]';
		if (conf >= 0.7) return 'text-[#805a0a]';
		return 'text-[#a32929]';
 };

 const truncateText = (text: string, length = 300) => {
 return text.length > length ? text.substring(0, length) + '...' : text;
 };
</script>

<div class="rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] p-5 text-[#141312]">
 <!-- Header -->
 <div class="flex items-start justify-between gap-3 border-0 border-b border-solid border-[#1A1917]/25 pb-3 mb-4">
 <div class="min-w-0">
 <h3 class="m-0 text-base font-bold text-[#141312] break-words" style="font-family: Georgia, 'Century Schoolbook', Cambria, serif;">{fileName}</h3>
 <p class="text-xs font-mono uppercase tracking-wider text-[#483D36] mt-1">
 Uploaded • Pending Review
 </p>
 </div>
 <div class="text-right shrink-0">
 <div class="text-[11px] font-mono uppercase tracking-wider text-[#483D36]">Classification</div>
 <div class="text-sm font-bold text-[#67140F]">{documentType}</div>
 <div class={`text-xs font-mono font-medium ${confidenceColor(validConfidence)}`}>
 {validConfidence === null ? 'Not scored' : `${Math.round(validConfidence * 100)}% confidence`}
 </div>
 </div>
 </div>

 <!-- Extracted Text Preview -->
 <div class="mb-5">
 <h4 class="text-xs font-mono uppercase tracking-wider font-semibold text-[#141312] mb-2">Extracted Text Preview</h4>
 <div class="bg-[#F4F1EA] rounded-[2px] p-3.5 max-h-48 overflow-y-auto border border-solid border-[#1A1917]">
 <p class="m-0 text-xs text-[#141312] whitespace-pre-wrap font-mono leading-relaxed">
 {extractedText ? (showFullText ? extractedText : truncateText(extractedText)) : 'No extracted text is available yet.'}
 </p>
 </div>
 {#if extractedText.length > 300}
 <button
 type="button"
 onclick={() => (showFullText = !showFullText)}
 class="text-xs font-mono font-semibold text-[#67140F] underline hover:text-[#141312] mt-2 cursor-pointer"
 >
 {showFullText ? 'Show less' : 'Show more'}
 </button>
 {/if}
 </div>

 <!-- Metadata -->
 <div class="grid grid-cols-2 gap-3 mb-5 text-xs border-0 border-t border-b border-solid border-[#1A1917]/20 py-2.5">
 <div>
 <span class="font-mono uppercase tracking-wider text-[#483D36]">File Size:</span>
 <span class="font-mono font-semibold text-[#141312] ml-2">
 {fileSizeMb === null ? 'Unknown' : `${fileSizeMb} MB`}
 </span>
 </div>
 <div>
 <span class="font-mono uppercase tracking-wider text-[#483D36]">Pages:</span>
 <span class="font-mono font-semibold text-[#141312] ml-2">
 {pageCount ?? 'Not available'}
 </span>
 </div>
 </div>

 <!-- Actions -->
 <div class="flex gap-2.5">
 <button
 type="button"
 onclick={onGenerateSummary}
 disabled={isGenerating}
 class="flex-1 cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#1A1917] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#FAF8F3] transition-colors hover:bg-[#342D26] disabled:cursor-not-allowed disabled:opacity-50"
 >
 {isGenerating ? 'Generating...' : 'Generate Suggested Summary'}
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



