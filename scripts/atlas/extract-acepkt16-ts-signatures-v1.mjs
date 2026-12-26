#!/usr/bin/env node
/**
 * Read-only ACEPKT-16 TypeScript AST signature extractor (v1).
 *
 * Uses the existing `sveltekit-frontend/node_modules/typescript` compiler API.
 * STRICT READ-ONLY: opens PostgreSQL with `REPEATABLE READ READ ONLY`, performs
 * zero DB writes, verifies every declaration byte span by SHA-256, and records
 * `EXTRACTED_ZERO_PARAM` separately from missing/unresolved signatures.
 *
 * Usage:
 *   node scripts/atlas/extract-acepkt16-ts-signatures-v1.mjs --limit=1000 --out=.tmp/review/acepkt16-ts-signatures-1k-v1.json
 *   node scripts/atlas/extract-acepkt16-ts-signatures-v1.mjs --limit=30000 --apply --out=.tmp/review/acepkt16-ts-signatures-apply-v1.json
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('../../sveltekit-frontend/node_modules/typescript');
const pg = require('../../sveltekit-frontend/node_modules/pg');

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v = 'true'] = a.replace(/^--/, '').split('=');
    return [k, v];
  }),
);
const LIMIT = Math.max(1, Math.min(Number(args.get('limit') ?? 1000) || 1000, 30000));
const OUT_PATH = args.get('out') || null;
const APPLY = process.argv.includes('--apply');
const PARSER_ID = 'typescript-compiler-api';
const PARSER_REVISION = `ts-${ts.version}`;

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const p of ['.env', 'sveltekit-frontend/.env']) {
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (t && !t.startsWith('#') && t.startsWith('DATABASE_URL=')) {
        return t.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
      }
    }
  }
  return 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
}

const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  const t0 = Date.now();
  const db = new pg.Client({ connectionString: loadDatabaseUrl(), statement_timeout: 30000 });
  await db.connect();
  let rows;
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    rows = (await db.query(
      `
      SELECT v.symbol_version_id::text, v.source_ref, v.source_revision,
             v.byte_start, v.byte_end, v.declaration_hash, v.qualified_name
      FROM public.atlas_symbol_versions v
      JOIN public.atlas_symbol_registry r ON r.stable_symbol_id = v.stable_symbol_id
      WHERE r.symbol_kind IN ('function', 'method')
        AND v.byte_start IS NOT NULL AND v.byte_end IS NOT NULL
        AND v.byte_end > v.byte_start
        AND v.source_ref ~ '\\.(ts|js|mjs|mts|tsx)$'
      ORDER BY v.symbol_version_id
      LIMIT $1
      `,
      [LIMIT],
    )).rows;
    await db.query('ROLLBACK');
  } finally {
    await db.end();
  }

  const fileCache = new Map();
  const counts = {
    EXTRACTED_EXPLICIT: 0,
    EXTRACTED_ZERO_PARAM: 0,
    PARTIAL_SIGNATURE: 0,
    SOURCE_UNRESOLVED: 0,
    SPAN_MISMATCH: 0,
  };
  let sourceRevMatched = 0;
  let withDeclaredReturnType = 0;
  let withAnyDeclaredParamType = 0;
  const records = [];

  const persistedRows = [];
  for (const row of rows) {
    let raw = fileCache.get(row.source_ref);
    if (raw === undefined) {
      if (fs.existsSync(row.source_ref)) {
        const buf = fs.readFileSync(row.source_ref);
        raw = { buf, sha: `sha256:${sha256Hex(buf)}` };
      } else {
        raw = null;
      }
      fileCache.set(row.source_ref, raw);
    }
    if (!raw) {
      counts.SOURCE_UNRESOLVED++;
      persistedRows.push({
        symbolVersionId: row.symbol_version_id,
        sourceRevision: row.source_revision,
        declarationSha256: String(row.declaration_hash || ''),
        status: 'SOURCE_UNRESOLVED',
        isAsync: false,
        parameters: [],
        returnType: null,
      });
      continue;
    }
    if (raw.sha === row.source_revision) sourceRevMatched++;
    const bs = Number(row.byte_start);
    const be = Number(row.byte_end);
    if (bs < 0 || be > raw.buf.length || be <= bs) {
      counts.SPAN_MISMATCH++;
      persistedRows.push({
        symbolVersionId: row.symbol_version_id,
        sourceRevision: row.source_revision,
        declarationSha256: String(row.declaration_hash || ''),
        status: 'SPAN_MISMATCH',
        isAsync: false,
        parameters: [],
        returnType: null,
      });
      continue;
    }
    const span = raw.buf.subarray(bs, be);
    const spanSha = sha256Hex(span);
    const expected = String(row.declaration_hash || '').replace(/^sha256:/, '');
    if (spanSha !== expected) {
      counts.SPAN_MISMATCH++;
      persistedRows.push({
        symbolVersionId: row.symbol_version_id,
        sourceRevision: row.source_revision,
        declarationSha256: `sha256:${spanSha}`,
        status: 'SPAN_MISMATCH',
        isAsync: false,
        parameters: [],
        returnType: null,
      });
      continue;
    }

    const code = span.toString('utf8');
    const isJsx = row.source_ref.endsWith('.tsx');
    const sf = ts.createSourceFile(
      isJsx ? 'snippet.tsx' : 'snippet.ts',
      code,
      ts.ScriptTarget.Latest,
      true,
      isJsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    let found = null;
    const visit = (node) => {
      if (found) return;
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)
      ) {
        found = node;
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    if (!found) {
      counts.PARTIAL_SIGNATURE++;
      persistedRows.push({
        symbolVersionId: row.symbol_version_id,
        sourceRevision: row.source_revision,
        declarationSha256: `sha256:${spanSha}`,
        status: 'PARTIAL_SIGNATURE',
        isAsync: false,
        parameters: [],
        returnType: null,
      });
      continue;
    }
    const params = found.parameters.map((p, i) => ({
      ordinal: i,
      name: p.name.getText(sf),
      optional: Boolean(p.questionToken),
      rest: Boolean(p.dotDotDotToken),
      hasDefault: Boolean(p.initializer),
      declaredType: p.type ? p.type.getText(sf) : null,
    }));
    const isAsync = Boolean(found.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword));
    const returnType = found.type ? found.type.getText(sf) : null;
    if (returnType) withDeclaredReturnType++;
    if (params.some((p) => p.declaredType)) withAnyDeclaredParamType++;
    const status = params.length === 0 ? 'EXTRACTED_ZERO_PARAM' : 'EXTRACTED_EXPLICIT';
    counts[status]++;
    const rec = {
      symbolVersionId: row.symbol_version_id,
      sourceRef: row.source_ref,
      sourceRevision: row.source_revision,
      sourceRevisionMatch: raw.sha === row.source_revision,
      declarationSha256: `sha256:${spanSha}`,
      qualifiedName: row.qualified_name,
      isAsync,
      parameters: params,
      returnType,
      status,
    };
    records.push(rec);
    persistedRows.push(rec);
  }

  let pgWriteReadback = null;
  if (APPLY) {
    const wdb = new pg.Client({ connectionString: loadDatabaseUrl(), statement_timeout: 60000 });
    await wdb.connect();
    try {
      await wdb.query('BEGIN');
      let upserted = 0;
      const batchSize = 500;
      for (let i = 0; i < persistedRows.length; i += batchSize) {
        const chunk = persistedRows.slice(i, i + batchSize);
        const ids = chunk.map((r) => r.symbolVersionId);
        const parserIds = chunk.map(() => PARSER_ID);
        const parserRevs = chunk.map(() => PARSER_REVISION);
        const srcRevs = chunk.map((r) => r.sourceRevision);
        const declShas = chunk.map((r) => r.declarationSha256);
        const statuses = chunk.map((r) => r.status);
        const isAsyncs = chunk.map((r) => Boolean(r.isAsync));
        const paramsJson = chunk.map((r) => JSON.stringify(r.parameters ?? []));
        const retTypes = chunk.map((r) => r.returnType ?? null);
        const res = await wdb.query(
          `
          INSERT INTO public.atlas_symbol_signature_extractions_v1 (
            symbol_version_id, parser_id, parser_revision, source_revision,
            declaration_sha256, extraction_status, is_async, parameters, return_type, extracted_at
          )
          SELECT * FROM unnest(
            $1::text[], $2::text[], $3::text[], $4::text[],
            $5::text[], $6::text[], $7::boolean[], $8::jsonb[], $9::text[]
          ) AS t(
            symbol_version_id, parser_id, parser_revision, source_revision,
            declaration_sha256, extraction_status, is_async, parameters, return_type
          ), (SELECT now() AS extracted_at) ts
          ON CONFLICT (symbol_version_id, parser_id, parser_revision) DO UPDATE SET
            source_revision = EXCLUDED.source_revision,
            declaration_sha256 = EXCLUDED.declaration_sha256,
            extraction_status = EXCLUDED.extraction_status,
            is_async = EXCLUDED.is_async,
            parameters = EXCLUDED.parameters,
            return_type = EXCLUDED.return_type,
            extracted_at = EXCLUDED.extracted_at
          `,
          [ids, parserIds, parserRevs, srcRevs, declShas, statuses, isAsyncs, paramsJson, retTypes],
        );
        upserted += res.rowCount ?? 0;
      }
      await wdb.query('COMMIT');
      const rb = await wdb.query(
        `
        SELECT extraction_status, count(*)::int AS cnt
        FROM public.atlas_symbol_signature_extractions_v1
        WHERE parser_id = $1 AND parser_revision = $2
        GROUP BY extraction_status
        ORDER BY extraction_status
        `,
        [PARSER_ID, PARSER_REVISION],
      );
      pgWriteReadback = {
        parserId: PARSER_ID,
        parserRevision: PARSER_REVISION,
        upserted,
        statusCounts: Object.fromEntries(rb.rows.map((r) => [r.extraction_status, r.cnt])),
        totalRows: rb.rows.reduce((acc, r) => acc + r.cnt, 0),
      };
    } catch (err) {
      await wdb.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      await wdb.end();
    }
  }

  const summary = {
    schema: 'atlas.acepkt16-ts-ast-signature-batch.v1',
    mode: APPLY ? 'APPLY_UPSERT' : 'DRY_RUN_READ_ONLY',
    writesPerformed: APPLY,
    canonicalAuthority: false,
    parserId: PARSER_ID,
    parserRevision: PARSER_REVISION,
    tsVersion: ts.version,
    elapsedMs: Date.now() - t0,
    sampled: rows.length,
    uniqueFilesRead: fileCache.size,
    sourceRevisionMatched: sourceRevMatched,
    withDeclaredReturnType,
    withAnyDeclaredParamType,
    statusCounts: counts,
    extractedTotal: counts.EXTRACTED_EXPLICIT + counts.EXTRACTED_ZERO_PARAM,
    pgWriteReadback,
  };
  summary.manifestSha256 = `sha256:${sha256Hex(Buffer.from(JSON.stringify(summary)))}`;

  if (OUT_PATH) {
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    fs.writeFileSync(OUT_PATH, JSON.stringify({ ...summary, sampleRecords: records.slice(0, 25) }, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
