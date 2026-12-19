# Sidecar Migrations 0010–0019 vs. Canonical Drizzle Schema — Parity Evidence

**Status**: UNPROVEN (schema-source comparison; live DB state not inspected)
**Date**: 2026-12-18
**Method**: Read-only. Compared each sidecar table's SQL `CREATE`/columns/FK against the canonical Drizzle TS schema on disk. No SQL executed, no files edited, no services touched.

---

## TL;DR

- **Canonical Drizzle TS schema is present and authoritative**: `src/lib/server/db/schema-postgres.ts` (6,223 lines) plus 157 files in `src/lib/server/db/schema/`. `schema.ts` re-exports from it.
- **`users` table exists canonically** at `schema-postgres.ts` (`id serial PK`, `integer id` referenced by FKs). So the sidecar conditional-FK pattern (`IF NOT EXISTS ... ALTER ... ADD CONSTRAINT ... FOREIGN KEY ... "id" REFERENCES public.users("id")`) targets a real table.
- **Schema parity is strong but not guaranteed** — see the table below. Several sidecar tables are **fully covered** by canonical declarations; a few are **NOT** (no matching `pgTable` found), which means either they were later folded into a canonical table under a different name, or they are legacy tables with no TS owner.
- **`hypergraph-build.mjs` is a standalone streaming k-means builder** (reads `embeddings.ndjson`, writes centroids to Redis as a hash). It does **not** read the sidecar tables → Batch 4 "referenced DB objects" comparison is effectively a **no-consumer / mismatch**.

---

## Schema Parity Table

| Sidecar table(s) | Canonical Drizzle owner | Parity | Notes |
|---|---|---|---|
| `atlas_feature_profiles` | `atlas-profile-store.ts` → `atlasFeatureProfiles` | ✅ | `created_by` FK → `users.id` matches canonical shape |
| `atlas_dependency_edges` | `atlas-profile-store.ts` → `atlasDependencyEdges` | ✅ | `created_by` FK → `users.id` |
| `atlas_hot_keyword_clusters` | `atlas-profile-store.ts` → `atlasHotKeywordClusters` | ✅ | `created_by` FK → `users.id` |
| `atlas_retrieval_events` | `atlas-profile-store.ts` → `atlasRetrievalEvents` | ✅ | `created_by` FK → `users.id` |
| `atlas_profile_cards` | `atlas-profile-store.ts` → `atlasProfileCards` | ✅ | `created_by` FK → `users.id` |
| `case_statute_links` | `case-statute-links.ts` → `caseStatuteLinks` | ✅ | `created_by` FK → `users.id` |
| `case_note_versions` | `case-note-versions.ts` → `caseNoteVersions` | ✅ | `created_by` FK → `users.id` |
| `enrichment_jobs` | `codebase-intelligence.ts` → `enrichmentJobs` | ✅ | FK is `repo_id → code_repos.repo_id` (NOT users); `code_repos` is canonical |
| `gpu_cluster_centroids` | `codebase-intelligence.ts` → `gpuClusterCentroids` | ✅ | `created_by` FK → `users.id`; `centroid_vec real[]` matches |
| `courtroom_3d_animations` | `scene-generation-jobs.ts` → `courtroom3dAnimations` | ✅ | `created_by` FK → `users.id`; `animation_kind check` matches |
| `ace_retrieval_hits` | `retrieval-telemetry.ts` → `aceRetrievalHits` | ✅ | `created_by` FK → `users.id` |
| `memory_gain_audits` | `synthesis-logs.ts` → `memoryGainAudits` | ✅ | `created_by` FK → `users.id` |
| `metadata_envelopes` | `metadata-spine.ts` → `metadataEnvelopes` | ✅ | `created_by` FK → `users.id`; uuid PK matches |
| `code_llm_index` | **NOT FOUND** in `codebase-intelligence.ts` / `search-analytics.ts` | ⚠️ UNPROVEN | No `pgTable('code_llm_index')` found; may be legacy or folded into another table |
| `timeline_events` | `timeline-events.ts` → `timelineEvents` | ✅ | File self-documents: "MERGED-WITH-CANONICAL ... canonical lives in schema-postgres.ts:1316" |
| `vault_md_index` | **NOT FOUND** as `vault_md_index` | ⚠️ UNPROVEN | No `pgTable('vault_md_index')` found; closest is `documents-atlas.ts` → `documents_atlas_entries` (different name) |
| `llm_context_cache` | **NOT FOUND** as `llm_context_cache` | ⚠️ UNPROVEN | No `pgTable('llm_context_cache')` found; closest is `query-cache-metrics.ts` → `query_cache_metrics` (different name) |

---

## Key Findings

### 1. Shared FK target `public.users("id")` is real
`users` is canonically declared in `schema-postgres.ts` with `id serial PK` and `integer id`. The sidecar conditional-FK pattern (guard `IF NOT EXISTS` on constraint name, then `ALTER ... ADD CONSTRAINT ... FOREIGN KEY ("created_by") REFERENCES public.users("id")`) points at a genuine table. **This is the one dependency worth noting**: these sidecars assume `users` exists.

### 2. Strong parity for the "profile / telemetry / audit" family
`atlas_profile_cards`, `atlas_feature_profiles`, `atlas_dependency_edges`, `atlas_hot_keyword_clusters`, `atlas_retrieval_events`, `case_statute_links`, `case_note_versions`, `gpu_cluster_centroids`, `courtroom_3d_animations`, `ace_retrieval_hits`, `memory_gain_audits`, `metadata_envelopes`, and `timeline_events` are **all covered** by canonical Drizzle declarations with matching columns and `created_by → users.id` FKs.

### 3. Three tables are UNPROVEN (name mismatch)
- `code_llm_index` (0013/0016) — no canonical `pgTable` found.
- `vault_md_index` (0019) — no canonical `pgTable('vault_md_index')` found.
- `llm_context_cache` (0019) — no canonical `pgTable('llm_context_cache')` found.

For each, the closest candidate exists under a **different name** (`documents_atlas_entries`, `query_cache_metrics`). Either the sidecar table was later renamed/folded into a canonical table, or it is a legacy table with no TS owner. **Live DB inspection would resolve this** (e.g., `SELECT tablename FROM pg_tables WHERE tablename IN ('code_llm_index','vault_md_index','llm_context_cache')`).

### 4. `hypergraph-build.mjs` is not a sidecar-table consumer
Read fully (6,191 bytes). It is a standalone streaming k-means builder: reads `embeddings.ndjson`, assigns points to centroids, updates via `addScaled`, checkpoints centroids to Redis as a hash. It does not reference any sidecar table. **Batch 4 "referenced DB objects" comparison is effectively a mismatch / no-consumer.**

### 5. Idempotency holds
All sidecars use `IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS` and (for the conditional-FK variant) guard constraint names with `IF NOT EXISTS`. Re-run safe. `0016_codeintel_schema.sql` additionally wraps its body in explicit `BEGIN; ... COMMIT;` (atomic txn).

---

## Recommended Next Step (if user proceeds)

Live DB inspection to resolve the 3 UNPROVEN tables and confirm column-level parity (types, defaults, indexes). Read-only, e.g.:

```sql
SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN (
  'code_llm_index','vault_md_index','llm_context_cache',
  'atlas_feature_profiles','atlas_dependency_edges','atlas_hot_keyword_clusters','atlas_retrieval_events','atlas_profile_cards',
  'case_statute_links','case_note_versions','enrichment_jobs','gpu_cluster_centroids','courtroom_3d_animations',
  'ace_retrieval_hits','memory_gain_audits','metadata_envelopes','timeline_events'
);
```
