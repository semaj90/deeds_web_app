#!/usr/bin/env node
/**
 * Mock/stub candidate scan over git-tracked source files. Read-only apart from one new report file.
 * Every finding is an unverified text match. Import reachability follows literal relative and `$lib`
 * specifiers from SvelteKit entry files only: IMPORT_REACHABLE is not proof of execution, and
 * NOT_REACHED is not proof that a file is unused (computed imports, scripts, workers, other languages).
 *
 * Usage: node scripts/atlas/scan-incomplete-code-stubs-v2.mjs --out=.tmp/<new>.json [--max-findings=50000]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_V2 = 'atlas.incomplete-code-stubs-scan.v2';
const SOURCE_EXTENSIONS = new Set(['ts', 'mts', 'cts', 'tsx', 'js', 'mjs', 'cjs', 'jsx', 'svelte', 'py', 'go', 'rs', 'c', 'cc', 'cpp', 'h', 'hpp', 'cu', 'wgsl', 'proto', 'ps1', 'psm1', 'sh', 'sql']);
const EXCLUDED = /(^|\/)(node_modules|vendor|dist|build|build-[^/]+|\.?archive[sd]?|backups?|reports|\.svelte-kit|deeds_labs)(\/|$)|\.d\.ts$|\.min\.js$|(^|\/)\.env/i;
const TEST_PATH = /(^|\/)(tests?|__tests__|__mocks__|fixtures|e2e)(\/|$)|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$/i;
const GENERATED_PATH = /(^|\/)generated(\/|$)|\.pb\.go$|_pb2(_grpc)?\.py$/i;
export const PATTERNS = [
  ['NOT_IMPLEMENTED', /throw\s+new\s+Error\s*\(\s*['"`][^'"`]*not[ _-]?(yet[ _-])?implemented|raise\s+NotImplementedError|unimplemented!\s*\(|todo!\s*\(/i],
	['SYNTHETIC_FALLBACK_VECTOR', /fallback_?embedding|pseudo[-_ ]?(vector|embedding)|hash[-_ ]based[-_ ](vector|embedding)/i],
	// Whole words in any case (also split by `_`), then camelCase forms.
	['MOCK_OR_FAKE_IDENTIFIER', { test: (line) => /(?<![a-z])(?:mock|fake|dummy|stub)(?:s|ed|ing)?(?![a-z])/i.test(line) || /(?:[Mm]ock|[Ff]ake|[Dd]ummy|[Ss]tub)(?=[A-Z])|[a-z](?:Mock|Stub|Fake|Dummy)/.test(line) }],
  ['SIMULATED_OR_PLACEHOLDER_NOTE', /(\/\/|#|\/\*|\*)\s.*\b(simulat(e|ed|ion)|placeholder|hard-?coded (result|prediction|value|embedding)|no-?op fallback)\b/i],
  ['POSSIBLE_ZERO_VECTOR', /return\s+new\s+Float32Array\s*\(\s*\d+\s*\)|(new\s+Array|Array)\s*\(\s*(100|128|256|384|512|768)\s*\)\.fill\s*\(\s*0\s*\)|np\.zeros\s*\(\s*(100|128|256|384|512|768)\b/],
  ['SENTINEL_REVISION', /(source|workspace|model|graph)[_]?[Rr]evision['"]?\s*[:=]\s*['"`](unknown|todo|none|placeholder)['"`]/i],
  ['TODO_OR_FIXME', /\b(TODO|FIXME)\b/],
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const extensionOf = (file) => path.posix.extname(file).slice(1).toLowerCase();

/** One finding per matching line (first pattern in priority order), with byte offsets in the exact file bytes. */
export function scanBytes(sourceRef, bytes) {
  const findings = [];
  const sourceRevision = `sha256:${sha256(bytes)}`;
  let start = 0;
  let line = 1;
  while (start < bytes.length) {
    let newline = bytes.indexOf(0x0a, start);
    if (newline === -1) newline = bytes.length;
    const end = newline > start && bytes[newline - 1] === 0x0d ? newline - 1 : newline;
    const text = bytes.subarray(start, end).toString('utf8');
    const match = PATTERNS.find(([, pattern]) => pattern.test(text));
    if (match) {
      findings.push({ sourceRef, sourceRevision, line, startByte: start, endByte: end, spanSha256: sha256(bytes.subarray(start, end)), category: match[0], verified: false });
    }
    start = newline + 1;
    line += 1;
  }
  return findings;
}

export function resolveSpecifier(from, specifier, files) {
  let base;
  if (specifier.startsWith('./') || specifier.startsWith('../')) base = path.posix.join(path.posix.dirname(from), specifier);
  else if (specifier === '$lib' || specifier.startsWith('$lib/')) base = `sveltekit-frontend/src/lib${specifier.slice(4)}`;
  else return null;
  base = base.split('?')[0];
  const swapped = base.replace(/\.(m?)js$/, '.$1ts');
  for (const candidate of [base, swapped, ...['.ts', '.mts', '.mjs', '.js', '.svelte', '.svelte.ts', '/index.ts', '/index.js'].map((s) => base + s)]) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"\n]+)['"]/gm;
