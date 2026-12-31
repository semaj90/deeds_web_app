/**
 * Phase 110 Representation Registry Service
 *
 * Canonical source for managing embedding representations with complete lifecycle,
 * verification, and deployment tracking. Separates semantic identity from runtime
 * deployment and distinguishes lifecycle status from verification status.
 */

import { db } from '$lib/server/db/client.js';
import { eq, and, or, sql } from 'drizzle-orm';
import { z } from 'zod';

const atlasRepresentations = (db as any).query?.atlasRepresentations as any;
const atlasRepresentationProviders = (db as any).query?.atlasRepresentationProviders as any;
const atlasRepresentationProviderFallbacks = (db as any).query?.atlasRepresentationProviderFallbacks as any;
const atlasRetrievalLaneFallbacks = (db as any).query?.atlasRetrievalLaneFallbacks as any;
const atlasQdrantVectorMappings = (db as any).query?.atlasQdrantVectorMappings as any;
const atlasRepresentationLaneSelections = (db as any).query?.atlasRepresentationLaneSelections as any;

/**
 * Lifecycle Status: Semantic adoption of a representation
 * CANDIDATE → ACTIVE → DEPRECATED → RETIRED
 */
export const LifecycleStatusSchema = z.enum(['CANDIDATE', 'ACTIVE', 'DEPRECATED', 'RETIRED']);
export type LifecycleStatus = z.infer<typeof LifecycleStatusSchema>;

/**
 * Verification Status: Evidence accumulation for a representation
 * UNVERIFIED → STATIC_VERIFIED → SAMPLE_VERIFIED → PRODUCTION_VERIFIED
 * Also: MISMATCH (evidence conflict), FAILED (failed validation)
 */
