import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { EMPTY_SPEC, specLinksFor, type SpecLink, type SpecPanel } from './spec-alignment.server.js';

/** Reads the report written by scripts/atlas/task-existence-score-v1.mjs. Advisory only. */
const REPORT = '.tmp/atlas/task-existence-score-v1.json';
const SCRIPT = 'scripts/atlas/task-existence-score-v1.mjs';
const SHOWN = { VERIFY: 15, FINISH: 10, BUILD: 5 } as const;

export type ExistenceItem = {
	score: number | null;
	band: keyof typeof SHOWN;
	change: string;
	source: string;
	line: number;
	text: string;
	prompt: string;
	spec: SpecLink[];
};
export type ExistencePanel = {
	status: 'AVAILABLE' | 'MISSING';
	generatedAt: string | null;
	counts: { open: number; VERIFY: number; FINISH: number; BUILD: number; WAITING: number; NAME_ANCHORS: number };
	items: ExistenceItem[];
};

const EMPTY: ExistencePanel = {
	status: 'MISSING',
	generatedAt: null,
	counts: { open: 0, VERIFY: 0, FINISH: 0, BUILD: 0, WAITING: 0, NAME_ANCHORS: 0 },
	items: [],
};

async function repoRoot(workspace: string): Promise<string | null> {
	for (const root of [workspace, resolve(workspace, '..')]) {
		if (await stat(resolve(root, SCRIPT)).then((s) => s.isFile(), () => false)) return root;
	}
	return null;
}

export async function loadTaskExistence(
	workspace = process.cwd(),
	byFile: SpecPanel['byFile'] = EMPTY_SPEC.byFile,
): Promise<ExistencePanel> {
	const root = await repoRoot(workspace);
	if (!root) return EMPTY;
	try {
		const report = JSON.parse(await readFile(resolve(root, REPORT), 'utf8'));
		if (report.schema !== 'atlas.task-existence-score.v1' || !Array.isArray(report.items)) return EMPTY;
		const taken: Record<string, number> = {};
		const items = (report.items as ExistenceItem[])
			.filter((item) => {
				taken[item.band] = (taken[item.band] ?? 0) + 1;
				return taken[item.band] <= (SHOWN[item.band] ?? 0);
			})
			.map(({ score, band, change, source, line, text, prompt }) => ({
				score, band, change, source, line, text: text.slice(0, 240), prompt, spec: specLinksFor(text, byFile),
			}));
		return { status: 'AVAILABLE', generatedAt: report.generatedAt, counts: { ...EMPTY.counts, ...report.counts }, items };
	} catch {
		return EMPTY;
	}
}

let running = false;

/** Runs the scorer with no user-supplied arguments. One run at a time per server process. */
export async function rescoreTasks(workspace = process.cwd()): Promise<'DONE' | 'ALREADY_RUNNING' | 'FAILED'> {
	if (running) return 'ALREADY_RUNNING';
	const root = await repoRoot(workspace);
	if (!root) return 'FAILED';
	running = true;
	try {
		await promisify(execFile)(process.execPath, [resolve(root, SCRIPT)], { cwd: root, timeout: 300_000 });
		return 'DONE';
	} catch {
		return 'FAILED';
	} finally {
		running = false;
	}
}
