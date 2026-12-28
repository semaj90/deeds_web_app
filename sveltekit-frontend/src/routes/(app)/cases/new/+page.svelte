<script lang="ts">
	import { superForm } from 'sveltekit-superforms/client';
	import { goto } from '$app/navigation';
	import { deserialize } from '$app/forms';
	import { zod4Client as zodClient } from 'sveltekit-superforms/adapters';
	import { createUploadIdempotencyKeys, uploadRetryMessage } from '$lib/client/upload-idempotency-keys-v1.js';
	import { CaseSceneIntakeContextV1Schema } from '$lib/reconstruction/case-scene-fetch-contract-v1.js';
	import { intakeCaseSchema } from './schema.js';
	import type { PageProps } from './$types';
	import LegalCaseForm from '$lib/components/forms/LegalCaseForm.svelte';
	import EnhancedCaseForm from '$lib/components/forms/EnhancedCaseForm.svelte';
	import AutoPopulatedCaseForm from '$lib/components/ui/AutoPopulatedCaseForm.svelte';
	import { toast } from 'svelte-sonner';

	let { data, form: actionData }: PageProps = $props();

	// Evidence file upload
	const uploadKeys = createUploadIdempotencyKeys();
	let uploadedFiles = $state<File[]>([]);
	let uploadStatuses = $state<Array<{ file: File; status: 'pending' | 'uploading' | 'uploaded' | 'error'; error?: string }>>([]);
	let intakeSubmitting = $state(false);
	let intakeSubmitError = $state<string | null>(null);
	let createdCaseId = $state<string | null>(null);
	let formMode = $state<'ai' | 'multistep' | 'enhanced' | 'autofill'>('ai');

	// Superforms v2 — case creation form with Zod validation
	// svelte-ignore state_referenced_locally
	const { form, errors, message, enhance, submitting, delayed } = superForm(actionData?.form ?? data.form, {
		validators: zodClient(intakeCaseSchema as any),
		resetForm: false,
		invalidateAll: false,
		onSubmit({ cancel }) {
			if (uploadedFiles.length > 0 || createdCaseId) {
				cancel();
				void submitIntakeWithUploads();
			}
		},
		onResult({ result }) {
			if (result.type === 'redirect') {
				toast.success('Case created successfully');
			}
		}
	});

	// AI extraction state
	let analyzing = $state(false);
	let analysisError = $state<string | null>(null);
	let extraction = $state<{
		suggestedTitle: string | null;
		who?: string | null;
		what?: string | null;
		when?: string | null;
		where?: string | null;
		why?: string | null;
		how?: string | null;
		primaryStatute?: string | null;
		severityLevel?: number | null;
		persons: Array<{
			fullName: string;
			role: 'suspect' | 'victim' | 'witness' | 'other';
			riskLevel?: 'low' | 'medium' | 'high';
			notes?: string;
		}>;
	} | null>(null);

	// Map severity level to priority
	function severityToPriority(level: number | null | undefined): string {
		if (!level) return 'medium';
		if (level >= 5) return 'critical';
		if (level >= 4) return 'high';
		if (level >= 3) return 'medium';
		return 'low';
	}

	// AI-powered analysis: sends WHO/WHAT/WHY/HOW to Gemma4-Legal
	async function analyzeWithAI() {
		if (!$form.narrative?.trim() && !$form.what?.trim()) {
			analysisError = 'Describe what happened first (narrative or "What" field).';
			return;
		}

		analyzing = true;
		analysisError = null;

		try {
			const formData = new FormData();
			formData.append('narrative', $form.narrative ?? '');
			formData.append('who', $form.who ?? '');
			formData.append('what', $form.what ?? '');
			formData.append('when', $form.when ?? '');
			formData.append('where', $form.where ?? '');
			formData.append('why', $form.why ?? '');
			formData.append('how', $form.how ?? '');

			const res = await fetch('?/analyze', {
				method: 'POST',
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
				body: formData,
				signal: AbortSignal.timeout(120_000)
			});

			const result = deserialize(await res.text());

			if (result.type === 'failure') {
				analysisError =
					(result.data as { analysisError?: string } | undefined)?.analysisError ??
					'AI analysis failed. Create the case manually.';
				return;
			}
			if (result.type === 'redirect') {
				await goto(result.location);
				return;
			}
			if (result.type === 'error') {
				analysisError = 'AI analysis failed. Create the case manually.';
				return;
			}

			const actionResult = result.data as { extraction?: typeof extraction };
			if (actionResult?.extraction) {
				extraction = actionResult.extraction;

				// Auto-populate title from AI suggestion without clobbering user input
				if (extraction.suggestedTitle?.trim() && !$form.title?.trim()) {
					$form.title = extraction.suggestedTitle.trim();
				}

				// Auto-populate guided W-fields only when currently blank
				for (const key of ['who', 'what', 'when', 'where', 'why', 'how'] as const) {
					const value = extraction[key];
					if (typeof value === 'string' && value.trim() && !$form[key]?.trim()) {
						$form[key] = value.trim();
					}
				}

				// Auto-populate priority from severity level
				if (extraction.severityLevel) {
					$form.priority = severityToPriority(extraction.severityLevel) as any;
				}
			} else {
				analysisError = 'The analysis returned no case details.';
			}
		} catch {
			analysisError = 'Network error. Is the server running?';
		} finally {
			analyzing = false;
		}
	}

	function acceptTitle() {
		if (extraction?.suggestedTitle) {
			$form.title = extraction.suggestedTitle;
		}
	}

	function getFileUploadState(file: File) {
		return uploadStatuses.find((entry) => entry.file === file);
	}

	function setFileUploadState(file: File, status: 'pending' | 'uploading' | 'uploaded' | 'error', error?: string) {
		const idx = uploadStatuses.findIndex((entry) => entry.file === file);
		const next = { file, status, error };
		if (idx === -1) {
			uploadStatuses = [...uploadStatuses, next];
		} else {
			uploadStatuses = uploadStatuses.map((entry, i) => (i === idx ? next : entry));
		}
	}

	async function submitIntakeWithUploads() {
		if (intakeSubmitting) return;
		intakeSubmitting = true;
		intakeSubmitError = null;

		try {
			let caseId = createdCaseId;
			if (!caseId) {
				const title = ($form.title ?? '').trim();
				if (!title) {
					intakeSubmitError = 'Case title is required.';
					return;
				}
				if (title.length > 255) {
					intakeSubmitError = 'Case title must be 255 characters or fewer.';
					return;
				}

				const narrative = ($form.narrative ?? '').trim();
				const who = ($form.who ?? '').trim();
				const what = ($form.what ?? '').trim();
				const when = ($form.when ?? '').trim();
				const where = ($form.where ?? '').trim();
				const why = ($form.why ?? '').trim();
				const how = ($form.how ?? '').trim();

				const wFields = [
					who && `WHO: ${who}`,
					what && `WHAT: ${what}`,
					when && `WHEN: ${when}`,
					where && `WHERE: ${where}`,
					why && `WHY: ${why}`,
					how && `HOW: ${how}`
				]
					.filter(Boolean)
					.join('\n');
				const description = [narrative, wFields].filter(Boolean).join('\n\n');

				if (!description) {
					intakeSubmitError = 'Provide a narrative or at least one guided answer before creating a case with attached files.';
					return;
				}
				if (description.length > 10000) {
					intakeSubmitError = 'Combined narrative and guided answers exceed the 10,000-character limit.';
					return;
				}

				const intakeParsed = CaseSceneIntakeContextV1Schema.safeParse({
					schema: 'parent-atlas.case-scene-intake/v1',
					status: 'USER_INTAKE_UNVERIFIED',
					who: who || null,
					what: what || null,
					when: when || null,
					where: where || null,
					why: why || null,
					how: how || null
				});
				if (!intakeParsed.success) {
					intakeSubmitError = intakeParsed.error.issues[0]?.message ?? 'Check the guided intake field lengths before creating this case.';
					return;
				}

				const res = await fetch('/api/cases', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						title,
						description,
						status: 'open',
						priority: $form.priority || 'medium',
						caseSceneIntakeV1: intakeParsed.data
					}),
					credentials: 'same-origin',
					signal: AbortSignal.timeout(30_000)
				});
				const body = await res.json().catch(() => null);
				const createdId = body?.data?.case?.id ?? body?.case?.id;
				if (!res.ok || typeof createdId !== 'string' || !createdId.trim()) {
					const errText =
						typeof body?.error === 'string'
							? body.error
							: `Failed to create case (${res.status}).`;
					intakeSubmitError = res.ok
						? 'Case creation response did not include a case ID.'
						: errText;
					return;
				}

				caseId = createdId;
				createdCaseId = createdId;
			}

			const filesToUpload = [...uploadedFiles];
			for (const file of filesToUpload) {
				if (getFileUploadState(file)?.status === 'uploaded') continue;
				setFileUploadState(file, 'uploading');
				try {
					const uploadData = new FormData();
					uploadData.append('file', file);
					uploadData.append('caseId', caseId);
					uploadData.append('case_id', caseId);
					uploadData.append('enableAiAnalysis', 'true');
					uploadData.append('enableOcr', 'true');
					uploadData.append('enableEmbeddings', 'true');
					uploadData.append('enableSummarization', 'true');

					const uploadRes = await fetch('/api/evidence/upload', {
						method: 'POST',
						headers: { 'Idempotency-Key': uploadKeys.keyFor(caseId, file) },
						body: uploadData,
						credentials: 'same-origin',
						signal: AbortSignal.timeout(120_000)
					});
					const uploadBody = await uploadRes.json().catch(() => null);
					if (!uploadRes.ok || uploadBody?.success === false) {
						uploadKeys.settle(caseId, file, false, uploadBody?.error);
						const reason =
							uploadRetryMessage(uploadBody?.error) ??
							(typeof uploadBody?.error === 'string' ? uploadBody.error : null) ??
							`Upload failed (${uploadRes.status})`;
						setFileUploadState(file, 'error', reason);
					} else {
						uploadKeys.settle(caseId, file, true);
						setFileUploadState(file, 'uploaded');
					}
				} catch (err) {
					setFileUploadState(file, 'error', err instanceof Error ? err.message : 'Upload failed');
				}
			}

			const failedCount = filesToUpload.filter((file) => getFileUploadState(file)?.status === 'error').length;
			if (failedCount > 0) {
				intakeSubmitError = `Case created, but ${failedCount} of ${filesToUpload.length} file upload(s) failed. Retry failed uploads or open the case anyway.`;
				return;
			}

			toast.success('Case created successfully');
			await goto(`/cases/${caseId}/overview`);
		} catch (err) {
			intakeSubmitError = err instanceof Error ? err.message : 'Failed to create case.';
		} finally {
			intakeSubmitting = false;
		}
	}

	// File handling
	function handleFileDrop(e: DragEvent) {
		e.preventDefault();
		const files = e.dataTransfer?.files;
		if (files) {
			uploadedFiles = [...uploadedFiles, ...Array.from(files)];
		}
	}

	function removeFile(index: number) {
		const removed = uploadedFiles[index];
		uploadedFiles = uploadedFiles.filter((_, i) => i !== index);
		if (removed) {
			uploadStatuses = uploadStatuses.filter((entry) => entry.file !== removed);
		}
	}

	const roleColors: Record<string, string> = {
		suspect: '#dc2626',
		victim: '#c8a84b',
		witness: '#60a5fa',
		other: '#9ca3af'
	};
