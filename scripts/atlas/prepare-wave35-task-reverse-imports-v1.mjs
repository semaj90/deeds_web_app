import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute, basename, extname } from 'node:path';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const tracked = execFileSync('git', ['ls-files', '-z'], { maxBuffer: 32_000_000 }).toString().split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p => [p, true]));
const original = readFileSync('.tmp/review/wave35-triage-import-graph-v1.json');
const graph = JSON.parse(original);
const targets = new Set(graph.nodes.map(n => n.path));
const edges = [], scanned = new Set(), skipped = [];
const stems = [...new Set([...targets].map(p => basename(p, extname(p))).filter(s => s.length >= 5))];
if (!stems.length) throw Error('NO_SEARCH_TERMS');
const hits = execFileSync('rg', ['--files-with-matches', '--fixed-strings', '--glob', '*.{ts,tsx,mjs,js,mts}',
  ...stems.flatMap(s => ['-e', s]), 'scripts/atlas'], { maxBuffer: 8_000_000 }).toString().trim().split(/\r?\n/).filter(Boolean);
if (hits.length > 1500) throw Error('REVERSE_SEARCH_BUDGET');
for (const hit of hits) {
    const path = hit.replaceAll('\\', '/');
    if (!manifest.has(path) || !path.startsWith('scripts/atlas/')) continue;
    if (scanned.has(path)) continue;
    scanned.add(path);
    const abs = realpathSync(resolve(root, path)), rel = relative(root, abs);
    if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
    const bytes = readFileSync(abs);
    if (bytes.length > 2_000_000) continue;
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    if (ast.parseDiagnostics.length) continue;
    for (const n of ast.statements.filter(ts.isImportDeclaration)) {
      if (!ts.isStringLiteral(n.moduleSpecifier)) continue;
      const resolution = resolveSpecifier({ fromRel: path, specifier: n.moduleSpecifier.text, manifest });
      if (resolution.status !== 'MODULE_RESOLVED' || !targets.has(resolution.target)) continue;
      const target = resolution.target;
      const start = Buffer.byteLength(text.slice(0, n.getStart(ast))), end = Buffer.byteLength(text.slice(0, n.end));
      edges.push({ from: path, to: target, sourceRevision: 'sha256:' + sha(bytes),
        targetRevision: 'sha256:' + sha(readFileSync(target)), start, end,
        spanSha256: sha(bytes.subarray(start, end)), predicate: 'STATIC_MODULE_IMPORT' });
    }
}
const report = { schema: 'atlas.wave35.task-reverse-imports.v1', taskKey: graph.taskKey,
  inputGraphSha256: sha(original), targets: [...targets], edges, skipped, scannedPairs: scanned.size,
  graphAdmission: false, canonicalAuthority: false, productionAdmission: false };
writeFileSync('.tmp/review/wave35-task-reverse-imports-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ targets: targets.size, edges: edges.length, scannedPairs: scanned.size }));
