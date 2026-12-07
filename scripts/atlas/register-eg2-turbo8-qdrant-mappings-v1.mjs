#!/usr/bin/env node
/**
 * Dry-run-by-default registration planner/verifier for EG2 Turbo8 Qdrant collections:
 *   - codebase_chunks_eg2_mrl512_turbo8 (content: 512D Cosine turbo8)
 *   - codebase_chunks_eg2_768_turbo8    (content: 768D Cosine turbo8)
 *
 * Verifies live Qdrant collection specs + sample payload readback and checks
 * public.atlas_representations / public.atlas_qdrant_collection_mappings in PG18.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'sveltekit-frontend/package.json'));
const dotenv = require('dotenv');
for (const envFile of ['.env', '.env.local', 'sveltekit-frontend/.env', 'sveltekit-frontend/.env.local']) {
  dotenv.config({ path: path.resolve(ROOT, envFile), override: false, quiet: true });
}
const { Pool } = require('pg');

const QDRANT_URL = (process.env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/+$/, '');
const DB_URL = process.env.DATABASE_URL || 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
const APPLY = process.argv.includes('--apply');

const TARGETS = [
  {
    collectionName: 'codebase_chunks_eg2_mrl512_turbo8',
    vectorName: 'content',
    representationId: 'semantic_768_eg2_trt_rtx_v1_mrl512',
    dimensions: 512,
    distanceMetric: 'Cosine',
    payloadSchemaVersion: 'eg2-turbo8-v1',
  },
  {
    collectionName: 'codebase_chunks_eg2_768_turbo8',
    vectorName: 'content',
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    dimensions: 768,
    distanceMetric: 'Cosine',
    payloadSchemaVersion: 'eg2-turbo8-v1',
  },
];

async function inspectQdrantTarget(target) {
  const infoRes = await fetch(`${QDRANT_URL}/collections/${target.collectionName}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!infoRes.ok) {
    throw new Error(`QDRANT_COLLECTION_UNAVAILABLE:${target.collectionName}:${infoRes.status}`);
  }
  const info = await infoRes.json();
  const vecCfg = info?.result?.config?.params?.vectors?.[target.vectorName];
  if (!vecCfg || vecCfg.size !== target.dimensions || vecCfg.distance !== target.distanceMetric || vecCfg.datatype !== 'turbo8') {
    throw new Error(`QDRANT_VECTOR_CONTRACT_MISMATCH:${target.collectionName}:${JSON.stringify(vecCfg)}`);
  }

  let pointsCount = 0;
  let nullRevisionCount = 0;
  let sample = null;
  let offset = null;
  while (true) {
    const scrollRes = await fetch(`${QDRANT_URL}/collections/${target.collectionName}/points/scroll`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 1000, offset, with_payload: true, with_vector: false }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!scrollRes.ok) {
      throw new Error(`QDRANT_SCROLL_FAILED:${target.collectionName}:${scrollRes.status}`);
    }
    const scrollData = await scrollRes.json();
    const points = scrollData?.result?.points ?? [];
    for (const pt of points) {
      pointsCount++;
      if (!sample && pt?.payload?.workspace_revision && pt?.payload?.source_revision) {
        sample = pt.payload;
      }
      if (!pt?.payload?.workspace_revision || !pt?.payload?.source_revision) {
        nullRevisionCount++;
      }
    }
    offset = scrollData?.result?.next_page_offset ?? null;
    if (offset === null || points.length === 0) break;
  }
  if (pointsCount === 0 || !sample) {
    throw new Error(`QDRANT_EMPTY_OR_UNQUALIFIED_COLLECTION:${target.collectionName}`);
  }

  return {
    collectionName: target.collectionName,
    pointsCount,
    qualifiedRevisionPoints: pointsCount - nullRevisionCount,
    nullRevisionPoints: nullRevisionCount,
    vectorName: target.vectorName,
    dimensions: vecCfg.size,
    datatype: vecCfg.datatype,
    sampleRepresentationId: sample.representation_id ?? null,
    sampleWorkspaceRevision: sample.workspace_revision ?? null,
    sampleSourceRevision: sample.source_revision ?? null,
    sampleModelRevision: sample.model_revision ?? null,
  };
}

async function main() {
  const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 5000 });
  try {
    const qdrantChecks = [];
    for (const target of TARGETS) {
      qdrantChecks.push(await inspectQdrantTarget(target));
    }

    const repIds = TARGETS.map((t) => t.representationId);
    const repRes = await pool.query(
      'SELECT representation_id, native_dimensions, output_dimensions, lifecycle_status, verification_status FROM public.atlas_representations WHERE representation_id = ANY($1::text[])',
      [repIds],
    );
    const mapRes = await pool.query(
      'SELECT collection_name, vector_name, representation_id, workspace_revision, verification_status FROM public.atlas_qdrant_collection_mappings WHERE collection_name = ANY($1::text[])',
      [TARGETS.map((t) => t.collectionName)],
    );

    const registeredRepIds = new Set(repRes.rows.map((r) => r.representation_id));
    const missingRepresentations = repIds.filter((id) => !registeredRepIds.has(id));

    const pgNullRes = await pool.query(
      `SELECT count(*) FILTER (WHERE c.source_revision IS NULL OR c.workspace_revision IS NULL)::int AS pg_null_rev
       FROM public.codebase_chunk_eg2_embeddings e
       JOIN public.codebase_chunk_index c ON c.id = e.source_id
       WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1'`,
    );
    const pgNullRevisionCount = Number(pgNullRes.rows[0]?.pg_null_rev ?? 0);

    const blockers = [];
    for (const c of qdrantChecks) {
      if (c.nullRevisionPoints !== pgNullRevisionCount) {
        blockers.push(`QDRANT_PG_NULL_REVISION_MISMATCH:${c.collectionName}:${c.nullRevisionPoints}!=${pgNullRevisionCount}`);
      }
    }

    if (APPLY) {
      if (blockers.length > 0) {
        throw new Error(`TURBO8_REGISTRATION_BLOCKED:${blockers.join('|')}`);
      }
      if (missingRepresentations.includes('semantic_768_eg2_trt_rtx_v1_mrl512')) {
        await pool.query(
          `INSERT INTO public.atlas_representations (
            representation_id, schema_version, upstream_model_id, upstream_revision,
            tokenizer_revision, artifact_digest, native_dimensions, output_dimensions,
            dimension_method, normalization, pooling, quantization, input_role,
            prompt_template_id, prompt_template_revision, max_input_tokens,
            truncation_policy, lifecycle_status, verification_status, verified_at, notes
          )
          SELECT
            'semantic_768_eg2_trt_rtx_v1_mrl512', schema_version, upstream_model_id, upstream_revision,
            tokenizer_revision, artifact_digest, 768, 512,
            'MRL_TRUNCATE', 'L2', pooling, 'int8', input_role,
            prompt_template_id, prompt_template_revision, max_input_tokens,
            truncation_policy, 'CANDIDATE', 'SAMPLE_VERIFIED', NOW(),
            'E9: EmbeddingGemma 2 TRT-RTX MRL512 Turbo8 prefilter projection'
          FROM public.atlas_representations
          WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
          ON CONFLICT (representation_id) DO NOTHING`,
        );
      }
      for (let i = 0; i < TARGETS.length; i++) {
        const t = TARGETS[i];
        const q = qdrantChecks[i];
        await pool.query(
          `INSERT INTO public.atlas_qdrant_collection_mappings (
            collection_name, vector_name, representation_id, dimensions, distance_metric,
            payload_schema_version, workspace_revision, is_primary, verification_status,
            verified_at, verified_dimensions, payload_sample_verified, provenance_source, details_jsonb
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, false, 'PROVENANCE_CONFIRMED',
            NOW(), $4, true, 'NAMED_VECTOR_CONFIG', $8::jsonb
          )
          ON CONFLICT (collection_name, vector_name) DO UPDATE SET
            representation_id = EXCLUDED.representation_id,
            workspace_revision = EXCLUDED.workspace_revision,
            verification_status = EXCLUDED.verification_status,
            verified_at = NOW(),
            verified_dimensions = EXCLUDED.verified_dimensions,
            payload_sample_verified = true,
            details_jsonb = EXCLUDED.details_jsonb`,
          [
            t.collectionName,
            t.vectorName,
            t.representationId,
            t.dimensions,
            t.distanceMetric,
            t.payloadSchemaVersion,
            q.sampleWorkspaceRevision,
            JSON.stringify({
              eg2_turbo8_binding_v1: {
                schema: 'atlas.eg2-turbo8-projection-binding.v1',
                datatype: 'turbo8',
                modelRevision: q.sampleModelRevision,
                pointsCountObserved: q.pointsCount,
                qualifiedRevisionPoints: q.qualifiedRevisionPoints,
                nullRevisionPoints: q.nullRevisionPoints,
              },
            }),
          ],
        );
      }
    }

    const finalRepRes = await pool.query(
      'SELECT representation_id, native_dimensions, output_dimensions, dimension_method, quantization, lifecycle_status, verification_status FROM public.atlas_representations WHERE representation_id = ANY($1::text[])',
      [repIds],
    );
    const finalMapRes = await pool.query(
      'SELECT collection_name, vector_name, representation_id, dimensions, workspace_revision, is_primary, verification_status FROM public.atlas_qdrant_collection_mappings WHERE collection_name = ANY($1::text[])',
      [TARGETS.map((t) => t.collectionName)],
    );

    console.log(JSON.stringify({
      schema: 'atlas.eg2-turbo8-mapping-registration.v1',
      mode: APPLY ? 'APPLY' : 'DRY_RUN',
      writesPerformed: APPLY && blockers.length === 0,
      canonicalAuthority: false,
      pgNullRevisionCount,
      qdrantChecks,
      representations: finalRepRes.rows,
      mappings: finalMapRes.rows,
      blockers,
    }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
