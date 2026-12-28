import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

/** Reads the report written by scripts/atlas/webgpu-code-spec-tuples-v1.mjs. Advisory only. */
const REPORT = '.tmp/atlas/webgpu-code-spec-tuples-v1.json';

const hash = (bytes: string | Buffer) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

export async function loadLoopReview(workspace = process.cwd()) {
	for (const root of [workspace, resolve(workspace, '..')]) {
		const dir = resolve(root, '.tmp/atlas/webgpu-task-loop-v1');
		try {
			const name = (await readdir(dir)).filter(n => /^[\w.-]+-\d{4}-\d\d-\d\dT[\dZ.-]+\.json$/.test(n))
				.sort((a,b) => a.slice(-29).localeCompare(b.slice(-29))).at(-1);
			if (!name) continue;
			const path = resolve(dir, name);
			if ((await stat(path)).size > 512_000) return null;
			const { replayChecksum, ...r } = JSON.parse(await readFile(path, 'utf8'));
			if (replayChecksum !== hash(JSON.stringify(r)) ||
				r.recipeRevision !== 'atlas.webgpu-task-loop.v1:ast+cst+obo|spec+source|max3') return null;
			const ctx = r.ace?.ContextBlob;
			const req = r.lastRequest;
			const last = r.rounds?.at(-1);
			const out = last?.call?.output;
			if (!ctx || !req || !out || r.canonicalAuthority !== false || r.taskCompletionAuthorized !== false ||
				r.databaseWrites !== 0 || r.decision !== 'RECOMMEND' || r.ace.sourceRef !== req.taskId ||
				[r.ace, req, out].some(item => item.authority !== 'PROPOSAL_ONLY') ||
				req.schema !== 'atlas.dspy-recommend-request.v2' || out.schema !== 'atlas.dspy-recommend-output.v2' ||
				req.contextManifestChecksum !== ctx.checksum || req.recipeRevision !== r.recipeRevision ||
				req.params.round !== String(r.roundCount) || r.task.textSha256 !== ctx.taskRevision ||
				r.spec.sourceSha256 !== ctx.specRevision || JSON.stringify(ctx.tuples) !== JSON.stringify(req.tuples) ||
				!Array.isArray(r.rounds) || r.rounds.some((step: any, i: number) =>
					step.round !== i + 1 || step.call.status !== 'ANSWERED' ||
					(r.execution === 'DSPY_HTTP' ? step.call.preflightModel !== 'ornith-1_5-9b-ad-q5_k-q4_k/hforf.gguf'
						: step.call.preflightModel !== undefined)) ||
				last.check.supported !== 100 || last.check.checked !== r.supported.checked ||
				!Array.isArray(last.check.unsupported) || last.check.unsupported.length ||
				!Array.isArray(out.targetCandidates) || !out.targetCandidates.includes(out.ownerFile) ||
				out.targetCandidates.some((target: string) => !req.allowedTargetCandidateIds.includes(target))) return null;
			if (r.schema !== 'atlas.webgpu-task-loop-receipt.v1' || r.ordering !== 'langgraph' ||
				!['DSPY_SCRIPTED_CPU','DSPY_HTTP'].includes(r.execution) || !ctx || r.roundCount !== r.rounds.length ||
				r.roundCount < 1 || r.roundCount > 3 || r.stop !== 'SUPPORTED' || r.supported.score !== 100 ||
				r.supported.unsupported.length || out?.decision !== 'RECOMMEND' || out.taskId !== req.taskId ||
				out.contextManifestChecksum !== ctx.checksum || ctx.checksum !== hash(JSON.stringify([r.task.text,req.excerpts,req.tuples])) ||
				ctx.taskRevision !== hash(r.task.text) || !/^openspec\/changes\/[a-z0-9-]+\/tasks\.md$/.test(r.task.source) ||
				req.taskId !== r.task.source + ':' + r.task.line || !r.task.text.startsWith(r.task.id + ' ') ||
				!Number.isFinite(r.exists.score) || r.exists.score < 0 || r.exists.score > 100 ||
				typeof out.recommendation !== 'string' || typeof out.nextValidationStep !== 'string') return null;
			const line = (await readFile(resolve(root,r.task.source),'utf8')).split(/\r?\n/)[r.task.line-1];
			if (line !== '- [ ] ' + r.task.text ||
				ctx.specRevision !== hash(await readFile(resolve(root,'.tmp/atlas/w3c-webgpu/webgpu.html'))) ||
				ctx.ontologyRevision !== hash(await readFile(resolve(root,'.okf/ontologies/atlas-domain-and-language-terms-v1.obo')))) return null;
			const owner = String(out.ownerFile);
			if (!/^sveltekit-frontend\/src\/(?:[\w()-]+\/)*[\w.-]+\.ts$/.test(owner)) return null;
			const bytes = await readFile(resolve(root, owner));
			const revision = hash(bytes);
			const span = req.tuples.find((t: any) => t.file === owner && t.sourceRevision === revision);
			const url = req.tuples.find((t: any) => t.subject === span?.object && t.predicate === 'documented_by' &&
				t.sourceRevision === ctx.specRevision)?.object;
			const refs = req.excerpts.map((e: any) => e.path + '#L' + e.startLine + '-L' + e.endLine);
			const excerpt = req.excerpts.find((e: any) => e.path === owner);
			const spec = req.excerpts.find((e: any) => e.path === url);
			if (!spec?.text || spec.sha256 !== hash(spec.text) ||
				!last.spec.some((s: any) => s.source_url === url && s.title_id === span?.sectionTitleId &&
					req.tuples.some((t: any) => t.predicate === 'documented_by' && t.object === url &&
						t.subject === span.object && t.sectionRevision === s.text_sha256)) ||
				JSON.stringify(last.excerpts) !== JSON.stringify(req.excerpts.map(({text, ...meta}: any) => ({...meta, chars:text.length})))) return null;
			if (!span || !excerpt || excerpt.sha256 !== revision ||
				JSON.stringify(refs) !== JSON.stringify(ctx.evidenceRefs) ||
				JSON.stringify(refs) !== JSON.stringify(req.allowedEvidenceRefs) ||
				!Number.isInteger(span.startByte) || !Number.isInteger(span.endByte) ||
				span.startByte < 0 || span.endByte <= span.startByte || span.endByte > bytes.length ||
				span.line !== bytes.subarray(0, span.startByte).toString().split('\n').length ||
				span.line < excerpt.startLine || span.line > excerpt.endLine ||
				!excerpt.text.includes(bytes.subarray(span.startByte, span.endByte).toString()) ||
				!bytes.toString().split(/\r?\n/).slice(excerpt.startLine - 1, excerpt.endLine).join('\n').startsWith(excerpt.text) ||
				!out.recommendation.trim() || !out.nextValidationStep.trim()) return null;
			if (!span || out.ownerFile !== owner || !/^https:\/\/www\.w3\.org\/TR\/webgpu\/#[-\w]+$/.test(url) ||
				!out.evidenceRefs.every((ref: string) => refs.includes(ref)) ||
				![owner,url].every(p => out.evidenceRefs.some((ref: string) => ref.startsWith(p+'#L')))) return null;
			const term = req.tuples.find((t: any) => t.predicate === 'domain_candidate' && t.object === 'ATLASDOM:gpu' &&
				t.ontologyRevision === ctx.ontologyRevision && t.candidateId && t.reviewed === false);
			return { task: String(r.task.id), oakLabel: term?.label ? String(term.label).slice(0,100) : null,
				rehearsal: r.execution === 'DSPY_SCRIPTED_CPU', rounds: Number(r.roundCount), exists: Number(r.exists.score),
				advice: String(out.recommendation).slice(0,800), validation: String(out.nextValidationStep).slice(0,500),
				url: String(url), owner, generatedAt: String(r.generatedAt) };
		} catch { continue; }
	}
	return null;
}

