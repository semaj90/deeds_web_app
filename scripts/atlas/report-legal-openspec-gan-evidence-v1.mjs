#!/usr/bin/env node
/**
 * Read-only GAN evidence report over legal/openspec/changes/<change>/tasks.md.
 *
 * For every checkbox task ([ ], [x], [~]) it emits the change id, task id, line, box state, cited evidence
 * (test/spec paths, docs/reports paths, receipt words, sha256 values, PASS tokens), whether each cited path
 * exists on disk, matching PostgreSQL rows, a rating, and the four ladder checks CREATED / WIRED / PROVEN / DONE.
 *
 * The two violations enforced by scripts/atlas/gan-validation-hook.mjs are recomputed here with the same regexes.
 * That hook exports nothing and runs main() on import, so its logic is copied, not imported.
 *
 * PostgreSQL is queried read-only through `docker exec` with an argument array (no shell). The SQL is sent on
 * stdin, and every session begins with SET default_transaction_read_only = on. The script never writes.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockHash, taskBlock, sha256 } from './lib/wfu-metadata.mjs';
import { parseTasksMarkdown } from './audit-openspec-evidence-fabric-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHANGES_DIR = path.join(ROOT, 'legal', 'openspec', 'changes');
const OUT_DIR = path.join(ROOT, '.tmp', 'review', 'legal-gan-report');
const JSON_OUT = path.join(OUT_DIR, 'legal-gan-evidence-report-v1.json');
const MD_OUT = path.join(OUT_DIR, 'legal-gan-evidence-summary-v1.md');
const CONTAINER = 'legal-ai-postgres';
const DB_USER = 'legal_admin';
const DB_NAME = 'legal_ai_db';
const RECEIPT_TABLE = 'openspec_task_validation_receipt_v1';
const SUMMARY_TABLE = 'openspec_task_summary_v1';
const SCREENSHOT_TABLE = 'screenshot_artifacts';

// Same shape as build-task-cheat-sheet-v1.mjs.
const ID = /\b(?!(?:SHA|UTF|AES|ISO|RFC|CUDA|FP|INT)-)(?=[A-Z0-9-]*\d)[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?![\w-])/;

// Copied verbatim from scripts/atlas/gan-validation-hook.mjs.
const HOOK_DONE_REF = /\.(spec|test)\.(ts|js|mjs|py|c|rs)|docs\/reports\/|receipt|sha256:|PASS/i;
const HOOK_COERCION = /halfvec::vector|cast\s+halfvec\s+to\s+fp32|\b0\s+passed\b/i;
const HOOK_DONE_LINE = /^\s*-\s*\[x\]/i;

const BLOCKED_RE = /\bblocked\b|\bwaiting (?:on|for)\b/i;
const PARTIAL_TEXT_RE = /\bpartially?\b/i;

const EVIDENCE_PATTERNS = [
	{ kind: 'TEST_FILE', re: /[A-Za-z0-9_./\\-]+\.(?:spec|test)\.(?:ts|js|mjs|py|c|rs)\b/g, hasPath: true },
	{ kind: 'REPORT_PATH', re: /docs[\\/]reports[\\/][A-Za-z0-9_./\\-]*[A-Za-z0-9_-]/g, hasPath: true },
	{ kind: 'SHA256', re: /sha256:[0-9a-fA-F]{8,64}/g, hasPath: false },
	{ kind: 'PASS_TOKEN', re: /\bPASS\b/gi, hasPath: false },
	{ kind: 'RECEIPT_WORD', re: /receipt/gi, hasPath: false },
];

const PATH_BASES = (changeId) => ['', 'sveltekit-frontend', 'legal', path.join('legal', 'openspec', 'changes', changeId)];

/** Resolve a cited path against the repo bases the tasks use. Returns the first existing candidate. */
export function resolveCitedPath(raw, changeId, fileExists = (abs) => existsSync(abs), root = ROOT) {
	const norm = raw.replace(/\\/g, '/').replace(/[.,;:]+$/, '');
	for (const base of PATH_BASES(changeId)) {
		const rel = base ? path.join(base, norm).replace(/\\/g, '/') : norm;
		if (fileExists(path.join(root, rel))) return { resolvedPath: rel, exists: true };
	}
	return { resolvedPath: null, exists: false };
}

