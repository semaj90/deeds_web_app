#!/usr/bin/env node
/**
 * Task existence score (0-100): how much of what an open OpenSpec task NAMES already
 * exists in the working tree. It is not proof of completion; the proof scorer is
 * audit-openspec-task-evidence-scores-v1.mjs. Proposal-only: no model, no database,
 * executes none of the prompts it writes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TASK_ROOTS = ['openspec/changes', 'legal/openspec/changes'];
const DEFAULT_OUT = '.tmp/atlas/task-existence-score-v1.json';
const WEIGHTS = { files: 45, symbols: 40, tests: 15 };
/** An existing file alone does not show the requested change was made. */
const FILES_ONLY_CAP = 60;
const PATH_RE = /\.(ts|mts|cts|mjs|js|svelte|py|go|rs|sql|json|ya?ml|md|cpp|cc|h|cu|proto|wgsl|ps1)$/i;
const CODE_RE = /\.(ts|mts|cts|mjs|js|svelte|py|go|rs|sql|cpp|cc|h|cu|proto|wgsl)$/i;
const TEST_RE = /(\.(spec|test)\.[a-z]+$)|((^|\/)test_[^/]*\.py$)|(_test\.go$)/i;
const SKIP_RE = /(^|\/)(node_modules|dist|build|archive|\.archive|deeds_labs|openspec|\.tmp)(\/|$)|backup|(^|\/)\.env|\.pem$|\.key$/i;
/** Names so common that finding them says nothing about one task. */
const COMMON = new Set(['source_revision', 'workspace_revision', 'packet_key', 'source_ref', 'feature_id', 'canonicalAuthority', 'writesPerformed']);

/** Tasks that say they are waiting, or that move or retire code, are not quick wins. */
const WAITING_RE = /\b(BLOCKED|NOT_PROVEN|awaiting|deferred|operator (approval|decision))\b/i;
const RELOCATE_RE = /\b(move|rename|remove|delete|retire|replace|archive|migrate)\b/i;
/** Claims that something is absent, and tasks that need a measurement, are not closed by name matches. */
const ABSENT_RE = /\b(does not (yet )?exist|is (missing|absent)|not (yet )?(implemented|created|wired))\b/i;
const EVIDENCE_RE = /^.{0,80}?\b(prove|benchmark|measure|evaluate|scan)\b/is;
/** A name found in more code files than this does not identify one task's work. */
export const GENERIC_FILE_LIMIT = 50;
const BAND_ORDER = ['VERIFY', 'FINISH', 'BUILD', 'WAITING', 'NAME_ANCHORS'];

export function bandFor(item) {
	if (item.score === null) return 'NAME_ANCHORS';
	if (WAITING_RE.test(item.text)) return 'WAITING';
	if (item.score < 35) return 'BUILD';
	// VERIFY needs a test that contains a named symbol, two or more named things found, and a short task
	// that does not relocate code, claim something is absent, or ask for a measurement.
	const quick = item.score >= 70 && item.symbolTested && item.found.length >= 2 && item.text.length <= 600
		&& ![RELOCATE_RE, ABSENT_RE, EVIDENCE_RE].some((re) => re.test(item.text));
	return quick ? 'VERIFY' : 'FINISH';
}

export function extractAnchors(text) {
	const paths = new Set();
	const routes = new Set();
	const symbols = new Set();
	// `file.ts::symbol` names both. After a test file the suffix is a test name, so only the file counts.
	const tokens = [...text.matchAll(/`([^`]+)`/g)].flatMap((match) => {
		const [head, ...rest] = match[1].split('::');
		return TEST_RE.test(head.trim()) ? [head] : [head, ...rest];
	});
	for (const raw of tokens) {
		const token = raw.trim().replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/, '');
		if (/\s/.test(token) || token.includes('*') || token.includes('…')) continue;
		const bare = token.replace(/(#L\d+(-L?\d+)?|:\d+(-\d+)?)$/, '').replace(/^\.\//, '');
		if (bare.startsWith('/') && !PATH_RE.test(bare)) {
			if (/^\/[\w[\]{}:./-]{2,}$/.test(bare)) routes.add(bare.split('?')[0]);
			continue;
		}
		if (PATH_RE.test(bare)) {
			if (!bare.startsWith('.tmp/')) paths.add(bare.replaceAll('\\', '/'));
			continue;
		}
		const name = bare.replace(/\(\)$/, '');
		const looksLikeCode = /^[A-Za-z_$][\w$]{4,}$/.test(name) && (/[a-z0-9][A-Z]/.test(name) || name.includes('_'));
		if (looksLikeCode && !/^[A-Z0-9_]+$/.test(name) && !COMMON.has(name)) symbols.add(name);
	}
	return { paths: [...paths], routes: [...routes], symbols: [...symbols] };
}

export function parseOpenTasks(markdown) {
	const lines = markdown.split(/\r?\n/);
	const tasks = [];
	for (let i = 0; i < lines.length; i += 1) {
		const open = lines[i].match(/^\s*- \[ \]\s+(.*)$/);
		if (!open) continue;
		let text = open[1];
		for (let j = i + 1; j < lines.length && /^\s+[^\s\-|#>`]/.test(lines[j]); j += 1) text += ` ${lines[j].trim()}`;
		tasks.push({ line: i + 1, text });
	}
	return tasks;
}

