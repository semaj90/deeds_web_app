#!/usr/bin/env node
/**
 * Fast AST Codebase Indexer — 20-Gate Deep Audit
 *
 * CPU-only, no GPU required. Scans source files via regex heuristics and writes:
 *   - Redis  code:index:* keys (6h TTL)
 *   - Redis  wiki:note:dir:* keys (24h TTL) — consumed by ACE KAG directory context
 *   - docs/graph/codebase-graph.json — machine-readable full index
 *   - docs/graph/codebase-graph.md  — graph plan (--write-plan)
 *   - docs/graph/codebase-map.md    — human-readable directory + deep audit map
 *
 * Usage:
 *   node scripts/index-codebase-fast.mjs [--write-plan] [--skip-redis] [--src <dir>] [--publish-canonical]
 *
 * Publication safety (2026-08-09): by default every run is a PROBE — output goes to
 * docs/reports/graph-probes/<runId>.{json,md}, canonical docs/graph/codebase-graph.json
 * is never touched. Pass --publish-canonical AND run with the true full-repo scope
 * (no --src, no --no-extra-index-dirs) to publish canonically; canonical publishes
 * take a single-writer lock (docs/graph/.codebase-graph.lock) and write via
 * temp-file + validate + atomic rename, so an interrupted/killed/orphaned run
 * cannot leave a corrupted or partial canonical artifact.
 *
 * ACE source priority:
 *   Qdrant > ACP > hg:edge/SOM/Neo4j > fast-ast (score cap 0.07) > static scan
 *
 * 20-Gate Audit:
 *   G1  Static ESM imports          G11 Hardcoded localhost/port
 *   G2  Dynamic imports             G12 Type-only imports (import type)
 *   G3  Barrel re-exports           G13 Dead exports (exported, never imported)
 *   G4  Auth guard                  G14 Svelte 5 rune compliance (4 sub-checks)
 *   G5  Zod validation              G15 SSR safety (window/document/localStorage)
 *   G6  Route handler methods       G16 Test file pairing
 *   G7  Drizzle schema refs         G17 Error handling (try/catch or safe())
 *   G8  TODO/FIXME markers          G18 Route depth + param extraction
 *   G9  Line count                  G19 Import fan-in (how many files import this)
 *   G10 Component sub-imports       G20 Cyclic import risk (mutual dependency pairs)
 */

import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { analyzeRouteHandlers } from '../../scripts/atlas/lib/route-handler-ast-analyzer-v1.mjs';
import {
  canonicalPublishBlockerV1,
  isExplicitlyExcludedIndexDirectoryV1,
  isSvelteKitSourcePathV1,
  isWithinIndexedFileSizeLimitV1,
} from './lib/index-codebase-fast-contract-v1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SVELTEKIT_ROOT = path.resolve(__dirname, '..');
const PARENT_ROOT    = path.resolve(SVELTEKIT_ROOT, '..');

// Default to SvelteKit root, but if we see deeds-web-app style dirs in parent, use that.
const IS_DEEDS_APP = fs.existsSync(path.resolve(PARENT_ROOT, 'simd-bridge')) || fs.existsSync(path.resolve(PARENT_ROOT, 'services'));
const ROOT         = IS_DEEDS_APP ? PARENT_ROOT : SVELTEKIT_ROOT;
const SRC_DIR      = path.resolve(SVELTEKIT_ROOT, 'src');
const GRAPH_DIR    = path.resolve(SVELTEKIT_ROOT, 'docs', 'graph');

const WRITE_PLAN   = process.argv.includes('--write-plan');
const SKIP_REDIS   = process.argv.includes('--skip-redis');
const RESUME       = process.argv.includes('--resume');    // gradient checkpoint resume
const RUN_TSC      = process.argv.includes('--tsc');       // inline tsc diagnostic cache
const NO_EXTRA_INDEX_DIRS = process.argv.includes('--no-extra-index-dirs');
const SRC_OVERRIDE = (() => {
  const idx = process.argv.indexOf('--src');
  return idx !== -1 ? path.resolve(process.argv[idx + 1]) : null;
})();

// Graphify may provide an immutable, revision-addressed materialization. When
// present, scan it directly so the indexer cannot observe later checkout
// edits. Snapshot scans are intentionally probe-only; canonical publication
// still requires an explicit full-repository run from the normal root.
const SNAPSHOT_SOURCE_ROOT = process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_ROOT?.trim()
  ? path.resolve(process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_ROOT.trim())
  : null;
const SNAPSHOT_WORKSPACE_REVISION = process.env.ATLAS_GRAPHIFY_EXPECTED_WORKSPACE_REVISION?.trim() || null;
const scanRoot = SNAPSHOT_SOURCE_ROOT ?? SRC_OVERRIDE ?? ROOT;
const relativeRoot = SNAPSHOT_SOURCE_ROOT ?? ROOT;

// ── Publication safety (2026-08-09) ─────────────────────────────────────────────
// A forgotten/orphaned probe run (--src <small-dir>, wrapped in a `timeout` that
// does NOT actually kill the underlying Node process on this machine) silently
// overwrote the canonical docs/graph/codebase-graph.json with a 13-file result.
// Structural fix, not a convention: canonical publication now requires an
// explicit flag AND the true full-repo scope, is guarded by a single-writer
// lock, and is only reached via write-temp -> validate -> atomic rename. A
// scoped/probe run is therefore structurally incapable of touching the
// canonical file, regardless of flags, timeouts, or how it's killed.
const RUN_ID = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
const IS_CANONICAL_SCOPE = SNAPSHOT_SOURCE_ROOT === null && SRC_OVERRIDE === null && !NO_EXTRA_INDEX_DIRS;
const PUBLISH_CANONICAL_REQUESTED = process.argv.includes('--publish-canonical');
const CANONICAL_PUBLISH_BLOCKER = canonicalPublishBlockerV1({
  requested: PUBLISH_CANONICAL_REQUESTED,
  canonicalScope: IS_CANONICAL_SCOPE,
  workspaceRevision: SNAPSHOT_WORKSPACE_REVISION,
});
const PUBLISH_CANONICAL = PUBLISH_CANONICAL_REQUESTED && CANONICAL_PUBLISH_BLOCKER === null;
if (PUBLISH_CANONICAL_REQUESTED && !IS_CANONICAL_SCOPE) {
  console.warn(
    `⚠️  --publish-canonical requested but scope is not canonical (--src or --no-extra-index-dirs set) — ` +
    `downgraded to probe-only output. Canonical publication requires the true full-repo scope.`
  );
}
if (PUBLISH_CANONICAL_REQUESTED && CANONICAL_PUBLISH_BLOCKER === 'WORKSPACE_REVISION_REQUIRED') {
  console.error('❌ Refusing canonical publish: ATLAS_GRAPHIFY_EXPECTED_WORKSPACE_REVISION must pin the intended source revision.');
  process.exit(2);
}
const BUILD_DIR = path.resolve(SVELTEKIT_ROOT, 'docs', 'graph', '.build');
const LOCK_PATH  = path.resolve(SVELTEKIT_ROOT, 'docs', 'graph', '.codebase-graph.lock');
const PROBE_DIR  = path.resolve(SVELTEKIT_ROOT, 'docs', 'reports', 'graph-probes');

function isPidAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}

let lockAcquired = false;
if (PUBLISH_CANONICAL) {
  fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true });
  const lockPayload = {
    pid: process.pid, runId: RUN_ID, startedAt: new Date().toISOString(),
    scope: scanRoot, command: process.argv.join(' '),
  };
  try {
    fs.writeFileSync(LOCK_PATH, JSON.stringify(lockPayload, null, 2), { flag: 'wx' });
    lockAcquired = true;
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    const existing = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
    if (isPidAlive(existing.pid)) {
      console.error(
        `❌ Refusing canonical publish: lock held by live PID ${existing.pid} ` +
        `(run ${existing.runId}, started ${existing.startedAt}). Wait for it to finish or ` +
        `confirm it's dead and delete ${LOCK_PATH} manually.`
      );
      process.exit(1);
    }
    console.warn(
      `⚠️  Recovering stale lock: PID ${existing.pid} (run ${existing.runId}) is no longer alive. ` +
      `Taking over the lock for run ${RUN_ID}.`
    );
    fs.writeFileSync(LOCK_PATH, JSON.stringify({ ...lockPayload, recoveredFrom: existing }, null, 2));
    lockAcquired = true;
  }
  process.on('exit', () => {
    // Best-effort — does not run on SIGKILL. Stale-lock recovery above is the
    // real safety net for that case, not this handler.
    try { if (lockAcquired && fs.existsSync(LOCK_PATH)) fs.unlinkSync(LOCK_PATH); } catch {}
  });
}

// ── Gradient checkpoint constants ──────────────────────────────────────────────
const CHECKPOINT_KEY   = 'code:index:checkpoint:hashes';  // Redis set of done contentHashes
const CHECKPOINT_TTL   = 2 * 3600;                        // 2h — auto-expires after full run
const CHECKPOINT_EVERY = 200;                             // flush batch every N files

// ── .env loader (so REDIS_PASSWORD is available when run outside npm scripts) ─

