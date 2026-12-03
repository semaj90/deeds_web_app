/**
 * Parallel `rg` + `awk`-style keyword/example extractor tied to Parent Atlas
 * end-to-end agentic patch recommendation & KMeans batch cohort planning (v1).
 *
 * Read-only (`canonicalAuthority: false`, `writesPerformed: false`).
 * Parses `rg -n --no-heading` lines (`file:line:text`, equivalent to `awk -F:`)
 * and extracts ranked keywords, symbol candidates, and OBO concept IDs.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const STOP_WORDS = new Set([
  'const', 'return', 'import', 'export', 'async', 'await', 'function',
  'string', 'number', 'boolean', 'object', 'array', 'false', 'true',
  'null', 'undefined', 'from', 'with', 'that', 'this', 'into', 'when',
]);

const SYMBOL_RE = /\b([a-z][A-Za-z0-9]{4,48}V\d+)\b/g;
const OBO_ID_RE = /\b(ATLAS:\d{4,6})\b/g;
const IDENT_RE = /\b([a-z][a-z0-9_-]{3,40})\b/g;

/**
 * Pure awk-style reducer over `rg -n --no-heading` output lines (`file:line:text`).
 * Equivalent to `awk -F: '{ path=$1; line=$2; text=$3... }'`.
 */
export function extractAwkStyleKeywordsFromRgLinesV1(
  lines,
  { maxKeywords = 24, maxSymbols = 8, maxFiles = 20 } = {},
) {
  const keywordCounts = new Map();
  const symbolCounts = new Map();
  const oboConceptIds = new Set();
  const fileHits = new Map();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // awk -F: equivalent: split on first two colons (handles Windows C:\ paths too)
    const match = line.match(/^(.+?):(\d+):(.*)$/);
    if (!match) continue;

    const filePath = match[1].replaceAll('\\', '/');
    const text = match[3];
    fileHits.set(filePath, (fileHits.get(filePath) ?? 0) + 1);

    for (const symMatch of text.matchAll(SYMBOL_RE)) {
      const sym = symMatch[1];
      symbolCounts.set(sym, (symbolCounts.get(sym) ?? 0) + 1);
    }
    for (const oboMatch of text.matchAll(OBO_ID_RE)) {
      oboConceptIds.add(oboMatch[1]);
    }
    for (const idMatch of text.toLowerCase().matchAll(IDENT_RE)) {
      const token = idMatch[1];
      if (STOP_WORDS.has(token)) continue;
      keywordCounts.set(token, (keywordCounts.get(token) ?? 0) + 1);
    }
  }

  const sortByFreq = (map, limit) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([k, count]) => ({ token: k, count }));

  return {
    schema: 'atlas.rg-awk-keywords.v1',
    filesMatched: sortByFreq(fileHits, maxFiles).map((x) => ({
      sourceRef: x.token,
      hits: x.count,
    })),
    keywords: sortByFreq(keywordCounts, maxKeywords).map((x) => x.token),
    symbols: sortByFreq(symbolCounts, maxSymbols).map((x) => x.token),
    oboConceptIds: [...oboConceptIds].sort(),
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

/**
 * Runs bounded parallel `rg` queries across target directories (`Promise.all`)
 * and reduces them via `extractAwkStyleKeywordsFromRgLinesV1`.
 */
export async function runParallelRgKeywordSearchV1({
  pattern,
  roots,
  cwd,
  maxCountPerFile = 5,
  timeoutMs = 8000,
}) {
  if (!pattern || !pattern.trim()) throw new Error('RG_PATTERN_REQUIRED');
  if (!Array.isArray(roots) || roots.length === 0) throw new Error('RG_ROOTS_REQUIRED');

  const settled = await Promise.all(
    roots.map(async (rootDir) => {
      try {
        const { stdout } = await execFileAsync(
          'rg',
          ['-n', '--no-heading', '--max-count', String(maxCountPerFile), pattern, rootDir],
          { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
        );
        return { rootDir, lines: stdout.split(/\r?\n/), error: null };
      } catch (err) {
        // rg exits with code 1 when 0 matches are found
        if (err && typeof err === 'object' && err.code === 1) {
          return { rootDir, lines: [], error: null };
        }
        return {
          rootDir,
          lines: [],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const allLines = settled.flatMap((s) => s.lines);
  const reduced = extractAwkStyleKeywordsFromRgLinesV1(allLines);
  return {
    ...reduced,
    pattern,
    rootsQueried: settled.map((s) => ({
      rootDir: s.rootDir,
      lineCount: s.lines.filter(Boolean).length,
      error: s.error,
    })),
  };
}
