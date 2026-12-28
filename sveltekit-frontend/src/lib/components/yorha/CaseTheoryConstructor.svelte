<script lang="ts">
import type { CaseTheoryPlan } from '$lib/types/case-theory';

let { ongenerated }: { ongenerated?: (data: { plan: any }) => void } = $props();


	type FormState = { caseName: string, caseId: string;
		summary: string;
	objectives: string;
		charges: string;
	keyFacts: string;
		contestedFacts: string;
	defenseAngles: string;
		narrativeBeats: string;
	keyEvidence: string;
		witnessNotes: string;
	legalIssues: string;
		tone: string;
	audience: string;
		deliverables: Record<string, boolean>;
	};

	const form = $state<FormState>({
		caseName: '',
		caseId: '',
		summary: '',
		objectives: '',
		charges: '',
		keyFacts: '',
		contestedFacts: '',
		defenseAngles: '',
		narrativeBeats: '',
		keyEvidence: '',
		witnessNotes: '',
		legalIssues: '',
		tone: 'trial-ready, confident, ethical',
		audience: 'jury + judge',
		deliverables: {
closingOutline: true,
			storyAngles: true,
			juryFocus: true,
			investigativeGaps: false,
			pressTalkingPoints: false
		}
	});
let isSubmitting = $state(false);
	let plan = $state<CaseTheoryPlan | null>(null);
	let rawOutput = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);

	const deliverableOptions = [
		{ key: 'closingOutline', label: 'Closing Outline' },
	{ key: 'storyAngles', label: 'Narrative Hooks' },
	{ key: 'juryFocus', label: 'Jury Focus' },
	{ key: 'investigativeGaps', label: 'Investigative Gaps' },
	{ key: 'pressTalkingPoints', label: 'Press Brief' }
	];

	function listFromInput(value: string): string[] {
		return value
			.split(/\r?\n/)
			.map((entry) => entry.trim())
			.filter(Boolean);
	}

	function evidenceFromInput(value: string) {
		return listFromInput(value).map((entry, idx) => {
			const [label, purpose] = entry.split(' - ');
			return {
				label: label?.trim() ?? `Evidence ${idx + 1}`,
				purpose: purpose?.trim() ?? ''
			};
		});
	}

	function witnessFromInput(value: string) {
		return listFromInput(value).map((entry) => {
			const [name, angle] = entry.split(' - ');
			return {
				name: name?.trim() ?? entry,
				angle: angle?.trim() ?? ''
			};
		});
	}

	function selectedDeliverables(): string[] {
		return Object.entries(form.deliverables)
			.filter(([, enabled]) => enabled)
			.map(([key]) => key);
	}

	async function buildTheory() {
		if (!form.summary.trim()) {
			errorMessage = 'Provide a concise case summary before generating.';
			return;
		}

		errorMessage = null;
		isSubmitting = true;
		plan = null;
		rawOutput = null;

		try {
			const response = await fetch('/api/case-theory', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({
caseId: form.caseId || undefined,
					caseName: form.caseName || undefined,
					summary: form.summary,
					prosecutionGoals: form.objectives,
					charges: listFromInput(form.charges),
					keyFacts: listFromInput(form.keyFacts),
					contestedFacts: listFromInput(form.contestedFacts),
					defenseAngles: listFromInput(form.defenseAngles),
					narrativeBeats: listFromInput(form.narrativeBeats),
					keyEvidence: evidenceFromInput(form.keyEvidence),
					witnessProfiles: witnessFromInput(form.witnessNotes),
					legalIssues: listFromInput(form.legalIssues),
					deliverables: selectedDeliverables(),
					tone: form.tone,
					preferredAudience: form.audience
				})
			});

			const data = await response.json();
			if (!response.ok || !data?.success) {
				throw new Error(data?.error ?? 'Failed to construct case theory');
			}

			plan = data.plan as CaseTheoryPlan;
			rawOutput = data.raw ?? null;
			ongenerated?.({ plan });
		} catch (error) {
			console.error(error);
			errorMessage = 'Unable to generate theory right now.';
		} finally {
			isSubmitting = false;
		}
	}

	function toggleDeliverable(key: string) {
		form.deliverables[key] = !form.deliverables[key];
	}

	function exportPlan() {
		if (!plan) return;
		const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `${form.caseName || 'case'}-theory.json`;
		anchor.click();
		URL.revokeObjectURL(url);
	}
