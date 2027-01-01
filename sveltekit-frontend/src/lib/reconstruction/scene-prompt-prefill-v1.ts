import type { CaseSceneIntakeContextV1 } from './case-scene-fetch-contract-v1.js';

export type ScenePromptPrefillV1Input = {
	caseIntake: CaseSceneIntakeContextV1 | null;
	evidence: Array<{ id: string; title: string; mimeType: string | null }>;
	actors: Array<{ actorId: string; label: string; appearance: string; evidenceIds: string[] }>;
	events: Array<{ eventId: string; label: string; sourceEvidenceId: string; startMs: number; endMs: number; uncertaintyMs: number }>;
	why: { status: string; text: string; evidenceIds: string[] };
	how: { status: string; text: string; evidenceIds: string[] };
};

const clean = (value: string | null | undefined, max = 120) => {
	const normalized = value?.trim().replace(/\s+/g, ' ') || 'Unknown';
	return normalized.length > max ? `${normalized.slice(0, max - 1)}…` : normalized;
};
const refs = (ids: string[]) => ids.length ? ids.join(', ') : 'none';

/** Builds an editable user request from the current case-scene draft; it does not inspect or assert evidence. */
export function buildScenePromptPrefillV1(input: ScenePromptPrefillV1Input): string {
	const evidenceById = new Map(input.evidence.map((item) => [item.id, item]));
	const sourceLabel = (id: string) => {
		const source = evidenceById.get(id);
		return source ? `${clean(source.title)} [${id}]` : id;
	};
	const sourceList = input.evidence.length
		? [...input.evidence.slice(0, 5).map(({ id, title, mimeType }) => `- ${clean(title, 64)} [${id}] (${clean(mimeType, 24)})`), ...(input.evidence.length > 5 ? [`- ${input.evidence.length - 5} more selected; IDs remain in the case assistant context`] : [])].join('\n')
		: '- No evidence selected';
	const intake = input.caseIntake
		? [
			`WHO: ${clean(input.caseIntake.who, 96)}`, `WHAT: ${clean(input.caseIntake.what, 96)}`,
			`WHY: ${clean(input.caseIntake.why, 96)}`, `HOW: ${clean(input.caseIntake.how, 96)}`
		].join('\n')
		: 'No case-intake narrative supplied.';
	const who = input.actors.length
		? [...input.actors.slice(0, 4).map((actor) => `- ${actor.actorId}: ${clean(actor.label, 48)}; ${clean(actor.appearance, 56)}; refs: ${refs(actor.evidenceIds.map(sourceLabel))}`), ...(input.actors.length > 4 ? [`- ${input.actors.length - 4} more handles are in the current form`] : [])].join('\n')
		: '- No actor handles entered';
	const what = input.events.length
		? [...input.events.slice(0, 4).map((event) => `- ${event.eventId}: ${clean(event.label, 72)}; source: ${clean(sourceLabel(event.sourceEvidenceId), 64)}; ${event.startMs}-${event.endMs} ms ±${event.uncertaintyMs}`), ...(input.events.length > 4 ? [`- ${input.events.length - 4} more events are in the current form`] : [])].join('\n')
		: '- No event proposals entered';
	const why = `${input.why.status}: ${input.why.status === 'unknown' ? 'Unknown; do not infer motive.' : clean(input.why.text)}; evidence refs: ${refs(input.why.evidenceIds.map(sourceLabel))}`;
	const how = `${input.how.status}: ${input.how.status === 'unknown' ? 'Unknown; do not infer a method.' : clean(input.how.text)}; evidence refs: ${refs(input.how.evidenceIds.map(sourceLabel))}`;
	const prompt = [
		'Prepare a provisional, editable scene proposal from this case-scene draft.',
		'Use the selected evidence references below; do not claim to have inspected file contents that are not provided in this prompt.',
		'Keep identities pseudonymous, preserve source-local clocks, and leave unsupported motive, method, measurements, and relationships unknown.',
		'Treat every scene object and movement as illustrative. Do not add legal conclusions or promote a hypothesis to a finding.',
		'', 'SELECTED EVIDENCE', sourceList,
		'', 'USER-SUPPLIED CASE INTAKE (unverified)', intake,
		'', 'WHO', who,
		'', 'WHAT', what,
		'', 'WHY', why,
		'', 'HOW', how,
		'', 'Suggest only bounded changes to the existing form. Cite the selected evidence IDs for every proposed claim and preserve unknown or disputed status.'
	].join('\n');
	return prompt.length <= 1200 ? prompt : `${prompt.slice(0, 1040).trimEnd()}\n\n[Auto-fill capped at 1,200 characters; review omitted details in the fields below.]`;
}
