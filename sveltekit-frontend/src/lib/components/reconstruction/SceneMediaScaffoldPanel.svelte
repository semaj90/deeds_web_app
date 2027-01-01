<script lang="ts">
	import { SCENE_EDITOR_LEDGER_SUMMARY_V1, SCENE_MEDIA_SCAFFOLD_V1 } from '$lib/reconstruction/scene-media-scaffold-v1.js';
</script>

<details class="se-card ledger-drawer" data-testid="scene-media-scaffold">
	<summary data-testid="scene-ledger-summary">
		<span><strong>Diagnostics · Scene implementation ledger</strong><small>{SCENE_EDITOR_LEDGER_SUMMARY_V1.verifiedCount}/{SCENE_EDITOR_LEDGER_SUMMARY_V1.subtaskCount} subtasks verified</small></span>
		<span class="ledger-counts">{SCENE_EDITOR_LEDGER_SUMMARY_V1.wiredCount} wired · {SCENE_EDITOR_LEDGER_SUMMARY_V1.partialCount} partial · {SCENE_EDITOR_LEDGER_SUMMARY_V1.traceReceiptCount} TraceMCP receipts</span>
	</summary>
	<div class="ledger-body">
		<p class="ledger-intro">Eight feature groups are tracked separately from execution proof. WIRED means connected in code; each subtask stays unverified until its revision-bound receipt and required readback are reviewed.</p>
		<ul class="ledger-features">
			{#each SCENE_MEDIA_SCAFFOLD_V1 as feature (feature.capability)}
				<li>
					<div class="feature-head">
						<div><strong>{feature.capability.replaceAll('_', ' ')}</strong><small>{feature.owner}</small></div>
						<div class="feature-status"><span class="feature-label">{feature.featureLabel}</span><span class="status" data-status={feature.status}>{feature.status} · {feature.verificationStatus.replaceAll('_', ' ')}</span></div>
					</div>
					<p>{feature.nextStep}</p>
					<ol>
						{#each feature.subtasks as subtask (subtask.id)}
							<li data-testid={`scene-ledger-task-${subtask.id}`}>
								<code>{subtask.id}</code><span>{subtask.label}</span>
								<span class="task-proof" data-verified={subtask.verificationStatus === 'PROVEN'}>
									{subtask.verificationStatus.replaceAll('_', ' ')} · {subtask.receiptRefs.length} receipts
								</span>
							</li>
						{/each}
					</ol>
				</li>
			{/each}
		</ul>
		<p class="ledger-note">Manifest owner: <code>scene_document_revisions</code> accepts <code>SceneDocumentV1</code>; the editor bundle is <code>LOCAL_DRAFT_ONLY</code> and is not yet round-trip compatible. No scene-execution receipt is exposed by the inspected TraceMCP inventory, so no receipt links are attached.</p>
	</div>
</details>

<style>
	.ledger-drawer { padding:0; overflow:hidden; }
	.ledger-drawer > summary { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 14px; cursor:pointer; list-style:none; }
	.ledger-drawer > summary::-webkit-details-marker { display:none; }
	.ledger-drawer > summary::before { content:'▸'; color:#79551e; transition:transform .15s ease; }
	.ledger-drawer[open] > summary::before { transform:rotate(90deg); }
	.ledger-drawer > summary > span:first-of-type { display:grid; gap:2px; }
	.ledger-drawer > summary strong { font:600 15px Georgia,serif; }
	.ledger-drawer > summary small,.ledger-counts { color:#625e57; font:10px/1.4 ui-monospace,monospace; }
	.ledger-body { padding:0 14px 14px; }
	.ledger-intro,.ledger-note { color:#625e57; font-size:11px; line-height:1.45; }
	.ledger-note { padding:8px; border-left:2px solid #b77b24; background:#f4efe3; }
	.ledger-features { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr)); gap:8px; margin:8px 0; padding:0; list-style:none; }
	.ledger-features > li { display:grid; align-content:start; gap:5px; padding:9px; border:1px solid #d7d0c2; background:#fffdf8; }
	.feature-head { display:flex; justify-content:space-between; gap:8px; }
	.feature-head > div:first-child { display:grid; gap:2px; }
	.feature-head strong { text-transform:capitalize; font-size:12px; }
	.feature-head small { color:#625e57; font:10px/1.4 ui-monospace,monospace; }
	.feature-status { display:grid; justify-items:end; align-content:start; gap:3px; }
	.feature-label,.status { padding:2px 5px; font:600 9px/1.3 ui-monospace,monospace; text-transform:uppercase; }
	.feature-label { background:#ece7dc; color:#4c4539; }
	.status[data-status='WIRED'] { color:#1f603d; background:#e4f0e6; }
	.status[data-status='PARTIAL'] { color:#765313; background:#f4edd7; }
	.ledger-features p { margin:0; color:#625e57; font-size:10px; }
	.ledger-features ol { display:grid; gap:3px; margin:0; padding:0; list-style:none; }
	.ledger-features ol li { display:grid; grid-template-columns:58px minmax(0,1fr) auto; align-items:start; gap:6px; padding:3px 0; border:0; border-top:1px solid #eee9df; background:transparent; font-size:10px; }
	.ledger-features code { color:#79551e; font:600 9px ui-monospace,monospace; }
	.task-proof { color:#765313; font:9px ui-monospace,monospace; white-space:nowrap; }
	.task-proof[data-verified='true'] { color:#1f603d; }
	@media(max-width:680px) { .ledger-counts { text-align:right; } .ledger-features ol li { grid-template-columns:58px minmax(0,1fr); } .task-proof { grid-column:2; } }
</style>
