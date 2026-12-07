// Read-only alignment of EG2 inventory rows with existing symbol/AST evidence owners (v1).
//
// Inventory rows are canonical chunks that have a semantic_768 vector but no row for the target EG2
// representation. They are NOT approved embedding work. This module only counts how much exact
// structured evidence already exists for them. It never writes, never grants, never creates a registry.
//
// Owners (do not duplicate): public.atlas_symbol_registry (identity), public.atlas_symbol_versions
// (source_ref + source_revision + spans), public.atlas_ast_nodes (relative_path + source_revision + spans).
// A match on path/ref alone is reported separately and is never treated as evidence.

export const EG2_INVENTORY_ALIGNMENT_REVISION = 'atlas.eg2-inventory-alignment.v2';
export const EG2_DEFAULT_TARGET_REPRESENTATION_V1 = 'semantic_768_eg2_trt_rtx_v1';
export const EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1 = 'deeds-web-app';

/** Classify a screening match. These matches do not establish binding, digest, span, or admission. */
export function classifyInventoryEvidenceV1({ hasRevision, exactMatch, refOrPathMatch }) {
  if (!hasRevision) return 'NO_SOURCE_REVISION';
  if (exactMatch) return 'SOURCE_REF_AND_REVISION_MATCHED_SCREENING';
  if (refOrPathMatch) return 'REF_ONLY_REVISION_UNMATCHED';
  return 'NONE';
}

export function buildEg2InventoryAlignmentQueryV1() {
  return `
WITH inv AS (
  SELECT c.id, c.source_ref, c.source_revision, c.workspace_revision,
         c.file_content_hash, c.relative_path
    FROM public.codebase_chunk_index c
   WHERE c.content_embedding_768 IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
                      WHERE e.source_id = c.id AND e.representation_id = $1)
)
SELECT count(*)::int AS inventory,
       count(*) FILTER (WHERE inv.source_revision IS NOT NULL)::int AS has_revision,
       count(*) FILTER (WHERE inv.workspace_revision IS NOT NULL)::int AS has_workspace_revision,
       count(*) FILTER (WHERE inv.file_content_hash IS NOT NULL)::int AS has_file_content_hash,
       count(*) FILTER (WHERE binding.match_count = 1)::int AS source_binding_exact,
       count(*) FILTER (WHERE binding.match_count > 1)::int AS source_binding_ambiguous,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.atlas_symbol_versions sv
          WHERE sv.source_ref = inv.source_ref AND sv.source_revision = inv.source_revision
       ))::int AS symbol_exact,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.atlas_symbol_versions sv WHERE sv.source_ref = inv.source_ref
       ))::int AS symbol_ref_any,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.atlas_ast_nodes an
          WHERE an.repo_id = (SELECT r.repository_id FROM public.atlas_repository_identity r
                               WHERE r.source_authority_repo_id = $2)
            AND an.relative_path = inv.relative_path
            AND an.source_revision = inv.source_revision AND an.superseded_by IS NULL
       ))::int AS ast_exact,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.atlas_ast_nodes an
          WHERE an.repo_id = (SELECT r.repository_id FROM public.atlas_repository_identity r
                               WHERE r.source_authority_repo_id = $2)
            AND an.relative_path = inv.relative_path
            AND an.superseded_by IS NULL
       ))::int AS ast_path_any,
       -- Nodes written before repository identity was attached carry the nil repo_id. They are
       -- reported as their own bucket and never merged into the repository-scoped counts above.
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.atlas_ast_nodes an
          WHERE an.repo_id = '00000000-0000-0000-0000-000000000000'::uuid
            AND an.relative_path = inv.relative_path
            AND an.source_revision = inv.source_revision AND an.superseded_by IS NULL
       ))::int AS ast_unattributed_exact,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.atlas_ast_nodes an
          WHERE an.repo_id = '00000000-0000-0000-0000-000000000000'::uuid
            AND an.relative_path = inv.relative_path
            AND an.superseded_by IS NULL
       ))::int AS ast_unattributed_path_any
  FROM inv
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS match_count
      FROM public.atlas_workspace_source_bindings b
     WHERE b.repo_id = $2
       AND b.canonical_source_ref = inv.source_ref
       AND b.source_revision = inv.source_revision
       AND b.workspace_revision = inv.workspace_revision
       AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i')) =
           lower(regexp_replace(inv.file_content_hash, '^sha256:', '', 'i'))
       AND lower(regexp_replace(b.source_revision, '^sha256:', '', 'i')) =
           lower(regexp_replace(b.content_digest, '^sha256:', '', 'i'))
       AND b.binding_checksum ~ '^[0-9a-f]{64}$'
  ) binding`;
}

/** Counts only. Every inventory row stays INVENTORY_ONLY; nothing here approves embedding work. */
export async function reviewEg2InventoryAlignmentV1(queryPort, {
  representationId = EG2_DEFAULT_TARGET_REPRESENTATION_V1,
  sourceAuthorityRepoId = EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1,
} = {}) {
  const result = await queryPort.query(buildEg2InventoryAlignmentQueryV1(), [representationId, sourceAuthorityRepoId]);
  const r = result?.rows?.[0];
  if (!r) throw new Error('EG2_INVENTORY_ALIGNMENT_NO_ROW');
  const n = (v) => Number(v);
  return {
    schema: EG2_INVENTORY_ALIGNMENT_REVISION,
    representationId,
    sourceAuthorityRepoId,
    status: 'INVENTORY_ONLY',
    writeApproved: false,
    writesPerformed: false,
    canonicalAuthority: false,
    inventory: n(r.inventory),
    withSourceRevision: n(r.has_revision),
    withWorkspaceRevision: n(r.has_workspace_revision ?? 0),
    withWholeFileDigest: n(r.has_file_content_hash ?? 0),
    sourceBinding: {
      exactRepoRefSourceWorkspaceAndDigestMatch: n(r.source_binding_exact ?? 0),
      ambiguousExactMatches: n(r.source_binding_ambiguous ?? 0),
      unmatchedOrInvalid: n(r.inventory) - n(r.source_binding_exact ?? 0) - n(r.source_binding_ambiguous ?? 0),
      countsAsEmbeddingAdmission: false,
    },
    symbol: {
      sourceRefAndRevisionMatchedScreening: n(r.symbol_exact),
      refOnlyRevisionUnmatched: n(r.symbol_ref_any) - n(r.symbol_exact),
    },
    ast: {
      repositoryPathAndRevisionMatchedScreening: n(r.ast_exact),
      pathOnlyRevisionUnmatched: n(r.ast_path_any) - n(r.ast_exact),
      // Nil repo_id rows: repository attribution unknown, so screening only. Not evidence for this repo.
      unattributedNilRepoId: {
        pathAndRevisionMatchedScreening: n(r.ast_unattributed_exact ?? 0),
        pathOnlyRevisionUnmatched: n(r.ast_unattributed_path_any ?? 0) - n(r.ast_unattributed_exact ?? 0),
      },
    },
  };
}
