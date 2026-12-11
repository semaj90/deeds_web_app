# Tasks: parent-atlas-document-governance-master-index

**Task-count reconciliation (2026-09-23, read-only)**: a prior session cited two conflicting counts
for this change -- "33/64" and "14/64" -- without determining which was authoritative. Counted
directly from this live file: **33 `[x]` / 31 `[ ]` / 64 total -- 33/64 is correct and current.**
The "14/64" figure was a stale/corrupted aggregate workboard projection snapshot, not a real
change in task state -- no task reopening, restructuring, or different change involved. Consistent
with this repo's own standing caution: treat each change's `tasks.md` as task authority; the
aggregate workboard is projection evidence only until a clean rebuild succeeds.

**Partial CLAUDE_INSTRUCTION_SUPERSESSION_PLAN_2_2 contribution (2026-09-23, read-only, bounded --
NOT the full gate)**: located the 7 real `CLAUDE.md` files (excluding `node_modules/`,
`.tmp/workspace-source-snapshots/`, and `deeds_labs/archive/` snapshot copies): `CLAUDE.md` (root),
`.claude/CLAUDE.md`, `claude-mem/CLAUDE.md`, `llama-cpp-turboquant-gemma4/CLAUDE.md`,
`mcp-server-mcp/CLAUDE.md`, `tools/agentic-research/src/firecrawl/CLAUDE.md`,
`sveltekit-frontend/CLAUDE.md` -- matches the expected 1 root / 6 nested inventory. Cross-checked
these 7 paths against the existing `docs/reports/document-supersession-audit-v1.json` (16 explicit
"supersedes"-style reference edges found across the whole repo by an earlier, broader audit): **zero
edges have both `from` and `to` as CLAUDE.md files** -- the only CLAUDE.md-involving edge is
`CLAUDE.md -> docs/archive-manifest.json` (not another instruction document). This is real,
reused, supporting evidence for `NO_SUPERSESSION_EVIDENCE` across all 7 files, consistent with
governance 2.2's expected default outcome. **This is NOT the full gate**: no
`ClaudeInstructionSupersessionPlanV1` contract was built, no `InstructionScopeV1`/
`DocumentSupersessionV1` dimension types were frozen, no fixture proofs (A-F) were written, no
deterministic-replay checksum was generated, and the existing supersession audit's search pattern
was not verified to be scoped correctly for this specific question (it was built for a different,
broader purpose). Left as a real, bounded, honestly-partial contribution for the next session with
full budget to build the actual contract/fixtures on top of.

## 1. Registry and discovery

- [x] 1.1 Add `DocumentGovernanceRecordV1` schema with explicit status, topic ownership, supersession, OpenSpec, validation, workflow-progress-reference, and archive fields. Evidence: `packages/parent-atlas/src/core/document-governance-record-v1.ts` is the strict shared Zod owner; the deterministic registry builder validates every emitted record before serialization, and the SSR API validates the registry before summarizing it. Unassigned topics, unassessed supersession, unchecked validation, absent workflow receipts, and blocked archive state are explicit; no authority is inferred. Focused package tests: 4/4.
- [x] 1.2 Add read-only repository discovery for root/scoped `CLAUDE.md`, `docs/**/*.md`, OpenSpec artifacts, and `docs/reports/**/*`.
- [x] 1.3 Add deterministic topic/status extraction from explicit frontmatter/status text/path conventions; semantic/LLM classification may nominate but never promote canonical state. Evidence: `scripts/atlas/document-governance-frontmatter-v1.mjs` accepts only dedicated `documentStatus`/`document_status`, `topicIds`/`topic_ids`, and `canonicalForTopics`/`canonical_for_topics` fields; generic `status` is deliberately ignored because `.okf` uses evidence-state semantics. Path classifications remain deterministic, malformed/inconsistent declarations fail closed, and no LLM promotion exists. Tests: 4/4. Whole registry replay: 4,712 records, 0 topic claims/explicit governance statuses, 0 frontmatter failures; 34 existing `.okf` generic statuses remained unpromoted.
- [x] 1.4 Add one-canonical-document-per-topic validation and fail closed with `CONFLICT` when violated. Evidence: `scripts/atlas/document-governance-topic-conflicts-v1.mjs` groups only explicit `canonicalForTopics` claims with `CANONICAL_CURRENT` status; all documents competing for a topic become `CONFLICT` with failed validation, and no winner is selected. Tests: 3/3 including a two-document conflict fixture and supporting-document non-conflict. Whole-registry replay: 4,712 records, 0 explicit canonical topic claims, 0 conflicts.
- [x] 1.5 Add generated registry artifact with deterministic canonical JSON checksum and replay test.

## 2. CLAUDE.md supersession map

- [x] 2.1 Discover every case-insensitive `CLAUDE.md`/`claude.md` and record scope/inheritance separately from supersession. Evidence: `scripts/atlas/build-master-toc.mjs` discovers case-insensitive exact-basename files; `scripts/atlas/document-governance-instruction-scope-v1.mjs` records scope path, nearest parent document ID, and explicit parent-resolution state without adding supersession edges. Tests: 4/4 including nested inheritance, no parent, case-insensitive duplicate ambiguity, and AGENTS separation. Whole registry: 7 CLAUDE files, 7 scopes, 1 root, 6 resolved parents, 0 ambiguous, 0 supersession edges.
- [x] 2.2 Build `ClaudeInstructionSupersessionPlanV1` with current SHA-256, topic claims, explicit supersedes/supersededBy links, contradictions, and proposed disposition. Evidence: `scripts/atlas/plan-claude-instruction-supersession-v1.mjs` verifies each current instruction byte digest against the registry and the registry checksum against its audit input; only explicit reciprocal document-ID links can nominate supersession. Scope remains separate, contradictions fail closed, and output is read-only/noncanonical. Four focused tests pass; 7 current CLAUDE files produce a bounded plan with no inferred supersession.
- [x] 2.3 Add fail-closed rule: file recency alone cannot imply supersession. Evidence: planner consumes no modification timestamps; regression test assigns a future-dated nested instruction and confirms it remains `SCOPED_SUPPORTING`, with zero superseded candidates absent an explicit reciprocal link.
- [x] 2.4 Add dry-run report listing `CANONICAL_CURRENT`, `SCOPED_SUPPORTING`, `SUPERSEDED_CANDIDATE`, and `CONFLICT` instruction files. Evidence: `docs/reports/claude-instruction-supersession-plan-v1.json` lists each of 7 files with one of the four dispositions, counts 1/6/0/0, and records read-only/noncanonical flags; input registry and audit checksums agree.
- [x] 2.5 Add smoke test proving historical/original instruction files are not modified during discovery. Evidence: `scripts/atlas/plan-claude-instruction-supersession-v1.smoke.mjs` hashes every discovered instruction before and after planner execution and verifies each report digest; all 7 original files remained byte-identical.

