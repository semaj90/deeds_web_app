# Design: Parent Atlas Multi-Agent Wave Plan

## Objective & Scope Boundary

Maintain a durable, reconciled coordination plan partitioning ~40 active OpenSpec changes across ~12 concurrent workers in 3 waves, grouped by ownership boundary rather than completion percentage, to prevent concurrent-write collisions on shared registries and receipts.

- **In scope:** Per-worker owned change lists, explicit do-not-touch boundaries, read-only blocker census as required first deliverable, cross-cutting governance rules (negative-proof-is-terminal, no speculative installs, no shared-file edits without convergence), and reconciliation against `openspec-workboard-v1.json`.
- **Non-goals:** Modifying runtime code under this change, or authorizing subagent wave execution without a separate explicit operator go-ahead.

## Canonical Owners

- Coordination ledger: `openspec/changes/parent-atlas-multi-agent-wave-plan/tasks.md`.
- Live count source: `openspec-workboard-v1.json` (reconcile against disk before quoting percentages).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Partition key | Ownership boundary + explicit do-not-touch list | Raw completion percentage (causes shared-file collisions) |
| First deliverable | Read-only blocker census per worker | Immediate parallel writes on shared registries |
| Launch gate | Separate operator go-ahead required | Auto-launching waves from planning docs |

## Constraints & Risks

- **Stale source counts:** Draft plans frequently drift from live task counts (e.g., `11/12` vs `11/11`); verify before assigning workers.

## Verification

- Re-check live task counts against `openspec-workboard-v1.json` prior to any wave launch.
- `openspec validate parent-atlas-multi-agent-wave-plan --type change --strict --no-interactive`.
