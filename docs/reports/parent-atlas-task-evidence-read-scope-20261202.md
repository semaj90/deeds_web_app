# Parent Atlas: scoped evidence-read authorization (December 2, 2026)

Status: **DRAFT / NOT DEPLOYED / no grants issued**. This change does not activate batch error fixing, does not grant any actor access, and does not seal an ACE context packet.

## Existing owners reused
- `workspace-source-grants/+server.ts`: authenticated admin issuance, existing task lookup, trusted workspace readback, exact source-binding + disk hashing, and scoped ledger INSERT
- `task-evidence-read-grant-v1.ts`: read-only verification by exact actor, task, workspace revision, repository, operation scope and source membership. No EG2 write or general grant fallback
- `exact-promotion-workspace-source-reader.ts` (PR #148): independently source-hashed span bytes, **not authorization**
- Current workstation source-grant isolation patch (not on GitHub main at time of this PR): excludes `task_id` and `operation_scope` from general grant provider

## New operation scope
`ATLAS_TASK_EVIDENCE_READ`, explicitly separate from `EG2_CANONICAL_EMBEDDING_WRITE`.

Only an authenticated admin (real session, not local dev bypass) can submit an explicit task-scoped grant request. Evidence-read grants must contain a real task ID, exact currently bound sources, and an expiry in the future and no more than 24 hours from grant issue.

The read verifier uses the latest matching scoped grant row, rejects unknown status, revoked/expired/future-issued rows, and requires exact source membership. It returns `TASK_SOURCE_READ_AUTHORIZED` only for a verified grant row; caller still needs trusted task identity, admitted source binding, exact byte readback, and ACE sealing.

## Merge/deployment dependencies and hazards
1. **DO NOT MERGE THIS PR ALONE.** The general grant provider on upstream `main` is not yet patched to exclude task-scoped grants; the reported local patch has 28 passing tests but is uncommitted. Integrate/review that patch before deploying an issuer for any new scoped grants.
2. The task-scoped grant columns were reported as present in live PG18 by the operator's read-only check (2026-12-02); this PR did not query PG18.
3. No grant is created by merge alone. Issuing a grant is a separate explicit admin action.
4. Evidence reads must occur only after admin/session, canonical task, current workspace and source-binding checks. Route is not wired: the local `batch-error-fix/+server.ts` does not exist on GitHub main and has concurrent workstation edits.
5. Do not interpret a granted read as graph snapshot currentness, qualified SOM/KMeans provenance, trusted test execution, or a right to patch files.
6. The existing provider's status and revocation semantics must be independently checked under integration tests. A new scope cannot be reused as general authorization.

## Verification
- Task-scoped verifier: 9/9 isolated Node tests passed locally (2026-12-02).
- Independent TypeScript strict check of the standalone verifier passed.
- Issuer-path Vitest regression tests were authored (bounded expiry and explicit evidence-read insert) but **not run** against the SvelteKit workspace here.
- Not run: workspace-wide typecheck, Svelte check, deployment tests, live DB queries, worker execution or real evidence read.

## Next execution
On the dirty workstation, preserve concurrent changes, integrate the general-grant isolation first, then pull this branch, run the added route Vitest suite and existing 28 grant tests, verify no effects on general grants, and only then compose task grant + admitted source binding + PR #148 byte reader in the batch route. Keep `completionAllowed=false` and all runtime writes disabled while current graph snapshot is blocked.
