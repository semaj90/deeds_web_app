## ADDED Requirements

### Requirement: EG2 and EG1 Embedding Family Isolation
The pipeline SHALL keep canonical `EmbeddingGemma 2` (`semantic_768_eg2_trt_rtx_v1`) vectors isolated from legacy EG1 (`embeddinggemma:latest`) vectors across storage collections, tables, latent checkpoints, and retrieval votes.

#### Scenario: Checkpoint family mismatch fails closed
- **WHEN** a latent or reranker checkpoint declares a different embedding family than the input vector lineage
- **THEN** the loader rejects it with `EG2_AE_CHECKPOINT_FAMILY_MISMATCH` without scoring or promoting candidates

#### Scenario: Half-precision vectors cannot impersonate FP32 provenance
- **WHEN** a caller queries or exports `halfvec(768)` storage
- **THEN** the system preserves its precision provenance and does not cast it to `vector(768)` as FP32 evidence

### Requirement: All-or-Nothing Rerank Feature Construction
`buildXgboostScoreRowsV1` SHALL require complete, non-imputed feature rows separate from the `13D` `feature_mask_u16` and `validation_receipt_kernel_v1.py` `qualification_mask_u16`.

#### Scenario: Missing feature value refuses scoring row
- **WHEN** any required rerank feature is missing or null for a candidate row
- **THEN** the builder refuses the row instead of imputing zero

### Requirement: Gated Two-Stage Retrieval Promotion
The pipeline SHALL retain the Qdrant two-stage default (`512D` shortlist → `768D` turbo8) and SHALL NOT retire legacy FP32 or EG1 collections until full-corpus frozen 1,000-query tie-aware Recall@10 and P95 gates pass.

#### Scenario: Promotion blocked without frozen gate receipt
- **WHEN** a learned latent or two-pass reranker lacks a passing frozen 1,000-query tie-aware Recall@10 and P95 receipt
- **THEN** the candidate remains non-promotional and legacy collections remain intact
