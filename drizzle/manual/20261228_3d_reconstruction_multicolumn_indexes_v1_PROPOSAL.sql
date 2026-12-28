-- APPLIED 2026-12-28 (legal_ai_db @ 127.0.0.1:5434) after rollback rehearsal; 6 indexes verified.
-- Multi-column indexing migration based on live PG 18.7 read-only audit (62 existing indexes inspected).
-- Covers missing composite retrieval patterns on:
--   1. public.asset_blueprints (3 rows live)
--   2. public.atlas_ontology_linked_tuples (0 rows live)
--   3. public.atlas_ontology_tuples (0 rows live)
-- Note: Existing well-indexed tables (scene_assets, scene_events, scene_markers, scene_document_revisions)
--       require zero DDL changes.

/*
BEGIN;

-- 1. Environment-scoped blueprint lookup within triangle budget (e.g. gas_station + car + <= 140 tris)
CREATE INDEX IF NOT EXISTS idx_asset_blueprints_env_domain_budget
    ON public.asset_blueprints (world_env_id, domain, tri_budget)
    WHERE world_env_id IS NOT NULL;

-- 2. Authority + domain + computed triangle ordering for deterministic factory selection
CREATE INDEX IF NOT EXISTS idx_asset_blueprints_authority_domain_tris
    ON public.asset_blueprints (authority, domain, estimated_tris);

-- 3. Rigging pivot lookup inside JSONB (e.g. find blueprints exposing `axle_fl` or `neck`)
CREATE INDEX IF NOT EXISTS idx_asset_blueprints_joint_pivots_gin
    ON public.asset_blueprints USING GIN (joint_pivots jsonb_path_ops);

-- 4. Multi-column packet + label + lifecycle filter on ontology linked tuples
CREATE INDEX IF NOT EXISTS idx_aolt_packet_kind_lifecycle
    ON public.atlas_ontology_linked_tuples (packet_key, label_kind, lifecycle);

-- 5. Multi-column source_ref + lifecycle lookup for evidence-backed tuple reads
CREATE INDEX IF NOT EXISTS idx_aolt_source_ref_lifecycle
    ON public.atlas_ontology_linked_tuples (source_ref, lifecycle);

-- 6. Reverse ontology traversal index (predicate -> object_id) on atlas_ontology_tuples
CREATE INDEX IF NOT EXISTS idx_aot_predicate_object
    ON public.atlas_ontology_tuples (predicate, object_id);

COMMIT;
*/
