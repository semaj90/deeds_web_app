<script lang="ts">
  import { onMount } from 'svelte';
  import { invalidate } from '$app/navigation';
  import { Tabs } from 'bits-ui';
  import type { PageData } from './$types';
  import OpenSpecAwarenessPanel from '$lib/components/atlas/OpenSpecAwarenessPanel.svelte';
  import CapabilityCensusPanel from '$lib/components/atlas/CapabilityCensusPanel.svelte';
  import CommunityOrbitPanel from '$lib/components/atlas/CommunityOrbitPanel.svelte';

  let { data }: { data: PageData } = $props();
  let streamState = $state<'connecting' | 'live' | 'reconnecting'>('connecting');
  let lastRefresh = $state(Date.now());

  const completionPercent = $derived(
    data.board.summary.total > 0
      ? Math.min(100, Math.max(0, Math.round((data.board.summary.proven / data.board.summary.total) * 1000) / 10))
      : 0
  );

  const missingReports = $derived(data.board.reports.filter((report) => !report.exists));
  const lookup = $derived(data.taskReceipt.result);

  onMount(() => {
    const source = new EventSource('/atlas/studio/openspec/events');
    source.addEventListener('ready', () => (streamState = 'live'));
    source.addEventListener('changed', async () => {
      streamState = 'live';
      lastRefresh = Date.now();
      await invalidate('atlas:openspec-board');
    });
    source.onerror = () => (streamState = 'reconnecting');
    return () => source.close();
  });

  function stateTone(state: string) {
    if (state === 'PROVEN') return 'ok';
    if (state === 'ACTIONABLE') return 'action';
    if (state.startsWith('WAITING_')) return 'warn';
    if (state === 'DEFERRED' || state === 'SUPERSEDED') return 'muted';
    return 'neutral';
  }

  function formatAge(ms: number) {
    if (!ms) return 'missing';
    const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    return `${Math.round(minutes / 60)}h ago`;
  }
</script>

<svelte:head>
  <title>Parent Atlas · OpenSpec Board</title>
  <meta name="description" content="SSR Parent Atlas OpenSpec execution-controller, blocker, cluster and actionable-work board." />
</svelte:head>