</script>

<div class="intake-container">
	<header class="intake-header">
		<h1>New Case Intake</h1>
		<p>Describe the case and the questions to investigate. These intake answers can seed a scene draft, but remain unverified until linked to reviewed evidence.</p>
	</header>

	<div class="form-mode-toggle">
		<button class="toggle-btn" class:active={formMode === 'ai'} onclick={() => (formMode = 'ai')}>AI Intake</button>
		<button class="toggle-btn" class:active={formMode === 'multistep'} onclick={() => (formMode = 'multistep')}>Multi-Step Form</button>
		<button class="toggle-btn" class:active={formMode === 'enhanced'} onclick={() => (formMode = 'enhanced')}>Enhanced Form</button>
		<button class="toggle-btn" class:active={formMode === 'autofill'} onclick={() => (formMode = 'autofill')}>AI Auto-Fill</button>
	</div>

	{#if formMode === 'autofill'}
		<div class="multi-step-container">
			<AutoPopulatedCaseForm
				onSubmit={async (formData) => {
					try {
						const res = await fetch('/api/cases', {
							method: 'POST',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({
								title: [formData.plaintiff, formData.defendant].filter(Boolean).join(' v. ') || 'Untitled Case',
								description: formData.summary ?? '',
								status: 'open',
								priority: 'medium',
							}),
							signal: AbortSignal.timeout(30_000)
						});
						const body = await res.json().catch(() => null);
						const createdId = body?.data?.case?.id ?? body?.case?.id;
						if (res.ok && createdId) goto('/cases/' + createdId);
						else toast.error(body?.error ?? 'Failed to create case');
					} catch {
						toast.error('Failed to create case');
					}
				}}
				onFieldChange={() => {}}
				editable={true}
			/>
		</div>
	{:else if formMode === 'multistep'}
		<div class="multi-step-container">
			<LegalCaseForm />
		</div>
	{:else if formMode === 'enhanced'}
		<div class="multi-step-container">
			<EnhancedCaseForm user={{ id: data.user?.id ?? '', name: data.user?.username ?? data.user?.email ?? '' }} />
		</div>
	{:else}
	<div class="intake-layout">
		<!-- Left: Intake Form -->
		<form method="POST" action="?/create" use:enhance class="intake-form">
			{#if data.returnToAnalysis}
				<input type="hidden" name="returnTo" value="analysis-center" />
				<p class="analysis-return-note">Create a case to open it in Analysis Center. Case details stay in your authorized workspace.</p>
			{/if}
			{#if intakeSubmitError}
				<p class="field-error" role="alert">{intakeSubmitError}</p>
			{:else if actionData?.error || $message}
				<p class="field-error" role="alert">{actionData?.error ?? $message}</p>
			{:else if Object.keys($errors).length}
				<p class="field-error" role="alert">Please correct the highlighted case fields.</p>
			{/if}
			{#snippet intakeErrors(field: keyof typeof data.form.data)}
				{#if $errors[field]?.length}
					<p id={`intake-${field}-error`} class="field-error">{$errors[field]?.join(' ')}</p>
				{/if}
			{/snippet}
			<!-- Case Title -->
			<div class="form-section">
				<label for="title">
					<h2>Case Title <span class="required">*</span></h2>
					<p>Short, descriptive title for this case.</p>
				</label>
				<input
					id="title"
					name="title"
					type="text"
					bind:value={$form.title}
					placeholder="State v. Doe — Armed Robbery at 7-Eleven"
					class="title-input"
					aria-invalid={$errors.title ? 'true' : undefined}
					aria-describedby={$errors.title ? 'intake-title-error' : undefined}
				/>
				{@render intakeErrors('title')}
			</div>

			<!-- Main narrative -->
			<div class="form-section">
				<label for="narrative">
					<h2>What Happened?</h2>
					<p>Describe the incident in your own words. Include people, dates, locations, key events.</p>
				</label>
				<textarea
					id="narrative"
					name="narrative"
					bind:value={$form.narrative}
					placeholder="On March 15, 2024, Officer Smith responded to a robbery at 7-Eleven on Main St..."
					rows="8"
					class="narrative-box"
					aria-invalid={!!$errors.narrative?.length}
					aria-describedby={$errors.narrative?.length ? 'intake-narrative-error' : undefined}
				></textarea>
				{@render intakeErrors('narrative')}

				<!-- File upload -->
				<div
					class="file-drop-zone"
					onclick={() => document.getElementById('file-upload-input')?.click()}
					ondrop={handleFileDrop}
					ondragover={(e) => e.preventDefault()}
					role="button"
					tabindex="0"
					onkeydown={(e) =>
						e.key === 'Enter' || e.key === ' '
							? document.getElementById('file-upload-input')?.click()
							: null}
				>
					<p>Drop evidence files here (PDFs, photos, audio, video)</p>
					<input
						id="file-upload-input"
						type="file"
						multiple
						onchange={(e) => {
							const files = (e.target as HTMLInputElement).files;
							if (files) uploadedFiles = [...uploadedFiles, ...Array.from(files)];
						}}
						class="file-input"
					/>
				</div>

				{#if uploadedFiles.length > 0}
					<div class="uploaded-files">
						<h3>Attached Files ({uploadedFiles.length})</h3>
						<ul>
							{#each uploadedFiles as file, i}
								{@const fileState = getFileUploadState(file)}
								<li>
									<span class="uploaded-file-info">
										<span>{file.name}</span>
										{#if fileState?.status === 'uploading'}
											<small class="upload-state">Uploading...</small>
										{:else if fileState?.status === 'uploaded'}
											<small class="upload-state upload-ok">Uploaded</small>
										{:else if fileState?.status === 'error'}
											<small class="field-error">{fileState.error ?? 'Upload failed'}</small>
										{/if}
									</span>
									<button type="button" disabled={intakeSubmitting || fileState?.status === 'uploaded'} onclick={() => removeFile(i)}>x</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>

			<!-- Guided W-prompts -->
			<div class="form-section guided-prompts">
				<h2>Guided Questions</h2>
				<p>Use provisional descriptions. Leave motive unknown when the evidence does not support a hypothesis.</p>

				<div class="prompt-group">
					<label for="who"><strong>WHO</strong> — Who appears or is described?</label>
					<input id="who" name="who" type="text" bind:value={$form.who}
						aria-invalid={!!$errors.who?.length}
						aria-describedby={$errors.who?.length ? 'intake-who-error' : undefined}
						placeholder="Person A (identity and role unverified); Witness 1" />
					{@render intakeErrors('who')}
				</div>

				<div class="prompt-group">
					<label for="what"><strong>WHAT</strong> — What is alleged or observed?</label>
					<input id="what" name="what" type="text" bind:value={$form.what}
						aria-invalid={!!$errors.what?.length}
						aria-describedby={$errors.what?.length ? 'intake-what-error' : undefined}
						placeholder="Armed robbery of convenience store" />
					{@render intakeErrors('what')}
				</div>

				<div class="prompt-group">
					<label for="when"><strong>WHEN</strong> — When did it happen?</label>
					<input id="when" name="when" type="text" bind:value={$form.when}
						aria-invalid={!!$errors.when?.length}
						aria-describedby={$errors.when?.length ? 'intake-when-error' : undefined}
						placeholder="March 15, 2024, approximately 11:30 PM" />
					{@render intakeErrors('when')}
				</div>

				<div class="prompt-group">
					<label for="where"><strong>WHERE</strong> — Where did it happen?</label>
					<input id="where" name="where" type="text" bind:value={$form.where}
						aria-invalid={!!$errors.where?.length}
						aria-describedby={$errors.where?.length ? 'intake-where-error' : undefined}
						placeholder="7-Eleven, 456 Main St, Springfield" />
					{@render intakeErrors('where')}
				</div>

				<div class="prompt-group">
					<label for="why"><strong>WHY</strong> — What motive hypothesis, if any, should be reviewed?</label>
					<input id="why" name="why" type="text" bind:value={$form.why}
						aria-invalid={!!$errors.why?.length}
						aria-describedby={$errors.why?.length ? 'intake-why-error' : undefined}
						placeholder="Unknown, or an unverified hypothesis to compare with evidence" />
					{@render intakeErrors('why')}
				</div>

				<div class="prompt-group">
					<label for="how"><strong>HOW</strong> — What sequence or method is alleged?</label>
					<input id="how" name="how" type="text" bind:value={$form.how}
						aria-invalid={!!$errors.how?.length}
						aria-describedby={$errors.how?.length ? 'intake-how-error' : undefined}
						placeholder="Describe a proposed sequence; link each event to evidence before scene playback" />
					{@render intakeErrors('how')}
				</div>
			</div>

			<!-- Priority -->
			<div class="form-section">
				<label for="priority"><strong>Priority</strong></label>
				<select id="priority" name="priority" bind:value={$form.priority} class="priority-select">
					<option value="low">Low</option>
					<option value="medium">Medium</option>
					<option value="high">High</option>
					<option value="critical">Critical</option>
					<option value="urgent">Urgent</option>
				</select>
				{@render intakeErrors('priority')}
			</div>

			<!-- AI Analyze Button -->
			<div class="ai-section">
				<button type="button" onclick={analyzeWithAI} disabled={analyzing} class="btn-analyze">
					{analyzing ? 'Analyzing with Gemma4-Legal...' : 'Analyze with AI'}
				</button>
				<p class="ai-hint">Extracts persons of interest, suggests title, identifies statutes and severity.</p>
				{#if analysisError}
					<p class="field-error" role="alert">{analysisError}</p>
				{/if}
			</div>

			<!-- Submit -->
			<div class="form-actions">
				<button type="submit" disabled={$submitting || intakeSubmitting} class="btn-submit">
					{#if intakeSubmitting}
						{createdCaseId ? 'Uploading evidence...' : 'Creating case & uploading...'}
					{:else if $submitting}
						Creating case...
					{:else if createdCaseId}
						Retry failed uploads
					{:else}
						Create Case
					{/if}
				</button>
				{#if createdCaseId && !intakeSubmitting}
					<button type="button" class="btn-open-case" onclick={() => goto(`/cases/${createdCaseId}/overview`)}>
						Open case anyway
					</button>
				{/if}
				{#if $delayed}
					<p class="loading-hint">Processing your request...</p>
				{/if}
			</div>
		</form>

		<!-- Right: AI Extraction Results -->
		<aside class="extraction-panel">
			<h2>AI Extraction</h2>

			{#if extraction}
				{#if extraction.suggestedTitle}
					<div class="extraction-card">
						<h3>Suggested Title</h3>
						<p class="suggested-title">{extraction.suggestedTitle}</p>
						<button type="button" onclick={acceptTitle} class="btn-accept">Use this title</button>
					</div>
				{/if}

				{#if extraction.primaryStatute || extraction.severityLevel}
					<div class="extraction-card">
						<h3>Legal Classification</h3>
						{#if extraction.primaryStatute}
							<p><strong>Statute:</strong> {extraction.primaryStatute}</p>
						{/if}
						{#if extraction.severityLevel}
							<p>
								<strong>Severity:</strong>
								<span class="severity-badge severity-{extraction.severityLevel}">
									{extraction.severityLevel}/5
								</span>
							</p>
						{/if}
					</div>
				{/if}

				{#if extraction.persons.length > 0}
					<div class="extraction-card">
						<h3>Persons of Interest ({extraction.persons.length})</h3>
						<div class="persons-list">
							{#each extraction.persons as person}
								<div class="person-card">
									<div class="person-header">
										<span class="person-name">{person.fullName}</span>
										<span class="person-role"
											style="background: {roleColors[person.role] ?? '#9ca3af'}20; color: {roleColors[person.role] ?? '#9ca3af'}">
											{person.role}
										</span>
									</div>
									{#if person.riskLevel}
										<span class="risk-badge risk-{person.riskLevel}">{person.riskLevel} risk</span>
									{/if}
									{#if person.notes}
										<p class="person-notes">{person.notes}</p>
									{/if}
								</div>
							{/each}
						</div>
					</div>
				{/if}
			{:else if analyzing}
				<div class="extraction-placeholder">
					<div class="spinner"></div>
					<p>Gemma4-Legal is analyzing your intake...</p>
				</div>
			{:else}
				<div class="extraction-placeholder">
					<p class="placeholder-icon">&#9878;</p>
					<p>Fill in the narrative and guided questions, then click "Analyze with AI" to extract
						persons, charges, and legal structure.</p>
				</div>
			{/if}

			{#if data.recentCases?.length > 0}
				<div class="recent-cases">
					<h3>Recent Cases</h3>
					{#each data.recentCases as c}
						<a href="/cases/{c.id}/overview" class="recent-case-link">
							<span class="case-number">{c.caseNumber ?? '—'}</span>
							<span class="case-title">{c.title}</span>
						</a>
					{/each}
				</div>
			{/if}
		</aside>
	</div>
	{/if}
</div>

<style>
	.analysis-return-note {
		margin: 0 0 1rem;
		padding: 0.75rem 0.9rem;
		border: 1px solid #d8cdbb;
		border-radius: 6px;
		background: #faf6f0;
		color: #51483a;
		font-size: 0.85rem;
		line-height: 1.45;
	}
	.form-mode-toggle {
		max-width: 1200px;
		margin: 0 auto 1.5rem;
		display: flex;
		gap: 4px;
		border-bottom: 2px solid var(--yorha-border, #4a4a4a);
	}
	.toggle-btn {
		padding: 0.5rem 1.5rem;
		border-radius: 4px 4px 0 0;
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--yorha-text-muted, #888);
		background: transparent;
		border: none;
		cursor: pointer;
		transition: all 0.15s;
	}
	.toggle-btn:hover {
		color: var(--yorha-ink, #d4c7a3);
	}
	.toggle-btn.active {
		border-bottom: 2px solid var(--yorha-crimson, #dc2626);
		color: var(--yorha-crimson, #dc2626);
	}
	.multi-step-container {
		max-width: 1200px;
		margin: 0 auto;
	}

	.intake-container {
		min-height: 100vh;
		padding: 2rem 2.5rem;
		margin: 0; /* app workspace is flush (no padding): the old -2.5rem hid 40px under the sidebar and clipped 40px at the right edge */
		background: var(--yorha-bg, #1a1a1a);
		color: var(--yorha-ink, #d4c7a3);
	}
	.intake-container :global(h1), .intake-container :global(h2), .intake-container :global(h3), .intake-container :global(h4), .intake-container :global(p) { color: inherit; text-transform: none; letter-spacing: normal; margin: 0; }
	.intake-container :global(a) { color: inherit; border-bottom: none; }
	.intake-container :global(button) { text-transform: none; letter-spacing: normal; background: none; border: none; box-shadow: none; padding: 0; color: inherit; }
	.intake-container :global(input), .intake-container :global(select) { background: transparent; border: none; box-shadow: none; color: inherit; }
	.intake-container :global(.panel), .intake-container :global(.card), .intake-container :global([class*="panel"]) { background: transparent; border: none; box-shadow: none; color: inherit; padding: 0; }

	.intake-header {
		max-width: 1200px;
		margin: 0 auto 2rem;
		border-bottom: 3px solid var(--yorha-crimson, #dc2626);
		padding-bottom: 1rem;
	}

	.intake-header h1 {
		margin: 0;
		font-size: 2rem;
		color: var(--yorha-crimson, #dc2626);
	}

	.intake-header p {
		margin: 0.5rem 0 0;
		color: var(--yorha-text-muted, #888);
		font-size: 0.875rem;
	}

	.intake-layout {
		max-width: 1200px;
		margin: 0 auto;
		display: grid;
		grid-template-columns: 1fr 360px;
		gap: 2rem;
	}

	.intake-form {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.form-section {
		background: var(--yorha-paper, #2a2a2a);
		border: 2px solid var(--yorha-border, #4a4a4a);
		border-radius: 4px;
		padding: 1.5rem;
	}

	.form-section h2 {
		margin: 0 0 0.25rem;
		font-size: 1.15rem;
	}

	.form-section p {
		margin: 0 0 1rem;
		color: var(--yorha-text-muted, #888);
		font-size: 0.825rem;
	}

	.required { color: var(--yorha-crimson, #dc2626); }

	.title-input, .narrative-box, .priority-select {
		width: 100%;
		padding: 0.75rem;
		border: 1px solid var(--yorha-border, #4a4a4a);
		border-radius: 3px;
		font-family: inherit;
		font-size: 0.95rem;
		background: var(--yorha-bg, #1a1a1a);
		color: var(--yorha-ink, #d4c7a3);
	}

	.title-input:focus, .narrative-box:focus, .priority-select:focus {
		outline: none;
		border-color: var(--yorha-accent, #c8a84b);
	}

	.narrative-box { resize: vertical; line-height: 1.6; }

	.file-drop-zone {
		margin-top: 1rem;
		padding: 2rem;
		border: 2px dashed var(--yorha-border, #4a4a4a);
		border-radius: 4px;
		text-align: center;
		background: var(--yorha-bg, #1a1a1a);
		cursor: pointer;
		transition: all 0.2s;
	}

	.file-drop-zone:hover { border-color: var(--yorha-accent, #c8a84b); }
	.file-drop-zone p { margin: 0; color: var(--yorha-text-muted, #888); }
	.file-input { display: none; }

	.uploaded-files {
		margin-top: 1rem;
		padding: 1rem;
		background: var(--yorha-bg, #1a1a1a);
		border-radius: 3px;
	}

	.uploaded-files h3 { margin: 0 0 0.5rem; font-size: 0.9rem; }
	.uploaded-files ul { list-style: none; padding: 0; margin: 0; }

	.uploaded-files li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.5rem;
		background: var(--yorha-paper, #2a2a2a);
		border-radius: 3px;
		margin-bottom: 0.5rem;
		font-size: 0.85rem;
	}

	.uploaded-file-info {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.upload-state {
		font-size: 0.75rem;
		color: var(--yorha-text-muted, #888);
	}

	.upload-ok {
		color: #4ade80;
	}

	.uploaded-files button {
		background: none;
		border: none;
		color: var(--yorha-crimson, #dc2626);
		cursor: pointer;
		font-weight: bold;
	}

	.guided-prompts { background: var(--yorha-paper, #2a2a2a); }

	.prompt-group { margin-bottom: 1rem; }

	.prompt-group label {
		display: block;
		margin-bottom: 0.5rem;
		font-size: 0.875rem;
	}

	.prompt-group strong { color: var(--yorha-crimson, #dc2626); }

	.prompt-group input {
		width: 100%;
		padding: 0.75rem;
		border: 1px solid var(--yorha-border, #4a4a4a);
		border-radius: 3px;
		font-family: inherit;
		font-size: 0.9rem;
		background: var(--yorha-bg, #1a1a1a);
		color: var(--yorha-ink, #d4c7a3);
	}

	.prompt-group input:focus {
		outline: none;
		border-color: var(--yorha-accent, #c8a84b);
	}

	.ai-section { text-align: center; padding: 1rem; }

	.btn-analyze {
		padding: 0.75rem 2rem;
		background: var(--yorha-accent, #c8a84b);
		color: var(--yorha-bg, #1a1a1a);
		border: none;
		border-radius: 3px;
		font-size: 1rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.2s;
	}

	.btn-analyze:hover:not(:disabled) { filter: brightness(1.15); }
	.btn-analyze:disabled { opacity: 0.6; cursor: not-allowed; }

	.ai-hint {
		margin-top: 0.5rem;
		font-size: 0.75rem;
		color: var(--yorha-text-muted, #888);
	}

	.field-error {
		color: var(--yorha-crimson, #dc2626);
		font-size: 0.8rem;
		margin: 0.25rem 0 0;
	}

	.form-actions {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		text-align: center;
	}

	.btn-open-case {
		padding: 0.6rem 1.5rem;
		border: 1px solid var(--yorha-accent, #c8a84b);
		border-radius: 3px;
		color: var(--yorha-accent, #c8a84b);
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
	}

	.btn-submit {
		padding: 1rem 2.5rem;
		background: var(--yorha-crimson, #dc2626);
		color: white;
		border: none;
		border-radius: 3px;
		font-size: 1.1rem;
		font-weight: bold;
		cursor: pointer;
		transition: all 0.2s;
	}

	.btn-submit:hover:not(:disabled) { filter: brightness(1.1); }
	.btn-submit:disabled { opacity: 0.6; cursor: not-allowed; }

	.loading-hint {
		margin-top: 0.5rem;
		font-size: 0.8rem;
		color: var(--yorha-text-muted, #888);
	}

	.extraction-panel {
		position: sticky;
		top: 2rem;
		align-self: start;
	}

	.extraction-panel h2 {
		margin: 0 0 1rem;
		font-size: 1.15rem;
		color: var(--yorha-accent, #c8a84b);
		border-bottom: 2px solid var(--yorha-accent, #c8a84b);
		padding-bottom: 0.5rem;
	}

	.extraction-card {
		background: var(--yorha-paper, #2a2a2a);
		border: 1px solid var(--yorha-border, #4a4a4a);
		border-radius: 4px;
		padding: 1rem;
		margin-bottom: 1rem;
	}

	.extraction-card h3 {
		margin: 0 0 0.75rem;
		font-size: 0.9rem;
	}

	.suggested-title {
		font-style: italic;
		color: var(--yorha-accent, #c8a84b);
		margin: 0 0 0.75rem;
	}

	.btn-accept {
		padding: 0.375rem 0.75rem;
		background: var(--yorha-accent, #c8a84b);
		color: var(--yorha-bg, #1a1a1a);
		border: none;
		border-radius: 2px;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}

	.severity-badge {
		display: inline-block;
		padding: 0.15rem 0.5rem;
		border-radius: 2px;
		font-weight: 600;
		font-size: 0.8rem;
	}

	.severity-1, .severity-2 { background: rgba(74,222,128,0.15); color: #4ade80; }
	.severity-3 { background: rgba(250,204,21,0.15); color: #facc15; }
	.severity-4 { background: rgba(251,146,60,0.15); color: #fb923c; }
	.severity-5 { background: rgba(248,113,113,0.15); color: #f87171; }

	.persons-list {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.person-card {
		padding: 0.75rem;
		background: var(--yorha-bg, #1a1a1a);
		border: 1px solid var(--yorha-border, #4a4a4a);
		border-radius: 3px;
	}

	.person-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 0.35rem;
	}

	.person-name { font-weight: 600; font-size: 0.9rem; }

	.person-role {
		padding: 0.15rem 0.5rem;
		border-radius: 2px;
		font-size: 0.7rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.risk-badge {
		display: inline-block;
		padding: 0.1rem 0.4rem;
		border-radius: 2px;
		font-size: 0.7rem;
		font-weight: 600;
	}

	.risk-low { background: rgba(74,222,128,0.15); color: #4ade80; }
	.risk-medium { background: rgba(250,204,21,0.15); color: #facc15; }
	.risk-high { background: rgba(248,113,113,0.15); color: #f87171; }

	.person-notes {
		margin: 0.35rem 0 0;
		font-size: 0.8rem;
		color: var(--yorha-text-muted, #888);
	}

	.extraction-placeholder {
		text-align: center;
		padding: 2rem 1rem;
		color: var(--yorha-text-muted, #888);
	}

	.placeholder-icon { font-size: 2.5rem; margin: 0 0 0.5rem; }

	.spinner {
		width: 24px;
		height: 24px;
		border: 3px solid var(--yorha-border, #4a4a4a);
		border-top-color: var(--yorha-accent, #c8a84b);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
		margin: 0 auto 0.75rem;
	}

	@keyframes spin { to { transform: rotate(360deg); } }

	.recent-cases {
		margin-top: 1.5rem;
		padding-top: 1rem;
		border-top: 1px solid var(--yorha-border, #4a4a4a);
	}

	.recent-cases h3 {
		margin: 0 0 0.75rem;
		font-size: 0.85rem;
		color: var(--yorha-text-muted, #888);
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.recent-case-link {
		display: flex;
		gap: 0.5rem;
		padding: 0.5rem;
		text-decoration: none;
		color: var(--yorha-ink, #d4c7a3);
		border-radius: 3px;
		transition: background 0.15s;
	}

	.recent-case-link:hover { background: var(--yorha-paper, #2a2a2a); }
	.case-number { font-family: monospace; font-size: 0.75rem; color: var(--yorha-text-muted, #888); min-width: 80px; }
	.case-title { font-size: 0.85rem; }

	@media (max-width: 900px) {
		.intake-layout { grid-template-columns: 1fr; }
		.extraction-panel { position: static; }
	}
</style>