</script>

<section class="case-theory-wrapper">
 <header class="theory-header">
 <div>
 <p class="title">Case Theory Constructor</p>
 <p class="muted">Phoenix-Pro strategy builder powered by Ornith 1.5</p>
 </div>
 <button type="button" class="theory-btn-primary" onclick={buildTheory} disabled={isSubmitting}>
 {isSubmitting ? 'Synthesizing…' : 'Generate Theory'}
 </button>
 </header>

 <div class="grid">
 <div class="stack">
 <article class="theory-card">
 <h3>Case Frame</h3>
 <div class="grid-2">
 <label>
 <span>Case Name</span>
 <input class="theory-input" bind:value={form.caseName} placeholder="State v. Doe" />
 </label>
 <label>
 <span>Case ID</span>
 <input class="theory-input" bind:value={form.caseId} placeholder="2025-CR-4221" />
 </label>
 </div>
 <label>
 <span>Summary</span>
 <textarea
 class="theory-textarea"
 rows={4} bind:value={form.summary}
 placeholder="Concise narrative of what happened. Include timeline anchor, harm, defendant role."
 ></textarea>
 </label>
 <label>
 <span>Objectives</span>
 <textarea
 class="theory-textarea"
 rows={3} bind:value={form.objectives}
 placeholder="What must the prosecution prove or protect?"
 ></textarea>
 </label>
 <div class="grid-2">
 <label>
 <span>Tone</span>
 <input class="theory-input" bind:value={form.tone} />
 </label>
 <label>
 <span>Audience</span>
 <input class="theory-input" bind:value={form.audience} />
 </label>
 </div>
 </article>

 <article class="theory-card">
 <h3>Fact Matrix</h3>
 <div class="grid-2">
 <label>
 <span>Charges</span>
 <textarea
 class="theory-textarea"
 rows={3} bind:value={form.charges}
 placeholder="One per line"
 ></textarea>
 </label>
 <label>
 <span>Key Facts (favorable)</span>
 <textarea class="theory-textarea" rows={3} bind:value={form.keyFacts}></textarea>
 </label>
 </div>

 <div class="grid-2">
 <label>
 <span>Contested / Unknown Facts</span>
 <textarea class="theory-textarea" rows={3} bind:value={form.contestedFacts}></textarea>
 </label>
 <label>
 <span>Expected Defense Angles</span>
 <textarea class="theory-textarea" rows={3} bind:value={form.defenseAngles}></textarea>
 </label>
 </div>

 <label>
 <span>Narrative Beats Jury Must Feel</span>
 <textarea class="theory-textarea" rows={3} bind:value={form.narrativeBeats}></textarea>
 </label>
 </article>

 <article class="theory-card">
 <h3>Evidence & Witness Anchors</h3>
 <div class="grid-2">
 <label>
 <span>Key Evidence (Label - Usage)</span>
 <textarea class="theory-textarea" rows={4} bind:value={form.keyEvidence}></textarea>
 </label>
 <label>
 <span>Witness Profiles (Name - Angle)</span>
 <textarea class="theory-textarea" rows={4} bind:value={form.witnessNotes}></textarea>
 </label>
 </div>
 <label>
 <span>Legal Constraints / Issues</span>
 <textarea class="theory-textarea" rows={3} bind:value={form.legalIssues}></textarea>
 </label>
 </article>

 <article class="theory-card">
 <h3>Deliverables</h3>
 <div class="deliverables">
 {#each deliverableOptions as option}
 <label class="deliverable-chip">
 <input
 type="checkbox"
 checked={form.deliverables[option.key]}
 onchange={() => toggleDeliverable(option.key)}
 />
 <span>{option.label}</span>
 </label>
 {/each}
 </div>
 {#if errorMessage}
 <p class="error-text">{errorMessage}</p>
 {/if}
 </article>
 </div>

 <aside class="theory-results">
 {#if plan}
 <div class="results-stack">
 <section>
 <h3>Master Theory</h3>
 <p>{plan.masterTheory}</p>
 <div class="frame">{plan.prosecutionFrame}</div>
 </section>

 {#if plan.supportingPillars.length}
 <section>
 <h4>Supporting Pillars</h4>
 <div class="pillars">
 {#each plan.supportingPillars as pillar (pillar.title)}
 <div class="pillar">
 <p class="label">{pillar.title}</p>
 <p>{pillar.summary}</p>
 {#if pillar.proofPoints?.length}
 <ul>
 {#each pillar.proofPoints as proof (proof)}
 <li>{proof}</li>
 {/each}
 </ul>
 {/if}
 </div>
 {/each}
 </div>
 </section>
 {/if}

 {#if plan.themes.length}
 <section>
 <h4>Themes</h4>
 <div class="chips">
 {#each plan.themes as theme (theme)}
 <span>{theme}</span>
 {/each}
 </div>
 </section>
 {/if}

 {#if plan.storyBeats.length}
 <section>
 <h4>Story Beats</h4>
 <div class="beats">
 {#each plan.storyBeats as beat (beat.phase + beat.objective)}
 <div class="beat">
 <p class="label">{beat.phase}</p>
 <p class="objective">{beat.objective}</p>
 <p class="leverage">{beat.leverage}</p>
 {#if beat.proof?.length}
 <small>{beat.proof.join(', ')}</small>
 {/if}
 </div>
 {/each}
 </div>
 </section>
 {/if}

 {#if plan.evidencePlan.length}
 <section>
 <h4>Exhibit Plan</h4>
 <div class="table">
 {#each plan.evidencePlan as evidence (evidence.id)}
 <div class="row">
 <span>{evidence.id}</span>
 <div>
 <p class="label">{evidence.title}</p>
 <p>{evidence.usage}</p>
 {#if evidence.admissibility}
 <small>{evidence.admissibility}</small>
 {/if}
 </div>
 </div>
 {/each}
 </div>
 </section>
 {/if}

 {#if plan.witnessPlan.length}
 <section>
 <h4>Witness Plan</h4>
 <div class="table">
 {#each plan.witnessPlan as witness (witness.name)}
 <div class="row">
 <span>{witness.role ?? 'Witness'}</span>
 <div>
 <p class="label">{witness.name}</p>
 <p>{witness.purpose}</p>
 {#if witness.hooks?.length}
 <small>{witness.hooks.join(' / ')}</small>
 {/if}
 </div>
 </div>
 {/each}
 </div>
 </section>
 {/if}

 {#if plan.riskMatrix.length}
 <section>
 <h4>Risk Matrix</h4>
 <div class="table">
 {#each plan.riskMatrix as risk (risk.risk + risk.mitigation)}
 <div class="row">
 <span class={`severity ${risk.severity}`}>{risk.severity}</span>
 <div>
 <p class="label">{risk.risk}</p>
 <p>{risk.mitigation}</p>
 </div>
 </div>
 {/each}
 </div>
 </section>
 {/if}

 {#if plan.defenseCounters.length}
 <section>
 <h4>Defense Counters</h4>
 <ul class="list">
 {#each plan.defenseCounters as counter (counter)}
 <li>{counter}</li>
 {/each}
 </ul>
 </section>
 {/if}

 {#if plan.actionItems.length}
 <section>
 <h4>Action Items</h4>
 <ul class="list">
 {#each plan.actionItems as item (item)}
 <li>{item}</li>
 {/each}
 </ul>
 </section>
 {/if}

 {#if Object.keys(plan.deliverables).length}
 <section>
 <h4>Deliverables</h4>
 <div class="deliverable-output">
 {#each Object.entries(plan.deliverables) as [key, content]}
 <article>
 <p class="label">{key}</p>
 <p>{content}</p>
 </article>
 {/each}
 </div>
 </section>
 {/if}

 <div class="results-actions">
 <button type="button" class="theory-btn-export" onclick={exportPlan}>Export JSON</button>
 {#if rawOutput}
 <details>
 <summary>Raw Output</summary>
 <pre>{rawOutput}</pre>
 </details>
 {/if}
 </div>
 </div>
 {:else}
 <div class="placeholder">
 <p class="emoji">⚖️</p>
 <p class="muted">
 Fill in the left-hand panels and hit "Generate Theory" to spin up Phoenix-Pro guidance.
 </p>
 </div>
 {/if}
 </aside>
 </div>
</section>

<style>
 .case-theory-wrapper {
	min-height: 100%;
	min-width: 0;
	max-width: 100%;
	box-sizing: border-box;
	padding: 1.25rem;
	display: flex;
	flex-direction: column;
	gap: 1.25rem;
	background: #ECE7DC;
	color: #141312;
	font-family: Calibri, Cambria, 'Segoe UI', system-ui, sans-serif;
 }

 .theory-header {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	align-items: center;
	gap: 0.75rem;
	padding: 0.9rem 1.15rem;
	border: 1px solid #1A1917;
	border-bottom: 2px solid #C9A86A;
	border-radius: 2px;
	box-shadow: none;
	background: #1A1917;
	color: #FAF8F3;
 }

 .title {
	margin: 0;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 1.2rem;
	font-weight: 700;
	color: #FAF8F3;
 }

 .muted {
	margin: 0.3rem 0 0;
	color: #483D36;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 0.88rem;
	line-height: 1.5;
 }

 .theory-header .muted {
	color: rgba(250, 248, 243, 0.82);
 }

 .theory-btn-primary {
	background: #1A1917;
	color: #FAF8F3;
	border: 1px solid #C9A86A;
	border-radius: 2px;
	padding: 0.5rem 1rem;
	font-size: 0.74rem;
	font-weight: 600;
	letter-spacing: 0.06em;
	text-transform: uppercase;
	cursor: pointer;
	box-shadow: none;
	transition: background-color 0.14s ease, border-color 0.14s ease;
 }

 .theory-btn-primary:hover:not(:disabled) {
	background: #67140F;
	border-color: #FAF8F3;
	color: #FAF8F3;
 }

 .theory-btn-primary:disabled {
	background: #2C2925;
	border-color: #8A8276;
	color: #D8D1C5;
	cursor: not-allowed;
 }

 .theory-btn-export {
	background: #1A1917;
	color: #FAF8F3;
	border: 1px solid #1A1917;
	border-radius: 2px;
	padding: 0.45rem 0.9rem;
	font-size: 0.74rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
	cursor: pointer;
	box-shadow: none;
 }

 .theory-btn-export:hover {
	background: #67140F;
	border-color: #67140F;
 }

 .grid {
	display: grid;
	grid-template-columns: minmax(0, 1.5fr) minmax(300px, 1fr);
	gap: 1.25rem;
	min-width: 0;
 }

 .stack {
	display: flex;
	flex-direction: column;
	gap: 1rem;
	min-width: 0;
 }

 .theory-card {
	border-radius: 2px;
	padding: 1.15rem;
	border: 1px solid #1A1917;
	background: #FAF8F3;
	color: #141312;
	box-shadow: none;
	display: flex;
	flex-direction: column;
	gap: 0.85rem;
	min-width: 0;
	box-sizing: border-box;
 }

 .theory-card h3 {
	margin: 0;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 1rem;
	font-weight: 700;
	color: #141312;
	padding-bottom: 0.45rem;
	border-bottom: 1px solid rgba(26, 25, 23, 0.25);
 }

 label {
	display: flex;
	flex-direction: column;
	gap: 0.3rem;
	font-size: 0.78rem;
	font-weight: 600;
	color: #141312;
	min-width: 0;
 }

 .theory-textarea,
 .theory-input,
 textarea,
 input {
	width: 100%;
	min-width: 0;
	box-sizing: border-box;
	background: #FFFFFF;
	border: 1px solid #1A1917;
	border-radius: 2px;
	box-shadow: none;
	padding: 0.45rem 0.6rem;
	color: #141312;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 0.88rem;
	line-height: 1.5;
 }

 textarea:focus-visible,
 input:focus-visible {
	outline: 2px solid #67140F;
	outline-offset: 1px;
 }

 .grid-2 {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
	gap: 0.85rem;
 }

 .deliverables {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem;
 }

 .deliverable-chip {
	display: inline-flex;
	align-items: center;
	gap: 0.4rem;
	padding: 0.3rem 0.65rem;
	background: #F4F1EA;
	border-radius: 2px;
	border: 1px solid #1A1917;
	color: #141312;
	cursor: pointer;
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	font-size: 0.74rem;
 }

 .theory-results {
	border-radius: 2px;
	padding: 1.15rem;
	border: 1px solid #1A1917;
	background: #FAF8F3;
	color: #141312;
	box-shadow: none;
	min-width: 0;
	box-sizing: border-box;
 }

 .results-stack {
	display: flex;
	flex-direction: column;
	gap: 1.15rem;
	min-width: 0;
 }

 .theory-results h3,
 .theory-results h4 {
	margin: 0 0 0.4rem;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-weight: 700;
	color: #141312;
 }

 .frame {
	margin-top: 0.5rem;
	padding: 0.8rem;
	border-radius: 2px;
	background: #F4F1EA;
	border: 1px solid #1A1917;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	line-height: 1.6;
 }

 .pillars {
	display: flex;
	flex-direction: column;
	gap: 0.75rem;
 }

 .pillar {
	padding: 0.8rem;
	border-radius: 2px;
	background: #FAF8F3;
	border: 1px solid #1A1917;
	border-left: 3px solid #67140F;
	overflow-wrap: anywhere;
 }

 .pillar .label {
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	font-size: 0.72rem;
	font-weight: 700;
	text-transform: uppercase;
	letter-spacing: 0.06em;
	color: #67140F;
	margin-bottom: 0.25rem;
 }

 .pillar ul {
	margin: 0.35rem 0 0;
	padding-left: 1.15rem;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 0.88rem;
	line-height: 1.55;
	color: #342D26;
 }

 .chips {
	display: flex;
	flex-wrap: wrap;
	gap: 0.4rem;
 }

 .chips span {
	padding: 0.2rem 0.55rem;
	border-radius: 2px;
	background: #F4F1EA;
	border: 1px solid #1A1917;
	color: #141312;
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	font-size: 0.72rem;
 }

 .beats {
	display: flex;
	flex-direction: column;
	gap: 0.65rem;
 }

 .beat {
	padding: 0.75rem;
	border-radius: 2px;
	background: #F4F1EA;
	border: 1px solid #1A1917;
	overflow-wrap: anywhere;
 }

 .beat .label {
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	text-transform: uppercase;
	font-size: 0.68rem;
	font-weight: 700;
	letter-spacing: 0.08em;
	color: #67140F;
 }

 .beat .objective {
	margin: 0.25rem 0;
	font-family: 'Century Schoolbook', Georgia, Cambria, serif;
	font-weight: 700;
	color: #141312;
 }

 .beat .leverage {
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 0.88rem;
	color: #342D26;
 }

 .table {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
 }

 .row {
	display: flex;
	flex-wrap: wrap;
	gap: 0.65rem;
	padding: 0.65rem;
	border-radius: 2px;
	background: #F4F1EA;
	border: 1px solid #1A1917;
	overflow-wrap: anywhere;
 }

 .row span {
	font-size: 0.82rem;
	color: #141312;
	min-width: 70px;
 }

 .row .label {
	font-weight: 700;
	color: #141312;
 }

 .severity {
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	text-transform: uppercase;
	font-size: 0.68rem;
	font-weight: 700;
	letter-spacing: 0.08em;
 }

 .severity.low { color: #166534; }
 .severity.medium { color: #8A5A00; }
 .severity.high { color: #67140F; }

 .list {
	margin: 0;
	padding-left: 1.25rem;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	font-size: 0.88rem;
	line-height: 1.6;
	color: #342D26;
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
 }

 .deliverable-output {
	display: flex;
	flex-direction: column;
	gap: 0.65rem;
 }

 .deliverable-output article {
	padding: 0.75rem;
	border-radius: 2px;
	background: #F4F1EA;
	border: 1px solid #1A1917;
	font-family: Georgia, 'Century Schoolbook', Cambria, serif;
	line-height: 1.6;
	overflow-wrap: anywhere;
 }

 .deliverable-output .label {
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	text-transform: uppercase;
	font-size: 0.68rem;
	font-weight: 700;
	letter-spacing: 0.08em;
	color: #67140F;
	margin-bottom: 0.35rem;
 }

 .results-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.75rem;
	align-items: center;
 }

 .theory-results pre {
	max-height: 220px;
	overflow-y: auto;
	overflow-x: auto;
	background: #F4F1EA;
	color: #141312;
	padding: 0.75rem;
	border-radius: 2px;
	border: 1px solid #1A1917;
	font-size: 0.78rem;
 }

 .placeholder {
	min-height: 360px;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 0.5rem;
	text-align: center;
	padding: 1rem;
 }

 .emoji {
	font-size: 2rem;
	margin: 0;
 }

 .error-text {
	color: #67140F;
	font-weight: 600;
 }

 @media (max-width: 1100px) {
	.grid {
		grid-template-columns: 1fr;
	}
 }
</style>




