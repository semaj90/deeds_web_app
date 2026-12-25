## 1. Operator decisions

- [x] 1.1 Choose the owner rule for `SEMANTIC_OWNER_PROVEN`: C, operator decision 2026-12-24
- [x] 1.2 Choose when `LATENT_FAMILY_PROVEN` is required: B, operator decision 2026-12-24
- [x] 1.3 Choose whether the last three checks move to a promotion gate: B, operator decision 2026-12-24

## 2. Implementation (after section 1)

- [x] 2.1 Check whether the daily steps can keep output unpromoted. **They can't.** `ast-treesitter-facts.mjs` updates `codebase_chunk_index`, `qdrant-tag-mirror.mjs` changes Qdrant payloads, and `sync-atlas-feature-map-from-qdrant.mjs` inserts into `atlas_feature_map`, all in place
- [ ] 2.1a Build an unpromoted state for daily output, with a promote step and readback. Until then, live writes need all 11 checks. Partly done 2026-12-24:
  - `--stage` in the three scripts saves intended changes and pre-images under `.tmp/atlas/daily-staged/<runId>/` and writes nothing live. `scripts/atlas/promote-daily-staged-output-v1.mjs` is the only promoter: dry run by default; apply needs all 11 checks, a fresh audit, `ATLAS_DAILY_PROMOTION_AUTHORIZED=<runId>` and full readback. Tests 24/24 (`npm run graphify:daily:staged:test`), with fake stores; the write SQL has never been executed
  - Open: `atlas:phase8:fanout:apply` and the final refresh steps still write live, so the chain stays behind the 11-check gate
  - Open: the promotion checks read live state, not staged files; stage mode does not check the projection gate; only the AST step is bound to source bytes
  - Open: a full AST promotion is about 206,500 rows in one transaction on a heavily indexed table. Try a limited run first
  - Recovery tests, 39 of 39 pass (fakes only, 2026-12-24): interrupted staging and promotion, replay, stale workspace, wrong representation, separate readback, and no other readers of the staging path
  - Fixed: a run whose later steps never started, a run for another representation, and a scan cut off early (`STAGED_SCAN_INCOMPLETE`) are now refused. A Qdrant or feature-map promotion needs `--representation=<id>`; stage the feature map with `--eg2`, because it reads the EG1 collection by default
  - Still open: the write SQL has never run against PostgreSQL, and a full (unbounded) 3-step run has never been staged. Bounded 3-step EG2 canary (`canary-eg2-20261224-a`, `--limit=25`, `--eg2`) staged all 3 steps and passed dry-run promotion (`DRY_RUN_READY`, `livePersisted: false`, 0 conflicts, `.tmp/atlas/daily-staged/canary-eg2-20261224-a/promotion-20261225T074042702Z.dry-run.receipt.json`)
