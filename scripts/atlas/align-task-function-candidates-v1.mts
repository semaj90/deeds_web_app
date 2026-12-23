#!/usr/bin/env node
/**
 * Aligns the TS/JS rows of the task -> function candidate list to the declarations in the current
 * worktree with ts-morph, and flags stale rows. Reads files only; writes one new JSONL file.
 *
 *   cd sveltekit-frontend && npx tsx ../scripts/atlas/align-task-function-candidates-v1.mts
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { astDecls, maskSvelteScripts, readInside } from '../../sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSJS = /\.(ts|tsx|js|jsx|mjs|mts|svelte)$/;
const bare = (revision: string | null | undefined) => String(revision ?? '').replace(/^sha256:/, '');

type Row = { symbolName: string; sourceRef: string; registrySourceRevision: string | null };

export function alignCandidatesV1<T extends Row>(rows: T[], root = ROOT) {
  const files = new Map<string, any>();
  const load = (ref: string) => {
    if (!files.has(ref)) {
      try {
        const read = readInside(root, ref);
        const code = ref.endsWith('.svelte') ? maskSvelteScripts(read.text).code : read.text;
        files.set(ref, { read, decls: astDecls(code, ref.replace(/\.svelte$/, '.ts')) });
      } catch (error: any) {
        files.set(ref, { error: error.code === 'ENOENT' ? 'FILE_MISSING' : String(error.message) });
      }
    }
    return files.get(ref);
  };
  return rows.map((row) => {
    const none = { declaration: null, currentSourceRevision: null as string | null };
    if (!TSJS.test(row.sourceRef)) return { ...row, alignment: 'NOT_TSJS', ...none };
    const file = load(row.sourceRef);
    if (file.error) return { ...row, alignment: file.error as string, ...none };
    const { read, decls } = file;
    const current = { currentSourceRevision: read.sourceRevision as string };
    const named = decls.filter((d: any) => d.name === row.symbolName);
    const functions = named.filter((d: any) => d.registryKind === 'function' || d.registryKind === 'method');
    if (functions.length !== 1) {
      const alignment = functions.length > 1 ? 'AMBIGUOUS' : named.length ? 'NOT_A_FUNCTION' : 'NAME_NOT_FOUND';
      return { ...row, alignment, declaration: null, ...current };
    }
    const d = functions[0];
    const text = read.text.slice(d.start, d.end);
    const startByte = read.bomBytes + Buffer.byteLength(read.text.slice(0, d.start), 'utf8');
    return {
      ...row,
      alignment: row.registrySourceRevision === null ? 'ALIGNED_NO_REGISTRY_REVISION'
        : bare(row.registrySourceRevision) === bare(read.sourceRevision) ? 'ALIGNED_SAME_REVISION' : 'ALIGNED_FILE_CHANGED',
      declaration: {
        startByte,
        endByte: startByte + Buffer.byteLength(text, 'utf8'),
        startLine: read.text.slice(0, d.start).split('\n').length,
        firstLine: text.split(/\r?\n/)[0].slice(0, 200),
        sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      },
      ...current,
    };
  });
}

function main() {
  const dir = path.join(ROOT, '.tmp/atlas');
  const rows = fs.readFileSync(path.join(dir, 'task-function-candidates-v1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const aligned = alignCandidatesV1(rows);
  const out = path.join(dir, 'task-function-candidates-aligned-v1.jsonl');
  fs.writeFileSync(out, aligned.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const counts: Record<string, number> = {};
  for (const r of aligned) counts[r.alignment] = (counts[r.alignment] ?? 0) + 1;
  console.log(JSON.stringify({ rows: aligned.length, counts, out: path.relative(ROOT, out) }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
