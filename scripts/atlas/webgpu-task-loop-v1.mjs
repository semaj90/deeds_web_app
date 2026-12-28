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
import { createRequire } from 'node:module';
import { bandFor, buildIndex, extractAnchors, parseOpenTasks, scoreTask, testCommand } from './task-existence-score-v1.mjs';
import { loadSpec, searchSections, sha256, wordHits } from './webgpu-spec-index-v1.mjs';

export const RECIPE = 'atlas.webgpu-task-loop.v1:ast+cst+obo|spec+source|max3';

export function structuralEvidence(root, files, sections, read) {
	const report = JSON.parse(readFileSync(resolve(root, '.tmp/atlas/webgpu-code-spec-tuples-v1.json'), 'utf8'));
	if (report.schema !== 'atlas.webgpu-code-spec-tuples.v1' || report.spec.sourceSha256 !== sections[0]?.source_sha256)
		throw new Error('STALE_WEBGPU_SPEC');
	const obo = readFileSync(resolve(root, '.okf/ontologies/atlas-domain-and-language-terms-v1.obo'), 'utf8');
	if (!/^id: ATLASDOM:gpu\r?$/m.test(obo)) throw new Error('MISSING_GPU_TERM');
	const parser = createRequire(resolve(root, 'sveltekit-frontend/package.json'))('@ast-grep/napi');
	const spans = [];
	for (const file of files.slice(0, 4)) {
		if (!file.endsWith('.ts')) continue;
		const text = read(file);
		if (!text) continue;
		const revision = sha256(text);
		const nodes = parser.parse('TypeScript', text).root().findAll({ rule: { kind: 'member_expression' } });
		const offsets = new Map(nodes.map(n => [Buffer.byteLength(text.slice(0, n.range().start.index)), n]));
		for (const t of report.tuples) {
			if (t.file !== file || t.sourceRevision !== revision || t.isTest) continue;
			const node = offsets.get(t.startByte);
			if (!node || t.endByte !== t.startByte + Buffer.byteLength(node.text()) ||
				!node.text().endsWith('.' + t.object.split('.').at(-1))) continue;
			const section = sections.find(s => s.title_id === t.sectionTitleId && s.role === 'ranked');
			if (!section || !section.text.includes(t.object.split('.').at(-1))) continue;
			spans.push({ ...t, line: node.range().start.line + 1, kind: node.kind(), section });
			if (spans.length === 8) break;
		}
		if (spans.length >= 8) break;
	}
	return { spans, ontologyRevision: sha256(obo), specRevision: report.spec.sourceSha256 };
}
export const MAX_ROUNDS = 3;

export async function gpuCandidate(revision, fetchImpl = fetch) {
	const url = new URL('/ontology/oaklib/candidates', process.env.ATLAS_NLP_URL || 'http://127.0.0.1:8095');
	const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ external_ids: ['ATLASDOM:gpu'], sourceProfile: 'configured' }), signal: AbortSignal.timeout(8000) });
	const body = res.ok && await res.json();
	const term = body?.candidates?.concepts?.find(t => t.externalId === 'ATLASDOM:gpu');
	if (body.status !== 'PROPOSAL_ONLY' || body.ontologyRevision !== revision || body.canonicalAuthority !== false ||
		term?.ontologyRevision !== revision || !term?.label || !term.candidateId) throw Error('OAK_TERM_UNVERIFIED');
	return { candidateId: term.candidateId, label: term.label, producerRevision: body.producerRevision };
}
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

