# Design: Manual Migration Reconciliation

## Objective & Scope Boundary

Classify every `drizzle/manual/*.sql` sidecar migration against the live PostgreSQL 18 schema before any file runs, preventing collisions with canonical tables or unintended `DROP TRIGGER` statements.

- **In scope:** Classifying each manual SQL file as `APPLIED`, `SAFE_TO_APPLY`, `NEEDS_DEDUP_REVIEW`, or `NEEDS_STATEMENT_REVIEW`; recording `workflow_orchestration_tables.sql` and `0051_atlas_topology_eval_times.sql` as applied; and statement-by-statement diffing `20260402_indexing_ace_schema_merge.sql` against live `legal_nodes`/`legal_chunks`.
- **Non-goals:** Changing `drizzle-kit generate`/`push`, deciding product intent for `proposed_20260530_task_semantic_packets.sql`, or authoring new Drizzle schema files inside this change.

## Canonical Owners

- Manual SQL sidecars: `sveltekit-frontend/drizzle/manual/*.sql` and `sveltekit-frontend/drizzle/sidecar-migrations.json`.
- Live database oracle: PostgreSQL 18 (`legal_ai_db`, read-only catalog inspection first).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Application gate | Explicit 4-state classification before applying any SQL | Running missing `drizzle/manual/*.sql` files blind |
| Destructive DDL | Statement-by-statement diff on `20260402_indexing_ace_schema_merge.sql` | Executing `DROP TRIGGER` against live `legal_nodes`/`legal_chunks` |

## Constraints & Risks

- **Near-duplicate names:** Review `evidence` vs `evidence_items` and `admin_ai_chat_sessions` vs `ai_chat_sessions` before applying.

## Verification

- Verify read-only PG18 `information_schema` audit matches recorded states for all manual SQL files.
- `openspec validate manual-migration-reconciliation --type change --strict --no-interactive`.
