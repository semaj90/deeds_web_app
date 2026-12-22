import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, relative, isAbsolute, dirname, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const requireDocs = createRequire(resolve('claude-mem/package.json'));
const { default: remarkParse } = await import(pathToFileURL(requireDocs.resolve('remark-parse')).href);
const { unified } = await import(pathToFileURL(requireDocs.resolve('unified')).href);
const parser = unified().use(remarkParse);
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const corpusRaw = read('.tmp/review/wave35-structural-corpus-v1.json'), corpus = JSON.parse(corpusRaw);
const boardRaw = read('.tmp/review/wave35-current-program-v2.json'), board = JSON.parse(boardRaw);
const task = board.tasks.find(t => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
const root = realpathSync('.');
const tracked = execFileSync('git', ['ls-files', '--cached', '-z'], { maxBuffer: 32 * 1024 * 1024 })
  .toString('utf8').split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p => [p, true]));
if (corpus.rows.length !== 2048 || sha(JSON.stringify(corpus.rows)) !== corpus.rowsSha256 || !task || task.state !== 'OPEN' ||
    'sha256:' + sha(read(task.source)) !== board.source.sourceFileHashes[task.source]) throw Error('INPUT_DRIFT');
const byPath = new Map(), documents = [], nodes = [];
for (const row of corpus.rows) {
  const path = realpathSync(resolve(root, row.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = read(path), span = bytes.subarray(row.byteStart, row.byteEnd);
  if ('sha256:' + sha(bytes) !== row.sourceRevision || sha(span) !== row.contentSha256) throw Error('SOURCE_DRIFT');
  const text = span.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(span)) throw Error('INVALID_UTF8');
  documents.push({ candidateId: row.canonicalId, ordinal: row.ordinal, sourceRef: row.sourceRef,
    sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision, byteStart: row.byteStart,
    byteEnd: row.byteEnd, contentSha256: row.contentSha256, sourceBytes: bytes, text });
  nodes.push({ id: row.canonicalId, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
    workspaceRevision: row.workspaceRevision, byteStart: row.byteStart, byteEnd: row.byteEnd, contentSha256: row.contentSha256 });
  const key = row.sourceRef.replaceAll('\\', '/');
  byPath.set(key, [...(byPath.get(key) ?? []), row]);
}
if (new Set(nodes.map(n => n.id)).size !== nodes.length) throw Error('DUPLICATE_ID');
const index = buildBm25CorpusReferenceV1(documents);
const ranking = scoreBm25QueriesV1(index, [task.text], { topK: 100 })[0];
const seeds = ranking.scores.filter(s => s.score > 0).map(s => s.candidateId);
if (!seeds.length || seeds.length > 100) throw Error('SEED_INVALID');
const byId = new Map(corpus.rows.map(r => [r.canonicalId, r]));
const policy = { seeds: 100, fanout: 8, depth: 2, cap: 512 };
const selected = new Set(seeds), edges = [], paths = [], queue = seeds.map(id => ({ id, path: [] }));
const counts = { externalOrAnchor: 0, unbound: 0, ambiguous: 0, capped: 0, outsideSpan: 0 };
const expanded = new Set();
for (let i = 0; i < queue.length; i++) {
  const current = queue[i];
  if (expanded.has(current.id) || current.path.length >= policy.depth) continue;
  expanded.add(current.id);
  const row = byId.get(current.id);
  const bytes = read(resolve(root, row.sourceRef)), source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const extension = extname(row.sourceRef).toLowerCase(), links = [];
  if (extension === '.md') {
    function visit(n) { if (n.type === 'link') links.push({ url: n.url, start: n.position.start.offset,
      end: n.position.end.offset, predicate: 'MARKDOWN_LINKS_TO' }); for (const c of n.children ?? []) visit(c); }
    visit(parser.parse(source));
  } else if (['.js','.mjs','.cjs','.ts','.mts','.cts','.tsx'].includes(extension)) {
    const ast = ts.createSourceFile(row.sourceRef, source, ts.ScriptTarget.Latest, true);
    for (const n of ast.statements) if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const resolved = resolveSpecifier({ fromRel: row.sourceRef, specifier: n.moduleSpecifier.text, manifest });
      if (resolved.status !== 'MODULE_RESOLVED') continue;
      links.push({ target: resolved.target, start: n.getStart(ast), end: n.end, predicate: 'STATIC_MODULE_IMPORT' });
    }
  } else continue;
  let accepted = 0;
  for (const link of links) {
    const start = Buffer.byteLength(source.slice(0, link.start));
    const end = Buffer.byteLength(source.slice(0, link.end));
    if (start < row.byteStart || end > row.byteEnd) { counts.outsideSpan++; continue; }
    if (!link.target && (!link.url || /^(?:[a-z][a-z\d+.-]*:|\/|#|\?)/i.test(link.url))) { counts.externalOrAnchor++; continue; }
    let target;
    try { target = link.target ?? relative(root, resolve(root, dirname(row.sourceRef), decodeURIComponent(link.url.split(/[?#]/)[0]))).replaceAll('\\', '/'); }
    catch { counts.unbound++; continue; }
    const matches = byPath.get(target) ?? [];
    if (!matches.length) { counts.unbound++; continue; }
    if (matches.length !== 1) { counts.ambiguous++; continue; }
    const to = matches[0].canonicalId;
    if (to === current.id || edges.some(e => e.from === current.id && e.to === to)) continue;
    if (accepted >= policy.fanout || (!selected.has(to) && selected.size >= policy.cap)) { counts.capped++; continue; }
    accepted++;
    const edge = { from: current.id, to, predicate: link.predicate, sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision, start, end, spanSha256: sha(bytes.subarray(start, end)) };
    edges.push(edge);
    const path = [...current.path, edge]; paths.push(path);
    if (!selected.has(to)) { selected.add(to); queue.push({ id: to, path }); }
  }
}
const report = { schema: 'atlas.wave35.corpus-link-fanout.v1', corpusSha256: sha(corpusRaw), boardSha256: sha(boardRaw),
  taskKey: task.taskKey, querySha256: sha(task.text), lexicalRevision: index.weightingRevision, policy,
  seeds, nodes: nodes.filter(n => selected.has(n.id)), edges, paths, counts,
  qualification: 'SOURCE_BOUND_MARKDOWN_DIAGNOSTIC_ONLY', graphAdmission: false, canonicalAuthority: false, productionAdmission: false };
const output = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-corpus-link-fanout-v1.json', output);
console.log(JSON.stringify({ seeds: seeds.length, nodes: report.nodes.length, edges: edges.length, paths: paths.length, counts, sha256: sha(output) }));
