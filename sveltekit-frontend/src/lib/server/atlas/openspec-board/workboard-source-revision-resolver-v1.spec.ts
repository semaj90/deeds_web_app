import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	resolveWorkboardSourceRevisionsV1,
	type WorkboardFileReadV1,
	type WorkboardSourceRevisionDepsV1,
} from './workboard-source-revision-resolver-v1.js';

const R1 = path.resolve('/virtual/repo');
const R2 = path.resolve('/virtual/repo/sveltekit-frontend');
const rev = (bytes: Uint8Array) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const enc = (s: string) => new TextEncoder().encode(s);

function fakeFs(files: Record<string, Uint8Array | 'BIG'>): WorkboardSourceRevisionDepsV1 {
	return {
		async readFile(abs): Promise<WorkboardFileReadV1> {
			const f = files[abs];
			if (f === undefined) return { kind: 'missing' };
			return f === 'BIG' ? { kind: 'too_large' } : { kind: 'ok', bytes: f };
		},
	};
}

describe('resolveWorkboardSourceRevisionsV1', () => {
	it('hashes the exact bytes, including CRLF and a UTF-8 BOM', async () => {
		const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a\r\nb\r\n')]);
		const out = await resolveWorkboardSourceRevisionsV1(['src/a.ts'], [R1], fakeFs({ [path.join(R1, 'src/a.ts')]: bytes }));
		expect(out.revisions.get('src/a.ts')).toBe(rev(bytes));
		expect(out.unresolved).toEqual([]);
	});

	it('tries roots in order and accepts a ref present in only the second root', async () => {
		const bytes = enc('export const x = 1;\n');
		const out = await resolveWorkboardSourceRevisionsV1(['src/x.ts'], [R1, R2], fakeFs({ [path.join(R2, 'src/x.ts')]: bytes }));
		expect(out.revisions.get('src/x.ts')).toBe(rev(bytes));
	});

	it('accepts a ref present in both roots only when the bytes are identical, else fails closed', async () => {
		const same = enc('same\n');
		const ok = await resolveWorkboardSourceRevisionsV1(['f.ts'], [R1, R2], fakeFs({ [path.join(R1, 'f.ts')]: same, [path.join(R2, 'f.ts')]: same }));
		expect(ok.revisions.get('f.ts')).toBe(rev(same));
		const bad = await resolveWorkboardSourceRevisionsV1(['f.ts'], [R1, R2], fakeFs({ [path.join(R1, 'f.ts')]: enc('one\n'), [path.join(R2, 'f.ts')]: enc('two\n') }));
		expect(bad.revisions.get('f.ts')).toBeNull();
		expect(bad.unresolved).toEqual([{ ref: 'f.ts', reason: 'AMBIGUOUS_ACROSS_ROOTS' }]);
	});

	it('gives no revision to missing, oversized, empty, and non-UTF-8 files, each with its own reason', async () => {
		const out = await resolveWorkboardSourceRevisionsV1(['gone.ts', 'big.ts', 'empty.ts', 'bin.dat'], [R1], fakeFs({
			[path.join(R1, 'big.ts')]: 'BIG',
			[path.join(R1, 'empty.ts')]: new Uint8Array(),
			[path.join(R1, 'bin.dat')]: new Uint8Array([0xff, 0xfe, 0x00, 0x80]),
		}));
		expect([...out.revisions.values()].every((v) => v === null)).toBe(true);
		expect(Object.fromEntries(out.unresolved.map((u) => [u.ref, u.reason]))).toEqual({
			'gone.ts': 'NOT_FOUND_OR_UNREADABLE', 'big.ts': 'TOO_LARGE', 'empty.ts': 'NOT_UTF8_OR_EMPTY', 'bin.dat': 'NOT_UTF8_OR_EMPTY',
		});
	});

	it('rejects absolute paths, traversal, empty segments, drive letters, NUL, and non-strings without touching the filesystem', async () => {
		let reads = 0;
		const deps: WorkboardSourceRevisionDepsV1 = { async readFile() { reads += 1; return { kind: 'missing' }; } };
		const refs = ['/etc/passwd', '../x.ts', 'a/../b.ts', 'a//b.ts', 'C:/x.ts', 'a\0b.ts', '', 42 as unknown as string];
		const out = await resolveWorkboardSourceRevisionsV1(refs, [R1], deps);
		expect(reads).toBe(0);
		expect(out.unresolved.every((u) => u.reason === 'REF_INVALID')).toBe(true);
		expect(out.unresolved).toHaveLength(refs.length);
	});

	it('deduplicates refs and is deterministic', async () => {
		const bytes = enc('x\n');
		const deps = fakeFs({ [path.join(R1, 'a.ts')]: bytes });
		const a = await resolveWorkboardSourceRevisionsV1(['a.ts', 'a.ts'], [R1], deps);
		expect(a.revisions.size).toBe(1);
		const b = await resolveWorkboardSourceRevisionsV1(['a.ts'], [R1], deps);
		expect([...a.revisions]).toEqual([...b.revisions]);
	});
});
