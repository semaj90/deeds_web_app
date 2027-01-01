<script lang="ts">
	import { browser } from '$app/environment';
	import { onMount } from 'svelte';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll, pushState } from '$app/navigation';
	import { page } from '$app/state';
	import type { ActionData, PageData } from './$types';
	import {
		type AdvancedEvidenceFilters,
		type CaseSelection,
		type CaseLinkTarget,
		defaultAdvancedFilters
	} from '$lib/components/evidence/evidence-utils.js';

	// Components
	import EvidencePageHeader from '$lib/components/evidence/EvidencePageHeader.svelte';
	import EvidenceStatsRow from '$lib/components/evidence/EvidenceStatsRow.svelte';
	import EvidencePrimaryUpload from '$lib/components/evidence/EvidencePrimaryUpload.svelte';
	import EvidenceToolbar from '$lib/components/evidence/EvidenceToolbar.svelte';
	import EvidenceList from '$lib/components/evidence/EvidenceList.svelte';
	import EvidenceFiltersDrawer from '$lib/components/evidence/EvidenceFiltersDrawer.svelte';
	import EvidenceBulkUploadDialog from '$lib/components/evidence/EvidenceBulkUploadDialog.svelte';
	import EvidenceAdvancedToolsMenu from '$lib/components/evidence/EvidenceAdvancedToolsMenu.svelte';
	import EvidenceAiAssistantDrawer from '$lib/components/evidence/EvidenceAiAssistantDrawer.svelte';
	import LinkEvidenceToCaseDialog from '$lib/components/evidence/LinkEvidenceToCaseDialog.svelte';
	import EvidenceCRUDModal from '$lib/components/modals/EvidenceCRUDModal.svelte';
	import EvidenceViewModal from '$lib/components/evidence/EvidenceViewModal.svelte';
	import EvidenceUploadModal from '$lib/components/evidence/EvidenceUploadModal.svelte';
	import EvidenceUploadProgress from '$lib/components/evidence/EvidenceUploadProgress.svelte';
	import ActionPopup from '$lib/components/ActionPopup.svelte';
	import { clearActiveEvidenceUpload, getActiveEvidenceUpload, saveActiveEvidenceUpload, type ActiveEvidenceUploadV1 } from '$lib/components/evidence/upload-progress-storage';
	import Dialog from '$lib/components/ui/Dialog.svelte';
	import { analytics } from '$lib/stores/analytics.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	$effect(() => {
		if (form?.success && form?.evidence && form?.jobId) {
			handleUploadAccepted(
				form.evidence.id,
				form.jobId,
				form.evidence.fileName,
				form.evidence.fileSize,
				Date.now()
			);
		}
	});

	// Upload state
	let selectedFile = $state<File | null>(null);
	let isUploading = $state(false);
	let uploadError = $state<string | null>(null);
	let activeEvidenceUpload = $state<ActiveEvidenceUploadV1 | null>(null);
	let actionPopupFile = $state<{ name: string } | null>(null);
	const uploadStorageUserId = $derived(String(data.user?.id ?? 'anonymous'));

	onMount(() => {
		void getActiveEvidenceUpload(uploadStorageUserId).then((upload) => {
			if (upload) activeEvidenceUpload = upload;
		}).catch((error) => console.warn('[Evidence] Could not restore upload progress:', error));
	});

	function handleUploadAccepted(evidenceId: string, jobId: string, fileName: string, fileSize: number, startedAt: number) {
		const upload = { evidenceId, jobId, fileName, fileSize, startedAt, caseId: activeCaseId || null };
		activeEvidenceUpload = upload;
		void saveActiveEvidenceUpload(uploadStorageUserId, upload).catch((error) => {
			console.warn('[Evidence] Could not save upload resume pointer:', error);
		});
		showUploadPipeline = false;
		void invalidateAll();
	}

	function handleUploadComplete() {
		const jobId = activeEvidenceUpload?.jobId;
		activeEvidenceUpload = null;
		if (jobId) void clearActiveEvidenceUpload(uploadStorageUserId, jobId).catch(() => {});
		void invalidateAll();
	}

	// Search + filter state
	let searchQuery = $state('');
	let typeFilter = $state('all');
	let viewMode = $state<'grid' | 'list'>('grid');
	let advancedFilters = $state<AdvancedEvidenceFilters>({ ...defaultAdvancedFilters });
	let showAdvancedFilters = $state(false);

	// Semantic search
	let searchMode = $state<'local' | 'semantic'>('local');
	let isSearching = $state(false);
	let semanticResults = $state<any[]>([]);
	let searchTiming = $state<Record<string, number>>({});
	let searchDebounceTimer = $state<ReturnType<typeof setTimeout> | null>(null);

	// Panel/dialog visibility
	let showBulkUpload = $state(false);
	let showAiAssistant = $state(false);
	let showAdvancedTools = $state(false);
	let showCaseSelector = $state(false);
	let showUploadPipeline = $state(false);

	// CRUD + delete state
	let showCrudModal = $state(false);
	let crudMode = $state<'create' | 'edit' | 'view'>('create');
	let crudEvidenceId = $state<string | undefined>(undefined);
	let showDeleteConfirm = $state(false);
	let deleteEvidenceId = $state('');
	let deleteEvidenceName = $state('');

	// Case linking
	let linkedCaseTitle = $state('');
	let pendingUploadCaseId = $state<string | null>(null);
	let caseLinkTarget = $state<CaseLinkTarget | null>(null);

	// Component refs
	let aiDrawer = $state<EvidenceAiAssistantDrawer | undefined>(undefined);

	// Evidence detail view modal (from card clicks)
	let viewEvidenceId = $state<string | null>(null);
	let showViewModal = $state(false);

	// Pagination
	let allEvidence = $state<any[]>([]);
	let hasMore = $state(true);
	let isLoadingMore = $state(false);
	let currentPage = $state(1);

	// Sync when data changes (navigation / invalidation)
	$effect(() => {
		allEvidence = data.evidence ?? [];
		hasMore = (data.evidence?.length ?? 0) >= 50;
		currentPage = 1;
	});

	async function loadMore() {
		if (isLoadingMore) return;
		isLoadingMore = true;
		try {
			currentPage++;
			const params = new URLSearchParams({ page: String(currentPage), limit: '50' });
			if (data.caseId) params.set('caseId', data.caseId);
			const res = await fetch(`/api/evidence?${params}`, { signal: AbortSignal.timeout(30_000) });
			if (!res.ok) { currentPage--; return; }
			const result = await res.json();
			const newItems = result.evidence ?? [];
			if (newItems.length > 0) {
				allEvidence = [...allEvidence, ...newItems];
			}
			hasMore = currentPage < (result.totalPages ?? 1);
		} catch {
			currentPage--;
		} finally {
			isLoadingMore = false;
		}
	}

	// React to pushState / popstate (back button closes modal)
	$effect(() => {
		const state = page.state as { showDocumentModal?: boolean; documentId?: string } | undefined;
		if (state?.showDocumentModal && state?.documentId) {
			viewEvidenceId = state.documentId;
			showViewModal = true;
		} else {
			showViewModal = false;
		}
	});

	// Derived
	let activeCaseId = $derived(pendingUploadCaseId ?? data.caseId ?? '');

	let hasActiveEvidenceFilters = $derived(
		searchQuery.trim().length > 0 ||
		typeFilter !== 'all' ||
		advancedFilters.status !== 'all' ||
		advancedFilters.case !== 'all' ||
		advancedFilters.dateRange !== 'all' ||
		advancedFilters.aiAnalyzed !== 'all'
	);

	let filteredEvidence = $derived(
		allEvidence.filter((doc: any) => matchesSearchQuery(doc) && matchesAdvancedFilters(doc))
	);

	let displayEvidence = $derived.by(() => {
		if (searchMode === 'semantic' && semanticResults.length > 0) {
			return semanticResults.filter((doc: any) => matchesAdvancedFilters(doc));
		}
		return filteredEvidence;
	});

	// Filter functions
	function matchesSearchQuery(doc: any) {
		const query = searchQuery.trim().toLowerCase();
		if (!query) return true;
		return [doc.title, doc.fileName, doc.file_name, doc.description, doc.content]
			.filter((v): v is string => typeof v === 'string' && v.length > 0)
			.some((v) => v.toLowerCase().includes(query));
	}

	function matchesSelectedType(doc: any) {
		const ft = String(doc.fileType ?? doc.file_type ?? '').toLowerCase();
		if (typeFilter === 'all') return true;
		if (typeFilter === 'pdf') return ft.includes('pdf');
		if (typeFilter === 'image') return ft.startsWith('image/') || ft.includes('image');
		if (typeFilter === 'document') return ft.includes('word') || ft.includes('text') || ft.includes('officedocument');
		return true;
	}

	function isAiAnalyzed(doc: any) {
		return Boolean(doc.summary ?? doc.aiSummary ?? doc.aiAnalysis ?? doc.metadata?.analysis ?? doc.metadata?.entities);
	}

	function matchesDateRange(doc: any, range: string) {
		if (range === 'all') return true;
		const value = doc.createdAt ?? doc.created_at ?? doc.updatedAt ?? doc.updated_at;
		if (!value) return false;
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return false;
		const now = new Date();
		const start = new Date(now);
		if (range === 'today') { start.setHours(0, 0, 0, 0); return date >= start; }
		if (range === 'week') { start.setDate(now.getDate() - 7); return date >= start; }
		if (range === 'month') { start.setMonth(now.getMonth() - 1); return date >= start; }
		if (range === 'quarter') { start.setMonth(now.getMonth() - 3); return date >= start; }
		return true;
	}

	function matchesAdvancedFilters(doc: any) {
		const status = String(doc.status ?? doc.processingStatus ?? doc.documentStatus ?? '').toLowerCase();
		const caseRef = [doc.caseNumber, doc.case_number, doc.caseId, doc.case_id, doc.caseTitle, doc.case_title]
			.filter(Boolean).join(' ').toLowerCase();
		const matchesStatus = advancedFilters.status === 'all' || status === advancedFilters.status;
		const matchesCase = advancedFilters.case === 'all' || caseRef.includes(advancedFilters.case.toLowerCase());
		const matchesAi = advancedFilters.aiAnalyzed === 'all' || (advancedFilters.aiAnalyzed === 'analyzed' ? isAiAnalyzed(doc) : !isAiAnalyzed(doc));
		const matchesDate = matchesDateRange(doc, advancedFilters.dateRange);
		return matchesSelectedType(doc) && matchesStatus && matchesCase && matchesAi && matchesDate;
	}

	function applyAdvancedFilters(filterData: AdvancedEvidenceFilters) {
		advancedFilters = { ...filterData };
		searchQuery = filterData.search;
		switch (filterData.type) {
			case 'email': case 'spreadsheet': typeFilter = 'document'; break;
			case 'video': typeFilter = 'video'; break;
			default: typeFilter = filterData.type;
		}
	}

	function clearEvidenceFilters() {
		searchQuery = '';
		typeFilter = 'all';
		advancedFilters = { ...defaultAdvancedFilters };
	}

	function openDocumentModal(e: MouseEvent, id: string) {
		if (e.metaKey || e.ctrlKey) return;
		e.preventDefault();
		viewEvidenceId = id;
		showViewModal = true;
		try {
			pushState(window.location.pathname, { showDocumentModal: true, documentId: id });
		} catch {
			// Router not started yet (click during load or reload).
		}
		analytics.track('evidence_uploaded', { action: 'view_detail', evidenceId: id });
	}

	// Semantic search effect
	$effect(() => {
		if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
		if (searchQuery.length >= 3) {
			searchDebounceTimer = setTimeout(() => runSemanticSearch(searchQuery), 500);
		} else {
			searchMode = 'local';
			semanticResults = [];
		}
	});

	async function runSemanticSearch(query: string) {
		isSearching = true;
		searchMode = 'semantic';
		try {
			const res = await fetch('/api/evidence/search', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ query, limit: 30, includeContext: true }),
				signal: AbortSignal.timeout(30_000)
			});
			if (!res.ok) { searchMode = 'local'; return; }
			const result = await res.json();
			semanticResults = result.results ?? result.hits ?? [];
			searchTiming = result.timing ?? {};
			analytics.track('rag_search', { query: query.slice(0, 200), source: 'evidence', resultCount: semanticResults.length });
		} catch { searchMode = 'local'; }
		finally { isSearching = false; }
	}

	// URL param handling
	$effect(() => {
		if (!browser) return;
		const url = new URL(window.location.href);
		const upload = url.searchParams.get('upload');
		let shouldClean = false;
		if (upload) { showBulkUpload = true; url.searchParams.delete('upload'); shouldClean = true; }
		if (url.searchParams.get('caseSelector') === 'true') { showCaseSelector = true; url.searchParams.delete('caseSelector'); shouldClean = true; }
		if (shouldClean) {
			const search = url.searchParams.toString();
			window.history.replaceState({}, '', search ? `${url.pathname}?${search}` : url.pathname);
		}
	});

	function handleCaseLinkSelection(selection: CaseSelection) {
		linkedCaseTitle = selection.title;
		pendingUploadCaseId = selection.id;
		showCaseSelector = false;
	}

	function setCaseLinkTargetById(id: string) {
		const ev = (data.evidence ?? []).find((d: any) => d.id === id)
			?? filteredEvidence.find((d: any) => d.id === id)
			?? semanticResults.find((d: any) => d.id === id);
		if (!ev) return;
		caseLinkTarget = { id: ev.id, label: ev.title || ev.fileName || ev.file_name || ev.id };
	}
