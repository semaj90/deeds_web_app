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
