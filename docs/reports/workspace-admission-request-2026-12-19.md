# Workspace admission request (prepared 2026-12-19, nothing executed)

**Status**: REQUEST ONLY. No snapshot, admission, database or projection write has been run.

Goal: put Graphify execution, source bindings and Turbo8 mappings on one workspace revision.
Workspace id: `625743d2-092b-4fa8-abe0-9dc094920c80` (on the latest `graphify_executions` rows).

## Before starting
- Commit or set aside the uncommitted work. The snapshot records working-tree bytes, and the preflight re-reads them.
- No file edits anywhere in the repo (nested repos included) from step 1 to step 6.
- Copy the four default receipts in `docs/reports/` to `docs/reports/archive/2026-12-19-workspace-admission/` (steps 2-5 overwrite or replace them): `canonical-source-inventory-hygiene-v1.json`, `graphify-source-selection-plan-v1.json`, `workspace-revision-from-sealed-multi-repo-snapshot-v1.json`, `workspace-revision-tournament-admission-v1.json`.

## Steps (repo root)

| # | Command | Writes |
|---|---|---|
| 1 | `npm run atlas:workspace:snapshot:capture -- --workspace-id=625743d2-092b-4fa8-abe0-9dc094920c80` | local files only (snapshot JSON, `.tmp` digest cache) |
| 2 | `npx tsx scripts/atlas/audit-canonical-source-inventory-hygiene-v1.mts --manifest <snapshot>` | receipt file |
| 3 | `npx tsx scripts/atlas/plan-graphify-source-selection-from-snapshot-v1.mts --manifest <snapshot>` | receipt file |
| 4 | `npm run atlas:graphify:workspace-revision:derive -- --snapshot=<snapshot>` | receipt file |
| 5 | `npx tsx scripts/atlas/audit-workspace-revision-tournament-source-authority-v1.mts` | `.tmp` report |
| 6 | **Operator approval** then `npm run atlas:graphify:workspace-revision:admit -- --preflight=<step 5 report> --approval-scope=CANONICAL_SOURCE_BINDING_WRITE --confirm=AUTHORIZE_WORKSPACE_REVISION_TOURNAMENT_ADMISSION_V1 --workspace-revision=<candidate> --expected-manifest-sha256=<from step 5> --expected-validation-sha256=<sha256 of step 5 report file>` | admission receipt file |

## After admission (separate approvals, database writes)
| # | Step | Owner |
|---|---|---|
| 7 | Completed Graphify execution for the admitted revision | `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-daily-coordinator-v1.ts` (exact launch command not yet identified) |
| 8 | Source bindings, plan mode first | `scripts/atlas/apply-current-execution-workspace-bindings-v1.mjs --execution-id=<id>` |
| 9 | Turbo8 mapping registration with the eight fields | `scripts/atlas/register-eg2-turbo8-qdrant-mappings-v1.mjs`; point-generation provenance is still unproven |

## Not verified
Steps 7-9 were not read. Steps 2 and 5 have since passed (see below).

## Steps 1-5 result (2026-12-19)

All passed: snapshot 34,100 sources / 6 repositories / 0 violations; hygiene PASS (33,872 canonical); preflight CANDIDATE_READY, no blocking check. Previous receipts: `docs/reports/archive/2026-12-19-workspace-admission/`.

Step 6, run only with operator approval:

```
npm run atlas:graphify:workspace-revision:admit -- --preflight=.tmp/atlas/reports/workspace-revision-tournament-source-authority-1797751924112-606ed60b-03e0-4562-9ef0-b4b805dfce64.json --approval-scope=CANONICAL_SOURCE_BINDING_WRITE --confirm=AUTHORIZE_WORKSPACE_REVISION_TOURNAMENT_ADMISSION_V1 --workspace-revision=sha256:e0a457ea9e994f9da90cd366d2caee8bdc4cd0558f42e27ef989ef4a839c15a8 --expected-manifest-sha256=sha256:9acc6c02f341db7c16ca075aec6c688792fa96b083423f6ceb856e4dc0dd11c4 --expected-validation-sha256=sha256:d278bb061b8ef8d849c3ada868c0e042399dbfbcb68028a8760fbeab73383ee0
```

## Step 6 result (2026-12-19)

ADMITTED, scope `CANONICAL_SOURCE_BINDING_WRITE`; `graphifyExecutionAuthorized:false`; no datastore writes. Receipt: `docs/reports/workspace-revision-tournament-admission-v1.json`.
Next: step 7 (find the Graphify execution launch command, read-only), which needs its own approval before running. Keep repo files unchanged until step 8 is done.

## Step 7 launch path (read from code, not run)

Same path the 2026-12-16 execution used (`docs/reports/graphify-daily-lifecycle-v1.json`; archive it first).

```
npx tsx scripts/atlas/materialize-workspace-source-snapshot-v1.mts --snapshot=docs/reports/workspace-source-snapshots/d48819fee3d2496188bbe2c5347dcdedfffa5412a0e2cbd8b7df9f3092ec5235.json   # local copy under .tmp/
ATLAS_GRAPHIFY_TERMINAL_AUTHORIZATION=AUTHORIZE_GRAPHIFY_POST_PHASE16_TERMINAL_RUN_V1 npx tsx scripts/atlas/graphify-daily-snapshot-native-open-v1.mts     # DB: 1 execution + 33,872 membership rows, in one transaction
ATLAS_GRAPHIFY_TERMINAL_AUTHORIZATION=AUTHORIZE_GRAPHIFY_POST_PHASE16_TERMINAL_RUN_V1 npx tsx scripts/atlas/graphify-daily-lifecycle-complete-v1.mjs       # DB: RUNNING -> COMPLETED
```

COMPLETED here covers source selection and inventory only; no AST parsing runs. `graphify-daily-coordinator-canary-v1.mts --full` is deliberately blocked. The open script refuses if a completed execution already exists for the revision. The materializer's flags were not read; check them before the first command.
