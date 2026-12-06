import { promises as fs } from 'node:fs';
import path from 'node:path';
import { deriveCodeSourceRevisionV1 } from '../identity/code-source-revision-v1.js';

/**
 * Resolves OpenSpec workboard `fileRefs` to exact-bytes source revisions (`sha256:<64 hex>`).
 *
 * Read-only. Roots are tried in the order given; a ref that resolves under more than one root must
 * produce the same revision in all of them, otherwise it is AMBIGUOUS_ACROSS_ROOTS and gets none
 * (no tie-break, no guess). Absolute paths, `..` segments, NUL bytes, files over the size cap,
 * empty files and non-UTF-8 files have no revision.
 */
export const WORKBOARD_SOURCE_MAX_BYTES_V1 = 5 * 1024 * 1024;

export type WorkboardRefUnresolvedReasonV1 =
	| 'REF_INVALID'
	| 'NOT_FOUND_OR_UNREADABLE'
	| 'TOO_LARGE'
	| 'NOT_UTF8_OR_EMPTY'
	| 'AMBIGUOUS_ACROSS_ROOTS';

export type WorkboardFileReadV1 = { kind: 'ok'; bytes: Uint8Array } | { kind: 'missing' } | { kind: 'too_large' };

export interface WorkboardSourceRevisionDepsV1 {
	readFile(absolutePath: string, maxBytes: number): Promise<WorkboardFileReadV1>;
}

export const nodeWorkboardSourceRevisionDepsV1: WorkboardSourceRevisionDepsV1 = {
	async readFile(absolutePath, maxBytes) {
		try {
			const stat = await fs.stat(absolutePath);
			if (!stat.isFile()) return { kind: 'missing' };
			if (stat.size > maxBytes) return { kind: 'too_large' };
			return { kind: 'ok', bytes: await fs.readFile(absolutePath) };
		} catch {
			return { kind: 'missing' };
		}
	},
};

export interface WorkboardSourceRevisionResultV1 {
	revisions: Map<string, string | null>;
	unresolved: Array<{ ref: string; reason: WorkboardRefUnresolvedReasonV1 }>;
}

function isSafeRelativeRef(ref: string): boolean {
	if (typeof ref !== 'string' || ref.length === 0 || ref.length > 500 || ref.includes('\0')) return false;
	const normalized = ref.replace(/\\/g, '/');
	if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
	return !normalized.split('/').some((segment) => segment === '..' || segment === '');
}

export async function resolveWorkboardSourceRevisionsV1(
	refs: readonly string[],
	roots: readonly string[],
	deps: WorkboardSourceRevisionDepsV1 = nodeWorkboardSourceRevisionDepsV1
): Promise<WorkboardSourceRevisionResultV1> {
	const revisions = new Map<string, string | null>();
	const unresolved: WorkboardSourceRevisionResultV1['unresolved'] = [];
	const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

	for (const ref of new Set(refs)) {
		if (!isSafeRelativeRef(ref)) {
			revisions.set(ref, null);
			unresolved.push({ ref, reason: 'REF_INVALID' });
			continue;
		}
		const found = new Set<string>();
		let sawTooLarge = false;
		let sawBadContent = false;
		for (const root of roots) {
			const absRoot = path.resolve(root);
			const absolute = path.resolve(absRoot, ref);
			if (!absolute.startsWith(absRoot + path.sep)) continue;
			const read = await deps.readFile(absolute, WORKBOARD_SOURCE_MAX_BYTES_V1);
			if (read.kind === 'too_large') {
				sawTooLarge = true;
				continue;
			}
			if (read.kind !== 'ok') continue;
			try {
				const text = decoder.decode(read.bytes);
				if (!text) {
					sawBadContent = true;
					continue;
				}
				found.add(deriveCodeSourceRevisionV1(text).sourceRevision);
			} catch {
				sawBadContent = true;
			}
		}
		if (found.size === 1) {
			revisions.set(ref, [...found][0]!);
			continue;
		}
		revisions.set(ref, null);
		unresolved.push({
			ref,
			reason: found.size > 1 ? 'AMBIGUOUS_ACROSS_ROOTS' : sawTooLarge ? 'TOO_LARGE' : sawBadContent ? 'NOT_UTF8_OR_EMPTY' : 'NOT_FOUND_OR_UNREADABLE',
		});
	}
	return { revisions, unresolved };
}
