<script lang="ts">

 import type { SimilarCase } from '$lib/types/case-summary';

 let { cases = [] }: {
  cases?: SimilarCase[];
 } = $props();
</script>

<div class="similar-cases-panel">
 <h3>Similar Cases</h3>

 {#if cases.length === 0}
 <div class="empty">
 <p>No similar cases found</p>
 </div>
 {:else}
 <div class="cases-list">
 {#each cases as caseItem (caseItem.id)}
 <div class="case-card">
 <div class="case-header">
 <a href="/cases/{caseItem.id}" class="case-link">
 {caseItem.title}
 </a>
 <span class="relevance-score">
 {( (caseItem.relevanceScore || 0) * 100).toFixed(0)}%
 </span>
 </div>

 {#if caseItem.charges && caseItem.charges.length > 0}
 <div class="charges">
 {#each caseItem.charges.slice(0, 3) as charge}
 <span class="charge-tag">{charge}</span>
 {/each}
 {#if caseItem.charges.length > 3}
 <span class="charge-tag more">+{caseItem.charges.length - 3}</span>
 {/if}
 </div>
 {/if}

 {#if caseItem.outcome}
 <div class="outcome">
 <strong>Outcome:</strong> {caseItem.outcome}
 </div>
 {/if}

 <div class="actions">
 <a href="/cases/{caseItem.id}" class="btn-view">View Case</a>
 </div>
 </div>
 {/each}
 </div>
 {/if}
</div>

<style>
 .similar-cases-panel {
 background: #FAF8F3;
 border: 1px solid #1A1917;
 border-radius: 2px;
 box-shadow: none;
 padding: 1rem;
 color: #141312;
 }

 .similar-cases-panel h3 {
 margin: 0 0 0.85rem 0;
 padding-bottom: 0.5rem;
 border-bottom: 1px solid #1A1917;
 font-family: Georgia, 'Century Schoolbook', Cambria, serif;
 font-size: 0.88rem;
 font-weight: 700;
 text-transform: uppercase;
 letter-spacing: 0.05em;
 color: #141312;
 }

 .empty {
 text-align: center;
 padding: 1.5rem 0;
 color: #483D36;
 font-size: 0.85rem;
 }

 .cases-list {
 display: flex;
 flex-direction: column;
 gap: 0.75rem;
 }

 .case-card {
 background: #F4F1EA;
 border: 1px solid #1A1917;
 border-radius: 2px;
 box-shadow: none;
 padding: 0.85rem;
 transition: background-color 0.14s ease, border-color 0.14s ease;
 }

 .case-card:hover {
 background: #FAF8F3;
 border-color: #67140F;
 box-shadow: none;
 }

 .case-header {
 display: flex;
 justify-content: space-between;
 align-items: flex-start;
 margin-bottom: 0.5rem;
 gap: 0.5rem;
 }

 .case-link {
 color: #67140F;
 font-family: Georgia, 'Century Schoolbook', Cambria, serif;
 text-decoration: none;
 font-weight: 700;
 flex: 1;
 word-break: break-word;
 }

 .case-link:hover {
 text-decoration: underline;
 color: #141312;
 }

 .relevance-score {
 background-color: #1A1917;
 color: #FAF8F3;
 border: 1px solid #1A1917;
 padding: 0.18rem 0.45rem;
 border-radius: 2px;
 font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
 font-size: 0.72rem;
 font-weight: 700;
 white-space: nowrap;
 }

 .charges {
 display: flex;
 flex-wrap: wrap;
 gap: 0.4rem;
 margin-bottom: 0.5rem;
 }

 .charge-tag {
 background-color: #FAF8F3;
 border: 1px solid #1A1917;
 color: #141312;
 padding: 0.15rem 0.45rem;
 border-radius: 2px;
 font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
 font-size: 0.7rem;
 }

 .charge-tag.more {
 background-color: #EBE6DA;
 font-weight: 700;
 }

 .outcome {
 font-size: 0.82rem;
 color: #483D36;
 margin-bottom: 0.5rem;
 }

 .outcome strong {
 color: #141312;
 }

 .actions {
 display: flex;
 gap: 0.5rem;
 margin-top: 0.65rem;
 }

 .btn-view {
 flex: 1;
 padding: 0.45rem;
 background-color: #1A1917;
 border: 1px solid #1A1917;
 color: #FAF8F3;
 text-decoration: none;
 border-radius: 2px;
 text-align: center;
 font-size: 0.76rem;
 font-weight: 600;
 text-transform: uppercase;
 letter-spacing: 0.05em;
 box-shadow: none;
 transition: background-color 0.14s ease, border-color 0.14s ease;
 }

 .btn-view:hover {
 background-color: #67140F;
 border-color: #67140F;
 }
</style>



