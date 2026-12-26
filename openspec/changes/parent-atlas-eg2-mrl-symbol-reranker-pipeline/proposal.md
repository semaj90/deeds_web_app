# Proposal: Parent Atlas EG2 MRL, Binary Transport & Two-Pass Reranker Pipeline

## Summary

Establish strict isolation between canonical `EmbeddingGemma 2` (`semantic_768_eg2_trt_rtx_v1`) and legacy EG1 (`embeddinggemma:latest`) embeddings, verify binary transport parity (`PNB1`/`LB21`, DuckDB native, `bytea`), and gate any two-pass `turbo8`/`turbo16`/TurboVec or learned latent reranker on frozen full-corpus tie-aware Recall@10 and P95 evidence.

## Motivation

- Mixing EG1 and EG2 vector families or casting `halfvec(768)` to `vector(768)` corrupts retrieval provenance and invalidates evaluation gates.
- Partial feature rows silently imputed to zero degrade learned rerankers without surfacing missingness.
- OpenSpec strict validation requires a `proposal.md` and at least one capability delta under `specs/` to match the active `design.md` and `tasks.md`.

## Scope

- **In scope:** EG2/MRL collection and table isolation, `packet_binary_registry` transport parity, two-stage Qdrant shortlist→rescore diagnostics, all-or-nothing `buildXgboostScoreRowsV1` feature validation, and read-only `symbol-to-packet` span-closure dry runs.
- **Out of scope:** Retiring FP32 collections or Ollama EG1 prior to full-corpus frozen 1,000-query gate approval; unauthorized GPU leases (`:18094`); mutating canonical PG18 evidence rows during dry runs.

## Impact

- Affected owners: `packages/atlas-duckdb`, `services/go-retrieval-service`, `python/atlas_compute`, `scripts/atlas`, `sveltekit-frontend/src/lib/server/atlas/classification`.
- Risk profile: Additive spec delta only; no schema or runtime changes are introduced by this proposal.