for (const envCandidate of [
  path.resolve(SVELTEKIT_ROOT, '.env'),
  path.resolve(ROOT, '.env'),
]) {
  if (fs.existsSync(envCandidate)) {
    for (const line of fs.readFileSync(envCandidate, 'utf8').split('\n')) {
      const m = line.trimEnd().match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    break;
  }
}

// ── Redis (optional) ──────────────────────────────────────────────────────────

let redis = null;
if (!SKIP_REDIS) {
  try {
    const { default: Redis } = await import('ioredis');
    const _redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
    const _redisPw  = process.env.REDIS_PASSWORD || process.env.REDIS_PASS || undefined;
    const _u        = new URL(_redisUrl);
    redis = new Redis({
      host:                 _u.hostname || '127.0.0.1',
      port:                 Number(_u.port) || 6379,
      password:             _redisPw,
      lazyConnect:          true,
      connectTimeout:       3000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue:   false,
      retryStrategy:        () => null,
    });
    redis.on('error', () => {});
    await redis.connect();
    await redis.ping();
  } catch {
    console.warn('⚠️  Redis unavailable — skipping cache writes');
    try { redis?.disconnect(); } catch {}
    redis = null;
  }
}

const REDIS_TTL     = Number(process.env.CODE_INDEX_REDIS_TTL ?? 24 * 3600); // 24h default — file/tag/manifest keys
const WIKI_NOTE_TTL = 24 * 3600; // 24h — wiki:note:dir keys

async function rset(key, value, ttl = REDIS_TTL) {
  if (!redis) return;
  try {
    await redis.setex(key, ttl, typeof value === 'string' ? value : JSON.stringify(value));
  } catch { /* non-fatal */ }
}

async function rget(key) {
  if (!redis) return null;
  try {
    const v = await redis.get(key);
    if (!v) return null;
    try { return JSON.parse(v); } catch { return v; }
  } catch { return null; }
}

// KV cache stats — exposed in final summary so user sees cache impact
let cacheHits = 0, cacheMisses = 0;

// ── Gradient checkpoint: load prior-run hashes ────────────────────────────────
// --resume: skip files whose contentHash was checkpointed in a prior run.
// This lets an interrupted 3000-file scan continue from where it left off.
const checkpointHashes = new Set();
if (RESUME && redis) {
  try {
    const members = await redis.smembers(CHECKPOINT_KEY);
    for (const h of members) checkpointHashes.add(h);
    if (checkpointHashes.size > 0)
      console.log(`⏭️  Gradient checkpoint: resuming — skipping ${checkpointHashes.size} already-indexed files`);
  } catch { /* non-fatal */ }
}
let checkpointBatchCount = 0;
let checkpointPendingHashes = [];

async function flushCheckpoint() {
  if (!redis || checkpointPendingHashes.length === 0) return;
  try {
    await redis.sadd(CHECKPOINT_KEY, ...checkpointPendingHashes);
    await redis.expire(CHECKPOINT_KEY, CHECKPOINT_TTL);
    checkpointPendingHashes = [];
  } catch { /* non-fatal */ }
}

// ── TypeScript diagnostic cache (--tsc or pre-cached) ────────────────────────
// Reads per-directory error counts from Redis code:ts:diag:manifest (written by
// a prior --tsc run or by `npm run check:typescript`). Falls back to inline tsc
// if --tsc flag is set and no valid manifest exists.
const TS_DIAG_KEY = 'code:ts:diag:manifest';
const TS_DIAG_TTL = 2 * 3600; // 2h TTL — stale after 2 hours
let tsDiagByDir = {};  // dir → error count

async function loadTsDiagnostics() {
  if (SKIP_REDIS) return;
  const cached = await rget(TS_DIAG_KEY);
  if (cached && cached.generatedAt) {
    const age = Date.now() - new Date(cached.generatedAt).getTime();
    if (age < TS_DIAG_TTL * 1000) {
      tsDiagByDir = cached.byDir ?? {};
      const total = Object.values(tsDiagByDir).reduce((s, n) => s + n, 0);
      console.log(`📋 TS diagnostics (cached, ${Math.round(age/60000)}m old): ${total} errors across ${Object.keys(tsDiagByDir).length} dirs`);
      return;
    }
  }
  if (!RUN_TSC) {
    if (!cached) console.log('💡 Tip: run with --tsc to populate TypeScript error counts in wiki notes');
    return;
  }
  // Run tsc inline and cache results
  console.log('🔍 Running tsc --noEmit (caching results for 2h)…');
  const { spawnSync } = await import('child_process');
  const r = spawnSync('npx', ['tsc', '--noEmit', '--pretty', 'false'], {
    cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32',
    timeout: 120_000,
  });
  const lines = (r.stdout + r.stderr).split('\n');
  const byDir = {};
  for (const line of lines) {
    const m = line.match(/^([^(]+)\(\d+,\d+\):\s+error\s+TS/);
    if (!m) continue;
    const rel = m[1].replace(/\\/g, '/').replace(/^src\//, 'src/');
    const dir = rel.split('/').slice(0, -1).join('/');
    byDir[dir] = (byDir[dir] ?? 0) + 1;
  }
  tsDiagByDir = byDir;
  const total = Object.values(byDir).reduce((s, n) => s + n, 0);
  await rset(TS_DIAG_KEY, { byDir, generatedAt: new Date().toISOString(), total }, TS_DIAG_TTL);
  console.log(`✅ tsc: ${total} errors cached across ${Object.keys(byDir).length} dirs`);
}

await loadTsDiagnostics();

// ── File discovery ────────────────────────────────────────────────────────────

const EXTENSIONS   = new Set(['.ts', '.svelte', '.js', '.mjs', '.cjs', '.json']);
const EXCLUDE_DIRS = new Set([
  'node_modules', '.svelte-kit', 'build', 'dist', '.git', '__mocks__', '__tests__',
  'static', // WASM/ONNX/model binaries — not source
  '.cache', 'coverage', 'logs',
  // Non-source dirs that bloat the graph (gitignored archives, model weights, tooling artifacts)
  '.opencode', 'deeds_labs', 'granite-docling-258M', 'turbovec', 'models',
  '.tmp', 'llm', 'storage', 'lawpdfs', 'phase13graph_exportgenerator',
  '.svelte-error-fixes-backup', 'qdrant-windows', 'vscode-extension',
  // 2026-08-09: docker build context (48.5K files, no source) + untracked sites/
  // mirror (18.9K files) — neither is codebase source; walking them added
  // 10+ min of noise to every refresh and polluted the graph with non-source nodes.
  'docker', 'sites',
  // 2026-08-09: neschrom97/cards/ alone is 8,170 non-source JSON packet/card
  // data artifacts (NES/CHR97 cards, not code) — same class of noise as
  // .opencode/cards/ (already excluded via .opencode above).
  'neschrom97',
  // 2026-08-09: THE ACTUAL ROOT CAUSE of the multi-minute "stall" at a fixed
  // file-count checkpoint, found via slow-file instrumentation — Python
  // virtualenvs (root-level .venv/.venv-cu130/.venv-gemma4, and nested ones
  // like tools/agentic-research/.venv/) vendor third-party npm packages under
  // site-packages (e.g. Patchright/Playwright's browser-recorder UI bundle).
  // One such minified 313KB JS asset
  // (site-packages/patchright/driver/package/lib/vite/recorder/assets/
  // codeMirrorModule-*.js) took 18+ SECONDS to run this script's ~20 regexes
  // against — not a hang, just genuinely catastrophic regex cost against a
  // single huge minified blob that was never meant to be scanned as source.
  '.venv', 'venv', '.venv-cu130', '.venv-gemma4', 'site-packages',
  // Generated report/snapshot/worktree dirs (docs/reports & >10 MiB JSON enforced via index-codebase-fast-contract-v1)
  'graphify', '.claude',
]);

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relFromRoot = path.relative(relativeRoot, full).replace(/\\/g, '/');
    if (EXCLUDE_DIRS.has(entry.name) || isExplicitlyExcludedIndexDirectoryV1(relFromRoot) || relFromRoot === 'src') continue;
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (EXTENSIONS.has(path.extname(entry.name))) {
      yield full;
    }
  }
}

// ── Regex patterns ────────────────────────────────────────────────────────────

// G1 — static ESM imports
const RE_IMPORT      = /import\s+(?:type\s+)?(?:\{[^}]*\}|[\w*]+(?:\s+as\s+\w+)?)\s+from\s+['"]([^'"]+)['"]/g;
// G1b — type-only imports with capture (erased at compile time, do not create runtime cycles)
const RE_TYPE_IMPORT_PATH = /import\s+type\s+(?:\{[^}]*\}|[\w*]+(?:\s+as\s+\w+)?)\s+from\s+['"]([^'"]+)['"]/g;
// G2 — dynamic imports
const RE_DYN_IMPORT  = /(?:await\s+)?import\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
const RE_DYN_VAR     = /@vite-ignore/;
// G3 — barrel re-exports
const RE_REEXPORT    = /export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g;
// G4 — auth guard (locals.user, cast pattern, requireAuth, getSession, DEV_BYPASS)
// Also treat (app)/ routes as auth-guarded — layout.server.ts enforces redirect
// "Auth" here is broader than locals.user — it includes any access gate that
// blocks the handler from running in production. `if (!dev) return 403` is a
// valid gate (route is dev-only, returns 403 in prod) so we accept it.
const RE_AUTH        = /locals\.user|requireAuth|requireUser|requireUserOrService|getSession|DEV_BYPASS_AUTH|\(locals\s+as\s+\{|if\s*\(\s*!\s*dev\s*\)|process\.env\.\w*AUTH_TOKEN|MCP_AUTH_TOKEN/;
function isLayoutGuarded(relInSvelteKit) {
  // Routes under (app)/ are protected by +layout.server.ts auth redirect
  return relInSvelteKit.includes('/routes/(app)/') || relInSvelteKit.includes('/routes/(admin)/');
}
// G5 — Zod validation (direct z.*, zod import, named schema from $lib/schemas, or .safeParse/.parse call)
const RE_ZOD         = /\bz\.\w+|from\s+['"]zod['"]|zodSchema|zod\(|from\s+['"][^'"]*\/schemas\/|\.safeParse\(|\.parse\(|Schema\s*=\s*z\./;
// G6 — route handlers (both const and function form)
const RE_ROUTE_H     = /export\s+(?:(?:async\s+)?function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
// G7 — Drizzle schema refs
const RE_DRIZZLE     = /\b(pgTable|mysqlTable|sqliteTable|InferSelect|InferInsert|drizzle)\b/g;
// G8 — TODO/FIXME
const RE_TODO        = /\/\/\s*(TODO|FIXME|HACK|XXX)[:\s]/g;
// G10 — component sub-imports from svelte files
const RE_COMPONENT   = /<([A-Z][A-Za-z0-9]+)\s/g;
// G11 — hardcoded localhost / raw port references
// Match 'http://localhost:PORT' OR "http://127.0.0.1:PORT" but NOT inside an ENV.X ?? 'fallback' pattern
// (negative lookbehind for `?? `, which is the env-default pattern that's already wired through env.server.ts)
const RE_LOCALHOST   = /(?<!\?\?\s*)['"`](https?:\/\/(?:localhost|127\.0\.0\.1):\d+)/g;
const RE_RAW_PORT    = /:\s*(?:5432|6379|6333|9000|5672|50051|8090|11434|3040)\b/;
// G12 — type-only imports
const RE_TYPE_IMPORT = /import\s+type\s+/g;
// G14 — Svelte 4 anti-patterns
const RE_SV4_PROPS   = /\bexport\s+let\s+\w+/;
const RE_SV4_REACT   = /^\s*\$:[^:]/m;
const RE_SV4_EVENT   = /\bon:[a-z][a-z]+=\s*\{/;
const RE_SV4_DISPATCH= /createEventDispatcher\(\)/;
const RE_RUNE_IN_TS  = /\$(?:state|derived|effect|props)\s*[(<]/;
// G15 — SSR unsafe globals
// Match true global identifier usage: not preceded by `.` (property access like `dom.window.x` or string
// literals like `'test-document.pdf'`), alphanum, or `-` (so `document-embed`, `documents:`, `myDocument` don't match).
// Negative lookbehind (?<![.\w]) prevents `dom.window.x`, `dom.document.x`, etc. from triggering.
// Reject `?:` (TS optional field marker) and `:` (TS type annotation) which produce false positives like
// `document?: DocumentInfo` and `interface Foo { document: any }`.
const RE_SSR_UNSAFE  = /(?<![.\w])(window|document|localStorage|indexedDB|navigator)\.[a-zA-Z_$]/;
// Recognized SSR-safe markers: explicit guards, lifecycle hooks (run only in browser),
// reactive runes ($effect runs only browser-side), event handler functions ("function ... {" preceding window/document refs).
const RE_SSR_GUARD   = /typeof\s+(?:window|document|localStorage|sessionStorage|indexedDB|IndexedDB|navigator)\s*[!=]==?\s*['"]undefined['"]|\bonMount\b|\$effect\b|\bafterUpdate\b|\btick\s*\(|\bbrowser\s*[&|?]|import\.meta\.env\.SSR|from\s+['"]\$app\/environment['"]|export\s+const\s+ssr\s*=\s*false|window\.location\.href\s*=|setTimeout\s*\(\s*\(\s*\)\s*=>/;
// Server-only files cannot run in browser SSR context — they ARE the server.
// Also excludes scripts/ — those are Node.js build/test scripts, not SSR components.
const RE_SERVER_ONLY = /(?:^|\/)(?:hooks\.server\.ts|.+\.server\.(?:ts|js)|\+server\.ts|lib\/server\/|scripts\/)/;
// G17 — error handling
const RE_TRY_CATCH   = /\btry\s*\{/;
const RE_SAFE_FN     = /\bsafe\s*\(|\bloadError\b/;
// G18 — route params
const RE_ROUTE_PARAM = /\[([^\]]+)\]/g;
// Export names (for G13 dead export detection)
const RE_EXPORT_NAME = /export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|type|interface|enum)\s+([\w$]+)/g;
// G13 — named/default import bindings (the actual symbols consumed, not the module path).
// Fixed 2026-08-09: the prior implementation checked whether an export NAME string
// appeared as a substring of concatenated import PATHS (e.g. does 'user' appear in
// '/lib/user-service') — semantically meaningless and O(files × exports) besides.
const RE_NAMED_IMPORT_BLOCK = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"][^'"]+['"]/g;
const RE_DEFAULT_IMPORT_NAME = /import\s+(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\})?\s+from\s+['"][^'"]+['"]/g;
// Script block check for svelte components
const RE_SVELTE_SCRIPT = /<script[^>]*>/;

// ── Per-file metadata extraction (all 20 gates) ───────────────────────────────

function extractMeta(filePath, src) {
    const rel    = path.relative(relativeRoot, filePath).replace(/\\/g, '/');
  const ext    = path.extname(filePath);
  
  // Adjusted for consolidated repo: rel might start with sveltekit-frontend/
  const relInSvelteKit = rel.startsWith('sveltekit-frontend/') ? rel.slice('sveltekit-frontend/'.length) : rel;

  const isTest = /(?:^|\/)(?:tests?|e2e|integration|playwright)\//.test(rel)
              || rel.includes('.test.')
              || rel.includes('.spec.');
  const isRoute = relInSvelteKit.startsWith('src/routes/') && (
    relInSvelteKit.endsWith('+server.ts') || relInSvelteKit.endsWith('+page.server.ts') ||
    relInSvelteKit.endsWith('+page.svelte') || relInSvelteKit.endsWith('+layout.svelte')
  );
  const isServerRoute = isRoute && (relInSvelteKit.endsWith('+server.ts') || relInSvelteKit.endsWith('+page.server.ts'));
  const isSvelteComp  = ext === '.svelte' && RE_SVELTE_SCRIPT.test(src);

  // Simplified extraction for JSON files — skip expensive code-stripping regex
  if (ext === '.json') {
    return {
      rel, ext, isRoute: false, isServerRoute: false, isSvelteComp: false, isTest: false,
      imports: [], dynImports: [], hasViteIgnore: false, reExports: [], typeImports: new Set(),
      importedSymbols: new Set(), hasNamespaceImport: false,
      hasAuth: false, hasZod: false, parsesBody: false, routeHandlers: [], routeAnalysis: [], drizzleRefs: [],
      todos: [], lineCount: src.split('\n').length, components: [], localhostRefs: [],
      localhostBreaks: false, hasRawPort: false, typeImportCount: 0, exportedNames: [],
      sv4Props: false, sv4Reactive: false, sv4Events: false, sv4Dispatch: false, runeInTs: false,
      ssrUnsafe: false, hasTryCatch: false, hasSafeFn: false, routeParams: [], routeDepth: 0,
      summary: 'JSON data file', tags: ['json'],
    };
  }

  // Strip comments for runtime import/re-export extraction (G1, G2, G3)
  // to avoid false positives in documentation blocks.
  const codeOnly = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');

  // G1 — static imports
  const imports = [...codeOnly.matchAll(RE_IMPORT)].map(m => m[1]);
  // G1b — type-only imports (compile-time erased, cannot form runtime cycles)
  const typeImports = new Set([...codeOnly.matchAll(RE_TYPE_IMPORT_PATH)].map(m => m[1]));
  // G13 — actual imported symbol names (named + default), for correct dead-export
  // detection. Namespace imports (`import * as X`) are deliberately NOT resolved
  // to individual names here — conservatively treated as "some export from this
  // module is used" is not tracked per-symbol, matching the "classify ambiguous
  // cases as unknown, not dead" guidance; see hasNamespaceImport below.
  const importedSymbols = new Set();
  for (const m of codeOnly.matchAll(RE_NAMED_IMPORT_BLOCK)) {
    for (const piece of m[1].split(',')) {
      const trimmed = piece.trim();
      if (!trimmed) continue;
      // `Foo as Bar` — the LOCAL name (Bar) is what call sites reference, but the
      // IMPORTED name (Foo) is what the source module exports — track the imported
      // name since that's what we're matching against exportedNames.
      const importedName = trimmed.split(/\s+as\s+/)[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(importedName)) importedSymbols.add(importedName);
    }
  }
  for (const m of codeOnly.matchAll(RE_DEFAULT_IMPORT_NAME)) {
    // Bug fixed 2026-08-09 (caught reviewing an independently-produced bundle with
    // the same G13 fix): this must add the actual bound local name (m[1], e.g.
    // 'Foo' in `import Foo from './A'`) so it matches a real `export default
    // function Foo()`'s captured export name — adding the literal string
    // 'default' instead would never match anything (no valid export name is
    // literally "default").
    if (m[1] && m[1] !== 'type') importedSymbols.add(m[1]);
  }
  const hasNamespaceImport = /import\s+\*\s+as\s+\w+\s+from/.test(codeOnly);
  // G2 — dynamic imports
  const dynImports    = [...codeOnly.matchAll(RE_DYN_IMPORT)].map(m => m[1]);
  const hasViteIgnore = RE_DYN_VAR.test(codeOnly);
  // G3 — barrel re-exports
  const reExports = [...codeOnly.matchAll(RE_REEXPORT)].map(m => m[1]);
  // G4 — auth (inline guard OR layout-level protection)
  const hasAuth = RE_AUTH.test(src) || isLayoutGuarded(rel);
  // G5 & G5b — route handler analysis (parsesBody & Zod validation)
  let routeAnalysis = [];
  let parsesBody = false;
  let hasZod = false;
  if (isServerRoute) {
    const analysis = analyzeRouteHandlers(src, { rel });
    routeAnalysis = analysis.handlers;
    parsesBody = analysis.parsesBody;
    hasZod = analysis.hasZod;
  } else {
    hasZod = RE_ZOD.test(src);
    parsesBody = /request\.(?:json|formData|text|arrayBuffer)\s*\(\s*\)/.test(src);
  }
  // G6 — route handlers
  const routeHandlers = [...src.matchAll(RE_ROUTE_H)].map(m => m[1]);
  // G7 — drizzle
  const drizzleRefs = [...new Set([...src.matchAll(RE_DRIZZLE)].map(m => m[1]))];
  // G8 — todos
  const todos = [...src.matchAll(RE_TODO)].map(m => m[1]);
  // G9 — line count
  const lineCount = src.split('\n').length;
  // G10 — components
  const components = ext === '.svelte'
    ? [...new Set([...src.matchAll(RE_COMPONENT)].map(m => m[1]))]
    : [];
  // G11 — hardcoded localhost
  // G11 — hardcoded localhost detection.
  // Exclude legitimate uses:
  //   - env.server.ts (canonical fallback definitions)
  //   - *.test.ts / *.spec.ts (tests legitimately point to local services)
  //   - lines containing `DEV.` or `DEV =` (env-default const blocks)
  // Client-side localhost is reported separately (cosmetic) so server-side
  // hits stand out as real production-breaking bugs.
  const isEnvServer  = relInSvelteKit.endsWith('src/lib/server/env.server.ts') || relInSvelteKit.endsWith('/env.server.ts');
  const isTestFile   = /\.(test|spec)\.[mc]?[jt]s$/.test(relInSvelteKit);
  const isServerSide = relInSvelteKit.startsWith('src/lib/server/') || relInSvelteKit.includes('/+server.') || relInSvelteKit.includes('/+page.server.') || relInSvelteKit.includes('/+layout.server.') || relInSvelteKit.includes('/hooks.server.');
  const localhostRefs = (isEnvServer || isTestFile)
    ? []
    : [...src.matchAll(RE_LOCALHOST)]
        .filter(m => {
          // Skip lines that look like env-default fallbacks: DEV.X = '...', or
          // a declaration immediately preceded by '= ' inside a const block.
          const lineStart = src.lastIndexOf('\n', m.index) + 1;
          const lineEnd   = src.indexOf('\n', m.index);
          const line      = src.slice(lineStart, lineEnd === -1 ? src.length : lineEnd);
          return !/\bDEV\s*[.=]|FALLBACK|DEFAULT_\w*_URL\s*=/.test(line);
        })
        .map(m => m[1]);
  // Per-file flag: is this a real production-breaking hit?
  const localhostBreaks = isServerSide && localhostRefs.length > 0;
  const hasRawPort    = RE_RAW_PORT.test(src) && !rel.includes('env.server');
  // G12 — type-only imports
  const typeImportCount = (src.match(RE_TYPE_IMPORT) ?? []).length;
  // G13 — exported names (cross-referenced later for dead export detection)
  const exportedNames = [...src.matchAll(RE_EXPORT_NAME)].map(m => m[1]);
  // G14 — Svelte 4 compliance (only in .svelte files)
  const sv4Props    = ext === '.svelte' && RE_SV4_PROPS.test(src);
  const sv4Reactive = ext === '.svelte' && RE_SV4_REACT.test(src);
  const sv4Events   = ext === '.svelte' && RE_SV4_EVENT.test(src);
  const sv4Dispatch = ext === '.svelte' && RE_SV4_DISPATCH.test(src);
  // G14e — runes in plain .ts. Strip line/block comments and string literals
  // before testing so JSDoc examples, error-message templates, and code-mod
  // migration guides don't false-positive (they often contain "$props()" etc.
  // as documentation, not as executable code).
  const stripped = ext === '.ts'
    ? src
        .replace(/\/\*[\s\S]*?\*\//g, '')                    // /* block comments */
        .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')              // // line comments (not :// in URLs)
        .replace(/`(?:\\.|[^`\\])*`/g, '``')                  // template strings
        .replace(/'(?:\\.|[^'\\])*'/g, "''")                  // single-quoted strings
        .replace(/"(?:\\.|[^"\\])*"/g, '""')                  // double-quoted strings
    : src;
  const runeInTs    = ext === '.ts' && !rel.endsWith('.svelte.ts') && !rel.endsWith('.d.ts') && RE_RUNE_IN_TS.test(stripped);
  // G15 — SSR safety
  // Fast path: skip server-only files (lib/server/, *.server.ts, +server.ts, hooks.server.ts)
  // and skip files with explicit SSR guards before the costly strip+regex.
  const isServerOnly = RE_SERVER_ONLY.test('/' + rel);
  let ssrUnsafe = false;
  if (!isServerOnly && !RE_SSR_GUARD.test(src) && RE_SSR_UNSAFE.test(src)) {
    // Strip comments + string literals only when there's a candidate hit; confirms it's a real ref.
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/(['"`])(?:\\.|(?!\1)[\s\S])*\1/g, '""');
    if (RE_SSR_UNSAFE.test(stripped)) {
      // Final check: are ALL matches inside function bodies (callbacks, event handlers,
      // function declarations)? Those only fire when called — and in components, that
      // means user interaction → browser-only by virtue of execution context.
      // We approximate "inside a function" by counting unmatched { before each match,
      // with a loose check for `function`, `=>`, or onXxx=  preceding the match line.
      const ssrMatchesGlobal = new RegExp(RE_SSR_UNSAFE.source, 'gm');
      const matches = [...stripped.matchAll(ssrMatchesGlobal)];
      let allInFunctions = matches.length > 0;
      for (const m of matches) {
        const before = stripped.slice(0, m.index);
        // Crude brace balance: positive depth means we're inside a function/block.
        const opens  = (before.match(/\{/g) ?? []).length;
        const closes = (before.match(/\}/g) ?? []).length;
        if (opens <= closes) { allInFunctions = false; break; }
      }
      ssrUnsafe = !allInFunctions;
    }
  }
  // G16 — test pairing (resolved later via cross-file pass)
  // G17 — error handling
  const hasTryCatch = RE_TRY_CATCH.test(src);
  const hasSafeFn   = RE_SAFE_FN.test(src);
  // G18 — route depth + params
  const routeParams = isRoute
    ? [...(rel.match(RE_ROUTE_PARAM) ?? [])].map(m => m.replace(/^\[|\]$/g, ''))
    : [];
  const routeDepth  = isRoute ? rel.split('/').length - 1 : 0;

  const summaryMatch = src.match(/\/\*\*\s*\n?\s*\*?\s*([^\n*@]+)/);
  const summary      = summaryMatch ? summaryMatch[1].trim() : '';

  const segments = rel.split('/').filter(Boolean);
  const tags = [
    ext.replace('.', ''),
    ...segments.slice(0, 3),
    isRoute          ? 'route'       : null,
    isSvelteComp     ? 'component'   : null,
    routeHandlers.length ? 'api-handler' : null,
    drizzleRefs.length   ? 'db-schema'   : null,
    todos.length         ? 'has-todo'    : null,
    hasAuth              ? 'auth'        : null,
    hasZod               ? 'zod'         : null,
    isTest               ? 'test'        : null,
    ssrUnsafe            ? 'ssr-unsafe'  : null,
    sv4Props || sv4Reactive || sv4Events || sv4Dispatch ? 'svelte4-legacy' : null,
  ].filter(Boolean);

  return {
    rel, ext, isRoute, isServerRoute, isSvelteComp, isTest,
    // G1-G3
    imports, dynImports, hasViteIgnore, reExports, typeImports,
    importedSymbols, hasNamespaceImport,
    // G4-G8
    hasAuth, hasZod, parsesBody, routeHandlers, routeAnalysis, drizzleRefs, todos,
    // G9-G12
    lineCount, components, localhostRefs, localhostBreaks, hasRawPort, typeImportCount,
    // G13 (cross-ref later)
    exportedNames,
    // G14
    sv4Props, sv4Reactive, sv4Events, sv4Dispatch, runeInTs,
    // G15
    ssrUnsafe,
    // G17
    hasTryCatch, hasSafeFn,
    // G18
    routeParams, routeDepth,
    summary, tags,
  };
}

// ── Main scan ─────────────────────────────────────────────────────────────────

console.log(`🔍 Fast AST codebase index — scanning ${scanRoot}`);
const t0 = Date.now();

const files        = [];
let routeCount     = 0;
let componentCount = 0;
let apiCount       = 0;
let dbTableCount   = 0;
let todoCount      = 0;

const META_CACHE_VERSION = 'v25'; // bumped 2026-10-25 — invalidate cache for routeAnalysis/G5 AST rewrite
const CAN_WRITE_PROGRESS = Boolean(process.stdout?.isTTY && !process.stdout.destroyed);

if (process.stdout?.on) {
  process.stdout.on('error', (error) => {
    if (error?.code !== 'EPIPE') throw error;
  });
}

function writeProgress(message) {
  if (!CAN_WRITE_PROGRESS) return;
  try {
    process.stdout.write(message);
  } catch (error) {
    if (error?.code !== 'EPIPE') throw error;
  }
}

let processed = 0;
let currentFileForDiagnostics = '';
for (const filePath of walk(scanRoot)) {
  processed++;
    currentFileForDiagnostics = path.relative(relativeRoot, filePath).replace(/\\/g, '/');
  if (processed % 100 === 0) writeProgress(`\r   [SCAN_FILES] ${processed} files... last: ${currentFileForDiagnostics}`);
  let src;
  try {
    const sizeBytes = fs.statSync(filePath).size;
    if (!isWithinIndexedFileSizeLimitV1(currentFileForDiagnostics, sizeBytes)) continue;
    src = fs.readFileSync(filePath, 'utf8');
  } catch { continue; }

  // Full-content hash for cache key (vs prior 4KB-prefix hash which missed late-file edits).
  const contentHash = createHash('sha1').update(src).digest('hex').slice(0, 16);

  // Gradient checkpoint resume: skip files already indexed in a prior interrupted run.
  if (RESUME && checkpointHashes.has(contentHash)) {
    // Still need to load meta from Redis cache so aggregation is complete.
    const cacheKey = `code:index:meta:${META_CACHE_VERSION}:${contentHash}`;
    let meta = await rget(cacheKey);
    if (meta && meta.rel) {
      if (Array.isArray(meta.typeImports)) meta.typeImports = new Set(meta.typeImports);
      if (Array.isArray(meta.importedSymbols)) meta.importedSymbols = new Set(meta.importedSymbols);
      cacheHits++;
      meta.contentHash = contentHash;
      files.push(meta);
    }
    continue;
  }

  const cacheKey = `code:index:meta:${META_CACHE_VERSION}:${contentHash}`;
  let meta = await rget(cacheKey);

  if (meta && meta.rel) {
    // Restore Set fields that JSON.parse turned back into arrays
    if (Array.isArray(meta.typeImports)) meta.typeImports = new Set(meta.typeImports);
    cacheHits++;
  } else {
    const __extractStart = Date.now();
    meta = extractMeta(filePath, src);
    const __extractMs = Date.now() - __extractStart;
    if (__extractMs > 1000) {
      console.warn(`\n⚠️  Slow file (${__extractMs}ms, ${src.length} bytes): ${currentFileForDiagnostics}`);
    }
    cacheMisses++;
    // Persist meta with Set serialized as array (rget restores it)
    const metaForCache = {
      ...meta,
      typeImports: Array.from(meta.typeImports ?? []),
      importedSymbols: Array.from(meta.importedSymbols ?? []),
    };
    await rset(cacheKey, metaForCache);
  }
  meta.contentHash = contentHash;
  files.push(meta);

  // Gradient checkpoint: flush batch every CHECKPOINT_EVERY files so interrupted runs can resume.
  checkpointPendingHashes.push(contentHash);
  checkpointBatchCount++;
  if (checkpointBatchCount % CHECKPOINT_EVERY === 0) await flushCheckpoint();

  if (meta.isRoute)              routeCount++;
  if (meta.isSvelteComp)         componentCount++;
  if (meta.routeHandlers.length) apiCount++;
  if (meta.drizzleRefs.length)   dbTableCount++;
  todoCount += meta.todos.length;

  const pathHash = createHash('sha1').update(meta.rel).digest('hex').slice(0, 12);
  await rset(`code:index:file:${contentHash}`, {
    rel: meta.rel, summary: meta.summary, tags: meta.tags, routeHandlers: meta.routeHandlers,
  });
  await rset(`code:index:path:${pathHash}`, {
    rel: meta.rel, imports: meta.imports.slice(0, 20), exports: meta.exportedNames.slice(0, 20),
  });
}

// ── Second pass: index test directories as first-class files ─────────────────
// Walks tests/ test/ e2e/ integration/ playwright/ at repo-root level so test
// files become indexed entries (with their own rel, tags, summary, kind).
// This makes:
//   - tests/routes/auto/AGENTS.md generation possible
//   - per-source-file AGENTS.md "tested by" cross-references possible
//   - test directories visible in codebase-map.md Directory Scorecard
// Without this, EXTRA_TEST_DIRS are only walked into testRels (line 430+) for
// pairing detection — useful for G16 metrics, but the files don't show up in
// the graph anywhere else.

const EXTRA_INDEX_DIRS = [
  'scripts', 'tests', 'test', 'e2e', 'integration', 'playwright',
  'simd-bridge', 'services', 'go-microservice', 'drizzle', 'proto', 'python', 'tools', 'next_steps'
  // 'docker' removed 2026-08-09 — build context, not source; see EXCLUDE_DIRS note.
  // 'turbovec' was already in EXCLUDE_DIRS and thus never actually reachable here.
];
let extraIndexed = 0;
if (!NO_EXTRA_INDEX_DIRS) {
  for (const dirName of EXTRA_INDEX_DIRS) {
    const dir = path.resolve(ROOT, dirName);
    if (!fs.existsSync(dir)) continue;
    for (const filePath of walk(dir)) {
      processed++;
      currentFileForDiagnostics = path.relative(relativeRoot, filePath).replace(/\\/g, '/');
      if (processed % 100 === 0) writeProgress(`\r   [SCAN_FILES] ${processed} files... last: ${currentFileForDiagnostics}`);

      let src;
      try {
        const sizeBytes = fs.statSync(filePath).size;
        if (!isWithinIndexedFileSizeLimitV1(currentFileForDiagnostics, sizeBytes)) continue;
        src = fs.readFileSync(filePath, 'utf8');
      } catch { continue; }
      const contentHash = createHash('sha1').update(src).digest('hex').slice(0, 16);
      const cacheKey = `code:index:meta:${META_CACHE_VERSION}:${contentHash}`;
      let meta = await rget(cacheKey);
      if (meta && meta.rel) {
        if (Array.isArray(meta.typeImports)) meta.typeImports = new Set(meta.typeImports);
        if (Array.isArray(meta.importedSymbols)) meta.importedSymbols = new Set(meta.importedSymbols);
        cacheHits++;
      } else {
        const __extractStart2 = Date.now();
        meta = extractMeta(filePath, src);
        const __extractMs2 = Date.now() - __extractStart2;
        if (__extractMs2 > 1000) {
          console.warn(`\n⚠️  Slow file (${__extractMs2}ms, ${src.length} bytes): ${currentFileForDiagnostics}`);
        }
        cacheMisses++;
        const metaForCache = {
      ...meta,
      typeImports: Array.from(meta.typeImports ?? []),
      importedSymbols: Array.from(meta.importedSymbols ?? []),
    };
        await rset(cacheKey, metaForCache);
      }
      meta.contentHash = contentHash;
      files.push(meta);
      extraIndexed++;
      if (meta.routeHandlers.length) apiCount++;
      todoCount += meta.todos.length;
    }
  }
}

if (extraIndexed > 0 && !process.argv.includes('--quiet')) {
  console.log(`   + ${extraIndexed} test files indexed from ${EXTRA_INDEX_DIRS.join(', ')}`);
}

// ── Cross-file analysis passes ────────────────────────────────────────────────
// Temporary stage timing (2026-08-09) — diagnosing a multi-minute stall between
// file-scan completion and the "Pass 3" cyclic-import log line. Remove once the
// real bottleneck is confirmed and fixed, or promote to a proper StageProfiler
// per the graph-refresh-recovery addendum if this instrumentation proves useful
// long-term.
const __stageT0 = Date.now();
// Exact-content duplicates: every file keeps its own entry (path = identity, per the
// Parent Atlas contract); later copies are only marked with the first path holding the same bytes.
const firstPathByContentHash = new Map();
let contentDuplicateCount = 0;
for (const f of files) {
  if (!f.contentHash) continue;
  const first = firstPathByContentHash.get(f.contentHash);
  if (first) { f.contentDuplicateOf = first; contentDuplicateCount++; }
  else firstPathByContentHash.set(f.contentHash, f.rel);
}
console.log(`   Content duplicates: ${contentDuplicateCount} (entries kept, marked contentDuplicateOf)`);

console.log(`\n⏱  Cross-file passes starting — ${files.length} files loaded (${((__stageT0 - t0) / 1000).toFixed(1)}s elapsed)`);

// G13 — Dead export detection: build one global set of imported symbol names,
// then check each export against it via O(1) Set.has() lookups.
//
// Fixed 2026-08-09 (repository-instance-of-a-real-bug, see
// openspec/changes/parent-atlas-semantic-768-canonical-contract/tasks.md "B" section):
// the previous implementation was O(files × distinct_export_names) — a nested loop
// doing a `.includes()` substring scan of every export name against every file's
// concatenated import PATHS (not symbol names) — for a full-repo run with tens of
// thousands of files/exports this could run for a very long time with zero progress
// output, and was checking the wrong thing besides (an export named "user" would
// substring-match against an import path like "./lib/user-service" even though
// nothing imports the "user" symbol).
//
// Known limitation, accepted per "classify ambiguous cases as unknown, not dead":
// namespace imports (`import * as X from '...'`) are not resolved to individual
// symbol names, so an export consumed only via `X.someExport` won't register as
// imported here. This can only ever cause false "unused" flags (a heuristic signal,
// per this script's own docstring), never false negatives that hide a real dead
// export — same direction of error the previous substring-based check also had.
const allImportedSymbols = new Set();
for (const f of files) {
  for (const name of f.importedSymbols ?? []) {
    allImportedSymbols.add(name);
  }
  // Barrel re-exports forward whatever the re-exported module exports; treat the
  // re-export itself as "consumed" so barrel files don't get every export flagged dead.
  if (f.reExports.length > 0) {
    for (const name of f.exportedNames) allImportedSymbols.add(name);
  }
}
const exportImportCounts = {};
for (const f of files) {
  for (const name of f.exportedNames) {
    if (exportImportCounts[name] === undefined) exportImportCounts[name] = 0;
    if (allImportedSymbols.has(name)) exportImportCounts[name]++;
  }
}

console.log(`⏱  G13 done (${((Date.now() - __stageT0) / 1000).toFixed(1)}s)`);
const __stageT1 = Date.now();

// G19 — Fan-in: how many files import each module path
const fanIn = {};
for (const f of files) {
  for (const imp of [...f.imports, ...f.dynImports]) {
    fanIn[imp] = (fanIn[imp] ?? 0) + 1;
  }
}
// Add fan-in count to each file's own rel path
for (const f of files) {
  // Normalize rel to module path format used in imports
  const modPath = f.rel
    .replace(/^src\//, '$lib/')
    .replace(/\/index\.(ts|js|svelte)$/, '')
    .replace(/\.(ts|js|svelte)$/, '');
  f.fanIn = (fanIn[modPath] ?? 0) + (fanIn[f.rel] ?? 0);
}

console.log(`⏱  G19 done (${((Date.now() - __stageT1) / 1000).toFixed(1)}s)`);
const __stageT2 = Date.now();

// G16 — Test pairing: check if a test file exists for each server route / lib module.
// Tests live in three places:
//   1. Co-located: src/lib/foo.ts  →  src/lib/foo.test.ts
//   2. Centralized auto-stubs: src/routes/api/foo/+server.ts → tests/routes/auto/api/foo.test.ts
//   3. Hand-written: tests/routes/api/foo.test.ts, tests/integration/*, e2e/*, test/*
// Walk EVERY sibling test directory so all paired tests count, regardless of style.
const testRels = new Set(files.filter(f => f.isTest).map(f => f.rel));
const EXTRA_TEST_DIRS = ['tests', 'test', 'e2e', 'integration', 'playwright'];
for (const dirName of EXTRA_TEST_DIRS) {
  const dir = path.resolve(ROOT, dirName);
  if (!fs.existsSync(dir)) continue;
  for (const file of walk(dir)) {
    if (/\.(test|spec)\.[mc]?[jt]s$/.test(file)) {
      testRels.add(path.relative(relativeRoot, file).replace(/\\/g, '/'));
    }
  }
}
// Build a lookup of test-file basenames for fuzzy matching when paths don't align.
const testBasenames = new Map(); // basename → [full rel paths]
for (const t of testRels) {
  const base = path.basename(t).replace(/\.(test|spec)\.[mc]?[jt]s$/, '');
  if (!testBasenames.has(base)) testBasenames.set(base, []);
  testBasenames.get(base).push(t);
}

for (const f of files) {
  const stem = f.rel
    .replace(/\/\+server\.ts$/, '')
    .replace(/\/\+page\.server\.ts$/, '')
    .replace(/\.(ts|js|svelte)$/, '');
  // Direct match first (co-located test)
  let hasPairedTest = testRels.has(`${stem}.test.ts`) || testRels.has(`${stem}.spec.ts`);
  // For server routes, look for centralized stub at tests/routes/auto/<route-path>.test.ts
  if (!hasPairedTest && f.isServerRoute) {
    // src/routes/api/foo/bar/+server.ts → tests/routes/auto/api/foo/bar.test.ts
    // Dynamic segments [id] → __id (the auto-generator can't put `[` in filenames)
    const routePath    = stem.replace(/^src\/routes\//, '');
    const routePathDyn = routePath.replace(/\[([^\]]+)\]/g, '__$1');
    for (const candidate of [
      `tests/routes/auto/${routePath}.test.ts`,
      `tests/routes/auto/${routePathDyn}.test.ts`,
      `tests/routes/${routePath}.test.ts`,
      `tests/routes/${routePathDyn}.test.ts`,
    ]) {
      if (testRels.has(candidate)) { hasPairedTest = true; break; }
    }
  }
  // Last resort: basename match anywhere (fuzzy)
  if (!hasPairedTest) {
    const base = path.basename(stem);
    const candidates = testBasenames.get(base) ?? [];
    if (candidates.length > 0) hasPairedTest = true;
  }
  f.hasPairedTest = hasPairedTest;
}

// G20 — Cyclic import risk: detect mutual A→B and B→A pairs.
// Static imports ONLY: dynamic imports (await import()) and type-only imports
// cannot create at-load circular evaluation, so they are not cycles. Including
// them produced false positives — e.g. dispatch-inline.ts ↔ queue-worker.ts
// where both sides only cross-imported via await import() lazy loads.
console.log(`⏱  G16 done (${((Date.now() - __stageT2) / 1000).toFixed(1)}s)`);

const importMap = {};
console.log('\n🔍 Pass 3: Analyzing cyclic import risks…');

const relToFile = new Map();
for (const f of files) {
  relToFile.set(f.rel, f);
  const ti = f.typeImports ?? new Set();
  importMap[f.rel] = new Set(f.imports.filter(i => !ti.has(i)));
}
const cyclicPairs = [];
const seen = new Set();
for (const [rel, deps] of Object.entries(importMap)) {
  for (const dep of deps) {
    // Resolve relative dep to a rel path
    const depRel = dep.startsWith('.')
      ? path.relative(ROOT, path.resolve(path.dirname(path.join(ROOT, rel)), dep)).replace(/\\/g, '/').replace(/\.(ts|js)$/, '')
      : null;
    if (!depRel) continue;

    // Efficient lookup: exact, then common extensions, then index.ts
    const depFull = relToFile.get(depRel)
      ?? relToFile.get(depRel + '.ts')
      ?? relToFile.get(depRel + '.js')
      ?? relToFile.get(depRel + '.svelte')
      ?? relToFile.get(depRel + '/index.ts')
      ?? relToFile.get(depRel + '/index.js');

    if (!depFull || depFull.rel === rel) continue; // skip self-loops
    // Strict mutual: B's imports must contain a relative path that resolves back to A
    const reverseDeps = importMap[depFull.rel] ?? new Set();
    const aBase = path.basename(rel, path.extname(rel));
    const aDir = path.dirname(rel);
    const mutual = [...reverseDeps].some(d => {
      if (!d.startsWith('.')) return false;
      const resolved = path.relative(ROOT, path.resolve(path.dirname(path.join(ROOT, depFull.rel)), d)).replace(/\\/g, '/').replace(/\.(ts|js)$/, '');
      return resolved === rel.replace(/\.(ts|js|svelte)$/, '') || (path.basename(resolved) === aBase && path.dirname(resolved) === aDir);
    });
    if (mutual) {
      const key = [rel, depFull.rel].sort().join('↔');
      if (!seen.has(key)) { seen.add(key); cyclicPairs.push([rel, depFull.rel]); }
    }
  }
}

// Tag → files aggregate
const tagMap = {};
for (const f of files) {
  for (const tag of f.tags) {
    if (!tagMap[tag]) tagMap[tag] = [];
    if (tagMap[tag].length < 50) tagMap[tag].push(f.rel);
  }
}
for (const [tag, paths] of Object.entries(tagMap)) {
  await rset(`code:index:tag:${tag}`, paths);
}

// Route → file mapping
for (const f of files.filter(f => f.isRoute)) {
  const routeKey = f.rel.replace('src/routes', '').replace(/\/\+\w+\.(?:svelte|ts)$/, '');
  await rset(`code:index:route:${routeKey || '/'}`, f.rel);
}

// ── Directory-level aggregation ───────────────────────────────────────────────

const dirMap = {};
// filesByDir: dir → file meta objects (leaf depth only) — used for representativeFiles ranking
const filesByDir = {};
for (const f of files) {
  const parts = f.rel.split('/').filter(Boolean);
  if (parts.length < 2) continue;
  const depth = Math.min(parts.length - 1, 4);
  for (let d = 2; d <= depth; d++) {
    const dir = parts.slice(0, d).join('/');
    if (!dirMap[dir]) {
      dirMap[dir] = {
        files: [], todos: 0, routes: 0, components: 0, db: 0,
        apis: 0, auth: 0, zod: 0, lines: 0, ssrUnsafe: 0,
        sv4Legacy: 0, noTest: 0, localhostRefs: 0, tryCatch: 0,
        dynImports: 0, fanInTotal: 0, tags: new Set(),
      };
    }
    const e = dirMap[dir];
    if (d === depth) {
      e.files.push(f.rel);
      // Keep full meta object for ranking in wiki notes
      if (!filesByDir[dir]) filesByDir[dir] = [];
      filesByDir[dir].push(f);
    }
    e.todos        += f.todos.length;
    e.lines        += f.lineCount;
    e.fanInTotal   += f.fanIn ?? 0;
    if (f.isRoute)              e.routes++;
    if (f.isSvelteComp)         e.components++;
    if (f.drizzleRefs.length)   e.db++;
    if (f.routeHandlers.length) e.apis++;
    if (f.hasAuth)              e.auth++;
    if (f.hasZod)               e.zod++;
    if (f.ssrUnsafe)            e.ssrUnsafe++;
    if (f.sv4Props || f.sv4Reactive || f.sv4Events || f.sv4Dispatch) e.sv4Legacy++;
    if (f.isServerRoute && !f.hasPairedTest) e.noTest++;
    if (f.localhostRefs.length) e.localhostRefs++;
    if (f.hasTryCatch || f.hasSafeFn)        e.tryCatch++;
    if (f.dynImports.length)    e.dynImports++;
    for (const t of f.tags) e.tags.add(t);
  }
}

// Score: 0-100, lower = needs more attention
const dirRows = Object.entries(dirMap)
  .filter(([, d]) => d.files.length > 0)
  .map(([dir, d]) => {
    const authCoverage = d.apis > 0 ? d.auth / d.apis : 1;
    const zodCoverage  = d.apis > 0 ? d.zod  / d.apis : 1;
    const score = Math.min(100, Math.round(
      authCoverage * 25 +
      zodCoverage  * 15 +
      (d.db > 0 ? 10 : 0) +
      (d.todos === 0 ? 15 : d.todos < 3 ? 8 : 0) +
      (d.ssrUnsafe === 0 ? 10 : 0) +
      (d.sv4Legacy === 0 ? 10 : 0) +
      (d.localhostRefs === 0 ? 5 : 0) +
      (d.tryCatch > 0 || d.apis === 0 ? 5 : 0) +
      (d.files.length > 0 ? 5 : 0)
    ));
    const tagList = [...d.tags].filter(t => !['ts', 'svelte', 'js'].includes(t)).slice(0, 6);
    const kind = dir.includes('/routes/') ? 'route handler'
               : dir.includes('/lib/server') ? 'server module'
               : dir.includes('/lib/') ? 'shared library'
               : dir.includes('/components') ? 'UI component'
               : 'module';
    const summary = `${kind} directory with ${d.files.length} files, ${d.apis} API handlers` +
      (d.db ? `, ${d.db} Drizzle refs` : '') +
      (d.todos ? `, ${d.todos} TODOs` : '') +
      (d.ssrUnsafe ? `, ${d.ssrUnsafe} SSR-unsafe` : '') +
      (d.sv4Legacy ? `, ${d.sv4Legacy} Svelte4 legacy` : '');

    return {
      dir, score, summary, tagList,
      fileCount: d.files.length, todos: d.todos, routes: d.routes,
      components: d.components, db: d.db, apis: d.apis, auth: d.auth,
      zod: d.zod, lines: d.lines, ssrUnsafe: d.ssrUnsafe, sv4Legacy: d.sv4Legacy,
      noTest: d.noTest, localhostRefs: d.localhostRefs, tryCatch: d.tryCatch,
      dynImports: d.dynImports, fanInTotal: d.fanInTotal,
    };
  })
  .sort((a, b) => a.score - b.score);

// Load temporal activity scores (populated by scripts/backfill-activity-scores.ts)
let activityScores = {};
if (redis) {
  try { activityScores = await redis.hgetall('gpu:activity:dir_scores') ?? {}; }
  catch { /* connection closed after long index run — activity scores unavailable */ }
}

// Write wiki:note:dir:* Redis keys for ACE KAG context
for (const d of dirRows) {
  const docId   = `dir:${d.dir.replace(/[^a-z0-9]/gi, '_')}`;
  const wikiKey = `wiki:note:dir:${docId}`;
  const wikiDoc = {
    type: 'cluster', clusterId: -1, clusterType: 'fast-ast',
    purpose:  `Directory audit: ${d.dir}`,
    summary:  d.summary,
    dominantTags: d.tagList,
    // Top-5 files by fanIn score (most imported = most representative)
    representativeFiles: (filesByDir[d.dir] ?? [])
      .sort((a, b) => (b.fanIn ?? 0) - (a.fanIn ?? 0))
      .slice(0, 5)
      .map(f => f.rel),
    topologicalNeighbors: [], relatedErrors: [], patterns: [],
    warnings: [
      ...(d.score < 40          ? [`Low quality score: ${d.score}`]        : []),
      ...(d.ssrUnsafe > 0       ? [`${d.ssrUnsafe} SSR-unsafe globals`]    : []),
      ...(d.sv4Legacy > 0       ? [`${d.sv4Legacy} Svelte 4 legacy patterns`] : []),
      ...(d.localhostRefs > 0   ? [`Hardcoded localhost refs`]              : []),
      ...(d.noTest > 0          ? [`${d.noTest} routes lack test pairing`]  : []),
      ...(tsDiagByDir[d.dir] > 0 ? [`${tsDiagByDir[d.dir]} TypeScript errors`] : []),
    ],
    pageRankTop5: [], directoryPath: d.dir, auditScore: d.score,
    activityScore: parseFloat(activityScores[d.dir] || '0'),
    auditMetrics: {
      fileCount: d.fileCount, lineCount: d.lines,
      tsErrors: tsDiagByDir[d.dir] ?? 0,
      todoCount: d.todos, apiCount: d.apis, authCount: d.auth,
      zodCount: d.zod, ssrUnsafeCount: d.ssrUnsafe, sv4LegacyCount: d.sv4Legacy,
      noTestCount: d.noTest, dynImportCount: d.dynImports,
    },
    hyperedge: null, generatedAt: new Date().toISOString(), version: 2, indexMode: 'fast-ast',
  };
  await rset(wikiKey, wikiDoc, WIKI_NOTE_TTL);
}

console.log(`📦 Directory wiki notes → ${dirRows.length} dirs written to Redis wiki:note:dir:*`);

// ── Manifest ──────────────────────────────────────────────────────────────────

// Aggregate gate stats across entire codebase
const gateStats = {
  // G4
  routesWithAuth:     files.filter(f => f.isServerRoute && f.hasAuth).length,
  routesWithoutAuth:  files.filter(f => f.isServerRoute && !f.hasAuth && f.routeHandlers.length && !f.rel.includes('/auth/') && !f.rel.includes('.well-known')).length,
  // G5
  routesWithZod:      files.filter(f => f.isServerRoute && f.hasZod).length,
  // Only flag routes that actually parse a body — pure GET handlers don't need body validation
  routesWithoutZod:   files.filter(f => f.isServerRoute && !f.hasZod && f.routeHandlers.length && f.parsesBody && !f.rel.includes('/auth/') && !f.rel.includes('.well-known')).length,
  // G11
  filesWithLocalhost:       files.filter(f => f.localhostRefs.length && !f.rel.includes('env.server')).length,
  filesWithLocalhostBreaks: files.filter(f => f.localhostBreaks).length,
  // G14
  sv4PropsCount:      files.filter(f => f.sv4Props).length,
  sv4ReactiveCount:   files.filter(f => f.sv4Reactive).length,
  sv4EventsCount:     files.filter(f => f.sv4Events).length,
  sv4DispatchCount:   files.filter(f => f.sv4Dispatch).length,
  runeInTsCount:      files.filter(f => f.runeInTs).length,
  // G15
  ssrUnsafeCount:     files.filter(f => f.ssrUnsafe && isSvelteKitSourcePathV1(f.rel)).length,
  // G16
  routesWithTest:     files.filter(f => f.isServerRoute && f.hasPairedTest).length,
  routesWithoutTest:  files.filter(f => f.isServerRoute && !f.hasPairedTest && f.routeHandlers.length).length,
  // G17
  routesWithErrorHandling: files.filter(f => f.isServerRoute && (f.hasTryCatch || f.hasSafeFn)).length,
  // G20
  cyclicPairCount: cyclicPairs.length,
};

const manifest = {
  mode: 'fast-ast', createdAt: new Date().toISOString(), repoRoot: ROOT,
  snapshotSourceRoot: SNAPSHOT_SOURCE_ROOT,
  workspaceRevision: SNAPSHOT_WORKSPACE_REVISION,
  fileCount: files.length, routeCount, componentCount, apiCount,
  dbTableMentions: dbTableCount, todoCount, dirCount: dirRows.length,
  qdrantUpserted: false,
  graphJsonPath: 'docs/graph/codebase-graph.json',
  codebaseMapPath: 'docs/graph/codebase-map.md',
  gateStats,
};

await rset('code:index:manifest',      manifest);
await rset('code:index:last-fast-run', new Date().toISOString());
await rset('code:index:gate-stats',    gateStats);

// ── Graph JSON ────────────────────────────────────────────────────────────────

fs.mkdirSync(GRAPH_DIR, { recursive: true });

const topologyHash = createHash('sha256')
  .update(files.map(f => f.rel).sort().join('\n'))
  .digest('hex');

const provenance = {
  runId: RUN_ID,
  scope: scanRoot,
  snapshotSourceRoot: SNAPSHOT_SOURCE_ROOT,
  workspaceRevision: SNAPSHOT_WORKSPACE_REVISION,
  isCanonicalScope: IS_CANONICAL_SCOPE,
  published: PUBLISH_CANONICAL,
  fileCount: files.length,
  dirCount: dirRows.length,
  topologyHash,
  generatedAt: new Date().toISOString(),
};

const graphJson = {
  ...manifest,
  files: files.map(f => ({
    rel: f.rel, ext: f.ext, tags: f.tags, summary: f.summary,
    imports: f.imports.slice(0, 30), exports: f.exportedNames.slice(0, 20),
    dynImports: f.dynImports.slice(0, 10), reExports: f.reExports.slice(0, 10),
    routeHandlers: f.routeHandlers, drizzleRefs: f.drizzleRefs,
    todos: f.todos, components: f.components.slice(0, 20),
    isRoute: f.isRoute, isSvelteComp: f.isSvelteComp, isTest: f.isTest, lineCount: f.lineCount,
    hasAuth: f.hasAuth, hasZod: f.hasZod, parsesBody: f.parsesBody, routeAnalysis: f.routeAnalysis ?? [], ssrUnsafe: f.ssrUnsafe,
    sv4Legacy: f.sv4Props || f.sv4Reactive || f.sv4Events || f.sv4Dispatch,
    runeInTs: f.runeInTs ?? false,
    hasPairedTest: f.hasPairedTest, fanIn: f.fanIn ?? 0,
    routeParams: f.routeParams, routeDepth: f.routeDepth,
    localhostRefs: f.localhostRefs,
    localhostBreaks: f.localhostBreaks ?? false,
    contentDuplicateOf: f.contentDuplicateOf ?? null,
  })),
  directories: dirRows,
  tags: tagMap,
  audit: {
    gateStats,
    cyclicPairs: cyclicPairs.slice(0, 20),
    topFanIn: Object.entries(fanIn)
      .filter(([k]) => k.startsWith('$lib') || k.startsWith('src/'))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([mod, n]) => ({ mod, n })),
  },
};

const graphJsonPath = path.join(GRAPH_DIR, 'codebase-graph.json');
const graphJsonSerialized = JSON.stringify({ ...graphJson, provenance }, null, 2);

if (PUBLISH_CANONICAL) {
  // Write-temp -> validate -> atomic rename. Any failure/throw between here and
  // the rename leaves the previous canonical artifact untouched.
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const tmpPath = path.join(BUILD_DIR, `codebase-graph.${RUN_ID}.tmp.json`);
  fs.writeFileSync(tmpPath, graphJsonSerialized);

  // Validate before publishing — round-trip parse + basic shape/count sanity.
  const parsed = JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
  const valid = Array.isArray(parsed.files) && parsed.files.length === files.length && parsed.files.length > 0;
  if (!valid) {
    console.error(`❌ Validation failed for run ${RUN_ID} (fileCount mismatch or empty) — canonical artifact NOT replaced.`);
    process.exit(1);
  }

  fs.renameSync(tmpPath, graphJsonPath);
  console.log(`📄 Graph JSON (CANONICAL, run ${RUN_ID}) → ${path.relative(ROOT, graphJsonPath)}`);
} else {
  fs.mkdirSync(PROBE_DIR, { recursive: true });
  const probePath = path.join(PROBE_DIR, `codebase-graph.${RUN_ID}.json`);
  fs.writeFileSync(probePath, graphJsonSerialized);
  console.log(`📄 Graph JSON (PROBE ONLY, not canonical) → ${path.relative(ROOT, probePath)}`);
  console.log(`   Canonical file untouched: ${path.relative(ROOT, graphJsonPath)}`);
}

// ── Codebase Map ──────────────────────────────────────────────────────────────

// Only files at SvelteKit route paths (+server.ts, +page.server.ts) are real API endpoints.
// Library files in lib/server/ may contain "export const POST" inside JSDoc comments — exclude them.
const apiFiles   = files.filter(f => f.isServerRoute && f.routeHandlers.length > 0);
const noAuthApis = apiFiles.filter(f => {
  if (f.hasAuth) return false;
  // Exclude naturally public routes:
  const rel = f.rel.replace(/\\/g, '/');
  if (rel.includes('/.well-known/')) return false;
  if (rel.includes('/api/auth/login')) return false;
  if (rel.includes('/api/auth/logout')) return false;
  if (rel.includes('/api/auth/register')) return false;
  if (rel.includes('/api/auth/reset-password')) return false;
  if (rel.includes('/api/auth/session')) return false;
  if (rel.includes('/api/health')) return false;
  return true;
});
const noZodApis  = apiFiles.filter(f => !f.hasZod && f.parsesBody);
const ssrUnsafeFiles = files.filter(f => f.ssrUnsafe && !f.isTest && isSvelteKitSourcePathV1(f.rel));
const sv4Files   = files.filter(f => f.sv4Props || f.sv4Reactive || f.sv4Events || f.sv4Dispatch);
const lhFiles    = files.filter(f => f.localhostRefs.length && !f.rel.includes('env.server'));
const noTestRoutes = files.filter(f => f.isServerRoute && !f.hasPairedTest && f.routeHandlers.length);

const importFreq = {};
for (const f of files) {
  for (const imp of f.imports) {
    if (imp.startsWith('.')) continue;
    importFreq[imp] = (importFreq[imp] ?? 0) + 1;
  }
}
const topImports = Object.entries(importFreq)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 30)
  .map(([mod, n]) => `| \`${mod}\` | ${n} |`);

const topFanIn = Object.entries(fanIn)
  .filter(([k]) => k.startsWith('$lib') || k.startsWith('src/'))
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20)
  .map(([mod, n]) => `| \`${mod}\` | ${n} |`);

const componentFiles = files.filter(f => f.isSvelteComp).slice(0, 60);

// ── Optional cluster enrichment: load hypergraph-clusters.json if present ────
// For each directory, find its dominant cluster (the cluster with the most
// member files in that dir) and surface the inferredTopic + cluster id.
// Source: docs/graph/hypergraph-clusters.json (written by hypergraph:digest).
const clustersPath = path.join(GRAPH_DIR, 'hypergraph-clusters.json');
const dirCluster = new Map(); // dir → { id, topic, hits }
if (fs.existsSync(clustersPath)) {
  try {
    const cd = JSON.parse(fs.readFileSync(clustersPath, 'utf8'));
    // Join by cluster.topDirs (each cluster knows its dominant directories).
    // Per (dir, cluster) we accumulate hits = count from topDirs entries +
    // additional credit from topPaths whose parent matches the dir.
    const dirHits = new Map(); // `${dir}|${cid}` → hits
    for (const cluster of cd.clusters ?? []) {
      const cid = cluster.id;
      for (const entry of cluster.topDirs ?? []) {
        const dir = String(entry.dir ?? '').replace(/\\/g, '/');
        if (!dir) continue;
        const k = `${dir}|${cid}`;
        dirHits.set(k, (dirHits.get(k) ?? 0) + (entry.count ?? 1));
      }
      for (const entry of cluster.topPaths ?? []) {
        const p = String(entry.path ?? '').replace(/\\/g, '/');
        if (!p) continue;
        const dir = p.split('/').slice(0, -1).join('/');
        if (!dir) continue;
        const k = `${dir}|${cid}`;
        dirHits.set(k, (dirHits.get(k) ?? 0) + (entry.count ?? 1));
      }
    }
    // Reduce to the dominant cluster per dir (highest hits, ties → lowest id)
    for (const [k, hits] of dirHits) {
      const [dir, cidStr] = k.split('|');
      const cid = Number(cidStr);
      const existing = dirCluster.get(dir);
      if (!existing || existing.hits < hits || (existing.hits === hits && cid < existing.id)) {
        const cluster = (cd.clusters ?? []).find((c) => c.id === cid);
        const topic   = String(cluster?.inferredTopic ?? '').replace(/\|/g, '\\|');
        dirCluster.set(dir, { id: cid, topic, hits });
      }
    }
  } catch { /* malformed — skip enrichment */ }
}
const clusterEnriched = dirCluster.size > 0;

const dirSummaryRows = dirRows.map(d => {
  const icon = d.score >= 70 ? '✅' : d.score >= 40 ? '⚠️' : '❌';
  const flags = [
    d.ssrUnsafe ? `🔴ssr` : '',
    d.sv4Legacy ? `🟡sv4` : '',
    d.localhostRefs ? `🟠lh` : '',
    d.noTest    ? `⬜notest` : '',
  ].filter(Boolean).join(' ');
  if (clusterEnriched) {
    const c = dirCluster.get(d.dir);
    const clusterCol = c ? `C${c.id}: ${c.topic}` : '—';
    return `| ${icon} | \`${d.dir}\` | ${d.score} | ${d.fileCount} | ${d.lines} | ${d.apis} | ${d.auth}/${d.zod} | ${d.todos} | ${flags || '—'} | ${clusterCol} |`;
  }
  return `| ${icon} | \`${d.dir}\` | ${d.score} | ${d.fileCount} | ${d.lines} | ${d.apis} | ${d.auth}/${d.zod} | ${d.todos} | ${flags || '—'} |`;
});

const topTodoDirs = dirRows
  .filter(d => d.todos > 0)
  .sort((a, b) => b.todos - a.todos)
  .slice(0, 15)
  .map(d => `- \`${d.dir}\` — ${d.todos} marker(s), score ${d.score}`);

const topRouteRows = apiFiles
  .sort((a, b) => b.routeHandlers.length - a.routeHandlers.length)
  .slice(0, 60)
  .map(f => {
    const params = f.routeParams.length ? ` [${f.routeParams.join(', ')}]` : '';
    return `| \`${f.rel.replace('src/routes/', '')}${params}\` | ${f.routeHandlers.join(', ')} | ${f.hasAuth ? '✅' : '❌'} | ${f.hasZod ? '✅' : '❌'} | ${f.hasTryCatch || f.hasSafeFn ? '✅' : '❌'} |`;
  });

// G18 — deep route analysis (routes with params, by depth)
const deepRoutes = files
  .filter(f => f.isServerRoute && f.routeParams.length > 0)
  .sort((a, b) => b.routeDepth - a.routeDepth)
  .slice(0, 30)
  .map(f => `| \`${f.rel.replace('src/routes/', '')}\` | ${f.routeDepth} | \`[${f.routeParams.join('] [')}]\` | ${f.routeHandlers.join(', ')} |`);

const codebaseMap = `# Codebase Map — 20-Gate Deep Audit
> Generated: ${manifest.createdAt}
> Mode: \`fast-ast\` · CPU-only · No GPU required
> Regenerate: \`npm run index:codebase:fast:plan\`

---

## Summary
| Metric | Count |
|--------|-------|
| Files scanned | ${manifest.fileCount} |
| Directories analysed | ${manifest.dirCount} |
| Route files | ${manifest.routeCount} |
| Svelte components | ${manifest.componentCount} |
| API handlers | ${manifest.apiCount} |
| API routes without auth | ${noAuthApis.length} |
| API routes without Zod | ${noZodApis.length} |
| SSR-unsafe files | ${ssrUnsafeFiles.length} |
| Svelte 4 legacy patterns | ${sv4Files.length} |
| Hardcoded localhost refs | ${lhFiles.length} |
| Routes without test pairing | ${noTestRoutes.length} |
| Cyclic import pairs | ${cyclicPairs.length} |
| Drizzle table refs | ${manifest.dbTableMentions} |
| TODO/FIXME markers | ${manifest.todoCount} |

---

## 20-Gate Audit Summary

| Gate | Check | Pass | Fail |
|------|-------|------|------|
| G4  | Auth guard on API routes | ${gateStats.routesWithAuth} | ${gateStats.routesWithoutAuth} |
| G5  | Zod validation on API routes | ${gateStats.routesWithZod} | ${gateStats.routesWithoutZod} |
| G11 | No hardcoded localhost (excl env.server) | ${files.length - gateStats.filesWithLocalhost} | ${gateStats.filesWithLocalhost} |
| G14a | No \`export let\` (Svelte 4 props) | ${files.length - gateStats.sv4PropsCount} | ${gateStats.sv4PropsCount} |
| G14b | No \`$:\` reactive declarations | ${files.length - gateStats.sv4ReactiveCount} | ${gateStats.sv4ReactiveCount} |
| G14c | No \`on:event=\` directives | ${files.length - gateStats.sv4EventsCount} | ${gateStats.sv4EventsCount} |
| G14d | No \`createEventDispatcher()\` | ${files.length - gateStats.sv4DispatchCount} | ${gateStats.sv4DispatchCount} |
| G14e | No runes in plain \`.ts\` files | ${files.length - gateStats.runeInTsCount} | ${gateStats.runeInTsCount} |
| G15 | No SSR-unsafe globals (unguarded) | ${files.length - gateStats.ssrUnsafeCount} | ${gateStats.ssrUnsafeCount} |
| G16 | Server routes have test pairing | ${gateStats.routesWithTest} | ${gateStats.routesWithoutTest} |
| G17 | Server routes have error handling | ${gateStats.routesWithErrorHandling} | ${files.filter(f => f.isServerRoute && !f.hasTryCatch && !f.hasSafeFn).length} |
| G20 | Cyclic import pairs | — | ${gateStats.cyclicPairCount} |

---

## Directory Scorecard (${dirRows.length} dirs · lowest score = most attention needed)

**Score factors**: Auth/API coverage 25pts · Zod coverage 15pts · Drizzle ref 10pts · No TODOs 15pts · SSR-safe 10pts · No Svelte4 10pts · No localhost 5pts · Error handling 5pts · Non-empty 5pts

**Flags**: 🔴ssr = SSR-unsafe globals · 🟡sv4 = Svelte4 legacy · 🟠lh = localhost hardcoded · ⬜notest = routes lack tests
${clusterEnriched ? '\n**Cluster**: dominant hypergraph k-means cluster (from `hypergraph-clusters.json`) — `C<id>: <inferredTopic>`. Run `npm run hypergraph:digest` to refresh.' : ''}

${clusterEnriched
  ? '| Status | Directory | Score | Files | Lines | APIs | Auth/Zod | TODOs | Flags | Cluster |\n|--------|-----------|-------|-------|-------|------|----------|-------|-------|---------|'
  : '| Status | Directory | Score | Files | Lines | APIs | Auth/Zod | TODOs | Flags |\n|--------|-----------|-------|-------|-------|------|----------|-------|-------|'}
${dirSummaryRows.join('\n')}

---

## API Routes (${apiFiles.length} total · top 60)

| Route [params] | Methods | Auth | Zod | Error handling |
|----------------|---------|------|-----|----------------|
${topRouteRows.join('\n')}
${apiFiles.length > 60 ? `\n_…and ${apiFiles.length - 60} more. See \`codebase-graph.json\` for full list._` : ''}

