import { json } from '@sveltejs/kit';
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { RequestHandler } from './$types';

/** Read-only list of ticked OpenSpec tasks. A tick is a declared state, not proof the work is done. */
const ROOTS = ['../openspec/changes', '../legal/openspec/changes', 'openspec/changes'];

export const GET: RequestHandler = async ({ url }) => {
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
		const version = `${files.length}-${files.reduce((n, f) => n + f.size, 0)}-${Math.max(0, ...files.map((f) => f.mtime))}`;
		// Unchanged since the caller's last read: skip parsing.
		if (url.searchParams.get('v') === version) return json({ version, tasks: null });
		const tasks: { change: string; text: string }[] = [];
		for (const file of files) {
			for (const match of (await readFile(file.path, 'utf8')).matchAll(/^\s*[-*] \[[xX]\]\s+(.+)$/gm)) {
				tasks.push({ change: file.change, text: match[1].replace(/[*`]/g, '').trim().slice(0, 90) });
			}
		}
		return json({ version, tasks });
	} catch {
		return json({ version: '', tasks: null });
	}
};
