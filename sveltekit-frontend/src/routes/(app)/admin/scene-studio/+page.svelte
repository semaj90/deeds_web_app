<script lang="ts">
  import {
    evaluateDestructiblesAtTimeV1,
    evaluateMoonStateV1,
    evaluateSplineMotionV1,
    evaluateVideoTracksAtTimeV1,
  } from '$lib/client/scenes/scene-timeline-evaluator-v1.js';

  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  type StudioTab = 'ingest' | 'build' | 'preview' | 'search' | 'detective';

  let activeTab = $state<StudioTab>('preview');
  let timelineMs = $state(4000);
  let renderPolicy = $state<'tekken_3d_hybrid' | 'full_3d' | 'impostor_only'>('tekken_3d_hybrid');

  const sampleMoon = {
    start_az_el: [120, 18] as [number, number],
    end_az_el: [145, 32] as [number, number],
    duration_ms: 60000,
    color: '#b8d0ff',
    intensity: 0.45,
  };

  const sampleSpline = {
    id: 'car_pass_01',
    asset_key: 'assets/sedan_n64.glb',
    points: [
      [-15, 0, 4],
      [0, 0, 4],
      [18, 0, 4],
    ] as [number, number, number][],
    t_start_ms: 2000,
    t_end_ms: 7500,
    headlights: true,
  };

  const sampleTracks = [
    { t_ms: 3000, actor_id: 'suspect_a', pos: [1.2, 0, -1.0] as [number, number, number], yaw_rad: 0.8, source_frame: 'keyframes/f_00090.jpg' },
    { t_ms: 8000, actor_id: 'suspect_a', pos: [9.5, 0, -6.4] as [number, number, number], yaw_rad: 0.8, source_frame: 'keyframes/f_00240.jpg' },
  ];

  const sampleDestructibles = [
    { id: 'window_01', intact_key: 'assets/window_intact.glb', shards_key: 'assets/window_shards.glb', trigger_id: 'trig_bullet_01', t_break_ms: 4500 },
  ];

  let moonFrame = $derived(evaluateMoonStateV1(sampleMoon, timelineMs));
  let carFrame = $derived(evaluateSplineMotionV1(sampleSpline, timelineMs));
  let actorFrames = $derived(evaluateVideoTracksAtTimeV1(sampleTracks, timelineMs));
  let destructibleFrames = $derived(evaluateDestructiblesAtTimeV1(sampleDestructibles, timelineMs));
</script>

<svelte:head>
  <title>Admin Scene Studio — Parent Atlas</title>
</svelte:head>