---

## G4 — API Routes Missing Auth Guard (${noAuthApis.length})
${noAuthApis.length === 0
  ? '_All API handlers have auth guards. ✅_'
  : noAuthApis.slice(0, 30).map(f => `- \`${f.rel}\` · ${f.routeHandlers.join('/')}`).join('\n')}

---

## G5 — API Routes Missing Zod Validation (${noZodApis.length})
${noZodApis.length === 0
  ? '_All API handlers use Zod. ✅_'
  : noZodApis.slice(0, 30).map(f => `- \`${f.rel}\` · ${f.routeHandlers.join('/')}`).join('\n')}

---

## G14 — Svelte 4 Legacy Patterns (${sv4Files.length} files)
${sv4Files.length === 0
  ? '_No Svelte 4 patterns found. ✅_'
  : sv4Files.slice(0, 20).map(f => {
      const flags = [
        f.sv4Props    ? 'export-let' : '',
        f.sv4Reactive ? '$:reactive'  : '',
        f.sv4Events   ? 'on:event'    : '',
        f.sv4Dispatch ? 'dispatcher'  : '',
      ].filter(Boolean).join(', ');
      return `- \`${f.rel}\` · ${flags}`;
    }).join('\n')}

---

## G15 — SSR-Unsafe Globals (${ssrUnsafeFiles.length} files · unguarded window/document/localStorage)
${ssrUnsafeFiles.length === 0
  ? '_No unguarded SSR-unsafe globals. ✅_'
  : ssrUnsafeFiles.slice(0, 20).map(f => `- \`${f.rel}\``).join('\n')}