## 3. OpenSpec binding and completion checks

- [x] 3.1 Bind tracked implementation work to an existing OpenSpec change or report `OPENSPEC_BINDING_MISSING`. Evidence: the current registry's 93 `OPENSPEC_TASKS` records are checked against the canonical nested `openspec.change` field; 93/93 are bound, 0 missing, and stale flat-field access was removed. Four fixture cases cover bound, missing, malformed progress, and non-OpenSpec documents.
- [x] 3.2 Validate proposal/spec/design/tasks lifecycle according to the change's OpenSpec schema/config; do not assume every artifact when a schema explicitly skips one. Evidence: `openspec status --change parent-atlas-document-governance-master-index` reports `spec-driven`, 4/4 required artifacts complete (`proposal`, `design`, `specs`, `tasks`); strict validation passes.
- [x] 3.3 Parse tracked `tasks.md` checkboxes and expose `completedTasks`, `totalTasks`, and `progressFraction`. Verified against the generated governance registry for this change: 33/64 and 0.515625 match the source checkbox census exactly (2026-09-22).
- [x] 3.4 Add completion rule: no document consolidation is `IMPLEMENTATION_COMPLETE` while tracked tasks remain unchecked. Evidence: `getOpenSpecClosureBlockersV1` emits `UNCHECKED_TASKS` while any tracked task is open; the current registry has 3,348 unchecked tasks across 93 ledgers and the read-only report correctly records `closureEligible=false`. Focused closure tests cover both open and complete cases.
- [x] 3.5 Add archive-candidate rule only after all tracked tasks are complete and validation gates pass. Evidence: `scripts/atlas/document-governance-archive-gate-v1.mjs` requires supersession validation, reciprocal replacement, no active references, completed bound OpenSpec or explicit exemption, passing validation/smoke/tests, and no contradictions. Five tests cover admissible and blocked cases; the registry auditor itself never treats a record flag as proof of a completed reference scan. Current registry has 0 superseded/link/archive candidates; no archive was applied.

## 4. Agentic workflow receipts, progress, and ETA

- [x] 4.1 Finish/reconcile `parent-atlas-agentic-run-receipt-binding` T1 against current `WorkflowActionEventV1`; reuse canonical workflow/action/sequence identity. Evidence: the shared core receipt owner derives `(workflowId, workflowRevision, actionId, sequence)`, but the recorder had omitted `workflowRevision` from its de-duplication key. The recorder and isolated-repository smoke now preserve workflow revision, prove same-revision replay is idempotent, allow the same action/sequence in a new workflow revision, and reject changed payload under an identical canonical coordinate.
- [x] 4.2 Keep `artifactRefs` and `filesEdited` distinct: canonical `WorkflowActionEventV1.artifactRefs` contains artifact IDs/references, while changed source paths are workflow accounting metadata (`metadata.filesEdited` in the canonical adapter) and remain a separate field in agent-run receipts. No new canonical event field is needed; adapter round-trip preserves the UI field without conflating it with generated artifacts. Evidence: `packages/parent-atlas/src/core/workflow-action-event.ts`, `sveltekit-frontend/src/lib/server/atlas/workflow/workflow-action-event-v1.ts`, and `scripts/atlas/agentic-recommendation-workflow.mjs`.
- [x] 4.3 Implement/dogfood the existing OpenSpec receipt recorder using `WorkflowActionEventV1` rather than a second receipt schema. Both recorder paths now validate against the canonical `workflowActionEventSchema`; workflow aggregation preserves the completed event identity/revisions, preflights the entire batch, and refuses groups without a canonical completed event. Temporary-repository smoke proves canonical apply/readback plus fail-closed rejection without ledger writes for incomplete events: `scripts/atlas/record-agentic-run-receipt.smoke.mjs`, `scripts/atlas/record-workflow-run-receipt.smoke.mjs`.
- [ ] 4.4 Roll current `WorkflowActionEventV1.progress.fraction`, `etaMs`, and `confidence` into document-governance summary state. BLOCKED: the frontend adapter has typed `progress`, but the shared core event only exposes untyped metadata; the only discovered receipt JSONL is ignored/untracked and lacks required canonical `workflowRevision`/`runId`. Do not ingest it or fabricate progress. Next proof: produce an admitted core-schema event with explicit progress, then verify document binding and checksum.
- [x] 4.5 Never synthesize ETA from checkbox counts; render `ETA unavailable` when no runtime ETA exists. Evidence: the generated `docs/MASTER-TOC.md` explicitly renders `ETA unavailable` and states no current `WorkflowActionEventV1.progress.etaMs` receipt was consumed. The TOC builder's checkbox counts are used only for completion percentage, never ETA. No runtime ETA was fabricated.
- [ ] 4.6 Add receipt/reference checksum to document-governance rollup so stale workflow progress can be detected. BLOCKED_BY 4.4: no admitted progress receipt/reference exists to checksum; adding a checksum of an ignored/unqualified receipt would falsely imply authority.

## 5. Supersession, smoke, validation, and archive gates

- [x] 5.1 Reuse useful discovery ideas from `git-diff-supersedes-reconcile-production.mjs` without making it the canonical document owner. Evidence: adapted only its exact-string `rg` reference-discovery concept from `findStaleDocs` into the bounded read-only document census; intentionally did not import its Postgres/Qdrant/Redis lookup, invalidation, supersession, or apply behavior. Focused census tests: 4/4; no canonical owner or store writes.
- [x] 5.2 Build reference census using `rg` for old path, title, explicit topic IDs, and supersession identifiers. Evidence: `scripts/atlas/document-reference-census-v1.mjs` searches exact values only for explicit superseded records/replacement links, with a fixture covering path/title/topic/document/replacement IDs and fail-closed search errors. Current registry: 0 superseded records and 0 explicit links, so live result is `NO_SUPERSESSION_TARGETS` (no search falsely claimed); generated receipt is noncanonical/read-only.
- [x] 5.3 Add replacement-coverage validation: superseded document must have at least one validated `supersededBy` target. Evidence: `scripts/atlas/document-governance-archive-gate-v1.mjs` requires a nonempty `supersededBy` set, each target to exist, and each link to be reciprocal; tests cover an admissible reciprocal replacement and unresolved replacement rejection.
- [x] 5.4 Add link smoke test for canonical and replacement documents. Evidence: `scripts/atlas/document-governance-link-smoke-v1.mjs` and its tests verify current source checksums, replacement targets, and reciprocal IDs fail-closed. Live smoke checks canonical files and reports the actual replacement-link count; 0 links is reported as such, not claimed as live replacement proof.
- [ ] 5.5 Add contradiction validation against active `CLAUDE.md`, canonical OpenSpec specs, representation manifests, and current architecture contracts.
- [x] 5.6 Add archive eligibility report with explicit blocked reasons. Evidence: `validate-document-governance-index.mjs` includes per-candidate blocker codes from `document-governance-archive-gate-v1.mjs`; the audit explicitly reports `NO_SUPERSESSION_OR_ARCHIVE_CANDIDATES` when empty, with 0 eligible and 0 writes. Tests cover active references, incomplete OpenSpec, missing replacement, unproven reference scan, and empty-candidate reason.
- [ ] 5.7 Add `--apply` archive operation only after dry-run/readback proof; default remains non-destructive.
- [x] 5.8 Preserve OpenSpec changes under OpenSpec's own archive lifecycle; do not move them with the docs archive tool. Evidence: `evaluateDocumentArchiveCandidateV1` now unconditionally adds `OPENSPEC_OWNED_ARCHIVE_LIFECYCLE` for OpenSpec-owned paths or `OPENSPEC_*` document kinds, even when all ordinary archive checks pass; regression fixture confirms `candidate=false` and `archiveApplied=false`. Archive gate tests: 7/7. No archive/apply operation was added.

