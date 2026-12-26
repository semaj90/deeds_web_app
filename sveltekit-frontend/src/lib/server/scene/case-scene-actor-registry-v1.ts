/**
 * CASE-SCENE-E2E-05: case-scoped registry of pseudonymous scene actors.
 *
 * An actor is identified by (sceneId, actorId); the same actorId in two scenes is two actors.
 * Cross-scene identity links exist only as explicit, source-cited reviewer decisions and are
 * never closed transitively. Visual placeholders and portraits do not establish identity.
 * This is not the courtroom story `ActorRegistry` (playback of authored characters).
 * Reviewer and authorization IDs are claims for the calling server owner to verify. Pure module.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';

export const CASE_SCENE_ACTOR_REGISTRY_SCHEMA_V1 = 'atlas.case-scene-actor-registry.v1' as const;

const sourceRevision = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const actorRef = z.object({
	sceneId: z.string().uuid(),
	actorId: z.string().regex(/^ACTOR-[A-Z0-9-]{1,48}$/)
}).strict();

/** Generic handles only, so a personal name cannot be stored as a label. */
const pseudonym = z.string().regex(
	/^Unidentified (person|actor|attendee|participant|witness|responder) [A-Z0-9]{1,4}$/,
	'Label must be a generic pseudonym such as "Unidentified person A"'
);

const actorSchema = actorRef.extend({
	label: pseudonym,
	placeholder: z.object({
		meshKey: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
		illustrative: z.literal(true),
		isEvidence: z.literal(false)
	}).strict(),
	portrait: z.object({
		evidenceId: z.string().uuid(),
		sourceRevision,
		authorizationId: z.string().uuid()
	}).strict().nullable().default(null)
}).strict();

const linkSchema = z.object({
	from: actorRef,
	to: actorRef,
	decision: z.enum(['LINKED', 'DISTINCT', 'WITHDRAWN']),
	/** Append-only order; the highest sequence per unordered actor pair wins. */
	sequence: z.number().int().positive(),
	reviewDecisionId: z.string().uuid(),
	reviewerId: z.number().int().positive(),
	rationale: z.string().min(1).max(1_000),
	citations: z.array(z.object({
		evidenceId: z.string().uuid(),
		sourceRevision,
		locator: z.string().min(1).max(200)
	}).strict()).min(1).max(32)
}).strict();

const inputSchema = z.object({
	caseId: z.string().uuid(),
	/** Evidence currently authorized for this case, with current revisions. Supplied by the server owner. */
	sources: z.array(z.object({ evidenceId: z.string().uuid(), sourceRevision }).strict()).max(1_000),
	actors: z.array(actorSchema).max(2_000),
	linkDecisions: z.array(linkSchema).max(5_000).default([])
}).strict();

export const caseSceneActorRegistryInputV1Schema = inputSchema;
export const caseScenePseudonymV1Schema = pseudonym;
export type CaseSceneActorRegistryInputV1 = z.input<typeof inputSchema>;
export type CaseSceneActorRefV1 = z.infer<typeof actorRef>;

export interface CaseSceneActorRegistryV1 {
	schema: typeof CASE_SCENE_ACTOR_REGISTRY_SCHEMA_V1;
	canonicalAuthority: false;
	caseId: string;
	actors: (z.infer<typeof actorSchema> & { key: string; identityEstablished: false; portraitState: 'NONE' | 'CURRENT' | 'STALE_OR_UNAUTHORIZED' })[];
	links: (z.infer<typeof linkSchema> & { state: 'CURRENT' | 'STALE_CITATION' })[];
	registrySha256: string;
}

export const caseSceneActorKeyV1 = (ref: CaseSceneActorRefV1) => `${ref.sceneId}/${ref.actorId}`;
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const pairKey = (a: CaseSceneActorRefV1, b: CaseSceneActorRefV1) => [caseSceneActorKeyV1(a), caseSceneActorKeyV1(b)].sort().join('|');

