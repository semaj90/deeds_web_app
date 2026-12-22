#!/usr/bin/env node
// Read-only AST attribution cohorts for the RTX-embedded code chunks. Reads NDJSON exports and source files; no database access.
// Usage: node <this> <chunks.ndjson> <ast.ndjson> <symbol-versions.ndjson> <report.json> (report path must not exist)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [chunksFile, astFile, symFile, outFile] = process.argv.slice(2);
if (!outFile) throw new Error('usage: chunks ast symver out');
const rows = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const sha = (b) => 'sha256:' + crypto.createHash('sha256').update(b).digest('hex');
const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const norm = (r) => (r && !r.startsWith('sha256:') ? 'sha256:' + r : r);
const CONTAINER = new Set(['module', 'file', 'program', 'source_file', 'document', 'heading', 'field']);
const DECL = /function|method|class|interface|type_alias|^type|enum|component|struct|declaration|definition/i;

const chunks = rows(chunksFile);
const byPath = new Map();
for (const n of rows(astFile)) (byPath.get(n.p) ?? byPath.set(n.p, []).get(n.p)).push(n);
const symByRef = new Map();
for (const s of rows(symFile)) (symByRef.get(s.ref) ?? symByRef.set(s.ref, []).get(s.ref)).push(s);

const fileCache = new Map();
function file(p) {
  if (fileCache.has(p)) return fileCache.get(p);
  let v = null;
  try {
    const buf = fs.readFileSync(path.resolve(p));
    const text = buf.toString('utf8');
    const lf = text.replace(/\r\n/g, '\n');
    const starts = [0];
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) starts.push(i + 1);
    v = { buf, starts, hash: sha(buf), variants: { crlfToLf: sha(lf), lfToCrlf: sha(lf.replace(/\n/g, '\r\n')), bomStripped: sha(text.replace(/^\uFEFF/, '')) } };
  } catch { v = null; }
  fileCache.set(p, v);
  return v;
}
const lineOfByte = (f, b) => { let lo = 0, hi = f.starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (f.starts[m] <= b) lo = m; else hi = m - 1; } return lo + 1; };

// 1. Cohorts (same definition as the 2026-12-22 symbol join check).
const cohorts = { A: [], B: [], C: [], D: [] };
for (const c of chunks) {
  const nodes = byPath.get(c.p);
  if (!nodes) { cohorts.D.push(c); continue; }
  const same = c.rev ? nodes.filter((n) => n.rev === c.rev) : [];
  if (!same.length) cohorts.C.push(c);
  else if (c.ls != null && same.some((n) => n.ls >= c.ls && n.ls <= c.le)) cohorts.A.push(c);
  else cohorts.B.push(c);
}
const ids = new Set(Object.values(cohorts).flat().map((c) => c.id));
const identity = { total: chunks.length, distinctAcrossCohorts: ids.size, sum: Object.values(cohorts).reduce((s, v) => s + v.length, 0) };
if (identity.distinctAcrossCohorts !== identity.total || identity.sum !== identity.total) throw new Error('COHORTS_NOT_A_PARTITION');
const cohortSummary = Object.fromEntries(Object.entries(cohorts).map(([k, v]) => [k, { chunks: v.length, idSetSha256: sha(v.map((c) => c.id).sort().join('\n')) }]));

// 2. Line-number convention per parser, measured only on files whose bytes hash to the node's revision.
const lineOffset = {};
for (const [p, nodes] of byPath) {
  const f = file(p);
  if (!f) continue;
  for (const n of nodes) {
    if (n.rev !== f.hash || n.sb == null || n.ls == null || n.sb > f.buf.length) continue;
    const key = `${n.parser}|${n.pv ?? '-'}`;
    inc((lineOffset[key] ??= {}), String(lineOfByte(f, n.sb) - n.ls));
  }
}
const offsetFor = (n) => { const h = lineOffset[`${n.parser}|${n.pv ?? '-'}`]; return h ? Number(Object.entries(h).sort((a, b) => b[1] - a[1])[0][0]) : null; };