## 6. Master TOC generation

- [x] 6.1 Implement `scripts/atlas/build-master-toc.mjs` from the canonical registry.
- [x] 6.2 Generate `docs/MASTER-TOC.md` with canonical topics, active OpenSpec changes, progress, ETA when available, superseded docs, archive-ready docs, experiments, and conflicts. Evidence: `scripts/atlas/build-master-toc.mjs` emits each section from the validated registry, explicitly excludes archived and fully complete OpenSpec task lists from the active list, and labels absent classifications rather than inferring them. The current registry has 4,717 records: 14 canonical source docs, 0 explicit canonical topic owners, 78 incomplete non-archived OpenSpec task lists, 0 superseded documents, 0 archive-ready documents, 0 experiments, 0 conflicts, and 0 validated workflow ETA records. The deterministic replay smoke rebuilt twice with identical registry checksum `60eec6274452568ce930b0c3c601a08ee2c4ee623e2819f5a477187f4c1f9e70`; `npm run atlas:docs:toc:check` passed.
- [x] 6.3 Add `--check` mode that fails when committed `MASTER-TOC.md` differs from deterministic regeneration.
- [x] 6.4 Add direct pointers to canonical source docs and OpenSpec changes; do not duplicate their substantive content. Evidence: the generated TOC links all 14 `CANONICAL_CURRENT` documents by path and includes each of the 78 incomplete, non-archived OpenSpec task lists with task progress; it contains navigation pointers/checksums only, not copied source-document bodies. Verified in `docs/MASTER-TOC.md` and by the deterministic replay smoke.
- [ ] 6.5 Add quick-retrieval keywords/topic aliases without turning the TOC into a second semantic knowledge base.

## 7. Ewin Tang / experimental recommendation audit

- [x] 7.1 Index `TANG_INSPIRED_LOW_RANK_SHORTLIST` from `parent-atlas-memory-architecture-freeze` as `EXPERIMENTAL`, `canonicalAuthority=false`. Evidence: the strict registry recognizes the existing shortlist receipt only when its schema, `EXECUTED_UNPROVEN` status, read-only/no-write flags, Tang-inspired policy, and nested noncanonical marker validate; the record stays `EXPERIMENTAL` with no canonical topic claims.
- [x] 7.2 Link `docs/reports/atlas-candidate-shortlist-receipt-v1.json` and expose its recorded `EXECUTED_UNPROVEN` status/quality metrics. Evidence: registry and `docs/MASTER-TOC.md` link the dated receipt (2026-08-27), 512→96/rank-8 parameters, Recall@10 0.30, Recall@24 0.333, Top24 overlap 0.333, oracle NDCG@24 0.499, and unavailable NDCG value as null; they are historical receipt values, not live/current-source proof.
- [x] 7.3 Add validation preventing an experimental/challenger record from becoming `CANONICAL_CURRENT` merely through document consolidation. Evidence: receipt adapter rejects root or nested canonical-authority changes, the record schema requires every record carrying experiment metadata to retain `status=EXPERIMENTAL`, and focused tests reject canonical promotion.
- [x] 7.4 Add a future promotion-gate link rather than restating Tang-inspired sampling as current retrieval authority. Evidence: the generated experiment row links the exact `NE-23E` task in `parent-atlas-neural-prefill-encoder` for exact-rerank/quality evaluation and labels the current receipt `EXECUTED_UNPROVEN`; no sampling authority or promotion is asserted.

## 8. Parent Atlas admin SSR/API

- [x] 8.1 Add read-only `/api/admin/atlas/document-governance` endpoint returning compact registry summary, topic conflicts, active OpenSpec progress, receipt availability, and archive readiness. Evidence: `+server.ts` validates the registry with the strict shared schema, returns the summary through an authenticated GET, and provides the same empty response shape on unauthorized/unavailable paths. The pure summary contract reports active OpenSpec lists, conflict details, archive blocker counts with `writesPerformed=false`/`applyAuthorized=false`, and receipt references as `UNAVAILABLE` when none exist or `REFERENCES_UNORDERED` when no trusted time ordering exists; it never fabricates a latest receipt. Focused route/summary tests: 5/5, including authenticated live-registry read and unauthorized stable-shape response. Current registry has 0 receipt refs, 0 topic conflicts, and 0 archive-eligible records; those are explicitly surfaced as empty/unavailable, not treated as successful receipt or archive proof.
- [x] 8.2 Extend `/admin/atlas/+page.server.ts` to load the document-governance summary during SSR; browser code must not scan repository files directly.
- [x] 8.3 Add typed page-data contract for the governance summary. VERIFIED: shared strict response schema, SSR page-data typing, and targeted SvelteKit boundary typecheck pass; `svelte-check --workspace . --tsconfig ./tsconfig.parent-atlas-document-governance-check.json --threshold error` reported 0 errors and 2 warnings. Focused API/schema tests 6/6 and SSR tests 2/2 pass. Full workspace `npm run check` remains intentionally unclaimed (prior run stopped around 5.6 GiB working set).
- [x] 8.4 Add Svelte 5 runes state for filters/selection only; use `$derived` for computed counts/progress and `$effect` only for actual synchronization/side effects. Evidence: governance tab, filter, accordion-selection, refresh-loading state use `$state`; visible rows use `$derived.by`; the existing `$effect` only synchronizes SSR data into local page state.
- [x] 8.5 Add Bits UI `Tabs` for Current / OpenSpec / Superseded / Archive Ready / Conflicts. Evidence: admin governance panel uses `Bits.Tabs` with five status-qualified registry projections; empty categories render an explicit empty state, never inferred records.
- [x] 8.6 Add Bits UI `Progress` for OpenSpec task completion and show runtime ETA/confidence when available. Evidence: `Bits.Progress.Root` is bound to the summary percentage; ETA and confidence render only when present, otherwise ETA is explicitly unavailable.
- [x] 8.7 Add Bits UI `Accordion` for per-topic lineage, source documents, supersession edges, validation receipts, and blocked archive reasons. Evidence: each bounded record row exposes path/checksum, topics, supersession IDs, receipt references, contradictions, and archive eligibility/blockers; the API uses the existing validated registry and exposes no apply authorization.
- [x] 8.8 Add refresh action that re-fetches the API without mutating governance state. Evidence: refresh performs authenticated same-origin GET, validates the strict summary schema before replacing local display state, and reports unavailable/invalid responses without any write call.

