<script lang="ts">
  import { onMount } from 'svelte';
  import { invalidate } from '$app/navigation';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  let stream = $state('connecting');
  const labels: Record<string,string> = {
    BACKLOG:'Backlog / unknown', READY_FOR_REVIEW:'Ready for review',
    SCHEDULER_SELECTED:'Selected (not running)', BLOCKED:'Blocked',
    PROOF_OR_OWNER_REVIEW:'Proof / owner review', CHECKED_CLAIM:'Checked claim (not verified)',
    HISTORICAL:'Deferred / historical'
  };
  function pageHref(n:number) {
    return '?' + new URLSearchParams({q:data.board.query,lane:data.board.lane,page:String(n)}).toString();
  }
  onMount(() => {
    const events = new EventSource('/atlas/studio/openspec/events');
    events.addEventListener('ready', () => { stream = 'live'; });
    events.addEventListener('changed', () => { stream = 'live'; void invalidate('atlas:openspec-board'); });
    events.onerror = () => { stream = 'reconnecting'; };
    return () => events.close();
  });
</script>
<svelte:head><title>Parent Atlas · Daily Kanban</title></svelte:head>
<main class="shell">
  <header>
    <div><p class="eyebrow">PARENT ATLAS / DAILY GRAPHIFY</p><h1>Engineering Kanban</h1>
      <p>Read-only projection of the canonical OpenSpec workboard. No drag-to-complete or execution grants.</p></div>
    <a href="/atlas/studio/openspec">Completion board ↗</a>
  </header>
  <section class="stats" aria-label="Snapshot summary">
    <div><small>Total ledger</small><strong>{data.board.total.toLocaleString()}</strong></div>
    <div><small>Matching tasks</small><strong>{data.board.matched.toLocaleString()}</strong></div>
    <div><small>Report stream</small><strong>{stream}</strong></div>
    <div><small>Authority</small><strong>Read only</strong></div>
  </section>
  <p class="checksum">Snapshot: <code>{data.snapshotChecksum}</code></p>
  <form method="GET">
    <label>Task text / source / identity <input name="q" value={data.board.query} maxlength="256" placeholder="Graphify, GPU, schema..." /></label>
    <label>Lane <select name="lane" value={data.board.lane}><option value="">All lanes</option>{#each data.board.domains as lane}<option value={lane}>{lane}</option>{/each}</select></label>
    <button type="submit">Filter</button><a href="?">Clear</a>
  </form>
  <p class="note">Filter uses literal case-insensitive matching, not BM25 or semantic retrieval. Live GPU, graph, cache and schema metrics are not attached yet.</p>
  <nav aria-label="Kanban pagination">
    {#if data.board.page > 1}<a href={pageHref(data.board.page-1)}>Previous</a>{/if}
    <span>Page {data.board.page} of {data.board.pages} · up to {data.board.perColumn} cards per column</span>
    {#if data.board.page < data.board.pages}<a href={pageHref(data.board.page+1)}>Next</a>{/if}
  </nav>
  <div class="board">
    {#each data.board.columns as column (column.column)}
      <section class="column">
        <h2>{labels[column.column]} <span>{column.count.toLocaleString()}</span></h2>
        {#each column.cards as card (card.stableKey)}
          <article>
            <small>{card.change} · P{card.priority}</small>
            <h3>{card.text}</h3>
            <p class="source">{card.source}:{card.line}</p>
            <p>{card.lane} · {card.gateState}</p>
            {#if card.blocker}<p class="blocked">{card.blocker}</p>{/if}
            <details><summary>Task evidence &amp; dependencies</summary>
              <p>Revision: <code>{card.taskRevision}</code></p>
              <p>Task: <code>{card.stableKey}</code></p>
              <p>Scheduler: {card.schedulerPermission}</p>
              <p>Dependencies: {card.dependencies === null ? 'Unknown' : card.dependencies.length}</p>
              {#if card.dependencies?.length}<ul>{#each card.dependencies as dependency}<li>{dependency}</li>{/each}</ul>{/if}
              <a href={'/atlas/studio/openspec?task='+encodeURIComponent(card.stableKey)}>Inspect existing receipt view ↗</a>
            </details>
          </article>
        {:else}<p class="note">No cards on this page.</p>{/each}
      </section>
    {/each}
  </div>
</main>
<style>
  .shell{max-width:100%;padding:1.5rem;color:#182437;background:#f6f8fb;min-height:100vh}
  header{display:flex;justify-content:space-between;gap:1rem;align-items:flex-start}h1{font-size:1.8rem;margin:.25rem 0}p{margin:.4rem 0}
  .eyebrow,small,.note,.checksum{font-size:.8rem;color:#526278}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.65rem;margin:1.25rem 0}.stats>div{background:white;border:1px solid #dce3eb;border-radius:8px;padding:.8rem}.stats strong{display:block;font-size:1.15rem;margin-top:.2rem}
  form,nav{display:flex;flex-wrap:wrap;align-items:end;gap:.75rem;margin:1rem 0}label{display:grid;gap:.3rem;font-size:.85rem}input,select,button{font:inherit;padding:.5rem .7rem;border:1px solid #cbd5e1;border-radius:6px;background:white;color:#182437}button{cursor:pointer;background:#234c78;color:white}
  .board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(265px,1fr);gap:.8rem;overflow-x:auto;padding-bottom:1rem}.column{background:#eef2f7;border:1px solid #dce3eb;border-radius:10px;padding:.7rem;min-height:200px}.column h2{font-size:.95rem;display:flex;justify-content:space-between;gap:.4rem;margin:.2rem 0 .8rem}.column h2 span{color:#526278}
  article{background:white;border:1px solid #dce3eb;border-radius:7px;padding:.75rem;margin-bottom:.65rem;overflow-wrap:anywhere}article h3{font-size:.92rem;line-height:1.45;margin:.45rem 0}article p,details{font-size:.8rem}.source{color:#526278}.blocked{color:#943f24}a{color:#24578c;text-decoration:underline}summary{cursor:pointer}code{overflow-wrap:anywhere}.checksum{overflow-wrap:anywhere}
</style>
