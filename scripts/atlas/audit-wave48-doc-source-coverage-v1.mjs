import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const outputArg = process.argv.indexOf('--out');
const outputRelative = outputArg >= 0 ? process.argv[outputArg + 1] : '.tmp/review/wave48-doc-source-coverage-v1.json';
if (!outputRelative || outputRelative.startsWith('-')) throw Error('OUTPUT_PATH_REQUIRED');
const reviewRoot = path.resolve(REPO_ROOT, '.tmp/review');
const out = path.resolve(REPO_ROOT, outputRelative);
if (!out.startsWith(reviewRoot + path.sep)) throw Error('OUTPUT_PATH_OUTSIDE_REVIEW');
const manifestPath = 'docs/.okf/dev/manifest.json';
const bytes = fs.readFileSync(path.join(REPO_ROOT, manifestPath));
const manifest = JSON.parse(bytes);
const topics = ['cuvs','cuda','n-api','simdjson','clang','tree-sitter','aten','arrow','bytea','scipy','pca','svd','umap','dspy','unsloth'];
const sources = manifest.sources ?? manifest;
if (!Array.isArray(sources)) throw Error('MANIFEST_SHAPE');
// Text matching is discovery only. A matching source title does not prove capture.
const matches = topics.map(topic => ({ topic, registeredCandidates: sources.filter(s =>
  [s.source_id, s.title, ...(s.focus_tags ?? []), ...(s.pages ?? [])].some(v => String(v).toLowerCase().includes(topic)))
  .map(s => ({ sourceId: s.source_id, title: s.title, pages: s.pages ?? [] })) }));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis: 5000, statement_timeout: 15000 });
let catalog;
try {
  await db.connect(); await db.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const columns = (await db.query(`SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('atlas_external_doc_pages','atlas_external_doc_chunks')
    ORDER BY table_name, ordinal_position`)).rows;
  const counts = (await db.query(`SELECT (SELECT count(*)::int FROM public.atlas_external_doc_pages) AS pages,
    (SELECT count(*)::int FROM public.atlas_external_doc_chunks) AS chunks`)).rows[0];
  catalog = { status: 'READ_ONLY', columns, counts };
  await db.query('ROLLBACK');
} finally { await db.end().catch(() => {}); }
const report = { schema: 'atlas.wave48.doc-source-coverage.v1', manifestPath, manifestSha256: sha(bytes),
  registeredSources: sources.length, manifestPageEntries: sources.reduce((n,s) => n+(s.pages?.length ?? 0),0),
  matches, catalog, captureQualification: 'NOT_ESTABLISHED_BY_REGISTRATION', canonicalAuthority: false, writesPerformed: false };
fs.writeFileSync(out, JSON.stringify(report, null, 2)+'\n', { flag: 'wx' });
console.log(JSON.stringify({ registeredSources: report.registeredSources, manifestPageEntries: report.manifestPageEntries,
  counts: catalog.counts, topicsWithoutTitleOrUrlMatch: matches.filter(m => !m.registeredCandidates.length).map(m => m.topic), out }));