## 9. Validation and smoke

- [x] 9.1 Add unit tests for schema validation, topic conflicts, supersession rules, progress derivation, ETA absence, and archive eligibility. Evidence: existing focused suites cover strict record/registry validation and absent workflow/ETA (`document-governance-record-v1.test.mjs`), deterministic topic conflict behavior, current-file checksum and explicit reciprocal supersession, OpenSpec task-count/progress admission and incomplete-task closure blocking, and archive eligibility/block reasons. Combined replay: `node --test packages/parent-atlas/test/document-governance-record-v1.test.mjs scripts/atlas/document-governance-topic-conflicts-v1.test.mjs scripts/atlas/document-governance-supersession-plan-v1.test.mjs scripts/atlas/document-governance-openspec-binding-v1.test.mjs scripts/atlas/document-governance-archive-gate-v1.test.mjs` — 22/22 passed. No duplicate test owner was added.
- [x] 9.2 Add deterministic rebuild/replay test for registry and master TOC checksums. Evidence: `npm run atlas:docs:toc:replay-smoke` rebuilds both projections twice and asserts byte-identical outputs; the run receipts are in `docs/reports/openspec-workboard-run-2026-09-22T220428Z.json`. Generated workboard/session-run projections are excluded as inputs so report refreshes cannot perturb the registry checksum.
- [x] 9.3 Add fixture proving a scoped `CLAUDE.md` is not treated as superseding its parent merely because it is newer. Evidence: `scripts/atlas/document-governance-supersession-plan-v1.test.mjs` supplies a scoped child with a future `modifiedAt`, then verifies it remains `SCOPED_SUPPORTING` with no supersession edge.
- [x] 9.4 Add fixture proving an unchecked OpenSpec task blocks implementation-complete/archive-ready status. Evidence: `scripts/atlas/document-governance-archive-gate-v1.test.mjs` lowers the bound OpenSpec task count and verifies `OPENSPEC_CHANGE_INCOMPLETE`; the gate's eligibility result remains false.
- [x] 9.5 Add fixture proving an active reference blocks archive. Evidence: `scripts/atlas/document-governance-archive-gate-v1.test.mjs` supplies an active source-path reference and verifies `ACTIVE_DOCUMENT_REFERENCE_EXISTS` blocks candidacy.
- [x] 9.6 Add API/SSR tests for `/admin/atlas` governance data. Evidence: API summary route suite verifies authenticated registry read, strict response contract, unauthorized stable response shape, unavailable receipts, and no archive-write authorization (6/6); SSR loader suite verifies server-side governance fetch/schema admission and unauthenticated redirect (2/2). Combined relevant API/SSR coverage: 8/8 focused tests. No runtime service or external store was contacted by the loader fixture.
- [ ] 9.7 Run focused Svelte/Vitest checks and `npm run check` for touched admin surfaces. PARTIAL: after the document projections/UI changes, focused API/schema + SSR tests pass 9/9 and focused SvelteKit boundary check reports 0 errors/2 warnings. Full workspace `npm run check` remains unproven because the prior broad run was stopped for memory safety; do not infer it from the narrow pass.
- [x] 9.8 Replay the canonical governance registry/TOC producer and validation twice with identical checksums. Evidence: the named `build-document-governance-index --dry-run` command does not exist; reconciled to the actual owner `scripts/atlas/build-master-toc.mjs`, whose `--check` mode is read-only. `npm run atlas:docs:governance:validate` ran and reported `BLOCKED`, 0 failures, one honest closure blocker `UNCHECKED_TASKS:3318`, 0 archive-eligible records, and zero document/archive/registry writes. Two consecutive read-only TOC checks returned the same registry checksum; the replay smoke also requires two byte-identical rebuilds. This proves deterministic bounded projections, not whole-change closure or archive readiness.

## 10. First bounded apply

- [x] 10.1 Generate the current registry and `docs/MASTER-TOC.md` without editing or moving
      original documents (2026-09-24). Existing deterministic owner generated 4,846 registry
      records and 75 incomplete OpenSpec task lists; it reported 0 archive-eligible records. The
      read-only `npm run atlas:docs:toc:check` immediately afterward passed with registry checksum
      `494732fe65b310265fdc969b4ece102bc749728378463af718d227134529cc8d`. Only the two generated
      projections changed; no source documents, stores, or archive paths were touched.
- [x] 10.2 Review every `CONFLICT` and `SUPERSEDED_CANDIDATE`; do not bulk-resolve through model judgment. Evidence: the current deterministic governance registry contains 4,846 records with 0 `CONFLICT`, 0 `SUPERSEDED_CANDIDATE`, and 0 archive-eligible records; the reviewed candidate set is empty, so no disposition was inferred or changed. Registry/TOC checksum `494732fe65b310265fdc969b4ece102bc749728378463af718d227134529cc8d`; no archive or store writes.
- [ ] 10.3 Select at most five clearly superseded non-instruction docs for archive canary.
- [ ] 10.4 Run archive canary with explicit authorization, exact pre/post path checks, rollback-on-failure semantics where applicable, and no OpenSpec/CLAUDE moves.
- [ ] 10.5 Record the canary workflow receipt under this OpenSpec change.

## Master Feature TODO reconciliation — 2026-08-31

