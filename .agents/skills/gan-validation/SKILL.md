---
name: gan-validation
description: Validate Parent Atlas and Phase 85 work by separating created, wired, proven, and done, then requiring replay, cache, provenance, and proof-gate evidence before promotion.
---

# GAN Validation

Use this skill when a task can be created, wired into a production path, and proven by tests or data, but those states are getting mixed together.

This is a proof and promotion skill, not an implementation skill.

## Core Status Model

- `CREATED`: the file, script, package, or contract exists.
- `WIRED`: production code or the main path calls it.
- `PROVEN`: tests, data, reports, or live evidence confirm it works.
- `DONE`: wired + proven + accepted.

Do not mark `DONE` for existence alone.

## Proof Rules

Require explicit evidence for each claim:

1. Exact command run.
2. Exact output observed.
3. Report or file path.
4. The feature, lane, or task being verified.

Accept only live evidence for `PROVEN`:

- dry-run and apply reports
- test output
- replay artifacts
- provenance trees
- benchmark summaries
- startup health reports

## What Counts As Canonical

- Postgres truth is canonical.
- Qdrant, Redis/Valkey, Neo4j, and TurboVec are mirrors or accelerators.
- Replay and provenance decide promotion, not file existence.

## Anti-False-Positive Rules

1. **Database Profile & Read-Only Identity**: Every live PG18 receipt must record `current_database()`, `current_user`, `current_schema()`, `search_path`, and `transaction_read_only = on` (under `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; ... ROLLBACK`). Never mix `legal_ai_db` counts with another profile.
2. **Index Existence ≠ Populated Index**: Check `pg_index.indisvalid`, `indisready`, `pg_relation_size(indexrelid)`, AND `COUNT(vec_col)` before benchmarking or claiming HNSW/vector readiness (`NULL` and zero vectors are excluded by `pgvector` cosine HNSW).
3. **Storage/Cast ≠ Original Precision**: Separate model inference precision, output precision, storage precision (`halfvec`/`Turbo8`/`INT4`), and transport (`Arrow`/`PFB1`). Casting `halfvec` to `FP32` does not recover original `FP32` embeddings.
4. **Collection Counters ≠ Reconciliation**: Qdrant `points_count` alone is not parity proof; require 1:1 reconciliation across `point_id → chunk_id → chunk_checksum → evidence_revision → source_revision → representation_id`.
5. **Fixture ≠ Live ≠ Authorized Write**: Never count skipped tests (`it.skipIf`), mock/fixture replays, or `cargo test` standalone binaries (for N-API addons) as live integration or `DONE`. Check `nvidia-smi` VRAM occupancy before starting GPU workloads on 8 GB cards.
6. **Requested Model/Backend ≠ Dispatched Owner**: Require live readback of the actual `model_id`, `artifact_manifest_sha256`, or `effective_backend` (`/props`, `/v1/models`, `/health`, receipt fields) before labeling output — e.g. `:8085` is Ornith-backed (not Granite Docling), and `:8098/v1/graph/structural-pagerank` reported `networkx.structural_pagerank_oracle_parity_mode` instead of `cugraph.pagerank`.
7. **Coordinate-Space & Window Separation**: Keep raw PDF byte offsets, rendered image bboxes, and extracted UTF-8 text byte offsets distinct; keep embedding input window (`max_tokens=512`) distinct from output dimension (`768`).
8. **DSPy / GEPA Boundary (`:8122`, `dspy 3.5.0`, `gepa 0.1.4`)**: Online DSPy stays `PROPOSAL_ONLY` over canonical ACE `ContextManifest` packets (never raw retrieval hits). Offline GEPA proposals require a separate human-labeled held-out set and promotion receipt; a live agent never promotes its own prompt, ranker, or reward model.

## Checking With Agents

A second model that agrees is not evidence. These rules apply when an agent checks another agent's work.

1. **Deterministic checks first**: run tests, schema and checksum checks, and readbacks before asking a model to judge. Record what each one decided.
2. **Separate grader**: the writer of a change does not grade it. Give the grader the acceptance criteria and return each miss to the writer, with a bounded number of rounds.
3. **A refuter needs different evidence**: a refuter that only re-reads the same spec repeats the finder's reading. Give it something independent (run the code, query the store, read the callers), and record which it used.
4. **Compare against the simplest design**: report the baseline result (one reviewer, one pass, or the script alone) next to the agent result. Equal results are `same result`, not an improvement.
5. **Ledger long runs**: plan the steps first, give each a share of the time, call, or token limit, and report what was spent and what was skipped.

Verdicts from these checks stay advisory; promotion still requires the proof rules above.
