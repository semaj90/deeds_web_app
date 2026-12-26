# Design: Parent Atlas Adaptive Backprop & HLL Monitoring

## Objective & Scope Boundary

Govern worktree-adaptive learning, challenger-only backpropagation, HyperLogLog (HLL) telemetry monitoring, and Phase 7–10 candidate ranking without mutating canonical PostgreSQL records or bypassing source-revision authority.

- **In scope:** Phase 0–10 governance boundaries, challenger-only backprop and Phase 8 QLoRA/safetensors training, HLL cardinality telemetry, Phase 7 Top-K PageRank candidate generation, and Phase 9 diagnostic recommendations.
- **Non-goals:** Writing canonical packet facts from backprop, letting HLL approximate counts drive eviction/promotion/identity/retrieval votes, or promoting diagnostic recommendations before Phase 10 resolves source-revision propagation.

## Canonical Owners

- Task governance & phase gates: `openspec/changes/parent-atlas-adaptive-backprop-hll-monitoring/tasks.md` (`Phases 0–10`).
- Canonical source/revision authority: PostgreSQL 18 (`legal_ai_db`).
- Training artifacts: isolated challenger registry with immutable checksums and held-out evaluation.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Backprop write scope | Challenger-only isolated artifacts | Mutating canonical PG18 rows during online learning |
| HLL usage | Approximate cardinality monitoring only | Using HLL counts for exact identity, dedup, or eviction |
| Phase 9 recommendations | Explicit diagnostic limitation until Phase 10 | Presenting un-propagated recommendations as canonical |

## Constraints & Risks

- **Phase 10 dependency:** Source-revision propagation blocks promotion of Phase 7–9 candidate hydration.
- **No synthetic confidence:** Uncalibrated softmax/backprop outputs are never treated as verified confidence.

## Verification

- Verify HLL telemetry isolation tests and challenger-only artifact receipts.
- `openspec validate parent-atlas-adaptive-backprop-hll-monitoring --type change --strict --no-interactive`.
