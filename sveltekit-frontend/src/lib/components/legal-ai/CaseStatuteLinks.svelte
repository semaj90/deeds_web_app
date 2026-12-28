<script lang="ts">
	import {
		countCaseStatuteLinksByType,
		normalizeCaseStatuteLinks,
		type CaseStatuteLink,
	} from './case-statute-link-adapter.js';

 let { caseId, showActions = true, ondeleted, onedit, onview }: {
 caseId: string;
 showActions?: boolean;
 ondeleted?: (data: any) => void;
 onedit?: (data: any) => void;
 onview?: (data: any) => void;
 } = $props();
let links: CaseStatuteLink[] = $state([]);
 let isLoading = $state(true);
 let error: string | null = $state(null);
 let stats = $state({
 total: 0,
 byLinkType: {} as Record<string, number>,
	});

 // Filters
 let selectedLinkType = $state('');

 $effect(() => {

 (async () => {
 await loadLinks();
 
})();
 });

 async function loadLinks() {
 isLoading = true;
 error = null;

 try {
 const params = new URLSearchParams();
 if (selectedLinkType) params.set('link_type', selectedLinkType);

 const response = await fetch(`/api/cases/${caseId}/laws?${params}`);
 if (response.ok) {
 const data = await response.json();
 if (data.success) {
  links = normalizeCaseStatuteLinks(data, caseId);
  const computedCounts = countCaseStatuteLinksByType(links);
  const responseStats = data.stats && typeof data.stats === 'object' ? data.stats : {};
  stats = {
  total: typeof responseStats.total === 'number' ? responseStats.total : links.length,
  byLinkType:
  responseStats.byLinkType && typeof responseStats.byLinkType === 'object'
  ? responseStats.byLinkType as Record<string, number>
  : computedCounts,
  };
 } else {
 error = data.error ?? 'Failed to load links';
 }
 } else {
 error = 'Failed to load links';
 }
 } catch (err) {
 error = err instanceof Error ? err.message : 'An error occurred';
 } finally {
 isLoading = false;
 }
 }

 async function deleteLink(statuteCode: string) {
 if (!confirm('Are you sure you want to remove this link?')) {
 return;
 }

 try {
 const response = await fetch(`/api/cases/${ caseId }/laws/${statuteCode}`, {
 method: 'DELETE',
 });

 if (response.ok) {
 links = links.filter((l) => l.statute_code !== statuteCode);
 ondeleted?.({ statute_code: statuteCode });
 } else {
 alert('Failed to delete link');
 }
 } catch (error) {
 console.error('Error deleting link:', error);
 alert('Error deleting link');
 }
 }

 function editLink(link:CaseStatuteLink) {
 onedit?.(link);
 }

 function viewLink(link:CaseStatuteLink) {
 onview?.(link);
 }

 let filteredLinks = $derived(links.filter((link) => {
 if (selectedLinkType && link.link_type !== selectedLinkType) {
 return false;
 }
 return true;
 }));
</script>

