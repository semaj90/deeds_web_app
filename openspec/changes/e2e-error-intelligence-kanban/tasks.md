# Tasks: e2e-error-intelligence-kanban

Status values: `DONE` (evidence cited), `DRY_RUN_PROVEN` (rehearsed, not applied), `OPEN`
(not started), `NEEDS_APPROVAL` (blocked on an operator decision or write approval).
Last updated: 2026-11-19.

## 1. Server identity

- [x] **SERVER-ID-01** (2026-11-19) — `dev-gpu-runtime.mjs` publishes `logs/qa/active-server.json` from the
      launch that starts Vite only; the already-running branch exits earlier and never rewrites it.
      Evidence: `sveltekit-frontend/scripts/startup/dev-gpu-runtime.mjs`, `scripts/qa/active-server-manifest.mjs`.
      Live test (scratch path): PID 36612 resolved as the `:5173` listener, `/api/health` verified healthy,
      start time recorded.
- [x] **SERVER-ID-02** (2026-11-25) — `dev:gpu` has been restarted (not by the agent that recorded this).
      Evidence: `logs/qa/active-server.json` has `status: running`, PID 24008, started
      `2026-11-26T06:05:15Z`. Receipt: `.tmp/review/qa-server-identity-strictport-2026-11-25.txt` (commands, output, exit codes).
- [x] **SERVER-ID-03** (2026-11-25) — `node scripts/qa/verify-active-server.mjs` exits 0 (`VERIFIED`,
      PID 24008). The self-test rerun stays tracked as QA-SELFTEST-02. Receipt: `.tmp/review/qa-server-identity-strictport-2026-11-25.txt` (commands, output, exit codes).
- [x] **SERVER-ID-04** (2026-11-19) — Verifier and global setup refuse a port that is open but not the app.
      Evidence: `scripts/qa/verify-active-server.mjs`, `scripts/qa/qa-global-setup.mjs`; unit tests
      `scripts/qa/qa-pipeline.test.mjs`.

## 2. Browser and API collector

- [x] **QA-COLLECT-01** (2026-11-19) — `tests/e2e/fixtures/qa.ts` (automatic fixture) captures page
      exceptions, console errors, failed requests and 5xx responses; redacts tokens, query strings and
      emails; attaches a file path so the aggregator can read it.
- [x] **QA-RUNCFG-01** (2026-11-19) — `playwright.qa.config.ts` runs only `qa-*.spec.ts` on `:5173`
      (`--strictPort`) with JSON and HTML reporters and `logs/qa/<runId>/` output.
- [ ] **QA-COLLECT-02** (OPEN) — Popups, worker errors, request IDs and server-log correlation.

## 3. Classification and fingerprints

- [x] **QA-CLASSIFY-01** (2026-11-19) — `scripts/qa/error-fingerprint.mjs`: explicit code first, then
      HTTP and browser signals, then keyword matches flagged `needsConfirmation`. A bare `request_id` is not an error.
- [x] **QA-FP-01** (2026-11-19) — Fingerprint = sha256 of error code, feature label, route template and
      stack signature. Excludes timestamps, request IDs, UUIDs and raw messages. Test: 100 identical
      occurrences collapse to one issue. A query-string bug was found and fixed by this test.
- [x] **QA-AGG-01** (2026-11-19) — `scripts/qa/build-qa-issues.mjs <runId>` writes `issues.json`.
      Test-level status decides pass or fail; a `test.fail()` known gap is reported as `known_gap` and
      creates no issue.
- [ ] **QA-SEVERITY-01** (OPEN) — Calibrate the severity policy (P1 for 5xx and runtime exceptions, P2 for
      network and assertion failures, P3 for console) from incident history.
- [ ] **QA-SCORE-01** (OPEN) — Priority score inside each severity tier (user impact, reproducibility,
      recency, scope, regression). Today the sort is severity, then occurrences.
- [ ] **GRAPH-FRESH-01** (OPEN) — `GRAPHIFY_SNAPSHOT_STALE` as a separate operational freshness category,
      not a defect class.

## 4. Feature-scoped tests

- [x] **QA-SPEC-ACP-01** (2026-11-19) — `qa-acp-contract.spec.ts`: malformed JSON returns 400
      `ACP_INVALID_JSON`; `constructor` and `__proto__` return 404 `ACP_TOOL_NOT_FOUND`. Both pass.
      Note: Playwright sends a string body as a JSON string, so the malformed-body case uses a Buffer.
- [x] **QA-SPEC-A2A-01** (2026-11-19) — `qa-a2a-rpc.spec.ts`: parse error returns -32700 and missing
      method returns -32602. Both pass.
- [x] **A2A-RPC-32601** (2026-11-25) — Unknown direct method in `tool-gateway.ts` (`handleToolGatewayRequest`) now returns JSON-RPC `-32601` (`Method not found`) via `Set(getToolNames()).has(request.method)`; promoted `qa-a2a-rpc.spec.ts` from `test.fail()` (`rpc.spec.ts` 2/2 + `qa-a2a-rpc.spec.ts` 3/3 passed).
- [ ] **QA-DECISION-01** (NEEDS_APPROVAL) — ACP error body shape. The design doc expects
      `{ error: { code, message } }` with `ACP_JSON_INVALID`. The route returns a top-level `code`
      (`ACP_INVALID_JSON`) next to the `error` text. The nested form breaks existing clients; decide which
      contract is canonical.
- [x] **QA-SELFTEST-01** (2026-11-19) — `qa-selftest.spec.ts` (gated by `QA_SELFTEST=1`): an uncaught
      page exception becomes `JS_RUNTIME_EXCEPTION` (P1), a failed assertion becomes `E2E_ASSERTION_FAILED`
      (P2), with the correct feature labels.
