import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adaptTreeSitterEvidence } from './lib/treesitter-structural-observation-v1.mjs';
import { extractSvelteTemplateChunks } from './lib/svelte-template-chunks-v1.mjs';

const [cohortPath, output] = process.argv.slice(2);
if (!cohortPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) {
  throw new Error('USAGE: cohort.json .tmp/review/new-report.json');
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const cohortBytes = readFileSync(cohortPath);
const cohort = JSON.parse(cohortBytes);
const files = [];
for (const entry of cohort.files.slice(0, 8)) {
  const source = readFileSync(resolve(entry.sourceRef));
  const revision = 'sha256:' + sha(source);
  if (revision !== entry.sourceRevision) throw new Error('SOURCE_REVISION_MISMATCH');
  const response = await fetch('http://127.0.0.1:8095/ast/chunk', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source),
      language: 'svelte', filePath: entry.sourceRef, sourceRef: entry.sourceRef,
      sourceRevision: revision, workspaceRevision: cohort.workspaceRevision }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('AST_HTTP_' + response.status);
  const raw = await response.json();
  if (raw.source_ref !== entry.sourceRef || raw.source_revision !== revision ||
      raw.workspace_revision !== cohort.workspaceRevision) throw new Error('AST_ECHO_MISMATCH');
  const ast = adaptTreeSitterEvidence({ sourceRef: entry.sourceRef, sourceRevision: revision, response: raw });
  const compiler = extractSvelteTemplateChunks(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source));
  if (compiler.sourceSha256 !== revision) throw new Error('COMPILER_SOURCE_MISMATCH');
  const chunks = ast.chunks.map(({ startByte, endByte, evidenceKey, nodeType, kind }) => {
    if (startByte < 0 || endByte <= startByte || endByte > source.length) throw new Error('AST_SPAN_INVALID');
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source.subarray(startByte, endByte));
    return { startByte, endByte, evidenceKey, nodeType, kind, contentSha256: sha(source.subarray(startByte, endByte)) };
  });
  const templateChunks = compiler.chunks.map(c => {
    const { startByte, endByte, chunkType, parentChunkType } = c;
    if (!c.spanVerified || source.subarray(startByte, endByte).toString('utf8') !== c.sourceText)
      throw new Error('COMPILER_SPAN_MISMATCH');
    return { startByte, endByte, nodeType: chunkType, parentChunkType,
      evidenceKey: 'svelte:' + sha(JSON.stringify([revision, startByte, endByte, chunkType])),
      contentSha256: sha(source.subarray(startByte, endByte)) };
  });
  files.push({ sourceRef: entry.sourceRef, sourceRevision: revision, syntaxStatus: ast.syntaxStatus,
    compilerOutcome: compiler.outcome, templateChunks, extractor: ast.extractor,
    observationChecksum: ast.observationChecksum, chunks });
}
const report = { schema: 'atlas.svelte-structural-spans-diagnostic.v1', cohortSha256: sha(cohortBytes),
  workspaceRevision: cohort.workspaceRevision, files, canonicalAuthority: false, writesPerformed: false };
const bytes = JSON.stringify(report, null, 2);
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(bytes), files: files.length,
  spans: files.reduce((n, f) => n + f.chunks.length, 0) }));