export function gatherExcerpts({ round, task, sections, sourceFiles, testFiles, read, evidence }) {
	const plan = ROUNDS[round - 1];
	const words = taskWords(task.text);
	const search = plan.extraWords ? [...words.exact, ...words.extra] : words.exact;
	const spec = searchSections(sections, search, { limit: plan.specLimit });
	const spans = evidence?.spans ?? [];
	for (const { section } of spans.slice(0, 2)) {
		if (!spec.ranked.some(r => r.section === section)) spec.ranked.unshift({ section, hits: {} });
	}
	const candidates = [...new Set([...spans.map(t => t.file), ...(plan.tests ? testFiles : []), ...sourceFiles])];
	const source = candidates
		.map((path) => {
			const content = read(path);
			const span = spans.find(t => t.file === path);
			if (content == null) return null;
			if (!span) return fileExcerpt(path, content, search, plan.window);
			const lines = content.split(/\r?\n/);
			const startLine = Math.max(1, span.line - plan.window);
			const endLine = Math.min(lines.length, span.line + plan.window);
			const text = lines.slice(startLine - 1, endLine).join('\n');
			return text.length > 3500 ? null : { path, sha256: span.sourceRevision, startLine, endLine, text };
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
	const tuples = spans.filter(t => keptPaths.has(t.section.source_url) &&
		excerpts.some(e => e.path === t.file && e.sha256 === t.sourceRevision && e.startLine <= t.line && e.endLine >= t.line &&
			e.text.includes(t.object.split('.').at(-1)))).flatMap(({section, ...t}) => [
			{ ...t, reviewed: false },
			{ subject: t.object, predicate: 'documented_by', object: section.source_url, reviewed: false,
				sourceRevision: section.source_sha256, sectionRevision: section.text_sha256 },
			{ subject: section.title_id, predicate: 'domain_candidate', object: 'ATLASDOM:gpu', reviewed: false,
				ontologyRevision: evidence.ontologyRevision, ...evidence.oak }
		]);
	return {
		tuples,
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
		contextManifestChecksum: sha256(JSON.stringify([task.text, gathered.excerpts, gathered.tuples])),
		taskId: `${task.source}:${task.line}`,
		query: task.text.slice(0, 500),
		taskContext: `${task.text}\nNamed things that resolved to files: ${list(found)}` +
			(round > 1 ? '\nPrevious answer lacked support. Cite both the exact owner and linked WebGPU section using allowed evidence IDs.' : ''),
		params: { round: String(round), change: task.change, line: String(task.line) },
		keywords: gathered.words.slice(0, 64),
		tuples: gathered.tuples ?? [],
		excerpts: gathered.excerpts,
		allowedTargetCandidateIds: gathered.targets,
		allowedEvidenceRefs: refs,
		recipeRevision: RECIPE,
		acceptanceCommandCandidates: commands,
		blockers: [...blockers],
	};
}

/** The model is called only when llama-server reports idle slots. */
export async function dspyRecommend(request, { fetchImpl = fetch, slotsUrl = 'http://127.0.0.1:8090/slots', url = 'http://127.0.0.1:8122/v1/recommend' } = {}) {
	try {
		const response = await fetchImpl(slotsUrl, { signal: AbortSignal.timeout(5000) });
		const slots = response.ok ? await response.json() : null;
		if (!Array.isArray(slots) || !slots.length) return { status: 'MODEL_UNAVAILABLE', detail: `slots HTTP ${response.status}` };
		if (slots.some((slot) => slot.is_processing !== false)) return { status: 'MODEL_BUSY', detail: 'a slot is processing or does not report idle' };
		const props = await fetchImpl(new URL('/props', slotsUrl).href, { signal: AbortSignal.timeout(5000) });
		const model = props.ok ? await props.json() : null;
		const path = String(model?.model_path ?? '').replaceAll('\\', '/');
		if (!path.endsWith('/ornith-1_5-9b-ad-q5_k-q4_k/hforf.gguf')) {
			return { status: 'MODEL_UNAVAILABLE', detail: 'Ornith GGUF path unverified' };
		}
	} catch (error) {
		return { status: 'MODEL_UNAVAILABLE', detail: `model preflight failed: ${error.cause?.code ?? error.message}` };
	}
	try {
		const response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(180_000) });
		const body = await response.json().catch(() => null);
		if (!response.ok || !body) return { status: 'WORKER_ERROR', detail: `HTTP ${response.status} ${body === null ? 'empty/non-JSON body' : JSON.stringify(body).slice(0, 300)}` };
		return { status: 'ANSWERED', preflightModel: 'ornith-1_5-9b-ad-q5_k-q4_k/hforf.gguf', output: body.output ?? body.result ?? body };
	} catch (error) {
		return { status: 'WORKER_ERROR', detail: error.message };
	}
}

