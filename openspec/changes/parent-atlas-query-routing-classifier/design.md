# Design: Parent Atlas Query-Routing Classifier

## Objective & Scope Boundary

Add an additive, non-authoritative query-routing classifier that predicts *stable logical retrieval needs* rather than infrastructure product names, using deterministic query features and `classification_768` → `classification_mrl_128` (truncate + L2) embeddings.

- **In scope:** Deterministic planner features, `classification_mrl_128` classification vectors, and deterministic capability-policy dispatch after classification (`LANE != EXECUTOR`).
- **Non-goals:** Changing canonical EmbeddingGemma ownership, mutating Qdrant data, altering retrieval scoring/Graphify APPLY, inflating retrieval votes across sparse executors (BM25/miniCOIL/SPLADE = one logical sparse vote), or replacing joint cross-encoders with dense MRL without measured parity.

## Canonical Owners

- Task sequence & frozen boundaries: `openspec/changes/parent-atlas-query-routing-classifier/tasks.md` (`NLP-0..N`).
- Embedding family: `EmbeddingGemma` `classification_768` → `classification_mrl_128` (isolated from `semantic_768`).
- Execution policy: deterministic capability router selecting Qdrant HNSW, pgvector, cuVS, CAGRA, Vamana, DiskANN, BM25, miniCOIL, SPLADE, and rerankers downstream of classification.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Classifier target | Logical retrieval need labels | Coupling classifier output to infrastructure product names |
| Vote accounting | One logical sparse vote across BM25/miniCOIL/SPLADE | Counting each sparse executor as an independent vote |
| Reranking boundary | Keep cross-encoder separate until MRL parity is proven | Dropping cross-encoders blindly for dense MRL |

## Constraints & Risks

- **Status discipline:** `WRITTEN != WIRED != PROVEN` — checked tasks record stage reached, not production promotion.
- **No linguistic authority:** Deterministic query/POS-like features are cheap planner inputs only.

## Verification

- Verify classifier + routing policy tests preserve `LANE != EXECUTOR` and single-vote sparse aggregation.
- `openspec validate parent-atlas-query-routing-classifier --type change --strict --no-interactive`.