// 3. Chunk byte spans, derived from disk only when the file hash equals the chunk revision.
function chunkSpan(c) {
  const f = file(c.p);
  if (!f || f.hash !== c.rev || c.ls == null || c.ls < 1 || c.ls > f.starts.length) return { span: null, why: !f ? 'FILE_MISSING' : f.hash !== c.rev ? 'DISK_HASH_DIFFERS' : 'NO_LINES' };
  const s = f.starts[c.ls - 1];
  const e = c.le < f.starts.length ? f.starts[c.le] : f.buf.length;
  const slice = f.buf.subarray(s, e).toString('utf8').replace(/\r\n/g, '\n').trim();
  const text = String(c.text ?? '').replace(/\r\n/g, '\n').trim();
  if (!text || !(slice === text || slice.includes(text) || text.includes(slice))) return { span: null, why: 'TEXT_NOT_AT_LINES' };
  const raw = f.buf.subarray(s, e);
  let a = 0, b = raw.length;
  while (a < b && raw[a] <= 32) a++;
  while (b > a && raw[b - 1] <= 32) b--;
  return { span: [s + a, s + b], why: slice === text ? 'TEXT_EQUALS_LINES' : 'TEXT_PARTLY_AT_LINES' };
}

// 4. Overlap and enclosing declaration for every chunk that has same-revision nodes (A and B).
function attribute(c, span) {
  const nodes = byPath.get(c.p).filter((n) => n.rev === c.rev && !n.sup && !CONTAINER.has(n.kind));
  const useBytes = span && nodes.some((n) => n.sb != null && n.eb != null);
  let exact = 0, inside = [], encl = [], partial = 0;
  for (const n of nodes) {
    let ns, ne, cs, ce;
    if (useBytes) { if (n.sb == null || n.eb == null) continue; [ns, ne, cs, ce] = [n.sb, n.eb, span[0], span[1]]; }
    else { const o = offsetFor(n); if (o == null || n.ls == null || c.ls == null) continue; [ns, ne, cs, ce] = [n.ls + o, n.le + o + 1, c.ls, c.le + 1]; }
    if (ne <= cs || ns >= ce) continue;
    if (ns === cs && ne === ce) exact++;
    if (ns >= cs && ne <= ce) inside.push(n);
    else if (ns <= cs && ne >= ce) encl.push(n);
    else partial++;
  }
  const size = (n) => (n.eb ?? n.le) - (n.sb ?? n.ls);
  const relation = exact ? 'EXACT_SPAN' : inside.length ? 'NODE_INSIDE_CHUNK' : encl.length ? 'CHUNK_INSIDE_NODE' : partial ? 'PARTIAL_ONLY' : 'NO_OVERLAP';
  const decl = [...encl].filter((n) => DECL.test(n.kind)).sort((x, y) => size(x) - size(y))[0] ?? [...inside].filter((n) => DECL.test(n.kind)).sort((x, y) => size(y) - size(x))[0] ?? null;
  return { basis: useBytes ? 'BYTES' : 'LINES', relation, decl };
}

