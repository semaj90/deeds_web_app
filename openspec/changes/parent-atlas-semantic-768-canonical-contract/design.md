# Design: Parent Atlas Canonical 768 Retrieval, Knowledge & Feature Contract

## Objective & Scope Boundary

Enforce `semantic_768` (`EmbeddingGemma`, 768-dim, cosine) as the sole canonical dense semantic lane, reconciling the 2026-08-23 operator decision that superseded the `semantic_512` freeze and demoting lower-dimensional truncations (`512D` MRL-prefix, `384D` legacy) to derived, secondary lanes.

- **In scope:** Store ownership boundaries (PostgreSQL canonical, Qdrant/Neo4j rebuildable, Redis/Valkey disposable), identity/lineage spine fields, multi-lane RRF retrieval sequence, and derived truncation ordering (only from already-indexed & validated `768D` vectors).
- **Non-goals:** Concatenating or mixing `384D` legacy vectors with `semantic_768`, computing `512D` truncations ahead of `768D` indexing, or letting Qdrant/Neo4j/Redis become canonical truth.

## Canonical Owners

- Canonical vector & lineage store: PostgreSQL 18 (`legal_ai_db`).
- Rebuildable projections: Qdrant (`semantic_768` ANN + sparse mirror), Neo4j (bounded topology).
- Disposable cache: Redis/Valkey (hot ACE packets, exact caches, centroids).
- Final multi-lane fusion owner: RRF (`SearchRuntime`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Canonical dense dim | `semantic_768` (operator-accepted 2026-08-23) | `semantic_512` freeze or legacy `384D` fallback |
| MRL truncation rule | Derive `512D`/`384D` only from validated `768D` source | Speculative truncation ahead of `768D` indexing |
| Store authority | PostgreSQL canonical; projections rebuildable | Treating fast ANN/graph stores as source of truth |

## Constraints & Risks

- **Historical doc note:** Earlier planning docs wrote "368" via dictation; the actual legacy dimension is `384`.
- **Lineage spine required:** `packet_key`, `source_ref`, `feature_id`, `content_hash`, `workspace_revision`, `source_revision`, `representation_id`, `representation_revision`, `schema_version`.

## Verification

- Verify `semantic_768` parity and `latent_64`/`latent_128` lineage derivation checks.
- `openspec validate parent-atlas-semantic-768-canonical-contract --type change --strict --no-interactive`.
