#!/usr/bin/env node
/**
 * One bounded loop for one open task: exact task words -> spec sections and source excerpts ->
 * task-existence score (repo files only) -> DSPy proposal -> citation check -> receipt.
 * Proposal only. The model never sets or raises the score; `exists` comes from scoreTask and
 * `supported` from the citation check. No database writes, no service control.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bandFor, buildIndex, extractAnchors, parseOpenTasks, scoreTask, testCommand } from './task-existence-score-v1.mjs';
import { loadSpec, searchSections, sha256, wordHits } from './webgpu-spec-index-v1.mjs';

export const RECIPE = 'atlas.webgpu-task-loop.v1:exact-words|spec+source|max3';
export const MAX_ROUNDS = 3;
const ROUNDS = [
	{ specLimit: 3, fileLimit: 3, window: 6, specChars: 2500, extraWords: false },
	{ specLimit: 4, fileLimit: 4, window: 15, specChars: 2800, extraWords: true },
	{ specLimit: 4, fileLimit: 4, window: 30, specChars: 2800, extraWords: true, tests: true },
];
const MAX_EXCERPTS = 8;
const MAX_CHARS = 24_000;

/** Words copied from the task. `exact` comes from backticks; `extra` is prose used only to widen. */
export function taskWords(text) {
	const quoted = [...text.matchAll(/`([^`]+)`/g)].flatMap((m) => m[1].split(/::|[\s/().]+|\.(?=[a-z])/));
	const exact = [...new Set(quoted.filter((w) => /^[A-Za-z_][\w-]{4,}$/.test(w) && (/[a-z0-9][A-Z]/.test(w) || /[_-]/.test(w))))];
	const prose = text.replace(/`[^`]*`/g, ' ').match(/\b(VRAM|WebGPU|adapter|buffer|binding|limits?|memory)\b/g) ?? [];
	return { exact, extra: [...new Set(prose)].filter((w) => !exact.includes(w)) };
}

/** Basenames written in backticks, including the `file.ts::symbol` form the scorer does not anchor. */
export const namedFiles = (text) => [...new Set([...text.matchAll(/`([^`:]+\.(?:ts|mts|js|mjs|svelte|py))(?:::[^`]*)?`/g)].map((m) => basename(m[1])))];

/** The densest window of matching lines in one file, or null. */
export function fileExcerpt(path, content, words, radius, maxChars = 3500) {
	const lines = content.split(/\r?\n/);
	const hitsPerLine = lines.map((line) => Object.keys(wordHits(line, words)));
	let best = null;
	for (let i = 0; i < lines.length; i += 1) {
		if (!hitsPerLine[i].length) continue;
		const from = Math.max(0, i - radius);
		const distinct = new Set(hitsPerLine.slice(from, i + radius + 1).flat()).size;
		if (!best || distinct > best.distinct) best = { distinct, from, to: Math.min(lines.length, i + radius + 1) };
	}
	if (!best) return null;
	while (best.to - best.from > 1 && lines.slice(best.from, best.to).join('\n').length > maxChars) best.to -= 1;
	const text = lines.slice(best.from, best.to).join('\n').slice(0, maxChars);
	return { path, sha256: sha256(content), startLine: best.from + 1, endLine: best.to, text };
}

export const refOf = (excerpt) => `${excerpt.path}#L${excerpt.startLine}-L${excerpt.endLine}`;

/**
 * Share of the answer's citations that exist in what was supplied: evidence refs, target files,
 * owner file and identifiers written in the advice. It does not show an excerpt entails the claim.
 * Returns supported: null when there is no answer to check.
 */
export function checkCitations(output, excerpts, targets, taskText) {
	if (!output || output.decision !== 'RECOMMEND') return { supported: null, checked: 0, unsupported: [] };
	const refs = new Set(excerpts.map(refOf));
	const evidenceRefs = Array.isArray(output.evidenceRefs) ? output.evidenceRefs : [];
	const targetList = Array.isArray(output.targetCandidates) ? output.targetCandidates : [];
	const dedupTargets = [...new Set([...targetList, output.ownerFile].filter(Boolean))];
	const corpus = `${taskText}\n${excerpts.map((e) => `${e.path}\n${e.text}`).join('\n')}`;
	const claims = [
		...evidenceRefs.map((value) => [value, refs.has(value)]),
		...dedupTargets.map((value) => [value, targets.includes(value)]),
	];
	const prose = `${output.recommendation ?? ''} ${output.nextValidationStep ?? ''}`;
	const names = new Set(prose.match(/\b[A-Za-z_][\w]*(?:[a-z0-9][A-Z]|_)[\w]*\b/g) ?? []);
	for (const name of names) claims.push([name, Object.keys(wordHits(corpus, [name])).length > 0]);
	const unsupported = claims.filter(([, ok]) => !ok).map(([value]) => value);
	const cited = evidenceRefs.length > 0;
	const supported = !claims.length || !cited ? 0 : Math.round(((claims.length - unsupported.length) * 100) / claims.length);
	return { supported, checked: claims.length, unsupported };
}