- [x] **DOC-GOV-MASTER-TODO-01** Locate and checksum the archived Master Feature TODO: `docs/reports/sessions/MASTER-FEATURE-TODO-2026-05-20.md`; 1,468 lines, 466 checklist rows, 297 checked, SHA-256 `0e6e1206a9eb05f307466c75d7404ce72e4350adbf242414d3b7e2ee3ab00bea`.
- [x] **DOC-GOV-MASTER-TODO-02** Record the historical TODO as an archived reference rather than a second active task authority.
- [ ] **DOC-GOV-MASTER-TODO-03** Reconcile each still-open historical item to an existing OpenSpec change using exact source references and source revisions where available; do not copy or auto-close tasks.
- [ ] **DOC-GOV-MASTER-TODO-04** Classify historical completion claims as `PROVEN`, `FIXTURE_ONLY`, `REFERENCE_ONLY`, or `UNPROVEN` from current receipts before any task is marked complete.
- [ ] **DOC-GOV-MASTER-TODO-05** Generate a bounded crosswalk from historical TODO sections to OpenSpec task keys and include unresolved/ambiguous rows in the governance report.

### Master Feature TODO crosswalk evidence — 2026-08-31

Generated `docs/reports/master-feature-todo-openspec-crosswalk-v1.json` in review-only mode.
It contains 466 archived checklist rows, 297 historically checked and 169 historically open;
285 rows have lexical OpenSpec candidates, 113 of those are explicitly ambiguous, and 181 remain without a candidate. Every row retains
the archived `sourceRef` and the TODO SHA-256 `sourceRevision`. These are candidate mappings only:
no OpenSpec task was copied, closed, or merged. DOC-GOV-MASTER-TODO-05 remains open until
ambiguous-match review is explicitly represented and human-reviewed.

### Master phase-gate inventory refresh (2026-10-16; review projection only)

- [x] Extend the existing master open-task extractor with `--all` to retain
  checked/partial/open claims and repeated heading occurrences, including empty
  sections. Preserve exact mixed-newline/Unicode byte coordinates and source
  checksum. Eight focused tests passed; log:
  `docs/reports/master-claims-extractor-tests-final-20261016.txt`.
- Current source snapshot contains 466 claims: 302 checked and 164 open, not the
  historical 297/169 split above. Every inventory entry remains
  `NOT_VERIFIED_BY_CHECKLIST`; no completion percentage or task closure follows.
  Artifact: `docs/reports/master-feature-all-claims-20261016.json`.
- Review: `docs/reports/master-feature-phase-gates-review-20261016.md`.
  Both 11G meanings remain separate. Actual pooled golden queue has 60 queries,
  1,287 candidate judgments and zero graded judgments; no review journal exists
  at the expected path. Browser `compute-worker.mjs` is Node-only; `/sw.js`
  registration needs build/runtime reconciliation before model-cache wiring.
- [ ] Review exact claim-to-owner mappings and independent acceptance receipts
  for every phase. Lexical hints, checked boxes, directory counts and fixture
  tests cannot close live lineage, golden relevance or production gates.

### Full master reference inspection (2026-10-16; review projection)

- [x] Extend the existing extractor with opt-in `--all --inspect-references`, not a new task authority. Inspect only explicit literal paths against root/frontend candidates and one tracked Git inventory; no recursive traversal, dependency import, service call or canonical write. Preserve ambiguous references and reject traversal/out-of-workspace targets. Directory and symbolic references remain unresolved rather than being counted as missing code.
- [x] Fix reference tokenization to retain Svelte `+server.ts`, `[id]` segments, Unicode paths and single-directory references. Do not double-prefix explicitly rooted `sveltekit-frontend/` paths. Retain repeated heading occurrences and exact UTF-8 claim spans. **14/14** tests pass: `docs/reports/master-reference-inspection-verified-tests-20261016T112819105.txt`.
- [x] Re-run the reference projection against the current **466** claims / **31** headings: 302 checked, 164 open; 316 claims have no explicit extracted path. Current source SHA-256: `6a8b6d6fdceb6e11973a143213c746b0db6e12bb998037e0992f985ad11e6556`. Of 147 unique path-like references: 64 have one exact candidate, 10 are ambiguous, 7 literal file references are missing, and 66 directory/symbolic references remain unresolved. The prior `master-all-claims-reference-verified-20261016T112819105.json` inspection was tied to source SHA-256 `60d43e671d3087311d3988d7f7bbf506cd010bd76518ab154ac2ee9b3a97ced2`; its 146/65 counts are superseded. Current readback receipt: `docs/reports/master-reference-inspection-current-20261016T195844Z.json` (SHA-256 `9778d01636cf40a880daea0e1d5e08fb84b286e5154ab97a589fd457a345e8f8`; `canonicalAuthority=false`, `writesPerformed=false`). All 466 current source-byte spans are independently verified by `docs/reports/master-feature-all-claims-20261016T122418876.json`. This reference census does not close the unchecked claim-to-owner and acceptance review below.
- Current missing-reference disposition: the four checked `artifacts/db-analysis-report.md` / `artifacts/stack-research-report.md` claims have no named artifacts at those paths; treat their checked state as historical until receipts or reviewed replacements are bound. The two `.opencode/recommendations*` and two `rg_*.txt` paths belong to open optional/migration work. The checked `scripts/ingest/load-ace-packet.mjs` path is absent; newer `packages/parent-atlas` cache hydration and SvelteKit ACE cache admission modules exist, but equivalence to the claimed Valkey → disk → rerank fallback is not proven. Do not infer replacement equivalence or close the outstanding owner/evidence mapping task.
- [x] Reconcile all seven missing literal paths using current ownership, output paths, ignore/tracked state, and source-context evidence. Dispositions: two report artifacts `MISSING` (checked claims remain historical); two flat recommendation paths map to the existing nested generated owner as `RESOLVED_GENERATED` while optional flat aliases stay open; two `rg_*.txt` inputs are `MISSING` generated evidence with no producer proven; the old ACE loader remains `AMBIGUOUS` because current cache hydration/admission owners do not prove its Valkey → disk → rerank contract. Record in `docs/reports/master-feature-phase-gates-review-20261016.md`.
- [x] Classify the 66 unique directory/symbolic references (88 claim occurrences) from their exact checklist contexts. All are slash-terminated, non-literal path fragments, not exact file references; route/subsystem hints require claim-level owner/contract review, and prose/range fragments are not missing implementations. No task checkbox or production gate is promoted by this classification.
- [ ] Map every claim to its owning acceptance ledger and current implementation/test/live/provenance/golden/admission evidence. File presence, a checked box or a path hint remains insufficient. Missing references may be moved/renamed artifacts, not absent capability. No capability or production gate was closed by this inspection.
- No DB writes, source-revision writes, model load, service restart, Graphify
  refresh, production build, Svelte check or archive operation was performed.

## Next steps — TOC check drift and disk-bounded verification (2026-10-11)