/** Collect evidence references from the task block (the task line plus its indented continuation lines). */
export function extractEvidence(blockLines, startLine, changeId, { fileExists, root } = {}) {
	const seen = new Set();
	const out = [];
	blockLines.forEach((lineText, offset) => {
		const lineNo = startLine + offset;
		for (const { kind, re, hasPath } of EVIDENCE_PATTERNS) {
			for (const m of lineText.matchAll(re)) {
				const raw = m[0].replace(/\\/g, '/').replace(/[.,;:]+$/, '');
				const key = `${kind}|${raw}|${lineNo}`;
				if (seen.has(key)) continue;
				seen.add(key);
				const entry = { kind, raw, line: lineNo, resolvedPath: null, exists: null };
				if (hasPath) {
					const r = resolveCitedPath(raw, changeId, fileExists, root);
					entry.resolvedPath = r.resolvedPath;
					entry.exists = r.exists;
				}
				out.push(entry);
			}
		}
	});
	return out;
}

/** Parse every checkbox task in one tasks.md. Pure apart from the injected fileExists. */
export function parseCheckboxTasks(markdown, { changeId, relPath, fileExists, root } = {}) {
	const lines = markdown.split(/\r?\n/);
	const tasks = [];
	lines.forEach((text, index) => {
		const box = text.match(/^\s*[-*]\s*\[([ xX~])\]\s+(.*)$/);
		if (!box) return;
		const blockLines = taskBlock(lines, index);
		const startLine = index + 1;
		const state = box[1] === ' ' ? 'OPEN' : box[1] === '~' ? 'PARTIAL_MARK' : 'CHECKED';
		const taskId = box[2].slice(0, 60).match(ID)?.[0] ?? `${changeId}:${startLine}`;
		tasks.push({
			changeId,
			relPath,
			taskId,
			line: startLine,
			state,
			lineText: text,
			text: box[2].replaceAll('*', '').slice(0, 160),
			blockText: blockLines.join(' '),
			taskHash: blockHash(blockLines),
			evidence: extractEvidence(blockLines, startLine, changeId, { fileExists, root }),
			blockLines,
		});
	});
	return tasks;
}

/** Rating precedence: PROVEN, then BLOCKED, then PARTIAL, then MISSING. */
export function rateTask({ state, text, evidence, receiptPass }) {
	const artifacts = evidence.filter((e) => (e.kind === 'TEST_FILE' || e.kind === 'REPORT_PATH') && e.exists);
	if (state === 'CHECKED' && artifacts.length > 0 && receiptPass) return 'PROVEN';
	if (BLOCKED_RE.test(text)) return 'BLOCKED';
	if (artifacts.length > 0 || state === 'PARTIAL_MARK' || PARTIAL_TEXT_RE.test(text)) return 'PARTIAL';
	return 'MISSING';
}

/** ASSUMPTION (not defined by the repo): CREATED/WIRED/PROVEN/DONE mapped onto the rating. See report text. */
export function ladderFor(task) {
	const created = task.evidence.some((e) => (e.kind === 'TEST_FILE' || e.kind === 'REPORT_PATH') && e.exists);
	const wired = created && task.pg.summaryRows.length > 0;
	const proven = task.rating === 'PROVEN';
	const done = task.state === 'CHECKED' && proven;
	return { CREATED: created, WIRED: wired, PROVEN: proven, DONE: done };
}

/** Recompute the two violations the hook enforces, over a task list. */
export function hookViolations(tasks) {
	const checked = tasks.filter((t) => HOOK_DONE_LINE.test(t.lineText));
	const unreferenced = checked.filter((t) => !HOOK_DONE_REF.test(t.lineText));
	const coerced = checked.filter((t) => HOOK_COERCION.test(t.lineText));
	const out = [];
	if (unreferenced.length) out.push({ code: 'DONE_WITHOUT_EVIDENCE_REF', count: unreferenced.length, samples: refs(unreferenced) });
	if (coerced.length) out.push({ code: 'FORBIDDEN_EVIDENCE_COERCION', count: coerced.length, samples: refs(coerced) });
	return out;
}

const refs = (list) => list.slice(0, 20).map((t) => `${t.relPath}:${t.line}`);

