import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { Project } from 'ts-morph';
import { findExactTsMorphNode } from '../../sveltekit-frontend/src/lib/server/atlas/language/ts-morph-structured-value-enricher.js';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('INPUT_OUTPUT_REQUIRED');
const root = process.cwd(), out = resolve(output), rel = relative(resolve(root, '.tmp/review'), out);
if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(input), report = JSON.parse(bytes.toString('utf8'));
if (report.schema !== 'atlas.file-analysis-before-ace-audit.v1') throw new Error('ANALYSIS_INVALID');
// Bounded project. Cross-file imports outside this set may remain unresolved.
const project = new Project({ skipAddingFilesFromTsConfig: true, skipFileDependencyResolution: true });
const rows = report.results.filter((r: any) => r.structuralStatus === 'SYNTAX_OBSERVED' &&
  /\.(ts|mts)$/.test(r.sourceRef)).slice(0, 8);
const sources = new Map<string, string>();
for (const row of rows) {
  const path = resolve(root, row.sourceRef), local = relative(root, path);
  if (local.startsWith('..') || isAbsolute(local)) throw new Error('SOURCE_OUTSIDE_REPO');
  const raw = readFileSync(path), source = raw.toString('utf8');
  if ('sha256:' + hash(raw) !== row.sourceRevision || !Buffer.from(source).equals(raw))
    throw new Error('SOURCE_CHANGED');
  sources.set(row.sourceRef, source);
  project.createSourceFile(path, source, { overwrite: true });
}
const observations = [];
for (const row of rows) {
  const source = sources.get(row.sourceRef)!;
  const file = project.getSourceFileOrThrow(resolve(root, row.sourceRef));
  for (const candidate of row.astGrepCandidates.slice(0, 8)) {
    const node = findExactTsMorphNode({ sourceFile: file, sourceText: source,
      start_byte: candidate.startByte, end_byte: candidate.endByte });
    const namedNode = node as unknown as { getNameNode?: () => import('ts-morph').Node };
    const named = typeof namedNode?.getNameNode === 'function' ? namedNode.getNameNode() : null;
    const symbol = named?.getSymbol() ?? node?.getSymbol() ?? null;
    const declarations = symbol?.getDeclarations().map(d => {
      const f = d.getSourceFile(), text = f.getFullText();
      const start = Buffer.byteLength(text.slice(0, d.getStart(false)));
      const end = Buffer.byteLength(text.slice(0, d.getEnd()));
      return { path: relative(root, f.getFilePath()).replaceAll('\\', '/'), startByte: start, endByte: end,
        sourceSha256: hash(text) };
    }) ?? [];
    observations.push({ sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
      startByte: candidate.startByte, endByte: candidate.endByte, observedName: candidate.name,
      exactCompilerNode: !!node, symbolName: symbol?.getName() ?? null, declarations });
  }
}
const result = { schema: 'atlas.file-semantic-symbol-probe.v1', authority: 'PROPOSAL_ONLY',
  inputSha256: hash(bytes), files: rows.length, observations, canonicalRegistryJoined: false,
  aceAdmission: false, writesPerformed: false };
writeFileSync(out, JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ files: rows.length, observations: observations.length,
  resolved: observations.filter(o => o.declarations.length).length }));