Evidence: `node scripts/atlas/build-master-toc.mjs` is deterministic for fixed inputs (two runs into scratch produced identical `MASTER-TOC.md` bytes only when no input changed). Between two runs, three `openspec/changes/*/tasks.md` files were modified by concurrent writers, which changed the registry checksum. `--check` therefore fails on input drift, not generator logic. A clean HEAD export previously passed build-then-check.

- [ ] **DOC-GOV-TOC-CHECK-01** Make `--check` report `INPUT_DRIFT` (inputs hashed before and after the read pass changed) separately from `OUTPUT_MISMATCH` (inputs stable, bytes differ). Acceptance: a deliberate edit during the run yields `INPUT_DRIFT`; a quiescent tree yields `MASTER_TOC_CHECK_OK`.

### Bounded source-read replay follow-up (2026-10-13)

- [x] Reuse one shared 16 MiB source bound in both Master TOC generators. The V1 crash on a 590 MB report is fixed; `scripts/atlas/document-governance-source-bounds-v1.mjs` filters by file size before content reads, and its temporary-file regression test passes 1/1.
- [x] Run `npm run atlas:docs:toc:replay-smoke`: PASS. Two rebuilds produced byte-identical registry, Master TOC, and architecture TOC outputs: registry `604566764b161c7b894936833cabb8a9a9ec3bef2bd372cebf2a218ef806f4a0`; Master TOC `a1186ac2b39ca9090da63ef98dda00c64c41f143c1a73e1f7806d331ed989c7d`; architecture TOC `0e90d821d1fc48b05b9ea1dd72be509377f73ee3d9f1c1662420f4033bb639e4`. Each build indexed 7,271 bounded records and reported 102 skipped sources above 16 MiB. Skipping affects navigation only; source artifacts remain untouched.
- [ ] Keep `DOC-GOV-TOC-CHECK-01` open: distinguish input drift from output mismatch during `--check`; deterministic replay does not prove a concurrent-input-drift diagnostic.
- [ ] **DOC-GOV-TOC-VERIFY-01** Verify without copying directories: run the build with output redirected to scratch (preload that rewrites the three output paths), then `cmp` against the repo files. Record the result in a receipt. Do not `robocopy` or junction the repo into scratch.
- [ ] **DOC-GOV-TOC-SNAPSHOT-01** Optional: pin the generator's inputs to a git revision (`git ls-files` + `git show`) when a deterministic receipt is required, instead of reading the live working tree. Defer until DOC-GOV-TOC-CHECK-01 shows whether drift is the only cause.
- [ ] **DOC-GOV-TOC-CLAUDE-SYNC-01** Keep the "Revision definitions" table in `scripts/atlas/build-master-toc.mjs` identical in wording to the `sourceRevision and workspaceRevision` sections in `codex.md` and `CLAUDE.md`. Add a check so future edits to either side are caught.
- [ ] **DOC-GOV-DISK-GUARD-01** Before any build that writes the 9.9 MB registry, check free space on the repo drive and refuse below a set threshold. Disk exhaustion at 0.1 GB free was the reason the earlier reproduction copy never completed.

## Doc-knowledge consolidation P0-P2 follow-ups (2026-12-10)

Derived from the committed reports; status here is open work, not proof. Reports: `docs/reports/document-use-need-overlay-v1.md` (P0), `docs/reports/eg2-legacy-doc-reconciliation-v1.md` (P1), `docs/reports/runtime-ownership-gap-proposals-v1.md` (P2), `docs/reports/eg2-qdrant-projection-parity-20261210.json`.

Done this session (commits 19d6359e801..d7d600375f2):
- [x] **DOC-KC-P0** Use/need + 23-stage overlay, 5/5 tests (`ed3d18898b5`).
- [x] **DOC-KC-P1** 25 EG1-era docs: 184 items mapped to 7 statuses, 0 unclassified (`5e5172a3328`).
- [x] **DOC-KC-EG2-PARITY** EG2 Postgres -> Qdrant `atlas_codebase_eg2_mrl_v1`: 135,287/135,287 rows matched by chunk_id, revision and hashes; vector sample min cosine 0.99999999 (`583e546f209`).
- [x] **DOC-KC-REGISTRY-CONSTRAINTS** `atlas_representations` constraints + immutability trigger: 11/11 cases in a ROLLBACK-only rehearsal (`c9c3d187da0`).
- [x] **DOC-KC-Q8-REGISTRY** `embeddinggemma2-q8-challenger` registered 2026-12-11 03:48 UTC with operator approval (rows 9 -> 10, CANDIDATE/UNVERIFIED, prompt/tokenizer `unknown`). Undo: delete that one row (no FK references yet).

Open, owned elsewhere (do not duplicate):
- [ ] **DOC-KC-EG2-RECALL** Cutover gate 3 (tie-aware recall@10 >= 0.984) and gate 5 (canonical column migration/alias). Owner: `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md`. Blocked: EG2 covers 135,287 of 284,905 chunks; filling it needs the operator-owned source-binding admission.
- [ ] **DOC-KC-Q8-PARITY** The q8 challenger rows have no `input_sha256` and an unrecorded prompt template: re-embed a sample with the current recipe and compare to the RTX lane before citing them. Owner: the EG2 change.

Open, P2 operator decisions (registry edits stay operator-only; `audit-runtime-ownership.mjs` must still pass after each):
- [ ] **DOC-KC-P2-REGISTER** Register the 5 proposed owners: recommendations, openai_facade, gan_validation, golden_labels_eval (after P7), couchdb_storage (config resolver, non-authoritative).
- [ ] **DOC-KC-P2-SPLIT-CLUSTERING** (decision pending, 2026-12-10) Split `kmeans_clustering` (owner: cuVS `run_cuvs_soft_kmeans`, one executor, cluster ID) from `som_routing` (2-D grid cell, experimental routing only, 20+ `som_*` writer scripts with no owner). Why: one combined entry either makes cuVS appear to own the SOM writers or keeps KMeans blocked behind SOM. After the split, register KMeans; SOM stays UNRESOLVED with its writer list.
  - Constraint: `CLASSIFICATION-GATE-01` (nlp-sidecar `tasks.md`) still gates KMeans/KNN/top-k fan-out. Cluster only classified, revision-qualified rows; never run KMeans or SOM fan-out on unreviewed labels.