- [x] 2.1b Trace the rounded Qdrant point IDs. 296 of the 436 long numeric `atlas_packets.qdrant_point_id` values end in `000`, and `qdrant-tag-mirror.mjs` converted IDs with `Number()` and never checked that a point existed, so its `patchedRows` could be overstated (read-only, 2026-12-24). Traced & code-fixed 2026-12-24: all 436 long numeric rows are 19-digit u64 IDs in `codebase_chunks_768` rounded by IEEE-754 `res.json()`/`JSON.parse()` in Node scroll backfillers (`backfill-qdrant-point-ids.mjs`, `backfill-packet-qdrant-pid-exact-v1.mjs`, `backfill-packets-to-qdrant.mjs`). Fixed `qdrant-tag-mirror.mjs` to use `createQdrantPayloadClientV1` + point-existence verification (`skippedPointMissing`, `qdrant-tag-mirror.test.mjs` 2/2) and hardened `backfill-qdrant-point-ids.mjs` + `backfill-packet-qdrant-pid-exact-v1.mjs` to preserve 16+ digit `id` and `next_page_offset` as strings. Repairing the 436 existing EG1 DB rows stays separate behind explicit DB write approval
- [x] 2.2 Define the evidence receipt and `PASS` rule for each of the five checks (`scripts/atlas/lib/projection-gate-evidence-v1.mjs`, read-only loader `projection-gate-live-evidence-v1.mjs`; receipts go in `docs/reports/projection-gate-evidence/`)
- [x] 2.3 Implement both gates with tests for missing, stale and wrong-revision evidence. 90 of 90 pass across the six gate, evidence and staging test files (2026-12-24)
- [x] 2.4 Re-run the audit and keep the old and new results side by side: `.tmp/review/projection-gates-20261224/` and `projection-gates-20261224-after/`. All 11 verdicts and both gate results are the same, because no receipt exists yet
- [ ] 2.5 Build a producer for each receipt. EG2 owner producer done (`scripts/atlas/produce-semantic-owner-evidence-v1.mjs`): a print-only live run would pass, covering 146,572 of 241,590 cohort chunks (60.67%). Run `--write` only after the new snapshot is admitted and 2.5a is settled. The other four producers don't exist, and the loader's Qdrant and Valkey reads are untested live
- [x] 2.5a EG2 rows and registry name the same model (2026-12-24). `f77a4fd3…` is the compiled engine file; `ca64164a…` is a digest over five files including that engine, and the registry already stores it in `upstream_revision`. All five files on disk match (`.tmp/review/eg2-coverage-gap-20261224/model-artifact-identity.json`). This doesn't prove which engine made each vector
- [x] 2.5b Make the EG2 owner check require `upstream_revision` to equal the rows' `model_revision`, and report the 919 qualified rows that today's writer guard would refuse. Done 2026-12-24: EG2 fails with `REGISTRY_MODEL_REVISION_MISMATCH` when they differ or one is missing; the 919 are printed as `writerGuard` and do not affect the verdict. No receipt written. Embedding plan: `.tmp/review/eg2-coverage-gap-20261224/EMBEDDING-PLAN.md`
- [x] 2.5c Explain the 95,018 EG2 gap: 83,993 chunks need embedding, 9,776 have text not verbatim in the file (9,609 are JSON), 899 are refused by the writer guard, 209 are over 512 tokens, 103 changed on disk, 22 can reuse a vector and 16 are empty. Owner and coverage are now reported separately; 11 of 11 tests pass
- [x] 2.6 Judge live writes per representation (operator decision 2026-12-24). Opt-in: `require-canonical-projection-admission-v1.mjs --representation=<id> [--lanes=…]`. Callers that declare none, including the daily chain and the staged promoter, still need all 11 checks. 113 of 113 tests pass


## 3. Related blockers

- [ ] 3.1 Move verified packets to the admitted revision (`parent-atlas-eg2-turbo8-projection-reuse`, task 2.1c)

## HANDOFF 2026-12-24, evening (start here; the older handoff below is history)

Nothing is committed. Database changes this session, both approved: 9 `EVID-GAP` kanban tickets, and 1,506 packets moved (turbo8 task 2.1d).

**Approved, not started: 100-row EG2 test (operator, 2026-12-24)**
- Allowed: save one `EG2_CANONICAL_EMBEDDING_WRITE` grant for this workspace and the three files in the plan; start the RTX worker on `:18094` with a GPU lease; rehearse with rollback; then, only if the rehearsal passes, insert at most 100 rows into `codebase_chunk_eg2_embeddings`
- Not allowed under this approval: more rows, another manifest, deleting rows, other tables, Qdrant, or the rest of the 83,878 chunks
- Plan, command, pre-image and readback: `.tmp/review/eg2-coverage-gap-20261224/EMBEDDING-PLAN.md`; manifest `255f11cf…18f2`. Rerun the pre-image check first; stop if any of the 100 already exists or a source file changed
- Afterwards stop only that worker and run `--verify-gpu-run`. Rows are unaccepted until it says ACCEPTED

**Service state:** the chat model on `:8090` is down, cause unknown. The operator said it isn't needed, so leave it off. About 6.9 GB of GPU memory was free.

**Snapshot:** keep the admitted one (`93181392…`). A new capture (`1a4e0ee6…`) exists and is not admitted, because plans and counts are bound to the current one. Capture again after a commit. Admission writes a local file only; the steps after it write to PostgreSQL.

