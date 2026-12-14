<script lang="ts">
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  let activeTab = $state<'overview' | 'compute' | 'knowledge' | 'circuit'>('overview');
</script>

<svelte:head>
  <title>Parent Atlas · Research Studio</title>
</svelte:head>

<div class="mx-auto max-w-6xl space-y-6 p-6 text-slate-100">
  <header class="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
    <div>
      <p class="text-xs uppercase tracking-widest text-amber-400">Parent Atlas · Governed Control Plane</p>
      <h1 class="text-2xl font-semibold">Research Studio · Admin</h1>
    </div>
    <nav class="flex gap-2">
      {#each (['overview', 'compute', 'knowledge', 'circuit'] as const) as tab}
        <button
          type="button"
          onclick={() => (activeTab = tab)}
          class="rounded border px-3 py-1.5 text-sm capitalize transition {activeTab === tab
            ? 'border-amber-400 bg-amber-400/15 text-amber-300'
            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'}"
        >
          {tab}
        </button>
      {/each}
    </nav>
  </header>

  {#if activeTab === 'overview'}
    <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {#each data.services as svc}
        <div class="rounded-lg border border-slate-800 bg-slate-950/70 p-4">
          <div class="flex items-center justify-between">
            <span class="font-medium text-slate-100">{svc.label}</span>
            <span
              class="rounded px-2 py-0.5 text-xs font-mono uppercase {svc.status === 'ok'
                ? 'bg-emerald-500/20 text-emerald-300'
                : svc.status === 'degraded'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-rose-500/20 text-rose-300'}"
            >
              {svc.status}
            </span>
          </div>
          <p class="mt-1 text-xs font-mono text-slate-400">:{svc.port}</p>
          <p class="mt-2 truncate text-xs text-slate-300" title={svc.detail}>{svc.detail}</p>
        </div>
      {/each}
    </section>
  {:else if activeTab === 'compute'}
    <section class="space-y-3">
      {#each data.capabilityFamilies as cap}
        <div class="rounded-lg border border-slate-800 bg-slate-950/70 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-mono text-sm font-semibold text-amber-300">{cap.family}</h2>
            <span class="text-xs text-slate-400">{cap.note}</span>
          </div>
          <div class="mt-2 flex flex-wrap gap-2">
            {#each cap.executors as execId}
              <span class="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-slate-200">
                {execId}
              </span>
            {/each}
          </div>
        </div>
      {/each}
    </section>
  {:else if activeTab === 'knowledge'}
    <section class="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/70">
      <table class="w-full text-left text-sm">
        <thead class="border-b border-slate-800 bg-slate-900/70 text-xs uppercase text-slate-400">
          <tr>
            <th class="px-4 py-2.5">Virtual Path</th>
            <th class="px-4 py-2.5">Owner</th>
            <th class="px-4 py-2.5">Access</th>
            <th class="px-4 py-2.5">Authority</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800/70 font-mono text-xs">
          {#each data.virtualMounts as m}
            <tr>
              <td class="px-4 py-2.5 text-amber-300">{m.virtualPrefix}</td>
              <td class="px-4 py-2.5 text-slate-200">{m.owner}</td>
              <td class="px-4 py-2.5 text-slate-300">{m.access}</td>
              <td class="px-4 py-2.5 text-slate-400">{String(m.canonicalAuthority)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {:else}
    <section class="rounded-lg border border-slate-800 bg-slate-950/70 p-4">
      <h2 class="mb-3 text-sm font-semibold text-amber-300">Deep Circuit Research DAG</h2>
      <ol class="grid gap-2 sm:grid-cols-3">
        {#each data.deepCircuitStages as stage, i}
          <li class="rounded border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs">
            <span class="mr-2 font-mono text-amber-400">{i + 1}.</span>
            <span class="text-slate-200">{stage}</span>
          </li>
        {/each}
      </ol>
    </section>
  {/if}
</div>
