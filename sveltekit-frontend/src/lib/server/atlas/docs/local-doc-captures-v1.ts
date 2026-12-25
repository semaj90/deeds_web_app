import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export type LocalDocCaptureV1 = { site: string; capture: string; pages: number; failures: number; complete: boolean; admission: string };

export type OkfWorkboardSummaryV1 = {
	totalSpecs: number;
	stage4Count: number;
	stage1Count: number;
	sidecarCount: number;
	verifiedAt: string;
	canonicalAuthority: false;
};

/** Read-only summary of `.okf/corpora/corpus-wiki-workboard-v1.yaml` + `master-sidecar-toc-v1.yaml`. */
export async function loadOkfWorkboardSummaryV1(corporaRoot = resolve(process.cwd(), '../.okf/corpora')): Promise<OkfWorkboardSummaryV1 | null> {
	try {
		const [wbRaw, tocRaw] = await Promise.all([
			readFile(resolve(corporaRoot, 'corpus-wiki-workboard-v1.yaml'), 'utf8'),
			readFile(resolve(corporaRoot, 'master-sidecar-toc-v1.yaml'), 'utf8').catch(() => ''),
		]);
		const stageMatches = [...wbRaw.matchAll(/^\s*completed_stage:\s*(\d+)/gm)].map((m) => Number(m[1]));
		if (!stageMatches.length) return null;
		const verifiedAt = wbRaw.match(/^\s*updated_at:\s*"?([^"\r\n]+)"?/m)?.[1]?.trim() ?? 'unknown';
		const sidecarCount = [...tocRaw.matchAll(/^\s*-\s+id:\s+\S+/gm)].length;
		return {
			totalSpecs: stageMatches.length,
			stage4Count: stageMatches.filter((s) => s >= 4).length,
			stage1Count: stageMatches.filter((s) => s < 4).length,
			sidecarCount,
			verifiedAt,
			canonicalAuthority: false,
		};
	} catch {
		return null;
	}
}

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