- [x] **QA-SELFTEST-02** (2026-11-25) — Rerun the self-test and smoke suite against the
      restarted server, with the manifest verified. Run `selftest-3`: 6 passed, 1 intentional failure; issues P1 `JS_RUNTIME_EXCEPTION` and P2 `E2E_ASSERTION_FAILED`, both `infra.vite`; `server_log` `NO_IN_WINDOW_ERRORS`. Receipt: `.tmp/review/qa-selftest-3-2026-11-25.txt`.
- [ ] **QA-FULLSWEEP-01** (OPEN) — Route-wide sweep through the fixture. Reconcile with the existing
      `route-sweep.spec.ts` and its tasks in `legal/openspec/changes/crime-scene-reconstruction/tasks.md`.
      Offline cohort checkpoint (2026-11-25, Git base `750d2e89e9e` plus working-tree changes). `tests/lane-contracts/qa-feature-route-cohort.spec.ts` exercised the eight planned GET handlers with stubbed dependencies. Both Vitest runs passed 18/18 with identical named outcomes. A controlled 503 produced one issue with the same fingerprint on replay. The expected 401 was suppressed, and the ACE handler refused a job owned by another actor. Receipts: `.tmp/review/qa-feature-route-cohort-pass-1-v1.json` and `qa-feature-route-cohort-pass-2-v1.json`. Full Playwright sweep and live route evidence remain open.
      Route-label review checkpoint (2026-11-25): the AST route planner emitted 917 handler rows tied to this task reference: 150 `REVIEW_PROPOSED_LABEL`, 108 `REVIEW_SHARED_FAMILY`, and 659 `UNMAPPED`. The 108-row source review has 0 reviewer decisions; its path-derived hints are not behavior proof. The ten-symbol lexical fixture reports 10/10 exact targets at rank 1, 9/10 QA-enriched prose targets in top 3, and 0/5 negative hits, but is not held out and has no dense comparison. Receipts: `.tmp/review/qa-route-label-review-v1.json`, `.tmp/review/qa-route-shared-family-source-review-v1.json`, and `.tmp/review/agentic-error-fixing-readiness-v1.json`. Keep this task open pending label review, a separate reviewed query set, and route-wide/live proof.
      Method-level checkpoint (2026-11-28). `scripts/atlas/plan-all-routes-qa-features-v1.mjs` now expands every `+server.ts` through the TypeScript AST: 917 files give 1,221 operations (GET 558, POST 577, DELETE 54, PATCH 22, PUT 8, HEAD 2), 0 unresolved files. Planner tests 5/5. Receipt `.tmp/review/qa-route-operations-v1-20261128T171212Z.json` (sha256 935e0c67627811f8a5870d471bafb5b41c6f11d4ff7d503da018cb0b43982fe2). Policy: 10 operations STUBBED_FIXTURE_ONLY, 1,211 STATIC_INSPECTION_ONLY. `workspaceId`, `taskId`, `featureId` stay null. `fileSignals` are whole-file textual references (51 operations have no auth reference; 36 POST/PUT/PATCH have no validation reference; 78 GET operations are in a file with a data-write reference, which can come from another method). They prove neither behaviour nor safety. Request/response schemas, auth policy, ownership, dependencies and fixture IDs are not resolved.
      Ten-route cohort rerun (2026-11-28, mocked, no live calls): `qa-feature-route-cohort.spec.ts` 18/18 with `--config vitest.lane-contracts.config.ts` (the default config does not include it); ACP execute and agent RPC specs 33/33. The Playwright ACP/A2A specs call the live server and were not run. One pass only; the two-pass determinism evidence is the 2026-11-25 one.
- [x] **QA-ROUTE-ENCODED-01** (2026-11-28, operator approved) — Renamed `src/routes/api/agent/trace/%5BtraceId%5D/` to `[traceId]/`; generated `RouteParams` is now `{ traceId: string }` and the planner reports 0 route issues. Both methods require admin (`agent_traces` has no owner column in the live table, so ownership cannot be checked). Non-UUID id and bad query return 400; the 500 body no longer returns database error text. DELETE previously answered "archived" without changing anything (TODO only) and now returns 501 `NOT_IMPLEMENTED`. `src/routes/api/agent/trace-access.spec.ts` 8/8 (mocked DB). No live request was sent.
- [x] **QA-TRACE-FIDELITY-01** (2026-11-28) — Trace GET now returns null for anything the row does not record (candidates, scores, schema/read-only/approval flags, execution result, timings, query hash) and returns stored columns under `recorded` (jsonl adds a `recorded` line). Same top-level keys. No caller found in the paths searched. The rename had also broken the auto-generated stub that imported the old path; it was moved with `git mv` and repointed. `trace-access.spec.ts` plus the stub: 11 passed, 6 todo.
- [x] **QA-AUTHREF-REVIEW-01** (2026-11-28, code reading only, no live requests) — The 51 operations with no auth reference, run through `evaluateApiRouteAccess`: 7 public (`/api/health`, `/api/auth/*`), 7 admin-gated, 25 signed-in-gated `/api/`, 12 outside `/api/` that the shared gate does not cover. Several are false positives (investigation routes use `authorizeCaseActor`; the storage proxies and promote/approve routes check in helpers). Not every one of the 51 was read; the 25 signed-in ones were not reviewed for ownership.
- [x] **QA-SEC-LOCKDOWN-TESTS** (2026-11-28) — `non-api-route-lockdown.spec.ts` with the shared access spec and the evidence page action spec: 19/19. `svelte-check-native` 0 errors (full `npm run check` not rerun).
- [ ] **QA-SEC-BYPASS-EXPOSURE-01** (OPEN, HIGHEST) — Observed 2026-11-28: `DEV_BYPASS_AUTH=true` and active. A cookie-less GET `/api/auth/session` returned `role: admin` (`dev-bypass-session`) on `127.0.0.1:5173`, through Caddy `https://localhost:5178`, and on the host's own LAN address `:5173`. Vite listens on `0.0.0.0:5173`; Caddy publishes `0.0.0.0:5178`; the active Windows network profile is Public. The hook applies the bypass identity with no client-address restriction seen. Not tested from a second device; firewall reachability unverified. While this holds, admin gates and ownership checks that trust `locals.user` do not stop an anonymous caller who can reach the port.
      PARTIAL 2026-11-28: `vite.config.ts` binds `127.0.0.1` (override `DEV_BIND_HOST`); Vite restarted itself and the LAN address on 5173 no longer connects. Compose now publishes Caddy on `127.0.0.1` (verified with `docker compose config`) but the running container was NOT recreated: via the LAN address with host `localhost`, port 5178 still returned an authenticated admin. OPERATOR: `docker compose -f docker-compose.yml up -d --no-deps --force-recreate caddy`, then recheck.
