<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { SvelteSet } from 'svelte/reactivity';
	import Skeleton from '$lib/components/ui/Skeleton.svelte';
	import Icon from '$lib/components/cases/CaseIcon.svelte';
	import SearchBar from '$lib/components/SearchBar.svelte';
	import CaseCard from '$lib/components/cases/CaseCard.svelte';
	import CaseViewModal from '$lib/components/cases/CaseViewModal.svelte';
	import { analytics } from '$lib/stores/analytics.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// SvelteKit's generated ActionData is a union of named-action results. Narrow the
	// create action's Superforms result at runtime instead of asserting that every result
	// has a `form` member.
	type CreateFormResult = { form: typeof data.form };
	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null;
	}
	function isCreateFormResult(value: unknown): value is CreateFormResult {
		if (!isRecord(value) || !isRecord(value.form)) return false;
		return (
			typeof value.form.valid === 'boolean' &&
			isRecord(value.form.data) &&
			isRecord(value.form.errors)
		);
	}
	const createForm = $derived(isCreateFormResult(form) ? form.form : undefined);

	// View mode + display
	let viewMode = $state<'list' | 'cards' | 'rich'>('cards');
	let newCaseModalOverride = $state<boolean | null>(null);
	let showNewCaseModal = $derived(newCaseModalOverride ?? !!createForm);
	let statusFilter = $state('all');
	let priorityFilter = $state('');
	let searchQuery = $state('');
	const selectedCases = new SvelteSet<string>();
	let searchInputEl = $state<HTMLInputElement | null>(null);

	// Case detail view modal
	let viewCaseId = $state<string | null>(null);
	let showViewModal = $state(false);

	// AI analysis
	let analyzingCaseId = $state<string | null>(null);
	let lastAnalyzedCase = $state<{ id: string; title: string } | null>(null);
	let analysisResult = $state<any>(null);
	let analysisError = $state<string | null>(null);

	// Bulk action state
	let bulkStatus = $state<string>('');
	let showBulkActions = $derived(selectedCases.size > 0);

	// Computed stats from loaded cases
	let stats = $derived.by(() => {
		const all = data.cases ?? [];
		return {
			total: all.length,
			open: all.filter((c: any) => c.status === 'open').length,
			inProgress: all.filter((c: any) => c.status === 'in_progress').length,
			pendingReview: all.filter((c: any) => c.status === 'pending_review').length,
			closed: all.filter((c: any) => c.status === 'closed').length,
			archived: all.filter((c: any) => c.status === 'archived').length,
			critical: all.filter((c: any) => c.priority === 'critical' || c.priority === 'urgent').length,
			high: all.filter((c: any) => c.priority === 'high').length,
			medium: all.filter((c: any) => c.priority === 'medium').length,
			low: all.filter((c: any) => c.priority === 'low').length,
		};
	});

	// Client-side filtering on top of server results
	let filteredCases = $derived.by(() => {
		const all = data.cases ?? [];
		if (!searchQuery) return all;
		const q = searchQuery.toLowerCase();
		return all.filter((c: any) =>
			(c.title ?? '').toLowerCase().includes(q) ||
			(c.caseNumber ?? '').toLowerCase().includes(q) ||
			(c.description ?? '').toLowerCase().includes(q) ||
			(c.practiceArea ?? '').toLowerCase().includes(q) ||
			(c.jurisdiction ?? '').toLowerCase().includes(q)
		);
	});

	// Adapter for CaseCard rich view
	let richCaseCards = $derived(
		filteredCases.map((c: any) => ({
			id: c.id,
			title: c.title ?? 'Untitled',
			description: c.description ?? '',
			status: (c.status === 'open' || c.status === 'in_progress') ? 'active' as const
				: c.status === 'pending_review' ? 'pending' as const
				: c.status === 'closed' ? 'closed' as const
				: 'archived' as const,
			priority: (['critical', 'high', 'medium', 'low'].includes(c.priority) ? c.priority : 'medium') as 'critical' | 'high' | 'medium' | 'low',
			created: c.createdAt ?? new Date().toISOString(),
			updated: c.updatedAt,
			stats: { evidence: 0, witnesses: 0, documents: 0 },
			tags: c.practiceArea ? [c.practiceArea] : [],
		}))
	);

	let hasActiveFilters = $derived(statusFilter !== 'all' || !!priorityFilter || !!searchQuery);

	// Auto-open modal if ?create=true
	$effect(() => {
		statusFilter = data.filters?.status ?? 'all';
		priorityFilter = data.filters?.priority || '';
		searchQuery = data.filters?.search || '';

		const urlParams = new URLSearchParams(window.location.search);
		if (urlParams.get('create') === 'true') {
			openNewCase();
			window.history.replaceState({}, '', '/cases');
		}
	});

	// Track case creation on form success
	$effect(() => {
		if (form?.success) {
			analytics.track('case_created', { message: form.message });
		}
	});

	function openNewCase() { newCaseModalOverride = true; }
	function closeModal() { newCaseModalOverride = false; }

	function priorityClass(priority: string): string {
		switch (priority) {
			case 'critical': return 'cs-badge-critical';
			case 'urgent': return 'cs-badge-urgent';
			case 'high': return 'cs-badge-high';
			case 'medium': return 'cs-badge-medium';
			case 'low': return 'cs-badge-low';
			default: return 'cs-badge-default';
		}
	}

	function statusClass(status: string): string {
		switch (status) {
			case 'open': return 'cs-badge-open';
			case 'in_progress': return 'cs-badge-inprogress';
			case 'pending_review': return 'cs-badge-pending';
			case 'closed': return 'cs-badge-closed';
			case 'archived': return 'cs-badge-archived';
			default: return 'cs-badge-default';
		}
	}

	function toggleCaseSelection(caseId: string) {
		if (selectedCases.has(caseId)) {
			selectedCases.delete(caseId);
		} else {
			selectedCases.add(caseId);
		}
	}

	function clearSelection() { selectedCases.clear(); }

	function applyFilters() {
		const params = new URLSearchParams();
		if (statusFilter !== 'all') params.set('status', statusFilter);
		if (priorityFilter) params.set('priority', priorityFilter);
		if (searchQuery) params.set('search', searchQuery);
		goto(`/cases?${params.toString()}`);
	}

	function openCaseDetail(caseId: string) {
		viewCaseId = caseId;
		showViewModal = true;
		analytics.track('case_updated', { action: 'view_detail', caseId });
	}

	function isFictional(caseItem: any): boolean {
		const t = (caseItem.title ?? '').toLowerCase();
		const d = (caseItem.description ?? '').toLowerCase();
		return t.includes('fictional') || d.includes('fictional') ||
			t.includes('[fictional]') || d.includes('this case is entirely fictional');
	}

	function formatDate(val: string | null | undefined) {
		if (!val) return '—';
		const d = new Date(val);
		if (isNaN(d.getTime())) return val;
		return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
	}

	// AI Analysis
	async function analyzeCase(caseId: string, caseTitle: string) {
		analyzingCaseId = caseId;
		lastAnalyzedCase = { id: caseId, title: caseTitle };
		analysisError = null;
		analysisResult = null;

		try {
			const response = await fetch('/api/orchestrator/analyze', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					task: 'analyze-case',
					payload: {
						caseId,
						query: `Analyze case "${caseTitle}" and provide:
1. Case strength assessment
2. Key legal issues identified
3. Evidence gaps or weaknesses
4. Recommended next steps
5. Potential legal precedents`
					}
				}),
				signal: AbortSignal.timeout(120_000)
			});
			const result = await response.json();
			if (result.success) {
				analysisResult = { caseId, caseTitle, ...result.data };
			} else {
				analysisError = result.error || 'Analysis failed';
			}
		} catch (error) {
			analysisError = error instanceof Error ? error.message : 'Network error';
		} finally {
			analyzingCaseId = null;
		}
	}

	function closeAnalysis() {
		analysisResult = null;
		analysisError = null;
	}

	// Keyboard shortcuts
	function handleKeydown(e: KeyboardEvent) {
		const target = e.target as HTMLElement;
		const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';

		if (e.key === 'Escape') {
			if (showNewCaseModal) { closeModal(); return; }
			if (analysisResult || analysisError) { closeAnalysis(); return; }
			if (showViewModal) { showViewModal = false; viewCaseId = null; return; }
		}

		if (isInput) return;

		if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openNewCase(); }
		if (e.key === '1') { e.preventDefault(); viewMode = 'list'; }
		if (e.key === '2') { e.preventDefault(); viewMode = 'cards'; }
		if (e.key === '3') { e.preventDefault(); viewMode = 'rich'; }
		if (e.key === '/') { e.preventDefault(); searchInputEl?.focus(); }
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
	<title>Cases | YoRHa Legal AI</title>
