<!-- Session 93r18: Fixed Phase 99 corruption. Session 93r22: Wired to /citations (Knowledge Base precedents). -->
<!-- Legal Precedent Card for Legal: AI, App -->
<script lang="ts">
  import Icon from '$lib/components/ui/Icon.svelte';
  import { cn } from '$lib/utils';
  interface LegalPrecedent {
    id: string, caseNumber: string, caseName: string, court: string, jurisdiction: 'federal' | 'state' | 'local' | 'international',date: Date, judge: string, summary: string, keyIssues: string[],
    holding: string, reasoning: string[],
    legalAreas: string[],
    citations: number, relevanceScore: number; // 0-100
    similarityScore?: number; // 0-100 for current case relevance
    precedentType: 'binding' | 'persuasive' | 'distinguishable';
    overruled?: boolean
    overruledBy?: string
    relatedCases?: string[];
    sourceUrl?: string
    pdfUrl?: string}
  interface LegalPrecedentCardProps { precedent: LegalPrecedent
    currentCaseId?: string
    showRelevanceScore?: boolean
    showSimilarityScore?: boolean
    expandable?: boolean
    interactive?: boolean
    onViewFull?: (precedent: LegalPrecedent) => void
    onAddToCase?: (precedent: LegalPrecedent) => void
    onViewRelated?: (caseId: string) => void
    class?: string}
  let {
    precedent,
    currentCaseId,
    showRelevanceScore = true,
    showSimilarityScore = false,
    expandable = true,
    interactive = true,
    onViewFull,
    onAddToCase,
    onViewRelated,
    class: className = ''
  }: LegalPrecedentCardProps = $props();
  let expanded = $state<boolean>(false);
  // Precedent type configurations (crisp editorial badges)
  const precedentTypeConfig = {
    binding: {
      label: 'Binding Precedent',
      className: 'bg-[#166534] text-[#FAF8F3] border-[#166534]',
      priority: 1
    },
    persuasive: {
      label: 'Persuasive Authority',
      className: 'bg-[#eef4fb] text-[#245F9E] border-[#245F9E]',
      priority: 2
    },
    distinguishable: {
      label: 'Distinguishable',
      className: 'bg-[#fcf5e6] text-[#8A5A00] border-[#8A5A00]',
      priority: 3
    }
  };
  // Jurisdiction configurations
  const jurisdictionConfig = {
    federal: { label: 'Federal', icon: 'scale', color: 'text-[#245F9E]' },
    state: { label: 'State', icon: 'map-pin', color: 'text-[#166534]' },
    local: { label: 'Local', icon: 'map-pin', color: 'text-[#8A5A00]' },
    international: { label: 'International', icon: 'scale', color: 'text-[#245F9E]' }
  };
  // Reactive derived values (avoid using {@const} in template)
  const relevanceLevel = $derived.by(() => {
    if (precedent.relevanceScore >= 90) return 'high';
    if (precedent.relevanceScore >= 70) return 'medium';
    return 'low';
  });
  const similarityLevel = $derived.by(() => {
    if (precedent.similarityScore == null) return null;
    if (precedent.similarityScore >= 80) return 'high';
    if (precedent.similarityScore >= 60) return 'medium';
    return 'low';
  });
  const jurisdictionInfo = $derived(jurisdictionConfig[precedent.jurisdiction] ?? { label: '', icon: 'scale', color: '' });
  function formatDate(date: Date): string {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })}
  function getAgeInYears(date: Date): number {
    const now = new Date();
    const d = new Date(date);
    return now.getFullYear() - d.getFullYear()}
  function truncateText(text: string, maxLength: number): string {
    if (!text) return '';
    if (text.length <= maxLength) return text
    return text.substring(0, maxLength).trim() + '...'}

</script>
<div
  class={cn(
    'legal-precedent-card min-w-0 max-w-full rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] text-[#141312] overflow-hidden',
    interactive && 'hover:border-[#67140F] transition-colors',
    precedent.overruled && 'opacity-80',
    className
  )}