// Expand the advisory's five samples without changing its line-level checks.
// A nearby citation, including one in a nested task, is only a review lead.
export function indexHookClaims(markdown, relPath, root = ROOT) {
	const changeId = path.basename(path.dirname(relPath));
	const scope = relPath.startsWith('legal/') ? 'openspec://legal' : 'openspec://root';
	const parsed = parseTasksMarkdown(markdown, changeId, relPath, scope);
	const byLine = new Map(parsed.map(t => [t.sourceLine, t]));
	const ledgerSha256 = sha256(markdown);
	const fileExists = file => file.startsWith(root + path.sep) && existsSync(file);
	const rows = [];
	for (const t of parseCheckboxTasks(markdown, { changeId, relPath, root, fileExists })) {
		const violations = hookViolations([t]);
		if (!violations.length) continue;
		const identity = byLine.get(t.line);
		const bound = identity?.taskHash === t.taskHash &&
			['DECLARED_ID','DERIVED_ID'].includes(identity.taskIdentity.identityState);
		// Stop at nested checklist boundaries. Never attach a child's proof to its parent.
		const child = t.blockLines.findIndex((line, i) => i > 0 && /^\s*[-*]\s*\[[ xX~]\]/.test(line));
		const leads = t.evidence.filter(e => e.exists !== null && (child < 0 || e.line < t.line + child));
		rows.push({
			scope, changeId, sourceRef: relPath + '#L' + t.line, ledgerSha256,
			taskBlockSha256: t.taskHash, canonicalTaskRef: bound ? identity.canonicalTaskRef : null,
			claim: t.text, violations: violations.map(v => v.code), citationLeads: leads,
			disposition: !bound ? 'UNRESOLVED_IDENTITY' : leads.some(e => e.exists)
				? 'CITATION_REQUIRES_VERIFICATION' : 'NO_RESOLVED_CITATION',
			taskCompletionAuthority: false
		});
	}
	return { relPath, ledgerSha256, rows };
}

function reportHookIndex() {
	const files = [
		'legal/openspec/changes/crime-scene-reconstruction/tasks.md',
		'openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md',
		'openspec/changes/parent-atlas-governed-compute-fabric/tasks.md',
		'openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md',
	];
	const groups = files.map(file => indexHookClaims(readFileSync(path.join(ROOT, file), 'utf8'), file));
	const gate = JSON.parse(execFileSync(process.execPath, ['scripts/atlas/gan-validation-hook.mjs'], { cwd: ROOT, encoding: 'utf8' }));
	const rows = groups.flatMap(g => g.rows);
	for (const group of groups) {
		if (sha256(readFileSync(path.join(ROOT, group.relPath))) !== group.ledgerSha256) throw new Error('LEDGER_CHANGED');
	}
	const codes = new Set([...gate.violations.map(v => v.code), ...rows.flatMap(r => r.violations)]);
	for (const code of codes) {
		const violation = gate.violations.find(v => v.code === code);
		const hits = rows.filter(r => r.violations.includes(code));
		if (violation?.count !== hits.length || !violation.samples.every(s => hits.some(r => r.sourceRef === s.file + '#L' + s.line))) {
			throw new Error('HOOK_INDEX_DIVERGED:' + code);
		}
	}
	console.log(JSON.stringify({ schema: 'atlas.gan.claim-review.v1', authority: 'OBSERVATION_ONLY',
		gate, ledgers: groups.map(({ rows, ...g }) => ({ ...g, flagged: rows.length })), rows }, null, 2));
}

function sqlLiteral(value) {
	return `'${String(value).replace(/'/g, "''")}'`;
}

