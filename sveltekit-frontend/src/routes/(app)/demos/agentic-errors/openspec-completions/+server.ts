import { json } from '@sveltejs/kit';
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import type { RequestHandler } from './$types';
import { readLastTaskAttemptReceipts, TASK_ATTEMPT_RECEIPTS_FILE } from '$lib/server/atlas/openspec-board/receipt-store.js';
import { resolveOpenSpecReportDirectory } from '$lib/server/atlas/openspec-board/report-reader.js';

/** Read-only list of ticked OpenSpec tasks. A tick is a declared state, not proof the work is done. */
const ROOTS = ['../openspec/changes', '../legal/openspec/changes', 'openspec/changes'];
type ProgressRow = { change: string; done: number; partial: number; open: number; total: number };
type ReceiptRow = {
	logicalTaskKey: string;
	result: 'COMPLETED' | 'BLOCKED' | 'SUPERSEDED' | 'FAILED_VALIDATION';
	taskRevision: string | null;
	evidenceRefs: string[];
	blockerClass: string | null;
};

async function readReceiptRows(): Promise<ReceiptRow[]> {
	const latest = await readLastTaskAttemptReceipts();
	return [...latest.values()].slice(-50).reverse().map((value) => ({
		logicalTaskKey: value.logicalTaskKey.slice(0, 180),
		result: value.result,
		taskRevision: value.taskRevision.slice(0, 100),
		evidenceRefs: value.evidenceRefs.slice(0, 16).map((ref) => ref.slice(0, 240)),
		blockerClass: value.blockerClass.slice(0, 100)
	}));
}

export const GET: RequestHandler = async ({ url, locals }) => {
	if (!locals.user) {
		return json({ version: '', tasks: null, progress: [], receipts: [], insights: [], available: false }, { status: 401 });
	}
	try {
		const files: { change: string; path: string; mtime: number; size: number }[] = [];
		for (const root of ROOTS) {
			const dir = resolve(process.cwd(), root);
			for (const change of await readdir(dir).catch(() => [] as string[])) {
				const path = resolve(dir, change, 'tasks.md');
				const info = await stat(path).catch(() => null);
				if (info) files.push({ change, path, mtime: Math.trunc(info.mtimeMs), size: info.size });
			}
		}
		const receiptPath = join(await resolveOpenSpecReportDirectory(), TASK_ATTEMPT_RECEIPTS_FILE);
		const receiptInfo = await stat(receiptPath).catch(() => null);
		const version = `${files.length}-${files.reduce((n, f) => n + f.size, 0)}-${Math.max(0, ...files.map((f) => f.mtime))}-${receiptInfo?.size ?? 0}-${Math.trunc(receiptInfo?.mtimeMs ?? 0)}`;
		// Unchanged since the caller's last read: skip parsing.
		if (url.searchParams.get('v') === version) return json({ version, tasks: null, progress: null, receipts: null, insights: null, available: true });
		const tasks: { change: string; text: string }[] = [];
		const progress: ProgressRow[] = [];
		for (const file of files) {
			const counts: ProgressRow = { change: file.change, done: 0, partial: 0, open: 0, total: 0 };
			for (const match of (await readFile(file.path, 'utf8')).matchAll(/^\s*[-*] \[([xX~ ])\]\s+(.+)$/gm)) {
				const status = match[1].toLowerCase();
				counts.total++;
				if (status === 'x') {
					counts.done++;
					tasks.push({ change: file.change, text: match[2].replace(/[*`]/g, '').trim().slice(0, 90) });
				} else if (status === '~') counts.partial++;
				else counts.open++;
			}
			progress.push(counts);
		}
		const receipts = await readReceiptRows();
		const blocked = receipts.filter((receipt) => receipt.result === 'BLOCKED').length;
		const insights = [
			'Checkbox totals describe task-ledger state; they do not prove implementation or acceptance.',
			...(blocked ? [`${blocked} recent execution receipt${blocked === 1 ? '' : 's'} are blocked and need their stated preconditions.`] : [])
		];
		return json({ version, tasks, progress, receipts, insights, available: true });
	} catch {
		return json({ version: '', tasks: null, progress: [], receipts: [], insights: [], available: false });
	}
};
