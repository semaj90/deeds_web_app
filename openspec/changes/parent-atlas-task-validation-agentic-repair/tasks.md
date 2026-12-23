# Task validation and agentic repair ledger

A fixture pass does not close a live criterion. Database writes and applies need explicit approval.

## A. Inventory and contract

- [ ] **VAL-01** Inventory existing validators, receipts, MCP, ACP and A2A tools against the table in `design.md`. Record reuse, extend or new for each proposed name. <!-- wfu: depends=none -->
- [ ] **VAL-02** Define the Zod schema for `atlas.task-validation-ace.v1` and the versioned check-bit registry. Test mask invariants, null revisions, unrun checks and size bounds. <!-- wfu: depends=VAL-01 -->

## B. Registered checks

- [ ] **VAL-03** Build the registered read-only query set with typed parameters. Include the two checks that did not run on 2026-12-23 (`KBSYNC-01`, `KBSYNC-02`) and confirm column names against the live catalog. Starting point, not the registered set: `scripts/atlas/sql/validate-kanban-completion-v1.sql`. <!-- wfu: depends=VAL-02 -->
- [ ] **VAL-04** Run each check in its own savepoint with a timeout, so one error cannot skip the rest. Test SQL text, unknown IDs and a failing query. <!-- wfu: depends=VAL-03 -->

## C. Packet and storage

- [ ] **VAL-05** Compile a packet for one task with its dependencies and bounded evidence. Replay the same inputs and compare digests. <!-- wfu: depends=VAL-04 -->
- [ ] **VAL-06** Map packets to the existing receipt table and attempt receipts. If columns are missing, write an additive migration and rehearse it with rollback before asking to apply. <!-- wfu: depends=VAL-05 -->
- [ ] **VAL-07** Cache by task, revisions and check-registry version. A cache hit never counts as verification. <!-- wfu: depends=VAL-06 -->

## D. Tool transports

- [ ] **VAL-08** Register the read-only tools in the existing registry and prove one live call each over MCP. <!-- wfu: depends=VAL-05 -->
- [ ] **VAL-09** Route ACP and A2A through the same service. Test matching refusals on all three transports. <!-- wfu: depends=VAL-08 -->

## E. Repair flow

- [ ] **VAL-10** Define the repair states on the existing LangGraph boundary: validate, propose, rehearse, approve, apply, verify, with bounded retries and no direct datastore writes from graph nodes. <!-- wfu: depends=VAL-05 -->
- [ ] **VAL-11** Produce a bounded patch proposal and rehearse it in an isolated worktree. <!-- wfu: depends=VAL-10 -->
- [ ] **VAL-12** Require an approval bound to actor, task revision and patch digest before apply. Test stale, reused and forged approvals. <!-- wfu: depends=VAL-11,VAL-09 -->
- [ ] **VAL-13** Verify with a separate runner and receipt. A failed verification restores the pre-image. <!-- wfu: depends=VAL-12 -->

## F. Acceptance

- [ ] **VAL-14** On one disposable fixture task, run failure, packet, proposal, rehearsal, approval, apply and verification, then read the receipts back independently. <!-- wfu: depends=VAL-13,VAL-07 -->