<div class="case-statute-links">
 <div class="list-header">
 <h3>Linked Statutes ({filteredLinks.length})</h3>
 <button class="refresh-btn" onclick={ loadLinks } disabled={isLoading}>
 {isLoading ? '⏳' : '🔄'} Refresh
 </button>
 </div>

 <div class="filters">
 <div class="filter-group">
 <label for="link-type-filter">Link Type:</label>
 <select id="link-type-filter" bind:value={selectedLinkType} onchange={ loadLinks }>
 <option value="">All</option>
 {#each Object.keys(stats.byLinkType) as linkType}
 <option value={linkType}>
 {linkType} ({stats.byLinkType[linkType]})
 </option>
 {/each}
 </select>
 </div>
 </div>

 <div class="list-content">
 {#if isLoading}
 <div class="loading">
 <div class="spinner"></div>
 <p>Loading links...</p>
 </div>
 {:else if error}
 <div class="error">
 <p>{error}</p>
 <button onclick={ loadLinks }>Retry</button>
 </div>
 {:else if filteredLinks.length === 0}
 <div class="empty-state">
 <p>No linked statutes</p>
 {#if selectedLinkType}
 <button
 onclick={() => {
 selectedLinkType = '';
 loadLinks();
 }}
 >
 Clear Filters
 </button>
 {/if}
 </div>
 {:else}
 <div class="links-grid">
 {#each filteredLinks as link (link.id)}
 <div class="link-card">
 <div class="card-header">
 <div class="statute-code">
 <span class="code">{link.statute_code}</span>
 <span class="link-type">{link.link_type}</span>
 </div>
 <div class="card-actions">
 <button
 class="action-btn view"
 onclick={() => viewLink(link)}
 title="View details"
 >
 👁️
 </button>
 <button
 class="action-btn edit"
 onclick={() => editLink(link)}
 title="Edit link"
 >
 ✏️
 </button>
 <button
 class="action-btn delete"
 onclick={() => deleteLink(link.statute_code)}
 title="Delete link"
 >
 🗑️
 </button>
 </div>
 </div>

 <div class="card-content">
 {#if link.notes}
 <p class="link-notes">{link.notes}</p>
 {/if}

 <div class="link-footer">
 <span class="created-date">
 {new Date(link.created_at).toLocaleDateString()}
 </span>
 </div>
 </div>
 </div>
 {/each}
 </div>
 {/if}
 </div>
</div>

<style>
 .case-statute-links {
 display: flex;
 flex-direction: column;
 gap: 0.9rem;
 padding: 1rem;
 background: #FAF8F3;
 border: 1px solid #1A1917;
 border-radius: 2px;
 box-shadow: none;
 color: #141312;
 }

 .list-header {
 display: flex;
 justify-content: space-between;
 align-items: center;
 gap: 0.75rem;
 padding-bottom: 0.65rem;
 border-bottom: 1px solid #1A1917;
 }

 .list-header h3 {
 margin: 0;
 font-family: Georgia, 'Century Schoolbook', Cambria, serif;
 font-size: 1.05rem;
 font-weight: 700;
 color: #141312;
 }

 .refresh-btn {
 padding: 0.35rem 0.75rem;
 background-color: #FAF8F3;
 border: 1px solid #1A1917;
 border-radius: 2px;
 color: #141312;
 font-size: 0.75rem;
 font-weight: 600;
 box-shadow: none;
 cursor: pointer;
 transition: background-color 0.14s ease, border-color 0.14s ease;
 }

 .refresh-btn:hover:not(:disabled) {
 background-color: #1A1917;
 color: #FAF8F3;
 }

 .refresh-btn:disabled {
 opacity: 0.55;
 cursor: not-allowed;
 }

 .filters {
 display: flex;
 gap: 1rem;
 flex-wrap: wrap;
 padding: 0.75rem 0.9rem;
 background-color: #F4F1EA;
 border: 1px solid #1A1917;
 border-radius: 2px;
 }

 .filter-group {
 display: flex;
 flex-direction: column;
 gap: 0.25rem;
 }

 .filter-group label {
 font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
 font-size: 0.72rem;
 font-weight: 700;
 text-transform: uppercase;
 letter-spacing: 0.05em;
 color: #483D36;
 }

 .filter-group select {
 padding: 0.4rem 0.55rem;
 background: #FFFFFF;
 color: #141312;
 border: 1px solid #1A1917;
 border-radius: 2px;
 font-size: 0.82rem;
 }

 .list-content {
 min-height: 160px;
 }

 .loading,
 .error,
 .empty-state {
 display: flex;
 flex-direction: column;
 align-items: center;
 justify-content: center;
 min-height: 160px;
 gap: 0.75rem;
 color: #483D36;
 }

 .spinner {
 width: 32px;
 height: 32px;
 border: 3px solid #EBE6DA;
 border-top-color: #67140F;
 border-radius: 2px;
 animation: spin 1s linear infinite;
 }

 @keyframes spin {
 to {
 transform: rotate(360deg);
 }
 }

 .error button,
 .empty-state button {
 padding: 0.45rem 0.9rem;
 background-color: #1A1917;
 color: #FAF8F3;
 border: 1px solid #1A1917;
 border-radius: 2px;
 font-size: 0.75rem;
 font-weight: 600;
 text-transform: uppercase;
 letter-spacing: 0.05em;
 cursor: pointer;
 }

 .error button:hover,
 .empty-state button:hover {
 background-color: #67140F;
 border-color: #67140F;
 }

 .links-grid {
 display: grid;
 grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
 gap: 0.75rem;
 }

 .link-card {
 background-color: #FAF8F3;
 border: 1px solid #1A1917;
 border-radius: 2px;
 box-shadow: none;
 overflow: hidden;
 transition: border-color 0.14s ease;
 }

 .link-card:hover {
 border-color: #67140F;
 box-shadow: none;
 }

 .card-header {
 display: flex;
 justify-content: space-between;
 align-items: center;
 gap: 0.5rem;
 padding: 0.65rem 0.85rem;
 background-color: #F4F1EA;
 border-bottom: 1px solid #1A1917;
 }

 .statute-code {
 display: flex;
 align-items: center;
 gap: 0.45rem;
 flex-wrap: wrap;
 }

 .code {
 font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
 font-size: 0.85rem;
 font-weight: 700;
 color: #67140F;
 }

 .link-type {
 font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
 font-size: 0.68rem;
 background-color: #1A1917;
 color: #FAF8F3;
 padding: 0.15rem 0.45rem;
 border-radius: 2px;
 font-weight: 600;
 text-transform: uppercase;
 }

 .card-actions {
 display: flex;
 gap: 0.25rem;
 }

 .action-btn {
 background: #FAF8F3;
 border: 1px solid #1A1917;
 font-size: 0.82rem;
 cursor: pointer;
 padding: 0.2rem 0.35rem;
 border-radius: 2px;
 color: #141312;
 transition: background-color 0.14s ease, border-color 0.14s ease;
 }

 .action-btn:hover {
 background-color: #EBE6DA;
 border-color: #67140F;
 }

 .action-btn.delete:hover {
 background-color: #FAECEB;
 border-color: #67140F;
 color: #67140F;
 }

 .card-content {
 padding: 0.8rem 0.85rem;
 display: flex;
 flex-direction: column;
 gap: 0.6rem;
 }

 .link-notes {
 margin: 0;
 font-size: 0.82rem;
 color: #483D36;
 font-style: italic;
 }

 .link-footer {
 display: flex;
 justify-content: flex-end;
 padding-top: 0.45rem;
 border-top: 1px solid rgba(26, 25, 23, 0.2);
 }

 .created-date {
 font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
 font-size: 0.72rem;
 color: #6B6150;
 }
</style>




