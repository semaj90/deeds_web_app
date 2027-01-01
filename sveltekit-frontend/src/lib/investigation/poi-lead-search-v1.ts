/**
 * Ranks persons of interest after a PageRank pass: Taylor-series heat diffusion for the prior,
 * Monte Carlo over the stated likelihoods, and a PUCT tree search for which check to run next.
 * Pure and seeded. PageRank comes from the caller's existing graph owner. There is no learned network.
 *
 * Graph closeness is association, not evidence: it only shapes the prior, capped by `graphMix`.
 */
import { drawPoiLeadV1, random, UNKNOWN_PERSON_V1, type PoiLeadRequestV1 } from './poi-lead-draw-v1.js';

export type PoiCheckV1 = { checkId: string; poiId: string; pIfInvolved: number; pIfNotInvolved: number };
export type PoiLeadSearchRequestV1 = Omit<PoiLeadRequestV1, 'priorWeights'> & {
	/** Scores from the existing PageRank owner; used to shortlist candidates. */
	pagerank?: Record<string, number>;
	topK?: number;
	edges?: { a: string; b: string; weight?: number }[];
	/** Graph nodes for the scene or evidence that diffusion starts from. */
	seedNodes?: string[];
	graphMix?: number;
	checks?: PoiCheckV1[];
	trials?: number;
};

/** e^(-t(I - P)) s, by its Taylor series. P is the column-normalised, undirected adjacency. */
export function heatDiffusionV1(edges: NonNullable<PoiLeadSearchRequestV1['edges']>, seeds: string[], t = 2, terms = 20) {
	const next = new Map<string, [string, number][]>();
	const link = (a: string, b: string, w: number) => next.set(a, [...(next.get(a) ?? []), [b, w]]);
	for (const { a, b, weight = 1 } of edges) if (weight > 0) { link(a, b, weight); link(b, a, weight); }
	const starts = seeds.filter((id) => next.has(id));
	let term = new Map(starts.map((id) => [id, 1 / starts.length]));
	const sum = new Map(term);
	for (let k = 1; k <= terms; k++) {
		const step = new Map<string, number>();
		for (const [node, value] of term) {
			const out = next.get(node)!;
			const degree = out.reduce((total, [, w]) => total + w, 0);
			for (const [to, w] of out) step.set(to, (step.get(to) ?? 0) + (value * w * t) / (degree * k));
		}
		for (const [node, value] of step) sum.set(node, (sum.get(node) ?? 0) + value);
		term = step;
	}
	return new Map([...sum].map(([node, value]) => [node, value * Math.exp(-t)]));
}

const entropy = (p: number[]) => -p.reduce((sum, x) => sum + (x > 0 ? x * Math.log2(x) : 0), 0);

/**
 * PUCT search over sequences of checks. Reward is the drop in uncertainty, in bits. Later gains count
 * half, otherwise every order of the same checks scores alike and the first pick means nothing.
 */
function searchChecks(ids: string[], belief: number[], checks: PoiCheckV1[], seed: number, iterations = 1500, depth = 3) {
	type Stat = { visits: number; value: number };
	const tree = new Map<string, Stat[]>();
	let state = seed;
	const next = () => random((state = (state + 0x9e3779b9) >>> 0));
	function visit(p: number[], used: Set<number>, path: string, left: number): number {
		const open = checks.map((_, i) => i).filter((i) => !used.has(i));
		if (!left || !open.length) return 0;
		let stats = tree.get(path);
		if (!stats) tree.set(path, (stats = checks.map(() => ({ visits: 0, value: 0 }))));
		const total = open.reduce((n, i) => n + stats![i]!.visits, 0);
		const score = (i: number) => {
			const s = stats![i]!;
			const prior = (p[ids.indexOf(checks[i]!.poiId)] ?? 0) + 1 / checks.length;
			return (s.visits ? s.value / s.visits : 0) + (1.4 * prior * Math.sqrt(total + 1)) / (1 + s.visits);
		};
		const pick = open.reduce((best, i) => (score(i) > score(best) ? i : best), open[0]!);
		const check = checks[pick]!;
		const chance = ids.map((id) => (id === check.poiId ? check.pIfInvolved : check.pIfNotInvolved));
		const pYes = p.reduce((sum, x, i) => sum + x * chance[i]!, 0);
		const yes = next() < pYes;
		const after = p.map((x, i) => (x * (yes ? chance[i]! : 1 - chance[i]!)) / (yes ? pYes : 1 - pYes));
		const reward = entropy(p) - entropy(after) + 0.5 * visit(after, new Set([...used, pick]), `${path}/${pick}${yes ? 'y' : 'n'}`, left - 1);
		stats[pick]!.visits++;
		stats[pick]!.value += reward;
		return reward;
	}
	for (let i = 0; i < iterations; i++) visit(belief, new Set(), '', depth);
	return checks
		.map((c, i) => ({ checkId: c.checkId, poiId: c.poiId, visits: tree.get('')?.[i]?.visits ?? 0 }))
		.sort((a, b) => b.visits - a.visits || a.checkId.localeCompare(b.checkId));
}

