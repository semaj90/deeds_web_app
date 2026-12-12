#!/usr/bin/env node
// v2 of compare-external-docs-to-features.mjs. v1 is left unchanged.
// Read-only keyword/doc census. PROPOSAL_ONLY: canonicalAuthority false, no datastore writes.
// Differences from v1: root from the script path (not cwd), exit 1 on error, all sources rated or
// marked UNRATED, docs counted recursively incl. .okf/docs, output under .tmp (no tracked overwrite).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!existsSync(join(ROOT, 'package.json')) || !existsSync(join(ROOT, 'openspec'))) {
  console.error('REPO_ROOT_INVALID', ROOT);
  process.exit(1);
}
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const OUT_DIR = resolve(ROOT, arg('output-dir', '.tmp/atlas/docs-gap-v2'));
const SOURCES = join(ROOT, 'docs/graph/programming-doc-sources.json');
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const SPARSE_DOCS = 5; // heuristic thresholds, reported as such
const HEAVY_USAGE = 10;

// Rules only for technologies with a defensible text signal. Others are UNRATED, never "sufficient".
const RULES = {
  svelte: { ext: ['.svelte', '.ts', '.js'], p: [/\$state\(/g, /\$derived\(/g, /\$props\(/g, /\{#snippet/g] },
  sveltekit: { ext: ['.svelte', '.ts', '.js'], p: [/superValidate\(/g, /\+page\.server\./g, /\+server\./g] },
  drizzle: { ext: ['.ts', '.js'], p: [/pgTable\(/g, /from 'drizzle-orm/g] },
  webgpu: { ext: ['.ts', '.js', '.svelte'], p: [/navigator\.gpu/g, /GPUDevice/g, /GPUAdapter/g] },
  cuda: { ext: ['.cu', '.cpp', '.h', '.ts', '.js'], p: [/cudaMalloc/g, /__global__/g, /cudaDeviceSynchronize/g] },
  postgres: { ext: ['.sql', '.ts', '.mjs', '.py'], p: [/halfvec\(/g, /ON CONFLICT/g, /pgvector/g] }
};
const DOC_DIRS = (id) => [
  join(ROOT, 'data/external-docs/raw', id),
  join(ROOT, 'data/external-docs/normalized', id),
  ...(id === 'postgres' ? [join(ROOT, '.okf/docs/postgresql')] : [])
];
const SKIP = new Set(['node_modules', 'build', 'dist', 'tmp', 'data', 'deeds_labs']);

async function scan(dir, exts, stats) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!e.name.startsWith('.') && !SKIP.has(e.name)) await scan(full, exts, stats);
    } else if (e.isFile()) {
      const ext = extname(e.name).toLowerCase();
      const techs = Object.keys(RULES).filter((t) => RULES[t].ext.includes(ext));
      if (!techs.length) continue;
      let text;
      try {
        if ((await stat(full)).size > MAX_FILE_BYTES) { stats.skippedLarge++; continue; }
        text = await readFile(full, 'utf8');
      } catch { stats.unreadable++; continue; }
      for (const t of techs) {
        let hit = 0;
        for (const re of RULES[t].p) hit += (text.match(re) || []).length;
        if (hit) { stats.matches[t] += hit; stats.files[t]++; }
      }
    }
  }
}

async function countDocs(dir) {
  if (!existsSync(dir)) return { docs: 0, pdfs: 0, pages: 0 };
  let docs = 0, pdfs = 0, pages = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) { const r = await countDocs(full); docs += r.docs; pdfs += r.pdfs; pages += r.pages; }
    else if (/\.(md|html)$/i.test(e.name)) docs++;
    else if (/\.pdf$/i.test(e.name)) pdfs++;
    else if (e.name === 'manifest.json') {
      try { pages += Number(JSON.parse(await readFile(full, 'utf8')).pages) || 0; } catch { /* ignore */ }
    }
  }
  return { docs, pdfs, pages };
}

async function main() {
  const raw = await readFile(SOURCES);
  const cfg = JSON.parse(raw.toString('utf8'));
  const sources = [...cfg.tier1, ...cfg.tier2];
  const stats = { matches: {}, files: {}, skippedLarge: 0, unreadable: 0 };
  for (const t of Object.keys(RULES)) { stats.matches[t] = 0; stats.files[t] = 0; }
  await scan(ROOT, null, stats);

  const rows = [];
  for (const s of sources) {
    const rated = Object.hasOwn(RULES, s.sourceId);
    const usage = rated ? stats.matches[s.sourceId] : null;
    let d = { docs: 0, pdfs: 0, pages: 0 };
    for (const dir of DOC_DIRS(s.sourceId)) { const r = await countDocs(dir); d = { docs: d.docs + r.docs, pdfs: d.pdfs + r.pdfs, pages: d.pages + r.pages }; }
    const have = d.docs + d.pdfs;
    let status;
    if (!rated) status = 'UNRATED_NO_USAGE_RULE';
    else if (usage === 0) status = 'NO_USAGE_DETECTED';
    else if (have === 0) status = 'NO_LOCAL_DOCS';
    else if (usage > HEAVY_USAGE && d.docs < SPARSE_DOCS && d.pages < SPARSE_DOCS) status = 'SPARSE_DOCS';
    else status = 'DOCS_PRESENT';
    rows.push({ sourceId: s.sourceId, title: s.title, trustTier: s.trustTier, usageMatches: usage,
      filesWithMatches: rated ? stats.files[s.sourceId] : null, docFiles: d.docs, pdfFiles: d.pdfs, pdfPages: d.pages, status });
  }
  const report = {
    schema: 'atlas.docs-feature-census.v2', generatedAt: new Date().toISOString(),
    canonicalAuthority: false, datastoreWritesPerformed: false,
    sourcesFileSha256: 'sha256:' + createHash('sha256').update(raw).digest('hex'),
    heuristics: { SPARSE_DOCS, HEAVY_USAGE, note: 'thresholds are heuristics, not calibrated; matches are text counts, not symbols' },
    scan: { skippedLarge: stats.skippedLarge, unreadable: stats.unreadable }, rows
  };
  await mkdir(OUT_DIR, { recursive: true });
  const out = join(OUT_DIR, 'docs-feature-census-v2.json');
  await writeFile(out, JSON.stringify(report, null, 2));
  console.log(rows.map((r) => `${r.sourceId}\t${r.status}\tusage=${r.usageMatches}\tdocs=${r.docFiles}+${r.pdfFiles}pdf`).join('\n'));
  console.log('wrote', out);
}

main().catch((e) => { console.error('FAILED', e); process.exit(1); });
