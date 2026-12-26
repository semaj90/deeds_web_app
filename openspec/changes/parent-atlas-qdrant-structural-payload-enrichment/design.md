# Design: Qdrant Structural Payload Enrichment (`QdrantStructuralPayloadV1`)

## Objective & Scope Boundary

Define an additive `QdrantStructuralPayloadV1` extension on `codebase_chunks_768` sourced from `AstGrepObservationV1` (`packages/parent-atlas/src/core/ast-grep-observation-adapter.ts`) via `setPayload`, leaving existing 768-dim vectors and payload keys untouched.

- **In scope:** Additive AST/CST metadata fields joined by `canonical_id`/`source_ref`, and deciding between (a) applying pending `drizzle/manual/20260819_atlas_observation_feature_rows_v1.sql` (`atlas_observation_records`) + Graphify persistence or (b) on-demand computation at enrichment-write time.
- **Non-goals:** Re-embedding, recreating points, touching `codebase_chunks_768_v2` / MRL / latent / pgvector / TurboVec indexes, or deleting any existing payload field.

## Canonical Owners

- Observation contract: `packages/parent-atlas/src/core/ast-grep-observation-adapter.ts` (`AstGrepObservationV1`).
- Existing writer: `buildQdrantSyncPayload()`.
- Pending DDL (absent live): `sveltekit-frontend/drizzle/manual/20260819_atlas_observation_feature_rows_v1.sql`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Write mode | Additive `setPayload` on `codebase_chunks_768` | Re-embedding or deleting/recreating points |
| Collection scope | Owner `codebase_chunks_768` only | Mixing or mutating `codebase_chunks_768_v2` or MRL collections |

## Constraints & Risks

- **Persistence gap (2026-09-12):** `atlas_observation_records` does not exist live; observations are currently computed in-memory only and must follow decision (a) or (b) in `tasks.md` §1.4 before enrichment can run.

## Verification

- Verify dry-run join hit rate (`scripts/atlas/dryrun-structural-payload-join-hitrate-v1.mjs`) before any `setPayload` mutation.
- `openspec validate parent-atlas-qdrant-structural-payload-enrichment --type change --strict --no-interactive`.
