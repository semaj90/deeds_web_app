# Design: Parent Atlas EG2 MRL, Binary Transport & Two-Pass Reranker Pipeline

## Objective & Scope Boundary

Keep canonical `EmbeddingGemma 2` (`semantic_768_eg2_trt_rtx_v1`) isolated from legacy EG1 (`embeddinggemma:latest`), validate binary transport parity (`PNB1`/`LB21`, DuckDB native, `bytea`), and gate any learned latent or two-pass `turbo8`/`turbo16`/TurboVec reranker on full-corpus tie-aware Recall@10 and P95 evidence.

- **In scope:** EG2/MRL storage isolation, `packet_binary_registry` persistence, two-stage Qdrant shortlist→rescore diagnostics, `xgboost-score-rows-v1.ts` all-or-nothing feature builder, and read-only `symbol-to-packet` span-closure dry runs.
- **Non-goals:** Retiring FP32 collections or Ollama EG1 before full coverage and frozen 1,000-query gate pass; mixing EG1 and EG2 vectors in one collection or retrieval vote; casting `halfvec(768)` to `vector(768)` as fake FP32 provenance.

## Canonical Owners

- Binary / transport parity: `packages/atlas-duckdb`, `python/atlas_graph_runtime/eg2_mrl_latent_sparse_mlp_bridge_v1.py`, `services/go-retrieval-service/pnb1_lb21_codec.go`.
- FP32 & latent challengers: `scripts/atlas/lib/eg2-fp32-reference-contract-v1.mjs`, `python/atlas_compute/width_param_latent_autoencoder_v1.py`, `python/atlas_compute/semantic_tier_rank_v1.py`.
- Rerank projection: `sveltekit-frontend/src/lib/server/atlas/classification/xgboost-score-rows-v1.ts` (separate from `13D` `feature_mask_u16` and `validation_receipt_kernel_v1.py` `qualification_mask_u16`).
- Embedding server: `scripts/atlas/gemma2-onnx-embed-server-v1.py` (`:8094` CPU / `:18094` GPU RTX worker).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Vector isolation | Separate EG2 collections/tables and fail-closed `EG2_AE_CHECKPOINT_FAMILY_MISMATCH` | Sharing one collection across EG1 and EG2 |
| Missing feature rows | All-or-nothing refusal in `buildXgboostScoreRowsV1` | Imputing zeros for missing features |
| Shortlist→rescore | Preserve Qdrant two-stage default (`512D` shortlist → `768D` turbo8) until FP32 rescore is proven | Raising `hnsw_ef` blindly for single-stage queries |

## Constraints & Risks

- **No `proposal.md` yet** in this change directory; create only if scope expands beyond `tasks.md`.
- **Blocked items:** TurboVec `:8791` down; `:8094` Docker image stale vs repo script; `embedding_fp32` draft DDL unapplied; `259,024` remaining EG2 chunks require operator-authorized `:18094` GPU lease.

## Verification

- `go test -count=1 ./...` in `services/go-retrieval-service`, pytest for `width_param_latent_autoencoder_v1` & `semantic_tier_rank_v1`, Vitest for `xgboost-score-rows-v1.spec.ts` and `turbovec-index-generation-v1.spec.ts`.
- Frozen 1,000-query tie-aware Recall@10 + P95 gate before retiring legacy collections.
- `openspec validate parent-atlas-eg2-mrl-symbol-reranker-pipeline --type change --strict --no-interactive`.
