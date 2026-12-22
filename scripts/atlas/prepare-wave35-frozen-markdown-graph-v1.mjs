import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, relative, isAbsolute, dirname, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
// The existing Markdown parser is used for this local diagnostic only.
const requireDocs = createRequire(resolve('claude-mem/package.json'));
const { default: remarkParse } = await import(pathToFileURL(requireDocs.resolve('remark-parse')).href);
const { unified } = await import(pathToFileURL(requireDocs.resolve('unified')).href);
const parser = unified().use(remarkParse);
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const raw = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
const lexBytes = read('.tmp/review/wave35-task-lexical-canary-v1.json');
const lexical = JSON.parse(lexBytes);
if (cohort.corpusManifest.length !== 64 || lexical.ordinalChecksum !== cohort.ordinalChecksum) throw Error('COHORT_MISMATCH');
const root = realpathSync('.'), nodes = [], byPath = new Map();
for (const m of cohort.corpusManifest) {
  const absolute = realpathSync(resolve(root, m.sourceRef)), rel = relative(root, absolute);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = read(absolute);
  if ('sha256:' + sha(bytes) !== m.sourceRevision || sha(bytes.subarray(m.byteStart, m.byteEnd)) !== m.contentSha256)
    throw Error('SOURCE_BINDING_INVALID');
  nodes.push({ id: m.canonicalId, sourceRef: m.sourceRef, revision: m.sourceRevision, start: m.byteStart, end: m.byteEnd });
  const key = m.sourceRef.replaceAll('\\', '/');
  byPath.set(key, [...(byPath.get(key) ?? []), m]);
}
const edges = [], counts = { externalOrAnchor: 0, unbound: 0, ambiguous: 0, outsideSpan: 0, capped: 0 };
for (const m of cohort.corpusManifest) {
  if (extname(m.sourceRef).toLowerCase() !== '.md') continue;
  const bytes = read(resolve(root, m.sourceRef)), source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const tree = parser.parse(source), links = [];
  function visit(n) { if (n.type === 'link') links.push(n); for (const c of n.children ?? []) visit(c); }
  visit(tree);
  let accepted = 0;
  for (const link of links) {
    const start = Buffer.byteLength(source.slice(0, link.position.start.offset));
    const end = Buffer.byteLength(source.slice(0, link.position.end.offset));
    if (start < m.byteStart || end > m.byteEnd) { counts.outsideSpan++; continue; }
    const url = link.url;
    if (!url || /^(?:[a-z][a-z\d+.-]*:|\/|#|\?)/i.test(url)) { counts.externalOrAnchor++; continue; }
    let target;
    try { target = relative(root, resolve(root, dirname(m.sourceRef), decodeURIComponent(url.split(/[?#]/)[0]))).replaceAll('\\', '/'); }
    catch { counts.unbound++; continue; }
    const matches = byPath.get(target) ?? [];
    if (!matches.length) { counts.unbound++; continue; }
    if (matches.length !== 1) { counts.ambiguous++; continue; }
    if (matches[0].canonicalId === m.canonicalId) continue;
    if (accepted >= 8) { counts.capped++; continue; }
    accepted++;
    edges.push({ from: m.canonicalId, to: matches[0].canonicalId, predicate: 'MARKDOWN_LINKS_TO',
      sourceRef: m.sourceRef, sourceRevision: m.sourceRevision, start, end, spanSha256: sha(bytes.subarray(start, end)) });
  }
}
const ids = new Set(nodes.map(n => n.id));
const seeds = [...lexical.scores].filter(s => ids.has(s.canonicalId) && s.score > 0)
  .sort((a,b) => b.score - a.score || a.canonicalId.localeCompare(b.canonicalId)).slice(0,3).map(s => s.canonicalId);
if (ids.size !== 64 || !seeds.length) throw Error('SEED_INVALID');
const report = { schema: 'atlas.wave35.frozen-markdown-graph.v1', cohortSha256: sha(raw), lexicalSha256: sha(lexBytes),
  querySha256: lexical.querySha256, ordinalChecksum: cohort.ordinalChecksum, nodes, edges, seeds, counts,
  policy: { fanout: 8, depth: 2, cap: 512 }, qualification: 'SOURCE_BOUND_LINK_DIAGNOSTIC_ONLY',
  graphAdmission: false, canonicalAuthority: false, productionAdmission: false };
const output = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-frozen-markdown-graph-v1.json', output);
console.log(JSON.stringify({ nodes: nodes.length, edges: edges.length, seeds: seeds.length, counts, sha256: sha(output) }));
