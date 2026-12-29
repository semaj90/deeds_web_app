#!/usr/bin/env node
/**
 * Inline evidence receipts: [ ] open, [~] partial, [x] finished.
 * The marker is derived from citations that verify against the file on disk; no caller or model can set it.
 * It states evidence coverage, not that a task is done, and it never edits tasks.md.
 * Receipts are an append-only JSONL log under .tmp/. Excerpts match the DSPy recommend request shape.
 *
 *   node scripts/atlas/evidence-receipt-v1.mjs add --task=ID --claim-id=C1 --claim="text" --needs=code,test --cite=code:path:10-20
 *   node scripts/atlas/evidence-receipt-v1.mjs list --task=ID
 *   node scripts/atlas/evidence-receipt-v1.mjs context --task=ID --query="what next?"
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MARKERS = { open: ' ', partial: '~', finished: 'x' };
const SECRET = /(^|\/)(\.env[^/]*|\.secrets)(\/|$)|\.(pem|key)$/i;
const sha256 = (v) => createHash('sha256').update(v).digest('hex');

function resolveSource(root, relative) {
  const clean = relative.replace(/\\/g, '/');
  if (SECRET.test(clean)) throw new Error(`EVIDENCE_PATH_REFUSED:${clean}`);
  const base = realpathSync(root);
  const file = path.resolve(base, clean);
  if (!existsSync(file)) return null;
  const real = path.relative(base, realpathSync(file)).replace(/\\/g, '/');
  if (real.startsWith('..') || path.isAbsolute(real) || SECRET.test(real)) throw new Error(`EVIDENCE_PATH_REFUSED:${clean}`);
  return { file, relative: clean };
}

const sliceLines = (bytes, start, end) => bytes.toString('utf8').split(/\r?\n/).slice(start - 1, end).join('\n');

export function cite(root, { need, path: relative, startLine, endLine }) {
  const source = resolveSource(root, relative);
  if (!source) throw new Error(`EVIDENCE_FILE_MISSING:${relative}`);
  const bytes = readFileSync(source.file);
  const total = bytes.toString('utf8').split(/\r?\n/).length;
  if (!(Number.isInteger(startLine) && Number.isInteger(endLine) && startLine >= 1 && endLine >= startLine && endLine <= total && endLine - startLine < 200)) {
    throw new Error(`EVIDENCE_RANGE_INVALID:${relative}:${startLine}-${endLine}`);
  }
  const text = sliceLines(bytes, startLine, endLine);
  if (!text.trim()) throw new Error(`EVIDENCE_EMPTY:${relative}:${startLine}-${endLine}`);
  return { need, ref: `${source.relative}#L${startLine}-L${endLine}`, path: source.relative, sha256: sha256(bytes), startLine, endLine, textSha256: sha256(text) };
}

/** Re-read the file. Any change to it makes the citation stale. */
export function verify(root, e) {
  const source = resolveSource(root, e.path);
  if (!source) return { ok: false, reason: 'FILE_MISSING' };
  const bytes = readFileSync(source.file);
  if (sha256(bytes) !== e.sha256) return { ok: false, reason: 'SOURCE_CHANGED' };
  const text = sliceLines(bytes, e.startLine, e.endLine);
  return sha256(text) === e.textSha256 ? { ok: true, text } : { ok: false, reason: 'SPAN_MISMATCH' };
}

export function evaluate(root, receipt) {
  const checked = receipt.evidence.map((e) => ({ e, ...verify(root, e) }));
  const covered = new Set(checked.filter((c) => c.ok).map((c) => c.e.need));
  const missing = receipt.needs.filter((n) => !covered.has(n));
  const status = missing.length === 0 ? 'finished' : missing.length === receipt.needs.length ? 'open' : 'partial';
  return { status, marker: `[${MARKERS[status]}]`, missing, verified: checked.filter((c) => c.ok), stale: checked.filter((c) => !c.ok).map((c) => ({ ref: c.e.ref, reason: c.reason })) };
}

export function logPath(root, taskId) {
  if (!/^[\w.-]{1,80}$/.test(taskId)) throw new Error('TASK_ID_INVALID');
  return path.join(root, '.tmp/atlas/evidence-receipts', `${taskId}.jsonl`);
}

/** Latest receipt per claim, in first-seen order. */
export function readReceipts(root, taskId) {
  const file = logPath(root, taskId);
  if (!existsSync(file)) return [];
  const latest = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const receipt = JSON.parse(line);
    latest.set(receipt.claimId, receipt);
  }
  return [...latest.values()];
}

