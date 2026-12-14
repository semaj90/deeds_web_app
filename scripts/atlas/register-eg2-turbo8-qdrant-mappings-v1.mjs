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
import {
  classifyEg2Turbo8ProjectionInputV1,
  EG2_TURBO8_FP32_INPUT_OWNER_V1,
  EG2_TURBO8_FP32_INPUT_PRECISION_V1,
  requireExplicitDatabaseUrl,
} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'sveltekit-frontend/package.json'));
const dotenv = require('dotenv');
for (const envFile of ['.env', '.env.local', 'sveltekit-frontend/.env', 'sveltekit-frontend/.env.local']) {
  dotenv.config({ path: path.resolve(ROOT, envFile), override: false, quiet: true });
}
const { Pool } = require('pg');

const QDRANT_URL = (process.env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/+$/, '');
const APPLY = process.argv.includes('--apply');
const MRL512_TRANSFORM_REVISION = 'eg2-mrl-prefix-l2-f32-v1';
const MRL512_PARENT_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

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
  let missingProjectionRevisionCount = 0;
  let invalidProjectionRevisionCount = 0;
  let missingMrlTransformRevisionCount = 0;
  let invalidMrlTransformRevisionCount = 0;
  let missingMrlParentRepresentationCount = 0;
  let invalidMrlParentRepresentationCount = 0;
  let missingFp32ProjectionInputCount = 0;
  let mismatchedFp32ProjectionInputCount = 0;
  let qualifiedFp32ProjectionInputCount = 0;
  const mrlTransformRevisions = new Set();
  const projectionRevisions = new Set();
  const representationRevisions = new Set();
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
      const fp32InputStatus = classifyEg2Turbo8ProjectionInputV1(pt?.payload);
      if (fp32InputStatus === 'QUALIFIED_FP32') qualifiedFp32ProjectionInputCount++;
      else if (fp32InputStatus === 'MISSING') missingFp32ProjectionInputCount++;
      else mismatchedFp32ProjectionInputCount++;
      if (!sample && pt?.payload?.workspace_revision && pt?.payload?.source_revision) {
        sample = pt.payload;
      }
      if (!pt?.payload?.workspace_revision || !pt?.payload?.source_revision) {
        nullRevisionCount++;
      }
      if (target.collectionName === 'codebase_chunks_eg2_mrl512_turbo8') {
        const transformRevision = pt?.payload?.mrl_transform_revision;
        if (typeof transformRevision !== 'string' || transformRevision.length === 0) {
          missingMrlTransformRevisionCount++;
        } else if (transformRevision !== MRL512_TRANSFORM_REVISION) {
          invalidMrlTransformRevisionCount++;
        } else {
          mrlTransformRevisions.add(transformRevision);
        }
        const parentRepresentationId = pt?.payload?.mrl_parent_representation_id;
        if (typeof parentRepresentationId !== 'string' || parentRepresentationId.length === 0) {
          missingMrlParentRepresentationCount++;
        } else if (parentRepresentationId !== MRL512_PARENT_REPRESENTATION_ID) {
          invalidMrlParentRepresentationCount++;
        }
      }
      const projectionRevision = pt?.payload?.projection_revision;
      if (typeof projectionRevision !== 'string' || projectionRevision.length === 0) {
        missingProjectionRevisionCount++;
      } else if (!/^sha256:[a-f0-9]{64}$/.test(projectionRevision)) {
        invalidProjectionRevisionCount++;
      } else {
        projectionRevisions.add(projectionRevision);
      }
      const representationRevision = pt?.payload?.representation_revision;
      const parsedRepresentationRevision = typeof representationRevision === 'number'
        ? representationRevision
        : typeof representationRevision === 'string' && /^\d+$/.test(representationRevision)
          ? Number(representationRevision)
          : NaN;
      if (Number.isSafeInteger(parsedRepresentationRevision) && parsedRepresentationRevision > 0) {
        representationRevisions.add(parsedRepresentationRevision);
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
    missingProjectionRevisionPoints: missingProjectionRevisionCount,
    invalidProjectionRevisionPoints: invalidProjectionRevisionCount,
    missingMrlTransformRevisionCount,
    invalidMrlTransformRevisionCount,
    missingMrlParentRepresentationCount,
    invalidMrlParentRepresentationCount,
    missingFp32ProjectionInputCount,
    mismatchedFp32ProjectionInputCount,
    qualifiedFp32ProjectionInputCount,
    mrlTransformRevisions: [...mrlTransformRevisions].sort(),
    projectionRevisions: [...projectionRevisions].sort(),
    representationRevisions: [...representationRevisions].sort((a, b) => a - b),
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
  const pool = new Pool({ connectionString: requireExplicitDatabaseUrl(), connectionTimeoutMillis: 5000 });
  try {
    const qdrantChecks = [];
    for (const target of TARGETS) {
      qdrantChecks.push(await inspectQdrantTarget(target));
    }

    const repIds = TARGETS.map((t) => t.representationId);
    const repRes = await pool.query(
      `SELECT representation_id, upstream_model_id, upstream_revision, prompt_template_revision,
              native_dimensions, output_dimensions, lifecycle_status, verification_status
       FROM public.atlas_representations WHERE representation_id = ANY($1::text[])`,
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
      if (c.missingFp32ProjectionInputCount > 0 || c.mismatchedFp32ProjectionInputCount > 0 ||
          c.qualifiedFp32ProjectionInputCount !== c.pointsCount) {
        blockers.push(`QDRANT_FP32_PROJECTION_INPUT_UNQUALIFIED:${c.collectionName}:missing=${c.missingFp32ProjectionInputCount}:mismatched=${c.mismatchedFp32ProjectionInputCount}:qualified=${c.qualifiedFp32ProjectionInputCount}/${c.pointsCount}`);
      }
      if (c.nullRevisionPoints !== pgNullRevisionCount) {
        blockers.push(`QDRANT_PG_NULL_REVISION_MISMATCH:${c.collectionName}:${c.nullRevisionPoints}!=${pgNullRevisionCount}`);
      }
      if (c.missingProjectionRevisionPoints > 0 || c.invalidProjectionRevisionPoints > 0 || c.projectionRevisions.length !== 1) {
        blockers.push(`QDRANT_PROJECTION_REVISION_UNQUALIFIED:${c.collectionName}:missing=${c.missingProjectionRevisionPoints}:invalid=${c.invalidProjectionRevisionPoints}:distinct=${c.projectionRevisions.length}`);
      }
      if (c.representationRevisions.length !== 1) {
        blockers.push(`QDRANT_REPRESENTATION_REVISION_UNQUALIFIED:${c.collectionName}:distinct=${c.representationRevisions.length}`);
      }
      if (c.collectionName === 'codebase_chunks_eg2_mrl512_turbo8' &&
          (c.missingMrlTransformRevisionCount > 0 || c.invalidMrlTransformRevisionCount > 0 ||
            c.mrlTransformRevisions.length !== 1 || c.mrlTransformRevisions[0] !== MRL512_TRANSFORM_REVISION ||
            c.missingMrlParentRepresentationCount > 0 || c.invalidMrlParentRepresentationCount > 0)) {
        blockers.push(`QDRANT_MRL512_TRANSFORM_UNQUALIFIED:${c.collectionName}:transformMissing=${c.missingMrlTransformRevisionCount}:transformInvalid=${c.invalidMrlTransformRevisionCount}:parentMissing=${c.missingMrlParentRepresentationCount}:parentInvalid=${c.invalidMrlParentRepresentationCount}`);
      }
    }
    if (qdrantChecks.length === 2) {
      const [mrl512, full768] = qdrantChecks;
      if (mrl512.projectionRevisions[0] !== full768.projectionRevisions[0]) {
        blockers.push('QDRANT_TURBO8_TRANSFORM_REVISION_PAIR_MISMATCH');
      }
      if (mrl512.representationRevisions[0] !== full768.representationRevisions[0]) {
        blockers.push('QDRANT_TURBO8_REPRESENTATION_REVISION_PAIR_MISMATCH');
      }
    }
    const baseRepresentation = repRes.rows.find((r) => r.representation_id === 'semantic_768_eg2_trt_rtx_v1');
    if (!baseRepresentation?.upstream_model_id || !baseRepresentation?.prompt_template_revision || !baseRepresentation?.upstream_revision) {
      blockers.push('EG2_BASE_REPRESENTATION_LINEAGE_INCOMPLETE');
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
                projectionRevision: q.projectionRevisions[0],
                representationRevision: q.representationRevisions[0],
                embeddingModelId: repRes.rows.find((r) => r.representation_id === 'semantic_768_eg2_trt_rtx_v1')?.upstream_model_id,
                embeddingModelRevision: repRes.rows.find((r) => r.representation_id === 'semantic_768_eg2_trt_rtx_v1')?.prompt_template_revision,
                modelRevision: q.sampleModelRevision,
                mrlTransformRevision: MRL512_TRANSFORM_REVISION,
                mrlParentRepresentationId: MRL512_PARENT_REPRESENTATION_ID,
                projectionInputOwner: EG2_TURBO8_FP32_INPUT_OWNER_V1,
                projectionInputPrecision: EG2_TURBO8_FP32_INPUT_PRECISION_V1,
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

if (process.env.NODE_TEST_CONTEXT === undefined && process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