<main class="min-h-screen bg-slate-950 text-slate-100 p-6 space-y-6" data-testid="admin-scene-studio">
  <header class="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
    <div>
      <h1 class="text-2xl font-semibold tracking-tight">Admin Scene Studio</h1>
      <p class="text-sm text-slate-400">
        Deterministic <code>layout.json</code> · SeaweedFS S3 (<code>:8333</code>) · PG18 <code>scene_document_revisions</code>
      </p>
    </div>
    <div class="flex items-center gap-2">
      <label class="text-xs text-slate-400" for="render-policy-select">Render Policy</label>
      <select
        id="render-policy-select"
        class="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm"
        bind:value={renderPolicy}
      >
        <option value="tekken_3d_hybrid">tekken_3d_hybrid</option>
        <option value="full_3d">full_3d</option>
        <option value="impostor_only">impostor_only</option>
      </select>
    </div>
  </header>

  <nav class="flex flex-wrap gap-2" aria-label="Scene studio tabs">
    {#each [
      ['ingest', '1. Media Ingest'],
      ['build', '2. 3D Build Queue'],
      ['preview', '3. Scene & BVH Preview'],
      ['search', '4. Search & Recommendations'],
      ['detective', '5. Detective Mode (CASE-REASONING-01)'],
    ] as [tabId, label]}
      <button
        type="button"
        data-testid={`tab-${tabId}`}
        onclick={() => (activeTab = tabId as StudioTab)}
        class={`rounded px-4 py-2 text-sm font-medium transition ${
          activeTab === tabId
            ? 'bg-amber-500 text-slate-950'
            : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
        }`}
      >
        {label}
      </button>
    {/each}
  </nav>

  {#if activeTab === 'ingest'}
    <section class="rounded-lg border border-slate-800 bg-slate-900/60 p-5 space-y-2" data-testid="panel-ingest">
      <h2 class="text-lg font-medium">Media Ingest (sharp + ffmpeg -> SeaweedFS atlas-artifacts)</h2>
      <p class="text-sm text-slate-400">Uploads raw evidence frames and keyframes under <code>cases/{'{case_id}'}/raw/</code> with SHA-256 receipts.</p>
    </section>
  {:else if activeTab === 'build'}
    <section class="rounded-lg border border-slate-800 bg-slate-900/60 p-5 space-y-2" data-testid="panel-build">
      <h2 class="text-lg font-medium">3D Build Queue (ComfyUI + Blender 4.3 headless)</h2>
      <p class="text-sm text-slate-400">Triggers Depth Anything V2 Small (Apache-2.0) / Blender 4.3 <code>.glb</code> baking and stores SHA-256 in PG18.</p>
    </section>
  {:else if activeTab === 'preview'}
    <section class="rounded-lg border border-slate-800 bg-slate-900/60 p-5 space-y-4" data-testid="panel-preview">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <h2 class="text-lg font-medium">Deterministic Timeline &amp; PS1 Ordering-Table Preview</h2>
        <span class="text-xs font-mono text-amber-400" data-testid="timeline-readout">t = {timelineMs} ms · policy = {renderPolicy}</span>
      </div>

      <div class="space-y-1">
        <label class="text-xs text-slate-400" for="timeline-scrubber">Timeline Scrubber (0 – 10,000 ms)</label>
        <input
          id="timeline-scrubber"
          data-testid="timeline-scrubber"
          type="range"
          min="0"
          max="10000"
          step="250"
          bind:value={timelineMs}
          class="w-full accent-amber-500"
        />
      </div>

      <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-4 text-xs font-mono">
        <div class="rounded border border-slate-800 bg-slate-950 p-3">
          <div class="text-slate-400 mb-1">Moon Cycle</div>
          <div>az={moonFrame.azimuthDeg.toFixed(1)}° el={moonFrame.elevationDeg.toFixed(1)}°</div>
        </div>
        <div class="rounded border border-slate-800 bg-slate-950 p-3">
          <div class="text-slate-400 mb-1">Spline: {carFrame.id}</div>
          <div>active={String(carFrame.active)} pos=[{carFrame.position.map((n) => n.toFixed(1)).join(', ')}]</div>
        </div>
        <div class="rounded border border-slate-800 bg-slate-950 p-3">
          <div class="text-slate-400 mb-1">Actors ({actorFrames.length})</div>
          {#each actorFrames as actor}
            <div>{actor.id}: [{actor.position.map((n) => n.toFixed(1)).join(', ')}]</div>
          {/each}
        </div>
        <div class="rounded border border-slate-800 bg-slate-950 p-3" data-testid="destructible-card">
          <div class="text-slate-400 mb-1">Destructibles ({destructibleFrames.length})</div>
          {#each destructibleFrames as d}
            <div>{d.id}: {d.state}</div>
          {/each}
        </div>
      </div>
    </section>
  {:else if activeTab === 'search'}
    <section class="rounded-lg border border-slate-800 bg-slate-900/60 p-5 space-y-2" data-testid="panel-search">
      <h2 class="text-lg font-medium">Search &amp; Recommendations (PG18 HNSW + SearchRuntime + Gemma 4 :8090)</h2>
      <p class="text-sm text-slate-400">Streams spatial prefill context from <code>buildSpatialContextPromptFragmentV1</code> with citation verification.</p>
    </section>
  {:else}
    <section class="rounded-lg border border-slate-800 bg-slate-900/60 p-5 space-y-4" data-testid="panel-detective">
      <div class="rounded border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-xs text-amber-200" data-testid="detective-notice">
        {data.detectiveMode.notice}
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="rounded border border-slate-800 bg-slate-950 p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-400">
            <span>Track: <code>{data.detectiveMode.theory.actorTrackId}</code> (linkedPersonId: {data.detectiveMode.theory.linkedPersonId ?? 'UNKNOWN'})</span>
            <span class="rounded bg-slate-800 px-2 py-0.5 text-amber-300">{data.detectiveMode.theory.scenarioMode}</span>
          </div>
          <h3 class="text-sm font-medium text-slate-200">Competing Hypotheses (Layer 2)</h3>
          <ul class="space-y-2 text-xs">
            {#each data.detectiveMode.theory.hypotheses as hyp}
              <li class="rounded border border-slate-800/80 bg-slate-900/60 p-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-medium text-slate-100">{hyp.proposition}</span>
                  <span class="font-mono text-[11px] text-amber-400">{hyp.reviewStatus}</span>
                </div>
                <div class="mt-1 text-slate-400">
                  obs: {hyp.supportingObservationIds.join(', ') || 'none'} · missing: {hyp.missingEvidence.join(', ') || 'none'}
                </div>
              </li>
            {/each}
          </ul>
        </div>

        <div class="rounded border border-slate-800 bg-slate-950 p-4 space-y-3">
          <h3 class="text-sm font-medium text-slate-200">Next-Best-Inquiry Recommendation</h3>
          {#if data.detectiveMode.inquiry.recommended}
            <div class="rounded border border-emerald-500/40 bg-emerald-950/30 p-3 text-xs space-y-1">
              <div class="font-semibold text-emerald-300">{data.detectiveMode.inquiry.recommended.title}</div>
              <div class="text-slate-300">{data.detectiveMode.inquiry.recommended.rationale}</div>
              <div class="font-mono text-[11px] text-slate-400">
                utility={data.detectiveMode.inquiry.recommended.utilityScore} · abstentionValid={String(data.detectiveMode.inquiry.abstentionValid)}
              </div>
            </div>
          {/if}
          <h3 class="text-sm font-medium text-slate-200">Legal-Elements Matrix ({data.detectiveMode.matrix.offenseCitation})</h3>
          <div class="space-y-1.5 text-xs">
            {#each data.detectiveMode.matrix.elements as el}
              <div class="flex items-center justify-between rounded border border-slate-800/80 bg-slate-900/60 px-3 py-1.5">
                <span>{el.elementType}: {el.statutoryOrInstructionRef}</span>
                <span class="font-mono text-amber-300">{el.proofStatus}</span>
              </div>
            {/each}
          </div>
          <div class="rounded border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px] font-mono text-slate-300">
            BFS Irreducible Graph: {data.detectiveMode.irreducibleGraph.irreducibleNodeCount}/{data.detectiveMode.irreducibleGraph.originalNodeCount} nodes ·
            layers={JSON.stringify(data.detectiveMode.irreducibleGraph.nodesPerLayer)} ·
            SSR LUT={data.detectiveMode.lutShorttable.magic} ({data.detectiveMode.lutShorttable.byteLength}B)
          </div>
        </div>
      </div>
    </section>
  {/if}
</main>
