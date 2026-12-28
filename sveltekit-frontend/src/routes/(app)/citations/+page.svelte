<script lang="ts">
  import Button from '$lib/components/ui/Button.svelte';
  import Icon from '$lib/components/ui/Icon.svelte';
  import { goto } from '$app/navigation';
  import { analytics } from '$lib/stores/analytics.svelte';
  import DropdownMenu from '$lib/components/ui/DropdownMenu.svelte';
  import { citationCache } from '$lib/ai/citation-cache.js';
  import Skeleton from '$lib/components/ui/Skeleton.svelte';
  import CitationManager from '$lib/components/legal/CitationManager.svelte';
  import CitationDetail from '$lib/components/legal-ai/CitationDetail.svelte';
  import StatuteActionPanel from '$lib/components/legal/StatuteActionPanel.svelte';
  import RelatedCasesPanel from '$lib/components/legal-ai/RelatedCasesPanel.svelte';
  import StatuteDetail from '$lib/components/legal-ai/StatuteDetail.svelte';
  import SearchBox from '$lib/components/SearchBox.svelte';
  import CitationLink from '$lib/components/CitationLink.svelte';
  import CitationSaveForm from '$lib/components/citations/CitationSaveForm.svelte';
  import CitationSearch from '$lib/components/legal-ai/CitationSearch.svelte';
  import CitationCollections from '$lib/components/citations/CitationCollections.svelte';
  import CitationList from '$lib/components/citations/CitationList.svelte';
  import CitationInspector from '$lib/components/source-validation/CitationInspector.svelte';
  import AttachToCaseModal from '$lib/components/legal-ai/AttachToCaseModal.svelte';
  import CollectionDetail from '$lib/components/legal-ai/CollectionDetail.svelte';
  import CitationLibraryPage from '$lib/components/legal-ai/CitationLibraryPage.svelte';
  import LinkMetadataForm from '$lib/components/legal-ai/LinkMetadataForm.svelte';
  import LegalPrecedentCard from '$lib/components/legal/LegalPrecedentCard.svelte';
  import CitationsSaveButton from '$lib/components/citations/CitationsSaveButton.svelte';
  import CitationViewModal from '$lib/components/citations/CitationViewModal.svelte';

  // Quick View modal state
  let quickViewCitation = $state<any>(null);
  let showQuickView = $state(false);

  let viewMode = $state<'list' | 'manager'>('list');
  let showGpuSearch = $state(false);
  let showSaveForm = $state(false);
  let showAdvancedSearch = $state(false);
  let showCollections = $state(false);
  let showCitationBrowser = $state(false);
  let showCitationInspector = $state(false);
  let inspectorCitation = $state<any>({ source_file: '', content: '', metadata: {}, confidence_score: 0 });
  let selectedCitation = $state<any>(null);
  let showAttachModal = $state(false);
  let attachStatuteCode = $state<string | null>(null);
  let attachCitationId = $state<string | null>(null);
  let selectedCollection = $state<any>(null);
  let showLibraryPage = $state(false);
  let showLinkEditor = $state(false);
  let editingLink = $state<any>(null);
  let showKnowledgeBase = $state(false);
  let kbQuery = $state('');
  let kbSearching = $state(false);

  async function exportCitations(format: 'json' | 'pdf') {
    try {
      const res = await fetch(`/api/citations/export/${format}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `citations-export.${format === 'pdf' ? 'txt' : format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(`Failed to export citations as ${format}:`, err);
    }
  }

  // Citation tags
  let citationTagsMap = $state<Record<string, { tag: string; color: string }[]>>({});
  let addingTagFor = $state<string | null>(null);
  let newTagInput = $state('');
  const TAG_PRESETS = [
    { tag: 'key authority', color: '#eab308' },
    { tag: 'supporting', color: '#22c55e' },
    { tag: 'opposing', color: '#ef4444' },
    { tag: 'distinguished', color: '#a855f7' },
    { tag: 'overruled', color: '#dc2626' },
    { tag: 'cited', color: '#3b82f6' },
  ];

  async function loadTagsForCitation(citationId: string) {
    try {
      const res = await fetch(`/api/citations/${citationId}/tags`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const data = await res.json();
        citationTagsMap[citationId] = data.tags ?? [];
      }
    } catch { /* ignore */ }
  }

  async function addTagToCitation(citationId: string, tag: string, color: string) {
    try {
      await fetch(`/api/citations/${citationId}/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag, color }),
        signal: AbortSignal.timeout(30_000)
      });
      await loadTagsForCitation(citationId);
    } catch { /* ignore */ }
    newTagInput = '';
    addingTagFor = null;
  }

  async function removeTagFromCitation(citationId: string, tag: string) {
    try {
      await fetch(`/api/citations/${citationId}/tags`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag }),
        signal: AbortSignal.timeout(30_000)
      });
      citationTagsMap[citationId] = (citationTagsMap[citationId] ?? []).filter(t => t.tag !== tag);
    } catch { /* ignore */ }
  }

  let kbResults = $state<{ glossary: any[]; statutes: any[]; precedents: any[] }>({ glossary: [], statutes: [], precedents: [] });
  let kbTiming = $state<Record<string, number>>({});
  let kbDebounceTimer = $state<ReturnType<typeof setTimeout> | null>(null);

  function searchKnowledgeBase(query: string) {
    if (query.length < 2) {
      kbResults = { glossary: [], statutes: [], precedents: [] };
      return;
    }
    kbSearching = true;
    const body = JSON.stringify({ query, limit: 10 });
    const headers = { 'Content-Type': 'application/json' };
    const start = performance.now();

    Promise.all([
      fetch('/api/glossary/search', { method: 'POST', headers, body, signal: AbortSignal.timeout(30_000) }).then(r => r.ok ? r.json() : { results: [] }).catch(() => ({ results: [] })),
      fetch('/api/statutes/search', { method: 'POST', headers, body, signal: AbortSignal.timeout(30_000) }).then(r => r.ok ? r.json() : { results: [] }).catch(() => ({ results: [] })),
      fetch('/api/precedents/search', { method: 'POST', headers, body, signal: AbortSignal.timeout(30_000) }).then(r => r.ok ? r.json() : { results: [] }).catch(() => ({ results: [] })),
    ]).then(([g, s, p]) => {
      kbResults = {
        glossary: g.results ?? [],
        statutes: s.results ?? [],
        precedents: p.results ?? [],
      };
      kbTiming = { totalMs: Math.round(performance.now() - start) };
    }).finally(() => {
      kbSearching = false;
    });
  }

  // Collection quick-add
  let userCollections = $state<{ id: string; name: string; color: string }[]>([]);
  let collectionsLoaded = $state(false);
  let addingToCollectionFor = $state<string | null>(null);

  async function loadUserCollections() {
    if (collectionsLoaded) return;
    try {
      const res = await fetch('/api/citations/collections', { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        userCollections = await res.json();
        collectionsLoaded = true;
      }
    } catch { /* ignore */ }
  }

  async function addToCollection(collectionId: string, citationId: string) {
    try {
      await fetch(`/api/citations/collections/${collectionId}/citations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ citationId }),
        signal: AbortSignal.timeout(30_000)
      });
    } catch { /* ignore */ }
    addingToCollectionFor = null;
  }

  interface Citation {
    id: string;
    citationType: string;
    formattedCitation: string;
    quotedText: string;
    legalPrinciple: string;
    relevanceScore: number;
    isKeyAuthority: boolean;
    documentTitle?: string;
    caseTitle?: string;
    sourceUrl?: string;
    jurisdiction?: string;
    effectiveDate?: string;
    amendedDate?: string;
    createdAt?: string;
  }

  // Corpus / jurisdiction navigation
  const CORPUS_TABS = [
    { id: 'all',             label: 'All Sources',   icon: 'yorha-evidence' },
    { id: 'statute',         label: 'Statutes',      icon: 'yorha-law-book' },
    { id: 'case_law',        label: 'Case Law',      icon: 'yorha-precedent' },
    { id: 'regulation',      label: 'Regulations',   icon: 'yorha-regulation' },
    { id: 'executive_order', label: 'Exec. Orders',  icon: 'yorha-integrity' },
    { id: 'treaty',          label: 'Treaties',      icon: 'yorha-network' },
    { id: 'glossary',        label: 'Glossary', special: true, icon: 'yorha-glossary' },
  ] as const;

  function setCorpusFilter(id: string) {
    if (id === 'glossary') {
      showKnowledgeBase = true;
      citationType = 'all';
    } else {
      showKnowledgeBase = false;
      citationType = id;
    }
  }

  function inferJurisdiction(code: string): string {
    if (!code) return '';
    if (/^\d+\s+U\.?S\.?C/i.test(code))         return 'Federal';
    if (/\bCFR\b/i.test(code))                   return 'Fed. Reg.';
    if (/\bPub\.?\s*L\.?/i.test(code))          return 'Federal';
    if (/\bF\.\s*(?:2d|3d|4th|Supp)/i.test(code)) return 'Federal';
    if (/\b(?:Cal\.|CA)\b/i.test(code))          return 'CA';
    if (/\b(?:N\.?Y\.?|New York)\b/i.test(code)) return 'NY';
    if (/\b(?:Tex\.|TX)\b/i.test(code))          return 'TX';
    if (/\b(?:Fla\.|FL)\b/i.test(code))          return 'FL';
    return '';
  }

  function formatCitationDate(iso?: string): string {
    if (!iso) return '';
    try { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
    catch { return ''; }
  }

  let citations = $state<Citation[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let searchQuery = $state('');
  let citationType = $state('all');

  const citationTypes = ['all', 'statute', 'case_law', 'regulation', 'rule', 'executive_order', 'treaty'];

  let filteredCitations = $derived.by(() => {
    let result = citations;
    if (citationType !== 'all') {
      result = result.filter(c => c.citationType === citationType);
    }
    if (searchQuery && !cachedSearchActive) {
      const q = searchQuery.toLowerCase();
      result = result.filter(c =>
        c.formattedCitation.toLowerCase().includes(q) ||
        c.legalPrinciple?.toLowerCase().includes(q) ||
        c.documentTitle?.toLowerCase().includes(q)
      );
    }
    return result;
  });

  // Cache-enhanced search state
  let cachedSearchActive = $state(false);
  let cachedSearchResults = $state<any[]>([]);
  let searchDebounce: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    loadCitations();
  });

  // Debounced fuzzy + RAG search via citation cache
  $effect(() => {
    const q = searchQuery;
    if (searchDebounce) clearTimeout(searchDebounce);

    if (!q || q.length < 2) {
      cachedSearchActive = false;
      cachedSearchResults = [];
      return;
    }

    searchDebounce = setTimeout(async () => {
      try {
        const results = await citationCache.searchCitations(q, { limit: 20, ragFallback: true });
        if (results.length > 0) {
          cachedSearchResults = results;
          cachedSearchActive = true;
        }
      } catch { /* fallback to server filter */ }
    }, 300);
  });

  async function loadCitations() {
    if (searchQuery) analytics.track('rag_search', { query: searchQuery.slice(0, 200), source: 'citations' });
    try {
      loading = true;
      error = null;
      const params = new URLSearchParams();
      if (searchQuery) params.set('search', searchQuery);
      if (citationType !== 'all') params.set('citationType', citationType);
      const response = await fetch(`/api/citations?${params}`, { signal: AbortSignal.timeout(30_000) });
      if (response.ok) {
        const data = await response.json();
        citations = Array.isArray(data.citations) ? data.citations : [];
        // Backfill local cache with server results
        for (const c of citations) {
          citationCache.saveCitationLocal({
            id: c.id,
            statuteCode: c.formattedCitation ?? '',
            statuteTitle: c.documentTitle ?? c.caseTitle,
            highlightedText: c.quotedText,
            notes: c.legalPrinciple,
            createdAt: new Date().toISOString()
          }).catch(() => {});
        }
      } else {
        error = 'Failed to load citations';
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load citations';
    } finally {
      loading = false;
    }
  }
</script>

<div class="citations-page">
  <header class="cit-header">
    <div class="cit-header-left">
      <div class="cit-header-icon" aria-hidden="true">
        <Icon name="yorha-citation" size={22} />
      </div>
      <div>
        <p class="cit-hero-kicker">LEGAL CORPUS · CITATION REGISTRY</p>
        <h1 class="cit-title">Legal Corpus</h1>
        <p class="cit-subtitle">Statutes · Case Law · Regulations · Treaties · Glossary</p>
      </div>
    </div>
    <div class="cit-header-right">
      <span class="cit-meta-line">Sources: GovInfo · Cornell LII · Open States</span>
      <span class="cit-meta-line">Search: PG18 BM25 · 768-dim semantic corpus</span>
    </div>
  </header>

  <div class="cit-workspace">
  <!-- Stats Row -->
  <div class="cit-stats-row">
    <span class="cit-stat">
      <span class="cit-stat-tag">RES</span>
      <strong>{filteredCitations.length}</strong>
      <span>Results</span>
    </span>
    <span class="cit-stat-divider"></span>
    <span class="cit-stat">
      <span class="cit-stat-tag">TOT</span>
      <strong>{citations.length}</strong>
      <span>Total</span>
    </span>
    {#if cachedSearchActive}
      <span class="cit-stat-divider"></span>
      <span class="cit-stat cached">
        <span class="cit-stat-tag">HIT</span>
        <strong>{cachedSearchResults.length}</strong>
        <span>Cache hits</span>
      </span>
    {/if}
  </div>

  <!-- Action Bar -->
  <div class="cit-action-bar">
    <div class="cit-actions-left">
      <button type="button" class="cit-btn" class:active={viewMode === 'list'} onclick={() => viewMode = 'list'}>
        List
      </button>
      <button type="button" class="cit-btn" class:active={viewMode === 'manager'} onclick={() => viewMode = 'manager'}>
        Manager
      </button>
      <a href="/citations/law" class="cit-btn">
        Law Pages ↗
      </a>
    </div>
    <div class="cit-actions-right">
      <button type="button" class="cit-btn primary" onclick={() => (showSaveForm = !showSaveForm)}>
        {showSaveForm ? '− Hide Form' : '+ Save Citation'}
      </button>
      <DropdownMenu
        trigger="More Tools"
        items={[
          { label: 'GPU Search', onClick: () => { showGpuSearch = !showGpuSearch; } },
          { label: 'Advanced Search', onClick: () => { showAdvancedSearch = !showAdvancedSearch; } },
          { separator: true, label: '' },
          { label: 'Law Citation Pages', onClick: () => { goto('/citations/law'); } },
          { label: 'Collections', onClick: () => { showCollections = !showCollections; } },
          { label: 'Citation Browser', onClick: () => { showCitationBrowser = !showCitationBrowser; } },
          { label: 'Citation Library', onClick: () => { showLibraryPage = !showLibraryPage; } },
          { separator: true, label: '' },
          { label: 'Knowledge Base', onClick: () => { showKnowledgeBase = !showKnowledgeBase; } },
          { separator: true, label: '' },
          { label: 'Export JSON', onClick: () => { exportCitations('json'); } },
          { label: 'Export PDF', onClick: () => { exportCitations('pdf'); } },
        ]}
      />
    </div>
  </div>

  <div class="cit-body">

  <!-- Advanced Citation Search -->
  {#if showAdvancedSearch}
    <div class="cit-section">
      <CitationSearch
        placeholder="Search by statute code, title, or keyword..."
        onselect={(c) => {
          selectedCitation = { id: c.id, statute_code: c.statute_code, statute_title: c.statute_title, jurisdiction: c.jurisdiction, severity: c.severity, source_type: c.source_type, highlighted_text: c.notes ?? '', notes: c.notes ?? '', created_at: c.created_at, updated_at: c.created_at };
          showAdvancedSearch = false;
        }}
      />
    </div>
  {/if}

  <!-- Save New Citation -->
  {#if showSaveForm}
    <div class="cit-section">
      <CitationSaveForm
        onsaved={() => { showSaveForm = false; loadCitations(); }}
      />
    </div>
  {/if}

  <!-- Citation Library Page — Full collection management -->
  {#if showLibraryPage}
    <div class="cit-section">
      <CitationLibraryPage />
    </div>
  {/if}

  {#if showGpuSearch}
    <div class="cit-section">
      <SearchBox
        placeholder="GPU-powered legal citation search..."
        limit={10}
        onResults={(data) => {
          const mapped = (data.results ?? []).map((r: any) => ({
            id: r.id ?? r.task_id ?? crypto.randomUUID(),
            citationType: r.metadata?.type ?? 'case_law',
            formattedCitation: r.payload?.slice(0, 120) ?? r.id ?? '',
            quotedText: r.payload ?? '',
            legalPrinciple: r.metadata?.principle ?? '',
            relevanceScore: typeof r.score === 'number' ? 1 - r.score : 0,
            isKeyAuthority: false,
            documentTitle: r.metadata?.document ?? '',
            caseTitle: r.metadata?.case ?? ''
          }));
          if (mapped.length > 0) {
            citations = mapped;
          }
        }}
      />
    </div>
  {/if}

  {#if showCollections}
    <div class="cit-section">
      <CitationCollections
        onSelectCollection={(collection) => {
          selectedCollection = collection;
          showCollections = false;
        }}
      />
    </div>
  {/if}

  <!-- Knowledge Base Search (Glossary + Statutes + Precedents) -->
  {#if showKnowledgeBase}
    <div class="cit-section">
      <div class="kb-panel">
        <div class="kb-header">
          <h3 class="kb-title">Knowledge Base Search</h3>
        </div>
        <div class="kb-content">
          <div class="kb-search-row">
            <input
              type="text"
              bind:value={kbQuery}
              placeholder="Search glossary, statutes, and precedents..."
              oninput={() => {
                if (kbDebounceTimer) clearTimeout(kbDebounceTimer);
                kbDebounceTimer = setTimeout(() => searchKnowledgeBase(kbQuery), 400);
              }}
              class="kb-input"
            />
            {#if kbSearching}
              <span class="kb-status searching">Searching...</span>
            {:else if kbTiming.totalMs}
              <span class="kb-status">{kbTiming.totalMs}ms</span>
            {/if}
          </div>

          {#if kbResults.glossary.length > 0}
            <div>
              <h4 class="kb-section-label">Glossary ({kbResults.glossary.length})</h4>
              <div class="kb-results-list">
                {#each kbResults.glossary as term (term.id ?? term.term)}
                  <div class="kb-result-card">
                    <div class="kb-result-head">
                      <span class="kb-term-name">{term.term}</span>
                      {#if term.category}
                        <span class="kb-tag">{term.category}</span>
                      {/if}
                      <span class="kb-score">{Math.round((term.similarity ?? 0) * 100)}%</span>
                    </div>
                    <p class="kb-result-text">{term.definition}</p>
                  </div>
                {/each}
              </div>
            </div>
          {/if}

          {#if kbResults.statutes.length > 0}
            <div>
              <h4 class="kb-section-label">Statutes ({kbResults.statutes.length})</h4>
              <div class="kb-results-list">
                {#each kbResults.statutes as statute (statute.chunkId ?? statute.statuteId)}
                  <div class="kb-result-card kb-hoverable">
                    <div class="kb-result-head">
                      <span class="kb-statute-name">{statute.statuteTitle}</span>
                      {#if statute.section}
                        <span class="kb-mono-tag">{statute.section}</span>
                      {/if}
                      <span class="kb-score">{Math.round((statute.similarity ?? 0) * 100)}%</span>
                    </div>
                    {#if statute.jurisdiction}
                      <span class="kb-jurisdiction">{statute.jurisdiction}</span>
                    {/if}
                    <p class="kb-result-text">{statute.content}</p>
                    <div class="kb-result-action">
                      <Button
                        size="sm"
                        variant="ghost"
                        onclick={() => goto(`/library/${statute.docId}/node/${statute.statuteId}`)}
                      >
                        View Full Statute →
                      </Button>
                    </div>
                  </div>
                {/each}
              </div>
            </div>
          {/if}

          {#if kbResults.precedents.length > 0}
            <div>
              <h4 class="kb-section-label">Precedents ({kbResults.precedents.length})</h4>
              <div class="kb-results-list prec">
                {#each kbResults.precedents as prec (prec.id ?? prec.title)}
                  {@const precedentData = {
                    id: prec.id ?? crypto.randomUUID(),
                    caseNumber: prec.citation ?? '',
                    caseName: prec.title ?? 'Unknown',
                    court: prec.court ?? '',
                    jurisdiction: (prec.jurisdiction === 'federal' || prec.jurisdiction === 'state' || prec.jurisdiction === 'local' || prec.jurisdiction === 'international') ? prec.jurisdiction : 'federal',
                    date: prec.decisionDate ? new Date(prec.decisionDate) : new Date(),
                    judge: prec.judge ?? '',
                    summary: prec.summary ?? '',
                    keyIssues: prec.keyIssues ?? [],
                    holding: prec.holding ?? '',
                    reasoning: prec.reasoning ?? [],
                    legalAreas: prec.legalAreas ?? [],
                    citations: prec.citationCount ?? 0,
                    relevanceScore: Math.round((prec.similarity ?? 0) * 100),
                    precedentType: 'persuasive' as const
                  }}
                  <LegalPrecedentCard
                    precedent={precedentData}
                    showRelevanceScore={true}
                    expandable={true}
                    interactive={true}
                    onViewFull={(p) => {
                      selectedCitation = {
                        id: p.id,
                        statute_code: p.caseNumber || p.caseName,
                        statute_title: p.caseName,
                        jurisdiction: p.court,
                        severity: 'case_law',
                        source_type: 'auto_extracted' as const,
                        highlighted_text: p.summary,
                        notes: '',
                        created_at: p.date.toISOString(),
                        updated_at: new Date().toISOString(),
                      };
                    }}
                  />
                {/each}
              </div>
            </div>
          {/if}

          {#if !kbSearching && kbQuery.length >= 2 && kbResults.glossary.length === 0 && kbResults.statutes.length === 0 && kbResults.precedents.length === 0}
            <p class="kb-empty">No results found for "{kbQuery}"</p>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  <!-- Citation Browser (API-backed paginated list) -->
  {#if showCitationBrowser}
    <div class="cit-section">
      <CitationList
        searchQuery={searchQuery}
        sourceTypeFilter={citationType !== 'all' ? citationType : ''}
        limit={20}
      />
    </div>
  {/if}

  {#if viewMode === 'manager'}
    <CitationManager />
  {:else}

  <!-- Corpus / jurisdiction navigation strip -->
  <div class="cit-corpus-tabs">
    {#each CORPUS_TABS as tab}
      <button
        type="button"
        class="cit-corpus-tab"
        class:active={(tab.id === 'glossary' ? showKnowledgeBase : citationType === tab.id)}
        onclick={() => setCorpusFilter(tab.id)}
      >
        <Icon name={tab.icon} size={14} />
        {tab.label}
      </button>
    {/each}
    <span class="cit-corpus-count">{filteredCitations.length} result{filteredCitations.length === 1 ? '' : 's'}</span>
  </div>

  <!-- Search / Filter -->
  <div class="cit-search-panel">
    <div class="cit-search-row">
      <input
        type="text"
        placeholder="Search citations by code, principle, or keyword…"
        bind:value={searchQuery}
        oninput={() => loadCitations()}
        class="cit-search-input"
      />
      <select
        bind:value={citationType}
        onchange={() => loadCitations()}
        class="cit-search-select"
      >
        {#each citationTypes as type}
          <option value={type}>{type === 'all' ? 'All Types' : type.replace('_', ' ')}</option>
        {/each}
      </select>
    </div>
  </div>

  {#if loading}
    <div class="cit-list">
      {#each Array(6) as _, i}
        <div class="cit-skel-card">
          <div class="cit-skel-top">
            <Skeleton variant="text" width="40%" height="1.2em" />
            <div class="cit-skel-badges">
              <Skeleton variant="rect" width="80px" height="24px" />
              <Skeleton variant="rect" width="60px" height="24px" />
            </div>
          </div>
          <div class="cit-skel-body">
            <Skeleton variant="text" width="90%" height="1em" />
            <Skeleton variant="text" width="95%" height="0.875em" />
            <Skeleton variant="text" width="85%" height="0.875em" />
          </div>
          <div class="cit-skel-footer">
            <Skeleton variant="text" width="120px" height="0.75em" />
            <Skeleton variant="text" width="100px" height="0.75em" />
            <Skeleton variant="text" width="80px" height="0.75em" />
          </div>
        </div>
      {/each}
    </div>
  {:else if error}
    <div class="cit-error-panel">
      <p class="cit-error-text">{error}</p>
      <Button onclick={() => loadCitations()}>Retry</Button>
    </div>
  {:else if filteredCitations.length === 0}
    <div class="cit-empty-panel">
      <p class="cit-empty-title">No citations found</p>
      <p class="cit-empty-desc">Try adjusting your search or filter criteria</p>
    </div>
  {:else}
    <div class="cit-list">
      {#each filteredCitations as citation (citation.id)}
        <div
          class="cit-card"
          class:selected={selectedCitation?.id === citation.id}
          onclick={() => (selectedCitation = selectedCitation?.id === citation.id ? null : { id: citation.id, statute_code: citation.formattedCitation, statute_title: citation.legalPrinciple, jurisdiction: citation.documentTitle, severity: citation.citationType, source_type: 'auto_extracted' as const, highlighted_text: citation.quotedText, notes: '', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { selectedCitation = selectedCitation?.id === citation.id ? null : { id: citation.id, statute_code: citation.formattedCitation, statute_title: citation.legalPrinciple, jurisdiction: citation.documentTitle, severity: citation.citationType, source_type: 'auto_extracted' as const, highlighted_text: citation.quotedText, notes: '', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }; } }}
          role="button"
          tabindex="0"
        >
          <div class="cit-card-top">
            <span class="cit-card-code">{citation.formattedCitation}</span>
            <div class="cit-card-actions">
              <button
                type="button"
                class="cit-mini-btn"
                onclick={(e) => { e.stopPropagation(); quickViewCitation = citation; showQuickView = true; }}
                title="Quick view"
              >
                View
              </button>
              <CitationsSaveButton
                citation={{ statute_code: citation.formattedCitation, statute_title: citation.legalPrinciple, jurisdiction: citation.documentTitle, severity: citation.citationType, highlighted_text: citation.quotedText, source_type: 'auto_extracted' }}
                size="sm"
              />
              <div class="cit-collection-wrap">
                <button
                  class="cit-mini-btn"
                  onclick={() => { addingToCollectionFor = addingToCollectionFor === citation.id ? null : citation.id; loadUserCollections(); }}
                >+ collection</button>
                {#if addingToCollectionFor === citation.id && userCollections.length > 0}
                  <div class="cit-collection-dropdown">
                    {#each userCollections as col}
                      <button
                        class="cit-collection-item"
                        onclick={() => addToCollection(col.id, citation.id)}
                      >
                        <span class="cit-collection-dot" style="background: {col.color}"></span>
                        {col.name}
                      </button>
                    {/each}
                  </div>
                {:else if addingToCollectionFor === citation.id && collectionsLoaded}
                  <div class="cit-collection-dropdown">
                    <p class="cit-collection-empty">No collections yet</p>
                  </div>
                {/if}
              </div>
              <span class="cit-type-badge">
                {citation.citationType.replace('_', ' ')}
              </span>
              {#if citation.isKeyAuthority}
                <span class="cit-key-badge">
                  Key Authority
                </span>
              {/if}
            </div>
          </div>

          {#if citation.legalPrinciple}
            <p class="cit-card-principle">{citation.legalPrinciple}</p>
          {/if}
          {#if citation.quotedText}
            <blockquote class="cit-card-quote">
              <CitationLink text={citation.quotedText} />
            </blockquote>
          {/if}

          <!-- Source trust metadata row -->
          <div class="cit-card-meta">
            {#if citation.jurisdiction || inferJurisdiction(citation.formattedCitation)}
              {@const juris = citation.jurisdiction || inferJurisdiction(citation.formattedCitation)}
              <span class="cit-juris-badge">{juris}</span>
            {/if}
            {#if citation.effectiveDate || citation.createdAt}
              <span class="cit-date-text">
                {formatCitationDate(citation.effectiveDate ?? citation.createdAt)}
              </span>
            {/if}
            {#if citation.caseTitle}
              <span class="cit-meta-text">Case: {citation.caseTitle}</span>
            {/if}
            {#if citation.documentTitle && !citation.caseTitle}
              <span class="cit-meta-text">{citation.documentTitle}</span>
            {/if}
            <span class="cit-meta-right">
              {#if citation.sourceUrl}
                <span class="cit-verified-badge">✓ Verified</span>
              {:else}
                <span class="cit-unverified-badge">Unverified</span>
              {/if}
              <span class="cit-relevance">{Math.round(citation.relevanceScore * 100)}% relevance</span>
            </span>
          </div>

          <!-- Research workflow actions -->
          <div class="cit-card-workflow">
            {#if citation.sourceUrl}
              <a
                href={citation.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="cit-workflow-btn"
              >View Official Text ↗</a>
            {/if}
            <button
              class="cit-workflow-btn"
              onclick={() => { kbQuery = citation.formattedCitation; showKnowledgeBase = true; if (kbDebounceTimer) clearTimeout(kbDebounceTimer); kbDebounceTimer = setTimeout(() => searchKnowledgeBase(kbQuery), 100); }}
            >Show Related Cases</button>
            <button
              class="cit-workflow-btn"
              onclick={() => { kbQuery = citation.formattedCitation; showKnowledgeBase = true; if (kbDebounceTimer) clearTimeout(kbDebounceTimer); kbDebounceTimer = setTimeout(() => searchKnowledgeBase(kbQuery), 100); }}
            >Glossary Terms</button>
            <button
              class="cit-workflow-btn"
              onclick={() => { citationType = 'regulation'; loadCitations(); }}
            >Related Regulations</button>
          </div>

          <!-- Tags row -->
          <div class="cit-card-tags">
            {#each citationTagsMap[citation.id] ?? [] as t (t.tag)}
              <button
                type="button"
                class="cit-tag-pill"
                style="background-color: {t.color}"
                onclick={(e) => { e.stopPropagation(); removeTagFromCitation(citation.id, t.tag); }}
                title="Click to remove"
              >
                {t.tag} ×
              </button>
            {/each}
            {#if addingTagFor === citation.id}
              <div class="cit-tag-adder">
                {#each TAG_PRESETS as preset}
                  <button
                    class="cit-tag-preset"
                    style="background-color: {preset.color}"
                    onclick={(e) => { e.stopPropagation(); addTagToCitation(citation.id, preset.tag, preset.color); }}
                  >{preset.tag}</button>
                {/each}
                <input
                  type="text"
                  bind:value={newTagInput}
                  placeholder="custom..."
                  class="cit-tag-input"
                  onkeydown={(e) => { if (e.key === 'Enter' && newTagInput.trim()) addTagToCitation(citation.id, newTagInput.trim(), '#6b7280'); }}
                />
              </div>
            {:else}
              <button
                class="cit-mini-btn"
                onclick={(e) => { e.stopPropagation(); addingTagFor = citation.id; loadTagsForCitation(citation.id); }}
              >+ tag</button>
            {/if}
          </div>
        </div>
      {/each}
    </div>

    {#if selectedCitation}
      <div class="cit-selected-section">
        <div class="cit-selected-header">
          <h3 class="cit-selected-title">Selected Citation</h3>
          <CitationsSaveButton
            citation={{ statute_code: selectedCitation.statute_code, statute_title: selectedCitation.statute_title, jurisdiction: selectedCitation.jurisdiction, severity: selectedCitation.severity, highlighted_text: selectedCitation.highlighted_text, source_type: selectedCitation.source_type }}
            size="md"
          />
        </div>
        <CitationDetail
          citation={selectedCitation}
          onupdated={() => { selectedCitation = null; loadCitations(); }}
          ondelete={() => { selectedCitation = null; loadCitations(); }}
          onattachtocase={() => { attachStatuteCode = selectedCitation?.statute_code ?? null; attachCitationId = selectedCitation?.id ?? null; showAttachModal = true; }}
        />
        <StatuteActionPanel
          statute={{
            titleNumber: 0,
            section: selectedCitation.statute_code ?? '',
            id: selectedCitation.id,
            fullCitation: selectedCitation.statute_code ?? '',
            text: selectedCitation.highlighted_text ?? '',
            heading: selectedCitation.statute_title ?? ''
          }}
        />
        <StatuteDetail
          statute={{ id: selectedCitation.id, code: selectedCitation.statute_code ?? '', title: selectedCitation.statute_title ?? '', full_text: selectedCitation.highlighted_text ?? '', jurisdiction: selectedCitation.jurisdiction ?? '' }}
          onattachtocase={() => { attachStatuteCode = selectedCitation?.statute_code ?? null; attachCitationId = selectedCitation?.id ?? null; showAttachModal = true; }}
          onsavecitation={async (statute) => {
            if (!statute) return;
            await fetch('/api/citations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statute_code: statute.code ?? statute.id, statute_title: statute.title, jurisdiction: statute.jurisdiction ?? '', highlighted_text: statute.full_text ?? '' }), signal: AbortSignal.timeout(30_000) }).catch(() => {});
          }}
        />
        <RelatedCasesPanel
          statuteCode={selectedCitation.statute_code ?? null}
          onviewcase={(c) => { goto(`/cases/${c.id}`); }}
        />
        <div class="cit-link-toggle">
          <button onclick={() => { editingLink = { id: selectedCitation.id, case_id: '', statute_code: selectedCitation.statute_code ?? '', link_type: 'CITED_IN', notes: selectedCitation.notes ?? '', created_at: selectedCitation.created_at ?? new Date().toISOString(), updated_at: new Date().toISOString() }; showLinkEditor = !showLinkEditor; }} class="cit-link-btn">
            {showLinkEditor ? 'Hide Link Editor' : 'Edit Link Metadata'}
          </button>
        </div>
        {#if showLinkEditor && editingLink}
          <div class="cit-link-editor">
            <LinkMetadataForm link={editingLink} onupdated={() => { showLinkEditor = false; loadCitations(); }} />
          </div>
        {/if}
      </div>
    {/if}
  {/if}
  {/if}
  </div><!-- /cit-body -->
  </div><!-- /cit-workspace -->
</div><!-- /citations-page -->

<!-- Quick View Modal -->
<CitationViewModal
  bind:open={showQuickView}
  citation={quickViewCitation}
  onClose={() => { showQuickView = false; quickViewCitation = null; }}
  onViewFull={(c) => {
    selectedCitation = { id: c.id, statute_code: c.formattedCitation, statute_title: c.legalPrinciple, jurisdiction: c.documentTitle, severity: c.citationType, source_type: 'auto_extracted' as const, highlighted_text: c.quotedText, notes: '', created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  }}
  onAttachToCase={(c) => {
    attachStatuteCode = c.formattedCitation ?? null;
    attachCitationId = c.id ?? null;
    showAttachModal = true;
  }}
/>

<!-- Citation Source Inspector Modal -->
<CitationInspector
  citation={inspectorCitation}
  isOpen={showCitationInspector}
  onClose={() => { showCitationInspector = false; }}
/>

<!-- Attach to Case Modal -->
<AttachToCaseModal
  isOpen={showAttachModal}
  statuteCode={attachStatuteCode}
  citationId={attachCitationId}
  onattached={() => { showAttachModal = false; loadCitations(); }}
/>

<!-- Collection Detail Panel -->
{#if selectedCollection}
  <div class="cit-selected-section">
    <CollectionDetail
      collection={selectedCollection}
      onback={() => { selectedCollection = null; }}
      ondeleted={() => { selectedCollection = null; }}
    />
  </div>
{/if}

<style>
  /* ── Citations page layout (Image 6 hybrid) ── */
  .citations-page {
    min-height: 100vh;
    min-width: 0;
    max-width: 100%;
    overflow-x: clip;
    box-sizing: border-box;
    background: #ECE7DC;
    color: #141312;
    margin: -2.5rem;
    padding: 0 0 2.5rem;
    font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
  }

  /* ── Slim dark YoRHa hero ── */
  .cit-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.5rem;
    flex-wrap: wrap;
    padding: 0.95rem 2rem;
    background: #1A1917;
    border-bottom: 1px solid #1A1917;
    box-shadow: inset 0 -2px 0 #C9A86A;
    color: #FAF8F3;
  }
  .cit-header-left {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
  }
  .cit-header-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 2px;
    background: #25221F;
    border: 1px solid rgba(201, 168, 106, 0.55);
    color: #C9A86A;
    flex-shrink: 0;
  }
  .cit-hero-kicker {
    margin: 0;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    color: #C9A86A;
  }
  .citations-page .cit-header .cit-title {
    margin: 0.1rem 0 0;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 1.4rem;
    font-weight: 700;
    color: #FAF8F3;
    letter-spacing: 0.01em;
    line-height: 1.2;
  }
  .citations-page .cit-header .cit-subtitle {
    margin: 0.15rem 0 0;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.68rem;
    color: #D6CFC0;
    letter-spacing: 0.04em;
  }
  .cit-header-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.2rem;
  }
  .cit-meta-line {
    font-size: 0.625rem;
    color: #C9A86A;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    letter-spacing: 0.03em;
  }

  .cit-workspace {
    max-width: 82rem;
    margin: 0 auto;
    padding: 1.25rem 1.75rem 0;
    min-width: 0;
    box-sizing: border-box;
  }

  /* ── Stats row ── */
  .cit-stats-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
    padding: 0.6rem 0.9rem;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    box-shadow: none;
    margin-bottom: 0.9rem;
  }
  .cit-stat {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.68rem;
    color: #483D36;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .cit-stat-tag {
    padding: 0.08rem 0.3rem;
    border: 1px solid #1A1917;
    border-radius: 2px;
    background: #F4F1EA;
    color: #141312;
    font-size: 0.56rem;
    font-weight: 700;
  }
  .cit-stat strong {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.95rem;
    color: #141312;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .cit-stat.cached strong {
    color: #8A5A00;
  }
  .cit-stat-divider {
    width: 1px;
    height: 1rem;
    background: rgba(26, 25, 23, 0.25);
  }

  /* ── Action bar ── */
  .cit-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-bottom: 1rem;
    padding-bottom: 0.85rem;
    border-bottom: 1px solid #1A1917;
    flex-wrap: wrap;
  }
  .cit-actions-left,
  .cit-actions-right {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
  }
  .cit-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.4rem 0.75rem;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.68rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #141312;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    cursor: pointer;
    box-shadow: none;
    text-decoration: none;
  }
  .cit-btn:hover {
    background: #F4F1EA;
    border-color: #67140F;
    color: #67140F;
  }
  .cit-btn.active {
    color: #FAF8F3;
    border-color: #1A1917;
    background: #1A1917;
  }
  .cit-btn.primary {
    color: #FAF8F3;
    border-color: #67140F;
    background: #67140F;
  }
  .cit-btn.primary:hover {
    background: #1A1917;
    border-color: #1A1917;
    color: #FAF8F3;
  }

  /* ── Corpus tab strip ── */
  .cit-corpus-tabs {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-bottom: 0.9rem;
    flex-wrap: wrap;
  }
  .cit-corpus-tab {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.36rem 0.68rem;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.66rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #141312;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    cursor: pointer;
    box-shadow: none;
  }
  .cit-corpus-tab:hover {
    background: #F4F1EA;
    border-color: #67140F;
    color: #67140F;
  }
  .cit-corpus-tab.active {
    color: #FAF8F3;
    background: #1A1917;
    border-color: #1A1917;
  }
  .cit-corpus-count {
    margin-left: auto;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.66rem;
    color: #6B6150;
    padding-right: 0.15rem;
    font-variant-numeric: tabular-nums;
  }

  /* ── Body + Section Spacing ── */
  .cit-section { margin-bottom: 1.25rem; }

  /* ── Search / Filter Panel ── */
  .cit-search-panel {
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    padding: 0.85rem;
    margin-bottom: 1.25rem;
    box-shadow: none;
  }
  .cit-search-row {
    display: flex;
    gap: 0.65rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .cit-search-input {
    flex: 1;
    min-width: 12rem;
    padding: 0.45rem 0.7rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FFFFFF;
    color: #141312;
    font-size: 0.86rem;
    outline: none;
    box-shadow: none;
  }
  .cit-search-input::placeholder { color: #6B6150; }
  .cit-search-input:focus { border-color: #67140F; }
  .cit-search-select {
    padding: 0.45rem 0.7rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FFFFFF;
    color: #141312;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.72rem;
    font-weight: 600;
    text-transform: uppercase;
    box-shadow: none;
  }

  /* ── Skeleton Cards ── */
  .cit-list {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .cit-skel-card {
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    padding: 1rem 1.15rem;
    box-shadow: none;
  }
  .cit-skel-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
  }
  .cit-skel-badges {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .cit-skel-body {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    margin-top: 0.75rem;
  }
  .cit-skel-footer {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-top: 0.75rem;
  }

  /* ── Error / Empty ── */
  .cit-error-panel {
    border-radius: 2px;
    border: 1px solid #991B1B;
    border-left: 3px solid #991B1B;
    background: #FAECEB;
    padding: 1.35rem;
    text-align: center;
    box-shadow: none;
  }
  .cit-error-text {
    color: #991B1B;
    font-weight: 600;
    margin: 0 0 0.85rem;
  }
  .cit-empty-panel {
    border-radius: 2px;
    border: 1px dashed #1A1917;
    background: #FAF8F3;
    padding: 3rem 1.5rem;
    text-align: center;
    box-shadow: none;
  }
  .cit-empty-title {
    margin: 0 0 0.35rem;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 1.05rem;
    font-weight: 700;
    color: #141312;
  }
  .cit-empty-desc {
    margin: 0;
    font-size: 0.84rem;
    color: #6B6150;
  }

  /* ── Citation Card (flat cream matching LegalPrecedentCard) ── */
  .cit-card {
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    color: #141312;
    padding: 1rem 1.15rem;
    cursor: pointer;
    box-shadow: none;
    overflow: hidden;
    min-width: 0;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .cit-card:hover {
    background: #F4F1EA;
    border-color: #67140F;
  }
  .cit-card.selected {
    background: #F4F1EA;
    border-color: #1A1917;
    border-left: 4px solid #67140F;
  }
  .cit-card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.5rem;
    flex-wrap: wrap;
  }
  .cit-card-code {
    font-size: 0.9rem;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-weight: 700;
    color: #67140F;
    overflow-wrap: anywhere;
  }
  .cit-card-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .cit-mini-btn {
    padding: 0.18rem 0.45rem;
    border-radius: 2px;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.6rem;
    font-weight: 700;
    text-transform: uppercase;
    color: #141312;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    cursor: pointer;
    box-shadow: none;
  }
  .cit-mini-btn:hover {
    border-color: #67140F;
    color: #67140F;
    background: #F4F1EA;
  }
  .cit-type-badge {
    padding: 0.14rem 0.45rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    font-size: 0.58rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    background: #F4F1EA;
    color: #342D26;
  }
  .cit-key-badge {
    padding: 0.14rem 0.45rem;
    border-radius: 2px;
    border: 1px solid #67140F;
    font-size: 0.58rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    background: #67140F;
    color: #FAF8F3;
  }

  /* ── Card Body ── */
  .cit-card-principle {
    margin: 0 0 0.5rem;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.94rem;
    line-height: 1.5;
    color: #141312;
  }
  .cit-card-quote {
    border-left: 3px solid #67140F;
    background: #F4F1EA;
    padding: 0.5rem 0.75rem;
    color: #342D26;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.82rem;
    font-style: italic;
    line-height: 1.55;
    margin: 0 0 0.7rem;
  }

  /* ── Card Metadata Row ── */
  .cit-card-meta {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    margin-top: 0.65rem;
  }
  .cit-juris-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.12rem 0.45rem;
    border-radius: 2px;
    font-size: 0.6rem;
    font-weight: 700;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    background: #EEF4FB;
    color: #245F9E;
    border: 1px solid #245F9E;
  }
  .cit-date-text {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.64rem;
    color: #6B6150;
    border-left: 1px solid rgba(26, 25, 23, 0.25);
    padding-left: 0.5rem;
  }
  .cit-meta-text {
    font-size: 0.7rem;
    color: #483D36;
  }
  .cit-meta-right {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .cit-verified-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.12rem 0.4rem;
    border-radius: 2px;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.58rem;
    font-weight: 700;
    text-transform: uppercase;
    background: #EBF5EE;
    color: #166534;
    border: 1px solid #166534;
  }
  .cit-unverified-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.12rem 0.4rem;
    border-radius: 2px;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.58rem;
    font-weight: 700;
    text-transform: uppercase;
    background: #F4F1EA;
    color: #6B6150;
    border: 1px solid rgba(26, 25, 23, 0.35);
  }
  .cit-relevance {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.62rem;
    color: #483D36;
    font-variant-numeric: tabular-nums;
  }

  /* ── Workflow Buttons ── */
  .cit-card-workflow {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
    margin-top: 0.6rem;
    padding-top: 0.55rem;
    border-top: 1px solid rgba(26, 25, 23, 0.18);
  }
  .cit-workflow-btn {
    padding: 0.24rem 0.52rem;
    border-radius: 2px;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.6rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #141312;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    cursor: pointer;
    text-decoration: none;
    box-shadow: none;
  }
  .cit-workflow-btn:hover {
    border-color: #67140F;
    color: #67140F;
    background: #F4F1EA;
  }

  /* ── Tags ── */
  .cit-card-tags {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
    margin-top: 0.5rem;
  }
  .cit-tag-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.14rem 0.45rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.6rem;
    font-weight: 700;
    color: #141312;
    cursor: pointer;
  }
  .cit-tag-adder {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    flex-wrap: wrap;
  }
  .cit-tag-preset {
    padding: 0.14rem 0.38rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    font-size: 0.58rem;
    font-weight: 700;
    color: #141312;
    cursor: pointer;
  }
  .cit-tag-preset:hover { opacity: 0.85; }
  .cit-tag-input {
    width: 5rem;
    padding: 0.14rem 0.3rem;
    font-size: 0.64rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FFFFFF;
    color: #141312;
  }

  /* ── Collection Dropdown (flat, no shadow) ── */
  .cit-collection-wrap {
    position: relative;
  }
  .cit-collection-dropdown {
    position: absolute;
    right: 0;
    top: 100%;
    margin-top: 0.25rem;
    z-index: 20;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    box-shadow: none;
    min-width: 11rem;
    padding: 0.25rem 0;
  }
  .cit-collection-item {
    width: 100%;
    text-align: left;
    padding: 0.38rem 0.7rem;
    font-size: 0.76rem;
    color: #141312;
    background: transparent;
    border: 0;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .cit-collection-item:hover { background: #F4F1EA; color: #67140F; }
  .cit-collection-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    flex-shrink: 0;
  }
  .cit-collection-empty {
    margin: 0;
    padding: 0.6rem 0.75rem;
    font-size: 0.74rem;
    color: #6B6150;
  }

  /* ── Selected Citation Section ── */
  .cit-selected-section {
    margin-top: 1.5rem;
    padding: 1rem 1.15rem;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    box-shadow: none;
  }
  .cit-selected-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-bottom: 0.9rem;
    padding-bottom: 0.6rem;
    border-bottom: 1px solid #1A1917;
  }
  .cit-selected-title {
    margin: 0;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 1rem;
    font-weight: 700;
    color: #141312;
  }
  .cit-link-toggle {
    margin-top: 0.9rem;
  }
  .cit-link-btn {
    padding: 0.3rem 0.65rem;
    border-radius: 2px;
    border: 1px solid #67140F;
    background: #FAF8F3;
    color: #67140F;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.66rem;
    font-weight: 700;
    text-transform: uppercase;
    cursor: pointer;
  }
  .cit-link-btn:hover {
    background: #67140F;
    color: #FAF8F3;
  }
  .cit-link-editor {
    margin-top: 0.6rem;
  }

  /* ── Knowledge Base Panel ── */
  .kb-panel {
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    box-shadow: none;
    overflow: hidden;
  }
  .kb-header {
    padding: 0.65rem 0.95rem;
    background: #F4F1EA;
    border-bottom: 1px solid #1A1917;
  }
  .kb-title {
    margin: 0;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #141312;
  }
  .kb-content {
    padding: 0.95rem;
    display: flex;
    flex-direction: column;
    gap: 0.95rem;
  }
  .kb-search-row {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .kb-input {
    flex: 1;
    padding: 0.45rem 0.7rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FFFFFF;
    color: #141312;
    font-size: 0.86rem;
    outline: none;
    box-shadow: none;
  }
  .kb-input::placeholder { color: #6B6150; }
  .kb-input:focus { border-color: #67140F; }
  .kb-status {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.7rem;
    color: #6B6150;
    white-space: nowrap;
  }
  .kb-status.searching {
    color: #67140F;
    font-weight: 700;
  }
  .kb-section-label {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.66rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #6B6150;
    margin: 0 0 0.5rem;
  }
  .kb-results-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .kb-results-list.prec {
    gap: 0.75rem;
  }
  .kb-result-card {
    padding: 0.75rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #F4F1EA;
    box-shadow: none;
  }
  .kb-hoverable:hover {
    border-color: #67140F;
  }
  .kb-result-head {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .kb-term-name {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-weight: 700;
    font-size: 0.9rem;
    color: #67140F;
  }
  .kb-statute-name {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-weight: 700;
    font-size: 0.9rem;
    color: #141312;
  }
  .kb-tag {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.58rem;
    font-weight: 700;
    text-transform: uppercase;
    padding: 0.1rem 0.35rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FAF8F3;
    color: #483D36;
  }
  .kb-mono-tag {
    font-size: 0.64rem;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-weight: 700;
    color: #67140F;
  }
  .kb-score {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.64rem;
    color: #6B6150;
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }
  .kb-jurisdiction {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.62rem;
    color: #245F9E;
  }
  .kb-result-text {
    font-size: 0.8rem;
    color: #342D26;
    margin: 0.3rem 0 0;
    line-height: 1.5;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .kb-result-action {
    margin-top: 0.5rem;
    display: flex;
    justify-content: flex-end;
  }
  .kb-empty {
    color: #6B6150;
    font-size: 0.84rem;
    text-align: center;
    padding: 1rem 0;
  }

  @media (max-width: 760px) {
    .cit-header {
      padding: 0.85rem 1.1rem;
    }
    .cit-header-right {
      align-items: flex-start;
    }
    .cit-workspace {
      padding: 1rem 1.1rem 0;
    }
  }
</style>
