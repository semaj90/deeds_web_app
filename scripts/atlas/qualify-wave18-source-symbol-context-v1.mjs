import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const require = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
const ts = require('typescript');
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const input = '.tmp/atlas/wave17-symbol-qualification-v1/qualified_crosswalk.ndjson';
const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const rows = fs.readFileSync(input, 'utf8').trim().split('\n').map(JSON.parse)
  .filter(r => ['CONTEXT_REQUIRED', 'QUALIFIED'].includes(r.quality));
const leaves = [...new Set(rows.map(r => r.docSymbol.split('.').at(-1).toLowerCase()))];
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_PROFILE_MISMATCH');
  const versions = (await db.query(`SELECT r.canonical_name, r.canonical_qualified_name, r.language, r.symbol_kind,
    v.symbol_version_id, v.stable_symbol_id, v.source_ref, v.source_revision, v.workspace_revision,
    v.byte_start, v.byte_end, v.imports
    FROM public.atlas_symbol_registry r JOIN public.atlas_symbol_versions v USING(stable_symbol_id)
    WHERE lower(r.canonical_name) = ANY($1::text[]) ORDER BY r.canonical_name, v.symbol_version_id LIMIT 2001`, [leaves])).rows;
  if (versions.length > 2000) throw Error('SYMBOL_QUERY_BOUND_EXCEEDED');
  const cache = new Map(), findings = [];
  for (const row of rows) {
    const leaf = row.docSymbol.split('.').at(-1).toLowerCase();
    const candidates = [];
    for (const v of versions.filter(v => v.canonical_name.toLowerCase() === leaf)) {
      const file = path.resolve(v.source_ref);
      let reason = null, observation = null;
      if (!file.startsWith(process.cwd() + path.sep) || !/\.(?:[cm]?[jt]sx?)$/i.test(file)) reason = 'UNSUPPORTED_SOURCE';
      else {
        if (!cache.has(file)) {
          try {
            const real = fs.realpathSync(file);
            if (!real.startsWith(process.cwd() + path.sep)) throw Error('OUTSIDE_REPO');
            const bytes = fs.readFileSync(real);
            const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
            cache.set(file, { bytes, source, sf: ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true) });
          } catch { cache.set(file, null); }
        }
        const entry = cache.get(file);
        if (!entry) reason = 'SOURCE_UNAVAILABLE';
        else if (sha(entry.bytes) !== v.source_revision) reason = 'SOURCE_REVISION_MISMATCH';
        else {
          const start = Number(v.byte_start), end = Number(v.byte_end);
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > entry.bytes.length)
            reason = 'INVALID_DECLARATION_SPAN';
          else {
            const declarations = [];
            function visit(node) {
              if (node.name && ts.isIdentifier(node.name) && node.name.text === v.canonical_name &&
                  (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
                   ts.isTypeAliasDeclaration(node) || ts.isMethodDeclaration(node) || ts.isMethodSignature(node))) {
                const a = Buffer.byteLength(entry.source.slice(0, node.name.getStart(entry.sf)));
                const b = Buffer.byteLength(entry.source.slice(0, node.name.end));
                if (a >= start && b <= end) declarations.push({ nameStart: a, nameEnd: b, kind: ts.SyntaxKind[node.kind] });
              }
              ts.forEachChild(node, visit);
            }
            visit(entry.sf);
            if (declarations.length !== 1) reason = 'DECLARATION_AMBIGUOUS_OR_MISSING';
            else {
              observation = declarations[0];
              reason = 'DECLARATION_OBSERVED_RECEIVER_AND_IMPORT_UNPROVEN';
            }
          }
        }
      }
      candidates.push({ symbolVersionId: v.symbol_version_id, stableSymbolId: v.stable_symbol_id,
        sourceRef: v.source_ref, sourceRevision: v.source_revision, workspaceRevision: v.workspace_revision,
        language: v.language, kind: v.symbol_kind, byteStart: v.byte_start, byteEnd: v.byte_end,
        reason, observation, verifiedResolution: false });
    }
    findings.push({ docSymbol: row.docSymbol, product: row.product, docEvidenceRevision: row.evidenceRevision,
      previousQuality: row.quality, candidates, status: 'PROPOSAL_ONLY' });
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave18-symbol-context-audit.v1', identity, inputSha256: sha(fs.readFileSync(input)),
    counts: { rows: findings.length, candidates: findings.reduce((n, f) => n + f.candidates.length, 0),
      sourceDeclarations: findings.flatMap(f => f.candidates).filter(c => c.observation).length },
    findings, canonicalAuthority: false, writesPerformed: false };
  fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ output, ...report.counts }));
} catch (error) {
  try { await db.query('ROLLBACK'); } catch {}
  throw error;
} finally { await db.end(); }