- [x] **QA-AUTH-TRACE-01** (2026-11-28) — `scripts/atlas/trace-script-auth-v1.mts` (read-only; `--probe` sends one loopback GET). 234 tracked scripts/e2e files mention the app host and an `/api` path: 218 NEEDS_BYPASS (no session credential seen in the file; 60 mention admin-gated paths), 8 with a session reference, 8 public-only. Text matching, so this is an upper bound on breakage: some files only mention paths, and helper-supplied credentials are missed. `x-service-key` is not read by the request hook or shared gate.
- [ ] **QA-SEC-CADDY-RECHECK** (2026-11-28, later) — `docker ps` for `legal-ai-caddy` shows: `0.0.0.0:5178->5178/tcp, 0.0.0.0:5178->5178/udp, [::]:5178->5178/tcp, [::]:5178->5178/udp`. Close QA-SEC-BYPASS-EXPOSURE-01 only after the published address is loopback (or Caddy is stopped) and a LAN request with host `localhost` no longer authenticates.
- [x] **QA-SEC-EVIDENCE-UPLOAD-01** (OPEN, HIGH) — `routes/(app)/evidence/+server.ts` POST is outside the shared gate and has no auth check: writes a caller-supplied file, content type, file name and case ID metadata to the `evidence` bucket; no case authorization. SvelteKit's form-origin check limits cross-site browser posts, not scripted clients.
      FIXED 2026-11-28 (mocked tests): requires a user, strict Zod with RFC 9562 case UUID (303/303 live case IDs conform), case access, size and active-content limits, case-scoped sanitized key; storage failure returns 502 instead of success.
- [ ] **QA-SEC-STORAGE-PROXY-01** (OPEN, HIGH) — `seaweed-proxy.ts` (`/seaweed`, `/minio`) requires sign-in only: no case ownership or bucket allowlist; sends `Cache-Control: public, max-age=86400, immutable` on private files; serves `.svg` inline as `image/svg+xml`, and the production CSP allows inline script. Together with the upload finding this is a stored-script risk (not exercised).
      PARTIAL 2026-11-28: bucket/key Zod validation, `private, no-store`, `nosniff`, SVG and unknown types download with a sandbox CSP. STILL OPEN: no case ownership check or bucket allowlist (object key layouts differ: `evidence/{userId}/`, `evidence/{caseId}/`, `scene-assets/{caseId}/`).
- [x] **QA-SEC-ADMIN-TESTING-01** (OPEN, HIGH) — `routes/(app)/admin/api-testing/`: POST `agentic-loop` starts a clustering job and GET `ast-topology` reads `raw_error_embeddings`, with no auth check in the handler files and outside the shared gate. `agentic-events` streams job status the same way.
      FIXED 2026-11-28 (mocked tests): all four handlers call `requireAdmin`; POST body is strict Zod and an invalid body starts no job.
- [x] **QA-SEC-DEMO-LOGIN-01** (OPEN, dev builds only) — `/api/auth/demo-login` (GET and POST, public) accepts any email and a role defaulting to `admin`, resets that existing account's password to the fixed demo password, sets the role, signs in and returns the password. Exposure depends on whether the dev server is reachable beyond this machine (not checked).
      FIXED 2026-11-28 (code; no dedicated spec): strict Zod, only `demo@legal-ai.local` is accepted, so other accounts cannot be reset. The role is still caller-chosen for that one dev-only account.
- [ ] **QA-TRACE-ARCHIVE-01** (OPEN, needs schema decision) — Real archiving needs an `archived_at` column.

## 5. Persistence (database)

- [x] **QA-DB-01** (2026-11-19) — `drizzle/manual/20261119_qa_error_intelligence_v1.sql` creates `qa_runs`,
      `qa_issues` and `qa_events`, with the partial unique index `qa_issues_one_active_task`.
      Rehearsed in `legal_ai_live_integration_scratch` inside `BEGIN … ROLLBACK`: all post-checks true,
      0 tables left afterwards. Status `DRY_RUN_PROVEN`. Live `legal_ai_db` untouched.
- [ ] **QA-DB-APPLY** (NEEDS_APPROVAL; checked 2026-11-19: NOT MIGRATED — 0 `qa_*` tables in `legal_ai_db`, no journal entry) — Apply the DDL to `legal_ai_db`. Requires explicit operator
      approval, a pre-image note, and a post-check. Not in `drizzle/meta/_journal.json`.
- [ ] **QA-DB-02** (OPEN, after QA-DB-APPLY) — Writer from `issues.json` to the tables: idempotent upsert on
      fingerprint, occurrences incremented, `qa_events` appended, no duplicate issue.
- [ ] **QA-TASK-LINK-01** (NEEDS_APPROVAL) — Identify the Kanban task table and its identity. Then link
      `qa_issues.kanban_task_id`, with a foreign key once the table is confirmed.
- [ ] **QA-DISPO-01** (OPEN) — Disposition state machine (`NEW → TRIAGED → ACCEPTED`, reopen rules,
      `RESOLVED_UNVERIFIED` vs `RESOLVED_VERIFIED`). A passing run must not silently close an unreviewed issue.