/** Run one read-only query. SQL goes on stdin; the session is forced read-only first. */
function runReadOnlyQuery(sql) {
	const input = `SET default_transaction_read_only = on;\n${sql};\n`;
	const stdout = execFileSync(
		'docker',
		['exec', '-i', CONTAINER, 'psql', '-X', '-q', '-t', '-A', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-U', DB_USER, '-d', DB_NAME, '-f', '-'],
		{ input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 120000, stdio: ['pipe', 'pipe', 'pipe'] },
	);
	return stdout.split(/\r?\n/).filter((l) => l.length > 0).map((l) => l.split('\t'));
}

/** Query PostgreSQL. Never throws: an unreachable database returns reachable:false. */
export function queryDatabase(tasks, cited) {
	const result = { reachable: false, error: null, fingerprint: null, summary: [], receipts: [], screenshots: [], legalSummaryRows: [] };
	try {
		const fp = runReadOnlyQuery(
			"SELECT current_setting('default_transaction_read_only') || ' | ' || current_database() || ' | port=' || COALESCE(inet_server_port()::text, 'unix-socket') || ' | ' || split_part(version(), ' ', 2)",
		);
		result.fingerprint = fp[0]?.[0] ?? null;
		result.reachable = true;
	} catch (err) {
		result.error = String(err.message ?? err).split(/\r?\n/)[0].slice(0, 300);
		return result;
	}
	const hashes = [...new Set(tasks.map((t) => t.taskHash))];
	const hashList = `ARRAY[${hashes.map(sqlLiteral).join(',')}]::text[]`;
	result.summary = runReadOnlyQuery(
		`SELECT task_hash, summary_revision, summary_kind, source_ref, change_id FROM ${SUMMARY_TABLE} WHERE task_hash = ANY(${hashList})`,
	);
	result.receipts = runReadOnlyQuery(
		`SELECT task_hash, receipt_sha256, result, validated_at, receipt_path, source_ref FROM ${RECEIPT_TABLE} WHERE task_hash = ANY(${hashList})`,
	);
	result.legalSummaryRows = runReadOnlyQuery(
		`SELECT task_hash, source_ref FROM ${SUMMARY_TABLE} WHERE source_ref LIKE 'legal/openspec/changes/%'`,
	);
	const citedPaths = [...new Set(cited.flatMap((c) => [c.raw, c.resolvedPath].filter(Boolean)))];
	if (citedPaths.length) {
		const pathList = `ARRAY[${citedPaths.map(sqlLiteral).join(',')}]::text[]`;
		result.screenshots = runReadOnlyQuery(
			`SELECT id, source_ref, file_path, image_uri FROM ${SCREENSHOT_TABLE} WHERE source_ref = ANY(${pathList}) OR file_path = ANY(${pathList})`,
		);
	}
	return result;
}

/** Attach PostgreSQL matches and ratings. An unreachable database yields no PROVEN rating. */
export function applyDatabase(tasks, db) {
	for (const t of tasks) {
		const cited = t.evidence.filter((e) => e.resolvedPath || e.raw);
		const summaryRows = db.reachable
			? db.summary.filter((r) => r[0] === t.taskHash).map((r) => ({ table: SUMMARY_TABLE, pk: [r[0], r[1], r[2]], sourceRef: r[3] }))
			: [];
		const receiptRows = db.reachable
			? db.receipts.filter((r) => r[0] === t.taskHash).map((r) => ({ table: RECEIPT_TABLE, pk: [r[0], r[1]], result: r[2], validatedAt: r[3], receiptPath: r[4] || null }))
			: [];
		const receiptPass = receiptRows.some((r) => r.result === 'PASS');
		const screenshotRows = db.reachable
			? db.screenshots
				.filter((s) => cited.some((c) => c.raw === s[1] || c.raw === s[2] || (c.resolvedPath && (c.resolvedPath === s[1] || c.resolvedPath === s[2]))))
				.map((s) => ({ table: SCREENSHOT_TABLE, pk: [s[0]], sourceRef: s[1], filePath: s[2] || null }))
			: [];
		t.pg = { status: db.reachable ? 'QUERIED' : 'UNREACHABLE', summaryRows, receiptRows, screenshotRows, receiptPass };
		t.rating = rateTask({ state: t.state, text: t.text, evidence: t.evidence, receiptPass: db.reachable && receiptPass });
		t.ladder = ladderFor(t);
	}
	return tasks;
}

/** Check whether DB summary rows reproduce from the current tasks.md line/hash (the join-key test). */
export function reproduceSummaryHashes(tasks, dbLegalRows) {
	const byKey = new Map(tasks.map((t) => [`${t.relPath}#L${t.line}`, t]));
	const counts = { total: dbLegalRows.length, EXACT: 0, HASH_MISMATCH: 0, NO_TASK_AT_LINE: 0 };
	const samples = [];
	for (const [hash, sourceRef] of dbLegalRows) {
		const task = byKey.get(sourceRef);
		if (!task) counts.NO_TASK_AT_LINE++;
		else if (task.taskHash === hash) counts.EXACT++;
		else {
			counts.HASH_MISMATCH++;
			if (samples.length < 5) samples.push({ sourceRef, dbHash: hash, computedHash: task.taskHash });
		}
	}
	return { counts, samples };
}

function listChangeTaskFiles() {
	return readdirSync(CHANGES_DIR, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name)
		.sort()
		.map((changeId) => ({ changeId, file: path.join(CHANGES_DIR, changeId, 'tasks.md') }))
		.filter((x) => existsSync(x.file));
}

function countBy(list, fn) {
	const out = {};
	for (const item of list) {
		const k = fn(item);
		out[k] = (out[k] ?? 0) + 1;
	}
	return out;
}

function renderMarkdown(report) {
	const ladderRows = Object.entries(report.ladderCounts).map(([k, v]) => `| ${k} | ${v} |`).join('\n');
	const ratingRows = Object.entries(report.ratingCounts).map(([k, v]) => `| ${k} | ${v} |`).join('\n');
	const hookRows = report.hookViolations.length
		? report.hookViolations.map((v) => `| ${v.code} | ${v.count} | ${v.samples.slice(0, 5).join(', ')} |`).join('\n')
		: '| none | 0 | |';
	const changeRows = Object.entries(report.perChange)
		.map(([c, v]) => `| ${c} | ${v.tasks} | ${v.checked} | ${v.open} | ${v.PROVEN} | ${v.PARTIAL} | ${v.BLOCKED} | ${v.MISSING} |`)
		.join('\n');
	return `# Legal OpenSpec GAN evidence report (read-only)

Generated: ${report.generatedAt}. Writes: none to the database or to any tasks.md. Canonical authority: false.

## Database
- Status: ${report.database.reachable ? 'REACHABLE (read-only session)' : 'UNREACHABLE: nothing below is rated PROVEN'}
- Fingerprint: ${report.database.fingerprint ?? 'n/a'}
${report.database.error ? `- Error: ${report.database.error}\n` : ''}- Task hash reproduction (legal summary rows vs current tasks.md): ${JSON.stringify(report.hashReproduction.counts)}

## Totals
- Tasks: ${report.totals.tasks} (CHECKED ${report.totals.checked}, OPEN ${report.totals.open}, PARTIAL_MARK ${report.totals.partialMark})
- Changes scanned: ${report.totals.changes}

## Ratings
| Rating | Count |
|---|---|
${ratingRows}

## Ladder checks (ASSUMPTION: mapping is not defined by the repo)
CREATED = a cited test/report path exists on disk. WIRED = CREATED and a row in ${SUMMARY_TABLE}. PROVEN = rating PROVEN. DONE = [x] and PROVEN.

| Check | Count |
|---|---|
${ladderRows}

## Hook violations (recomputed with the hook's regexes)
| Code | Count | Samples |
|---|---|---|
${hookRows}

Hook run directly (\`node scripts/atlas/gan-validation-hook.mjs\`) covers only 4 root tasks files; its status: ${report.hookRun.status ?? 'not run'}, violations: ${report.hookRun.violationCodes.join(',') || 'none'}.

## Per change
| Change | Tasks | [x] | [ ] | PROVEN | PARTIAL | BLOCKED | MISSING |
|---|---|---|---|---|---|---|---|
${changeRows}

Full evidence entries (file path + line, table + primary key): ${JSON.stringify(path.relative(ROOT, JSON_OUT)).replace(/"/g, '')}
`;
}

async function main() {
	const files = listChangeTaskFiles();
	const fileExists = (abs) => existsSync(abs);
	let tasks = [];
	for (const { changeId, file } of files) {
		const relPath = path.relative(ROOT, file).replace(/\\/g, '/');
		tasks.push(...parseCheckboxTasks(readFileSync(file, 'utf8'), { changeId, relPath, fileExists, root: ROOT }));
	}
	const cited = tasks.flatMap((t) => t.evidence.filter((e) => e.kind === 'TEST_FILE' || e.kind === 'REPORT_PATH'));
	const db = queryDatabase(tasks, cited);
	applyDatabase(tasks, db);

	const hookRunRaw = (() => {
		try {
			return JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'atlas', 'gan-validation-hook.mjs')], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }));
		} catch {
			return null;
		}
	})();
	const hashReproduction = db.reachable
		? reproduceSummaryHashes(tasks, db.legalSummaryRows.map((r) => [r[0], r[1]]))
		: { counts: { total: 0, note: 'database unreachable' }, samples: [] };

	const ladderCounts = { CREATED: 0, WIRED: 0, PROVEN: 0, DONE: 0 };
	for (const t of tasks) for (const k of Object.keys(ladderCounts)) if (t.ladder[k]) ladderCounts[k]++;

	const perChange = {};
	for (const t of tasks) {
		perChange[t.changeId] ??= { tasks: 0, checked: 0, open: 0, PROVEN: 0, PARTIAL: 0, BLOCKED: 0, MISSING: 0 };
		const c = perChange[t.changeId];
		c.tasks++;
		if (t.state === 'CHECKED') c.checked++;
		if (t.state === 'OPEN') c.open++;
		c[t.rating]++;
	}

	const report = {
		schema: 'legal-openspec-gan-evidence-report.v1',
		generatedAt: new Date().toISOString(),
		canonicalAuthority: false,
		writesPerformed: false,
		assumption: 'CREATED/WIRED/PROVEN/DONE mapping is an assumption of this script, not defined by the repo.',
		ratingPrecedence: 'PROVEN (ticked, existing cited test/report path, PASS receipt) > BLOCKED (text says blocked/waiting) > PARTIAL (existing cited path, [~], or "partial") > MISSING',
		database: { reachable: db.reachable, fingerprint: db.fingerprint, error: db.error, queriedTables: [SUMMARY_TABLE, RECEIPT_TABLE, SCREENSHOT_TABLE] },
		joinNote: 'task_hash = blockHash(taskBlock(lines, index)) from scripts/atlas/lib/wfu-metadata.mjs, reproduced against openspec_task_summary_v1 rows by source_ref (path#Lline).',
		totals: {
			changes: files.length,
			tasks: tasks.length,
			checked: tasks.filter((t) => t.state === 'CHECKED').length,
			open: tasks.filter((t) => t.state === 'OPEN').length,
			partialMark: tasks.filter((t) => t.state === 'PARTIAL_MARK').length,
		},
		ratingCounts: countBy(tasks, (t) => t.rating),
		ladderCounts,
		hashReproduction,
		hookViolations: hookViolations(tasks),
		hookRun: hookRunRaw
			? { status: hookRunRaw.status, violationCodes: (hookRunRaw.violations ?? []).map((v) => v.code) }
			: { status: null, violationCodes: [] },
		perChange,
		tasks: tasks.map((t) => ({
			changeId: t.changeId,
			taskId: t.taskId,
			file: t.relPath,
			line: t.line,
			box: t.state,
			taskHash: t.taskHash,
			text: t.text,
			evidence: t.evidence.map((e) => ({ kind: e.kind, raw: e.raw, file: t.relPath, line: e.line, resolvedPath: e.resolvedPath, exists: e.exists })),
			postgres: t.pg,
			rating: t.rating,
			ladder: t.ladder,
		})),
	};

	mkdirSync(OUT_DIR, { recursive: true });
	writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
	writeFileSync(MD_OUT, renderMarkdown(report), 'utf8');

	process.stdout.write(`LEGAL_GAN_REPORT changes=${report.totals.changes} tasks=${report.totals.tasks} checked=${report.totals.checked} open=${report.totals.open}\n`);
	process.stdout.write(`DATABASE reachable=${db.reachable}${db.error ? ` error=${db.error}` : ''} fingerprint=${db.fingerprint ?? 'n/a'}\n`);
	process.stdout.write(`RATINGS ${JSON.stringify(report.ratingCounts)}\n`);
	process.stdout.write(`LADDER ${JSON.stringify(ladderCounts)}\n`);
	process.stdout.write(`HOOK_VIOLATIONS ${JSON.stringify(report.hookViolations.map((v) => ({ code: v.code, count: v.count })))}\n`);
	process.stdout.write(`HOOK_RUN_STATUS ${report.hookRun.status}\n`);
	process.stdout.write(`HASH_REPRODUCTION ${JSON.stringify(hashReproduction.counts)}\n`);
	process.stdout.write(`WROTE ${JSON_OUT}\nWROTE ${MD_OUT}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (process.argv.includes('--hook-index')) reportHookIndex();
	else main().catch((err) => {
		process.stderr.write(`report failed: ${err.message}\n`);
		process.exitCode = 1;
	});
}
