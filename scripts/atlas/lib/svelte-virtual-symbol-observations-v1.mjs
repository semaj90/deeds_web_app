import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const frontend = fileURLToPath(new URL('../../../sveltekit-frontend/', import.meta.url));
const require = createRequire(path.join(frontend, 'package.json'));
const { svelte2tsx } = require('svelte2tsx');
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');
const { Project, SyntaxKind } = require('ts-morph');
const digest = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

// Local compiler evidence only. A mapped identifier must independently match
// the original source bytes. Generated helpers and unmapped identifiers are excluded.
export function observeSvelteVirtualSymbolsV1(source, filename, options = {}) {
  const bytes = Buffer.from(source, 'utf8');
  const base = { sourceSha256: digest(bytes), proposalOnly: true, canonicalAuthority: false };
  let transformed;
  try {
    transformed = svelte2tsx(source, { filename, isTsFile: true, emitOnTemplateError: false });
  } catch (error) {
    return { ...base, outcome: 'TRANSFORM_ERROR', error: String(error?.code ?? error?.message ?? error).slice(0, 160), observations: [] };
  }
  const mapText = transformed.map.toString();
  const map = new TraceMap(JSON.parse(mapText));
  const project = options.project ?? new Project({ useInMemoryFileSystem: true, compilerOptions: { noLib: true } });
  const virtualPath = options.project ? path.resolve(filename + '.atlas-virtual.ts') : '/virtual.ts';
  const virtual = project.createSourceFile(virtualPath, transformed.code);
  const lines = source.split('\n');
  const lineStarts = [];
  let offset = 0;
  for (const line of lines) { lineStarts.push(offset); offset += line.length + 1; }
  const observations = [];
  let excluded = 0;
  function sourceSpan(identifier) {
    const position = virtual.getLineAndColumnAtPos(identifier.getStart());
    const original = originalPositionFor(map, { line: position.line, column: position.column - 1 });
    const name = identifier.getText();
    if (!original.source || original.line == null || original.column == null || original.source.replaceAll('\\', '/') !== filename.replaceAll('\\', '/')) return null;
    const lineStart = lineStarts[original.line - 1];
    const charStart = lineStart == null ? -1 : lineStart + original.column;
    if (charStart < 0 || source.slice(charStart, charStart + name.length) !== name) return null;
    // A source map can point inside a longer identifier or at generated helpers.
    const identifierPart = /[\p{ID_Continue}$\u200c\u200d]/u;
    const before = Array.from(source.slice(Math.max(0, charStart - 2), charStart)).at(-1) ?? '';
    const after = Array.from(source.slice(charStart + name.length, charStart + name.length + 2))[0] ?? '';
    if ((before && identifierPart.test(before)) || (after && identifierPart.test(after))) return null;
    const startByte = Buffer.byteLength(source.slice(0, charStart), 'utf8');
    const endByte = startByte + Buffer.byteLength(name, 'utf8');
    if (bytes.subarray(startByte, endByte).toString('utf8') !== name) return null;
    return { name, startByte, endByte };
  }
  for (const identifier of virtual.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const span = sourceSpan(identifier);
    if (!span) { excluded++; continue; }
    const { name, startByte, endByte } = span;
    const symbol = identifier.getSymbol();
    const declarations = symbol?.getDeclarations() ?? [];
    const aliased = options.project ? symbol?.getAliasedSymbol() : undefined;
    const externalDeclarations = (aliased?.getDeclarations() ?? []).flatMap((declaration) => {
      const file = declaration.getSourceFile();
      if (file === virtual || file.isInNodeModules()) return [];
      const sourceText = file.getFullText();
      const start = declaration.getStart();
      const end = declaration.getEnd();
      return [{
        filePath: file.getFilePath(), sourceSha256: digest(sourceText),
        startByte: Buffer.byteLength(sourceText.slice(0, start), 'utf8'),
        endByte: Buffer.byteLength(sourceText.slice(0, end), 'utf8'),
        kind: declaration.getKindName(),
      }];
    });
    const parent = identifier.getParent();
    const targets = declarations.flatMap((declaration) => {
      const nameNode = declaration.getNameNode?.();
      if (!nameNode || nameNode.getSourceFile() !== virtual || nameNode.getKind() !== SyntaxKind.Identifier) return [];
      const target = sourceSpan(nameNode);
      return target ? [target] : [];
    });
    observations.push({
      name, startByte, endByte,
      parentKind: parent?.getKindName() ?? null,
      declarationName: Boolean(parent?.getNameNode?.() === identifier),
      symbolFound: Boolean(symbol),
      declarationKinds: [...new Set(declarations.map((node) => node.getKindName()))].sort(),
      localDeclarationSpans: targets,
      externalDeclarations,
    });
  }
  const result = { ...base, outcome: 'ANALYZED', virtualSha256: digest(transformed.code), sourceMapSha256: digest(mapText), excluded, observations };
  if (options.project) virtual.forget();
  return result;
}

export function createSvelteSemanticProjectV1(tsConfigFilePath) {
  return new Project({ tsConfigFilePath, skipAddingFilesFromTsConfig: true });
}