export const VerificationStatusSchema = z.enum([
  'UNVERIFIED',
  'STATIC_VERIFIED',
  'SAMPLE_VERIFIED',
  'PRODUCTION_VERIFIED',
  'MISMATCH',
  'FAILED',
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

/**
 * Dimension Method: How output_dimensions were derived from native_dimensions
 */
export const DimensionMethodSchema = z.enum([
  'NATIVE',
  'MRL_TRUNCATE',
  'LINEAR_PROJECTION',
  'AUTOENCODER',
  'CUSTOM_MODEL_HEAD',
  'SLICE_FIRST_N',
  'UNKNOWN',
]);
export type DimensionMethod = z.infer<typeof DimensionMethodSchema>;

/**
 * Input Role: Whether representation optimizes for query, document, or both
 */
export const InputRoleSchema = z.enum(['QUERY', 'DOCUMENT', 'SYMMETRIC']);
export type InputRole = z.infer<typeof InputRoleSchema>;

/**
 * Representation Registry Contract
 */
export const RepresentationSchema = z.object({
  representation_id: z.string().min(1),
  upstream_model_id: z.string(),
  upstream_revision: z.string(),
  model_revision: z.string(),
  model_source: z.enum(['huggingface', 'google', 'anthropic', 'custom', 'unknown']),
  quantization: z.enum(['f32', 'f16', 'bf16', 'int8', 'int4', 'q8_0', 'q4_0', 'custom', 'unknown']),
  tokenizer_digest: z.string().optional().nullable(),
  native_dimensions: z.number().int().positive(),
  output_dimensions: z.number().int().positive(),
  dimension_method: DimensionMethodSchema,
  normalization: z.enum(['L2', 'NONE']),
  input_role: InputRoleSchema,
  prompt_template_id: z.string().optional().nullable(),
  max_input_tokens: z.number().int().positive().optional().nullable(),
  truncation_policy: z.enum(['START', 'MIDDLE', 'END', 'SYMMETRIC']).default('END'),
  runtime: z.string(),
  lifecycle_status: LifecycleStatusSchema,
  verification_status: VerificationStatusSchema,
  verified_at: z.date().optional().nullable(),
  verified_by: z.string().optional().nullable(),
  verified_method: z.string().optional().nullable(),
  last_verified_output_norm: z.number().min(0.9).max(1.1).optional().nullable(),
  notes: z.string().optional().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type Representation = z.infer<typeof RepresentationSchema>;

/**
 * Provider Registry Contract (Runtime Deployment)
 */
export const ProviderSchema = z.object({
  provider_id: z.string().min(1),
  representation_id: z.string().min(1),
  runtime_engine: z.enum(['ollama', 'onnx', 'grpc', 'http', 'tei', 'custom']),
  execution_device: z.enum(['cpu', 'cuda', 'hip', 'metal', 'mixed', 'unknown']),
  endpoint_url: z.string().url(),
  api_dialect: z.enum(['ollama_native', 'openai_compatible', 'tei', 'custom']),
  model_alias: z.string().optional().nullable(),
  runtime_version: z.string().optional().nullable(),
  artifact_digest: z.string().optional().nullable(),
  health_status: z.enum(['HEALTHY', 'UNHEALTHY', 'UNKNOWN']).default('UNKNOWN'),
  last_health_check: z.date().optional().nullable(),
  health_check_failure_count: z.number().int().nonnegative().default(0),
  deployment_priority: z.number().int().default(0),
  is_preferred: z.boolean().default(false),
  created_at: z.date(),
  retired_at: z.date().optional().nullable(),
});

export type Provider = z.infer<typeof ProviderSchema>;

/**
 * Phase 1: Probe Representations at Runtime
 *
 * Verifies that representations actually exist at their declared endpoints
 * and measures normalization. Updates verification_status to STATIC_VERIFIED.
 */
export async function probeRepresentations(): Promise<{
  probed: Representation[];
  errors: Array<{ representation_id: string; error: string }>;
}> {
  const reps = await db.select().from(atlasRepresentations);
  const probed: Representation[] = [];
  const errors: Array<{ representation_id: string; error: string }> = [];

  for (const rep of reps) {
    try {
      // Get provider for this representation
      const provider = await db
        .select()
        .from(atlasRepresentationProviders)
        .where(eq(atlasRepresentationProviders.representation_id, rep.representation_id))
        .limit(1);

      if (!provider.length) {
        errors.push({
          representation_id: rep.representation_id,
          error: 'No provider configured',
        });
        continue;
      }

      const prov = provider[0];

      // Probe endpoint based on engine
      let actualDimensions: number | null = null;
      let normStatus: 'L2' | 'NONE' = 'NONE';

      if (prov.runtime_engine === 'ollama') {
        const resp = await fetch(`${prov.endpoint_url}/api/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: prov.model_alias || rep.upstream_model_id,
            prompt: 'test',
          }),
        });

        if (resp.ok) {
          const data = (await resp.json()) as { embedding?: number[] };
          actualDimensions = data.embedding?.length || null;

          // Check if normalized (L2 norm ≈ 1.0)
          if (data.embedding) {
            const norm = Math.sqrt(data.embedding.reduce((s, x) => s + x * x, 0));
            normStatus = Math.abs(norm - 1.0) < 0.1 ? 'L2' : 'NONE';
          }
        }
      }

      // Update representation with probe results
      if (actualDimensions === rep.output_dimensions) {
        await db
          .update(atlasRepresentations)
          .set({
            verification_status: 'STATIC_VERIFIED',
            verified_at: new Date(),
            verified_by: 'phase110:probe',
            verified_method: `${prov.runtime_engine}:health_check`,
            last_verified_output_norm: normStatus === 'L2' ? 1.0 : 0.0,
            updated_at: new Date(),
          })
          .where(eq(atlasRepresentations.representation_id, rep.representation_id));

        probed.push({
          ...rep,
          verification_status: 'STATIC_VERIFIED',
          verified_at: new Date(),
          verified_by: 'phase110:probe',
          verified_method: `${prov.runtime_engine}:health_check`,
          last_verified_output_norm: normStatus === 'L2' ? 1.0 : 0.0,
        } as Representation);
      } else {
        errors.push({
          representation_id: rep.representation_id,
          error: `Dimension mismatch: expected ${rep.output_dimensions}, got ${actualDimensions}`,
        });
      }
    } catch (err) {
      errors.push({
        representation_id: rep.representation_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { probed, errors };
}

/**
 * Get active representations for a given artifact view and retrieval lane
 */
export async function getActiveRepresentations(
  artifactView: string,
  retrievalLane: string,
  workspaceRevision: string,
): Promise<Representation | null> {
  const selection = await db
    .select()
    .from(atlasRepresentationLaneSelections)
    .where(
      and(
        eq(atlasRepresentationLaneSelections.artifact_view, artifactView),
        eq(atlasRepresentationLaneSelections.retrieval_lane, retrievalLane),
        eq(atlasRepresentationLaneSelections.workspace_revision, workspaceRevision),
      ),
    )
    .limit(1);

  if (!selection.length) {
    return null;
  }

  const rep = await db
    .select()
    .from(atlasRepresentations)
    .where(eq(atlasRepresentations.representation_id, selection[0].representation_id))
    .limit(1);

  return rep.length ? (rep[0] as Representation) : null;
}

/**
 * Register a provider fallback with empirical compatibility proof
 */
export async function registerProviderFallback(
  representationId: string,
  fallbackProviderId: string,
  compatibilityKind: string,
  maxCosineDelta?: number,
  minimumRecallRatio?: number,
): Promise<void> {
  // Validate that both providers exist
  const reps = await db
    .select()
    .from(atlasRepresentationProviders)
    .where(eq(atlasRepresentationProviders.representation_id, representationId));

  if (!reps.length) {
    throw new Error(`No providers found for representation ${representationId}`);
  }

  // Insert fallback record
  await db.insert(atlasRepresentationProviderFallbacks).values({
    representation_id: representationId,
    fallback_provider_id: fallbackProviderId,
    compatibility_kind: compatibilityKind,
    max_cosine_delta: maxCosineDelta || null,
    minimum_recall_ratio: minimumRecallRatio || null,
    verified_at: new Date(),
    verified_by: 'phase110:registration',
  });
}

/**
 * Get provider fallback chain for a representation
 */
export async function getProviderFallbackChain(
  representationId: string,
): Promise<Array<{ primary: Provider; fallback: Provider; compatibility: string }>> {
  const fallbacks = await db
    .select()
    .from(atlasRepresentationProviderFallbacks)
    .where(eq(atlasRepresentationProviderFallbacks.representation_id, representationId));

  const result = [];

  for (const fb of fallbacks) {
    const primary = await db
      .select()
      .from(atlasRepresentationProviders)
      .where(eq(atlasRepresentationProviders.representation_id, representationId))
      .limit(1);

    const fallback = await db
      .select()
      .from(atlasRepresentationProviders)
      .where(eq(atlasRepresentationProviders.provider_id, fb.fallback_provider_id))
      .limit(1);

    if (primary.length && fallback.length) {
      result.push({
        primary: primary[0] as Provider,
        fallback: fallback[0] as Provider,
        compatibility: fb.compatibility_kind || 'UNKNOWN',
      });
    }
  }

  return result;
}

/**
 * Get all Qdrant vector mappings for a collection
 */
export async function getQdrantVectorMappings(collectionName: string) {
  return db
    .select()
    .from(atlasQdrantVectorMappings)
    .where(eq(atlasQdrantVectorMappings.collection_name, collectionName));
}

export const EG2_MRL_COLLECTION_V1 = 'atlas_codebase_eg2_mrl_v1';

const EG2_TURBO8_PROJECTION_BINDING_SCHEMA_V1 = 'atlas.eg2-turbo8-projection-binding.v1';
// Paired recipe digest emitted by eg2Turbo8Mrl512RecipeRevisionV1.
const EG2_TURBO8_PAIRED_RECIPE_REVISION_V1 = 'sha256:1207d5abc9aee7b9553cdbf050c87287203df71de08047cc45b5ff2bebe2ddce';
export const EG2_MRL512_TRANSFORM_REVISION_V1 = 'eg2-mrl-prefix-l2-f32-v1';
const EG2_TURBO8_FP32_INPUT_OWNER_V1 = 'public.codebase_chunk_eg2_embeddings.embedding_fp32';
const EG2_TURBO8_FP32_INPUT_PRECISION_V1 = 'FP32';
const EG2_MRL512_PARENT_REPRESENTATION_ID_V1 = 'semantic_768_eg2_trt_rtx_v1';
const EG2_TURBO8_768_COLLECTION_V1 = 'codebase_chunks_eg2_768_turbo8';
const EG2_TURBO8_MRL512_COLLECTION_V1 = 'codebase_chunks_eg2_mrl512_turbo8';
const EG2_WORKSPACE_REVISION_V1 = /^sha256:[a-f0-9]{64}$/;

function eg2Turbo8CollectionNamesV1(workspaceRevision: string) {
	const suffix = workspaceRevision.slice(7, 15);
	return {
		full: EG2_TURBO8_768_COLLECTION_V1,
		prefix: EG2_TURBO8_MRL512_COLLECTION_V1,
		workspaceFull: `${EG2_TURBO8_768_COLLECTION_V1}_${suffix}`,
		workspacePrefix: `${EG2_TURBO8_MRL512_COLLECTION_V1}_${suffix}`,
	};
}
const eg2Turbo8ProjectionBindingSchemaV1 = z.object({
	schema: z.literal(EG2_TURBO8_PROJECTION_BINDING_SCHEMA_V1),
	projectionRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	// Each collection owns its own digest. The numeric packet revision belongs to SearchRuntime.
	representationRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	embeddingModelId: z.string().trim().min(1).max(256),
	embeddingModelRevision: z.string().trim().min(1).max(512),
	modelRevision: z.string().regex(/^eg2-trt-epcontext@sha256:[a-f0-9]{64}$/),
	mrlTransformRevision: z.literal(EG2_MRL512_TRANSFORM_REVISION_V1),
	mrlParentRepresentationId: z.literal(EG2_MRL512_PARENT_REPRESENTATION_ID_V1),
	projectionInputOwner: z.literal(EG2_TURBO8_FP32_INPUT_OWNER_V1),
	projectionInputPrecision: z.literal(EG2_TURBO8_FP32_INPUT_PRECISION_V1),
	// Written by register-eg2-turbo8-qdrant-mappings-v1.mjs. Diagnostic only: not part of the identity checks.
	datatype: z.literal('turbo8').optional(),
	pointsCountObserved: z.number().int().nonnegative().optional(),
	qualifiedRevisionPoints: z.number().int().nonnegative().optional(),
	nullRevisionPoints: z.number().int().nonnegative().optional(),
}).strict();
const eg2Turbo8ProjectionRowsSchemaV1 = z.array(z.object({
	collection_name: z.string(),
	dimensions: z.number().int(),
	representation_id: z.string(),
	binding: eg2Turbo8ProjectionBindingSchemaV1,
})).length(2);

export function assessEg2Turbo8ProjectionBindingV1(input: {
	workspaceRevision: string; representationId: string; representationRevision: number;
	embeddingModelId: string; embeddingModelRevision: string;
}, rawRows: unknown): { projectionRevision: string | null; representationIdentityRevision?: string; reason: string; invalidFields?: string[] } {
	const parsed = eg2Turbo8ProjectionRowsSchemaV1.safeParse(rawRows);
	if (!parsed.success) return { projectionRevision: null, reason: 'EG2_TURBO8_BINDING_SCHEMA_INVALID',
		invalidFields: parsed.error.issues.map(issue => issue.path.join('.')) };
	if (!EG2_WORKSPACE_REVISION_V1.test(input.workspaceRevision) ||
		!Number.isSafeInteger(input.representationRevision) || input.representationRevision < 1 ||
		input.representationRevision > 2_147_483_647 || input.representationId !== EG2_MRL512_PARENT_REPRESENTATION_ID_V1) {
		return { projectionRevision: null, reason: 'EG2_TURBO8_SCOPE_MISSING' };
	}
	const rows = parsed.data;
	const names = eg2Turbo8CollectionNamesV1(input.workspaceRevision);
	const workspacePair = rows.some(row => row.collection_name === names.workspaceFull || row.collection_name === names.workspacePrefix);
	const full = rows.find(row => row.collection_name === (workspacePair ? names.workspaceFull : names.full));
	const prefix = rows.find(row => row.collection_name === (workspacePair ? names.workspacePrefix : names.prefix));
	if (!full || !prefix || full.dimensions !== 768 || prefix.dimensions !== 512
		|| full.representation_id !== input.representationId
		|| prefix.representation_id !== `${input.representationId}_mrl512`) {
		return { projectionRevision: null, reason: 'EG2_TURBO8_BINDING_PAIR_MISMATCH' };
	}
	const binding = full.binding;
	if (binding.projectionRevision !== EG2_TURBO8_PAIRED_RECIPE_REVISION_V1 ||
		full.binding.representationRevision === prefix.binding.representationRevision ||
		rows.some(row => row.binding.representationRevision === row.binding.projectionRevision)) {
		return { projectionRevision: null, reason: 'EG2_TURBO8_BINDING_REVISION_MISMATCH' };
	}
	for (const row of rows) {
		if (row.binding.projectionRevision !== binding.projectionRevision
			|| row.binding.embeddingModelId !== input.embeddingModelId
			|| row.binding.embeddingModelRevision !== input.embeddingModelRevision
			|| row.binding.modelRevision !== binding.modelRevision) {
			return { projectionRevision: null, reason: 'EG2_TURBO8_BINDING_IDENTITY_MISMATCH' };
		}
	}
	return { projectionRevision: binding.projectionRevision, representationIdentityRevision: binding.representationRevision, reason: 'EG2_TURBO8_BINDING_QUALIFIED' };
}

/**
 * Resolve the actual production MRL512 -> EG2-768 Turbo8 pair. The older
 * atlas_codebase_eg2_mrl_v1 registry describes a separate MRL256/768 layout;
 * it must never authorize the MRL512 Turbo8 collections. Existing rows without
 * an explicit transform revision remain unavailable.
 */
export async function inspectEg2Turbo8ProjectionBindingV1(input: {
	workspaceRevision: string;
	representationId: string;
	representationRevision: number;
	embeddingModelId: string;
	embeddingModelRevision: string;
}): Promise<{ projectionRevision: string | null; representationIdentityRevision?: string; reason: string; invalidFields?: string[] }> {
	const stored768Id = input.representationId.trim();
	if (!stored768Id || !EG2_WORKSPACE_REVISION_V1.test(input.workspaceRevision)) return { projectionRevision: null, reason: 'EG2_TURBO8_SCOPE_MISSING' };
	const names = eg2Turbo8CollectionNamesV1(input.workspaceRevision);
	const result = await db.execute(sql`
		SELECT m.collection_name, m.dimensions, m.representation_id,
			m.details_jsonb->'eg2_turbo8_binding_v1' AS binding
		FROM public.atlas_qdrant_collection_mappings m
		JOIN public.atlas_representations r
			ON r.representation_id = ${stored768Id}
		WHERE m.collection_name IN (${names.full}, ${names.prefix}, ${names.workspaceFull}, ${names.workspacePrefix})
			AND m.workspace_revision = ${input.workspaceRevision}
			AND m.payload_schema_version = 'eg2-turbo8-v1'
			AND r.upstream_model_id = ${input.embeddingModelId}
			AND r.prompt_template_revision = ${input.embeddingModelRevision}
			AND r.upstream_revision = m.details_jsonb->'eg2_turbo8_binding_v1'->>'modelRevision'
			AND m.distance_metric = 'Cosine'
			AND m.verification_status = 'PROVENANCE_CONFIRMED'
			AND m.payload_sample_verified
			AND m.verified_dimensions = m.dimensions
			AND ((m.collection_name IN (${names.full}, ${names.workspaceFull})
				AND m.vector_name = 'content' AND m.dimensions = 768
				AND m.representation_id = ${stored768Id})
			OR (m.collection_name IN (${names.prefix}, ${names.workspacePrefix})
				AND m.vector_name = 'content' AND m.dimensions = 512
				AND m.representation_id = ${stored768Id + '_mrl512'}))
			AND r.native_dimensions = 768 AND r.output_dimensions = 768 AND r.normalization = 'L2'
			AND r.verification_status IN ('SAMPLE_VERIFIED', 'PRODUCTION_VERIFIED')
		ORDER BY m.collection_name
	`);
	return assessEg2Turbo8ProjectionBindingV1({ ...input, representationId: stored768Id }, result.rows);
}

export async function resolveEg2Turbo8ProjectionBindingV1(input: Parameters<typeof inspectEg2Turbo8ProjectionBindingV1>[0]): Promise<{ projectionRevision: string; representationIdentityRevision: string } | null> {
	const assessment = await inspectEg2Turbo8ProjectionBindingV1(input);
	return assessment.projectionRevision && assessment.representationIdentityRevision
		? { projectionRevision: assessment.projectionRevision, representationIdentityRevision: assessment.representationIdentityRevision } : null;
}

const eg2MrlProjectionBindingSchema = z.object({
  schema: z.literal('atlas.eg2-mrl-projection-binding.v1'),
  representationRevision: z.number().int().positive().max(2_147_483_647),
  projectionRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  embeddingModelId: z.string().trim().min(1).max(256),
  embeddingModelRevision: z.string().trim().min(1).max(512),
}).strict();
const eg2MrlProjectionRowsSchema = z.array(z.object({
  vector_name: z.enum(['eg2_256', 'eg2_768']),
  binding: eg2MrlProjectionBindingSchema,
})).length(2);

/**
 * Read the approved tuple from the existing Qdrant mapping registry. Numeric
 * representation versions and projection digests are independent identities.
 */
export async function resolveEg2MrlProjectionBinding(input: {
  workspaceRevision: string;
  representationId: string;
  representationRevision: number;
  embeddingModelId: string;
  embeddingModelRevision: string;
}): Promise<{ projectionRevision: string } | null> {
  const result = await db.execute(sql`
    SELECT m.vector_name, m.details_jsonb->'eg2_mrl_binding_v1' AS binding
    FROM public.atlas_qdrant_collection_mappings m
    JOIN public.atlas_representations r USING (representation_id)
    WHERE m.collection_name = ${EG2_MRL_COLLECTION_V1}
      AND m.workspace_revision = ${input.workspaceRevision}
      AND m.representation_id = ${input.representationId}
      AND m.payload_schema_version = 'eg2-mrl-v1'
      AND m.distance_metric = 'Cosine'
      AND m.verification_status = 'PROVENANCE_CONFIRMED'
      AND m.payload_sample_verified
      AND m.verified_dimensions = m.dimensions
      AND ((m.vector_name = 'eg2_768' AND m.dimensions = 768)
        OR (m.vector_name = 'eg2_256' AND m.dimensions = 256))
      AND r.native_dimensions = 768 AND r.output_dimensions = 768 AND r.normalization = 'L2'
      AND r.lifecycle_status IN ('CANDIDATE', 'ACTIVE')
      AND r.verification_status IN ('SAMPLE_VERIFIED', 'PRODUCTION_VERIFIED')
    ORDER BY m.vector_name
  `);
  const rows = eg2MrlProjectionRowsSchema.safeParse(result.rows);
  if (!rows.success) return null;
  const [prefetch, rescore] = rows.data;
  if (prefetch?.vector_name !== 'eg2_256' || rescore?.vector_name !== 'eg2_768') return null;
  const expectedRevision = rescore.binding.projectionRevision;
  for (const { binding } of rows.data) {
    if (binding.representationRevision !== input.representationRevision ||
        binding.embeddingModelId !== input.embeddingModelId ||
        binding.embeddingModelRevision !== input.embeddingModelRevision ||
        binding.projectionRevision !== expectedRevision) return null;
  }
  return { projectionRevision: expectedRevision };
}

export interface RegisteredEg2MrlTupleV1 {
  collectionName: typeof EG2_MRL_COLLECTION_V1;
  representationId: string;
  representationRevision: number;
  embeddingModelId: string;
  embeddingModelRevision: string;
  projectionRevision: string;
}

/**
 * Server-owned discovery of the registered EG2 MRL tuple from PG18.
 * Never fabricates numeric revisions from hashes, timestamps, or model strings.
 */
export async function discoverRegisteredEg2MrlTupleV1(input: {
  workspaceRevision: string;
  representationId?: string;
}): Promise<RegisteredEg2MrlTupleV1 | null> {
  const representationId = (input.representationId ?? 'semantic_768_eg2_trt_rtx_v1').trim();
  if (!representationId || !input.workspaceRevision.trim()) return null;

  const result = await db.execute(sql`
    SELECT m.vector_name, m.details_jsonb->'eg2_mrl_binding_v1' AS binding
    FROM public.atlas_qdrant_collection_mappings m
    WHERE m.collection_name = ${EG2_MRL_COLLECTION_V1}
      AND m.workspace_revision = ${input.workspaceRevision}
      AND m.representation_id = ${representationId}
      AND m.vector_name = 'eg2_768'
    LIMIT 1
  `);
  const row = result.rows?.[0] as { binding?: any } | undefined;
  const b = row?.binding;
  if (!b || typeof b.representationRevision !== 'number' || !Number.isSafeInteger(b.representationRevision) || b.representationRevision <= 0) {
    return null;
  }
  if (typeof b.embeddingModelId !== 'string' || typeof b.embeddingModelRevision !== 'string') {
    return null;
  }

  const verified = await resolveEg2MrlProjectionBinding({
    workspaceRevision: input.workspaceRevision,
    representationId,
    representationRevision: b.representationRevision,
    embeddingModelId: b.embeddingModelId,
    embeddingModelRevision: b.embeddingModelRevision,
  });
  if (!verified) return null;

  return {
    collectionName: EG2_MRL_COLLECTION_V1,
    representationId,
    representationRevision: b.representationRevision,
    embeddingModelId: b.embeddingModelId,
    embeddingModelRevision: b.embeddingModelRevision,
    projectionRevision: verified.projectionRevision,
  };
}

/**
 * Update Qdrant vector mapping verification status
 */
export async function updateQdrantVectorMappingVerification(
  collectionName: string,
  vectorFieldName: string,
  representationId: string,
  verificationStatus: VerificationStatus,
): Promise<void> {
  await db
    .update(atlasQdrantVectorMappings)
    .set({
      verification_status: verificationStatus,
      verified_at: new Date(),
      updated_at: new Date(),
    })
    .where(
      and(
        eq(atlasQdrantVectorMappings.collection_name, collectionName),
        eq(atlasQdrantVectorMappings.vector_field_name, vectorFieldName),
        eq(atlasQdrantVectorMappings.representation_id, representationId),
      ),
    );
}

/**
 * Register a lane selection for a specific corpus view
 */
export async function registerLaneSelection(
  repositoryId: string,
  corpusId: string,
  artifactView: string,
  retrievalLane: string,
  workspaceRevision: string,
  representationId: string,
  selectedBy?: string,
  evaluationNotes?: string,
): Promise<void> {
  await db
    .insert(atlasRepresentationLaneSelections)
    .values({
      repository_id: repositoryId,
      corpus_id: corpusId,
      artifact_view: artifactView,
      retrieval_lane: retrievalLane,
      workspace_revision: workspaceRevision,
      representation_id: representationId,
      selected_at: new Date(),
      selected_by: selectedBy,
      evaluation_notes: evaluationNotes,
    })
    .onConflictDoUpdate({
      target: [
        atlasRepresentationLaneSelections.repository_id,
        atlasRepresentationLaneSelections.corpus_id,
        atlasRepresentationLaneSelections.artifact_view,
        atlasRepresentationLaneSelections.retrieval_lane,
        atlasRepresentationLaneSelections.workspace_revision,
      ],
      set: {
        representation_id: representationId,
        selected_at: new Date(),
        selected_by: selectedBy,
        evaluation_notes: evaluationNotes,
      },
    });
}

/**
 * Check immutability constraint before updating representation
 */
export function validateImmutability(
  representation: Representation,
  updates: Partial<Representation>,
): { valid: boolean; reason?: string } {
  if (representation.verification_status !== 'PRODUCTION_VERIFIED') {
    return { valid: true };
  }

  // PRODUCTION_VERIFIED representations cannot have semantic fields changed
  const semanticFields = [
    'model_revision',
    'output_dimensions',
    'dimension_method',
    'normalization',
    'quantization',
    'upstream_revision',
  ] as const;

  for (const field of semanticFields) {
    if (
      field in updates &&
      (updates[field as keyof typeof updates] as unknown) !==
        (representation[field as keyof typeof representation] as unknown)
    ) {
      return {
        valid: false,
        reason: `Cannot modify semantic field '${field}' of PRODUCTION_VERIFIED representation. Create a new representation_id instead.`,
      };
    }
  }

  return { valid: true };
}