// 5. Stable symbol: a symbol version with the same source_ref and revision that names the node or has its byte span.
function stableSymbol(c, n) {
  const all = symByRef.get(c.p) ?? [];
  const same = all.filter((s) => norm(s.rev) === c.rev);
  if (!same.length) return { status: all.length ? 'SYMBOL_VERSION_REVISION_DIFFERS' : 'NO_SYMBOL_VERSION_FOR_PATH' };
  const hit = same.filter((s) => (s.node && s.node === n.id) || (s.bs != null && Number(s.bs) === n.sb && Number(s.be) === n.eb));
  const sids = new Set(hit.map((s) => s.sid));
  if (sids.size === 1) return { status: 'RESOLVED', sid: [...sids][0] };
  if (sids.size) return { status: 'AMBIGUOUS' };
  // Qualified second rule: same name and end byte, and the only extra bytes on disk are a TypeScript export modifier.
  const f = file(c.p);
  if (f && f.hash === c.rev && n.sb != null) {
    const leaf = (v) => String(v ?? '').split(/[.#:]/).pop();
    const lead = new Set(same.filter((s) => leaf(s.q) === leaf(n.sym) && Number(s.be) === n.eb && Number(s.bs) < n.sb
      && /^export\s+(default\s+)?(declare\s+)?$/.test(f.buf.subarray(Number(s.bs), n.sb).toString('utf8'))).map((s) => s.sid));
    if (lead.size === 1) return { status: 'RESOLVED_EXPORT_PREFIX', sid: [...lead][0] };
    if (lead.size > 1) return { status: 'AMBIGUOUS' };
  }
  return { status: 'NO_SPAN_OR_NODE_MATCH' };
}

const overlap = {}, spanWhy = {}, symbol = {}, kindsInside = {};
const samples = {};
for (const k of ['A', 'B']) {
  overlap[k] = {}; symbol[k] = {};
  for (const c of cohorts[k]) {
    const { span, why } = chunkSpan(c);
    inc(spanWhy, why);
    const a = attribute(c, span);
    inc(overlap[k], `${a.basis}:${a.relation}`);
    if (a.decl) {
      inc(kindsInside, a.decl.kind);
      const s = stableSymbol(c, a.decl);
      inc(symbol[k], s.status);
      if (s.status.startsWith('RESOLVED') && (samples[k] ??= []).length < 3) samples[k].push({ chunk: c.id, path: c.p, lines: [c.ls, c.le], basis: a.basis, relation: a.relation, node: a.decl.id, stableSymbolId: s.sid });
    } else inc(symbol[k], 'NO_DECLARATION');
  }
}

// 6. Cohort C: which side is stale. D: what has no syntax rows at all.
const cReasons = {}, cParsers = {};
for (const c of cohorts.C) {
  const nodes = byPath.get(c.p), f = file(c.p);
  const revs = new Set(nodes.map((n) => n.rev).filter(Boolean));
  let why;
  if (!c.rev) why = 'CHUNK_HAS_NO_REVISION';
  else if (!revs.size) why = nodes.some((n) => n.h) ? 'AST_HAS_CONTENT_HASH_BUT_NO_SOURCE_REVISION' : 'AST_HAS_NO_SOURCE_REVISION_OR_HASH';
  else if (!f) why = 'FILE_MISSING_ON_DISK';
  else if (f.hash === c.rev) why = 'CHUNK_CURRENT_AST_STALE';
  else if (revs.has(f.hash)) why = 'AST_CURRENT_CHUNK_STALE';
  else why = 'BOTH_DIFFER_FROM_DISK';
  inc(cReasons, why);
  if (f && c.rev && f.hash !== c.rev) for (const [name, h] of Object.entries(f.variants)) if (h === c.rev && h !== f.hash) inc(cReasons, `(chunk matches ${name} of disk)`);
  if (why === 'AST_HAS_CONTENT_HASH_BUT_NO_SOURCE_REVISION') {
    const hashes = new Set(nodes.map((n) => norm(n.h)).filter(Boolean));
    inc(cReasons, hashes.has(c.rev) ? '(content hash equals chunk revision)' : f && hashes.has(f.hash) ? '(content hash equals disk only)' : '(content hash matches neither)');
  }
  for (const p of new Set(nodes.map((n) => `${n.parser}|${n.pv ?? '-'}`))) inc(cParsers, p);
}
const d = { byExtension: {}, byTopDir: {}, byState: {}, files: new Set() };
for (const c of cohorts.D) {
  const f = file(c.p);
  inc(d.byExtension, path.extname(c.p));
  inc(d.byTopDir, c.p.split('/').slice(0, 2).join('/'));
  inc(d.byState, !f ? 'FILE_MISSING' : f.hash === c.rev ? 'DISK_MATCHES_CHUNK' : c.rev ? 'DISK_DIFFERS' : 'CHUNK_HAS_NO_REVISION');
  d.files.add(c.p);
}
// 7. Rows whose path is not on disk at the repository root: check the sveltekit-frontend/ prefix. Diagnostic only, never a join.
const legacy = {};
const prefixedInCohort = new Set(chunks.filter((c) => c.rev).map((c) => c.p));
for (const c of chunks) {
  if (file(c.p)) continue;
  const q = 'sveltekit-frontend/' + c.p, g = file(q);
  inc(legacy, 'chunks');
  inc(legacy, c.rev ? 'with_revision' : 'without_revision');
  inc(legacy, c.ls == null ? 'without_line_numbers' : 'with_line_numbers');
  if (!g) { inc(legacy, 'not_found_under_prefix'); continue; }
  const x = String(c.text ?? '').replace(/\r\n/g, '\n').trim();
  inc(legacy, x && g.buf.toString('utf8').replace(/\r\n/g, '\n').includes(x) ? 'text_found_in_prefixed_file' : 'text_not_found_in_prefixed_file');
  if (prefixedInCohort.has(q)) inc(legacy, 'prefixed_path_also_has_revisioned_chunks');
}

const top = (o, n = 12) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));

const report = {
  schema: 'atlas.eg2-ast-attribution-cohorts.v1', generatedAt: new Date().toISOString(), writesPerformed: false, canonicalAuthority: false,
  identity, cohorts: cohortSummary, lineOffsetToOneBased: lineOffset, chunkSpanStatus: spanWhy, overlap, declarationKinds: top(kindsInside),
  stableSymbol: symbol, samples, rootPathMissing: legacy, cohortC: { reasons: cReasons, parsers: top(cParsers) },
  cohortD: { files: d.files.size, byExtension: d.byExtension, byState: d.byState, byTopDir: top(d.byTopDir) },
};
fs.writeFileSync(outFile, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