const routeKey = (route) => route.replace(/\/\([^/]+\)/g, '').replace(/\[[^\]]*\]|\{[^}]*\}|:[A-Za-z]+/g, '*').replace(/\/$/, '');

/** files: repo-relative paths. read(path) returns text or null. */
export function buildIndex(files, read, wantedSymbols) {
	const byName = new Map();
	const routeFiles = new Map();
	const symbols = new Map();
	const testStems = new Map();
	for (const file of files) {
		if (SKIP_RE.test(file)) continue;
		const name = basename(file);
		if (!byName.has(name)) byName.set(name, []);
		byName.get(name).push(file);
		const route = file.match(/src\/routes(\/.*)\/\+(server\.ts|page\.svelte)$/);
		if (route) routeFiles.set(routeKey(route[1]), file);
		const isTest = TEST_RE.test(file);
		if (isTest) {
			const stem = name.replace(/^test_/, '').replace(/(\.(spec|test))?\.[a-z]+$/i, '').replace(/_test$/, '');
			testStems.set(stem, file);
		}
		if (!CODE_RE.test(file) || !wantedSymbols.size) continue;
		const text = read(file);
		if (text === null) continue;
		for (const symbol of new Set(text.match(/[A-Za-z_$][\w$]{4,}/g))) {
			if (!wantedSymbols.has(symbol)) continue;
			let entry = symbols.get(symbol);
			if (!entry) symbols.set(symbol, (entry = { source: null, test: null, files: 0 }));
			entry.files += 1;
			if (isTest) entry.test ??= file;
			else entry.source ??= file;
		}
	}
	return { byName, routeFiles, symbols, testStems };
}

function findPath(index, wanted) {
	const candidates = index.byName.get(basename(wanted)) ?? [];
	return candidates.find((file) => file === wanted) ?? candidates.find((file) => file.endsWith(`/${wanted}`)) ?? null;
}

export function scoreTask(anchors, index) {
	const found = [];
	const missing = [];
	const tests = new Set();
	const symbolTests = new Set();
	const symbols = anchors.symbols.filter((s) => (index.symbols.get(s)?.files ?? 0) <= GENERIC_FILE_LIMIT);
	let fileHits = 0;
	let symbolHits = 0;
	const fileTotal = anchors.paths.length + anchors.routes.length;
	for (const [wanted, hit] of [
		...anchors.paths.map((p) => [p, findPath(index, p)]),
		...anchors.routes.map((r) => [r, index.routeFiles.get(routeKey(r)) ?? null]),
	]) {
		if (!hit) {
			missing.push(wanted);
			continue;
		}
		fileHits += 1;
		found.push(`${wanted} -> ${hit}`);
		const stem = basename(hit).replace(/(\.(spec|test))?\.[a-z]+$/i, '');
		const test = TEST_RE.test(hit) ? hit : index.testStems.get(stem);
		if (test && !stem.startsWith('+')) tests.add(test);
	}
	for (const symbol of symbols) {
		const entry = index.symbols.get(symbol);
		if (!entry?.source) {
			missing.push(symbol);
			continue;
		}
		symbolHits += 1;
		found.push(`${symbol} -> ${entry.source}`);
		if (entry.test) symbolTests.add(entry.test);
	}
	const total = fileTotal + symbols.length;
	if (!total) return { score: null, found, missing, tests: [], symbolTested: false };
	const allTests = [...new Set([...symbolTests, ...tests])];
	let earned = 0;
	let possible = WEIGHTS.tests;
	if (fileTotal) {
		earned += (WEIGHTS.files * fileHits) / fileTotal;
		possible += WEIGHTS.files;
	}
	if (symbols.length) {
		earned += (WEIGHTS.symbols * symbolHits) / symbols.length;
		possible += WEIGHTS.symbols;
	}
	if (allTests.length) earned += WEIGHTS.tests;
	let score = Math.round((earned * 100) / possible);
	if (!symbols.length) score = Math.min(score, FILES_ONLY_CAP);
	return { score, found, missing, tests: allTests.slice(0, 3), symbolTested: symbolTests.size > 0 };
}