<div class="board-shell keep-dark-shell">
  <header class="hero">
    <div>
      <p class="eyebrow">PARENT ATLAS · OPENSPEC EXECUTION CONTROL</p>
      <h1>Completion Board</h1>
      <p class="lede">Server-rendered projection of the read-only execution controller. Reports remain authority; PostgreSQL history and recommendation signals remain downstream projections.</p>
    </div>
    <div class="hero-actions">
      <a href="/atlas/studio">Studio</a>
      <a href="/atlas/runs">Agent runs</a>
      <a href="/atlas/studio/openspec/kanban">Daily Kanban</a>
      <span class:live={streamState === 'live'} class="stream">● {streamState}</span>
    </div>
  </header>

  <section class="summary">
    <article><small>TOTAL LEDGER</small><strong>{data.board.summary.total.toLocaleString()}</strong></article>
    <article><small>PROVEN</small><strong>{data.board.summary.proven.toLocaleString()}</strong></article>
    <article class="action-card"><small>ACTIONABLE</small><strong>{data.board.summary.actionable.toLocaleString()}</strong></article>
    <article><small>WAITING</small><strong>{data.board.summary.waiting.toLocaleString()}</strong></article>
    <article><small>DEFERRED</small><strong>{(data.board.summary.deferred + data.board.summary.superseded).toLocaleString()}</strong></article>
    <article><small>WRITES</small><strong>{data.board.summary.writesPerformed ? 'YES' : 'NO'}</strong></article>
  </section>

  <section class="panel progress-panel">
    <div class="panel-head">
      <div><p class="eyebrow">LEDGER COMPLETENESS · NOT SCHEDULER PRIORITY</p><h2>{completionPercent}% proven</h2></div>
      <span class:stale={data.board.freshness.stale} class="machine">{data.board.freshness.newestReport ?? 'no report'} · {formatAge(data.board.freshness.newestMtimeMs)}</span>
    </div>
    <label class="progress-label" for="openspec-ledger-progress">Verified ledger progress · {completionPercent}%</label>
    <progress id="openspec-ledger-progress" class="progress" value={completionPercent} max={100}>
      {completionPercent}% proven
    </progress>
  </section>

  <section class="panel evidence-panel" aria-label="OpenSpec evidence fabric health">
    <div class="panel-head">
      <div><p class="eyebrow">EVF READ-ONLY PROJECTION</p><h2>Evidence health</h2></div>
      <span class={`state ${data.evidenceHealth.status.includes('PROVEN') ? 'ok' : 'warn'}`}>{data.evidenceHealth.status}</span>
    </div>
    <p class="health-copy">Claims remain in <code>tasks.md</code>. Proof is derived only from revision-bound receipts; this panel cannot update tasks, PostgreSQL, Redis, or vector projections.</p>
    <div class="health-summary">
      <article><small>CHECKED CLAIMS</small><strong>{(data.evidenceHealth.claims.checked ?? 0).toLocaleString()}</strong><span>{(data.evidenceHealth.claims.checkedWithEvidence ?? 0).toLocaleString()} with evidence</span></article>
      <article><small>CLAIM-ONLY</small><strong>{(data.evidenceHealth.claims.checkedWithoutEvidence ?? 0).toLocaleString()}</strong><span>checked without proof</span></article>
      <article><small>MISSING IDS</small><strong>{(data.evidenceHealth.identity.taskIdMissing ?? 0).toLocaleString()}</strong><span>identity debt</span></article>
      <article><small>DUPLICATE IDS</small><strong>{(data.evidenceHealth.identity.duplicateTaskIds ?? 0).toLocaleString()}</strong><span>requires reconciliation</span></article>
      <article><small>ORPHAN RECEIPTS</small><strong>{(data.evidenceHealth.receipts.orphan ?? 0).toLocaleString()}</strong><span>not admissible as proof</span></article>
      <article><small>STALE / NO REVISION</small><strong>{(data.evidenceHealth.receipts.staleOrMissingRevision ?? 0).toLocaleString()}</strong><span>revision gate open</span></article>
    </div>
    <div class="reconciliation-strip">
      <div><small>WORKBOARD PARITY</small><strong>{data.evidenceHealth.workboard.status}</strong><span>{data.evidenceHealth.workboard.exactSourceRefJoinCount.toLocaleString()} exact source-line joins</span></div>
      <div><small>BOARD-ONLY</small><strong>{data.evidenceHealth.workboard.boardOnlyCount.toLocaleString()}</strong><span>not represented by EVF cards</span></div>
      <div><small>EVF-ONLY</small><strong>{data.evidenceHealth.workboard.evidenceOnlyCount.toLocaleString()}</strong><span>not represented by board</span></div>
      <div><small>DONE WITHOUT PROOF</small><strong>{data.evidenceHealth.workboard.doneWithoutProvenCount.toLocaleString()}</strong><span>must not be promoted</span></div>
      <div><small>OPEN BUT PROVEN</small><strong>{data.evidenceHealth.workboard.openWithProvenCount.toLocaleString()}</strong><span>mutation candidate only</span></div>
    </div>
    <div class="health-columns">
      <div class="health-box">
        <div class="health-box-head"><strong>Proof states</strong><span class="machine">{data.evidenceHealth.proof.predicateCount.toLocaleString()} predicates</span></div>
        {#each Object.entries(data.evidenceHealth.proof.states) as [state, count]}
          <div class="health-row"><span>{state}</span><strong>{count.toLocaleString()}</strong></div>
        {:else}<p class="empty">No predicate-resolution report is available.</p>{/each}
      </div>
      <div class="health-box">
        <div class="health-box-head"><strong>Dependency graph</strong><span class="machine">canonical graph semantics</span></div>
        <div class="health-row"><span>nodes</span><strong>{(data.evidenceHealth.graph.nodes ?? 0).toLocaleString()}</strong></div>
        <div class="health-row"><span>resolved edges</span><strong>{(data.evidenceHealth.graph.edges ?? 0).toLocaleString()}</strong></div>
        <div class="health-row"><span>unresolved edges</span><strong>{(data.evidenceHealth.graph.unresolvedEdges ?? 0).toLocaleString()}</strong></div>
        <div class="health-row"><span>cycles</span><strong>{(data.evidenceHealth.graph.cycles ?? 0).toLocaleString()}</strong></div>
      </div>
      <div class="health-box">
        <div class="health-box-head"><strong>EVF gates</strong><span class="machine">writes disabled</span></div>
        {#each data.evidenceHealth.stages as stage (stage.id)}
          <div class="health-row stage-row"><span>{stage.id}</span><strong>{stage.status}</strong></div>
        {:else}<p class="empty">Run the health compiler to populate stage status.</p>{/each}
      </div>
    </div>
    <div class="readiness" aria-label="Pipeline readiness">
      {#each data.evidenceReadiness as chip (chip.id)}
        <span class={`chip ${chip.tone}`} title={chip.report}><small>{chip.label}</small><strong>{chip.status}</strong></span>
      {/each}
    </div>
    <div class="contract"><strong>Revision: {data.evidenceHealth.source.workspaceRevision?.slice(0, 24) ?? 'unavailable'}</strong><p>{data.evidenceHealth.contracts.authoritativeSurface}; canonical representation {data.evidenceHealth.contracts.canonicalVector} ({data.evidenceHealth.contracts.vectorDimension} dimensions).</p><small>Health report checksum {data.evidenceHealth.sha256?.slice(0, 16) ?? '—'} · promotion eligible: {data.evidenceHealth.promotionEligible ? 'yes' : 'no'}.</small></div>
  </section>

  <OpenSpecAwarenessPanel awareness={data.awareness} />
  <section class="notice" aria-label="Utility helper readiness">
    <strong>Utility helpers: {data.awareness.utilityHelpers.status}</strong>
    <span>{data.awareness.utilityHelpers.helperCount} audited · {data.awareness.utilityHelpers.waiting} gated · canonical writes disabled.</span>
  </section>
  {#if data.capabilityCensus}
    <CapabilityCensusPanel census={data.capabilityCensus} />
  {/if}

  {#if missingReports.length}
    <section class="notice warn">
      <strong>{missingReports.length} optional/expected report(s) are not present.</strong>
      <span>{missingReports.map((x) => x.name).join(', ')}</span>
    </section>
  {/if}

  <section class="panel receipt-panel" aria-labelledby="task-receipt-title">
    <h2 id="task-receipt-title">Task receipts</h2>
    <form method="GET" action="/atlas/studio/openspec">
      <label for="task-receipt-key">Exact OpenSpec task key</label>
      <div class="receipt-search">
        <input id="task-receipt-key" name="task" value={data.taskReceipt.query} maxlength="512"
          placeholder="parent-atlas-versioned-doc-intelligence:DOC-DEMAND-03B" required />
        <button type="submit">Find task</button>
      </div>
    </form>
    {#if lookup?.status === 'FOUND'}
      <h3>{lookup.task.text}</h3>
      <dl class="receipt-details">
        <dt>Task key</dt><dd>{lookup.task.key}</dd>
        <dt>Ledger status</dt><dd>{lookup.task.checkboxState}</dd>
        <dt>Source</dt><dd><code>{lookup.task.sourceRef}</code></dd>
        <dt>Task revision</dt><dd><code>{lookup.task.revision}</code></dd>
      </dl>
      {#if lookup.current}
        <h3>Latest attempt for this revision</h3>
        <p>{lookup.current.result}{lookup.current.blockerClass !== 'NONE' ? ` · ${lookup.current.blockerClass}` : ''}</p>
        {#if lookup.current.validationsPassed.length}
          <h4>Reported validations</h4>
          <ul>{#each lookup.current.validationsPassed as validation}<li>{validation}</li>{/each}</ul>
        {/if}
        {#if lookup.current.evidenceRefs.length}
          <h4>Reported evidence references</h4>
          <ul>{#each lookup.current.evidenceRefs as ref}<li><code>{ref}</code></li>{/each}</ul>
        {/if}
        {#if lookup.current.missingPreconditions.length}
          <h4>Missing preconditions</h4>
          <ul>{#each lookup.current.missingPreconditions as prerequisite}<li>{prerequisite}</li>{/each}</ul>
        {/if}
      {:else}
        <p>No validation attempt recorded for this revision.</p>
      {/if}
      {#if lookup.staleCount}
        <p>{lookup.staleCount} stale {lookup.staleCount === 1 ? 'attempt from another revision' : 'attempts from other revisions'}.</p>
      {/if}
    {:else if lookup}
      <p role="status">
        {#if lookup.status === 'STALE_SNAPSHOT'}
          The workboard snapshot is stale. Refresh it to look up receipts for the latest task revision.
        {:else if lookup.status === 'NOT_FOUND'}No task matches that exact key.
        {:else if lookup.status === 'AMBIGUOUS'}More than one task matches that key.
        {:else if lookup.status === 'INVALID_KEY'}Enter a valid task key.
        {:else}The workboard or task source is unavailable.{/if}
      </p>
    {/if}
  </section>

  <Tabs.Root value="actionable" class="tabs">
    <Tabs.List class="tab-list" aria-label="OpenSpec board views">
      <Tabs.Trigger value="actionable">Actionable</Tabs.Trigger>
      <Tabs.Trigger value="blockers">Blockers</Tabs.Trigger>
      <Tabs.Trigger value="topics">Topics</Tabs.Trigger>
      <Tabs.Trigger value="changes">Changes</Tabs.Trigger>
      <Tabs.Trigger value="reports">Reports</Tabs.Trigger>
      <Tabs.Trigger value="orbit">Community Orbit</Tabs.Trigger>
    </Tabs.List>

    <Tabs.Content value="actionable" class="panel tab-panel">
      <div class="panel-head"><div><p class="eyebrow">ONLY RUNNABLE WORK</p><h2>Actionable tasks</h2></div><span class="machine">selection authority remains upstream</span></div>
      <div class="task-list">
        {#each data.board.tasks.filter((task) => task.state === 'ACTIONABLE').slice(0, 250) as task (task.id)}
          <article>
            <span class={`state ${stateTone(task.state)}`}>{task.state}</span>
            <div><strong>{task.title}</strong><small>{task.changeId} · {task.topic}{task.priority ? ` · ${task.priority}` : ''}</small></div>
          </article>
        {:else}<p class="empty">No ACTIONABLE rows were found in the current report projection.</p>{/each}
      </div>
    </Tabs.Content>

    <Tabs.Content value="blockers" class="panel tab-panel">
      <div class="panel-head"><div><p class="eyebrow">RELEASE-EVENT AWARE</p><h2>Blocker groups</h2></div></div>
      <div class="blocker-grid">
        {#each data.board.blockers as blocker (blocker.key)}
          <article><strong>{blocker.count.toLocaleString()}</strong><h3>{blocker.key}</h3><p>{blocker.meaning ?? 'No meaning recorded'}</p><small>owner: {blocker.owner ?? 'unresolved'}</small><small>release: {blocker.releaseEvent ?? 'not recorded'}</small><small>retry: {blocker.retryPolicy ?? 'not recorded'}</small></article>
        {:else}<p class="empty">No blocker audit rows found.</p>{/each}
      </div>
    </Tabs.Content>

    <Tabs.Content value="topics" class="panel tab-panel">
      <div class="panel-head"><div><p class="eyebrow">DETERMINISTIC ONTOLOGY CLUSTERING</p><h2>Topics & concepts</h2></div><span class="machine">advisory navigation only</span></div>
      <div class="contract"><strong>Topic identity readiness</strong><p>{data.awareness.topicIdentities.status} · {data.awareness.topicIdentities.uniqueTopicIds} topic UUIDs · {data.awareness.topicIdentities.uniqueTitleIds} compatibility title IDs.</p><small>Derived report only; canonical authority: {data.awareness.topicIdentities.canonicalAuthority ? 'enabled' : 'disabled'}; writes: {data.awareness.topicIdentities.writesPerformed ? 'enabled' : 'disabled'}.</small></div>
      <div class="topic-grid">
        {#each data.clusters as cluster (cluster.id)}
          <article>
            <div class="topic-head"><strong>{cluster.label}</strong><b>{cluster.count}</b></div>
            <small>{cluster.actionable} actionable · {cluster.waiting} waiting · {cluster.proven} proven</small>
            <p>{cluster.concepts.join(' · ')}</p>
            <div class="chips">{#each cluster.changes.slice(0, 6) as change}<span>{change}</span>{/each}</div>
          </article>
        {/each}
      </div>
    </Tabs.Content>

    <Tabs.Content value="changes" class="panel tab-panel">
      <div class="panel-head"><div><p class="eyebrow">TASK DENSITY</p><h2>Most represented OpenSpec changes</h2></div></div>
      <div class="change-list">
        {#each data.topChanges as change, index (change.changeId)}
          <article><b>{index + 1}</b><span>{change.changeId}</span><strong>{change.count}</strong></article>
        {/each}
      </div>
    </Tabs.Content>

    <Tabs.Content value="reports" class="panel tab-panel">
      <div class="panel-head"><div><p class="eyebrow">SERVER-ONLY FILE READS</p><h2>Report provenance</h2></div><span class="machine">checksum {data.board.semanticChecksum.slice(0, 12)}</span></div>
      <div class="report-list">
        {#each data.board.reports as report (report.name)}
          <article class:missing={!report.exists}><div><strong>{report.name}</strong><small>{report.exists ? `${report.size.toLocaleString()} bytes · ${formatAge(report.mtimeMs)}` : 'not present'}</small></div><code>{report.sha256?.slice(0, 16) ?? '—'}</code></article>
        {/each}
      </div>
      <div class="contract"><strong>Persistence contract</strong><p>{data.persistence.authority}; {data.persistence.postgresRole}. Browser writes: {data.persistence.writesPerformed ? 'enabled' : 'disabled'}.</p><p>Referenced source files discovered from current task rows: {data.referencedFileCount}.</p></div>
    </Tabs.Content>
      <Tabs.Content value="orbit" class="tab-panel">
      <CommunityOrbitPanel />
    </Tabs.Content>
  </Tabs.Root>

  <footer>
    <span>SSR snapshot → report-change SSE → SvelteKit invalidate → fresh server snapshot</span>
    <span>last UI refresh {new Date(lastRefresh).toLocaleTimeString()}</span>
  </footer>
</div>

<style>
  .receipt-panel{padding:16px;margin-bottom:16px;overflow-wrap:anywhere}
  .receipt-search{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
  .receipt-search input,.receipt-search button{border:1px solid var(--line);border-radius:8px;background:#142334;color:#eaf5ff;padding:.6rem}
  .receipt-search input{flex:1;min-width:min(100%,18rem)}
  .receipt-search button{cursor:pointer}
  .receipt-details{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 12px}
  .receipt-details dd{margin:0}
  :global(body){margin:0;background:#070d14;color:#eaf5ff;font-family:Inter,system-ui,sans-serif}:global(*){box-sizing:border-box}:global(:root){--line:#8bcfff25;--panel:#0d1824;--muted:#8399aa;--cyan:#4ae5ff;--green:#65ed83;--red:#ff8d98;--amber:#f2d46c;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .board-shell{max-width:1680px;margin:auto;padding:24px}.hero{display:flex;justify-content:space-between;gap:20px;align-items:end;margin-bottom:18px}.eyebrow{margin:0;color:#7890a3;font:800 .65rem var(--mono);letter-spacing:.12em}.hero h1{font-size:clamp(2.4rem,5vw,5rem);line-height:.95;margin:.3rem 0}.lede{max-width:900px;color:#91a6b7}.hero-actions{display:flex;gap:8px;align-items:center}.hero-actions a{border:1px solid var(--line);border-radius:9px;background:#142334;color:#eaf5ff;padding:.65rem .8rem;text-decoration:none}.stream{font:700 .7rem var(--mono);color:var(--amber)}.stream.live{color:var(--green)}
  .summary{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-bottom:12px}.summary article,.panel,.notice{border:1px solid var(--line);border-radius:14px;background:linear-gradient(180deg,#0e1a27,#0a141e)}.summary article{padding:13px}.summary small{display:block;color:var(--muted);font:.58rem var(--mono)}.summary strong{display:block;margin-top:5px;font-size:1.25rem}.summary .action-card{border-color:#4ae5ff55;box-shadow:inset 0 0 30px #4ae5ff08}
  .panel{padding:16px;margin-bottom:12px}.panel-head{display:flex;justify-content:space-between;gap:16px;align-items:start}.panel h2{margin:.15rem 0 .65rem}.machine{font:.68rem var(--mono);color:var(--muted)}.machine.stale{color:var(--amber)}.progress-label{display:block;margin:0 0 6px;color:var(--muted);font:.68rem var(--mono)}.progress{display:block;width:100%;height:8px;border:0;border-radius:999px;overflow:hidden;background:#142536;appearance:none}.progress::-webkit-progress-bar{border-radius:999px;background:#142536}.progress::-webkit-progress-value{border-radius:999px;background:linear-gradient(90deg,#2aa6ff,#56edbe)}.progress::-moz-progress-bar{border-radius:999px;background:linear-gradient(90deg,#2aa6ff,#56edbe)}.notice{padding:12px 14px;margin-bottom:12px}.notice.warn{border-color:#f2d46c55}.notice span{display:block;color:var(--muted);margin-top:4px}
  .health-copy{color:#9aafbd;margin:.2rem 0 14px;max-width:980px}.health-copy code{color:#d9efff}.health-summary{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}.health-summary article{padding:10px;border:1px solid #ffffff0c;border-radius:10px;background:#09131c}.health-summary small{display:block;color:var(--muted);font:.57rem var(--mono)}.health-summary strong{display:block;margin-top:4px;font-size:1.15rem}.health-summary span{display:block;color:#7890a3;font-size:.68rem;margin-top:3px}.health-columns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:10px}.health-box{padding:11px;border:1px solid #ffffff0c;border-radius:10px;background:#09131c}.health-box-head{display:flex;justify-content:space-between;gap:8px;margin-bottom:7px}.health-row{display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-top:1px solid #ffffff0b;font:.68rem var(--mono)}.health-row span{color:#9aafbd}.health-row strong{color:#d9efff;text-align:right}.readiness{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.chip{display:grid;gap:2px;padding:7px 10px;border:1px solid #ffffff0c;border-radius:10px;background:#09131c;font:.64rem var(--mono)}.chip small{color:var(--muted)}.chip.blocked strong{color:var(--amber)}.chip.ok strong{color:var(--green)}.chip.unknown strong{color:var(--muted)}.stage-row strong{max-width:65%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--amber)}
  .reconciliation-strip{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:10px}.reconciliation-strip>div{padding:10px;border:1px dashed #f2d46c33;border-radius:10px;background:#19170d}.reconciliation-strip small{display:block;color:var(--muted);font:.57rem var(--mono)}.reconciliation-strip strong{display:block;margin-top:4px;font-size:.9rem;color:var(--amber);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.reconciliation-strip span{display:block;color:#9aafbd;font-size:.65rem;margin-top:3px}
  .tab-list{display:flex;gap:7px;overflow:auto;margin:0 0 10px}.tab-list :global(button){border:1px solid var(--line);border-radius:9px;background:#101d2a;color:#a9bdcb;padding:.6rem .78rem;font:700 .7rem var(--mono);cursor:pointer}.tab-list :global(button[data-state='active']){color:#041219;background:var(--cyan);border-color:var(--cyan)}.tab-panel{min-height:380px}
  .task-list{display:grid;gap:7px}.task-list article{display:grid;grid-template-columns:max-content 1fr;gap:11px;align-items:start;padding:10px;border:1px solid #ffffff0c;border-radius:10px;background:#09131c}.task-list strong{display:block}.task-list small{color:var(--muted)}.state{font:700 .6rem var(--mono);padding:.28rem .38rem;border-radius:6px;border:1px solid var(--line)}.state.ok{color:var(--green)}.state.action{color:var(--cyan)}.state.warn{color:var(--amber)}.state.muted{color:var(--muted)}
  .blocker-grid,.topic-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.blocker-grid article,.topic-grid article{padding:13px;border:1px solid #ffffff0c;border-radius:12px;background:#09131c}.blocker-grid h3{margin:.2rem 0}.blocker-grid p,.topic-grid p{color:#9aafbd}.blocker-grid small{display:block;color:var(--muted);margin-top:3px}.topic-head{display:flex;justify-content:space-between}.topic-grid small{color:var(--muted)}.chips{display:flex;flex-wrap:wrap;gap:5px}.chips span{font:.6rem var(--mono);padding:.25rem .35rem;border:1px solid var(--line);border-radius:5px;color:#a9bdcb}
  .change-list,.report-list{display:grid;gap:6px}.change-list article,.report-list article{display:grid;grid-template-columns:40px 1fr max-content;gap:10px;padding:9px;border-bottom:1px solid #ffffff0d}.report-list article{grid-template-columns:1fr max-content}.report-list small{display:block;color:var(--muted)}.report-list code{font: .68rem var(--mono);color:#7aa6bd}.report-list .missing{opacity:.55}.contract{margin-top:18px;padding:12px;border:1px dashed var(--line);border-radius:10px;color:#9aafbd}.contract p{margin:.35rem 0}.empty{color:var(--muted)}footer{display:flex;justify-content:space-between;gap:12px;color:#6f8799;font:.65rem var(--mono);padding:10px 2px}
  @media(max-width:1100px){.health-summary{grid-template-columns:repeat(3,1fr)}.reconciliation-strip{grid-template-columns:repeat(3,1fr)}.health-columns{grid-template-columns:1fr}}
  @media(max-width:900px){.hero{align-items:start;flex-direction:column}.summary{grid-template-columns:repeat(2,1fr)}.health-summary,.reconciliation-strip{grid-template-columns:repeat(2,1fr)}.blocker-grid,.topic-grid{grid-template-columns:1fr}footer{flex-direction:column}}
</style>