---

## G16 — Routes Without Test Pairing (${noTestRoutes.length})
${noTestRoutes.length === 0
  ? '_All server routes have paired tests. ✅_'
  : noTestRoutes.slice(0, 30).map(f => `- \`${f.rel}\` · ${f.routeHandlers.join('/')}`).join('\n')}

---

## G11 — Hardcoded Localhost References (${lhFiles.length} files)
${lhFiles.length === 0
  ? '_No hardcoded localhost outside env.server.ts. ✅_'
  : lhFiles.slice(0, 20).map(f => `- \`${f.rel}\` · ${f.localhostRefs.slice(0, 2).join(', ')}`).join('\n')}

---

## G18 — Deep Route Paths (parameterised, sorted by depth)

| Route [params] | Depth | Params | Methods |
|----------------|-------|--------|---------|
${deepRoutes.join('\n')}

---

## G19 — Top Module Fan-In (most imported \`$lib\` paths)
| Module | Import Count |
|--------|-------------|
${topFanIn.join('\n')}

---

## G20 — Cyclic Import Pairs (${cyclicPairs.length} found · top 20)
${cyclicPairs.length === 0
  ? '_No cyclic imports detected. ✅_'
  : cyclicPairs.slice(0, 20).map(([a, b]) => `- \`${a}\` ↔ \`${b}\``).join('\n')}