export function gatherExcerpts({ round, task, sections, sourceFiles, testFiles, read }) {
	const plan = ROUNDS[round - 1];
	const words = taskWords(task.text);
	const search = plan.extraWords ? [...words.exact, ...words.extra] : words.exact;
	const spec = searchSections(sections, search, { limit: plan.specLimit });
	const candidates = [...new Set([...(plan.tests ? testFiles : []), ...sourceFiles])];
	const source = candidates
		.map((path) => {
			const content = read(path);
			return content === null ? null : fileExcerpt(path, content, search, plan.window);
		})
		.filter(Boolean)
		.slice(0, plan.fileLimit);
	const fromSpec = spec.ranked.map(({ section }) => {
		const text = section.text.slice(0, plan.specChars);
		return { path: section.source_url, sha256: sha256(text), startLine: 1, endLine: 1, text };
	});
	let used = 0;
	const excerpts = [...source, ...fromSpec].slice(0, MAX_EXCERPTS).filter((e) => (used + e.text.length <= MAX_CHARS ? (used += e.text.length) : false));
	const keptPaths = new Set(excerpts.map((e) => e.path));
	return {
		words: search,
		excerpts,
		targets: source.map((e) => e.path).filter((path) => keptPaths.has(path)),
		spec: spec.ranked.map(({ section, hits }) => ({ title_id: section.title_id, heading: section.heading, source_url: section.source_url, text_sha256: section.text_sha256, hits })),
		lookup: spec.lookup,
	};
}

export function buildRequest({ task, found, round, blockers, commands, gathered }) {
	const refs = gathered.excerpts.map(refOf);
	const list = (values) => values.join('; ') || 'none';
	return {
		schema: 'atlas.dspy-recommend-request.v2',
		authority: 'PROPOSAL_ONLY',
		contextManifestChecksum: sha256(JSON.stringify(gathered.excerpts)),
		taskId: `${task.source}:${task.line}`,
		query: task.text.slice(0, 500),
		taskContext: `${task.text}\nNamed things that resolved to files: ${list(found)}`,
		params: { round: String(round), change: task.change, line: String(task.line) },
		keywords: gathered.words.slice(0, 64),
		tuples: [],
		excerpts: gathered.excerpts,
		allowedTargetCandidateIds: gathered.targets,
		allowedEvidenceRefs: refs,
		recipeRevision: RECIPE,
		acceptanceCommandCandidates: commands,
		blockers,
	};
}

/** The model is called only when llama-server reports idle slots. */
export async function dspyRecommend(request, { fetchImpl = fetch, slotsUrl = 'http://127.0.0.1:8090/slots', url = 'http://127.0.0.1:8122/v1/recommend' } = {}) {
	try {
		const response = await fetchImpl(slotsUrl, { signal: AbortSignal.timeout(5000) });
		const slots = response.ok ? await response.json() : null;
		if (!Array.isArray(slots) || !slots.length) return { status: 'MODEL_UNAVAILABLE', detail: `slots HTTP ${response.status}` };
		if (slots.some((slot) => slot.is_processing !== false)) return { status: 'MODEL_BUSY', detail: 'a slot is processing or does not report idle' };
	} catch (error) {
		return { status: 'MODEL_UNAVAILABLE', detail: `slots probe failed: ${error.cause?.code ?? error.message}` };
	}
	try {
		const response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(180_000) });
		const body = await response.json().catch(() => null);
		if (!response.ok || !body) return { status: 'WORKER_ERROR', detail: `HTTP ${response.status} ${body === null ? 'empty/non-JSON body' : JSON.stringify(body).slice(0, 300)}` };
		return { status: 'ANSWERED', output: body.output ?? body.result ?? body };
	} catch (error) {
		return { status: 'WORKER_ERROR', detail: error.message };
	}
}

/** Step ordering: LangGraph when a StateGraph is supplied, otherwise the same steps in a plain loop. */
export async function runRounds(step, graphLib = null) {
	const done = (rounds) => {
		const last = rounds.at(-1);
		if (last.call.status !== 'ANSWERED') return last.call.status;
		if (last.check.supported === 100) return 'SUPPORTED';
		return rounds.length >= MAX_ROUNDS ? 'EXHAUSTED' : null;
	};
	if (!graphLib) {
		const rounds = [];
		while (!rounds.length || !done(rounds)) rounds.push(await step(rounds.length + 1));
		return { rounds, stop: done(rounds), ordering: 'plain-loop' };
	}
	const { Annotation, StateGraph, START, END } = graphLib;
	const State = Annotation.Root({ rounds: Annotation({ reducer: (a, b) => a.concat(b), default: () => [] }) });
	const graph = new StateGraph(State)
		.addNode('round', async (state) => ({ rounds: [await step(state.rounds.length + 1)] }))
		.addEdge(START, 'round')
		.addConditionalEdges('round', (state) => (done(state.rounds) ? END : 'round'))
		.compile();
	const { rounds } = await graph.invoke({ rounds: [] }, { recursionLimit: MAX_ROUNDS + 2 });
	return { rounds, stop: done(rounds), ordering: 'langgraph' };
}

