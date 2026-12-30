<script lang="ts">
	import type { DocIntelligenceStudioSnapshotV1, DocSearchResult } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
	import type { LocalChunkSnapshotPageV1 } from '$lib/server/atlas/docs/local-chunk-snapshot-v1.js';
	import type { OkfWorkboardSummaryV1 } from '$lib/server/atlas/docs/local-doc-captures-v1.js';
	import { renderCapturedMarkdownSafeV1 } from './doc-markdown-render-v1.js';
	import AgentActivityDrawer from '$lib/components/atlas/agents/AgentActivityDrawer.svelte';
	import EvaluationPanel from '$lib/components/atlas/agents/EvaluationPanel.svelte';

	let {
		snapshot = null,
		search = null,
		query = '',
		product = '',
		version = '',
		localSnapshot = null,
		workboard = null,
		localQuery = ''
	}: { snapshot?: DocIntelligenceStudioSnapshotV1 | null; search?: DocSearchResult | null; query?: string; product?: string; version?: string; localSnapshot?: LocalChunkSnapshotPageV1 | null; workboard?: OkfWorkboardSummaryV1 | null; localQuery?: string } = $props();

	const issueCount = $derived(snapshot?.issues.length ?? 0);
	const yes = (value: boolean | null | undefined) => (value ? 'yes' : 'no');
	const badgeClass = (badge: string) =>
		badge === 'CANONICAL_POSTGRES' ? 'border-[#7fae6b] text-[#a8d394]' : 'border-[#5c594c] text-[#d1cdb8]';
	const cell = 'min-w-0 border border-[#3f3e37] bg-[#23221c] px-3 py-2';
	const label = 'text-[#a39f90] font-bold uppercase break-words leading-snug';
	const value = 'mt-1 text-[#efede4] font-mono whitespace-nowrap tabular-nums';
	const excerptPreview = (excerpt: string) => excerpt.replace(/[«»]/g, '');
	// Presentation only. Keep every citation and never give a document extra votes for chunk count.
	let newestFirst = $state(false);
	const documents = $derived.by(() => {
		const groups = new Map<string, DocSearchResult['hits']>();
		for (const [i, hit] of (search?.hits ?? []).entries()) {
			const page = hit.pageId || hit.filePath || hit.url;
			const key = page && hit.revision
				? JSON.stringify([hit.sourceClass, page, hit.revision, hit.productVersion])
				: 'unresolved-' + i;
			const group = groups.get(key) ?? [];
			group.push(hit);
			groups.set(key, group);
		}
		const list = Array.from(groups.values());
		if (newestFirst) list.sort((a, b) => (b[0]?.retrievedAt ?? '').localeCompare(a[0]?.retrievedAt ?? ''));
		return list;
	});
	const verifiedCitation = (chunkId: string | null) =>
		search?.citationReadback?.status === 'VERIFIED'
			? search.citationReadback.citations.find((citation) => citation.chunkId === chunkId)
			: null;
	const verifiedPreviewParts = (citation: NonNullable<ReturnType<typeof verifiedCitation>>) => {
		if (!citation.verifiedPreview) return [];
		const chars = Array.from(citation.verifiedPreview);
		const ranges = (citation.highlightRanges ?? [])
			.filter((range) => Number.isSafeInteger(range.startChar) && Number.isSafeInteger(range.endChar)
				&& range.startChar >= 0 && range.endChar > range.startChar && range.endChar <= chars.length)
			.sort((a, b) => a.startChar - b.startChar);
		const parts: Array<{ text: string; highlighted: boolean }> = [];
		let cursor = 0;
		for (const range of ranges) {
			if (range.startChar < cursor) continue;
			if (range.startChar > cursor) parts.push({ text: chars.slice(cursor, range.startChar).join(''), highlighted: false });
			parts.push({ text: chars.slice(range.startChar, range.endChar).join(''), highlighted: true });
			cursor = range.endChar;
		}
		if (cursor < chars.length) parts.push({ text: chars.slice(cursor).join(''), highlighted: false });
		return parts;
	};
	let publicSearch = $state(false);
	function downloadEvidence(){
		if(!search)return;
		const rows=search.hits.map(h=>({
			query:search?.query,source:h.url,sourceClass:h.sourceClass,product:h.product,
			version:h.productVersion,installed:h.product?search?.installedVersions?.[h.product]??null:null,
			chunkId:h.chunkId,revision:h.chunkEvidenceRevision,domain:h.domainClass,
			citation:verifiedCitation(h.chunkId)??null,reviewStatus:'PENDING',trainingEligible:false
		}));
		const link=document.createElement('a');
		link.href=URL.createObjectURL(new Blob([rows.map(r=>JSON.stringify(r)).join('\n')+'\n'],{type:'application/x-ndjson'}));
		link.download='domain-evidence.ndjson';
		link.click();
		setTimeout(()=>URL.revokeObjectURL(link.href),1000);
	}
	let busy = $state(false);
	type Sample = {domain:string;product:string;version:string;query:string;screenshot:string;citation:{id:string;url:string;quote:string;revision:string};hybrid:{metrics:{reciprocalRank:number}}};
	let samples = $state<Sample[]>([]);
	let selected = $state(0);
	let sampleError = $state('');
	const samplePath='/api/admin/atlas/docs-corpus/review/domain-';
	async function loadSamples(){
		try{
			const r=await fetch(samplePath+'review.ndjson');
			if(!r.ok)throw Error();
			samples=(await r.text()).trim().split('\n').map(line=>JSON.parse(line));
			sampleError='';
		}catch{sampleError='The pinned review files are unavailable or failed verification.'}
	}
	let discovery = $state<{query:string;history:string;web:string;judge:{status:string;decision?:string;quote?:string;chunkId?:string;checksum?:string;reason?:string};nlp:{domain:string;candidate:string}|null;links:{title:string;url:string}[]}|null>(null);
	$effect(()=>{ void query; publicSearch=false; discovery=null; message=''; });
	let message = $state('');
	let readerTab = $state<'docs' | 'raw' | 'provenance'>('docs');
	const renderedExtract = $derived.by(() => {
		const ex = snapshot?.localExtract as (Record<string, unknown> & { status?: string; verifiedPreview?: string; fullMarkdown?: string }) | null | undefined;
		if (!ex || ex.status === 'BLOCKED') return null;
		const source = typeof ex.fullMarkdown === 'string' && ex.fullMarkdown.length > 0
			? ex.fullMarkdown
			: (typeof ex.verifiedPreview === 'string' ? ex.verifiedPreview : '');
		return renderCapturedMarkdownSafeV1(source);
	});
	const extractVersionChannel = $derived.by(() => {
		const ex = snapshot?.localExtract as (Record<string, unknown> & { versionChannel?: string | null; site?: string | null; url?: string | null }) | null | undefined;
		if (!ex) return null;
		if (typeof ex.versionChannel === 'string' && ex.versionChannel) return ex.versionChannel;
		if (typeof ex.url === 'string') {
			const match = ex.url.match(/^https:\/\/dspy\.ai\/(3\.5\.0|3\.4\.0|current)\//);
			if (match) return match[1];
		}
		return null;
	});
	async function discoverSources(){
		busy=true;
		discovery=null;
		message='';
		try {
			const submitted=query;
			const response=await fetch('/api/admin/atlas/docs-corpus/review/discover',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:submitted,discover:publicSearch,product,version})});
			if(!response.ok) throw Error();
			discovery={...await response.json(),query:submitted};
		} catch {message='Discovery unavailable.'} finally {busy=false}
	}
