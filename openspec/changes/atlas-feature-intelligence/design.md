# Design: Parent Atlas Feature Intelligence Layer

## Objective & Scope Boundary

Introduce a canonical feature intelligence layer between packet/candidate extraction and task/Kanban generation (`FeatureCandidateV1[]` → `FeatureV1` → `FeatureEvidenceV1[]` → `FeatureStateV1` → `KanbanProjectionV1`) so checklist claims, graph importance, and verified feature readiness cannot be conflated.

- **In scope:** Canonical feature contracts (`FI-01`), repository evidence normalizer (`FI-02`), feature/evidence identity promotion (`FI-03`), PG18 materialization (`FI-04`), rebuildable projection adapters for Neo4j/NetworkX/cuGraph/Qdrant/low-rank matrices (`FI-05`), feature-state evaluator (`FI-06`), dynamic Kanban materializer (`FI-07`), and parity/replay receipts (`FI-08`).
- **Non-goals:** Using PageRank as a completion score, creating a second semantic authority in Spec Kit/GSD planning docs, turning cluster IDs/Qdrant IDs/tree paths into feature IDs, or requiring QLoRA inference for deterministic repo facts.

## Canonical Owners

- Canonical store: PostgreSQL 18 (`legal_ai_db`) owns feature and evidence identity.
- Rebuildable projections: Qdrant, Neo4j, NetworkX/cuGraph, cached feature matrices, and Kanban views.
- Gates & task ledger: `openspec/changes/atlas-feature-intelligence/tasks.md` (`FI-01`..`FI-08`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Feature identity | Stable PG18-owned `FeatureV1` decoupled from file paths and clusters | Deriving IDs from tree paths, Qdrant point IDs, or cluster IDs |
| Readiness scoring | Evidence-derived `FeatureStateV1` evaluated deterministically | Treating PageRank or checklist text as completion proof |
| Projection sync | Rebuildable downstream adapters with parity/replay receipts | Dual-writing authoritative state into Qdrant/Neo4j/Kanban |

## Constraints & Risks

- **Authority boundary:** Planning files and projections never override PG18 evidence state.
- **Deterministic baseline:** Feature evaluation must operate without LLM/QLoRA calls on repository facts.

## Verification

- Verify `FI-01`..`FI-08` parity and replay receipts across PG18 and projection adapters.
- `openspec validate atlas-feature-intelligence --type change --strict --no-interactive`.
