<script lang="ts">
  // CASE-SCENE-E2E-03: one list per source clock, never merged. Offsets are previews and are not saved.
  import { onMount } from 'svelte';
  import type { CaseSourceTimelineV1 } from '$lib/server/scene/load-case-source-timeline-v1.js';

  let { caseId }: { caseId: string } = $props();

  type Reply = Omit<CaseSourceTimelineV1, 'timeline'> & { timeline: CaseSourceTimelineV1['timeline'] | null; error: string | null };
  let reply = $state<Reply | null>(null);
  let message = $state('');
  let busy = $state(false);
  let from = $state('');
  let to = $state('');
  let statedSeconds = $state<number | null>(null);
  let matchSeconds = $state<number | null>(null);
  let rationale = $state('');

  const lanes = $derived(reply?.timeline?.lanes ?? []);
  const offsets = $derived(reply?.timeline?.offsets ?? []);
  const options = $derived(lanes.flatMap((lane) => lane.events.map((event) => ({
    key: `${lane.laneId}|${event.eventId}`, lane, event,
    text: `${title(lane.laneId)}: ${event.label} (${clock(event.startMs)})`,
  }))));
  const fromOption = $derived(options.find((option) => option.key === from));
  const toOption = $derived(options.find((option) => option.key === to));
  const ready = $derived(!!fromOption && !!toOption && fromOption.lane.laneId !== toOption.lane.laneId && rationale.trim().length > 0);

  const title = (laneId: string) => reply?.laneTitles[laneId] ?? laneId;
  const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${((ms % 60_000) / 1000).toFixed(1).padStart(4, '0')}`;
  const toMs = (seconds: number | null) => (seconds == null ? null : Math.round(seconds * 1000));

  async function load(init?: RequestInit) {
    busy = true;
    message = '';
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/source-timeline`, init);
      const next = await response.json() as Reply;
      if (next.error) message = next.error;
      if (next.timeline) reply = next;
    } catch {
      message = 'Source timeline unavailable';
    } finally {
      busy = false;
    }
  }

  function preview() {
    if (!fromOption || !toOption) return;
    void load({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposals: [{
        proposalId: crypto.randomUUID(),
        from: { laneId: fromOption.lane.laneId, eventId: fromOption.event.eventId, edge: 'start' },
        to: { laneId: toOption.lane.laneId, eventId: toOption.event.eventId, edge: 'start' },
        fromSourceRevision: fromOption.lane.sourceRevision,
        toSourceRevision: toOption.lane.sourceRevision,
        statedOffsetMs: toMs(statedSeconds),
        matchUncertaintyMs: toMs(matchSeconds),
        rationale: rationale.trim(),
      }] }),
    });
  }

  onMount(() => void load());
</script>