/** Step ordering: LangGraph when a StateGraph is supplied, otherwise the same steps in a plain loop. */
export async function runRounds(step, graphLib = null) {
	const done = (rounds) => {
		const last = rounds.at(-1);
		if (last.call.status !== 'ANSWERED') return last.call.status;
		if (last.check.supported === 100 && !last.check.unsupported.length) return 'SUPPORTED';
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

export async function runTask({ task, index, sections, read, recommend = dspyRecommend, graphLib = null, evidenceRoot }) {
	const anchors = extractAnchors(task.text);
	const score = scoreTask(anchors, index);
	const band = bandFor({ ...score, text: task.text });
	const named = namedFiles(task.text).flatMap((name) => index.byName.get(name) ?? []);
	const resolved = score.found.map((entry) => entry.split(' -> ')[1]);
	const sourceFiles = [...new Set([...named, ...resolved])];
	const evidence = evidenceRoot && structuralEvidence(evidenceRoot, named.length ? named : sourceFiles, sections, read);
	if (evidence) evidence.oak = await gpuCandidate(evidence.ontologyRevision);
	const testStems = named.map((file) => index.testStems.get(basename(file).replace(/\.[a-z]+$/i, '')));
	const testFiles = [...new Set([...testStems, ...score.tests].filter(Boolean))];
	const commands = testFiles.map(testCommand).slice(0, 8);
	const blockers = band === 'WAITING' ? ['the task text states it is waiting or blocked'] : [];
	const step = async (round) => {
		const gathered = gatherExcerpts({ round, task, sections, sourceFiles, testFiles, read, evidence });
		const request = buildRequest({ task, found: score.found, round, blockers, commands, gathered });
		const call = evidence && !request.tuples.length ? { status: 'NO_STRUCTURAL_BINDING' } :
			gathered.targets.length ? await recommend(request) : { status: 'NO_SOURCE_EXCERPT' };
		const check = checkCitations(call.output, gathered.excerpts, gathered.targets, task.text);
		if (evidence && call.output?.decision === 'RECOMMEND') {
			const out = call.output;
			const cited = gathered.excerpts.filter(e => out.evidenceRefs?.includes(refOf(e)));
			if (out.contextManifestChecksum !== request.contextManifestChecksum || out.taskId !== request.taskId ||
				!out.recommendation?.trim() || !out.nextValidationStep?.trim() ||
				!request.tuples.some(t => t.file === out.ownerFile && out.targetCandidates?.includes(t.file) &&
					cited.some(e => e.path === t.file && sha256(read(t.file) ?? '') === e.sha256) &&
					cited.some(e => e.path === sections.find(s => s.title_id === t.sectionTitleId)?.source_url))) {
				check.unsupported.push('MISSING_BOUND_SOURCE_AND_SPEC');
				check.supported = 0;
			}
		}
		return {
			round,
			words: gathered.words,
			spec: gathered.spec,
			lookupTables: gathered.lookup,
			excerpts: gathered.excerpts.map(({ text, ...meta }) => ({ ...meta, chars: text.length })),
			request: { ...request, blockers: [...request.blockers] },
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
		ace: evidence ? { authority: 'PROPOSAL_ONLY', sourceRef: last.request.taskId, ConceptID: 'ATLASDOM:gpu',
			ConfidenceScore: null, ContextBlob: { checksum: last.request.contextManifestChecksum,
				evidenceRefs: last.request.allowedEvidenceRefs, tuples: last.request.tuples, specRevision: evidence.specRevision,
				ontologyRevision: evidence.ontologyRevision, taskRevision: sha256(task.text) } } : undefined,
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
	const graphLib = await import('@langchain/langgraph');
	const rehearsal = process.argv.includes('--cpu-rehearsal');
	const recommend = rehearsal ? request => ({
		status: 'ANSWERED',
		output: JSON.parse(execFileSync('py', ['-3.13', 'scripts/atlas/webgpu_dspy_rehearsal_v1.py'], {
			cwd: root, input: JSON.stringify(request), encoding: 'utf8', timeout: 60000,
			env: { ...process.env, CUDA_VISIBLE_DEVICES: '', PYTHONUTF8: '1' }
		}))
	}) : dspyRecommend;
	const result = await runTask({ task, index, sections, read, graphLib, evidenceRoot: root, recommend });
	const generatedAt = new Date().toISOString();
	const receipt = {
		schema: 'atlas.webgpu-task-loop-receipt.v1',
		generatedAt,
		execution: rehearsal ? 'DSPY_SCRIPTED_CPU' : 'DSPY_HTTP',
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
	// Detect replay drift across all rounds. This checksum grants no cache authority.
	const replayChecksum = sha256(JSON.stringify(receipt));
	writeFileSync(`${out}.partial`, `${JSON.stringify({ ...receipt, replayChecksum }, null, 1)}\n`, 'utf8');
	renameSync(`${out}.partial`, out);
	console.log(JSON.stringify({ out, rounds: result.roundCount, stop: result.stop, ordering: result.ordering, exists: result.exists.score, supported: result.supported.score, decision: result.decision, call: result.rounds.at(-1).call.detail ?? null }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