## 6. Views and schedule

- [ ] **QA-ADMIN-01** (OPEN, after QA-DB-02) — `/admin/qa`: Top 10 / Top 100 / Top 1000, grouping by feature
      label, route, code and first/last occurrence. Detail panel with trace, log excerpt, screenshot and
      linked task. Built on the existing taskboard, not a second board.
- [ ] **QA-SCHED-01** (OPEN) — Daily smoke and ACP/A2A contract suite, plus a broader sweep outside active
      development. Destructive upload and case tests stay in a seeded environment.

## 7. Verification

- [x] **QA-VERIFY-01** (2026-11-19) — `node --test scripts/qa/qa-pipeline.test.mjs`: 9 of 9 pass.
- [x] **QA-VERIFY-02** (2026-11-19) — `playwright test -c playwright.qa.config.ts` against the live `:5173`:
      smoke-3 run: 5 passed, 1 skipped, 1 known gap (A2A-RPC-32601), 0 issues.
- [x] **QA-VERIFY-03** (2026-11-19) — `svelte-check-native --workspace .`: 2,162 files, 1 error, which is
      the pre-existing `multimodal-analysis/+server.ts` contract mismatch in another session's work. None
      of the new QA files report errors.
- [ ] **QA-VERIFY-04** (OPEN) — Full `npm run check` gate (not run for this change).
- [ ] **QA-VERIFY-05** (OPEN, end-to-end acceptance) — Run twice against one active server; trigger a known
      failure; confirm one issue, its evidence and exactly one linked task. Then a passing run must not
      close the issue. This needs QA-DB-APPLY and QA-TASK-LINK-01 first.

## Next actions (in order)

1. Close SERVER-LOG-LINK-01 (plain-text stack lines are not collected).
2. Operator decides QA-DECISION-01 and whether to approve QA-DB-APPLY.
3. Identify the task table for QA-TASK-LINK-01.

## 8. Reconciliation of earlier 2026-11-19 work

Migration status, checked live 2026-11-19: **not migrated.** `legal_ai_db` has 0 `qa_*` tables; `drizzle/meta/_journal.json` and `drizzle/sidecar-migrations.json` do not list the file. Only the scratch database was used, inside a rolled-back transaction.

- [x] **STARTUP-ALREADY-RUNNING-01** (2026-11-19) — `dev-gpu-runtime.mjs` exits 0 when Vite already answers on `:5173`, with the message "not starting a second instance". It checks the port first, then probes HTTP; a port that is open but not answering still fails with exit 1. Test run: exit 0, PID 36612 untouched.
- [x] **SERVER-LOG-01** (2026-11-19) — `run-detached.mjs` writes each launch to its own `dev-gpu.<timestamp>.{out,err}.log`, leaves a pointer in the canonical log, and prints the first 20 seconds of that launch only. `DETACHED_TAIL_SECONDS` falls back to 20 when non-numeric. Fixed an unused variable, a file-descriptor leak, and the NaN tail input. The VS Code task description in `.vscode/tasks.json` is updated. Note: two timestamped launches (four files) now exist, and nothing prunes them.
- [x] **ACP-CODES-01** (2026-11-19) — `/api/acp/execute` error bodies carry `code`: `ACP_UNAUTHORIZED`, `ACP_INVALID_JSON`, `ACP_INVALID_INPUT`, `ACP_TOOL_NOT_FOUND`, `ACP_PERMISSION_DENIED`, `ACP_EXECUTION_FAILED`. The 500 path logs one JSON line with code, tool, error name, truncated message and duration; arguments are never logged. Evidence: the three new tests in `authorization-boundary.spec.ts`, with 20 of 20 ACP and registry tests passing.
- [x] **ACP-REGISTRY-01** (2026-11-19) — `getACPToolSchema` and `executeACPTool` use own-property lookup (`Object.hasOwn`), so `constructor` and `__proto__` are not tools. The bug was found by reading code, not by a failing test first. The regression tests pass after the fix; the pre-fix failure was not demonstrated.
- [ ] **SIMDJSON-REVIEW-01** (OPEN, decision) — Findings in `src/lib/server/gpu/simdjson-bridge.ts` and `src/lib/utils/simd-json-parser.ts`, not yet acted on: (a) cached results are shared objects, so a caller that mutates one changes what later callers get for up to 30 s; cloning costs time, so this needs a decision. (b) `benchmark()` times cache hits after its first iteration. (c) Telemetry labels native for payloads under 1 KB, which take the V8 path. (d) Each cache miss stringifies the whole result to estimate its size.
- [x] **SCN-01** (2026-11-19) — `svelte-check-native` reported 3 type errors. Fixed with `HTMLSelectElement` casts in `CaseStorybook.svelte` (line 201) and `StorybookRegionReview.svelte` (lines 121, 124). Both files are untracked and belong to another session. `CaseStorybook.svelte` changed on disk after this edit; the latest check shows no error there, but I have not re-read the file.
- [ ] **SCN-02** (OPEN, owner: crime-scene session, decision needed) — `src/routes/api/evidence/[id]/multimodal-analysis/+server.ts:219` passes silhouette objects with `maskObjectKey`, `maskSha256`, `targetBoxIndex`, and similar fields. The declared type is `Sam2SilhouetteResultV1['masks']`, which is `Sam2SegmentationMaskSchemaV1 & { label }`. The two shapes disagree. The route file is modified and under active work elsewhere, so this is not changed here. Decide which shape is canonical.
- [x] **CLASSIFY-MAP-01** (2026-11-25, verified) — `sveltekit-frontend/scripts/qa/error-fingerprint.mjs` `CODES` & `SEVERITY` already include all 5 canonical codes (`ACP_PARSE_MISCLASSIFIED`, `ACP_REGISTRY_UNSAFE`, `A2A_PARSE_ERROR`, `QA_FIXTURE_MISSING`, `GRAPHIFY_SNAPSHOT_STALE`).