---

## Svelte Components (${componentFiles.length} shown of ${componentCount})
| File | Sub-components | Key \`$lib\` Imports |
|------|---------------|---------------------|
${componentFiles.map(f =>
  `| \`${f.rel}\` | ${[...new Set(f.components)].slice(0, 4).join(', ')} | ${f.imports.filter(i => i.startsWith('$lib')).slice(0, 3).join(', ')} |`
).join('\n')}

---

## Top External Module Imports
| Module | Consumer Count |
|--------|----------------|
${topImports.join('\n')}

---

## Directories with TODO/FIXME
${topTodoDirs.length ? topTodoDirs.join('\n') : '_No TODO markers found. ✅_'}

---

## ACE / KAG Integration

**Fast-AST source** (score cap 0.07):
- Redis key \`code:index:manifest\` — manifest with mode, fileCount, gateStats
- Redis keys \`code:index:tag:{word}\` — file paths per keyword tag
- Redis key \`code:index:gate-stats\` — live gate pass/fail counts
- Injected when codebase context is sparse (< 3 Qdrant chunks)

**KAG directory notes** (score cap 0.08):
- Redis keys \`wiki:note:dir:{docId}\` (24h TTL) — per-directory audit docs with warnings
- Injected as \`## KAG Directory Audit Notes\` section in ACE \`webSearchContext\`
- Populated by this script **and** by \`POST /api/codebase-index/directory-summaries\`

**Full GPU pipeline**:
\`\`\`bash
npm run index:codebase:full
\`\`\`
`;