export const isEntry = (file) => /^sveltekit-frontend\/src\/(routes\/.*\/?\+(page|layout|server|error)(\.server)?\.(ts|js|svelte)|hooks(\.server|\.client)?\.ts|service-worker\.ts)$/.test(file);

export function reachableFromEntries(files, read) {
  const seen = new Set([...files].filter(isEntry));
  const queue = [...seen];
  while (queue.length) {
    const current = queue.pop();
    const text = read(current);
    if (text === null) continue;
    for (const found of text.matchAll(IMPORT)) {
      const target = resolveSpecifier(current, found[1], files);
      if (target && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return seen;
}

export function classifyPath(file, reached) {
  if (TEST_PATH.test(file)) return 'TEST_PATH';
  if (GENERATED_PATH.test(file)) return 'GENERATED_PATH';
  if (reached.has(file)) return 'IMPORT_REACHABLE_FROM_APP_ENTRY';
  if (file.startsWith('sveltekit-frontend/src/')) return 'APP_SOURCE_NOT_REACHED';
  return 'UNVERIFIED';
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const out = option('out');
  const maxFindings = Number(option('max-findings') ?? 50000);
  if (!out || !path.resolve(root, out).startsWith(path.join(root, '.tmp') + path.sep)) throw new Error('--out=<new file under .tmp/> is required');

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 256 * 1024 * 1024 }).toString('utf8').split('\0').filter(Boolean);
  const inventory = { tracked: tracked.length, scanned: 0, excludedPath: 0, unsupportedByExtension: {}, unreadable: [], tooLargeOrBinary: 0 };
  const contents = new Map();
  for (const file of tracked) {
    const extension = extensionOf(file) || '(none)';
    if (!SOURCE_EXTENSIONS.has(extension)) { inventory.unsupportedByExtension[extension] = (inventory.unsupportedByExtension[extension] ?? 0) + 1; continue; }
    if (EXCLUDED.test(file)) { inventory.excludedPath += 1; continue; }
    let bytes;
    try { bytes = fs.readFileSync(path.join(root, file)); } catch (error) { inventory.unreadable.push({ file, code: error.code ?? 'READ_FAILED' }); continue; }
    if (bytes.length > 2_000_000 || bytes.includes(0)) { inventory.tooLargeOrBinary += 1; continue; }
    contents.set(file, bytes);
  }
  inventory.scanned = contents.size;

  const files = new Set(contents.keys());
  const reached = reachableFromEntries(files, (file) => contents.get(file)?.toString('utf8') ?? null);
  const all = [];
  for (const [file, bytes] of [...contents].sort(([a], [b]) => a.localeCompare(b))) {
    for (const finding of scanBytes(file, bytes)) all.push({ ...finding, pathClass: classifyPath(file, reached) });
  }
  const tally = (key) => all.reduce((acc, f) => ((acc[f[key]] = (acc[f[key]] ?? 0) + 1), acc), {});
  const matrix = all.reduce((acc, f) => (((acc[f.pathClass] ??= {})[f.category] = (acc[f.pathClass][f.category] ?? 0) + 1), acc), {});
  const appSource = [...files].filter((f) => f.startsWith('sveltekit-frontend/src/') && !TEST_PATH.test(f) && /\.(ts|js|svelte)$/.test(f));
  const report = {
    schema: SCHEMA_V2, createdAt: new Date().toISOString(), inventory,
    reachability: { entryFiles: [...files].filter(isEntry).length, appSourceFiles: appSource.length, importReachable: appSource.filter((f) => reached.has(f)).length,
      notReached: appSource.filter((f) => !reached.has(f)).sort() },
    totalFindings: all.length, returnedFindings: Math.min(all.length, maxFindings), truncated: all.length > maxFindings,
    byCategory: tally('category'), byPathClass: tally('pathClass'), byPathClassAndCategory: matrix,
    findings: all.slice(0, maxFindings),
    runtimeReachabilityProven: false, mutationAllowed: false, admissionAuthorized: false, writesPerformed: false, canonicalAuthority: false,
  };
  fs.mkdirSync(path.dirname(path.resolve(root, out)), { recursive: true });
  fs.writeFileSync(path.resolve(root, out), JSON.stringify(report, null, 1) + '\n', { flag: 'wx' });
  const { notReached, ...reachability } = report.reachability;
  console.log(JSON.stringify({ scanned: inventory.scanned, excludedPath: inventory.excludedPath, unreadable: inventory.unreadable.length, tooLargeOrBinary: inventory.tooLargeOrBinary, reachability: { ...reachability, notReached: notReached.length }, totalFindings: report.totalFindings, truncated: report.truncated, byCategory: report.byCategory, byPathClass: report.byPathClass, reachableByCategory: matrix.IMPORT_REACHABLE_FROM_APP_ENTRY }, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