Not added to this change: the courtroom and storybook plan pasted into the session (scene context, Storybook chapters, cell streaming). Those items belong to `legal/openspec/changes/crime-scene-reconstruction/tasks.md` and another session's work.

## 9. Gaps from the E2E design review (2026-11-19)

Source: the E2E error-intelligence design paste reviewed on 2026-11-19. Items already tracked elsewhere in this file are not repeated here.

- [x] **FEATURE-LABEL-MAP-01** (2026-11-25) — Mapped all 9 design labels (`auth.session`, `evidence.upload`, `evidence.viewer`, `scene.marker`, `scene.motion`, `agent.acp.execute`, `agent.a2a.rpc`, `infra.vite`, `infra.graphify`) in `sveltekit-frontend/scripts/qa/error-fingerprint.mjs` (`DESIGN_FEATURE_LABELS`).
- [ ] **KANBAN-STATE-01** (OPEN, decision) — Reconcile the design workflow (New → Triaged → Approved → In Progress → Verify → Done) with the disposition states in section 5 (NEW, TRIAGED, ACCEPTED, SUPPRESSED, RESOLVED_*). Keep task state and issue disposition as separate fields.
- [x] **QA-EVENT-SCHEMA-01** (2026-11-25) — Added `QA_EVENT_SCHEMA_VERSION` + `normalizeQaEvent()` (`schema_version`, `expected_status`, `actual_status`, `server_log_ref`, `evidence_refs`) in `sveltekit-frontend/scripts/qa/error-fingerprint.mjs`.
- [ ] **QA-ARTIFACT-01** (OPEN) — Store large logs and traces as SeaweedFS artifacts. PostgreSQL keeps only indexed metadata and references.
- [x] **QA-TAGS-01** (2026-11-25) — Secondary `tags` supported and deduplicated in `normalizeQaEvent()` / `groupIssuesWithAudit()`.
- [x] **QA-SUPPRESS-01** (2026-11-25) — Expected validation failures (`suppressed: true` or `expected_status === actual_status`) suppressed from active `issues` and preserved in `groupIssuesWithAudit().suppressedEvents`.
- [ ] **QA-SEED-01** (OPEN) — Run destructive upload, delete, and case-modification tests only in a seeded environment with authorized fixtures.
- [ ] **QA-CROSSRUN-01** (OPEN, needs QA-DB-APPLY) — Deduplicate across runs, not only within one run. This is required for the acceptance test "run twice, one issue".
- [ ] **QA-WEBSERVER-ENV-01** (OPEN) — `playwright.qa.config.ts` starts Vite without `DEV_BYPASS_AUTH`. Authenticated tests must reuse the `dev:gpu` server. Either document that rule or pass the env to the webServer command.
- [x] **QA-REPORTER-DECISION-01** (2026-11-19) — The design's custom Playwright reporter is replaced by `scripts/qa/build-qa-issues.mjs`, which reads the JSON report and its attachments. Decision recorded here; no reporter is needed.

## 10. Pre-restart checklist for dev:gpu (2026-11-19)

- [ ] **RESTART-01** — Confirm `:8090` is idle (`/slots`) before restarting `dev:gpu`. The launcher can relaunch llama-server, which falls under the gated lifecycle rules.
- [x] **RESTART-02** (2026-11-25) — Expected new output after restart: `logs/qa/active-server.json` and one new timestamped log pair under `logs/task-output/pipeline-test/`. Both present (`dev-gpu.2026-11-26T06-04-12-039Z.{out,err}.log`). The manifest's `stdout_log` is the separate `logs/startup/vite-*.log`, which is the file the correlation reads. Receipt: `.tmp/review/qa-server-identity-strictport-2026-11-25.txt` (commands, output, exit codes).
- [x] **RESTART-03** (2026-11-25) — Verify, in order: `node scripts/qa/verify-active-server.mjs` (expect `VERIFIED`); then `QA_SELFTEST=1 QA_RUN_ID=selftest-3 npx playwright test -c playwright.qa.config.ts`; then `node scripts/qa/build-qa-issues.mjs selftest-3`. Run `selftest-3`: 6 passed, 1 intentional failure; issues P1 `JS_RUNTIME_EXCEPTION` and P2 `E2E_ASSERTION_FAILED`, both `infra.vite`; `server_log` `NO_IN_WINDOW_ERRORS`. Receipt: `.tmp/review/qa-selftest-3-2026-11-25.txt`.
- [ ] **RESTART-04** — Do not run the QA suite until RESTART-03's verifier passes.

## 11. Pre-restart review and test entry points (2026-11-19)

Review of the restart path, done without restarting anything. Syntax check passes for `dev-gpu-runtime.mjs`. The manifest is published only after the Vite spawn, and a failed verification writes `not_verified`, never `running`. The only files a launch writes are the Vite log, the manifest, and the existing startup report.

