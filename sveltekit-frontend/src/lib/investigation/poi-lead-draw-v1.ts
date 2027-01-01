/**
 * Seeded random draw of an investigative lead, weighted by Bayesian posterior over persons of interest.
 * Pure: no database, model or network. The result is a proposal about where to look, never a finding.
 *
 * posterior(h) ∝ prior(h) × Π LR(finding, h), where LR = P(finding | h did it) / P(finding | h did not).
 * "Unknown person" is always a hypothesis, so the listed people cannot absorb all the probability.
 * Only evidence findings move a score; names, profiles and threat levels are not inputs.
 */
import { z } from 'zod';

export const UNKNOWN_PERSON_V1 = 'UNKNOWN_PERSON';

const probability = z.number().min(0.001).max(0.999);

export const poiLeadRequestV1Schema = z.object({
	candidates: z.array(z.object({ poiId: z.string().min(1), cleared: z.boolean().default(false) }).strict()).min(1).max(500),
	findings: z.array(z.object({
		evidenceId: z.string().min(1),
		poiId: z.string().min(1),
		/** Both are the investigator's stated estimates. */
		pIfInvolved: probability,
		pIfNotInvolved: probability,
		/** Findings that share a source (one camera, one witness) count once. Defaults to the evidence ID. */
		dependencyGroup: z.string().min(1).optional()
	}).strict()).max(5000),
	/** Prior that the person responsible is not on the list. */
	unknownPrior: probability.default(0.5),
	seed: z.number().int().min(0).max(0xffffffff),
	/** How the listed share of the prior is split. Missing or all-zero means uniform. */
	priorWeights: z.record(z.string(), z.number().min(0)).optional()
}).strict().superRefine((r, ctx) => {
	const ids = new Set(r.candidates.map((c) => c.poiId));
	if (ids.size !== r.candidates.length || ids.has(UNKNOWN_PERSON_V1)) ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'Candidate IDs must be unique and not reserved' });
	if (r.findings.some((f) => !ids.has(f.poiId))) ctx.addIssue({ code: 'custom', path: ['findings'], message: 'Finding refers to a person who is not a candidate' });
});

export type PoiLeadRequestV1 = z.input<typeof poiLeadRequestV1Schema>;

/** mulberry32: small, repeatable, not for security. */
export function random(seed: number): number {
	let t = (seed + 0x6d2b79f5) >>> 0;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function drawPoiLeadV1(input: PoiLeadRequestV1) {
	const { candidates, findings, unknownPrior, seed, priorWeights } = poiLeadRequestV1Schema.parse(input);
	const eligible = candidates.filter((c) => !c.cleared).map((c) => c.poiId).sort();

	const used = eligible.map((poiId) => {
		// Strongest finding per dependency group; ties go to the smaller evidence ID.
		const groups = new Map<string, { evidenceId: string; logLr: number }>();
		for (const f of findings.filter((f) => f.poiId === poiId)) {
			const key = f.dependencyGroup ?? f.evidenceId;
			const logLr = Math.log(f.pIfInvolved / f.pIfNotInvolved);
			const held = groups.get(key);
			const stronger = !held || Math.abs(logLr) > Math.abs(held.logLr) || (Math.abs(logLr) === Math.abs(held.logLr) && f.evidenceId < held.evidenceId);
			if (stronger) groups.set(key, { evidenceId: f.evidenceId, logLr });
		}
		return [...groups.values()].sort((a, b) => Math.abs(b.logLr) - Math.abs(a.logLr) || a.evidenceId.localeCompare(b.evidenceId));
	});

	const weight = eligible.map((id) => priorWeights?.[id] ?? 0);
	const totalWeight = weight.reduce((a, b) => a + b, 0);
	const logPrior = weight.map((w) => Math.log((1 - unknownPrior) * (totalWeight > 0 ? Math.max(w / totalWeight, 1e-9) : 1 / eligible.length)));
	const scores = [...used.map((list, i) => logPrior[i]! + list.reduce((sum, f) => sum + f.logLr, 0)), Math.log(unknownPrior)];
	const normalize = (logs: number[]) => {
		const max = Math.max(...logs);
		const weights = logs.map((l) => Math.exp(l - max));
		const total = weights.reduce((a, b) => a + b, 0);
		return weights.map((w) => w / total);
	};
	const posterior = normalize(scores);

	const ranked = [...eligible, UNKNOWN_PERSON_V1].map((poiId, i) => {
		const strongest = used[i]?.[0];
		return {
			poiId,
			posterior: posterior[i]!,
			evidence: (used[i] ?? []).map((f) => ({ evidenceId: f.evidenceId, likelihoodRatio: Math.exp(f.logLr) })),
			/** Posterior if the single strongest finding turned out to be wrong. */
			withoutStrongest: strongest ? normalize(scores.map((s, j) => (j === i ? s - strongest.logLr : s)))[i]! : null
		};
	});

	let cumulative = 0;
	const roll = random(seed);
	const drawn = ranked.find((row) => (cumulative += row.posterior) > roll) ?? ranked[ranked.length - 1]!;

	return {
		schema: 'atlas.poi-lead-draw.v1' as const,
		authority: 'PROPOSAL_ONLY' as const,
		notice: 'Random investigative lead weighted by stated estimates. Not a finding of guilt or probable cause.',
		seed,
		drawn: drawn.poiId,
		ranked: ranked.sort((a, b) => b.posterior - a.posterior || a.poiId.localeCompare(b.poiId)),
		excludedCleared: candidates.filter((c) => c.cleared).map((c) => c.poiId)
	};
}