</svelte:head>

<div class="cases-page">
	<!-- Header: Slim Dark YoRHa Hero Band -->
	<header class="cases-header">
		<div class="cases-hero-gold-rule" aria-hidden="true"></div>
		<div class="cases-header-left">
			<div class="cases-icon-badge">
				<Icon name="briefcase" />
			</div>
			<div>
				<h1 class="cases-title">Cases</h1>
				<p class="cases-subtitle">
					<span class="cases-hero-tag">Dossier Ledger</span>
					<span>{stats.total} loaded</span>
					{#if hasActiveFilters}
						<span class="filter-active-dot"></span> filtered
					{/if}
				</p>
			</div>
		</div>
		<div class="cases-header-right">
			<!-- View Mode Toggle -->
			<div class="view-mode-toggle">
				<button
					onclick={() => (viewMode = 'list')}
					class="vm-btn"
					class:active={viewMode === 'list'}
					title="List view (1)"
				>
					<Icon name="list" />
				</button>
				<button
					onclick={() => (viewMode = 'cards')}
					class="vm-btn"
					class:active={viewMode === 'cards'}
					title="Card view (2)"
				>
					<Icon name="layout-grid" />
				</button>
				<button
					onclick={() => (viewMode = 'rich')}
					class="vm-btn"
					class:active={viewMode === 'rich'}
					title="Rich view (3)"
				>
					<Icon name="gallery-horizontal-end" />
				</button>
			</div>
			<button class="cases-new-btn" onclick={openNewCase}>
				<Icon name="plus" />
				New Case
			</button>
		</div>
	</header>

	<!-- Stats Row -->
	<div class="stats-row">
		<div class="stat-chip stat-open">
			<span class="stat-value">{stats.open}</span>
			<span class="stat-label">Open</span>
		</div>
		<div class="stat-chip stat-inprogress">
			<span class="stat-value">{stats.inProgress}</span>
			<span class="stat-label">In Progress</span>
		</div>
		<div class="stat-chip stat-pending">
			<span class="stat-value">{stats.pendingReview}</span>
			<span class="stat-label">Review</span>
		</div>
		<div class="stat-chip stat-high">
			<span class="stat-value">{stats.critical + stats.high}</span>
			<span class="stat-label">High+</span>
		</div>
		<div class="stat-chip stat-closed">
			<span class="stat-value">{stats.closed}</span>
			<span class="stat-label">Closed</span>
		</div>
	</div>

	<!-- Filters Bar -->
	<div class="cs-filter-bar">
		<div class="cs-filter-row">
			<div class="cs-search-wrap">
				<SearchBar
					placeholder="Search cases by title, number, area..."
					value={searchQuery}
					onsearch={(q) => { searchQuery = q; applyFilters(); }}
				/>
			</div>
			<select
				bind:value={statusFilter}
				onchange={applyFilters}
				class="cs-select"
			>
				<option value="all">All Status</option>
				<option value="open">Open</option>
				<option value="in_progress">In Progress</option>
				<option value="pending_review">Pending Review</option>
				<option value="closed">Closed</option>
				<option value="archived">Archived</option>
			</select>
			<select
				bind:value={priorityFilter}
				onchange={applyFilters}
				class="cs-select"
			>
				<option value="">All Priorities</option>
				<option value="critical">Critical</option>
				<option value="urgent">Urgent</option>
				<option value="high">High</option>
				<option value="medium">Medium</option>
				<option value="low">Low</option>
			</select>
			{#if hasActiveFilters}
				<button onclick={() => { statusFilter = 'all'; priorityFilter = ''; searchQuery = ''; goto('/cases'); }} class="cs-clear-filters-btn">
					<Icon name="x" />
					Clear
				</button>
			{/if}
			{#if searchQuery && filteredCases.length !== (data.cases ?? []).length}
				<span class="cs-match-count">{filteredCases.length} / {(data.cases ?? []).length} matched</span>
			{/if}
		</div>
	</div>

	<!-- Bulk Actions Bar -->
	{#if showBulkActions}
		<div class="cs-bulk-bar">
			<div class="cs-bulk-row">
				<span class="cs-bulk-label">
					{selectedCases.size} case(s) selected
				</span>
				<form method="POST" action="?/updateStatus" use:enhance class="cs-bulk-form">
					{#each Array.from(selectedCases) as caseId}
						<input type="hidden" name="caseId" value={caseId} />
					{/each}
					<select name="status" bind:value={bulkStatus} class="cs-bulk-select">
						<option value="">Update Status...</option>
						<option value="open">Open</option>
						<option value="in_progress">In Progress</option>
						<option value="pending_review">Pending Review</option>
						<option value="closed">Closed</option>
					</select>
					<button type="submit" disabled={!bulkStatus} class="cs-bulk-submit">
						Update
					</button>
					<button type="button" onclick={clearSelection} class="cs-bulk-clear">
						Clear
					</button>
				</form>
			</div>
		</div>
	{/if}

	<!-- Cases Display -->
	<div class="cs-list-area">
		<div class="cs-container">
			{#if data.databaseStatus && !data.databaseStatus.available}
				<div class="cs-alert cs-alert-warning">
					Database unavailable — showing cached or empty results. {data.databaseStatus.error ?? ''}
				</div>
			{/if}

			{#if form?.success}
				<div class="cs-alert cs-alert-success">
					{form.message}
				</div>
			{/if}

			{#if form?.error && !showNewCaseModal}
				<div class="cs-alert cs-alert-error" role="alert">
					{form.error}
				</div>
			{/if}

			{#if !data.cases}
				<!-- Loading skeleton -->
				<div class="cs-grid">
					{#each Array(6) as _}
						<div class="cs-card">
							<Skeleton variant="text" width="70%" height="1.25em" />
							<div class="cs-skel-row"><Skeleton variant="text" width="40%" height="0.75em" /></div>
							<div class="cs-skel-row2"><Skeleton variant="text" width="100%" height="2em" /></div>
							<div class="cs-skel-badges">
								<Skeleton variant="rect" width="80px" height="24px" />
								<Skeleton variant="rect" width="60px" height="24px" />
							</div>
							<div class="cs-skel-row"><Skeleton variant="text" width="50%" height="0.75em" /></div>
						</div>
					{/each}
				</div>
			{:else if filteredCases.length === 0}
				<div class="cs-empty">
					<div class="cs-empty-icon"><Icon name="folder-open" /></div>
					<h2 class="cs-empty-title">No Cases Found</h2>
					<p class="cs-empty-desc">
						{#if hasActiveFilters}
							No cases match your current filters. Try adjusting your search criteria.
						{:else}
							Create your first case to get started.
						{/if}
					</p>
					{#if !hasActiveFilters}
						<button onclick={openNewCase} class="cs-empty-cta">
							<Icon name="plus" /> Create First Case
						</button>
					{/if}
				</div>

			<!-- LIST VIEW -->
			{:else if viewMode === 'list'}
				<div class="cs-table-wrap">
					<table class="cs-table">
						<thead>
							<tr>
								<th class="cs-th-check">
									<input type="checkbox" class="cs-checkbox-head"
										onchange={(e) => {
											const target = e.target as HTMLInputElement;
											if (target.checked) {
												filteredCases.forEach((c: any) => selectedCases.add(c.id));
											} else {
												selectedCases.clear();
											}
										}}
									/>
								</th>
								<th>Title</th>
								<th>Case No.</th>
								<th>Status</th>
								<th>Priority</th>
								<th>Practice Area</th>
								<th>Updated</th>
								<th>Actions</th>
							</tr>
						</thead>
						<tbody>
							{#each filteredCases as caseItem (caseItem.id)}
								<tr class="cs-row" class:cs-row-selected={selectedCases.has(caseItem.id)}>
									<td>
										<input
											type="checkbox"
											checked={selectedCases.has(caseItem.id)}
											onchange={() => toggleCaseSelection(caseItem.id)}
											class="cs-checkbox"
										/>
									</td>
									<td>
										<button
											onclick={() => openCaseDetail(caseItem.id)}
											class="cs-row-title"
										>
											{caseItem.title}
											{#if isFictional(caseItem)}
												<span class="cs-fictional-badge">SIM</span>
											{/if}
										</button>
									</td>
									<td class="cs-row-mono">{caseItem.caseNumber ?? '—'}</td>
									<td>
										<span class="cs-badge {statusClass(caseItem.status)}">
											{caseItem.status ? caseItem.status.replace('_', ' ') : 'unknown'}
										</span>
									</td>
									<td>
										<span class="cs-badge {priorityClass(caseItem.priority)}">
											{caseItem.priority || 'normal'}
										</span>
									</td>
									<td class="cs-row-dim">{caseItem.practiceArea ?? '—'}</td>
									<td class="cs-row-dim">{formatDate(caseItem.updatedAt)}</td>
									<td class="cs-row-actions">
										<button
											onclick={() => analyzeCase(caseItem.id, caseItem.title ?? 'Untitled')}
											class="cs-action-icon"
											title="AI Analysis"
											disabled={analyzingCaseId === caseItem.id}
										>
											{#if analyzingCaseId === caseItem.id}
												<Icon name="loader-circle" />
											{:else}
												<Icon name="brain" />
											{/if}
										</button>
										<button
											onclick={() => openCaseDetail(caseItem.id)}
											class="cs-action-icon"
											title="Quick view"
										>
											<Icon name="eye" />
										</button>
										<a
											href="/cases/{caseItem.id}"
											class="cs-action-icon"
											title="Open full case"
										>
											<Icon name="arrow-right" />
										</a>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>

			<!-- CARDS VIEW -->
			{:else if viewMode === 'cards'}
				<div class="cs-grid" class:cs-grid-single={filteredCases.length === 1}>
					{#each filteredCases as caseItem (caseItem.id)}
						<div class="cs-card" class:cs-card-selected={selectedCases.has(caseItem.id)}>
							<!-- Selection Checkbox -->
							<input
								type="checkbox"
								checked={selectedCases.has(caseItem.id)}
								onchange={() => toggleCaseSelection(caseItem.id)}
								class="cs-checkbox cs-checkbox-card"
								aria-label={`Select case: ${caseItem.title ?? 'Untitled'}`}
								title="Select case"
							/>

							{#if isFictional(caseItem)}
								<span class="cs-fictional-badge cs-fictional-corner">SIM</span>
							{/if}

							<!-- Case Header -->
							<button
								onclick={() => openCaseDetail(caseItem.id)}
								class="cs-card-body"
							>
								<h3 class="cs-card-title">
									{caseItem.title}
								</h3>
								{#if caseItem.caseNumber}
									<p class="cs-card-number">Case #{caseItem.caseNumber}</p>
								{/if}
								{#if caseItem.description}
									<p class="cs-card-desc">
										{caseItem.description}
									</p>
								{/if}

								<!-- Badges -->
								<div class="cs-badge-row">
									<span class="cs-badge {statusClass(caseItem.status)}">
										{caseItem.status ? caseItem.status.replace('_', ' ') : 'unknown'}
									</span>
									<span class="cs-badge {priorityClass(caseItem.priority)}">
										{caseItem.priority || 'normal'}
									</span>
								</div>

								<!-- Metadata -->
								<div class="cs-card-meta">
									{#if caseItem.practiceArea}
										<div class="cs-meta-item">
											<Icon name="scale" />
											{caseItem.practiceArea}
										</div>
									{/if}
									{#if caseItem.jurisdiction}
										<div class="cs-meta-item">
											<Icon name="landmark" />
											{caseItem.jurisdiction}
										</div>
									{/if}
									{#if caseItem.updatedAt}
										<div class="cs-meta-item">
											<Icon name="clock" />
											{formatDate(caseItem.updatedAt)}
										</div>
									{/if}
								</div>
							</button>

							<!-- Card Actions -->
							<div class="cs-card-actions">
								<button
									onclick={() => analyzeCase(caseItem.id, caseItem.title ?? 'Untitled')}
									class="cs-action-icon"
									aria-label={`Analyze case: ${caseItem.title ?? 'Untitled'}`}
									title="Analyze case"
									disabled={analyzingCaseId === caseItem.id}
								>
									{#if analyzingCaseId === caseItem.id}
										<Icon name="loader-circle" />
									{:else}
										<Icon name="brain" />
									{/if}
								</button>
								<a href="/cases/{caseItem.id}/board" class="cs-action-icon" title="Evidence board" aria-label={`Open evidence board for case: ${caseItem.title ?? 'Untitled'}`}>
									<Icon name="layout-grid" />
								</a>
								<a href="/cases/{caseItem.id}" class="cs-action-icon" title="Open case" aria-label={`Open case: ${caseItem.title ?? 'Untitled'}`}>
									<Icon name="arrow-right" />
								</a>
							</div>
						</div>
					{/each}
				</div>

			<!-- RICH VIEW -->
			{:else if viewMode === 'rich'}
				<div class="cs-rich-grid">
					{#each richCaseCards as caseItem (caseItem.id)}
						<CaseCard
							{caseItem}
							onView={(id) => { viewCaseId = id; showViewModal = true; }}
							onEdit={(id) => goto(`/cases/${id}`)}
							onBoard={(id) => goto(`/cases/${id}/board`)}
						/>
					{/each}
					{#if richCaseCards.length === 0}
						<p class="cs-empty-msg">No cases found</p>
					{/if}
				</div>
			{/if}

			<!-- Pagination -->
			{#if data.pagination && data.pagination.hasMore}
				<div class="cs-pagination">
					<a
						href="/cases?offset={data.pagination.offset + data.pagination.limit}&status={statusFilter}&priority={priorityFilter}&search={searchQuery}"
						class="cs-load-more"
					>
						Load More Cases
					</a>
				</div>
			{/if}
		</div>
	</div>

	<!-- Keyboard hints -->
	<div class="cs-kbd-hints">
		<span><kbd>N</kbd> New</span>
		<span><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> View</span>
		<span><kbd>/</kbd> Search</span>
	</div>
</div>

<!-- New Case Modal -->
{#if showNewCaseModal}
	<div
		class="cs-modal-overlay"
		role="button"
		tabindex="0"
		onclick={(e) => { if (e.target === e.currentTarget) closeModal(); }}
		onkeydown={(e) => { if (e.key === 'Escape') closeModal(); }}
	>
		<div class="cs-modal">
			<div class="cs-modal-header">
				<h2 class="cs-modal-title">Create New Case</h2>
				<button type="button" class="cs-modal-close" onclick={closeModal} aria-label="Close modal">
					<Icon name="x" />
				</button>
			</div>

			<form method="POST" action="?/create" use:enhance class="cs-modal-form">
				{#if form?.error}
					<div class="cs-alert cs-alert-error" role="alert">
						{form.error}
					</div>
				{/if}

				{#snippet fieldErrors(field: keyof typeof data.form.data)}
					{#if createForm?.errors?.[field]?.length}
						<p id={`case-create-${field}-error`} class="cs-field-error">
							{createForm?.errors[field]?.join(' ')}
						</p>
					{/if}
				{/snippet}

				<div class="cs-field">
					<label for="title" class="cs-label">
						Case Title <span class="cs-required">*</span>
					</label>
					<input type="text" id="title" name="title" required class="cs-input" placeholder="e.g., State v. Smith"
						value={createForm?.data.title ?? ''} aria-invalid={!!createForm?.errors.title?.length}
						aria-describedby={createForm?.errors.title?.length ? 'case-create-title-error' : undefined} />
					{@render fieldErrors('title')}
				</div>

				<div class="cs-field">
					<label for="description" class="cs-label">
						Description <span class="cs-required">*</span>
					</label>
					<textarea id="description" name="description" required rows="4" class="cs-textarea" placeholder="Brief overview of the case..."
						value={createForm?.data.description ?? ''} aria-invalid={!!createForm?.errors.description?.length}
						aria-describedby={createForm?.errors.description?.length ? 'case-create-description-error' : undefined}></textarea>
					{@render fieldErrors('description')}
				</div>

				<div class="cs-field-grid">
					<div class="cs-field">
						<label for="priority" class="cs-label">Priority</label>
						<select id="priority" name="priority" class="cs-select" value={createForm?.data.priority ?? 'medium'}>
							<option value="low">Low</option>
							<option value="medium">Medium</option>
							<option value="high">High</option>
							<option value="urgent">Urgent</option>
							<option value="critical">Critical</option>
						</select>
						{@render fieldErrors('priority')}
					</div>
					<div class="cs-field">
						<label for="caseNumber" class="cs-label">Case Number</label>
						<input type="text" id="caseNumber" name="caseNumber" class="cs-input" placeholder="e.g., 2026-CR-0042" value={createForm?.data.caseNumber ?? ''} />
						{@render fieldErrors('caseNumber')}
					</div>
				</div>

				<div class="cs-field-grid">
					<div class="cs-field">
						<label for="practiceArea" class="cs-label">Practice Area</label>
						<input type="text" id="practiceArea" name="practiceArea" class="cs-input" placeholder="e.g., Criminal Law" value={createForm?.data.practiceArea ?? ''} />
						{@render fieldErrors('practiceArea')}
					</div>
					<div class="cs-field">
						<label for="jurisdiction" class="cs-label">Jurisdiction</label>
						<input type="text" id="jurisdiction" name="jurisdiction" class="cs-input" placeholder="e.g., Federal District Court" value={createForm?.data.jurisdiction ?? ''} />
						{@render fieldErrors('jurisdiction')}
					</div>
				</div>

				<div class="cs-modal-actions">
					<button type="button" onclick={closeModal} class="cs-cancel-btn">Cancel</button>
					<button type="submit" class="cs-submit-btn">Create Case</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- AI Analysis Modal -->
{#if analysisResult || analysisError}
	<div
		class="cs-modal-overlay"
		role="button"
		tabindex="0"
		onclick={(e) => { if (e.target === e.currentTarget) closeAnalysis(); }}
		onkeydown={(e) => { if (e.key === 'Escape') closeAnalysis(); }}
	>
		<div class="cs-analysis-modal">
			<div class="cs-modal-header">
				<div class="cs-analysis-title">
					<Icon name="brain" />
					<span>AI Case Analysis</span>
				</div>
				<button type="button" class="cs-modal-close" onclick={closeAnalysis} aria-label="Close analysis">
					<Icon name="x" />
				</button>
			</div>

			<div class="cs-analysis-body">
				{#if analysisError}
					<div class="cs-alert cs-alert-error">
						<Icon name="triangle-alert" />
						<div>
							<strong>Analysis failed</strong>
							<p>{analysisError}</p>
						</div>
					</div>
					<button
						class="cs-retry-btn"
						onclick={() => { if (lastAnalyzedCase) analyzeCase(lastAnalyzedCase.id, lastAnalyzedCase.title); }}
					>
						<Icon name="refresh-cw" /> Retry
					</button>
				{:else if analysisResult}
					<div class="cs-analysis-case-info">
						<span class="cs-analysis-label">Case:</span>
						<span class="cs-analysis-value">{analysisResult.caseTitle}</span>
					</div>
					<div class="cs-analysis-content">
						{#if typeof analysisResult.result === 'string'}
							<pre class="cs-analysis-text">{analysisResult.result}</pre>
						{:else if analysisResult.response}
							<pre class="cs-analysis-text">{JSON.stringify(analysisResult.response, null, 2)}</pre>
						{:else}
							<pre class="cs-analysis-text">{JSON.stringify(analysisResult, null, 2)}</pre>
						{/if}
					</div>
					<div class="cs-analysis-meta">
						<span>Provider: {analysisResult.provider || 'legal-orchestrator'}</span>
						<span>{new Date(analysisResult.timestamp || Date.now()).toLocaleString()}</span>
					</div>
				{/if}
			</div>

			<div class="cs-modal-footer">
				<button type="button" class="cs-cancel-btn" onclick={closeAnalysis}>Close</button>
				{#if analysisResult}
					<a href="/cases/{analysisResult.caseId}" class="cs-submit-btn">
						View Full Case <Icon name="arrow-right" />
					</a>
				{/if}
			</div>
		</div>
	</div>
{/if}

<!-- Case detail view modal -->
<CaseViewModal
	bind:open={showViewModal}
	caseId={viewCaseId}
	initialCase={data.cases?.find((caseItem) => caseItem.id === viewCaseId) ?? null}
	onClose={() => { showViewModal = false; viewCaseId = null; }}
	onEdit={(id) => goto(`/cases/${id}?edit=true`)}
/>

<style>
	/* ── Page Layout — Image 6–8 Hybrid Editorial Dossier ── */
	.cases-page {
		--t-bg: #F4F1EA;
		--t-bg-elevated: #FAF8F3;
		--t-panel: #FAF8F3;
		--t-panel-2: #F4F1EA;
		--t-text: #1A1917;
		--t-text-muted: #554F47;
		--t-text-heading: #1A1917;
		--t-text-link: #67140F;
		--t-surface-blue: #F4F1EA;
		--t-success: #145934;
		--t-success-surface: #ECF7F0;
		--t-border: #1A1917;
		--t-accent: #67140F;
		--t-accent-2: #483D36;
		--t-gold: #C9A86A;
		--t-shadow: none;
		--t-focus-ring: #67140F;
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		width: 100%;
		background: var(--t-bg, #F4F1EA);
		color: var(--t-text, #1A1917);
	}

	:global(body:has(.cases-page)) {
		color-scheme: light;
		--t-bg: #F4F1EA;
		--t-bg-elevated: #FAF8F3;
		--t-panel: #FAF8F3;
		--t-panel-2: #F4F1EA;
		--t-text: #1A1917;
		--t-text-muted: #554F47;
		--t-text-heading: #1A1917;
		--t-text-link: #67140F;
		--t-surface-blue: #F4F1EA;
		--t-success: #145934;
		--t-success-surface: #ECF7F0;
		--t-border: #1A1917;
		--t-accent: #67140F;
		--t-accent-2: #483D36;
		--t-gold: #C9A86A;
		--t-shadow: none;
		--t-focus-ring: #67140F;
		background: #F4F1EA;
		color: #1A1917;
	}

	.cases-page :global(h1),
	.cases-page :global(h2),
	.cases-page :global(h3),
	.cases-page :global(p) { text-transform: none; letter-spacing: normal; }
	.cases-page :global(a.cs-action-icon) { color: inherit; border-bottom: none; text-decoration: none; }

	/* ── Header: Slim Dark YoRHa Hero Band ── */
	.cases-header {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		min-width: 0;
		flex-wrap: wrap;
		padding: 0.85rem 1.5rem;
		border-bottom: 1px solid #1A1917;
		background: linear-gradient(180deg, #161C25 0%, #1D2531 65%, #1A1917 100%);
		box-shadow: none;
		color: #FAF8F3;
	}

	.cases-hero-gold-rule {
		position: absolute;
		inset: auto 0 0 0;
		height: 1px;
		background: #C9A86A;
		opacity: 0.8;
		pointer-events: none;
	}

	.cases-header-left {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
	}

	.cases-header-right {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.625rem;
		min-width: 0;
		margin-left: auto;
	}

	.cases-icon-badge {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.125rem;
		height: 2.125rem;
		border-radius: 2px;
		background: rgba(201, 168, 106, 0.12);
		border: 1px solid rgba(201, 168, 106, 0.55);
		color: #E5C77B;
		flex-shrink: 0;
	}

	.cases-title {
		font-family: Georgia, 'Times New Roman', serif;
		font-size: 1.4rem;
		font-weight: 700;
		color: #FAF8F3;
		margin: 0;
		line-height: 1.2;
		letter-spacing: 0.01em;
	}

	.cases-subtitle {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.7rem;
		color: #D8D2C5;
		margin: 0.2rem 0 0;
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.cases-hero-tag {
		display: inline-flex;
		align-items: center;
		padding: 0.08rem 0.4rem;
		border-radius: 2px;
		border: 1px solid rgba(201, 168, 106, 0.55);
		color: #E5C77B;
		font-size: 0.58rem;
		font-weight: 600;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		line-height: 1.3;
	}

	.filter-active-dot {
		display: inline-block;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #E5C77B;
	}

	.cases-new-btn {
		display: inline-flex;
		align-items: center;
		white-space: nowrap;
		gap: 0.375rem;
		padding: 0.45rem 0.9rem;
		font-size: 0.78rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #1A1917;
		background: #C9A86A;
		border: 1px solid #C9A86A;
		border-radius: 2px;
		box-shadow: none;
		cursor: pointer;
		transition: background-color 0.15s ease, border-color 0.15s ease;
	}

	.cases-new-btn:hover {
		background: #DFC081;
		border-color: #DFC081;
	}

	/* ── View Mode Toggle ── */
	.view-mode-toggle {
		display: flex;
		border: 1px solid rgba(201, 168, 106, 0.45);
		border-radius: 2px;
		background: rgba(16, 20, 26, 0.55);
		overflow: hidden;
	}

	.vm-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.05rem;
		height: 2.05rem;
		background: transparent;
		border: none;
		border-right: 1px solid rgba(201, 168, 106, 0.25);
		border-radius: 0;
		box-shadow: none;
		color: #C7C0B4;
		cursor: pointer;
		transition: background-color 0.15s ease, color 0.15s ease;
	}

	.vm-btn:last-child { border-right: none; }
	.vm-btn:hover { color: #FAF8F3; background: rgba(201, 168, 106, 0.18); }
	.vm-btn.active { color: #1A1917; background: #C9A86A; }

	/* ── Stats Row ── */
	.stats-row {
		display: flex;
		gap: 0.5rem;
		padding: 0.65rem 1.5rem;
		border-bottom: 1px solid #1A1917;
		background: #F4F1EA;
		overflow-x: auto;
	}

	.stat-chip {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.3rem 0.68rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		border-left-width: 3px;
		background: #FAF8F3;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.72rem;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.stat-value { font-family: Georgia, 'Times New Roman', serif; font-weight: 700; font-size: 0.92rem; }
	.stat-label { color: #554F47; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; font-size: 0.64rem; }

	.stat-open { border-left-color: #145934; }
	.stat-inprogress { border-left-color: #245da8; }
	.stat-pending { border-left-color: #94600a; }
	.stat-high { border-left-color: #67140F; }
	.stat-closed { border-left-color: #596579; }

	/* ── Shared Inputs ── */
	.cs-input {
		width: 100%;
		padding: 0.45rem 0.85rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FFFFFF;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.85rem;
		outline: none;
		transition: border-color 0.15s;
	}
	.cs-input::placeholder { color: #554F47; opacity: 0.75; }
	.cs-input:focus { border-color: #67140F; }

	.cs-select {
		padding: 0.45rem 0.85rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FFFFFF;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.85rem;
		outline: none;
		transition: border-color 0.15s;
	}
	.cs-select:focus { border-color: #67140F; }

	.cs-textarea {
		width: 100%;
		padding: 0.45rem 0.85rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FFFFFF;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.85rem;
		outline: none;
		resize: none;
		transition: border-color 0.15s;
	}
	.cs-textarea:focus { border-color: #67140F; }

	/* ── Filter Bar ── */
	.cs-filter-bar {
		border-bottom: 1px solid #1A1917;
		background: #FAF8F3;
		padding: 0.65rem 1.5rem;
	}

	.cs-filter-row {
		max-width: 80rem;
		margin: 0 auto;
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
		align-items: center;
	}

	.cs-search-wrap {
		flex: 1;
		min-width: 200px;
	}

	.cs-clear-filters-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.42rem 0.72rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #F4F1EA;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.15s ease, color 0.15s ease;
	}
	.cs-clear-filters-btn:hover { background: #1A1917; color: #FAF8F3; }

	.cs-match-count {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.72rem;
		color: #554F47;
		white-space: nowrap;
	}

	/* ── Bulk Actions ── */
	.cs-bulk-bar {
		border-bottom: 1px solid #1A1917;
		background: #FBF4E1;
		padding: 0.65rem 1.5rem;
	}

	.cs-bulk-row {
		max-width: 80rem;
		margin: 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.cs-bulk-label {
		font-size: 0.85rem;
		font-weight: 600;
		color: #1A1917;
	}

	.cs-bulk-form { display: flex; gap: 0.5rem; }

	.cs-bulk-select {
		padding: 0.25rem 0.7rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.85rem;
	}

	.cs-bulk-submit {
		padding: 0.25rem 0.9rem;
		border-radius: 2px;
		background: #1A1917;
		border: 1px solid #1A1917;
		color: #FAF8F3;
		box-shadow: none;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}
	.cs-bulk-submit:hover { background: #67140F; border-color: #67140F; }
	.cs-bulk-submit:disabled { opacity: 0.45; cursor: not-allowed; }

	.cs-bulk-clear {
		padding: 0.25rem 0.9rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.85rem;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}
	.cs-bulk-clear:hover { background: #F4F1EA; }

	/* ── Alerts ── */
	.cs-alert {
		margin-bottom: 1rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		box-shadow: none;
		padding: 0.68rem 0.95rem;
		font-size: 0.85rem;
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.cs-alert-warning { border-left: 3px solid #94600a; background: #FFF8E6; color: #7A4E08; }
	.cs-alert-success { border-left: 3px solid #145934; background: #ECF7F0; color: #145934; }
	.cs-alert-error { border-left: 3px solid #67140F; background: #FDF0EF; color: #67140F; }

	/* ── Cases List Area ── */
	.cs-list-area {
		flex: 1;
		overflow-y: auto;
		padding: 1.25rem 1.5rem 1.5rem;
	}

	.cs-container {
		max-width: 80rem;
		margin: 0 auto;
	}

	/* ── LIST VIEW: Table ── */
	.cs-table-wrap {
		overflow-x: auto;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FAF8F3;
		box-shadow: none;
	}

	.cs-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.85rem;
	}

	.cs-table thead {
		background: #F4F1EA;
		border-bottom: 1px solid #1A1917;
	}

	.cs-table th {
		text-align: left;
		padding: 0.6rem 0.75rem;
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #554F47;
		white-space: nowrap;
	}

	.cs-th-check { width: 2.5rem; text-align: center; }

	.cs-row {
		border-bottom: 1px solid rgba(26, 25, 23, 0.16);
		transition: background-color 0.1s ease;
	}

	.cs-row:hover { background: #FFFFFF; }
	.cs-row-selected { background: #F4F1EA; }

	.cs-table td {
		padding: 0.7rem 0.75rem;
		vertical-align: middle;
	}

	.cs-row-title {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		background: none;
		border: none;
		box-shadow: none;
		color: #1A1917;
		font-family: Georgia, 'Times New Roman', serif;
		font-weight: 700;
		font-size: 0.9rem;
		cursor: pointer;
		padding: 0;
		text-align: left;
		transition: color 0.15s ease;
	}
	.cs-row-title:hover { color: #67140F; }

	.cs-row-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.73rem; color: #554F47; }
	.cs-row-dim { font-size: 0.8rem; color: #554F47; }

	.cs-row-actions {
		display: flex;
		gap: 0.375rem;
		align-items: center;
	}

	.cs-action-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		border: 1px solid rgba(26, 25, 23, 0.25);
		border-radius: 2px;
		color: #1A1917;
		cursor: pointer;
		transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
		text-decoration: none;
		background: #F4F1EA;
		box-shadow: none;
		padding: 0;
	}
	.cs-action-icon:hover {
		color: #FAF8F3;
		border-color: #1A1917;
		background: #1A1917;
	}
	.cs-action-icon:focus-visible {
		outline: 2px solid #67140F;
		outline-offset: 2px;
	}
	.cs-action-icon:disabled { opacity: 0.4; cursor: not-allowed; }

	.cs-checkbox, .cs-checkbox-head {
		appearance: none;
		display: grid;
		place-content: center;
		width: 1rem;
		height: 1rem;
		margin: 0;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FFFFFF;
		box-shadow: none;
		cursor: pointer;
		transition: background-color 0.15s ease, border-color 0.15s ease;
	}
	.cs-checkbox:checked, .cs-checkbox-head:checked {
		border-color: #67140F;
		background: #67140F;
	}
	.cs-checkbox:hover, .cs-checkbox-head:hover {
		border-color: #67140F;
	}
	.cs-checkbox:checked::after, .cs-checkbox-head:checked::after {
		content: '';
		width: 0.3rem;
		height: 0.55rem;
		border: solid #FAF8F3;
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
		margin-top: -0.1rem;
	}
	.cs-checkbox:focus-visible {
		outline: 2px solid #67140F;
		outline-offset: 2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.cs-card,
		.cs-card-title,
		.cs-action-icon,
		.cs-checkbox { transition: none; }
		.cs-card:hover { transform: none; }
	}

	@media (max-width: 640px) {
		.cases-header {
			align-items: stretch;
			padding: 0.75rem 1rem;
		}
		.cases-header-right {
			width: 100%;
			justify-content: space-between;
			margin-left: 0;
			gap: 0.5rem;
		}
		.stats-row {
			flex-wrap: nowrap;
			overflow-x: auto;
			padding-inline: 1rem;
			scrollbar-width: thin;
		}
		.stat-chip { flex: 0 0 auto; }
		.cs-filter-bar { padding: 0.65rem 1rem; }
		.cs-filter-row {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0.5rem;
		}
		.cs-search-wrap { grid-column: 1 / -1; min-width: 0; }
		.cs-select { width: 100%; min-width: 0; }
		.cs-clear-filters-btn,
		.cs-match-count { grid-column: 1 / -1; }
		.cs-grid,
		.cs-grid.cs-grid-single { grid-template-columns: minmax(0, 1fr); }
		.cs-card { padding: 1rem; }
		.cs-card-actions { gap: 0.375rem; }
	}

	/* ── Fictional Badge ── */
	.cs-fictional-badge {
		display: inline-flex;
		align-items: center;
		padding: 0.0625rem 0.35rem;
		border-radius: 2px;
		font-size: 0.58rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		background: #F4F1EA;
		color: #483D36;
		border: 1px solid #483D36;
	}

	.cs-fictional-corner {
		position: absolute;
		top: 0.7rem;
		right: 2.25rem;
	}

	/* ── CARDS VIEW: Grid ── */
	.cs-grid {
		display: grid;
		gap: 0.875rem;
	}
	.cs-grid.cs-grid-single { grid-template-columns: minmax(0, min(100%, 52rem)); }
	@media (min-width: 768px) { .cs-grid { grid-template-columns: repeat(2, 1fr); } }
	@media (min-width: 1280px) { .cs-grid { grid-template-columns: repeat(3, 1fr); } }
	@media (min-width: 768px) { .cs-grid.cs-grid-single { grid-template-columns: minmax(0, min(100%, 52rem)); } }

	.cs-card {
		position: relative;
		display: flex;
		flex-direction: column;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		padding: 1.15rem 1.2rem 0.85rem;
		box-shadow: none;
		transition: border-color 0.15s ease, background-color 0.15s ease;
	}
	.cs-card:hover {
		border-color: #67140F;
		background: #FFFFFF;
		box-shadow: none;
		transform: none;
	}
	.cs-card-selected {
		border-color: #67140F;
		background: #F4F1EA;
	}
	.cs-card:focus-within {
		border-color: #67140F;
		box-shadow: none;
		outline: 2px solid #C9A86A;
		outline-offset: 1px;
	}

	.cs-checkbox-card {
		position: absolute;
		top: 0.75rem;
		right: 0.75rem;
	}

	.cs-card-body {
		display: block;
		width: 100%;
		flex: 1;
		text-align: left;
		background: transparent;
		border: none;
		border-radius: 0;
		box-shadow: none;
		cursor: pointer;
		color: inherit;
		padding: 0;
	}

	.cs-card-title {
		font-family: Georgia, 'Times New Roman', serif;
		font-size: 1.125rem;
		font-weight: 700;
		color: #1A1917;
		margin: 0 0 0.35rem;
		padding-right: 2rem;
		line-height: 1.3;
		transition: color 0.15s ease;
	}
	.cs-card:hover .cs-card-title { color: #67140F; }
	.cs-card-body:focus-visible {
		outline: 2px solid #67140F;
		outline-offset: 4px;
		border-radius: 2px;
	}

	.cs-card-number {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.72rem;
		color: #554F47;
		margin: 0 0 0.65rem;
		letter-spacing: 0.03em;
	}

	.cs-card-desc {
		font-size: 0.875rem;
		color: #3D3832;
		line-height: 1.5;
		margin: 0 0 0.85rem;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.cs-card-actions {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		margin-top: 0.8rem;
		padding-top: 0.65rem;
		border-top: 1px solid rgba(26, 25, 23, 0.16);
		justify-content: flex-end;
	}

	/* ── Badges ── */
	.cs-badge-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-bottom: 0.8rem;
	}

	.cs-badge {
		display: inline-block;
		padding: 0.12rem 0.45rem;
		border-radius: 2px;
		border: 1px solid rgba(26, 25, 23, 0.25);
		font-size: 0.68rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.cs-badge-open { border-color: rgba(20, 89, 52, 0.45); background: #ECF7F0; color: #145934; }
	.cs-badge-inprogress { border-color: rgba(36, 93, 168, 0.45); background: #EFF5FF; color: #1E4E8C; }
	.cs-badge-pending { border-color: rgba(148, 96, 10, 0.45); background: #FFF8E6; color: #7A4E08; }
	.cs-badge-closed { border-color: rgba(89, 101, 121, 0.4); background: #F4F1EA; color: #47505E; }
	.cs-badge-archived { border-color: rgba(89, 101, 121, 0.4); background: #F4F1EA; color: #47505E; }
	.cs-badge-critical { border-color: rgba(103, 20, 15, 0.55); background: #FDF0EF; color: #67140F; }
	.cs-badge-urgent { border-color: rgba(165, 66, 22, 0.5); background: #FFF3EB; color: #8A3510; }
	.cs-badge-high { border-color: rgba(148, 96, 10, 0.45); background: #FFF8E6; color: #7A4E08; }
	.cs-badge-medium { border-color: rgba(36, 93, 168, 0.45); background: #EFF5FF; color: #1E4E8C; }
	.cs-badge-low { border-color: rgba(20, 89, 52, 0.45); background: #ECF7F0; color: #145934; }
	.cs-badge-default { border-color: rgba(89, 101, 121, 0.4); background: #F4F1EA; color: #47505E; }

	/* ── Card Metadata ── */
	.cs-card-meta {
		font-size: 0.78rem;
		color: #554F47;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}

	.cs-meta-item {
		display: flex;
		align-items: center;
		gap: 0.375rem;
	}

	/* ── RICH VIEW: Grid ── */
	.cs-rich-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
		gap: 1rem;
	}

	.cs-empty-msg {
		color: #554F47;
		text-align: center;
		padding: 2rem;
		grid-column: 1 / -1;
	}

	/* ── Skeleton placeholders ── */
	.cs-skel-row { margin-top: 0.5rem; }
	.cs-skel-row2 { margin-top: 0.75rem; }
	.cs-skel-badges {
		margin-top: 0.75rem;
		display: flex;
		gap: 0.5rem;
	}

	/* ── Empty State ── */
	.cs-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 4rem 1.5rem;
		text-align: center;
		border: 1px solid #1A1917;
		border-radius: 2px;
		background: #FAF8F3;
	}
	.cs-empty-icon {
		font-size: 2.25rem;
		margin-bottom: 0.85rem;
		color: #554F47;
		opacity: 0.7;
	}
	.cs-empty-title {
		font-family: Georgia, 'Times New Roman', serif;
		font-size: 1.25rem;
		font-weight: 700;
		color: #1A1917;
		margin-bottom: 0.5rem;
	}
	.cs-empty-desc {
		color: #554F47;
		margin-bottom: 1.25rem;
		font-size: 0.875rem;
	}
	.cs-empty-cta {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.55rem 1.25rem;
		border-radius: 2px;
		background: #1A1917;
		border: 1px solid #1A1917;
		color: #FAF8F3;
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}
	.cs-empty-cta:hover { background: #67140F; border-color: #67140F; }

	/* ── Pagination ── */
	.cs-pagination {
		margin-top: 1.5rem;
		text-align: center;
	}
	.cs-load-more {
		display: inline-block;
		padding: 0.45rem 1.25rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 600;
		text-decoration: none;
		transition: background-color 0.15s ease, color 0.15s ease;
	}
	.cs-load-more:hover { background: #1A1917; color: #FAF8F3; }

	/* ── Keyboard Hints ── */
	.cs-kbd-hints {
		display: flex;
		gap: 1rem;
		padding: 0.45rem 1.5rem;
		border-top: 1px solid #1A1917;
		background: #F4F1EA;
		font-size: 0.7rem;
		color: #554F47;
	}

	.cs-kbd-hints kbd {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.25rem;
		height: 1.2rem;
		padding: 0 0.25rem;
		border: 1px solid #1A1917;
		border-radius: 2px;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.65rem;
		color: #1A1917;
		background: #FAF8F3;
		margin-right: 0.25rem;
	}

	/* ── Modal (shared) ── */
	.cs-modal-overlay {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(26, 25, 23, 0.48);
		backdrop-filter: none;
		padding: 1rem;
	}

	.cs-modal {
		width: 100%;
		max-width: 42rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		box-shadow: none;
	}

	.cs-analysis-modal {
		width: 100%;
		max-width: 56rem;
		max-height: 90vh;
		display: flex;
		flex-direction: column;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #FAF8F3;
		box-shadow: none;
	}

	.cs-modal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		background: #1A1917;
		border-bottom: 1px solid #C9A86A;
		padding: 0.85rem 1.25rem;
	}

	.cs-modal-title {
		font-family: Georgia, 'Times New Roman', serif;
		font-size: 1.125rem;
		font-weight: 700;
		color: #FAF8F3;
		margin: 0;
	}

	.cs-modal-close {
		color: #E5C77B;
		background: transparent;
		border: none;
		box-shadow: none;
		cursor: pointer;
		border-radius: 2px;
		padding: 0.2rem;
		transition: color 0.15s ease;
	}
	.cs-modal-close:hover { color: #FFFFFF; }

	.cs-modal-form {
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.cs-field { display: flex; flex-direction: column; }
	.cs-field-error { margin: 0.35rem 0 0; color: #67140F; font-size: 0.82rem; font-weight: 600; }

	.cs-field-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.9rem;
	}

	.cs-label {
		font-size: 0.8rem;
		font-weight: 600;
		margin-bottom: 0.35rem;
		color: #1A1917;
	}

	.cs-required { color: #67140F; }

	.cs-modal-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.625rem;
		padding-top: 0.75rem;
		border-top: 1px solid rgba(26, 25, 23, 0.16);
	}

	.cs-modal-footer {
		display: flex;
		justify-content: flex-end;
		gap: 0.625rem;
		padding: 0.85rem 1.25rem;
		background: #F4F1EA;
		border-top: 1px solid #1A1917;
	}

	.cs-cancel-btn {
		padding: 0.45rem 1.1rem;
		border-radius: 2px;
		border: 1px solid #1A1917;
		background: #F4F1EA;
		color: #1A1917;
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}
	.cs-cancel-btn:hover {
		background: #FFFFFF;
	}

	.cs-submit-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.45rem 1.15rem;
		border-radius: 2px;
		background: #1A1917;
		border: 1px solid #1A1917;
		color: #FAF8F3;
		box-shadow: none;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.15s ease;
		text-decoration: none;
	}
	.cs-submit-btn:hover { background: #67140F; border-color: #67140F; }

	/* ── Analysis Modal Specific ── */
	.cs-analysis-title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-family: Georgia, 'Times New Roman', serif;
		font-size: 1rem;
		font-weight: 700;
		color: #E5C77B;
	}

	.cs-analysis-body {
		flex: 1;
		overflow-y: auto;
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.cs-analysis-case-info {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		padding: 0.65rem 0.9rem;
		background: #F4F1EA;
		border: 1px solid rgba(26, 25, 23, 0.25);
		border-radius: 2px;
	}

	.cs-analysis-label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; color: #554F47; }
	.cs-analysis-value { font-size: 0.9rem; font-weight: 700; color: #1A1917; font-family: Georgia, 'Times New Roman', serif; }

	.cs-analysis-content {
		background: #F4F1EA;
		border: 1px solid rgba(26, 25, 23, 0.25);
		border-radius: 2px;
		overflow: hidden;
	}

	.cs-analysis-text {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.82rem;
		line-height: 1.6;
		color: #1A1917;
		white-space: pre-wrap;
		margin: 0;
		padding: 0.9rem;
	}

	.cs-analysis-meta {
		display: flex;
		gap: 1.5rem;
		font-size: 0.72rem;
		color: #554F47;
	}

	.cs-retry-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.45rem 0.95rem;
		border: 1px solid #1A1917;
		background: #1A1917;
		color: #FAF8F3;
		box-shadow: none;
		border-radius: 2px;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.15s ease;
		align-self: flex-start;
	}
	.cs-retry-btn:hover { background: #67140F; border-color: #67140F; }
</style>