**Next, in order**
1. The EG2 test above
2. Parsing plan checked: see the corrections above the EVID-GAP tasks in `parent-atlas-graphify-recovery-proof-ladder/tasks.md`. Ask for approval of the one-file, 9-row `atlas_ast_nodes` test: `node scripts/atlas/upsert-eg2-code-ast-declarations-v1.mjs --paths-from=.tmp/review/evidence-gaps-20261224/evid-gap-02-paths.json --snapshot=docs/reports/workspace-source-snapshots/1a4e0ee6ec80d6f7908d0fb41d14ceee3fbc3dd7f1993c0faede7671e6c87b0d.json` (rehearses by default; `--apply` saves)
3. Rerun turbo8 2.1a for the 4,001 chunk links, then ask for approval
4. Recommender: 0 useful answers on unseen tasks, 0 wrong. Third-set tasks 6 and 7 have no answer because `:8090` went down (`.tmp/review/eight-task-trial-20261224/retest3/`). Tests 28/28 and 105 pass
5. Turbo8 2.3c: the 517 wrong `PROVEN` links

**Waiting on the operator**
- May the recommender suggest creating things that don't exist (`--propose-create`, off by default)? Recommended: yes, as proposals
- Which `.okf` ontology file wins on duplicate terms (EVID-GAP-04)? Suggested: taxonomy file for topics, domain-and-language file for the rest
- Change the database and cache passwords in the `atlas:centroids:cache:warm` script in `sveltekit-frontend/package.json`; they are in git history
- Removing the redundant originals (about 2.3 GB); both archives are verified
- Whether to commit. Leave out `.claude/settings.local.json` (credentials) and files over 10 MB, including the 20 MB snapshots
- Still open from before: ACEREC-04 review, the REL-01 names, turbo8 2.1b and 2.2

## HANDOFF 2026-12-24 (operator break, goal paused)

**Done**
- Two-gate code and tests: 52 of 52 pass across the six related test files. `overall_verdict` and the daily gate still require all 11 checks, so ordinary daily runs are still blocked.
- Graphify alignment check fixed. Execution `01a2aa2d-1cde-7bb2-919e-74a7d06750ee` completed with 34,918 files.
- Redundant files, part 1: 819 files packed and read back, 0 mismatches, 200 restored as a test. Files are in `deeds_labs/archive/2026-12-24-redundant-files/` (local only, not in git). Originals are still in place.

**Check first when resuming**
- Done 2026-12-24: redundant files, part 2 repacked and verified: 7 folders, 106,015 files, 0 mismatches, `ok: true`. The first, interrupted try is in `interrupted-1547/`. Originals are still in place. For reference, it is good only if `snapshots.receipt.json` exists in that folder with `ok: true`. If it is missing, move the partial `snapshots.*` files aside and rerun `py -3.13 deeds_labs/archive/2026-12-24-redundant-files/archive-and-verify.py . snapshots` from the repo root.
- Done 2026-12-24: live audit run with the new `gates` output. Both gates are closed for both representations, 10 of 11 checks below `PASS` (`.tmp/review/projection-gates-20261224/`). To run it without replacing the dated report, set `ATLAS_AUDIT_REPORT_DIR` to an existing folder under `.tmp/review/`.

**Next, in order**
1. Run the live audit (above).
2. Take and admit a new workspace snapshot. Approved 2026-12-24, not started. Ask again before any PostgreSQL change.
3. Move packets to the admitted revision, then links, then Qdrant: `parent-atlas-eg2-turbo8-projection-reuse`, task 2.1c. Each write needs approval.
4. Tasks 2.1a and 2.2 here.

**Waiting on the operator**
- Removing the redundant originals (about 2.3 GB), after both receipts are good
- ACEREC-04: review of 19 cards. ACEREC-05 then needs write approval
- Two REL-01 naming decisions. The 268 ungrounded candidates stay proposal-only

**Not committed**
- Files over 10 MB, including the current `canonical-source-inventory-hygiene-v1.json` and `graphify-source-selection-plan-v1.json`. The copies in git are older than the receipts that refer to them
- `.claude/settings.local.json` (contains credentials), C++ build output, and local changes inside `claude-mem`, `turbovec` and `granite-docling-258M`
