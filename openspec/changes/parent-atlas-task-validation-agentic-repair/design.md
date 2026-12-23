## Context

Proposed contracts only. Nothing here is implemented or proven. Several tool names below may already have equivalents; `VAL-01` settles that before any name is added.

## Decisions

1. **Packet.** `atlas.task-validation-ace.v1`: `taskId`, `workspaceRevision`, `sourceRevision`, `graphifyRevision`, `validation`, `findings`, `evidence`, `retrieval`, `execution`, `nextAction`. A missing revision is `null` and makes `qualified=false`.
2. **Masks.** `requiredMask`, `observedMask`, `passedMask`, `failedMask`. Invariants: `passed & failed = 0`, `passed | failed = observed`, `observed` is a subset of `required`. `qualified` needs `passed = required` and every revision present. An unrun check stays out of `observed`; it is neither passed nor failed. Bit registry v1, the proposed input to `VAL-02`: `0x01` checkbox checked, `0x02` database state agrees, `0x04` source revision current, `0x08` implementation evidence verified, `0x10` acceptance tests passed, `0x20` prerequisites admitted. All six are `0x3F`. A check that policy marks not applicable is left out of `required`; an unknown or missing required check never passes. These are kept apart from the 13D retrieval ABI, and task counts are small enough to evaluate on CPU.
3. **Scope.** One task, its dependencies, relevant source spans and top-ranked evidence. Never the whole repository or task list.
4. **Storage.** PostgreSQL JSONB with indexed identities is authoritative. Valkey caches by revision. Parquet holds history, Arrow moves feature batches, Protobuf is transport only. The DAG links evidence; it grants nothing.
5. **Permissions.** Read-only by default: no database writes, GPU lease changes or `source_revision` backfill. `source_revision` writes stay deferred until after Phase 20.

## Proposed tools

| Tool | Permission |
|---|---|
| `atlas.db.inspect_schema`, `atlas.db.validate_task` | Read-only |
| `atlas.openspec.rank_changes` | Read-only |
| `atlas.evidence.verify`, `atlas.retrieval.search`, `atlas.symbol.resolve`, `atlas.ontology.resolve` | Read-only |
| `atlas.kanban.reconcile`, `atlas.repair.propose` | Proposal |
| `atlas.ace.compile` | Artifact |
| `atlas.repair.rehearse` | Scoped |
| `atlas.repair.apply` | Explicit approval |
| `atlas.repair.verify` | Read-only, run independently of the applier |

## Risks

- A permission label is not enforcement. Each adapter needs a denial test.
- `ops.*` token checks are not proof of authorization (see the hardening rules in `CLAUDE.md`).
- A passing packet never closes a task by itself.
