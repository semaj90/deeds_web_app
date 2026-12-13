#!/usr/bin/env node
/**
 * Read-only Frozen Symbol Registry + OaK/OBO/DSPy/QLoRA Alignment Corpus Exporter.
 *
 * Queries PostgreSQL 18 inside REPEATABLE READ READ ONLY / ROLLBACK.
 * Performs deterministic source-family splitting (train / val / eval) so no source file
 * leaks across splits. Outputs PROPOSAL_ONLY artifacts (never authorizes QLoRA training).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { deriveFeatureId } from './lib/topology-ontology.mjs';

const REPO_ROOT = process.cwd();
const OUT_DIR = path.join(REPO_ROOT, '.tmp', 'review', 'frozen-symbol-oak-corpus-2026-12-12');
const LIMIT = Number.parseInt(process.argv.find((a) => a.startsWith('--limit='))?.split('=')[1] ?? '5000', 10);

function sha256(val) {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const envPath of [path.join(REPO_ROOT, '.env'), path.join(REPO_ROOT, 'sveltekit-frontend', '.env')]) {
    if (!fs.existsSync(envPath)) continue;
    const line = fs.readFileSync(envPath, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
    if (line) return line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  }
  throw new Error('DATABASE_URL_REQUIRED');
}

function sourceFamilyOf(relPath) {
  const parts = String(relPath ?? '').split('/').filter(Boolean);
  if (parts[0] === 'sveltekit-frontend' && parts.length >= 4) return parts.slice(0, 4).join('/');
  return parts.slice(0, 2).join('/') || 'root';
}

function assignSplit(sourceFamily) {
  const h = Number.parseInt(sha256(sourceFamily).slice(0, 8), 16) % 100;
  if (h < 70) return 'train';
  if (h < 85) return 'val';
  return 'eval';
}

async function main() {
  const dbUrl = loadDatabaseUrl();
  const client = new pg.Client({ connectionString: dbUrl, connectionTimeoutMillis: 10000, statement_timeout: 30000 });
  await client.connect();

  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const ontRes = await client.query(`
      SELECT group_id, group_label, parent_group_id, examples
      FROM atlas_domain_ontology
      ORDER BY group_id
    `);
    const orderedOntology = ontRes.rows.map((r) => ({
      group_id: r.group_id,
      group_label: r.group_label,
      parent_group_id: r.parent_group_id ?? null,
      examples: [...(r.examples ?? [])].sort(),
    }));
    const ontologyRevision = `atlas-domain-ontology:v2:sha256:${sha256(JSON.stringify(orderedOntology))}`;

    // Pick symbols that have EG2 embeddings on their source file, balanced across domain & language
    const symRes = await client.query(
      `
      WITH eg2_files AS (
        SELECT DISTINCT ON (relative_path)
          relative_path,
          source_id AS chunk_row_id,
          domain,
          representation_id,
          model_revision
        FROM codebase_chunk_eg2_embeddings
        WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
        ORDER BY relative_path, source_id
      )
      SELECT
        sr.stable_symbol_id,
        sr.canonical_key,
        sr.language,
        sr.symbol_kind,
        sr.canonical_name,
        sr.canonical_qualified_name,
        sr.created_from_source_ref AS source_ref,
        sr.created_from_source_revision AS source_revision,
        sr.registry_revision,
        sv.symbol_version_id,
        sv.byte_start,
        sv.byte_end,
        sv.packet_key,
        sv.signature_normalized,
        ef.chunk_row_id,
        ef.domain AS domain_class,
        ef.representation_id,
        ef.model_revision
      FROM atlas_symbol_registry sr
      JOIN eg2_files ef
        ON ef.relative_path = sr.created_from_source_ref
      LEFT JOIN LATERAL (
        SELECT symbol_version_id, byte_start, byte_end, packet_key, signature_normalized
        FROM atlas_symbol_versions v
        WHERE v.stable_symbol_id = sr.stable_symbol_id
        ORDER BY v.created_at DESC NULLS LAST
        LIMIT 1
      ) sv ON TRUE
      ORDER BY sr.stable_symbol_id
      LIMIT $1
      `,
      [LIMIT],
    );

    await client.query('ROLLBACK');

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const ndjsonPath = path.join(OUT_DIR, 'frozen-symbol-oak-corpus.ndjson');
    const manifestPath = path.join(OUT_DIR, 'manifest.json');

    const splitCounts = { train: 0, val: 0, eval: 0 };
    const domainCounts = {};
    const kindCounts = {};
    let withPacketKey = 0;
    let withByteSpan = 0;

    const lines = [];
    for (const row of symRes.rows) {
      const family = sourceFamilyOf(row.source_ref);
      const split = assignSplit(family);
      splitCounts[split]++;
      domainCounts[row.domain_class] = (domainCounts[row.domain_class] || 0) + 1;
      kindCounts[row.symbol_kind] = (kindCounts[row.symbol_kind] || 0) + 1;
      if (row.packet_key) withPacketKey++;
      if (row.byte_start != null && row.byte_end != null) withByteSpan++;

      lines.push(
        JSON.stringify({
          schema: 'atlas.frozen-symbol-oak-row.v1',
          stable_symbol_id: row.stable_symbol_id,
          symbol_version_id: row.symbol_version_id ?? null,
          canonical_key: row.canonical_key,
          language: row.language,
          symbol_kind: row.symbol_kind,
          canonical_name: row.canonical_name,
          canonical_qualified_name: row.canonical_qualified_name,
          source_ref: row.source_ref,
          source_revision: row.source_revision,
          registry_revision: row.registry_revision,
          source_family: family,
          split,
          domain_class: row.domain_class,
          feature_id: deriveFeatureId({ source_ref: row.source_ref, file_path: row.source_ref }),
          ontology_revision: ontologyRevision,
          eg2_chunk_row_id: row.chunk_row_id,
          eg2_representation_id: row.representation_id,
          eg2_model_revision: row.model_revision,
          packet_key: row.packet_key ?? null,
          byte_start: row.byte_start ?? null,
          byte_end: row.byte_end ?? null,
          signature_normalized: row.signature_normalized ?? null,
        }),
      );
    }

    const ndjsonBody = lines.join('\n') + (lines.length ? '\n' : '');
    fs.writeFileSync(ndjsonPath, ndjsonBody, 'utf8');
    const ndjsonSha = sha256(ndjsonBody);

    const manifest = {
      schema: 'atlas.frozen-symbol-oak-corpus-manifest.v1',
      generatedAt: new Date().toISOString(),
      mode: 'READ_ONLY_REPEATABLE_READ',
      canonicalAuthority: false,
      qloraTrainingAuthorized: false,
      proposalOnly: true,
      ontologyRevision,
      ontologyRowCount: orderedOntology.length,
      rowCount: lines.length,
      limit: LIMIT,
      splitCounts,
      domainCounts,
      kindCounts,
      spanCoverage: {
        withPacketKey,
        withByteSpan,
      },
      artifacts: {
        ndjson: 'frozen-symbol-oak-corpus.ndjson',
        ndjsonSha256: `sha256:${ndjsonSha}`,
      },
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