const mapPath = path.join(GRAPH_DIR, 'codebase-map.md');
if (PUBLISH_CANONICAL) {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const mapTmpPath = path.join(BUILD_DIR, `codebase-map.${RUN_ID}.tmp.md`);
  fs.writeFileSync(mapTmpPath, codebaseMap);
  fs.renameSync(mapTmpPath, mapPath);
  const receiptPath = path.join(BUILD_DIR, `codebase-graph.${RUN_ID}.receipt.json`);
  fs.writeFileSync(receiptPath, JSON.stringify({
    ...provenance,
    validated: true,
    published: true,
    graphSha256: createHash('sha256').update(fs.readFileSync(graphJsonPath)).digest('hex'),
    mapSha256: createHash('sha256').update(fs.readFileSync(mapPath)).digest('hex'),
  }, null, 2));
  console.log(`🗺️  Codebase map (CANONICAL) → ${path.relative(ROOT, mapPath)}`);
} else {
  fs.mkdirSync(PROBE_DIR, { recursive: true });
  const probeMapPath = path.join(PROBE_DIR, `codebase-map.${RUN_ID}.md`);
  fs.writeFileSync(probeMapPath, codebaseMap);
  console.log(`🗺️  Codebase map (PROBE ONLY) → ${path.relative(ROOT, probeMapPath)}`);
}

