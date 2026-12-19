import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { segmentMarkdownSectionsV1 } from './lib/markdown-section-segmenter-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync(process.cwd());
const dir = '.tmp/review/openspec-task-clusters-v2';
const raw = readFileSync('docs/reports/openspec-all-tasks-export-v1.ndjson');
const summary = JSON.parse(readFileSync(`${dir}/summary.json`, 'utf8'));
if (sha(raw) !== summary.inputSha256) throw Error('EXPORT_DIGEST_MISMATCH');
const tasks = raw.toString().trim().split(/\r?\n/).map(JSON.parse);
const refs = [...new Set(tasks.map(t => t.sourceRef))];
const results = [];
for (const ref of refs) {
  if (results.length >= 3) break;
  const filename = realpathSync(path.resolve(root, ref));
  if (!filename.startsWith(root + path.sep)) throw Error('SOURCE_PATH_OUTSIDE_ROOT');
  const bytes = readFileSync(filename);
  if (bytes.length > 24000) continue;
  const revision = `sha256:${sha(bytes)}`;
  const rows = tasks.filter(t => t.sourceRef === ref && t.sourceSha256 === revision);
  if (!rows.length) continue;
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const response = await fetch('http://127.0.0.1:8095/ast/chunk', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source, language: 'markdown', filePath: ref, sourceRef: ref, sourceRevision: revision,
      workspaceRevision: `sha256:${sha(raw)}` }), signal: AbortSignal.timeout(30000) });
  if (!response.ok) { results.push({ ref, status: `HTTP_${response.status}` }); continue; }
  const data = await response.json();
  if (data.source_ref !== ref || data.source_revision !== revision || data.workspace_revision !== `sha256:${sha(raw)}`) throw Error('AST_IDENTITY_MISMATCH');
  const chunks = (data.chunks ?? []).filter(c => Number.isSafeInteger(c.start_byte) && Number.isSafeInteger(c.end_byte) &&
    c.start_byte >= 0 && c.end_byte > c.start_byte && c.end_byte <= bytes.length &&
    Buffer.from(bytes.subarray(c.start_byte, c.end_byte).toString('utf8')).equals(bytes.subarray(c.start_byte, c.end_byte)));
  const lines = source.split('\n');
  const sections = segmentMarkdownSectionsV1({ sourceBytes: bytes, sourceRef: ref, sourceRevision: revision,
    workspaceRevision: `sha256:${sha(raw)}` }).filter(s => s.kind === 'MARKDOWN_SECTION');
  const bindings = rows.map(t => {
    const line = lines[t.line - 1]?.replace(/\r$/, '');
    const m = line?.match(/^\s*-\s+\[[ xX]\]\s+(.+)$/);
    if (!m || m[1].trim().slice(0, 320) !== t.text) return { taskId: t.taskId, status: 'LINE_MISMATCH' };
    const start = Buffer.byteLength(lines.slice(0, t.line - 1).join('\n') + (t.line > 1 ? '\n' : ''));
    const end = start + Buffer.byteLength(line);
    const covering = chunks.filter(c => c.start_byte <= start && c.end_byte >= end);
    return { taskId: t.taskId, taskRevision: t.taskRevision, start, end, status: 'SOURCE_LINE_VERIFIED',
      coveringSyntaxNodes: covering.map(c => ({ kind: c.kind, start: c.start_byte, end: c.end_byte })),
      markdownSections: sections.filter(s => s.startByte <= start && s.endByte >= end)
        .map(s => ({ headingPath: s.headingPath, start: s.startByte, end: s.endByte, checksum: s.textChecksum })) };
  });
  results.push({ ref, sourceRevision: revision, engine: data.engine, syntaxStatus: data.syntax_status,
    scanCompleteness: data.scan_completeness, chunkCount: chunks.length, bindings });
}
const report = { schema: 'atlas.openspec-task-ast-canary.v1', inputSha256: sha(raw), results,
  workspaceAuthority: false, canonicalAuthority: false, writesPerformed: false };
const output = `${dir}/ast-canary.json`;
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ files: results.length, tasks: results.reduce((n, r) => n + (r.bindings?.length ?? 0), 0), output, sha256: sha(readFileSync(output)) }));