- [ ] **DOC-KC-DOMAIN-VOCAB** (decision pending, 2026-12-10) Choose one domain vocabulary. Three disagree: 39 packet labels, 9 code labels, 13+4 DB ontology (`atlas_domain_ontology`). Recommended: the 13-group DB ontology (the review sheet already uses it), with the other two mapped onto it by reviewed exact crosswalk, no aliases.
- [ ] **DOC-KC-DOMAIN-GOLD** (human labelling) Fill `docs/reports/domain-review-sheet-v1.html` for the 49 revision-qualified rows first; report Tier A (revision-qualified) separately. Trust floor 200 rows / 30 per class is unreachable from the 142-row draft (machine-learning, compiler, error-handling have 0); more candidates need CURRENT_SOURCE_AUTHORITY_PROVEN. Classifier output (TRACE `domain.classify`, GPU XGBoost 2026-10-18) has no measured accuracy until this lands.
- [ ] **DOC-KC-P2-TOOL-SEARCH-ROUTE** Decide whether `routes/api/tools/search` (imports the challenger-only `hmm-tool-selector`) is demo-only or must route through `scripts/atlas/runtime-mcp-tool-selector.mjs`.
- [ ] **DOC-KC-P2-MATERIALIZERS** Two dormant capabilities sharing the export name `materializePacket` (mirror projection vs truth flow). No owner until a caller is admitted; consider renaming one export.
- [ ] **DOC-KC-P2-ENCYCLOPEDIA-RENAME** Rename `assembleACEContext` in `wiki/encyclopedia.ts` (one caller: `routes/api/wiki/encyclopedia`) so it no longer shadows the canonical assembler's name.
- [ ] **DOC-KC-P2-COUCHDB-BYPASS** Corrected 2026-12-10: 10 files open their own CouchDB connection, not ~16 (the earlier count included mention-only files and `LLMS.md` cards). Owner: `resolveCouchDbConfigV1`. Clients on it (not duplicates): `services/couchdb-client.ts` (20 importers), `wiki/wiki-couchdb-client.ts` (1).
  - A. Duplicate copies of the owner logic (migrate first): `agents/regen/writers/couchdb-writer.ts`, `api/admin/atlas/couchdb-rollback`, `api/admin/atlas/couchdb-synthesize`, `queue/rabbitmq-manager-fixed.ts` (2 sites), `graph/couchdb-pagerank.ts` (older rule: credentials from URL userinfo, ignores `COUCHDB_USER`/`COUCHDB_PASSWORD`).
  - B. No credentials sent (verify live before changing; errors mostly swallowed): `cartridge/glyph-tile-engine.ts`, `observability/mapreduce-matrix-analysis.ts`, `api/cases/[id]/similar`, `api/error-brain/search`.
  - C. Reads `process.env.COUCHDB_URL` with its own `localhost:5984` default: `api/codebase-index/couchdb-pagerank`.
  - Not bypassers: `api/health`, `config/service-urls.ts` (report URL only).
  - Dead: `getCouchDbUrl()` in `lib/config/env.server.ts`, 0 callers, default URL embeds `admin:password` (archive).
  - Setting mismatch: `env.server.ts` accepts `COUCHDB_PASS` or `COUCHDB_PASSWORD` and defaults user `admin`; the owner reads only `COUCHDB_PASSWORD` and has no default. Align before migrating.
- [x] **DOC-KC-P2-INDEXING** Analyzed 2026-12-10 (PROPOSAL_ONLY, registry unchanged) from the existing 2026-10-03 writer audit (18 writers, `OWNER_NOT_PROVEN`, pre-EG2). Proposed owner: `build-eg2-index-batch-v1.mts`, the only grant-guarded writer of `codebase_chunk_eg2_embeddings`. EG1 `content_embedding_768` (2 writers) and legacy `content_embedding` (4) stay frozen. `atlas_packets.embedding` has 11 unguarded writers but is a legacy column: classify them COMPATIBILITY/DEAD in one sweep. `sveltekit-frontend/scripts/mirror-qdrant-to-postgres.ts` writes Postgres from Qdrant, has no dry-run/apply flag and no invoker: DEAD, archive candidate (needs your OK), never run. Registering the owner is part of DOC-KC-P2-REGISTER.
- [x] **DOC-KC-P2-QLORA** Analyzed 2026-12-10: no risk. The 2026-12-07 change (`0ed0713fafc`) closed `routes/api/qlora/generate` (always 409, no DB read) and `api/admin/qlora` POST (503). `api/analytics/qlora-dataset` allows dry-runs only; durable writes, background distillation and JSONL export return 409 `QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED` (spec 2/2 pass). The gate is a hard-coded `return false`, duplicated in that route and `rabbitmq-manager-fixed.ts`. Stays UNRESOLVED by design: no trainer owner until a training-artifact registry and one immutable validation-receipt reader (which replaces both copies) are approved.

Next phases (plan in the claude-mem list `doc-knowledge-consolidation`):
- [ ] **DOC-KC-P3..P5** Multi-pass doc classification, feature tree/task graph, numerical matrices (quantization challengers such as Hadamard rotation / Lloyd-Max levels stay P5 challengers).
- [ ] **DOC-KC-P6..P8** Retrieval integration, golden-label workbench fixes (queue floor 15 vs 30 per class; remove synthetic key fallback), read-only QLoRA lineage census.
- [ ] **DOC-KC-P9..P12** Adaptive learning, GAN cases, family-by-family consolidation (AST -> search -> ranking), end-to-end acceptance.

## Workstation retrieval closure: verified facts and handoff (2026-12-10)