</script>

<!-- Documentation Intelligence: server-rendered from DocIntelligenceStudioSnapshotV1; every section is native <details> and the search form is a plain GET, so it all works without JS. -->
<section id="docs-corpus" class="p-4 border-b border-[#3f3e37] bg-[#1c1b18]/40 space-y-3" aria-labelledby="docs-corpus-title" data-testid="docs-corpus-panel">
	<div class="flex flex-wrap items-start justify-between gap-2">
		<div class="min-w-0 flex-1">
			<h3 id="docs-corpus-title" class="text-[0.68rem] text-[#a39f90] font-bold uppercase tracking-wider">// Documentation Intelligence</h3>
			<p class="mt-1 text-[0.62rem] text-[#a39f90] leading-relaxed">Canonical owner: PostgreSQL <code>atlas_external_doc_*</code>. Local captures are reference-only and are never shown as admitted.</p>
		</div>
		<div class="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
			<AgentActivityDrawer />
			<a data-sveltekit-reload href="/admin/atlas#docs-corpus" class="text-[0.62rem] text-[#d8b26a] underline whitespace-nowrap">Refresh inventory</a>
			<a href="/api/admin/atlas/docs-corpus/review/review.html" target="_blank" rel="noopener" class="text-xs underline text-[#d8b26a] break-words">Review WebGPU screenshots and citations ↗</a>
			<a href="/api/admin/atlas/docs-corpus/review/review.ndjson" download class="text-xs underline">Download dataset</a>
			<span class="px-2 py-1 border border-[#5c594c] bg-[#1c1b18] text-[0.6rem] font-bold uppercase tracking-wider text-[#d1cdb8] max-w-full break-words" data-testid="docs-corpus-status">
				{snapshot ? `${snapshot.validation.status} · PG ${snapshot.canonicalCorpus.status}` : 'SNAPSHOT_UNAVAILABLE'}
			</span>
		</div>
	</div>

	<div class="p-2.5 border border-[#7fae6b]/60 bg-[#1e271d] text-[0.68rem] text-[#d9e8d2] flex flex-col gap-2 min-w-0 overflow-hidden" role="status" data-testid="dspy-35-a2a-notice">
		<div class="min-w-0 break-words">
			<strong class="text-[#a8d394] uppercase tracking-wider block">DSPy 3.5.0 · A2A Runtime Active</strong>
			<span class="block mt-1 text-[#d1cdb8] leading-relaxed break-words">
				<code class="break-all">dspy==3.5.0</code> · <code class="break-all">gepa==0.1.4</code> · <code class="break-all">JSONAdapter(use_native_function_calling=False)</code> on <code>:8090</code> (<code>ornith-1.5-9b</code>, <code>PROPOSAL_ONLY</code>). Reading local docs never triggers an LLM call.
			</span>
			<p class="mt-1.5 text-[0.64rem] text-[#f2d08b] leading-relaxed break-words" data-testid="retrieval-8100-rollback-notice">
				<strong>:8100 status:</strong> <code>b2f3f976</code> switch returned 6× <code class="break-all">503 ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE</code> and auto-rolled back cleanly (<code>ROLLBACK_HEALTHY</code>, previous pair serving <code>HTTP 200</code>, 3 chunks). Do not report <code>b2f3f976</code> as promoted until authenticated search validation passes.
			</p>
		</div>
		<span class="self-start px-2 py-0.5 border border-[#7fae6b]/70 text-[0.6rem] font-mono uppercase text-[#a8d394] whitespace-nowrap">dspy==3.5.0 · LOCAL_UNADMITTED</span>
	</div>

	<EvaluationPanel
		dspyVersion="3.5.0"
		gepaVersion="0.1.4"
		selectedDocUrl={snapshot?.localExtract && 'url' in snapshot.localExtract ? snapshot.localExtract.url : null}
	/>

	<details class="mt-3 p-3 border border-[#5c594c] text-xs">
		<summary class="cursor-pointer text-[#d8b26a]">Domain ranking review · 40 domains · 57 known-item queries</summary>
		<p class="my-2">Queries reuse source words. Recall@5 on 114 sampled chunks was 100% for BM25, 98.25% for CPU EG2 and 100% for hybrid. Human review pending.</p>
		<a href={samplePath+'review.ndjson'} download="domain-review.ndjson" class="underline">Download review dataset</a>
		{#if samples.length}
			{@const item=samples[selected]}
			<select aria-label="Domain and product" class="block max-w-full my-2 bg-[#1c1b18]" bind:value={selected}>
				{#each samples as row,i}<option value={i}>{row.domain} · {row.product} {row.version}</option>{/each}
			</select>
			<p>Query “{item.query}” · hybrid rank {item.hybrid.metrics.reciprocalRank ? Math.round(1/item.hybrid.metrics.reciprocalRank) : 'outside top five'}</p>
			<img class="my-2 w-full max-w-2xl" src={samplePath+item.screenshot} alt={'Rendered chunk excerpt for '+item.product}/>
			<p>Rendered excerpt · chunk-relative citation · <code>{item.citation.id}</code></p>
			{#if /^https?:\/\//i.test(item.citation.url)}<a class="underline break-all" href={item.citation.url} target="_blank" rel="noopener noreferrer">{item.citation.url}</a>{/if}
			<p class="break-all">{item.citation.revision}</p>
		{:else}
			<button type="button" class="ml-4 underline" onclick={loadSamples}>Browse screenshots and citations</button>
			{sampleError}
		{/if}
	</details>
	{#if snapshot}
		<details open class="text-[0.62rem]" data-testid="docs-overview">
			<summary class="cursor-pointer text-[#a39f90] font-bold uppercase">Overview</summary>
			<dl class="mt-2 grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
				<div class={cell}><dt class={label}>Manifest sources</dt><dd class={value}>{snapshot.manifestSources.length}</dd></div>
				<div class={cell}><dt class={label}>Local pages · {snapshot.localCorpus.authority}</dt><dd class={value}>{snapshot.localCorpus.pageCount}</dd></div>
				<div class={cell}><dt class={label}>Stored pages / chunks · {snapshot.canonicalCorpus.authority}</dt><dd class={value}>{snapshot.canonicalCorpus.pageCount ?? '—'} / {snapshot.canonicalCorpus.chunkCount ?? '—'}</dd></div>
				<div class={cell}><dt class={label}>Last local capture</dt><dd class={value}>{snapshot.localCorpus.capturedAt?.slice(0, 10) ?? '—'}</dd></div>
			</dl>
			{#if snapshot.canonicalCorpus.status !== 'PRESENT'}
				<p class="mt-2 text-[#d8b26a]" data-testid="docs-canonical-note">Canonical corpus is {snapshot.canonicalCorpus.status}: no page shown here has been admitted to PostgreSQL.</p>
			{/if}
		</details>

		{@const coverage = snapshot.storedCoverage}
		{@const extract = snapshot.localExtract}
		{#if workboard}
			<details class="text-xs text-[#d1cdb8]" data-testid="docs-okf-workboard">
				<summary class="cursor-pointer font-bold">OKF workboard · {workboard.stage4Count} / {workboard.totalSpecs} at stage 4 or later · {workboard.stage1Count} at stage 1</summary>
				<p class="my-2">Reported stages as of {workboard.verifiedAt}. Each row is a corpus. Stage 4 records local key-value and tuple proposals. PostgreSQL storage and evaluation follow separately.</p>
				<div class="overflow-auto max-h-80">
					<table class="w-full text-left border-collapse"><thead><tr><th class="py-1.5 pr-3">Corpus</th><th class="py-1.5 pr-3 whitespace-nowrap">Version</th><th class="py-1.5 pr-3">Taxonomy</th><th class="py-1.5 pr-3 whitespace-nowrap">Stage</th><th class="py-1.5">Status</th></tr></thead>
						<tbody>{#each workboard.entries as entry (entry.id)}
							<tr class="border-t border-[#3f3e37]">
								<th class="py-2 pr-3 font-medium" scope="row">{entry.name}</th><td class="py-2 pr-3 whitespace-nowrap font-mono">{entry.version}</td><td class="py-2 pr-3">{entry.feature_namespace}</td>
								<td class="py-2 pr-3 whitespace-nowrap font-mono">{entry.completed_stage}/7</td><td class="py-2">{entry.status}</td>
							</tr>
						{/each}</tbody>
					</table>
				</div>
				<p class="mt-1 break-all">{workboard.sidecarCount} sidecars listed · Workboard SHA-256 {workboard.sourceSha256}</p>
			</details>
		{:else}<p class="text-xs text-[#d8b26a]">OKF workboard unavailable.</p>{/if}
		<details class="text-xs text-[#d1cdb8]" open data-testid="docs-stored-coverage">
			<summary class="cursor-pointer font-bold">PostgreSQL coverage by version</summary>
			{#if coverage}
				<p class="my-2">Counts show chunks with each field populated. A vector or URL match alone cannot qualify a page for ACE or training.</p>
				<div class="overflow-x-auto">
					<table class="w-full text-left tabular-nums">
						<thead><tr>{#each ['Product', 'Version', 'Pages', 'Chunks', 'Vectors', 'Symbols', 'APIs', 'Concepts', 'Domains', 'Ordered spans'] as key}
							<th class="pr-3 py-1" scope="col">{key}</th>
						{/each}</tr></thead>
						<tbody>{#each coverage.products as row}
							<tr class="border-t border-[#3f3e37]"><th class="pr-3 py-1" scope="row">{row.provider} / {row.product}</th><td>{row.version ?? 'Unknown'}</td>
								{#each [row.pages,row.chunks,row.vectors,row.symbols,row.signatures,row.concepts,row.domains,row.spans] as n}<td>{n}</td>{/each}
							</tr>
						{:else}<tr><td colspan="10">No stored pages.</td></tr>{/each}</tbody>
					</table>
				</div>
				{#if coverage.truncated}<p>Showing the first 100 product versions.</p>{/if}
			{:else}<p class="mt-2 text-[#d8b26a]">Stored coverage unavailable.</p>{/if}
		</details>
		{#if extract}
			{@const ex = extract as typeof extract & { title?: string; site?: string; versionChannel?: string | null; fullMarkdown?: string; integrityVerified?: boolean }}
			<section id="docs-extract" class="p-3 text-xs bg-[#23221c] border border-[#5c594c] break-words space-y-2" aria-label="Local extract" data-testid="docs-embedded-reader">
				{#if extract.status === 'BLOCKED'}
					<p class="text-[#d8b26a]">Preview blocked. Refresh the inventory and check the capture size and checksums.</p>
				{:else}
					<div class="flex flex-wrap items-start justify-between gap-2 border-b border-[#3f3e37] pb-2">
						<div class="min-w-0 flex-1">
							<h4 class="font-bold text-sm text-[#efede4]">{ex.title || extract.url}</h4>
							<p class="mt-0.5 text-[0.65rem] text-[#a39f90] font-mono">
								Local extract · {extract.status}
								{#if extractVersionChannel} · DSPy {extractVersionChannel}{/if}
								{#if ex.integrityVerified} · SHA-256 verified{/if}
								· canonicalAuthority: false
							</p>
						</div>
						<a href={extract.url} target="_blank" rel="noopener noreferrer" class="px-2 py-1 border border-[#5c594c] text-[0.65rem] text-[#d8b26a] underline whitespace-nowrap">Original source ↗</a>
					</div>

					{#if extractVersionChannel && extractVersionChannel !== '3.5.0'}
						<p class="p-2 border border-[#d8b26a]/70 bg-[#2b2416] text-[#f2d08b] text-[0.68rem]" role="status" data-testid="dspy-version-mismatch-notice">
							Viewing captured <strong>DSPy {extractVersionChannel}</strong> documentation. The live A2A runtime is <strong>DSPy 3.5.0</strong> — verify API signatures against <code>3.5.0</code> before using them in agents or evaluators.
						</p>
					{/if}

					<div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Documentation reader view">
						<button type="button" role="tab" aria-selected={readerTab === 'docs'} class="px-2.5 py-1 border text-[0.65rem] font-bold uppercase {readerTab === 'docs' ? 'border-[#d8b26a] bg-[#2e2a1e] text-[#efede4]' : 'border-[#3f3e37] text-[#a39f90]'}" onclick={() => { readerTab = 'docs'; }}>Documentation</button>
						<button type="button" role="tab" aria-selected={readerTab === 'raw'} class="px-2.5 py-1 border text-[0.65rem] font-bold uppercase {readerTab === 'raw' ? 'border-[#d8b26a] bg-[#2e2a1e] text-[#efede4]' : 'border-[#3f3e37] text-[#a39f90]'}" onclick={() => { readerTab = 'raw'; }}>Raw Markdown</button>
						<button type="button" role="tab" aria-selected={readerTab === 'provenance'} class="px-2.5 py-1 border text-[0.65rem] font-bold uppercase {readerTab === 'provenance' ? 'border-[#d8b26a] bg-[#2e2a1e] text-[#efede4]' : 'border-[#3f3e37] text-[#a39f90]'}" onclick={() => { readerTab = 'provenance'; }}>Provenance &amp; SHA-256</button>
					</div>

					{#if readerTab === 'docs' && renderedExtract}
						<div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_14rem] gap-3">
							<article class="doc-rendered-markdown max-h-[34rem] overflow-y-auto p-3 border border-[#3f3e37] bg-[#191814] text-[#efede4] leading-relaxed" data-testid="docs-rendered-markdown">
								{@html renderedExtract.html}
							</article>
							{#if renderedExtract.headings.length}
								<nav class="max-h-[34rem] overflow-y-auto p-2.5 border border-[#3f3e37] bg-[#1c1b18] text-[0.65rem]" aria-label="Document outline">
									<div class="font-bold uppercase text-[#a39f90] mb-1.5">Outline</div>
									<ul class="space-y-1">
										{#each renderedExtract.headings as heading (heading.id)}
											<li style={`padding-left:${Math.max(0, heading.level - 1) * 0.55}rem`}>
												<a href={'#' + heading.id} class="text-[#d1cdb8] hover:text-[#d8b26a] underline-offset-2 hover:underline">{heading.text}</a>
											</li>
										{/each}
									</ul>
								</nav>
							{/if}
						</div>
					{:else if readerTab === 'raw'}
						<pre class="max-h-[34rem] overflow-auto p-3 border border-[#3f3e37] bg-[#191814] whitespace-pre-wrap break-words text-[#efede4] font-mono text-[0.68rem]">{ex.fullMarkdown ?? extract.verifiedPreview}</pre>
					{:else}
						<dl class="grid grid-cols-1 gap-1 p-3 border border-[#3f3e37] bg-[#191814] font-mono text-[0.65rem]">
							<div><dt class="text-[#a39f90]">Snapshot ID</dt><dd class="text-[#efede4]">{extract.snapshotId}</dd></div>
							<div><dt class="text-[#a39f90]">Original URL</dt><dd class="text-[#d8b26a] break-all">{extract.url}</dd></div>
							<div><dt class="text-[#a39f90]">HTML SHA-256</dt><dd class="text-[#efede4] break-all">{extract.htmlSha256}</dd></div>
							<div><dt class="text-[#a39f90]">Markdown SHA-256</dt><dd class="text-[#efede4] break-all">{extract.markdownSha256}</dd></div>
							<div><dt class="text-[#a39f90]">Manifest SHA-256</dt><dd class="text-[#efede4] break-all">{extract.manifestSha256}</dd></div>
							<div><dt class="text-[#a39f90]">Admission / Authority</dt><dd class="text-[#efede4]">{extract.status} · canonicalAuthority=false · bytes [{extract.previewSourceByteStart}, {extract.previewSourceByteEnd})</dd></div>
						</dl>
					{/if}
				{/if}
			</section>
		{/if}
		<details class="text-xs text-[#d1cdb8]" data-testid="docs-firecrawl" open>
			<summary class="cursor-pointer font-bold">Local OAK and DSPy captures · {snapshot.firecrawlSnapshots?.length ?? 0} snapshots</summary>
			<p class="my-2">Exact URLs in PostgreSQL · {coverage ? coverage.matchedUrls + ' / ' + coverage.distinctUrls : 'Unknown'}. Refresh reads existing files and counts only. Previews check HTML and Markdown hashes.</p>
			{#each snapshot.firecrawlSnapshots ?? [] as corpus (corpus.site + '/' + corpus.snapshotId)}
				<details class="border-t border-[#3f3e37] py-2">
					<summary class="cursor-pointer text-[#efede4]">{corpus.corpusId} · {corpus.fetched} pages · {corpus.failed} failed · {corpus.generatedAt.slice(0, 10)} · {corpus.admissionState}</summary>
					<p class="my-1 text-[#d8b26a]">{corpus.method} · {corpus.snapshotId} · {coverage?.byManifest[corpus.manifestSha256] ?? 'Unknown'} URL matches{corpus.frontierExhausted === false ? ' · partial crawl' : ''}</p>
					<ul class="max-h-64 overflow-y-auto">
						{#each corpus.pages as page (page.url)}
							<li class="flex items-center justify-between gap-2 py-1">
								{#if page.extractId}
									<a class="text-[#efede4] hover:text-[#d8b26a] underline break-all" data-sveltekit-preload-data="off" href={'/admin/atlas?extract=' + page.extractId + '#docs-extract'} aria-label={'Read locally: ' + (page.title || page.url)}>{page.title || page.url}</a>
								{:else}
									<span class="text-[#a39f90] break-all">{page.title || page.url}</span>
								{/if}
								<a class="text-[#a39f90] hover:text-[#d8b26a] shrink-0" href={page.url} target="_blank" rel="noreferrer noopener" title="Open original official source" aria-label={'Open original source: ' + (page.title || page.url)}>↗</a>
							</li>
						{/each}
					</ul>
				</details>
			{:else}<p>No supported manifests found.</p>{/each}
		</details>

		<details open class="text-[0.62rem]" data-testid="docs-versions">
			<summary class="cursor-pointer text-[#a39f90] font-bold uppercase">Versions &amp; freshness</summary>
			<dl class="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2">
				<div class={cell}><dt class={label}>SvelteKit / Svelte</dt><dd class={value}>{snapshot.runtimeVersions.svelteKit ?? '—'} / {snapshot.runtimeVersions.svelte ?? '—'}</dd></div>
				<div class={cell}><dt class={label}>Bits UI</dt><dd class={value}>{snapshot.runtimeVersions.bitsUi ?? '—'}</dd></div>
				<div class={cell}><dt class={label}>Drizzle ORM / Kit</dt><dd class={value}>{snapshot.runtimeVersions.drizzleOrm ?? '—'} / {snapshot.runtimeVersions.drizzleKit ?? '—'}</dd></div>
				<div class={cell}><dt class={label}>PostgreSQL / pgvector</dt><dd class={value}>{snapshot.runtimeVersions.postgres?.split(' ')[0] ?? '—'} / {snapshot.runtimeVersions.pgvector ?? '—'}</dd></div>
			</dl>
			<table class="mt-2 w-full text-left" aria-label="Documentation freshness against runtime versions">
				<thead class="text-[#a39f90] uppercase"><tr><th class="py-1">Source</th><th>Runtime</th><th>Doc version</th><th>Qualification</th><th>Status</th><th>Pages</th></tr></thead>
				<tbody class="text-[#d1cdb8] font-mono">
					{#each snapshot.versionDrift as row (row.sourceId)}
						<tr class="border-t border-[#3f3e37]"><td class="py-1">{row.sourceId}</td><td>{row.runtimeVersion ?? '—'}</td><td>{row.capturedDocVersion ?? '—'}</td><td>{row.qualification}</td><td>{row.status}</td><td>{row.pages}</td></tr>
					{/each}
				</tbody>
			</table>
			<p class="mt-1 text-[#5c594c]">Advisory only: dependencies are never changed to match documentation.</p>
		</details>

		<details open class="text-[0.62rem]" data-testid="docs-database">
			<summary class="cursor-pointer text-[#a39f90] font-bold uppercase">Database capability</summary>
			<dl class="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2">
				<div class={cell}><dt class={label}>FTS / GIN</dt><dd class={value}>{yes(snapshot.ftsCapability.available)} · {snapshot.ftsCapability.ginIndexes.length} GIN{snapshot.ftsCapability.searchVectorGenerated ? ' · generated tsvector' : ''}</dd></div>
				<div class={cell}><dt class={label}>Vector / HNSW</dt><dd class={value}>{snapshot.vectorCapability.columnType ?? '—'} · hnsw {yes(snapshot.vectorCapability.hnswIndex)}{snapshot.vectorCapability.opclass ? ` (${snapshot.vectorCapability.opclass})` : ''} · halfvec {yes(snapshot.vectorCapability.halfvecType)}</dd></div>
				<div class={cell}><dt class={label}>AIO · {snapshot.aioCapability.level}</dt><dd class={value}>io_method {snapshot.aioCapability.ioMethod ?? '—'} · pg_aios {yes(snapshot.aioCapability.pgAiosAvailable)} · io conc {snapshot.aioCapability.effectiveIoConcurrency ?? '—'}/{snapshot.aioCapability.maintenanceIoConcurrency ?? '—'}</dd></div>
				<div class={cell}><dt class={label}>Bitmap scans</dt><dd class={value}>CAPABILITY {yes(snapshot.bitmapCapability.capability)} · PLANNER_SELECTED {yes(snapshot.bitmapCapability.plannerSelected)} · PRODUCTION_OBSERVED {snapshot.bitmapCapability.productionObserved}</dd></div>
			</dl>
			<p class="mt-1 text-[#5c594c]">Capability is not proof that any production query used AIO or a bitmap scan.</p>
		</details>

		<details open class="text-[0.62rem]" data-testid="docs-analysis">
			<summary class="cursor-pointer text-[#a39f90] font-bold uppercase">Analysis readiness</summary>
			<dl class="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2">
				<div class={cell}>
					<dt class={label}>Local symbol extractor scan · {snapshot.symbolIndexStatus.authority}</dt>
					<dd class={value}>
						{snapshot.symbolIndexStatus.methods.length ? snapshot.symbolIndexStatus.methods.join(' / ') : 'no extractor detected'}
						· {snapshot.symbolIndexStatus.result === 'AST_GREP_DOC_SYMBOL_MAPPING_PROVEN' ? 'SOURCE SCAN COMPLETE' : 'SOURCE SCAN INCOMPLETE'}
						· {snapshot.symbolIndexStatus.symbols ?? '—'} symbols
					</dd>
				</div>
				<div class={cell}><dt class={label}>LangExtract · {snapshot.langExtractStatus.authority}</dt><dd class={value}>{snapshot.langExtractStatus.result === 'LANGEXTRACT_DOC_EVIDENCE_JOIN_READY' ? 'JOIN READY' : 'JOIN BLOCKED'} · {snapshot.langExtractStatus.documents} docs</dd></div>
				<div class={cell}><dt class={label}>Analysis contract · {snapshot.analysisStatus.authority}</dt><dd class={value}>{snapshot.analysisStatus.result === 'EXTERNAL_DOC_ANALYSIS_CONTRACT_READY' ? 'READY' : 'INVALID'} · Ornith {snapshot.analysisStatus.ornithSummary}</dd></div>
				<div class={cell}><dt class={label}>DOC-06A handoff</dt><dd class={value}>{snapshot.admissionHandoff ? snapshot.admissionHandoff.result : 'NO_REPORT'}</dd></div>
			</dl>
			{#if snapshot.admissionHandoff && snapshot.admissionHandoff.blockers.length}
				<ul class="mt-1 list-disc pl-4 font-mono text-[#d1cdb8]">
					{#each snapshot.admissionHandoff.blockers as blocker (blocker.code)}<li>{blocker.code}{blocker.count ? ` ×${blocker.count}` : ''}</li>{/each}
				</ul>
			{/if}
			<p class="mt-1 text-[#5c594c]" data-testid="docs-symbol-authority-note">Counts reflect local scans. Live AST/CST execution, registry bindings, ACE readiness and QLoRA eligibility require separate verification.</p>
		</details>

		{#if issueCount > 0}
			<details class="text-[0.62rem] text-[#d1cdb8]">
				<summary class="cursor-pointer">{issueCount} validation issue{issueCount === 1 ? '' : 's'}</summary>
				<ul class="mt-1 list-disc pl-4 font-mono">
					{#each snapshot.issues as issue (issue.code + issue.detail)}<li>{issue.code}: {issue.detail}</li>{/each}
				</ul>
			</details>
		{/if}
	{:else}
		<p class="text-[0.62rem] text-[#a39f90]" data-testid="docs-corpus-unavailable">The documentation intelligence snapshot could not be loaded.</p>
	{/if}

	<form method="GET" action="/admin/atlas#docs-corpus" class="flex gap-2" role="search">
		<input type="search" name="docq" value={query} minlength="2" maxlength="300" placeholder="Search docs: halfvec, io_method, bitmap heap…" aria-label="Search documentation corpus" class="flex-1 px-2 py-1 bg-[#23221c] border border-[#5c594c] text-[0.7rem] text-[#efede4]" />
		<input type="text" name="docprod" value={product} maxlength="100" placeholder="product (optional)" aria-label="Filter by product" class="w-28 px-2 py-1 bg-[#23221c] border border-[#5c594c] text-[0.7rem] text-[#efede4]" />
		<input type="text" name="docver" value={version} maxlength="100" placeholder="version (optional)" aria-label="Filter by product version" class="w-32 px-2 py-1 bg-[#23221c] border border-[#5c594c] text-[0.7rem] text-[#efede4]" />
		<button type="submit" class="px-3 py-1 border border-[#5c594c] text-[0.6rem] font-bold uppercase text-[#d1cdb8]">Search</button>
	</form>

	{#if search}
		{#key query}
			<div class="flex flex-wrap gap-3 text-xs">
				<button type="button" disabled={!search.hits.length} onclick={downloadEvidence}>Export current evidence</button>
				<label><input type="checkbox" bind:checked={publicSearch}/> Send this query to SearXNG for public web search</label>
				<button type="button" disabled={busy || query.length>240} onclick={discoverSources}>{busy?'Checking…':'Classify query and check LDR history'}</button>
				{#if message}<span>{message}</span>{/if}
				{#if discovery && discovery.query===query}
					<p class="break-all">Ornith review · {discovery.judge.status} {discovery.judge.reason??''} {discovery.judge.decision??''} {discovery.judge.chunkId??''} {discovery.judge.quote??''} {discovery.judge.checksum??''}</p>
					<p>Discovery only · {discovery.nlp?.candidate ?? discovery.nlp?.domain ?? 'Classifier unavailable'} · LDR {discovery.history} · SearXNG {discovery.web}</p>
					{#each discovery.links as link}<a target="_blank" rel="noopener noreferrer" href={link.url}>{link.title}</a>{:else}<span>No discovery links returned.</span>{/each}
				{/if}
			</div>
		{/key}
		<p class="text-[0.6rem] text-[#a39f90]" data-testid="docs-search-mode">
			{documents.length} result{documents.length === 1 ? '' : 's'} · {search.hits.length} matching excerpts for “{search.query}” · {search.mode}{search.postgresNote ? ` · ${search.postgresNote}` : ''}{search.mode === 'LOCAL_LEXICAL' ? ' · NONCANONICAL (local reference fallback, not canonical Postgres results)' : ' · SOURCE CANONICAL'}{search.filters?.product || search.filters?.productVersion ? ` · filter ${search.filters?.product ?? '*'}${search.filters?.productVersion ? ` @ ${search.filters.productVersion}` : ''}` : ''}
		</p>
		{#if search.hits.some(hit => hit.retrievedAt)}
			<label class="text-xs text-[#d1cdb8]"><input type="checkbox" bind:checked={newestFirst} /> Newest capture first within these results</label>
		{/if}
		<ul class="space-y-2" data-testid="docs-search-results">
			{#each documents as group}
				{@const first = group[0]!}
					{@const installed = first.product ? search?.installedVersions?.[first.product] : null}
				<li class="border border-[#3f3e37] bg-[#23221c] px-3 py-2 text-[0.62rem]">
					<div class="flex flex-wrap items-center gap-2">
						<strong class="text-[#efede4]">{first.title}</strong>
						{#if installed}<span>Installed {installed} · {first.productVersion === installed ? 'Exact version' : 'Version match unverified'}</span>{/if}
						<span class="px-1.5 py-0.5 border text-[0.55rem] font-bold uppercase {badgeClass(first.badge)}" data-source-class={first.sourceClass}>{first.sourceClass}</span>
						<span class="text-[#a39f90] font-mono">{first.provider ?? '—'} / {first.product ?? first.sourceId}{first.productVersion ? ` @ ${first.productVersion}` : ''} · {first.authorityClass}{first.revision && !first.chunkEvidenceRevision ? ` · ${first.revision}` : ''}</span>
					</div>
					{#if first.retrievedAt}<p class="text-[#a39f90]">Captured <time datetime={first.retrievedAt}>{first.retrievedAt}</time></p>{/if}
					{#each group as hit}
					{#if hit.chunkId}<p class="mt-1 text-[#a39f90] font-mono break-all" data-testid="docs-hit-provenance">chunk {hit.chunkId} · evidence {hit.chunkEvidenceRevision?.slice(0, 19)}… · page {hit.pageId?.slice(0, 8)}{hit.headingPath?.length ? ` · ${hit.headingPath.join(' › ')}` : ''}</p>{/if}
					{#if hit.headingPath?.length || hit.domainClass || hit.domainTags?.length}
						<p class="mt-1 text-[#d8b26a]" data-testid="docs-advisory-topic-domain">Advisory metadata only{hit.headingPath?.length ? ` · topic: ${hit.headingPath.join(' › ')}` : ''}{hit.domainClass ? ` · domain: ${hit.domainClass}` : ''}{hit.domainTags?.length ? ` · tags: ${hit.domainTags.join(', ')}` : ''}</p>
					{/if}
					{#if verifiedCitation(hit.chunkId)}<p class="mt-1 text-[#a8d394] font-mono" data-testid="docs-verified-citation">Verified chunk span: bytes {verifiedCitation(hit.chunkId)?.startByte}–{verifiedCitation(hit.chunkId)?.endByte} · SHA-256 {verifiedCitation(hit.chunkId)?.chunkChecksum.slice(0, 16)}…</p>
					{:else if hit.sourceClass === 'CANONICAL' && search.citationReadback?.status === 'BLOCKED'}<p class="mt-1 text-[#d8b26a]">Citation readback blocked; this excerpt is not an ACE citation.</p>{/if}
					{#if verifiedCitation(hit.chunkId)?.verifiedPreview}
						<p class="mt-1 text-[#a39f90] text-[0.55rem] uppercase">Verified source excerpt · bytes {verifiedCitation(hit.chunkId)?.previewSourceByteStart}–{verifiedCitation(hit.chunkId)?.previewSourceByteEnd}</p>
						<p class="text-[#d1cdb8] leading-relaxed whitespace-pre-wrap" data-testid="docs-verified-source-preview">{#each verifiedPreviewParts(verifiedCitation(hit.chunkId)!) as part}{#if part.highlighted}<mark class="bg-[#8a7135] text-[#fff4ca]" data-testid="docs-verified-highlight">{part.text}</mark>{:else}{part.text}{/if}{/each}</p>
					{:else}
						<p class="mt-1 text-[#a39f90] text-[0.55rem] uppercase">Search excerpt preview</p>
						<p class="text-[#d1cdb8] leading-relaxed" data-testid="docs-search-excerpt-preview">{excerptPreview(hit.excerpt)}</p>
					{/if}
					{/each}
					{#if first.filePath}<p class="mt-1 text-[#a39f90] font-mono break-all">Local capture: {first.filePath}</p>{/if}
					{#if first.url}<a href={first.url} class="text-[#a39f90] underline break-all" rel="noreferrer noopener">{first.url}</a>{/if}
				</li>
			{:else}
				<li class="text-[#a39f90]">No matching documentation.</li>
			{/each}
		</ul>
	{/if}

	<details id="docs-local-snapshot" open={!!localQuery} class="text-[0.62rem]" data-testid="docs-local-snapshot">
		<summary class="cursor-pointer text-[#a39f90] font-bold uppercase">Pinned local chunk snapshot · never canonical</summary>
		{#if localSnapshot}
			<p class="mt-2 text-[#d8b26a]" data-testid="docs-local-snapshot-status">{localSnapshot.status} · {localSnapshot.note ?? 'No note'}</p>
			{#if localSnapshot.status === 'LOCAL_UNADMITTED'}
				<p class="mt-1 text-[#a39f90]">{localSnapshot.corpusId} · run {localSnapshot.runId} · {localSnapshot.pagination.total} matching chunks / {localSnapshot.chunkCount} total · {localSnapshot.pageCount} scope-admitted pages · {localSnapshot.failedPageCount} failed page</p>
				<p class="mt-1 font-mono text-[#a39f90]">manifest {localSnapshot.manifestChecksum} · corpus revision {localSnapshot.corpusRevision}</p>
				<form method="GET" action="/admin/atlas#docs-local-snapshot" class="mt-2 flex gap-2" role="search">
					<input type="search" name="localDocq" value={localQuery} maxlength="120" placeholder="Search pinned chunks" aria-label="Search pinned local document chunks" class="flex-1 px-2 py-1 bg-[#23221c] border border-[#5c594c] text-[0.7rem] text-[#efede4]" />
					<button type="submit" class="px-3 py-1 border border-[#5c594c] text-[0.6rem] font-bold uppercase text-[#d1cdb8]">Search snapshot</button>
				</form>
				<ul class="mt-2 space-y-2">
					{#each localSnapshot.chunks as item (item.chunkId)}
						<li class="border border-[#3f3e37] bg-[#23221c] px-3 py-2">
							<p class="font-bold text-[#efede4]">{item.product} · {item.headingPath.join(' › ') || 'Unheaded section'} · chunk #{item.ordinal}</p>
							<p class="mt-1 font-mono text-[#a39f90] break-all">{item.chunkId} · {item.evidenceRevision}</p>
							<p class="mt-1 whitespace-pre-wrap text-[#d1cdb8]">{item.excerpt}</p>
							<a class="mt-1 block text-[#a39f90] underline break-all" href={item.canonicalUrl} rel="noreferrer noopener">{item.canonicalUrl}</a>
						</li>
					{:else}
						<li class="text-[#a39f90]">No local chunks match this query.</li>
					{/each}
				</ul>
				{#if localSnapshot.nextOffset !== null}
					<a class="mt-2 inline-block text-[#a39f90] underline" href={`/admin/atlas?localDocq=${encodeURIComponent(localQuery)}&localDocOffset=${localSnapshot.nextOffset}&manifestChecksum=${encodeURIComponent(localSnapshot.manifestChecksum ?? '')}#docs-local-snapshot`}>Next page</a>
				{/if}
			{/if}
		{:else}
			<p class="mt-2 text-[#a39f90]">Pinned snapshot unavailable. Canonical corpus search remains separate.</p>
		{/if}
	</details>

</section>

<style>
	.doc-rendered-markdown :global(h1),
	.doc-rendered-markdown :global(h2),
	.doc-rendered-markdown :global(h3) {
		color: #f4efe0;
		font-weight: 700;
		margin: 0.9rem 0 0.4rem;
		line-height: 1.3;
	}
	.doc-rendered-markdown :global(h1) { font-size: 1.15rem; border-bottom: 1px solid #3f3e37; padding-bottom: 0.25rem; }
	.doc-rendered-markdown :global(h2) { font-size: 0.98rem; }
	.doc-rendered-markdown :global(h3) { font-size: 0.88rem; color: #d8b26a; }
	.doc-rendered-markdown :global(p) { margin: 0.45rem 0; color: #e6e2d5; }
	.doc-rendered-markdown :global(ul),
	.doc-rendered-markdown :global(ol) { margin: 0.4rem 0; padding-left: 1.25rem; }
	.doc-rendered-markdown :global(pre) {
		background: #12110e;
		border: 1px solid #3f3e37;
		padding: 0.65rem;
		overflow-x: auto;
		margin: 0.5rem 0;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.72rem;
	}
	.doc-rendered-markdown :global(code) {
		background: #2b2922;
		padding: 0.08rem 0.28rem;
		border-radius: 2px;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
	}
	.doc-rendered-markdown :global(pre code) { background: transparent; padding: 0; }
	.doc-rendered-markdown :global(table) {
		width: 100%;
		border-collapse: collapse;
		margin: 0.6rem 0;
		font-size: 0.72rem;
	}
	.doc-rendered-markdown :global(th),
	.doc-rendered-markdown :global(td) {
		border: 1px solid #3f3e37;
		padding: 0.35rem 0.5rem;
		text-align: left;
		vertical-align: top;
	}
	.doc-rendered-markdown :global(th) { background: #23221c; color: #d8b26a; }
	.doc-rendered-markdown :global(a) { color: #d8b26a; text-decoration: underline; }
</style>
