# Design: Parent Atlas Retrieval LOD Algorithm Taxonomy

## Objective & Scope Boundary

Define the 12 retrieval-algorithm domains over the existing three-engine substrate (PostgreSQL 18, Qdrant, Neo4j) plus the Atlas ranker, so every scoring signal is a named column in a shared feature matrix rather than another standalone fusion implementation.

- **In scope:** Domain taxonomy (`proposal.md`), honest live status (`PROVEN | PARTIAL_PROVEN | NOT_PROVEN | MISSING | BLOCKED`), Domain 4/5 single-owner alignment (`feature-matrix.ts` + `runtime-reranker.ts::blendScores()`), and Domain 10 CPU evaluation harness.
- **Non-goals:** Adding new databases, implementing cuVS/cuGraph/quantized-LOD GPU lanes (Domains 6, 8, 9 stay `BLOCKED` pending RF4–RF6), or re-running the RF2 13-implementation census.

## Canonical Owners

- Canonical identity & truth: PostgreSQL 18 (`atlas_graph_authority_scores`, 50,164 rows; do **not** join empty `atlas_graph_authority_scores_v2`).
- Single fusion spine: `SearchRuntime.fuseCandidates` (`sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts`).
- Feature matrix & blend scorer: `sveltekit-frontend/src/lib/server/retrieval/feature-matrix.ts`, `runtime-reranker.ts::blendScores()`.
- Storage-only AST crosswalk: `sveltekit-frontend/src/lib/server/atlas/function-registry/ast-node-storage-path-v1.ts`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Ranking signals | Treat PageRank/PPR/graph authority as feature-matrix columns | Letting PageRank or any single signal replace fusion |
| Domain 5 owner | Reuse existing `runtime-reranker.ts::blendScores()` | Creating a new `retrieval/packet-ranker.ts` |
| Evaluation order | Build Domain 10 CPU ablation harness before GPU LOD work | Promoting low-rank/INT4 assumptions without measuring effective rank |

## Constraints & Risks

- **Fail-closed synthesis gate:** `/api/search/hyperrag` returns `BLOCKED_CONTEXT_MANIFEST_REQUIRED` (`ace: false`) when no admitted `ContextManifest` exists — do not relax it.
- **P24 AST path crosswalk:** `ast-node-storage-path-v1.ts` is a storage lookup crosswalk only, never a new identity owner or fuzzy alias.

## Verification

- Focused Vitest: `feature-matrix.test.ts`, `src/lib/server/atlas/function-registry`, and ACE bridge specs (`ace-context-manifest-admission-v1.spec.ts`, `ace-packet-v3-context-manifest-bridge-v1.spec.ts`).
- `openspec validate parent-atlas-retrieval-lod-algorithm-taxonomy --type change --strict --no-interactive`.