</script>

<div class="evidence-page">
	<EvidencePageHeader
		evidenceCount={allEvidence.length}
		caseId={data.caseId ?? null}
		onCreateWithAI={() => { crudMode = 'create'; crudEvidenceId = undefined; showCrudModal = true; }}
		onBulkUpload={() => (showBulkUpload = true)}
		onAiAssistant={() => (showAiAssistant = true)}
		onAdvancedTools={() => (showAdvancedTools = !showAdvancedTools)}
	/>

	<EvidenceStatsRow
		totalCount={allEvidence.length}
		filteredCount={displayEvidence.length}
		caseId={data.caseId ?? null}
		{searchMode}
		semanticResultsCount={semanticResults.length}
		searchTimingMs={searchTiming.total_ms ?? null}
	/>

	<EvidencePrimaryUpload
		{form}
		{activeCaseId}
		caseId={data.caseId ?? null}
		bind:selectedFile
		bind:isUploading
		bind:uploadError
	/>

	<EvidenceToolbar
		bind:searchQuery
		bind:typeFilter
		bind:viewMode
		{isSearching}
		{searchMode}
		semanticResultsCount={semanticResults.length}
		{searchTiming}
		onToggleFilters={() => (showAdvancedFilters = !showAdvancedFilters)}
	/>

	<EvidenceFiltersDrawer
		bind:open={showAdvancedFilters}
		onFilter={applyAdvancedFilters}
	/>

	<div class="evidence-content">
		<EvidenceList
			evidence={displayEvidence}
			{viewMode}
			hasActiveFilters={hasActiveEvidenceFilters}
			{hasMore}
			{isLoadingMore}
			onLoadMore={loadMore}
			onOpenDetail={(e, id) => { setCaseLinkTargetById(id); openDocumentModal(e, id); }}
			onAnalyze={(doc) => aiDrawer?.analyzeEvidence(doc)}
			onReport={(id) => aiDrawer?.loadReport(id)}
			onLegal={(id, title) => aiDrawer?.showLegalAnalysisFor(id, title)}
			onEdit={(id) => { crudMode = 'edit'; crudEvidenceId = id; showCrudModal = true; }}
			onDelete={(id, name) => { deleteEvidenceId = id; deleteEvidenceName = name; showDeleteConfirm = true; }}
			onClearFilters={clearEvidenceFilters}
			onLinkCase={(id) => { setCaseLinkTargetById(id); showCaseSelector = true; }}
		/>
	</div>

	<EvidenceAdvancedToolsMenu
		bind:open={showAdvancedTools}
		evidence={filteredEvidence}
		caseId={data.caseId ?? ''}
		userId={data.user?.id ?? ''}
	/>

	{#if activeEvidenceUpload}
		<div class="progress-bar">
			<EvidenceUploadProgress
				jobId={activeEvidenceUpload.jobId}
				caseId={activeEvidenceUpload.caseId ?? (activeCaseId || data.caseId || null)}
				filename={activeEvidenceUpload.fileName}
				fileSize={activeEvidenceUpload.fileSize}
				userId={uploadStorageUserId}
				startedAt={activeEvidenceUpload.startedAt}
				onComplete={handleUploadComplete}
				onError={(error) => console.warn('[Evidence] Processing failed:', error)}
			/>
		</div>
	{/if}

</div>

<!-- Dialogs & Drawers -->
{#if browser}
	<EvidenceBulkUploadDialog
		bind:open={showBulkUpload}
		{activeCaseId}
		userId={data.user?.id ?? ''}
		onClose={() => (showBulkUpload = false)}
		onUploadComplete={() => { showBulkUpload = false; invalidateAll(); }}
	/>

	<EvidenceAiAssistantDrawer
		bind:this={aiDrawer}
		bind:open={showAiAssistant}
		evidence={data.evidence ?? []}
		caseId={data.caseId ?? ''}
		user={data.user}
	/>

	<LinkEvidenceToCaseDialog
		bind:open={showCaseSelector}
		{caseLinkTarget}
		{linkedCaseTitle}
		{activeCaseId}
		onSelect={handleCaseLinkSelection}
		onClose={() => { showCaseSelector = false; caseLinkTarget = null; }}
	/>

	<EvidenceCRUDModal
		bind:isOpen={showCrudModal}
		mode={crudMode}
		evidenceId={crudEvidenceId}
		onClose={() => { showCrudModal = false; }}
		onSave={() => { invalidateAll(); }}
		onDelete={() => { invalidateAll(); }}
	/>

	<!-- Evidence detail view modal (opened by card click) -->
	<EvidenceViewModal
		bind:open={showViewModal}
		evidenceId={viewEvidenceId}
		caseId={activeCaseId || data.evidence?.[0]?.caseId || null}
		onClose={() => {
			showViewModal = false;
			viewEvidenceId = null;
			history.back();
		}}
		onEdit={(id) => { crudMode = 'edit'; crudEvidenceId = id; showCrudModal = true; }}
		onAnalyze={(doc) => { showAiAssistant = true; aiDrawer?.analyzeEvidence(doc); }}
	/>

	<EvidenceUploadModal
		caseId={activeCaseId || data.evidence?.[0]?.caseId || ''}
		isOpen={showUploadPipeline}
		onClose={() => (showUploadPipeline = false)}
		onSuccess={handleUploadAccepted}
	/>

	<Dialog bind:open={showDeleteConfirm} title="Delete Evidence" description="This action cannot be undone.">
		<p class="text-sm" style="color: rgba(212,199,163,0.7);">Are you sure you want to delete <strong>{deleteEvidenceName}</strong>?</p>
		{#snippet footer()}
			<button type="button" onclick={() => (showDeleteConfirm = false)} class="cancel-btn">Cancel</button>
			<form method="POST" action="?/delete" use:enhance={() => { return async ({ result }) => { showDeleteConfirm = false; await applyAction(result); invalidateAll(); }; }}>
				<input type="hidden" name="evidenceId" value={deleteEvidenceId} />
				<button type="submit" class="delete-btn">Delete</button>
			</form>
		{/snippet}
	</Dialog>

	{#if actionPopupFile}
		<ActionPopup
			pendingFile={actionPopupFile}
			onSelect={({ action }) => {
				if (action === 'analyze') showAiAssistant = true;
				else if (action === 'attach') showCaseSelector = true;
				else if (action === 'save') showUploadPipeline = true;
				actionPopupFile = null;
			}}
			onClose={() => { actionPopupFile = null; }}
		/>
	{/if}
{/if}

<style>
	.evidence-page {
		min-height: 100%;
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
		overflow-x: clip;
		background:
			radial-gradient(circle at 92% 8%, rgba(190, 154, 86, 0.09), transparent 26rem),
			linear-gradient(145deg, #fbf5e9 0%, #f4ead7 52%, #efe3ce 100%);
		color: #342621;
		display: flex;
		flex-direction: column;
		margin: -2.5rem 0 0;
	}
	.evidence-page :global(h1), .evidence-page :global(h2), .evidence-page :global(h3), .evidence-page :global(h4), .evidence-page :global(p) { color: inherit; text-transform: none; letter-spacing: normal; margin: 0; }
	.evidence-page :global(a) { color: inherit; }
	.evidence-page :global(button) { text-transform: none; letter-spacing: normal; }
	.evidence-page :global(input), .evidence-page :global(select) { color: inherit; }
	.evidence-content {
		flex: 1;
		min-width: 0;
		padding: 0.5rem 0 1.5rem;
	}
	.progress-bar {
		padding: 0 1.5rem;
		margin-bottom: 0.5rem;
	}
	.cancel-btn {
		padding: 0.5rem 1rem;
		border-radius: 8px;
		background: #fffaf0;
		border: 1px solid #ddcdb3;
		color: #5e4b3e;
		font-size: 0.8rem;
		cursor: pointer;
		transition: all 0.15s;
	}
	.cancel-btn:hover {
		background: #f5ead6;
	}
	.delete-btn {
		padding: 0.5rem 1rem;
		border-radius: 8px;
		background: #812a30;
		border: 1px solid #6a2026;
		color: #fff8e9;
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
		transition: all 0.15s;
	}
	.delete-btn:hover {
		background: #642027;
	}
	@media (max-width: 720px) {
		.evidence-page { margin-top: -1.5rem; }
	}
</style>