<section class="source-timeline" aria-labelledby="source-timeline-title" data-testid="case-source-timeline">
  <header class="st-header">
    <div class="st-header-row">
      <span class="st-badge">Source Clocks</span>
      <h2 id="source-timeline-title">Source timelines</h2>
    </div>
    <p class="st-intro">Each source keeps its own clock. Times in different lists cannot be compared until a reviewer accepts an offset.</p>
  </header>

  <div class="st-body">
    {#if message}<p class="st-alert" role="alert">{message}</p>{/if}
    {#if busy && !reply}<p class="st-status" role="status">Loading sources…</p>{/if}

    <div class="st-lanes">
      {#each lanes as lane (lane.laneId)}
        <article class="st-lane" data-lane={lane.laneId}>
          <div class="st-lane-head">
            <h3>{title(lane.laneId)}</h3>
            <small>
              {lane.sourceKind} · {lane.timeBasis === 'MEDIA_ELAPSED' ? 'time from start of file' : lane.timeBasis.toLowerCase().replaceAll('_', ' ')}
              · uncertainty {lane.uncertaintyMs === null ? 'unknown' : `±${lane.uncertaintyMs} ms`}
            </small>
          </div>
          <ol class="st-events">
            {#each lane.events as event (event.eventId)}
              <li class="st-event">
                <time>{clock(event.startMs)}–{clock(event.endMs)}</time>
                <span class="st-event-label">{event.label}</span>
              </li>
            {/each}
          </ol>
        </article>
      {:else}
        {#if reply}<p class="st-empty">No approved video events in this case yet.</p>{/if}
      {/each}
    </div>

    {#if reply?.excludedEvidenceIds.length}
      <p class="st-note">{reply.excludedEvidenceIds.length} video(s) left out: their events do not match the current file.</p>
    {/if}
    {#if reply?.truncated}<p class="st-note">Only the first 32 videos are shown.</p>{/if}

    {#if lanes.length > 1}
      <form class="st-form" onsubmit={(event) => { event.preventDefault(); preview(); }}>
        <div class="st-form-head">
          <h3>Try a clock offset</h3>
          <p>Pick one event from each of two sources that you think start at the same instant.</p>
        </div>
        <div class="st-form-grid">
          <label><span>First source event</span>
            <select bind:value={from}><option value="">Choose</option>{#each options as option (option.key)}<option value={option.key}>{option.text}</option>{/each}</select>
          </label>
          <label><span>Second source event</span>
            <select bind:value={to}><option value="">Choose</option>{#each options as option (option.key)}<option value={option.key}>{option.text}</option>{/each}</select>
          </label>
          <label><span>Offset in seconds (blank: work it out from the two events)</span><input type="number" step="0.001" bind:value={statedSeconds} /></label>
          <label><span>How far off could the match be, in seconds (blank: unknown)</span><input type="number" min="0" step="0.001" bind:value={matchSeconds} /></label>
        </div>
        <label><span>Why these are the same instant</span><input bind:value={rationale} maxlength="1000" /></label>
        <div>
          <button type="submit" class="st-submit" disabled={!ready || busy}>Preview offset</button>
        </div>
      </form>
    {/if}

    {#each offsets as offset (offset.proposalId)}
      <p class="st-preview" role="status" data-testid="offset-preview">
        Preview, not saved or accepted: {title(offset.toLaneId)} time = {title(offset.fromLaneId)} time
        {offset.offsetMs < 0 ? '−' : '+'} {Math.abs(offset.offsetMs) / 1000} s,
        uncertainty {offset.uncertaintyMs === null ? 'unknown' : `±${offset.uncertaintyMs / 1000} s`}. The lists stay separate.
      </p>
    {/each}
  </div>
</section>

<style>
  .source-timeline {
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #FAF8F3;
    color: #141312;
    font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
  }
  .st-header {
    padding: 0.9rem 1rem;
    background: #F4F1EA;
    border-bottom: 1px solid #1A1917;
  }
  .st-header-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem;
  }
  .st-badge {
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #1A1917;
    color: #FAF8F3;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.62rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 0.15rem 0.45rem;
  }
  .st-header h2 {
    margin: 0;
    font-family: 'Century Schoolbook', Georgia, Cambria, serif;
    font-size: 1.05rem;
    font-weight: 700;
    color: #141312;
  }
  .st-intro {
    margin: 0.35rem 0 0;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.88rem;
    line-height: 1.55;
    color: #342D26;
  }
  .st-body {
    display: grid;
    gap: 0.9rem;
    padding: 1rem;
    min-width: 0;
  }
  .st-lanes {
    display: grid;
    gap: 0.75rem;
    min-width: 0;
  }
  .st-lane {
    min-width: 0;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #FAF8F3;
    overflow: hidden;
  }
  .st-lane-head {
    padding: 0.6rem 0.85rem;
    background: #F4F1EA;
    border-bottom: 1px solid rgba(26, 25, 23, 0.25);
  }
  .st-lane-head h3 {
    margin: 0;
    font-family: 'Century Schoolbook', Georgia, Cambria, serif;
    font-size: 0.95rem;
    font-weight: 700;
    color: #141312;
    overflow-wrap: anywhere;
  }
  .st-lane-head small {
    display: block;
    margin-top: 0.15rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.68rem;
    color: #483D36;
    overflow-wrap: anywhere;
  }
  .st-events {
    list-style: none;
    margin: 0;
    padding: 0.5rem 0.85rem;
    display: grid;
    gap: 0.45rem;
  }
  .st-event {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    padding: 0.35rem 0;
    border-bottom: 1px solid rgba(26, 25, 23, 0.12);
    min-width: 0;
  }
  .st-event:last-child { border-bottom: 0; }
  .st-event time {
    flex: 0 0 auto;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #F4F1EA;
    padding: 0.1rem 0.35rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.7rem;
    font-weight: 600;
    color: #141312;
  }
  .st-event-label {
    flex: 1 1 12rem;
    min-width: 0;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.9rem;
    line-height: 1.5;
    color: #141312;
    overflow-wrap: anywhere;
  }
  .st-form {
    display: grid;
    gap: 0.65rem;
    padding: 0.85rem;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #F4F1EA;
    min-width: 0;
  }
  .st-form-head h3 {
    margin: 0;
    font-family: 'Century Schoolbook', Georgia, Cambria, serif;
    font-size: 0.95rem;
    color: #141312;
  }
  .st-form-head p {
    margin: 0.2rem 0 0;
    font-size: 0.82rem;
    color: #342D26;
  }
  .st-form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 0.6rem;
  }
  .st-form label {
    display: grid;
    gap: 0.25rem;
    font-size: 0.76rem;
    font-weight: 600;
    color: #141312;
    min-width: 0;
  }
  .st-form select,
  .st-form input {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    padding: 0.4rem 0.55rem;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #FAF8F3;
    color: #141312;
    font: inherit;
    font-weight: 400;
  }
  .st-submit {
    cursor: pointer;
    padding: 0.4rem 0.85rem;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #1A1917;
    color: #FAF8F3;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .st-submit:hover:not(:disabled) { background: #67140F; border-color: #67140F; }
  .st-submit:disabled { opacity: 0.5; cursor: not-allowed; }
  .st-alert { margin: 0; color: #67140F; font-size: 0.85rem; font-weight: 600; }
  .st-status, .st-empty, .st-note { margin: 0; font-size: 0.85rem; color: #483D36; }
  .st-preview {
    margin: 0;
    padding: 0.65rem 0.85rem;
    border: 1px solid #8A5A00;
    border-radius: 2px;
    background: #FCF5E6;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.88rem;
    line-height: 1.5;
    color: #141312;
  }
</style>
