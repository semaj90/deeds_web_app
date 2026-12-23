import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export type LocalDocCaptureV1 = { site: string; capture: string; pages: number; failures: number; complete: boolean; admission: string };

/** Latest capture manifest per site under .okf/docs. Read-only; a capture without a readable manifest is skipped. */
export async function listLocalDocCapturesV1(root = resolve(process.cwd(), '../.okf/docs')): Promise<LocalDocCaptureV1[]> {
	const names = async (dir: string) => readdir(dir).catch(() => [] as string[]);
	const out: LocalDocCaptureV1[] = [];
	for (const site of await names(root)) {
		let best: LocalDocCaptureV1 | null = null;
		for (const capture of (await names(resolve(root, site, 'snapshots'))).sort()) {
			try {
				const m = JSON.parse(await readFile(resolve(root, site, 'snapshots', capture, 'manifest.json'), 'utf8'));
				const pages = Number(m.pageCount ?? m.pages?.length ?? 0);
				// Keep the largest capture, so a short test run does not hide a full one.
				if (!best || pages >= best.pages) {
					best = { site, capture, pages, failures: Number(m.failureCount ?? m.failures?.length ?? 0), complete: m.frontierExhausted === true, admission: String(m.admission ?? m.status ?? 'UNKNOWN') };
				}
			} catch {
				continue;
			}
		}
		if (best) out.push(best);
	}
	return out;
}