export function searchPoiLeadsV1(input: PoiLeadSearchRequestV1) {
	const { pagerank, topK = 25, edges = [], seedNodes = [], graphMix = 0.3, checks = [], trials = 1000, ...base } = input;
	if (!(graphMix >= 0 && graphMix <= 0.5)) throw new Error('graphMix must be between 0 and 0.5');

	// Anyone with a finding stays in, whatever the graph says.
	const named = new Set(base.findings.map((f) => f.poiId));
	const top = new Set([...base.candidates].sort((a, b) => (pagerank?.[b.poiId] ?? 0) - (pagerank?.[a.poiId] ?? 0)).slice(0, topK).map((c) => c.poiId));
	const candidates = pagerank ? base.candidates.filter((c) => top.has(c.poiId) || named.has(c.poiId)) : base.candidates;

	const heat = heatDiffusionV1(edges, seedNodes);
	const totalHeat = candidates.reduce((sum, c) => sum + (heat.get(c.poiId) ?? 0), 0);
	const priorWeights = Object.fromEntries(candidates.map((c) => [
		c.poiId,
		totalHeat > 0 ? (1 - graphMix) / candidates.length + (graphMix * (heat.get(c.poiId) ?? 0)) / totalHeat : 1
	]));
	const request = { ...base, candidates, priorWeights };
	const result = drawPoiLeadV1(request);

	// Each trial shakes every likelihood ratio (log-normal, sd 0.5) to show how firm the ranking is.
	let state = base.seed;
	const uniform = () => Math.max(1e-12, random((state = (state + 0x9e3779b9) >>> 0)));
	const clamp = (x: number) => Math.min(0.999, Math.max(0.001, x));
	const samples = new Map(result.ranked.map((row) => [row.poiId, [] as number[]]));
	const leads = new Map(result.ranked.map((row) => [row.poiId, 0]));
	for (let i = 0; i < trials; i++) {
		const findings = base.findings.map((f) => ({
			...f, pIfInvolved: clamp(f.pIfInvolved * Math.exp(0.5 * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform())))
		}));
		const trial = drawPoiLeadV1({ ...request, findings }).ranked;
		leads.set(trial[0]!.poiId, leads.get(trial[0]!.poiId)! + 1);
		for (const row of trial) samples.get(row.poiId)!.push(row.posterior);
	}

	const ids = result.ranked.map((row) => row.poiId);
	return {
		...result,
		ranked: result.ranked.map((row) => {
			const sorted = samples.get(row.poiId)!.sort((a, b) => a - b);
			const at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))] ?? row.posterior;
			return {
				...row,
				interval: [at(0.05), at(0.95)] as const,
				topShare: trials ? leads.get(row.poiId)! / trials : null,
				graphOnly: row.poiId !== UNKNOWN_PERSON_V1 && row.evidence.length === 0
			};
		}),
		nextChecks: searchChecks(ids, result.ranked.map((row) => row.posterior), checks.filter((c) => ids.includes(c.poiId)), base.seed)
	};
}