Read-only checks this session. Owners: `parent-atlas-ml-graph-retrieval-convergence`, `parent-atlas-eg2-mrl-symbol-reranker-pipeline` (both `tasks.md` have another session's uncommitted edits, so this handoff lives here).

- [x] **WS-ENV-01 Workstation database identity (operator-confirmed):** host `5434` -> container `legal-ai-postgres` (`pgvector-pgsearch:pg18-local`, Compose project `deeds-web-app`), PostgreSQL 18.4, data dir `/var/lib/postgresql/18/docker`, database `legal_ai_db` (17 GB). `legal_ai_db` on 5434 IS the Workstation evidence. The native Windows `postgres.exe` on `5432` (PID 6048) is not the Workstation; exclude it. Other services: Qdrant v1.20.2 `6333/6334`, Valkey 8.1.1 `6379` (loopback), Neo4j 5 `7687`, Go Retrieval `8100`, TRACE node `8788`, all in project `deeds-web-app`.
- [x] **WS-ENV-02 ParadeDB BM25 present:** extension `pg_search` 0.25.1 installed; index `idx_codebase_chunk_pgsearch_bm25` exists. Status: installed, unpromoted challenger (no relevance labels). Native FTS remains the declared lexical owner; `Bm25Lane` in `search-lanes.ts` is pg_trgm, not BM25.
- [x] **WS-ENV-03 No TurboVec Postgres extension:** `pg_available_extensions` has no `turbovec`/`pg_turbovec`, `vectorscale` or DiskANN extension. TurboVec is the separate `:8791` service: `indexed 274,428`, 128-d 4-bit MRL, `source: postgres`, collection label `codebase_chunks_768_v2`, representation `embeddinggemma_mrl128_*`. It is built from **EG1** `content_embedding_768`, not EG2, so it is not aligned with any EG2 cohort until rebuilt from EG2 vectors. `pg_turbovec` in the closure plan is a not-installed challenger.
- [ ] **WS-HANDOFF-01 Phase 1 vertical slice:** lexical-only external-doc caller (852 docs, EG1 vectors untouched) through SearchRuntime -> CandidateOrdinalMapV1 -> ACE -> Prefill DAG -> `:8090` -> TRACE. Label lexical-only.
- [ ] **WS-HANDOFF-02 Phase 3 EG2 canary prerequisites:** explicit Workstation corpus profile + receipt policy; 100-row admitted cohort (blocked: source admission, Phase 20 `source_revision` deferral vs EG2 admission); GPU lease grant/launcher parity (fix in another session's uncommitted `scripts/lib/llama-8090-vram-guards.ps1`; gap: grant check keyed to owner name `eg2-trt-rtx-18094`, launcher check applies to every owner; key it on the EG2-exclusive workload and test busy/unknown/expired/active).
- [ ] **WS-HANDOFF-03 TurboVec EG2 alignment:** rebuild a TurboVec slot from EG2 vectors (separate representation id) before any ordinal-alignment check; do not reuse the EG1 slot.
- [ ] **WS-HANDOFF-04 Verified earlier today:** TOPK CPU failover fix `d7de9f28201` (suite 10/10, fixture-proven); PacketKeyV2 specs 23/23 (fixture-proven; alias direction/cycles/crosswalk counts not reviewed). P4-P9 not started.

## Feature-grouped retrieval plan: symbols -> hybrid rank -> 4D -> feature_label (2026-12-10, proposal)

Operator goal: BM25 + quantized vector + semantic with a ranking %, a symbol registry built in 3-4 passes, 4D topology coordinates, then all related files kept together under their `feature_label`. Rules that shape it: SearchRuntime is the single fusion owner; quantized and full-precision vectors are executors of ONE semantic lane (one vote); TurboVec is `CHALLENGER_ONLY`; topology/SOM never create identity; join on `source_ref` (+ `source_revision`), never `feature_id` alone; `CLASSIFICATION-GATE-01` still gates KMeans/KNN fan-out.

- [ ] **FG-PASS-1 Symbol registry, extraction:** Tree-sitter/ast-grep (`:8095` `/ast/chunk`, `scripts/atlas/lib/ast-grep-symbol-extraction.mjs`) over admitted sources; reuse `atlas_ast_nodes` (523k rows with `source_revision`). Output per symbol: `source_ref`, `source_revision`, byte span, kind, name. Exact only; unresolved rows get rejection receipts.
- [ ] **FG-PASS-2 Symbol registry, binding:** bind symbols to chunks and packets by exact `source_ref` + span containment + revision. Report bound / ambiguous / stale / unresolved counts. No fuzzy paths, no inferred revisions.
- [ ] **FG-PASS-3 Hybrid ranking with lane %:** two votes through SearchRuntime RRF: (a) lexical = native FTS (owner) with `pg_search` BM25 as shadow challenger; (b) semantic = quantized prefilter (Qdrant turbo16 or TurboVec 128-d 4-bit) -> exact 768 cosine rescore in Postgres. Report, per query, each lane's share of the final top-k as a percentage, plus recall@10 (tie-aware) and MRR. Fixed weights only after reviewed labels exist; until then report the % split, do not tune it. Note: TurboVec is still EG1 (WS-ENV-03); EG2 needs its own slot.
- [ ] **FG-PASS-4 4D coordinates + feature_label grouping:** read `atlas_topology_index` (`x_cosine`, `y_graph`, `z_som`, `w_authority`; 67,189 rows, derived) for the bound symbols' packets. Group files by `feature_label` from `atlas_feature_labels` via exact `source_ref` joins. Topology neighbours are listed as PROPOSED related files only, never merged into a feature without the exact join.
- [ ] **FG-OUT Index result:** one artifact per `feature_label`: member files (exact), proposed neighbours (topology, labelled), symbols, lane % per representative query, revisions and checksums. Scratch or `docs/reports/` with `--output`; no canonical writes.
- Order: FG-PASS-1 -> 2 -> 3 -> 4. Pass 1-2 are CPU and read-only; Pass 3 uses existing services; Pass 4 reads derived tables. Stop at source admission, canonical writes and GPU handoff.

## Session close-out and next starts (2026-12-10)

Commits this session (none pushed): `5e5172a3328` `beb8d0b53de` `583e546f209` `c9c3d187da0` `da48b70cc10` `d686f49f250` `c28274c33bc` `d7d600375f2` `ea23331ec3c` `ca8b418f9f7` `26711c28edc` `d8e6260d644` `bc1711a1b0a` `c96a04b85d4` `b32b5196780`. Only DB write: the approved `embeddinggemma2-q8-challenger` row in `atlas_representations` (undo: delete that one row).

- [ ] **NEXT-01 Fresh session start:** `FG-PASS-1` (symbol registry -> feature-grouped ranking) or `WS-HANDOFF-01` (lexical-only external-document slice). Both are above in this file.
- [ ] **DECIDE-01 `mirror-qdrant-to-postgres.ts`** (`sveltekit-frontend/scripts/`, DEAD, writes Postgres from Qdrant, no dry-run, no invoker). Options: (a) leave as is; (b) add a run guard that exits unless `MIRROR_QDRANT_TO_PG_ALLOW=1` (recommended); (c) archive with manifest + SHA-256. Do not move it into `scripts/atlas/` (reads as active work).
- [ ] **DECIDE-02 P2 registry:** register the 6 proposed owners (recommendations, openai_facade, gan_validation, golden_labels_eval, CouchDB config resolver, EG2 indexing writer); `/api/tools/search` (demo-only vs route through `runtime-mcp-tool-selector.mjs`); the two materializers; rename the duplicate `assembleACEContext` in `wiki/encyclopedia.ts`; CouchDB group A migration.
- [ ] **DECIDE-03 Domain:** `DOC-KC-P2-SPLIT-CLUSTERING`, `DOC-KC-DOMAIN-VOCAB`, `DOC-KC-DOMAIN-GOLD` (human labelling of the 49 revision-qualified rows).
- [ ] **HANDOFF-GPU-01 (other session's files):** the uncommitted EG2 grant check in `scripts/lib/llama-8090-vram-guards.ps1` is keyed to owner `eg2-trt-rtx-18094`; the launcher check applies to every owner. Key it on the EG2-exclusive workload and add busy/unknown/expired/active tests.
