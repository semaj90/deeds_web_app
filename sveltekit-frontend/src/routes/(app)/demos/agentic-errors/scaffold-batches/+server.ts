import { json } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { RequestHandler } from './$types';

/** Read-only index of local scaffold drafts: batch status and the task IDs each one covers. */
const RUN = 'legal-scaffold-2026-12-31';

export const GET: RequestHandler = async () => {
	const dir = resolve(process.cwd(), '..', '.tmp', 'review', RUN);
	try {
		const receipts = (await readFile(resolve(dir, 'receipts.ndjson'), 'utf8')).split('\n').filter(Boolean);
		const latest = new Map<string, { file?: string; finish?: string; error?: string; ms: number; inputSha256?: string }>();
		for (const line of receipts) {
			const r = JSON.parse(line);
			latest.set(basename(String(r.file)), r);
		}
		const batches = await Promise.all(
			[...latest].map(async ([file, r]) => {
				const text = r.error ? '' : await readFile(resolve(dir, file), 'utf8').catch(() => '');
				const sent = text.split('## Draft')[0] ?? '';
				const taskIds = [...sent.matchAll(/^- \[ \] \**([A-Za-z0-9][A-Za-z0-9._-]*)/gm)].map((m) => m[1]!.replace(/\.$/, ''));
				const status = r.error ? 'failed' : r.finish === 'length' ? 'truncated' : 'drafted';
				return { file, status, taskIds, seconds: Math.round(r.ms / 1000), inputSha256: r.inputSha256 ?? null };
			})
		);
		return json({ run: RUN, available: true, batches });
	} catch {
		return json({ run: RUN, available: false, batches: [] });
	}
};
