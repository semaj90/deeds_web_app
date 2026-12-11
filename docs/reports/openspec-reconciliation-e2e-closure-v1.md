# OpenSpec reconciliation: Parent Atlas end-to-end closure (read-only pass)

Date: 2026-12-10 · Scope: read-only discovery and non-destructive checks · `writesPerformed: false` · `canonicalAuthority: false`

Status vocabulary: IMPLEMENTED · UNIT_TESTED · INTEGRATED · LIVE_VERIFIED · BLOCKED · PRODUCTION_QUALIFIED. Nothing here is PRODUCTION_QUALIFIED.

## 1. Live state (read-only queries, `legal_ai_db`, `default_transaction_read_only=on`)

| Item | Live value | Status |
|---|---|---|
| EG2 rows, `semantic_768_eg2_trt_rtx_v1` | 135,287 | LIVE_VERIFIED (count only) |
| EG2 rows, `embeddinggemma2-q8-challenger` | 1,000 | LIVE_VERIFIED (count only) |
| EG2 total | 136,287 (matches brief item 3) | LIVE_VERIFIED |
| EG2 digest or qualification per row | not checked in this pass | BLOCKED (needs reconciliation query) |
| `atlas_ast_nodes` total | 523,271 | LIVE_VERIFIED |
| `atlas_ast_nodes` with repo UUID `01a13137-1378-7df9-9968-53738dbf0e48` | 523,271 | LIVE_VERIFIED |
| `atlas_ast_nodes` with nil UUID | 0 | LIVE_VERIFIED |
| `atlas_workspace_source_bindings` | 596,823 rows across several workspace revisions | LIVE_VERIFIED (count only) |
| Admitted receipt `12caff55…` bindings | not re-counted here; 0 at last check (2026-12-09) | UNVERIFIED |
| `codebase_chunk_index` total | 284,905 | LIVE_VERIFIED |
| `codebase_chunk_index` with `content_embedding_768` | 274,428 | LIVE_VERIFIED |
| `codebase_chunk_index` `repo_id` NULL / nil / real | 245,936 / 38,969 / 0 | LIVE_VERIFIED · **BLOCKED** (batched rehearsal not run) |
| Topology Pass 1 columns on `atlas_topology_index` | 6 of 6 present | LIVE_VERIFIED |

Note: the `repo_id` fix on `atlas_ast_nodes` (brief item 4) is already applied, so the scoped migration request in item 4 is already satisfied. The chunk table still needs the same fix (see section 3).

## 2. Existing owners (reuse, do not duplicate)

| Capability | Owner | Status |
|---|---|---|
| EvidenceCard | `packages/semantic-contracts/src/openspec-evidence-fabric-v1.ts` (`atlas.evidence-card.v1`) | IMPLEMENTED · UNIT_TESTED |
| TaskCard projection | `scripts/atlas/lib/openspec-task-card-v1.mjs` (`atlas.openspec-task-card.v1`) | IMPLEMENTED · UNIT_TESTED (read-only review this pass) |
| Task-card selector | `selectOpenSpecTaskCardsV1` in `scripts/atlas/lib/openspec-report-manifest-v1.mjs` | IMPLEMENTED |
| Task-card ranker | `rankSelectedOpenSpecTaskCardsV1` in `scripts/atlas/rank-open-tasks-v1.mjs` | IMPLEMENTED · returns neutral order only (no rank features) |
| AST identity and repo scoping | `atlas_ast_nodes` (native parser, :8095) | LIVE_VERIFIED |
| EG2 write authority | `scripts/atlas/build-eg2-index-batch-v1.mts` (`assertCanonicalWriteAuthorized`) | UNIT_TESTED (apply-gate 6/6, eg2-write-authority 32/32 in prior run) |
| Source bindings producer | `scripts/atlas/apply-current-execution-workspace-bindings-v1.mjs` | BLOCKED (no COMPLETED Graphify execution for the admitted receipt) |
| Topology Pass 1 schema | `drizzle/manual/20261209_topology_index_pass1_additive.sql` | LIVE_VERIFIED (applied) |
| Go retrieval health | `scripts/lib/go-retrieval-health-capability-v1.mjs` | UNIT_TESTED |

## 3. Missing joins and receipts

| # | Gap | Evidence | Next owner action |
|---|---|---|---|
| G1 | Chunk `repo_id` NULL/nil on 284,905 rows | live query | Batched rollback rehearsal, then explicit approval |
| G2 | EG2 rows not reconciled by source identity, qualification, or digest | count only | Read-only reconciliation query per representation |
| G3 | Source binding for admitted receipt `12caff55` | 0 at last check | Needs COMPLETED Graphify execution; admission receipt; operator decision |
| G4 | Symbol versions bound to packets | 285 of 32,897 (from prior notes, not re-counted) | Join by `packet_key` + `source_ref` + `source_revision` only |
| G5 | Task card fields missing: `proofLevel`, `writeRisk`, `mutationClass`, `gateState`, `fanoutCount`, `criticalPathRank`, `artifactOutputs`, `owner`, `canonicalOwner`, `summary`, domain/concept hints | `openspec-task-card-v1.mjs` output fields | WB-CARD-01 extension (plan item, not built) |
| G6 | Task `readSet`/`writeSet` | declared on ~4 tasks | Human declaration or classified inference |
| G7 | Ranker features for TaskCards | ranker reports `NO_REVISION_BOUND_TASKCARD_RANK_FEATURES` | Blocked on G5/G6 |
| G8 | Qdrant Turbo8, TurboVec, BM25 projection reconciliation | not checked in this pass | Read-only projection parity query |
| G9 | Worker `:18094` (EG2 RTX) and GPU lease | not probed in this pass; last notes: down | Human-operated start under existing lease mechanism |
| G10 | `:8090` llama-server identity | not probed in this pass | `GET :8090/props` read-only |

## 4. Failing or unverified tests

| Test | Result | Source |
|---|---|---|
| `scripts/lib/go-retrieval-health-capability-v1.test.mjs`, `js-trim-conformance-v1.test.mjs`, `symbol-domain-fixture-corpus-v1.test.mjs`, `build-eg2-index-batch-v1.apply-gate.test.mjs` | 21 of 21 pass | run earlier in this session (not re-run for this report) |
| Python sidecar tests, Go build, `npm run check` | not run in this pass | UNVERIFIED |

## 5. Security item (brief item 1)

Not examined here. No credential was printed, read or committed in this pass. Any rotation or cleanup is outward-facing and needs explicit operator direction before action.

## 6. Remaining acceptance tasks

| Task | Blocked on |
|---|---|
| Reconcile all 136,287 EG2 rows (G2) | read-only query; no operator approval needed |
| Chunk `repo_id` fix (G1) | batched rehearsal, then approval |
| Source bindings for admitted receipt (G3) | Graphify execution + admission + operator decision |
| 100-row EG2 canary on RTX worker | G3, G9, write grant, GPU lease |
| Projection reconciliation (G8) | read-only query |
| Golden source-to-agent trace | all of the above |
| WB-CARD-01 extension (G5–G7) | plan decision: extend EvidenceCard fabric (recommended) |

## 7. Operator decisions needed

1. Security item (brief item 1): direction needed before anything is touched.
2. Chunk `repo_id` rehearsal: approve a batched rollback rehearsal on `codebase_chunk_index`.
3. Admitted receipt `12caff55`: approve producing a Graphify execution, or choose another admitted workspace.
4. EG2 canary: approve a grant and a GPU lease after items 2 and 3.
5. TaskCard: extend the EvidenceCard fabric (recommended) or define a separate card type.
