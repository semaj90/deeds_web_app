<!-- Case Timeline Component for Legal AI App -->
<script module lang="ts">
  export interface TimelineEvent { id: string, date: Date;
    title: string;
    description?: string;
	type: 'filing' | 'hearing' | 'evidence' | 'meeting' | 'deadline' | 'decision' | 'milestone';
    status: 'completed' | 'pending' | 'overdue' | 'cancelled';
    participants?: string[];
    documents?: string[];
    location?: string;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    metadata?: Record<string, unknown>;
  }
</script>

<script lang="ts">
  import { cn } from '$lib/utils';

  interface Props {
    caseId?: string;
    caseName?: string;
    events?: TimelineEvent[];
    showFutureEvents?: boolean;
    compactMode?: boolean;
    interactive?: boolean;
    onEventClick?: (e: TimelineEvent) => void;
    onAddEvent?: () => void;
    class?: string;
  }

  let {
    caseId = '',
    caseName = '',
    events = [],
    showFutureEvents = true,
    compactMode = false,
    interactive = true,
    onEventClick,
    onAddEvent,
    class: className = ''
  }: Props = $props();

  let activeFilter = $state<'all' | 'evidence' | 'filings' | 'deadlines' | 'decisions'>('all');

  // Sort events by date (reactive)
  let baseEvents = $derived.by(() => {
    const now = new Date();
    const filtered = showFutureEvents ? events : events.filter((ev) => ev.date <= now);
    return [...filtered].sort((a, b) => b.date.getTime() - a.date.getTime());
  });

  const filterCounts = $derived({
    all: baseEvents.length,
    evidence: baseEvents.filter((e) => e.type === 'evidence').length,
    filings: baseEvents.filter((e) => e.type === 'filing' || e.type === 'hearing' || e.type === 'meeting').length,
    deadlines: baseEvents.filter((e) => e.type === 'deadline' || e.status === 'overdue').length,
    decisions: baseEvents.filter((e) => e.type === 'decision' || e.type === 'milestone').length,
  });

  let sortedEvents = $derived.by(() => {
    switch (activeFilter) {
      case 'evidence':
        return baseEvents.filter((e) => e.type === 'evidence');
      case 'filings':
        return baseEvents.filter((e) => e.type === 'filing' || e.type === 'hearing' || e.type === 'meeting');
      case 'deadlines':
        return baseEvents.filter((e) => e.type === 'deadline' || e.status === 'overdue');
      case 'decisions':
        return baseEvents.filter((e) => e.type === 'decision' || e.type === 'milestone');
      default:
        return baseEvents;
    }
  });

  // Event type configurations (crisp editorial dot + label, no cartoon emoji bubbles)
  const eventConfig = {
    filing: { label: 'FILING', dot: '#245F9E', chip: 'border-[#245F9E] text-[#245F9E] bg-[#eef4fb]' },
    hearing: { label: 'HEARING', dot: '#245F9E', chip: 'border-[#245F9E] text-[#245F9E] bg-[#eef4fb]' },
    evidence: { label: 'EVIDENCE', dot: '#166534', chip: 'border-[#166534] text-[#166534] bg-[#eef7f1]' },
    meeting: { label: 'CONFERENCE', dot: '#8A5A00', chip: 'border-[#8A5A00] text-[#8A5A00] bg-[#fcf5e6]' },
    deadline: { label: 'DEADLINE', dot: '#67140F', chip: 'border-[#67140F] text-[#67140F] bg-[#faeceb]' },
    decision: { label: 'DECISION', dot: '#1A1917', chip: 'border-[#1A1917] text-[#141312] bg-[#f4f1ea]' },
    milestone: { label: 'ANCHOR', dot: '#1A1917', chip: 'border-[#1A1917] text-[#141312] bg-[#f4f1ea]' }
  } as const;

  // Status configurations
  const statusConfig = {
    completed: { label: 'VERIFIED', className: 'bg-[#166534] text-[#faf8f3] border-[#166534]' },
    pending: { label: 'PENDING', className: 'bg-[#fcf5e6] text-[#8A5A00] border-[#8A5A00]' },
    overdue: { label: 'CONFLICT / OVERDUE', className: 'bg-[#67140F] text-[#faf8f3] border-[#67140F]' },
    cancelled: { label: 'WITHDRAWN', className: 'bg-[#f4f1ea] text-[#6B6150] border-[#6B6150]' }
  } as const;

  function formatDate(date: Date): string {
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }).toUpperCase();
  }

  function formatTime(date: Date): string {
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function isToday(date: Date): boolean {
    const today = new Date();
    return date.toDateString() === today.toDateString();
  }

  function handleEventClick(event: TimelineEvent) {
    if (interactive && onEventClick) {
      onEventClick(event);
    }
  }

  function handleKeydown(e: KeyboardEvent, event: TimelineEvent) {
    if (!interactive) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onEventClick?.(event);
    }
  }