export type SpecLink = { heading: string; url: string };
export type SpecPanel = {
	status: 'AVAILABLE' | 'MISSING';
	generatedAt: string | null;
	documentDate: string | null;
	coverage: {
		specMembers: number;
		usedMembers: number;
		sections: number;
		sectionsTouched: number;
		filesWithTuples: number;
		tuples: number;
		spansVerified: number;
		untypedNameHits: number;
	};
	sections: Array<SpecLink & { uses: number; members: string[]; files: string[] }>;
	byFile: Record<string, SpecLink[]>;
};

export const EMPTY_SPEC: SpecPanel = {
	status: 'MISSING',
	generatedAt: null,
	documentDate: null,
	coverage: { specMembers: 0, usedMembers: 0, sections: 0, sectionsTouched: 0, filesWithTuples: 0, tuples: 0, spansVerified: 0, untypedNameHits: 0 },
	sections: [],
	byFile: {},
};

type ReportSection = { heading: string; url: string; uses: number; members: string[]; files: string[] };

export async function loadSpecAlignment(workspace = process.cwd()): Promise<SpecPanel> {
	for (const root of [workspace, resolve(workspace, '..')]) {
		try {
			const report = JSON.parse(await readFile(resolve(root, REPORT), 'utf8'));
			if (report.schema !== 'atlas.webgpu-code-spec-tuples.v1' || !Array.isArray(report.sections)) return EMPTY_SPEC;
			const sections = report.sections as ReportSection[];
			const byFile: Record<string, SpecLink[]> = {};
			// Sections arrive sorted by use count, so each file lists its most-used sections first.
			for (const { heading, url, files } of sections) {
				for (const file of files) (byFile[file] ??= []).push({ heading, url });
			}
			return {
				status: 'AVAILABLE',
				generatedAt: report.generatedAt,
				documentDate: report.spec?.documentDate ?? null,
				coverage: { ...EMPTY_SPEC.coverage, ...report.coverage },
				sections: sections.slice(0, 12).map(({ heading, url, uses, members, files }) => ({
					heading, url, uses, members: members.slice(0, 8), files: files.slice(0, 5),
				})),
				byFile,
			};
		} catch {
			// Not at this root; try the parent.
		}
	}
	return EMPTY_SPEC;
}

/** Spec sections for the files a task names. A generic name (+page.svelte, index.ts) needs its folder too. */
export function specLinksFor(text: string, byFile: SpecPanel['byFile'], limit = 3): SpecLink[] {
	const links = new Map<string, SpecLink>();
	for (const [file, sections] of Object.entries(byFile)) {
		const parts = file.split('/');
		const name = parts.at(-1)!;
		const needle = /^(\+|index\.)/.test(name) ? parts.slice(-2).join('/') : name;
		const at = text.indexOf(needle);
		if (at < 0 || (at > 0 && /[\w.-]/.test(text[at - 1]))) continue;
		for (const link of sections.slice(0, limit)) links.set(link.url, link);
	}
	return [...links.values()].slice(0, limit);
}
