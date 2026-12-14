#!/usr/bin/env node
// Read-only export of atlas_symbol_versions (+ registry) for offline Colab/QLoRA dry-run datasets.
// Not a registry: canonicalAuthority:false, no DB writes, no uploads. Output is a new file under .tmp/review/.
// Run from sveltekit-frontend/ so `pg` resolves:  node ../scripts/atlas/export-symbol-registry-colab-v1.mjs --limit=200 [--include-source]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? '').split('=')[1] ?? d;
const limit = Number(arg('limit', '200'));
const includeSource = process.argv.includes('--include-source');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(root, '.tmp', 'review');
const outPath = path.join(outDir, `symbol-registry-colab-export-v1-${stamp}.jsonl`);
const manifestPath = outPath.replace(/\.jsonl$/, '.manifest.json');

const LANG = { ts: 'typescript', mts: 'typescript', tsx: 'typescript', js: 'javascript', mjs: 'javascript', cjs: 'javascript' };
const deriveLanguage = (ref) => LANG[(/\.([A-Za-z0-9]+)$/.exec(ref ?? '')?.[1] ?? '').toLowerCase()] ?? null;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL_REQUIRED (read it from the environment; never hard-code)'); process.exit(2); }
const pool = new Pool({ connectionString: url, max: 1 });
const fileCache = new Map();
function readSource(ref) {
  if (fileCache.has(ref)) return fileCache.get(ref);
  let hit = null;
  for (const base of [root, path.join(root, 'sveltekit-frontend')]) {
    const p = path.join(base, ref);
    if (p.startsWith(base) && fs.existsSync(p)) { hit = fs.readFileSync(p); break; }
  }
  fileCache.set(ref, hit);
  return hit;
}

const client = await pool.connect();
let rows;
try {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  ({ rows } = await client.query(
    `SELECT v.symbol_version_id, v.stable_symbol_id, v.source_ref, v.source_revision, v.byte_start, v.byte_end,
            v.qualified_name, v.signature_normalized, v.packet_key, r.symbol_kind, r.language AS stored_language
       FROM atlas_symbol_versions v JOIN atlas_symbol_registry r USING (stable_symbol_id)
      ORDER BY (v.packet_key IS NOT NULL) DESC, v.symbol_version_id LIMIT $1`, [limit]));
} finally {
  await client.query('ROLLBACK').catch(() => {});
  client.release(); await pool.end();
}

fs.mkdirSync(outDir, { recursive: true });
const counts = { rows: 0, packetKeyed: 0, sourceVerified: 0, sourceMismatch: 0, sourceMissing: 0, languageUnresolved: 0 };
const lines = [];
for (const r of rows) {
  const rec = {
    symbolVersionId: r.symbol_version_id, stableSymbolId: r.stable_symbol_id, sourceRef: r.source_ref,
    sourceRevision: r.source_revision, byteStart: Number(r.byte_start), byteEnd: Number(r.byte_end),
    kind: r.symbol_kind, qualifiedName: r.qualified_name, signature: r.signature_normalized,
    packetKey: r.packet_key, storedLanguage: r.stored_language,
    derivedLanguage: deriveLanguage(r.source_ref), tier: r.packet_key ? 'PACKET_KEYED_UNREVIEWED' : 'REGISTRY_BOUND_UNREVIEWED',
    canonicalAuthority: false, reviewedGold: false,
  };
  if (!rec.derivedLanguage) counts.languageUnresolved++;
  if (r.packet_key) counts.packetKeyed++;
  if (includeSource) {
    const buf = readSource(r.source_ref);
    if (!buf) { rec.sourceStatus = 'SOURCE_FILE_NOT_FOUND'; counts.sourceMissing++; }
    else if (`sha256:${sha(buf)}` !== r.source_revision && sha(buf) !== String(r.source_revision).replace(/^sha256:/, '')) { rec.sourceStatus = 'SOURCE_REVISION_MISMATCH'; counts.sourceMismatch++; }
    else {
      const slice = buf.subarray(rec.byteStart, rec.byteEnd);
      const text = new TextDecoder('utf-8', { fatal: false }).decode(slice);
      if (text.includes('�')) { rec.sourceStatus = 'SPAN_NOT_VALID_UTF8'; counts.sourceMismatch++; }
      else { rec.sourceStatus = 'SPAN_VERIFIED'; rec.sourceText = text; counts.sourceVerified++; }
    }
  }
  counts.rows++;
  lines.push(JSON.stringify(rec));
}
const body = `${lines.join('\n')}\n`;
fs.writeFileSync(outPath, body, { encoding: 'utf8', flag: 'wx' });
fs.writeFileSync(manifestPath, `${JSON.stringify({
  schema: 'atlas.symbol-registry-colab-export.v1', generatedAt: new Date().toISOString(),
  canonicalAuthority: false, writesPerformed: false, uploadPerformed: false, includeSource,
  limit, counts, jsonlSha256: sha(Buffer.from(body)), jsonlPath: path.relative(root, outPath),
  note: 'Unreviewed dry-run dataset. QLoRA training stays gated by qlora-training-gate (reviewed gold 49/200).',
}, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
console.log(JSON.stringify({ outPath: path.relative(root, outPath), counts }, null, 2));