</script>

<section class={cn('case-timeline w-full min-w-0 max-w-full rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] text-[#141312]', className)} aria-label="Case Evidentiary Timeline">
  <!-- Editorial Header Bar -->
  <header class="flex flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-[#1A1917] bg-[#F4F1EA] px-4 py-3">
    <div class="flex min-w-0 flex-wrap items-center gap-2.5">
      <span class="shrink-0 rounded-[2px] border border-solid border-[#1A1917] bg-[#1A1917] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#FAF8F3]">
        Chronological Record
      </span>
      <h3 class="m-0 font-serif text-base font-bold tracking-[0.01em] text-[#141312]">
        Case Timeline
      </h3>
      <span class="min-w-0 truncate font-mono text-[11px] uppercase tracking-[0.04em] text-[#483D36]">
        {caseName}{caseId ? ` · #${caseId.slice(-8)}` : ''} · {baseEvents.length} {baseEvents.length === 1 ? 'event' : 'events'}
      </span>
    </div>
    {#if onAddEvent && interactive}
      <button
        type="button"
        onclick={onAddEvent}
        class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[2px] border border-solid border-[#1A1917] bg-[#1A1917] px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[#FAF8F3] transition-colors hover:bg-[#67140F] hover:border-[#67140F]"
      >
        + Anchor Event
      </button>
    {/if}
  </header>

  <!-- Filter Pill Strip -->
  <div class="flex flex-wrap items-center gap-1.5 border-0 border-b border-solid border-[#1A1917]/20 bg-[#FAF8F3] px-4 py-2.5" role="tablist" aria-label="Filter timeline events">
    {#each ([
      ['all', `All Events (${filterCounts.all})`],
      ['evidence', `Evidence (${filterCounts.evidence})`],
      ['filings', `Filings & Hearings (${filterCounts.filings})`],
      ['deadlines', `Deadlines / Conflicts (${filterCounts.deadlines})`],
      ['decisions', `Decisions & Anchors (${filterCounts.decisions})`],
    ] as const) as [key, label]}
      <button
        type="button"
        role="tab"
        aria-selected={activeFilter === key}
        onclick={() => (activeFilter = key)}
        class={cn(
          'cursor-pointer rounded-[2px] border border-solid px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.02em] transition-colors',
          activeFilter === key
            ? 'border-[#1A1917] bg-[#1A1917] text-[#FAF8F3]'
            : 'border-[#1A1917]/40 bg-[#FAF8F3] text-[#141312] hover:border-[#1A1917] hover:bg-[#F4F1EA]'
        )}
      >
        {label}
      </button>
    {/each}
  </div>

  <!-- Timeline Body -->
  <div class="relative min-w-0 p-4">
    {#if sortedEvents.length === 0}
      <div class="rounded-[2px] border border-dashed border-[#1A1917]/40 bg-[#F4F1EA]/60 px-4 py-10 text-center">
        <p class="m-0 font-serif text-sm text-[#483D36]">
          {activeFilter === 'all' ? 'No timeline events recorded for this dossier yet.' : 'No events match this filter.'}
        </p>
        {#if activeFilter !== 'all'}
          <button
            type="button"
            onclick={() => (activeFilter = 'all')}
            class="mt-3 cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[#141312] hover:bg-[#F4F1EA]"
          >
            Show all events
          </button>
        {:else if onAddEvent}
          <button
            type="button"
            onclick={onAddEvent}
            class="mt-3 cursor-pointer rounded-[2px] border border-solid border-[#1A1917] bg-[#FAF8F3] px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[#141312] hover:bg-[#F4F1EA]"
          >
            Add the first event
          </button>
        {/if}
      </div>
    {:else}
      <div class="relative space-y-3 pl-7">
        <!-- Crisp vertical editorial rail -->
        <div class="timeline-rail pointer-events-none absolute bottom-2 left-[9px] top-2 w-px bg-[#1A1917]/40" aria-hidden="true"></div>

        {#each sortedEvents as event (event.id)}
          {@const config = eventConfig[event.type]}
          {@const status = statusConfig[event.status]}
          {@const isConflict = event.status === 'overdue' || event.priority === 'critical'}
          <div
            class={cn('relative min-w-0', interactive && 'cursor-pointer group')}
            role="button"
            tabindex="0"
            aria-label="Open event {event.title}"
            onclick={() => handleEventClick(event)}
            onkeydown={(e) => handleKeydown(e, event)}
          >
            <!-- Minimal geometric node on rail -->
            <span
              class="timeline-node absolute -left-[22px] top-4 z-10 h-3 w-3 rounded-full border-2 border-solid border-[#FAF8F3] ring-1 ring-[#1A1917]"
              style="background: {isConflict ? '#67140F' : config.dot};"
              aria-hidden="true"
            ></span>

            <!-- Editorial Event Card -->
            <article
              class={cn(
                'min-w-0 max-w-full rounded-[2px] border border-solid bg-[#FAF8F3] transition-colors',
                isConflict ? 'border-[#67140F] bg-[#fdf8f7]' : 'border-[#1A1917]',
                interactive && (isConflict ? 'group-hover:bg-[#faeceb]' : 'group-hover:bg-[#F4F1EA]'),
                compactMode ? 'p-3' : 'p-4'
              )}
            >
              <!-- Meta Header Row -->
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span class={cn('rounded-[2px] border border-solid px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em]', isConflict ? 'border-[#67140F] bg-[#67140F] text-[#FAF8F3]' : 'border-[#1A1917] bg-[#1A1917] text-[#FAF8F3]')}>
                    {formatTime(event.date)} · {formatDate(event.date)}{isToday(event.date) ? ' · TODAY' : ''}
                  </span>
                  <span class={cn('rounded-[2px] border border-solid px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em]', config.chip)}>
                    {config.label}
                  </span>
                  {#if event.priority && event.priority !== 'medium'}
                    <span
                      class={cn(
                        'rounded-[2px] border border-solid px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em]',
                        event.priority === 'critical' && 'border-[#67140F] bg-[#faeceb] text-[#67140F]',
                        event.priority === 'high' && 'border-[#8A5A00] bg-[#fcf5e6] text-[#8A5A00]',
                        event.priority === 'low' && 'border-[#6B6150] bg-[#f4f1ea] text-[#6B6150]'
                      )}
                    >
                      {event.priority.toUpperCase()}
                    </span>
                  {/if}
                </div>
                <span class={cn('shrink-0 rounded-[2px] border border-solid px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em]', status.className)}>
                  {status.label}
                </span>
              </div>

              <!-- Serif Legal Title -->
              <h4 class={cn('timeline-event-title m-0 mt-2.5 font-bold text-[#141312]', compactMode ? 'text-[0.95rem]' : 'text-[1.08rem]')}>
                {event.title}
              </h4>

              <!-- Serif Reading Description -->
              {#if event.description && !compactMode}
                <p class="timeline-event-desc m-0 mt-1.5 max-w-[70ch] text-[#342D26]">
                  {event.description}
                </p>
              {/if}

              <!-- Structured Metadata Footer -->
              {#if !compactMode && (event.participants?.length || event.documents?.length || event.location)}
                <div class="timeline-event-meta mt-3 grid grid-cols-1 gap-3 border-0 border-t border-solid border-[#1A1917]/20 pt-2.5 md:grid-cols-3">
                  {#if event.participants?.length}
                    <div class="min-w-0">
                      <span class="block font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6B6150]">Participants</span>
                      <div class="mt-0.5 space-y-0.5 text-xs text-[#141312]">
                        {#each event.participants as participant}
                          <div class="break-words">{participant}</div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                  {#if event.documents?.length}
                    <div class="min-w-0">
                      <span class="block font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6B6150]">Anchored Exhibits</span>
                      <div class="mt-0.5 space-y-0.5 font-mono text-xs text-[#67140F]">
                        {#each event.documents as docRef}
                          <div class="break-words">{docRef}</div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                  {#if event.location}
                    <div class="min-w-0">
                      <span class="block font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6B6150]">Location</span>
                      <div class="mt-0.5 break-words text-xs text-[#141312]">{event.location}</div>
                    </div>
                  {/if}
                </div>
              {/if}
            </article>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</section>

<style>
  .case-timeline {
    box-sizing: border-box;
    font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
  }

  .timeline-event-title {
    font-family: 'Century Schoolbook', Georgia, Cambria, serif;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .timeline-event-desc {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.92rem;
    line-height: 1.65;
    overflow-wrap: anywhere;
  }

  .timeline-event-meta {
    font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
  }
</style>
