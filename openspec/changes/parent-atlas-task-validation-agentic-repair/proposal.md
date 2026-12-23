## Why

A failed task validation ends as terminal text. An agent cannot tell which check failed, against which revision, or what it may do next. Database checks are ad hoc `docker exec` SQL, and a failed query can silently skip later checks.

## What Changes

- A failed validation produces a typed `atlas.task-validation-ace.v1` evidence packet with check masks, findings, bounded evidence and a read-only permission block.
- Database validation runs registered query IDs with typed parameters. Model-written SQL is not accepted.
- MCP, ACP and A2A expose the same validators and the same permission checks.
- A repair moves through propose, rehearse, approve, apply and independent verify. Apply needs explicit approval.

## Capabilities

### New Capabilities
- `task-validation-repair`: typed validation packets, registered checks and the gated repair flow.

### Modified Capabilities

None.

## Impact

Extends these owners. It adds no second receipt, registry, kanban or cache owner.

| Concern | Existing owner |
|---|---|
| Validation receipts | `openspec_task_validation_receipt_v1` (0 rows on 2026-12-23) |
| Attempt receipts | `task-attempt-receipt-v1.ts`, `openspec-board/receipt-store.ts` |
| Batch repair runner | `agentic/agentic-workboard-runner-v1.ts` |
| Repair flow | `parent-atlas-agentic-repair-fabric` |
| Tool registry | `ACPToolRegistry.ts` (`atlas.kanban.*`), TRACE MCP |
| Board sync and open checks | `e2e-error-intelligence-kanban` (`KBSYNC-*`) |
| Context and packet identity | `parent-atlas-contextual-chat-prefill-routing` (sections C, D) |
