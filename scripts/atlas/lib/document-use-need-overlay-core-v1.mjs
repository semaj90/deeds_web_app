// Pure helpers for scripts/atlas/document-governance-use-need-overlay-v1.mjs (unit-tested separately).
import path from 'node:path';

export const EXCLUDED = /^(\.archive|docs\/archive|deeds_labs)\//;
export const isReceiptPath = (p) => /(^|\/)(reports|docs\/reports|\.tmp)\//.test(p) || /^docs\/(audit|audits)\//.test(p);
export const isOpenspec = (p) => /(^|\/)openspec\//.test(p);
export const isTaskLedger = (p) => isOpenspec(p) && p.endsWith('/tasks.md');
export const isInstruction = (p) =>
  /(^|\/)(CLAUDE|AGENTS|claude|codex|GEMINI)\.md$/.test(p) || /^\.(claude|opencode|codex|agents)\//.test(p) || /SKILL\.md$/.test(p);
// Generated retrieval cards and vendored doc corpora are consumed by folder/glob, not by filename reference.
export const isGeneratedOrCorpus = (p) =>
  /(^|\/)LLMS\.md$/.test(p) || /^\.okf\/docs\//.test(p) || /^docs\/\.okf\//.test(p) ||
  /(^|\/)obsidian-vault\//.test(p) || /^data\/external-docs\//.test(p);
export const isCode = (p) => /\.(m?[jt]s|mts|cts|svelte|py|go|ps1|sh|bat|ya?ml|toml)$/.test(p) || /(^|\/)package\.json$/.test(p) || /^\.vscode\//.test(p);
export const isReceiptFormat = (p) => /\.(json|ndjson|jsonl|html|csv)$/.test(p);

// Backslash included so Windows-style references (docs\x.md) are captured.
export const MD_TOKEN_PATTERN = '[A-Za-z0-9_.@/\\\\-]+\\.md';
// Receipt formats are excluded: not live use, and including them overflows the buffer (~4M lines).
export const GREP_PATHSPEC = ['--', '.', ':!.archive', ':!docs/archive', ':!*.json', ':!*.ndjson', ':!*.jsonl', ':!*.html', ':!*.csv', ':!docs/reports', ':!reports'];

/** Normalise one reference token: Windows separators, leading ./ and agent include prefix (@AGENTS.md). */
export function normalizeRefToken(tok) {
  return tok.replace(/\\/g, '/').replace(/^@+/, '').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
}

/** Runs the reference grep through an injected git runner. Fails loudly on empty or truncated output. */
export function runReferenceGrep(git) {
  let out;
  try {
    out = git(['grep', '-I', '-oE', MD_TOKEN_PATTERN, ...GREP_PATHSPEC]);
  } catch (e) {
    if (e?.status !== 1) throw new Error(`REFERENCE_GREP_FAILED:${e?.code ?? e?.status ?? 'unknown'}`); // e.g. ENOBUFS truncation
    out = '';
  }
  if (typeof out !== 'string' || !out.trim()) throw new Error('REFERENCE_GREP_EMPTY: refusing to classify everything as unreferenced');
  return out;
}

export function makeResolver(docs) {
  const docSet = new Set(docs);
  const byBase = new Map();
  const bySuffix = new Map();
  const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
  for (const d of docs) {
    push(byBase, path.posix.basename(d), d);
    const parts = d.split('/');
    for (let i = 1; i < parts.length - 1; i++) push(bySuffix, parts.slice(i).join('/'), d);
  }
  return (rawTok, from) => {
    const t = normalizeRefToken(rawTok);
    if (t.includes('/')) {
      if (docSet.has(t)) return [t];
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(from.replace(/\\/g, '/')), t));
      if (docSet.has(rel)) return [rel];
      return bySuffix.get(t) ?? [];
    }
    return byBase.get(t) ?? [];
  };
}

/** Which inbound bucket a referencing file falls into. */
export function referenceBucket(from) {
  if (isTaskLedger(from)) return 'taskLedgers';
  if (isInstruction(from)) return 'instructions';
  if (isReceiptPath(from) || isReceiptFormat(from)) return 'receipts';
  if (isCode(from)) return 'code';
  return 'docs';
}