- [x] **REVIEW-RESTART-01** (2026-11-19) — Restart path reviewed; no blocking issues found.
- [ ] **STRICTPORT-01** (OPEN: proven in isolation 2026-11-25, awaiting acceptance) — Originally: the Vite spawn in `dev-gpu-runtime.mjs` passed `--port` without `--strictPort`. The spawn now passes `--strictPort`, and `vite.config.ts` sets `strictPort: true`. Isolated proof with the project's Vite binary on a throwaway project and an already-held loopback port: with `--strictPort`, exit 1 (`Port 60681 is already in use`); control without it moved to 60682. The `dev:gpu` launcher itself was not run against an occupied port. Latest receipt run used port 62106 (control moved to 62107). Receipt: `.tmp/review/qa-server-identity-strictport-2026-11-25.txt` (commands, output, exit codes).
- [x] **QA-NPM-01** (2026-11-19) — Added to `sveltekit-frontend/package.json`: `qa:verify-server`, `qa:smoke`, `qa:issues`, `qa:unit`. `qa:unit` passes 9 of 9. `qa:verify-server` returns `MANIFEST_MISSING`, as expected until the restart.
- [x] **QA-ONLOAD-DECISION-01** (2026-11-19) — Decided against running the QA suite on workspace open. It would start Playwright and a server on every open. Restart checks are run explicitly with the npm scripts instead.
- Use these in RESTART-03: `npm run qa:verify-server`, then, in PowerShell, `$env:QA_SELFTEST=1; npm run qa:smoke` (the inline `VAR=1 npm run` form does not work in npm's default cmd shell on Windows), then `npm run qa:issues -- <runId>`.

## 12. Server-side log correlation on the same machine (2026-11-19)

Question from the user, 2026-11-19: can the QA logger latch to the server on :5173, since both run on this machine?

Answer: yes. `logs/qa/active-server.json` already records the port, the listener PID, the start time, and the Vite log path (`stdout_log`). The aggregator can read that log and attach server-side errors to the same run.

- [ ] **SERVER-LOG-LINK-01** (OPEN) — `build-qa-issues.mjs` reads `stdout_log` from the manifest, takes Vite and server error lines (`[vite:error]`, 5xx request lines, stack traces) whose timestamps fall within the run window, and attaches them as `source: server` events with the same fingerprint rules.
      Fixture checkpoint (2026-11-25, base `750d2e89e9e` plus working-tree changes): collector created and wired into `qa:issues`. Dated server errors retain a log-line reference and use existing issue fingerprints. Undated errors are counted separately. `npm --prefix sveltekit-frontend run graphify:daily:check:errors` passed 42/42, including the CLI artifact replay and refusal for a newer server or a log outside the startup directory. Receipt: `.tmp/review/qa-server-log-correlation-v1.tap.txt`. Live confirmation remains open under SERVER-LOG-LINK-02.
      Update (2026-11-25): one thrown error was logged twice (error handler and request logger) and produced two server issues. The collector now merges records that share `context.requestId` and takes the route from `context.endpoint`. The early-return 504 path in `hooks.server.ts` now calls `productionLogger.apiRequest`, so timeouts get a dated record. The offline script passed 43/43, covering both record orders and non-merging of different or missing IDs. The 504 logging has no behavioral test, and no live 500 or 504 has been triggered.
- [x] **SERVER-LOG-LINK-02** (2026-11-25) — Verify on a real run: a deliberate server 500 should produce one browser-side issue and one server-side issue linked by run ID. Needs RESTART-03 first, so the manifest exists. Live run `server500-4` (`QA_SERVER500=1`, `tests/e2e/qa-server-500.spec.ts`, invalid JSON to the test-only `/api/retrieval/executor-tree-test`): exactly two P1 `HTTP_INTERNAL_ERROR` issues for that route with run ID `server500-4`, one browser and one server with a live log-line reference; `server_log` `LINKED`. Earlier runs also created a P3 console echo of the same response; `tests/e2e/fixtures/qa.ts` now drops it only when status and route match a captured response. Regression run `selftest-6`: 6 passed, 1 intentional failure, 1 opt-in skip; offline script 43/43. Not exercised live: a thrown (unhandled) error with the requestId merge, and a 504. The two issues stay separate because the server issue has no feature label. Receipt: `.tmp/review/qa-server-log-link-02-2026-11-25.txt`.
- Earlier caveat (resolved 2026-11-25): PID 36612 predated the manifest. The restarted server (PID 24008) has a verified manifest that points at its log.

## Handoff 2026-12-23: board sync, corpus panel, open checks

State (verified this session, uncommitted):
- `scripts/atlas/sync-kanban-source-checkboxes-v1.mjs`: close, `--create`, `--rank`, `--restore=<receipt>`. 130 tickets closed, 1,051 created; board 5,566 (283 completed, 5,283 pending).
- Receipts: `.tmp/atlas/kanban-source-sync-v1-1798042086779.json`, `.tmp/atlas/kanban-source-create-v1-1798042822715.json` (gitignored; keep for undo).
- `graphify:daily` (sveltekit-frontend) runs `atlas:kanban:daily` first; the step was tested, the whole daily command was not.
- `/admin/atlas` lists the DSPy Firecrawl snapshots (`firecrawl-snapshot-listing-v1.ts`); 39 panel tests and `svelte-check-native` passed.
- Restored the edited LangGraph/LangChain capture under `docs/.okf/dev/raw/` (copy of edited bytes in `docs/reports/archive/2026-12-23-okf-capture-restore/`).

Open:
- [x] KBSYNC-01 Check `kanban_task_dependencies` for orphaned rows (read the column names first). Ran 2026-12-23 (`docs/reports/kanban-db-validation-2026-12-23.txt`): 3,031 edges, 0 missing parents, 0 missing children, 8 completed children with an uncompleted parent (not investigated).
- [x] KBSYNC-02 Count `atlas_packets` rows with an empty `source_ref`. Ran 2026-12-23 (`docs/reports/kanban-db-validation-2026-12-23.txt`): 1 of 61,718 (not repaired).
- [ ] KBSYNC-03 `.opencode/ace-packet.json` is missing or unreadable: find out why, then validate or rebuild through its producer. 2026-12-23: `.opencode/ace-packet.json` does not exist; the June baseline is in `.opencode/production/`. CLAUDE.md names `scripts/ingest/compress-cards.mjs` as producer and records the card bodies as absent. A diagnostic Top-10 packet and DSPy proposal (`.tmp/atlas/ace-top10-kbsync-03/`) named a different producer and grounded 51 of 66 quotes, so it is not accepted.
- [ ] KBSYNC-04 Run one agentic error-fix path end to end over MCP and A2A (tools were listed only, none called).
- [ ] KBSYNC-05 Explain the 167 older tickets that have no `ticket_created` event.
- [ ] KBSYNC-06 Decide how to handle tickets with no matching task (108 found; a reworded task creates a new ticket).
- [ ] KBSYNC-07 Run `npm run graphify:daily` once the gates below are cleared. Ran 2026-12-23: kanban step passed (workboard built, 0 closed, 83 created; 5,366 pending, 283 completed), then the Graphify step failed with `SNAPSHOT_SOURCE_CHANGED_BEFORE_MATERIALIZATION:.okf/runbooks/language-parser-tooling-master-list-v1.md` (log `.tmp/atlas/graphify-daily-20261223.log`). Needs a new admitted workspace snapshot (operator). Rerun 2026-12-23 after a new snapshot (`9bc71d17…`, 34,743 sources) was captured, audited and admitted (workspace revision `sha256:b62ebf93…`, scope source authority only): materialization, hygiene, provenance dry run, derivation and binding dry run (31,826 rows, not written) passed; the source-changed error is gone. It then stopped at `GRAPHIFY_PROMOTION_ADMISSION_BLOCKED` (`NOT_SAFE_TO_PROJECT`: 1 of 11 predicates PASS, 3 PARTIAL_PROVEN, 7 NOT_PROVEN; `docs/reports/atlas-canonical-projection-fabric-audit-2026-12-23.json`; log `.tmp/atlas/snapshot-admission-20261223/graphify-daily.log`). Stays open until those predicates pass. Snapshot compared with the 2026-12-22 one: 234 sources added, 1 removed, 104 changed, 34,405 unchanged.

Blocked on operator decisions (not tasks to force): projection admission needs the deferred `source_revision` backfill; the startup validator needs `:18094`, which needs a GPU lease. TurboVec `:8791` was started this session with an empty index.

## RUNTIME — Service readiness

- [ ] RUNTIME-01 Audit remaining all-interface Docker bindings and direct :8090 listener
- [ ] RUNTIME-02 Verify service authentication and internal consumers
- [ ] RUNTIME-03 Separate process health from index readiness
- [ ] RUNTIME-04 Inspect TurboVec persistence, index ownership and consumer reachability
- [ ] RUNTIME-05 Add version and image digest readback to startup receipts

## DAILY — Graphify execution

- [ ] DAILY-01 Inventory mandatory and optional startup dependencies
- [ ] DAILY-02 Separate CPU maintenance from GPU maintenance
- [ ] DAILY-03 Preserve current source authority admission gates
- [x] DAILY-04 Allow Kanban and OpenSpec synchronization independently of projection. `npm run atlas:kanban:daily` runs on its own and passed 2026-12-23 while projection was still blocked.
- [ ] DAILY-05 Emit per-stage completed, deferred and blocked receipts
- [ ] DAILY-06 Test daily CPU maintenance with RTX unavailable
- [ ] DAILY-07 Verify full daily completion only after every mandatory stage passes

## CORPUS — Knowledge admission

- [ ] CORPUS-01 Inventory pinned .okf documentation manifests
- [ ] CORPUS-02 Calculate expected versus acquired document coverage 2026-12-23: of 5,587 URLs listed in `.okf` JSON/YAML/JSONL files, 5,370 have no Markdown file whose name matches (crude filename match; many are passing links, not intended sources). List: `.tmp/atlas/pg18-pdf-canary/okf-urls-without-saved-copy.json`. PostgreSQL 18 PDF Chapter 11 test (no database writes): `.tmp/atlas/pg18-pdf-canary/result.json`.
- [ ] CORPUS-03 Inspect existing external document table owners
- [ ] CORPUS-04 Verify chunk checksums and byte spans
- [ ] CORPUS-05 Measure EG2 embedding coverage by domain 2026-12-23 counts: 864 external doc chunks, 852 with `content_embedding` (the 12 CUDA chunks have none); the column does not show EG2 lineage. Code chunks: 171,327 `semantic_768_eg2_trt_rtx_v1` rows.
- [ ] CORPUS-06 Extract API signatures and versioned symbols with LangExtract
- [ ] CORPUS-07 Resolve OAK ontology tuples with exact source provenance
- [ ] CORPUS-08 Verify repository symbol crosswalks
- [ ] CORPUS-09 Expose corpus completeness and admission separately

## COMPUTE — CPU helpers

- [ ] COMPUTE-01 Inventory existing PyTorch ATen and LibTorch owners
- [ ] COMPUTE-02 Benchmark CPU cosine and masked Top-K
- [ ] COMPUTE-03 Verify deterministic ordinal tie-breaking
- [ ] COMPUTE-04 Build CSR adjacency from admitted tuples
- [ ] COMPUTE-05 Test Python and C++ feature ABI parity
- [ ] COMPUTE-06 Avoid unnecessary CUDA dependencies and GPU allocation

## AGENT — Repair orchestration

- [ ] AGENT-01 Inspect existing LangGraph checkpoint and workflow owners
- [ ] AGENT-02 Bind DSPy diagnosis to verified ACE packets
- [ ] AGENT-03 Validate all llama-server quotations against source spans
- [ ] AGENT-04 Persist inference timing and model identity receipts
- [ ] AGENT-05 Dispatch approved repair packets through ACP or A2A
- [ ] AGENT-06 Enforce task leases and isolated worktrees
- [ ] AGENT-07 Verify tests and database readback independently
- [ ] AGENT-08 Publish qualified completion through Kanban and SSE

## ADMIN — Visual operations

- [ ] ADMIN-01 Expose domain corpus completeness on existing admin page
- [ ] ADMIN-02 Display source authority and graph currentness
- [ ] ADMIN-03 Display TurboVec process health separately from index readiness
- [ ] ADMIN-04 Display OpenSpec checked versus verified completion 2026-12-23: `/admin/ai-dashboard` now shows live PostgreSQL ticket counts (status only, not verified completion).
- [ ] ADMIN-05 Display local model inference and agent repair receipts
- [ ] ADMIN-06 Expose actionable blockers and recommended next tasks

## DOCPIPE — Captured documentation to retrieval and training (handoff 2026-12-23)

State: `scripts/atlas/capture-doc-site-v1.py` (BeautifulSoup, Pydantic, robots.txt; allowlist: `oaklib`) is registered as `capture_doc_site` in `sveltekit-frontend/scripts/mcp/atlas-tools-mcp.mjs`. First OAK capture: `.okf/docs/oaklib/snapshots/20261223T173315Z` (200 pages, 2 failures, cap reached, made before the Pydantic change, `LOCAL_UNADMITTED`). Nothing is committed. `C:` had 8.1 GB free.

Order: 01-04 write local files only. 05 onward each need explicit approval.

- [ ] DOCPIPE-01 Read the 2 failures in the first OAK manifest, then rerun with `--max-pages 500` until `frontierExhausted` is true or the cap is reported.
  <!-- wfu: reads=scripts/atlas/capture-doc-site-v1.py; writes=.okf/docs/oaklib; p.site=oaklib; p.maxPages=500 -->
- [ ] DOCPIPE-02 Chunk saved HTML one page at a time into `.okf/docs/<site>/chunks/`: heading-aware, code blocks whole, at most 512 tokens measured by the EG2 tokenizer, each with URL, source span, page and chunk SHA-256, capture id. Check the existing external-doc chunking owners before writing a new one.
- [ ] DOCPIPE-03 Assign a domain per chunk by exact vocabulary match; leave unmatched chunks `UNRESOLVED`. Domain is a field, not the only copy of the file.
- [ ] DOCPIPE-04 Parse code blocks with tree-sitter or ast-grep and record symbol and ontology links as proposals with byte spans. Registry writes and graph admission stay separate.
- [ ] DOCPIPE-05 Present page and chunk counts, disk estimate, per-page transaction and rollback plan for loading `atlas_external_doc_pages` and `atlas_external_doc_chunks` through the existing admission owner.
- [ ] DOCPIPE-06 After approval, add EG2 vectors to pgvector with recorded representation and model revision. CPU `:8094` corpus vectors need their own qualification; never mix with EG1 vectors.
- [ ] DOCPIPE-07 Build OAK/OBO concept and tuple proposals from admitted chunks (`atlas_ontology_concepts` and tuples are empty); HyperGraphRAG uses reviewed tuples only.
- [ ] DOCPIPE-08 Rebuild Qdrant and TurboVec from PostgreSQL only (`:8791` was empty). Do not load from files.
- [ ] DOCPIPE-09 Store raw HTML with checksums in SeaweedFS S3.
- [ ] DOCPIPE-10 Export QLoRA data only from reviewed chunks with a recorded licence; held-out evaluation before any adapter use.
- [ ] DOCPIPE-11 Score retrieval with reviewed gold queries (Recall@10, MRR, nDCG, P95) before any ACE packet recommendation. The PG18 PDF test used 12 unreviewed queries over one chapter.
- [x] DOCPIPE-12 Verify the captured-sites list on `/admin/atlas` (`local-doc-captures-v1.ts`, `DocCorpusPanel.svelte`): page data, rendered panel and `svelte-check-native`.
  - Done 2026-12-23: page data 200; headless browser shows dspy and oaklib rows with no page errors; svelte-check-native 0 errors.

## Handoff 2026-12-25: OKF / five-lane retrieval errors (read-only findings, files untracked)

TOC owners (extend, do not duplicate): `.okf/corpora/master-sidecar-toc-v1.yaml`, `.okf/corpora/corpus-wiki-workboard-v1.yaml`.

- [ ] OKF-H1 Stage 5: 0 of 26 corpora eligible. 13 are at stage 4; their receipts have no `sourceRevision` hash and all sit under `.tmp/`.
- [ ] OKF-H2 No lane in `query-kag-dag-e2e-alignment-v1.py` uses ParadeDB BM25; lane 3 is native PG FTS on `atlas_external_doc_chunks`.
- [ ] OKF-H3 `project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs --limit=50` hits the 20 s statement timeout twice (join and sort before LIMIT). Confirm target collection before `--apply`.
- [ ] OKF-H4 TOC `:8098` entry mixes WSL2 RAPIDS versions (torch 2.13.0) with the container, which reports no torch. Split into two entries.
- [ ] OKF-H5 `docs/llms/generated/sveltekit.llms-full.txt` has 3 sections and no runes/snippets; rebuild from a fuller source.

## Review 2026-12-25: pasted KAG / DAG / HyperGraphRAG / OBO alignment blueprint

External text, reviewed only where noted. Web and literature claims are NOT verified here (including PG release dates, Qdrant version behavior, benchmark figures and `oaklib` 0.7.5; this repo pins 0.7.4).

Local check of `atlas-feature-label-terms-v1.proposal.obo`: 23 terms (the paste says 22), 186 synonym lines, 0 deprecated synonym tags, 0 unscoped synonyms. DAG closure and CURIE prefixes not checked.

- [ ] **OKF-L1** Validate the proposal OBO with OAKlib 0.7.4: acyclic `is_a`, prefix maps, metadata. Stays a proposal.
- [ ] **OKF-L2** Evaluate the four lanes on a reviewed query set: controlled answer length, ties allowed, per-lane ablation, latency. No quality claim before this.
- [ ] **OKF-L3** Check word-boundary behavior of `match_keywords_to_feature_labels_v1` for short keywords (negative fixtures). Aho-Corasick only if a measured need appears.
- [ ] **OKF-L4** Capture primary docs for Node.js, Drizzle ORM and CUDA before adding EXACT keywords for them.
- [ ] **OKF-L5** Deferred: Roaring bitmap prefilter (no owner found in code; `PFB1` already packs bitsets) and Qdrant `update_only` for metadata patches. Confirm the need and server version first; Qdrant writes need approval.
