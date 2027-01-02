<script lang="ts">
	import {
		EVIDENCE_MODALITY_PIPELINES_V1,
		evaluateCaseReconstructionPipelineV1,
		type EvidenceModalityV1
	} from '$lib/reconstruction/evidence-to-scene-pipeline-v1.js';

	let {
		caseId,
		availableEvidence = [],
		activeEvidenceJobCount = 0,
		totalProcessingJobCount = 0,
		markerCount = 0,
		assetCount = 0,
		savedSceneCount = 0,
		facetCount = 0,
		scenePersistenceEnabled = false,
		sceneGenerationJobsEnabled = false,
		latestExportStatus = null,
		loadError = null
	}: {
		caseId: string;
		availableEvidence?: ReadonlyArray<{ id: string; title?: string | null; mimeType?: string | null }>;
		activeEvidenceJobCount?: number;
		totalProcessingJobCount?: number;
		markerCount?: number;
		assetCount?: number;
		savedSceneCount?: number;
		facetCount?: number;
		scenePersistenceEnabled?: boolean;
		sceneGenerationJobsEnabled?: boolean;
		latestExportStatus?: string | null;
		loadError?: string | null;
	} = $props();

	const summary = $derived(
		evaluateCaseReconstructionPipelineV1({
			caseId,
			availableEvidence,
			activeEvidenceJobCount,
			totalProcessingJobCount,
			markerCount,
			assetCount,
			savedSceneCount,
			facetCount,
			scenePersistenceEnabled,
			sceneGenerationJobsEnabled,
			latestExportStatus,
			loadError
		})
	);

	const activeModalities = $derived(
		(Object.keys(summary.modalityCounts) as EvidenceModalityV1[])
			.filter((m) => summary.modalityCounts[m] > 0)
			.map((m) => ({ spec: EVIDENCE_MODALITY_PIPELINES_V1[m], count: summary.modalityCounts[m] }))
	);

	const statusLabel: Record<string, string> = {
		ready: 'Ready',
		active: 'Running',
		partial: 'Partial',
		gated: 'Gated',
		missing: 'Needed'
	};
</script>

<section class="pipeline-bar" aria-label="Evidence-to-reconstruction workflow status" data-testid="evidence-to-scene-pipeline-bar">
	<div class="pipeline-head">
		<strong>Evidence-to-reconstruction workflow</strong>
		<span class="pipeline-progress">{summary.readyOrActiveCount}/8 steps active or ready</span>
	</div>
	<ol class="pipeline-steps">
		{#each summary.steps as step (step.id)}
			<li class="pipeline-step status-{step.status}">
				{#if step.href}
					<a href={step.href} class="step-link">
						<span class="step-num">0{step.stepNumber}</span>
						<span class="step-title">{step.title}</span>
						<span class="step-badge">{statusLabel[step.status]}</span>
						<span class="step-detail">{step.detail}</span>
					</a>
				{:else}
					<div class="step-link">
						<span class="step-num">0{step.stepNumber}</span>
						<span class="step-title">{step.title}</span>
						<span class="step-badge">{statusLabel[step.status]}</span>
						<span class="step-detail">{step.detail}</span>
					</div>
				{/if}
			</li>
		{/each}
	</ol>
	{#if activeModalities.length > 0}
		<div class="modality-strip" aria-label="Evidence modalities in case">
			{#each activeModalities as item (item.spec.modality)}
				<span class="modality-chip" title="{item.spec.processingOwner} → {item.spec.outputArtifact}">
					{item.spec.label}: <strong>{item.count}</strong>
				</span>
			{/each}
		</div>
	{/if}
</section>

<style>
	.pipeline-bar {
		margin: 0.75rem 0 1rem;
		padding: 0.75rem;
		border: 1px solid var(--dossier-hairline, #d6c8b6);
		border-radius: 6px;
		background: var(--dossier-paper-alt, #f8f4ed);
		color: var(--dossier-ink, #1f1b16);
	}
	.pipeline-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.6rem;
		font-size: 0.85rem;
	}
	.pipeline-progress {
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-size: 0.78rem;
		color: var(--dossier-text-muted-aa, #5c5142);
	}
	.pipeline-steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
		gap: 0.45rem;
	}
	.pipeline-step {
		border: 1px solid var(--dossier-hairline, #d6c8b6);
		border-radius: 4px;
		background: #ffffff;
	}
	.step-link {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.45rem 0.5rem;
		text-decoration: none;
		color: inherit;
		font-size: 0.78rem;
	}
	.step-num {
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-size: 0.7rem;
		color: #6b6150;
	}
	.step-title {
		font-weight: 600;
	}
	.step-badge {
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-size: 0.68rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.step-detail {
		font-size: 0.7rem;
		color: #5c5142;
	}
	.status-ready { border-left: 3px solid #0f766e; }
	.status-ready .step-badge { color: #0f766e; }
	.status-active { border-left: 3px solid #0369a1; }
	.status-active .step-badge { color: #0369a1; }
	.status-partial { border-left: 3px solid #b45309; }
	.status-partial .step-badge { color: #b45309; }
	.status-gated { border-left: 3px solid #6d28d9; }
	.status-gated .step-badge { color: #6d28d9; }
	.status-missing { border-left: 3px solid #9ca3af; }
	.status-missing .step-badge { color: #6b7280; }
	.modality-strip {
		margin-top: 0.55rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.modality-chip {
		font-size: 0.72rem;
		padding: 0.15rem 0.45rem;
		border-radius: 999px;
		border: 1px solid var(--dossier-hairline, #d6c8b6);
		background: #fff;
		color: #3f362b;
	}
</style>
