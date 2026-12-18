import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, extname, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseNodeTreeSitterSource } from '../../sveltekit-frontend/src/lib/server/atlas/language/node-tree-sitter-structured-value.js';
import { extractAstGrepStructuralCandidates, identifierTokens } from '../../sveltekit-frontend/src/lib/server/atlas/language/ast-grep-structural-topk.js';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1, tokenizeCodeAwareBm25V1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { extractSvelteSymbols } from '../graphify/lib/svelte-ast-extractor.mjs';
import { segmentMarkdownSectionsV1 } from './lib/markdown-section-segmenter-v1.mjs';
import { segmentStructuredDocumentV1 } from './lib/structured-document-segmenter-v1.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('EVIDENCE_AND_OUTPUT_REQUIRED');
const root = process.cwd(), out = resolve(output), outRel = relative(resolve(root, '.tmp/review'), out);
if (outRel.startsWith('..') || isAbsolute(outRel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const inputBytes = readFileSync(input);
const rows = inputBytes.toString('utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
if (rows.length > 256) throw new Error('COHORT_TOO_LARGE');
const seen = new Set<string>(), documents = [], results = [];
for (const row of rows) {
  if (row.verified !== true || row.proof?.verified !== true) {
    results.push({ chunkRowId: row.chunkRowId, sourceRef: row.sourceRef,
      structuralStatus: 'SOURCE_UNQUALIFIED', lexicalTokenCount: 0 });
    continue;
  }
  const p = row.proof, path = resolve(root, row.sourceRef), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel) || seen.has(row.chunkRowId)) throw new Error('SOURCE_IDENTITY_INVALID');
  seen.add(row.chunkRowId);
  const bytes = readFileSync(path);
  if (!row.verified || !p.verified || p.sourceRef !== row.sourceRef ||
      p.sourceRevision !== row.sourceRevision || p.workspaceRevision !== row.workspaceRevision ||
      p.inputSha256 !== row.inputSha256 || 'sha256:' + hash(bytes) !== row.sourceRevision ||
      !Number.isSafeInteger(p.startByte) || !Number.isSafeInteger(p.endByte) ||
      p.startByte < 0 || p.endByte <= p.startByte || p.endByte > bytes.length)
    throw new Error('SOURCE_BINDING_INVALID');
  const chunk = bytes.subarray(p.startByte, p.endByte);
  if (hash(chunk) !== p.chunkSha256 || 'sha256:' + hash(chunk) !== p.sourceSpanSha256)
    throw new Error('CHUNK_BYTES_MISMATCH');
  const text = chunk.toString('utf8'), source = bytes.toString('utf8');
  if (!Buffer.from(text).equals(chunk) || !Buffer.from(source).equals(bytes)) throw new Error('INVALID_UTF8');
  const encoded = encodeRetrievalDocument(text, row.sourceRef);
  if (hash(encoded.formattedText) !== row.inputSha256) throw new Error('EG2_INPUT_RECIPE_MISMATCH');
  const result: any = { chunkRowId: row.chunkRowId, sourceRef: row.sourceRef,
    sourceRevision: row.sourceRevision, startByte: p.startByte, endByte: p.endByte,
    chunkSha256: hash(chunk), inputSha256: row.inputSha256,
    lexicalTokenCount: tokenizeCodeAwareBm25V1(text).length,
    identifierTokens: identifierTokens(text).slice(0, 32), structuralStatus: 'LANGUAGE_UNSUPPORTED',
    overlappingNodes: [], astGrepCandidates: [] };
  const ext = extname(path).toLowerCase();
  const language = ext === '.ts' || ext === '.mts' ? 'typescript' :
    ext === '.tsx' ? 'tsx' : ['.js', '.mjs'].includes(ext) ? 'javascript' : null;
  if (ext === '.sql') {
    const processResult = spawnSync(resolve(root, '.venv/Scripts/python.exe'),
      ['-X', 'utf8', resolve(root, 'python/atlas_sql_source_structure_audit_v1.py'),
        resolve(root, '.tmp/atlas/treesitter-chunker-proof-20261218')],
      { input: JSON.stringify({ source }), encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
    if (processResult.status !== 0) result.structuralStatus = 'SQL_PARSER_UNAVAILABLE';
    else {
      const nodes = JSON.parse(processResult.stdout) as Array<{kind:string; startByte:number; endByte:number}>;
      result.overlappingNodes = nodes.filter(n => n.endByte > p.startByte && n.startByte < p.endByte);
      result.structuralStatus = result.overlappingNodes.some(n => n.kind === 'PARSE_ERROR')
        ? 'SQL_PARSE_ERRORS_OBSERVED' : result.overlappingNodes.length ? 'SQL_CST_OBSERVED' : 'SQL_NO_OVERLAP';
    }
  } else if (ext === '.py') {
    const processResult = spawnSync(resolve(root, '.venv/Scripts/python.exe'),
      ['-X', 'utf8', resolve(root, 'python/atlas_python_source_structure_audit_v1.py')],
      { input: JSON.stringify({ source }), encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
    if (processResult.status !== 0) result.structuralStatus = 'PYTHON_PARSE_FAILED';
    else {
      const nodes = JSON.parse(processResult.stdout) as Array<{startByte:number; endByte:number}>;
      result.overlappingNodes = nodes.filter(n => n.endByte > p.startByte && n.startByte < p.endByte);
      result.structuralStatus = result.overlappingNodes.length ? 'PYTHON_AST_OBSERVED' : 'PYTHON_NO_OVERLAP';
    }
  } else if (ext === '.json' || ext === '.yaml' || ext === '.yml') {
    try {
      const segments = segmentStructuredDocumentV1({ sourceText: source, sourceRef: row.sourceRef,
        sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        format: ext === '.json' ? 'json' : 'yaml' });
      result.overlappingNodes = segments.filter(s => s.endByte > p.startByte && s.startByte < p.endByte)
        .map(s => ({ kind: s.kind, path: s.path, startByte: s.startByte, endByte: s.endByte,
          checksum: s.textChecksum }));
      result.structuralStatus = result.overlappingNodes.length ? 'STRUCTURED_SYNTAX_OBSERVED' : 'STRUCTURED_NO_OVERLAP';
    } catch (error) { result.structuralStatus = 'STRUCTURED_PARSE_FAILED'; result.errorType = (error as Error).name; }
  } else if (ext === '.md' || ext === '.mdx') {
    const sections = segmentMarkdownSectionsV1({ sourceBytes: bytes, sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision });
    result.overlappingNodes = sections.filter(s => s.endByte > p.startByte && s.startByte < p.endByte)
      .map(s => ({ kind: s.kind, headingPath: s.headingPath, startByte: s.startByte,
        endByte: s.endByte, checksum: s.textChecksum }));
    result.structuralStatus = result.overlappingNodes.length ? 'MARKDOWN_STRUCTURE_OBSERVED' : 'MARKDOWN_NO_SECTION';
  } else if (ext === '.svelte') {
    try {
      const symbols = extractSvelteSymbols(source, row.sourceRef);
      const bounded = symbols.filter(s => Number.isSafeInteger(s.start_byte) && Number.isSafeInteger(s.end_byte)
        && s.start_byte >= 0 && s.end_byte <= bytes.length && s.end_byte > s.start_byte
        && s.end_byte > p.startByte && s.start_byte < p.endByte
        && bytes.subarray(s.start_byte, s.end_byte).toString('utf8').includes(s.name));
      result.overlappingNodes = bounded.map(s => ({ kind: s.kind, name: s.name,
        startByte: s.start_byte, endByte: s.end_byte }));
      result.structuralStatus = bounded.length ? 'SVELTE_SYMBOL_OBSERVATIONS' : 'SVELTE_NO_OVERLAPPING_SYMBOL';
    } catch (error) { result.structuralStatus = 'SVELTE_EXTRACTION_FAILED'; result.errorType = (error as Error).name; }
  } else if (language) {
    try {
      const parsed = parseNodeTreeSitterSource({ source, language });
      const stack = [parsed.rootNode];
      let errors = 0;
      while (stack.length) {
        const node = stack.pop()!;
        const start = Buffer.byteLength(source.slice(0, node.startIndex));
        const end = Buffer.byteLength(source.slice(0, node.endIndex));
        if (node.type === 'ERROR' || node.isMissing) errors++;
        if (end <= p.startByte || start >= p.endByte) continue;
        if (['function_declaration','class_declaration','method_definition','interface_declaration',
             'type_alias_declaration','import_statement','variable_declarator'].includes(node.type))
          result.overlappingNodes.push({ kind: node.type, startByte: start, endByte: end });
        for (let i = node.childCount - 1; i >= 0; i--) { const child = node.child(i); if (child) stack.push(child); }
      }
      const candidates = await extractAstGrepStructuralCandidates({
        schema: 'atlas.ast-grep-structural-extraction-input.v1', code: source, filePath: row.sourceRef,
        sourceRef: row.sourceRef, language: language === 'typescript' || language === 'tsx' ? 'TYPESCRIPT' : 'JAVASCRIPT',
        workspaceRevision: row.workspaceRevision, sourceRevision: row.sourceRevision,
        producerRevision: 'atlas.file-analysis-before-ace-audit.v1',
      });
      result.astGrepCandidates = candidates.filter(c => c.endByte > p.startByte && c.startByte < p.endByte)
        .map(c => ({ name: c.name, kind: c.entityKind, startByte: c.startByte, endByte: c.endByte }));
      result.structuralStatus = errors ? 'PARSE_ERRORS_OBSERVED' : 'SYNTAX_OBSERVED';
      result.grammarRevision = parsed.grammar_revision;
    } catch (error) { result.structuralStatus = 'EXTRACTION_FAILED'; result.errorType = (error as Error).name; }
  }
  documents.push({ ordinal: documents.length, candidateId: row.chunkRowId, sourceRef: row.sourceRef,
    sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision, byteStart: p.startByte,
    byteEnd: p.endByte, text, sourceBytes: bytes, contentSha256: hash(chunk) });
  results.push(result);
}
const bm25 = buildBm25CorpusReferenceV1(documents);
// Diagnostic only. A filename lookup is not a reviewed relevance label.
const lexicalProbes = documents.slice(0, 8).map(d => {
  const query = d.sourceRef.split('/').at(-1)!.replace(/\.[^.]+$/, '');
  const scores = scoreBm25QueryV1(bm25, query).scores;
  const rank = scores.findIndex(s => s.candidateId === d.candidateId) + 1;
  return { candidateId: d.candidateId, rank, score: scores.find(s => s.candidateId === d.candidateId)?.score ?? null };
});
const query = process.env.ATLAS_FILE_AUDIT_QUERY ?? 'embedding retrieval source revision';
const search = scoreBm25QueryV1(bm25, query).scores.slice(0, 10).map(row => ({
  candidateId: row.candidateId, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
  byteStart: row.byteStart, byteEnd: row.byteEnd, score: row.score,
}));
const report = { schema: 'atlas.file-analysis-before-ace-audit.v1', authority: 'PROPOSAL_ONLY',
  evidenceSha256: hash(inputBytes), rows: results.length, lexicalRows: results.filter(r => r.lexicalTokenCount > 0).length,
  structuralStatuses: Object.fromEntries([...new Set(results.map(r => r.structuralStatus))].map(s =>
    [s, results.filter(r => r.structuralStatus === s).length])),
  vocabularyRevision: bm25.vocabularyRevision, orderedRowChecksum: bm25.orderedRowChecksum, lexicalProbes,
  querySha256: hash(query), lexicalSearch: search,
  results, canonicalWrites: false, aceAdmission: false, symbolResolutionProven: false };
writeFileSync(out, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ rows: report.rows, lexicalRows: report.lexicalRows, structuralStatuses: report.structuralStatuses }));