// ── Graph plan (--write-plan only) ────────────────────────────────────────────

if (WRITE_PLAN) {
  const topTodoFiles = files
    .filter(f => f.todos.length)
    .sort((a, b) => b.todos.length - a.todos.length)
    .slice(0, 20)
    .map(f => `- \`${f.rel}\` — ${f.todos.length} marker(s)`);

  const graphMd = `# Codebase Graph Plan — Fast AST (20-Gate)
> Generated: ${manifest.createdAt}
> Mode: \`fast-ast\` (CPU only)

## Stats
| Metric | Count |
|--------|-------|
| Files | ${manifest.fileCount} |
| Routes | ${manifest.routeCount} |
| Components | ${manifest.componentCount} |
| API handlers | ${manifest.apiCount} |
| TODOs | ${manifest.todoCount} |
| Dirs | ${manifest.dirCount} |

## Gate Failures (action needed)
| Gate | Fail Count |
|------|-----------|
| G4 No auth | ${gateStats.routesWithoutAuth} |
| G5 No Zod  | ${gateStats.routesWithoutZod} |
| G11 Localhost | ${gateStats.filesWithLocalhost} |
| G14 Svelte4 | ${gateStats.sv4PropsCount + gateStats.sv4ReactiveCount + gateStats.sv4EventsCount + gateStats.sv4DispatchCount} |
| G15 SSR unsafe | ${gateStats.ssrUnsafeCount} |
| G16 No test | ${gateStats.routesWithoutTest} |
| G20 Cyclic | ${gateStats.cyclicPairCount} |

## Files with TODO/FIXME
${topTodoFiles.join('\n')}

## ACE usage
Redis \`code:index:manifest\`, \`code:index:tag:{word}\`, \`code:index:gate-stats\`, \`wiki:note:dir:*\`
Score cap: 0.07 (fast-ast), 0.08 (KAG dir notes)

## Full GPU
\`\`\`bash
npm run index:codebase:full
\`\`\`
`;
  const graphMdPath = PUBLISH_CANONICAL
    ? path.join(GRAPH_DIR, 'codebase-graph.md')
    : (fs.mkdirSync(PROBE_DIR, { recursive: true }), path.join(PROBE_DIR, `codebase-graph.${RUN_ID}.md`));
  fs.writeFileSync(graphMdPath, graphMd);
  console.log(`📝 Graph plan → ${path.relative(ROOT, graphMdPath)}`);
}