export async function runTask({ task, index, sections, read, recommend = dspyRecommend, graphLib = null }) {
	const anchors = extractAnchors(task.text);
	const score = scoreTask(anchors, index);
	const band = bandFor({ ...score, text: task.text });
	const named = namedFiles(task.text).flatMap((name) => index.byName.get(name) ?? []);
	const resolved = score.found.map((entry) => entry.split(' -> ')[1]);
	const sourceFiles = [...new Set([...named, ...resolved])];
	const testStems = named.map((file) => index.testStems.get(basename(file).replace(/\.[a-z]+$/i, '')));
	const testFiles = [...new Set([...testStems, ...score.tests].filter(Boolean))];
	const commands = testFiles.map(testCommand).slice(0, 8);
	const blockers = band === 'WAITING' ? ['the task text states it is waiting or blocked'] : [];
	const step = async (round) => {
		const gathered = gatherExcerpts({ round, task, sections, sourceFiles, testFiles, read });
		const request = buildRequest({ task, found: score.found, round, blockers, commands, gathered });
		const call = gathered.targets.length ? await recommend(request) : { status: 'NO_SOURCE_EXCERPT' };
		const check = checkCitations(call.output, gathered.excerpts, gathered.targets, task.text);
		return {
			round,
			words: gathered.words,
			spec: gathered.spec,
			lookupTables: gathered.lookup,
			excerpts: gathered.excerpts.map(({ text, ...meta }) => ({ ...meta, chars: text.length })),
			request,
			call,
			check,
		};
	};
	const { rounds, stop, ordering } = await runRounds(step, graphLib);
	const last = rounds.at(-1);
	return {
		exists: { score: score.score, band, found: score.found, missing: score.missing, tests: score.tests, by: 'task-existence-score-v1.scoreTask' },
		supported: { score: last.check.supported, checked: last.check.checked, unsupported: last.check.unsupported, by: 'citation membership check' },
		decision: last.call.output?.decision ?? 'NOT_EVALUATED',
		stop,
		ordering,
		roundCount: rounds.length,
		sourceFiles,
		testFiles,
		// Only the final request is kept in full, so the receipt can be replayed without storing three copies.
		rounds: rounds.map(({ request, ...round }) => round),
		lastRequest: last.request,
	};
}

async function main() {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
	const source = arg('source', 'openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md');
	const id = arg('id', 'MODEL-ALIGN-AUDIT-02');
	const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const idRe = new RegExp(`^${escapedId}(?:\\s|:|$)`);
	const open = parseOpenTasks(readFileSync(resolve(root, source), 'utf8')).find((t) => idRe.test(t.text));
	if (!open) throw new Error(`no open task starting with ${id} in ${source}`);
	const task = { ...open, source, change: basename(dirname(source)) };
	const files = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 256 * 1024 * 1024 })
		.toString('utf8').split('\0').filter(Boolean)
		// This loop's own fixtures must not count as evidence for a task.
		.filter((file) => !/^scripts\/atlas\/webgpu-(task-loop|spec-index)-v1\./.test(file));
	const read = (file) => {
		if (/(^|\/)\.env|\.(pem|key)$|(^|\/)\.?secrets?(\/|\.|$)/i.test(file)) return null;
		try {
			const path = resolve(root, file);
			return statSync(path).size > 600_000 ? null : readFileSync(path, 'utf8');
		} catch {
			return null;
		}
	};
	const index = buildIndex(files, read, new Set(extractAnchors(task.text).symbols));
	const sections = loadSpec(root, arg('html', '.tmp/atlas/w3c-webgpu/webgpu.html'));
	// Task text must not leave the machine through tracing.
	process.env.LANGCHAIN_TRACING_V2 = 'false';
	process.env.LANGSMITH_TRACING = 'false';
	const graphLib = await import('@langchain/langgraph').catch(() => null);
	const result = await runTask({ task, index, sections, read, graphLib });
	const generatedAt = new Date().toISOString();
	const receipt = {
		schema: 'atlas.webgpu-task-loop-receipt.v1',
		generatedAt,
		recipeRevision: RECIPE,
		canonicalAuthority: false,
		taskCompletionAuthorized: false,
		databaseWrites: 0,
		task: { id, source: task.source, line: task.line, text: task.text, textSha256: sha256(task.text) },
		spec: { sections: sections.length, sourceSha256: sections[0]?.source_sha256, documentDate: sections[0]?.document_date, fetchedAt: sections[0]?.fetched_at },
		...result,
	};
	const out = resolve(root, `.tmp/atlas/webgpu-task-loop-v1/${id}-${generatedAt.replace(/[:.]/g, '-')}.json`);
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(`${out}.partial`, `${JSON.stringify(receipt, null, 1)}\n`, 'utf8');
	renameSync(`${out}.partial`, out);
	console.log(JSON.stringify({ out, rounds: result.roundCount, stop: result.stop, ordering: result.ordering, exists: result.exists.score, supported: result.supported.score, decision: result.decision, call: result.rounds.at(-1).call.detail ?? null }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
