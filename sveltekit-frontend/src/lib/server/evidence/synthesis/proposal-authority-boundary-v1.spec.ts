// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const synthesis = fileURLToPath(new URL('.', import.meta.url));
const lib = resolve(synthesis, '../../..');
const roots = [
  ...readdirSync(synthesis).filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts')).map((name) => join(synthesis, name)),
  join(lib, 'atlas/agentic-workflow-proposals-v1.ts'),
  join(lib, 'components/atlas/AgenticWorkflowProposalBoard.svelte'),
];
// Runtime imports only; `import type` and `export type` are erased.
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm;
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

/** Follows static and literal dynamic imports inside src/lib. Package internals are listed, not followed. */
function runtimeClosure() {
  const files = new Set<string>();
  const packages = new Set<string>();
  const unresolved = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const specifier = (match[1] ?? match[2] ?? match[3])!;
      const local = specifier.startsWith('$lib') ? join(lib, specifier.slice(4)) : specifier.startsWith('.') ? resolve(dirname(file), specifier) : null;
      if (!local) { packages.add(specifier); continue; }
      const target = [local, local.replace(/\.js$/, '.ts'), `${local}.ts`, join(local, 'index.ts')].find(isFile);
      if (target) queue.push(target); else unresolved.add(`${file} -> ${specifier}`);
    }
  }
  return { files: [...files], packages: [...packages].sort(), unresolved: [...unresolved] };
}

describe('evidence proposal authority boundary', () => {
  const closure = runtimeClosure();

  it('reaches no database, cache, queue, vector or graph client at runtime', () => {
    expect(closure.unresolved).toEqual([]);
    expect(closure.files.length).toBeGreaterThan(roots.length);
    // An exact list, so a new dependency has to be reviewed here.
    expect(closure.packages).toEqual(['$app/environment', '@deeds/parent-atlas/core/workflow-action-event', 'node:crypto', 'node:path', 'uuid', 'zod']);
  });

  it.each(closure.files)('%s contains no store write', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/\.(?:insert|upsert|setex|hset|writeFile|writeFileSync)\s*\(|\b(?:INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/);
  });

  it.each(roots)('%s never declares authority or a completed write', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/(?:canonicalAuthority|writesPerformed|dispatchAuthorized)['"]?\s*:\s*(?:z\.literal\()?true/);
  });
});