export function record(root, { taskId, claimId, claim, needs, citations }) {
  if (!claimId || !claim?.trim() || !needs?.length) throw new Error('RECEIPT_NEEDS_CLAIM_AND_NEEDS');
  const unknown = citations.find((c) => !needs.includes(c.need));
  if (unknown) throw new Error(`CITATION_NEED_UNKNOWN:${unknown.need}`);
  const body = { schema: 'atlas.inline-evidence-receipt.v1', authority: 'PROPOSAL_ONLY', taskId, claimId, claim: claim.trim(), needs, evidence: citations.map((c) => cite(root, c)) };
  const eventId = sha256(JSON.stringify(body));
  const file = logPath(root, taskId);
  const previous = readReceipts(root, taskId).find((r) => r.claimId === claimId);
  const appended = previous?.eventId !== eventId;
  if (appended) {
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ ...body, eventId, at: new Date().toISOString() })}\n`);
  }
  return { appended, eventId, ...evaluate(root, body) };
}

/** Concatenate receipts into bounded prompt context. Evidence text is re-read now, so stale citations drop out. */
export function buildContext(root, taskId, { query, maxExcerpts = 8, maxChars = 24_000 } = {}) {
  const rows = readReceipts(root, taskId).map((r) => ({ receipt: r, ...evaluate(root, r) }));
  if (!rows.length) throw new Error('NO_RECEIPTS');
  const rank = { partial: 0, finished: 1, open: 2 };
  const ordered = [...rows].sort((a, b) => rank[a.status] - rank[b.status]);
  // One citation per claim first, then the rest, so a single claim cannot fill the budget.
  const queue = [...ordered.flatMap((r) => r.verified.slice(0, 1)), ...ordered.flatMap((r) => r.verified.slice(1))];
  const excerpts = [];
  const included = new Map();
  const omitted = [];
  let chars = 0;
  for (const { e, text } of queue) {
    if (included.has(e.ref)) continue;
    if (excerpts.length >= maxExcerpts || chars + text.length > maxChars) { omitted.push(e.ref); continue; }
    chars += text.length;
    included.set(e.ref, `E${excerpts.length + 1}`);
    excerpts.push({ path: e.path, sha256: e.sha256, startLine: e.startLine, endLine: e.endLine, text });
  }
  const lines = rows.map((r) => {
    const tags = [...new Set(r.verified.map((v) => included.get(v.e.ref)).filter(Boolean))].map((t) => `[${t}]`).join('');
    const gap = r.missing.length ? ` (missing: ${r.missing.join(', ')})` : '';
    const stale = r.stale.length ? ` (stale: ${r.stale.map((s) => `${s.ref} ${s.reason}`).join('; ')})` : '';
    return `- ${r.marker} ${r.receipt.claimId}: ${r.receipt.claim} ${tags}${gap}${stale}`.trim();
  });
  const taskContext = [...lines, ...[...included].map(([ref, tag]) => `${tag} = ${ref}`)].join('\n');
  const allowedEvidenceRefs = [...included.keys()];
  if (!allowedEvidenceRefs.length) throw new Error('NO_VERIFIED_EVIDENCE');
  return {
    request: {
      schema: 'atlas.dspy-recommend-request.v1', authority: 'PROPOSAL_ONLY',
      contextManifestChecksum: `sha256:${sha256(JSON.stringify([taskContext, excerpts]))}`,
      taskId, query: query || `What is the next step for ${taskId}?`, taskContext, params: {}, keywords: [], tuples: [], excerpts,
      allowedTargetCandidateIds: [...new Set(excerpts.map((x) => x.path))], allowedEvidenceRefs,
    },
    counts: Object.fromEntries(Object.keys(MARKERS).map((s) => [s, rows.filter((r) => r.status === s).length])),
    omitted,
  };
}

function main([command, ...args]) {
  const all = (flag) => args.filter((a) => a.startsWith(`--${flag}=`)).map((a) => a.slice(flag.length + 3));
  const one = (flag) => all(flag)[0];
  const taskId = one('task');
  if (!taskId) throw new Error('usage: add|list|context --task=ID');
  if (command === 'add') {
    const citations = all('cite').map((text) => {
      const m = /^([\w-]+):(.+):(\d+)-(\d+)$/.exec(text);
      if (!m) throw new Error(`CITE_FORMAT:${text}`);
      return { need: m[1], path: m[2], startLine: Number(m[3]), endLine: Number(m[4]) };
    });
    const out = record(ROOT, { taskId, claimId: one('claim-id'), claim: one('claim'), needs: (one('needs') ?? '').split(',').filter(Boolean), citations });
    console.log(JSON.stringify({ appended: out.appended, marker: out.marker, status: out.status, missing: out.missing }));
  } else if (command === 'list') {
    for (const r of readReceipts(ROOT, taskId)) console.log(`${evaluate(ROOT, r).marker} ${r.claimId}: ${r.claim}`);
  } else if (command === 'context') {
    console.log(JSON.stringify(buildContext(ROOT, taskId, { query: one('query') }), null, 2));
  } else throw new Error('usage: add|list|context --task=ID');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