>
  <!-- Card Header -->
  <div class="border-0 border-b border-solid border-[#1A1917]/25 bg-[#F4F1EA] p-4">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 flex-1">
        <h3 class="precedent-title m-0 text-[1.08rem] font-bold text-[#141312]">
          {precedent.caseName}
        </h3>
        <div class="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-xs text-[#483D36]">
          <span>{precedent.caseNumber}</span>
          <span>•</span>
          <span>{precedent.court}</span>
        </div>
      </div>
      <!-- Precedent Type Badge -->
      <span
        class={cn(
          'shrink-0 rounded-[2px] border border-solid px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em]',
          precedentTypeConfig[precedent.precedentType].className
        )}
      >
        {precedentTypeConfig[precedent.precedentType].label}
      </span>
    </div>
    <!-- Metadata Row -->
    <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#483D36]">
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex items-center gap-1">
          <Icon name={jurisdictionInfo.icon} class={cn('w-3 h-3', jurisdictionInfo.color)} />
          {jurisdictionInfo.label}
        </div>
        <div class="flex items-center gap-1">
          <Icon name="calendar" class="w-3 h-3" />
          {formatDate(precedent.date)}
          <span class="text-[#6B6150]">({getAgeInYears(precedent.date)} yrs)</span>
        </div>
        <div class="flex items-center gap-1">
          <Icon name="trending-up" class="w-3 h-3" />
          {precedent.citations} citations
        </div>
      </div>
      <!-- Scores -->
      <div class="flex flex-wrap items-center gap-3">
        {#if showSimilarityScore && precedent.similarityScore !== undefined}
          <div class="flex items-center gap-1">
            <span class="text-[#6B6150]">Similarity:</span>
            <span
              class={cn(
                'font-bold',
                similarityLevel === 'high'
                  ? 'text-[#166534]'
                  : similarityLevel === 'medium'
                  ? 'text-[#8A5A00]'
                  : 'text-[#67140F]'
              )}
            >
              {precedent.similarityScore}%
            </span>
          </div>
        {/if}
        {#if showRelevanceScore}
          <div class="flex items-center gap-1">
            <Icon name="star" class="w-3 h-3" />
            <span
              class={cn(
                'font-bold',
                relevanceLevel === 'high'
                  ? 'text-[#166534]'
                  : relevanceLevel === 'medium'
                  ? 'text-[#8A5A00]'
                  : 'text-[#67140F]'
              )}
            >
              {precedent.relevanceScore}%
            </span>
          </div>
        {/if}
      </div>
    </div>
  </div>
  <!-- Card Body -->
  <div class="p-4">
    <!-- Summary -->
    <div class="mb-4">
      <p class="precedent-prose m-0 text-[#141312]">
        {expanded ? precedent.summary : truncateText(precedent.summary, 200)}
      </p>
    </div>
    <!-- Key Issues -->
    <div class="mb-4">
      <h4 class="m-0 mb-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6150]">Key Issues</h4>
      <div class="flex flex-wrap gap-1.5">
        {#each Array.isArray(precedent.keyIssues.slice(0, expanded ? undefined : 3)) ? precedent.keyIssues.slice(0, expanded ? undefined : 3) : [] as issue}
          <span
            class="rounded-[2px] border border-solid border-[#1A1917] bg-[#F4F1EA] px-2 py-0.5 font-mono text-[11px] text-[#141312]"
          >
            {issue}
          </span>
        {/each}
        {#if !expanded && precedent.keyIssues.length > 3}
          <span
            class="rounded-[2px] border border-solid border-[#1A1917]/40 bg-[#FAF8F3] px-2 py-0.5 font-mono text-[11px] text-[#483D36]"
          >
            +{precedent.keyIssues.length - 3} more
          </span>
        {/if}
      </div>
    </div>
    <!-- Legal Areas -->
    <div class="mb-4">
      <h4 class="m-0 mb-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6150]">Legal Areas</h4>
      <div class="flex flex-wrap gap-1.5">
        {#each Array.isArray(precedent.legalAreas.slice(0, expanded ? undefined : 4)) ? precedent.legalAreas.slice(0, expanded ? undefined : 4) : [] as area}
          <span
            class="rounded-[2px] border border-solid border-[#1A1917]/40 bg-[#FAF8F3] px-2 py-0.5 font-mono text-[11px] text-[#342D26]"
          >
            {area}
          </span>
        {/each}
        {#if !expanded && precedent.legalAreas.length > 4}
          <span
            class="rounded-[2px] border border-solid border-[#1A1917]/40 bg-[#FAF8F3] px-2 py-0.5 font-mono text-[11px] text-[#483D36]"
          >
            +{precedent.legalAreas.length - 4} more
          </span>
        {/if}
      </div>
    </div>
    <!-- Expanded Content -->
    {#if expanded}
      <!-- Holding -->
      <div class="mb-4">
        <h4 class="m-0 mb-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6150]">Holding</h4>
        <p
          class="precedent-prose m-0 rounded-[2px] border border-solid border-[#1A1917] border-l-[3px] border-l-[#67140F] bg-[#F4F1EA] p-3 text-[#141312]"
        >
          {precedent.holding}
        </p>
      </div>
      <!-- Reasoning -->
      <div class="mb-4">
        <h4 class="m-0 mb-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6150]">Reasoning</h4>
        <ul class="m-0 space-y-1.5 p-0 list-none">
          {#each Array.isArray(precedent.reasoning) ? precedent.reasoning : [] as reason}
            <li class="precedent-prose flex items-start gap-2 text-[#342D26]">
              <span class="font-bold text-[#67140F]">•</span>
              <span>{reason}</span>
            </li>
          {/each}
        </ul>
      </div>
      <!-- Judge Information -->
      <div class="mb-2">
        <h4 class="m-0 mb-1 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6150]">Judge</h4>
        <div class="flex items-center gap-2 text-sm text-[#141312]">
          <Icon name="users" class="w-4 h-4" />
          <span>{precedent.judge}</span>
        </div>
      </div>
    {/if}
    <!-- Overruled Warning -->
    {#if precedent.overruled}
      <div class="mb-2 rounded-[2px] border border-solid border-[#67140F] bg-[#faeceb] p-3">
        <div class="flex items-center gap-2 font-mono text-xs font-bold uppercase text-[#67140F]">
          <Icon name="scale" class="w-4 h-4" />
          This precedent has been overruled
        </div>
        {#if precedent.overruledBy}
          <p class="m-0 mt-1 text-xs text-[#67140F]">Overruled by: {precedent.overruledBy}</p>
        {/if}
      </div>
    {/if}
  </div>
  <!-- Card Footer -->
  <div class="border-0 border-t border-solid border-[#1A1917]/25 bg-[#F4F1EA] px-4 py-2.5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <!-- Expand/Collapse -->
      {#if expandable}
        <button
          type="button"
          onclick={() => (expanded = !expanded)}
          class="cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[#141312] hover:bg-[#EBE6DA]"
        >
          {expanded ? 'Show Less' : 'Show More'}
        </button>
      {:else}
        <div></div>
      {/if}
      <!-- Actions -->
      <div class="flex flex-wrap items-center gap-1.5">
        {#if precedent.sourceUrl && interactive}
          <a
            href={precedent.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-2 py-1 font-mono text-[11px] text-[#141312] no-underline hover:bg-[#EBE6DA]"
          >
            <Icon name="external-link" class="w-3 h-3" />
            Source
          </a>
        {/if}
        {#if precedent.pdfUrl && interactive}
          <a
            href={precedent.pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-2 py-1 font-mono text-[11px] text-[#141312] no-underline hover:bg-[#EBE6DA]"
          >
            <Icon name="book-open" class="w-3 h-3" />
            PDF
          </a>
        {/if}
        {#if onViewFull && interactive}
          <button
            type="button"
            onclick={() => onViewFull?.(precedent)}
            class="cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#141312] hover:bg-[#EBE6DA]"
          >
            Full Details
          </button>
        {/if}
        {#if onAddToCase && interactive && currentCaseId}
          <button
            type="button"
            onclick={() => onAddToCase?.(precedent)}
            class="cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#1A1917] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#FAF8F3] hover:bg-[#67140F] hover:border-[#67140F]"
          >
            Add to Case
          </button>
        {/if}
      </div>
    </div>
    <!-- Related Cases -->
    {#if precedent.relatedCases && precedent.relatedCases.length > 0 && expanded}
      <div class="mt-3 border-0 border-t border-solid border-[#1A1917]/20 pt-2.5">
        <h5 class="m-0 mb-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6150]">Related Cases</h5>
        <div class="flex flex-wrap gap-2">
          {#each Array.isArray(precedent.relatedCases.slice(0, 3)) ? precedent.relatedCases.slice(0, 3) : [] as relatedCase}
            <button
              type="button"
              onclick={() => onViewRelated?.(relatedCase)}
              class="cursor-pointer border-0 bg-transparent p-0 font-mono text-xs text-[#67140F] underline hover:text-[#141312]"
            >
              {relatedCase}
            </button>
          {/each}
          {#if precedent.relatedCases.length > 3}
            <span class="font-mono text-xs text-[#6B6150]">
              +{precedent.relatedCases.length - 3} more
            </span>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>
<style>
  .legal-precedent-card {
    box-sizing: border-box;
    font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
    transition: border-color 0.15s ease;
  }
  .precedent-title {
    font-family: 'Century Schoolbook', Georgia, Cambria, serif;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .precedent-prose {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.92rem;
    line-height: 1.65;
    overflow-wrap: anywhere;
  }
</style>




