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

<section class="grid gap-4" aria-labelledby="source-timeline-title" data-testid="case-source-timeline">
  <h2 id="source-timeline-title">Source timelines</h2>
  <p>Each source keeps its own clock. Times in different lists cannot be compared until a reviewer accepts an offset.</p>
  {#if message}<p role="alert">{message}</p>{/if}
  {#if busy && !reply}<p role="status">Loading sources…</p>{/if}

  {#each lanes as lane (lane.laneId)}
    <article data-lane={lane.laneId}>
      <h3>{title(lane.laneId)}</h3>
      <small>
        {lane.sourceKind} · {lane.timeBasis === 'MEDIA_ELAPSED' ? 'time from start of file' : lane.timeBasis.toLowerCase().replaceAll('_', ' ')}
        · uncertainty {lane.uncertaintyMs === null ? 'unknown' : `±${lane.uncertaintyMs} ms`}
      </small>
      <ol>
        {#each lane.events as event (event.eventId)}
          <li><time>{clock(event.startMs)}–{clock(event.endMs)}</time> {event.label}</li>
        {/each}
      </ol>
    </article>
  {:else}
    {#if reply}<p>No approved video events in this case yet.</p>{/if}
  {/each}
  {#if reply?.excludedEvidenceIds.length}
    <p>{reply.excludedEvidenceIds.length} video(s) left out: their events do not match the current file.</p>
  {/if}
  {#if reply?.truncated}<p>Only the first 32 videos are shown.</p>{/if}

  {#if lanes.length > 1}
    <form class="grid gap-2" onsubmit={(event) => { event.preventDefault(); preview(); }}>
      <h3>Try a clock offset</h3>
      <p>Pick one event from each of two sources that you think start at the same instant.</p>
      <label>First source event
        <select bind:value={from}><option value="">Choose</option>{#each options as option (option.key)}<option value={option.key}>{option.text}</option>{/each}</select>
      </label>
      <label>Second source event
        <select bind:value={to}><option value="">Choose</option>{#each options as option (option.key)}<option value={option.key}>{option.text}</option>{/each}</select>
      </label>
      <label>Offset in seconds (blank: work it out from the two events) <input type="number" step="0.001" bind:value={statedSeconds} /></label>
      <label>How far off could the match be, in seconds (blank: unknown) <input type="number" min="0" step="0.001" bind:value={matchSeconds} /></label>
      <label>Why these are the same instant <input bind:value={rationale} maxlength="1000" /></label>
      <button type="submit" disabled={!ready || busy}>Preview offset</button>
    </form>
  {/if}
  {#each offsets as offset (offset.proposalId)}
    <p role="status" data-testid="offset-preview">
      Preview, not saved or accepted: {title(offset.toLaneId)} time = {title(offset.fromLaneId)} time
      {offset.offsetMs < 0 ? '−' : '+'} {Math.abs(offset.offsetMs) / 1000} s,
      uncertainty {offset.uncertaintyMs === null ? 'unknown' : `±${offset.uncertaintyMs / 1000} s`}. The lists stay separate.
    </p>
  {/each}
</section>