// ── Done ──────────────────────────────────────────────────────────────────────

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\n✅ Fast index complete in ${elapsed}s`);
console.log(`   Files: ${manifest.fileCount}  Dirs: ${manifest.dirCount}  Routes: ${routeCount}  Components: ${componentCount}  API handlers: ${apiCount}  TODOs: ${todoCount}`);
console.log(`   G4 auth: ${gateStats.routesWithAuth}✅ ${gateStats.routesWithoutAuth}❌  G5 zod: ${gateStats.routesWithZod}✅ ${gateStats.routesWithoutZod}❌  G15 ssr-unsafe: ${gateStats.ssrUnsafeCount}  G20 cyclic: ${gateStats.cyclicPairCount}`);
const totalScanned = cacheHits + cacheMisses;
const hitRate = totalScanned ? ((cacheHits / totalScanned) * 100).toFixed(1) : '0.0';
console.log(`   KV cache: ${cacheHits} hit / ${cacheMisses} miss (${hitRate}% hit rate)  ${redis ? '' : '(redis offline — no caching)'}`);
console.log(`   Redis wiki:note:dir: ${redis ? dirRows.length + ' written' : 'skipped (no Redis)'}`);
console.log(`   Outputs: docs/graph/codebase-graph.json  docs/graph/codebase-map.md`);

const expectedGraphOut = PUBLISH_CANONICAL
  ? graphJsonPath
  : path.join(PROBE_DIR, `codebase-graph.${RUN_ID}.json`);
const expectedMapOut = PUBLISH_CANONICAL
  ? path.join(GRAPH_DIR, 'codebase-map.md')
  : path.join(PROBE_DIR, `codebase-map.${RUN_ID}.md`);

if (files.length === 0 || !fs.existsSync(expectedGraphOut) || !fs.existsSync(expectedMapOut)) {
  console.error('❌ Fast index failed: empty eligible file population or missing expected graph/map output.');
  process.exit(1);
}

// Flush any remaining checkpoint batch then clear the key — run completed successfully.
await flushCheckpoint();
if (redis) {
  try { await redis.del(CHECKPOINT_KEY); } catch { /* non-fatal */ }
  try { await redis.quit(); } catch { /* non-fatal */ }
}