export function compileCaseSceneActorRegistryV1(input: CaseSceneActorRegistryInputV1): CaseSceneActorRegistryV1 {
	const parsed = inputSchema.parse(input);
	const sources = new Map(parsed.sources.map((source) => [source.evidenceId, source.sourceRevision]));
	if (sources.size !== parsed.sources.length) throw new Error('ACTOR_REGISTRY_DUPLICATE_SOURCE');

	const keys = new Set<string>();
	const actors = parsed.actors.map((actor) => {
		const key = caseSceneActorKeyV1(actor);
		if (keys.has(key)) throw new Error(`ACTOR_REGISTRY_DUPLICATE_ACTOR:${key}`);
		keys.add(key);
		const portraitState = !actor.portrait ? 'NONE' as const
			: sources.get(actor.portrait.evidenceId) === actor.portrait.sourceRevision ? 'CURRENT' as const
			: 'STALE_OR_UNAUTHORIZED' as const;
		return { ...actor, key, identityEstablished: false as const, portraitState };
	}).sort((a, b) => compareText(a.key, b.key));

	const latest = new Map<string, z.infer<typeof linkSchema>>();
	const sequences = new Set<string>();
	for (const link of parsed.linkDecisions) {
		if (!keys.has(caseSceneActorKeyV1(link.from)) || !keys.has(caseSceneActorKeyV1(link.to))) throw new Error('ACTOR_REGISTRY_LINK_UNKNOWN_ACTOR');
		if (link.from.sceneId === link.to.sceneId) throw new Error('ACTOR_REGISTRY_LINK_MUST_BE_CROSS_SCENE');
		for (const citation of link.citations) {
			// An unknown evidence ID is outside the case; a changed revision is only stale.
			if (!sources.has(citation.evidenceId)) throw new Error('ACTOR_REGISTRY_CITATION_NOT_AUTHORIZED');
		}
		const pair = pairKey(link.from, link.to);
		if (sequences.has(`${pair}#${link.sequence}`)) throw new Error('ACTOR_REGISTRY_DUPLICATE_SEQUENCE');
		sequences.add(`${pair}#${link.sequence}`);
		const current = latest.get(pair);
		if (!current || link.sequence > current.sequence) latest.set(pair, link);
	}
	const links = [...latest.entries()]
		.sort((a, b) => compareText(a[0], b[0]))
		.map(([, link]) => ({
			...link,
			state: link.citations.every((citation) => sources.get(citation.evidenceId) === citation.sourceRevision)
				? 'CURRENT' as const : 'STALE_CITATION' as const
		}));

	const body: Omit<CaseSceneActorRegistryV1, 'registrySha256'> = {
		schema: CASE_SCENE_ACTOR_REGISTRY_SCHEMA_V1,
		canonicalAuthority: false,
		caseId: parsed.caseId,
		actors,
		links
	};
	return { ...body, registrySha256: `sha256:${createHash('sha256').update(stableStringifySceneDocumentV1(body)).digest('hex')}` };
}

/** Direct, current LINKED decisions only. A=B and B=C never implies A=C. */
export function directCaseSceneActorLinksV1(registry: CaseSceneActorRegistryV1, ref: CaseSceneActorRefV1): CaseSceneActorRefV1[] {
	const key = caseSceneActorKeyV1(ref);
	return registry.links
		.filter((link) => link.decision === 'LINKED' && link.state === 'CURRENT')
		.flatMap((link) => caseSceneActorKeyV1(link.from) === key ? [link.to] : caseSceneActorKeyV1(link.to) === key ? [link.from] : [])
		.sort((a, b) => compareText(caseSceneActorKeyV1(a), caseSceneActorKeyV1(b)));
}

/** Returns the plan's actor IDs that have no registry entry for that scene. */
export function findUnregisteredPlanActorsV1(
	registry: CaseSceneActorRegistryV1,
	plan: { caseId: string; sceneId: string; actors: readonly { actorId: string }[] }
): string[] {
	if (plan.caseId !== registry.caseId) throw new Error('ACTOR_REGISTRY_CASE_MISMATCH');
	const keys = new Set(registry.actors.map((actor) => actor.key));
	return plan.actors.map((actor) => actor.actorId).filter((actorId) => !keys.has(caseSceneActorKeyV1({ sceneId: plan.sceneId, actorId }))).sort();
}