export function testCommand(file) {
	if (file.endsWith('.py')) return `py -3.13 -m pytest ${file} -q`;
	if (file.endsWith('_test.go')) return `go test ./${dirname(file)}`;
	if (file.startsWith('sveltekit-frontend/')) return `cd sveltekit-frontend && npx vitest run "${file.slice('sveltekit-frontend/'.length)}"`;
	return file.endsWith('.mjs') ? `node --test ${file}` : `npx vitest run "${file}"`;
}

export function nextPrompt(item) {
	const head = `Task ${item.source}:${item.line}\n"${item.text.slice(0, 600)}"\n`;
	const list = (values) => values.slice(0, 6).join('; ') || 'none';
	const run = item.tests.length ? `Run: ${item.tests.map(testCommand).join(' && ')}\n` : 'No test was found for it; add one.\n';
	const close = 'Do not tick the box unless a passing check covers what the task asks for.';
	if (item.band === 'VERIFY') return `${head}The named code appears to exist. Check whether the task is already done.\nRead: ${list(item.found)}\n${run}${close}`;
	if (item.band === 'FINISH') return `${head}Partly there, or not yet shown to be done.\nExists: ${list(item.found)}\nNot found: ${list(item.missing)}\nAdd only what is missing, in the existing owner.\n${run}${close}`;
	if (item.band === 'WAITING') return `${head}The task says it is waiting or blocked. Name the blocker and who can clear it; change no code.`;
	if (item.band === 'BUILD') return `${head}Not found: ${list(item.missing)}\nSearch for an existing owner first; build only if there is none.\n${close}`;
	return `${head}This task names no file or symbol. Rewrite it to name the owner file and the check that proves it.`;
}

export function rank(items) {
	for (const item of items) item.band = bandFor(item);
	return items.sort((a, b) => BAND_ORDER.indexOf(a.band) - BAND_ORDER.indexOf(b.band) || (b.score ?? -1) - (a.score ?? -1)
		|| a.text.length - b.text.length || a.source.localeCompare(b.source) || a.line - b.line);
}

function main() {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const out = resolve(root, process.argv.find((value) => value.startsWith('--out='))?.slice(6) ?? DEFAULT_OUT);
	const tasks = [];
	for (const taskRoot of TASK_ROOTS) {
		if (!existsSync(resolve(root, taskRoot))) continue;
		for (const entry of readdirSync(resolve(root, taskRoot), { withFileTypes: true })) {
			const source = `${taskRoot}/${entry.name}/tasks.md`;
			if (!entry.isDirectory() || entry.name === 'archive' || !existsSync(resolve(root, source))) continue;
			for (const task of parseOpenTasks(readFileSync(resolve(root, source), 'utf8'))) {
				tasks.push({ ...task, source, change: entry.name, anchors: extractAnchors(task.text) });
			}
		}
	}
	const files = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 256 * 1024 * 1024 })
		.toString('utf8').split('\0').filter(Boolean);
	const read = (file) => {
		try {
			const path = resolve(root, file);
			return statSync(path).size > 600_000 ? null : readFileSync(path, 'utf8');
		} catch {
			return null;
		}
	};
	const index = buildIndex(files, read, new Set(tasks.flatMap((task) => task.anchors.symbols)));
	const items = rank(tasks.map(({ anchors, ...task }) => ({ ...task, ...scoreTask(anchors, index) })));
	for (const item of items) item.prompt = nextPrompt(item);
	const bands = Object.fromEntries(BAND_ORDER.map((band) => [band, 0]));
	for (const item of items) bands[item.band] += 1;
	const report = {
		schema: 'atlas.task-existence-score.v1',
		generatedAt: new Date().toISOString(),
		canonicalAuthority: false,
		taskCompletionAuthorized: false,
		meaning: 'Share of the files, routes, symbols and tests named by an open task that exist now. Not proof the task is done.',
		counts: { open: items.length, filesIndexed: files.length, ...bands },
		items,
	};
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(`${out}.partial`, `${JSON.stringify(report)}\n`, 'utf8');
	renameSync(`${out}.partial`, out);
	console.log(JSON.stringify({ out, ...report.counts }));
	for (const item of items.slice(0, 8)) console.log(item.score, item.band, `${item.change}:${item.line}`, item.text.slice(0, 90));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
