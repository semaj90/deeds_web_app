-- APPLIED 2026-12-28 (legal_ai_db @ 127.0.0.1:5434) after rollback rehearsal.
-- Empty additive tables created with 0 rows (CHECK + TSVECTOR + 8 indexes verified).
-- Parametric low-poly 3D asset factory tables (`asset_primitives` + `asset_blueprints`).
-- Matches `sveltekit-frontend/src/lib/reconstruction/procedural-asset-factory-v1.ts` (v1).
--
-- Design notes:
--   - Stores parametric recipes (not raw meshes or blobs) so LLMs can retrieve parts within tri_budget.
--   - Enforces `estimated_tris <= tri_budget` at the schema level (`CHECK` constraint).
--   - Keeps embeddings strictly commented out until an EG2 `semantic_768` representation is approved
--     (never mix `:8081`, `:8094`, and `:18094` vector columns).
--   - Generated blueprints remain `GENERATED_ILLUSTRATIVE_BLOCKOUT` (never measured case evidence).

/*
BEGIN;

CREATE TABLE IF NOT EXISTS public.asset_primitives (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug            TEXT UNIQUE NOT NULL,          -- e.g. 'tapered_prism', 'crossed_cards'
    category        TEXT NOT NULL,                 -- 'trunk', 'limb', 'wheel', 'card', 'hull'
    base_shape      TEXT NOT NULL,                 -- 'prism', 'box', 'quad', 'x_plane', 'loft', 'wheel'
    tri_formula     TEXT NOT NULL,                 -- closed-form triangle expression
    params_schema   JSONB NOT NULL,                -- min/max bounds for n, r0, r1, h, taper
    default_params  JSONB NOT NULL,
    culling_rules   JSONB NOT NULL DEFAULT '[]'::jsonb,
    uv_strategy     TEXT NOT NULL,                 -- 'planar_view', 'box_atlas', 'alpha_card', 'cylindrical_strip'
    description     TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.asset_blueprints (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name                TEXT UNIQUE NOT NULL,      -- e.g. 'oak_tree_ultra_low', 'sedan_140t', 'fox_low_poly'
    domain              TEXT NOT NULL CHECK (domain IN ('tree', 'car', 'animal', 'character', 'prop')),
    world_env_id        TEXT,                      -- optional link to WORLD_SCENE_ENVIRONMENTS_V1
    authority           TEXT NOT NULL DEFAULT 'GENERATED_ILLUSTRATIVE_BLOCKOUT'
                        CHECK (authority = 'GENERATED_ILLUSTRATIVE_BLOCKOUT'),
    blueprint_hash      TEXT NOT NULL CHECK (blueprint_hash ~ '^[0-9a-f]{64}$'),
    tri_budget          INT NOT NULL CHECK (tri_budget > 0),
    estimated_tris      INT NOT NULL CHECK (estimated_tris >= 0),
    focal_tris          INT NOT NULL DEFAULT 0 CHECK (focal_tris >= 0),
    recipe              JSONB NOT NULL,            -- exact AssetBlueprintV1 parts, transforms, primitive refs
    joint_pivots        JSONB NOT NULL DEFAULT '[]'::jsonb,
    tags                TEXT[] NOT NULL DEFAULT '{}',
    search_tsv          TSVECTOR GENERATED ALWAYS AS (
                            to_tsvector('english', coalesce(name, '') || ' ' || coalesce(domain, '') || ' ' || coalesce(world_env_id, ''))
                        ) STORED,
    embedding_model_id  TEXT,                      -- required if semantic_768 vector is ever populated
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT asset_blueprints_budget_ok CHECK (estimated_tris <= tri_budget),
    CONSTRAINT asset_blueprints_focal_ok  CHECK (focal_tris <= estimated_tris)
);

CREATE INDEX IF NOT EXISTS idx_asset_blueprints_domain_budget
    ON public.asset_blueprints (domain, tri_budget);
CREATE INDEX IF NOT EXISTS idx_asset_blueprints_tags
    ON public.asset_blueprints USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_asset_blueprints_recipe
    ON public.asset_blueprints USING GIN (recipe);
CREATE INDEX IF NOT EXISTS idx_asset_blueprints_tsv
    ON public.asset_blueprints USING GIN (search_tsv);

-- Optional EG2 768-d semantic retrieval projection (enable only under pinned representation_id):
-- ALTER TABLE public.asset_blueprints ADD COLUMN IF NOT EXISTS embedding_768 vector(768);
-- CREATE INDEX IF NOT EXISTS idx_asset_blueprints_embed_hnsw
--     ON public.asset_blueprints USING hnsw (embedding_768 vector_cosine_ops)
--     WITH (m = 16, ef_construction = 64);

COMMIT;
*/
