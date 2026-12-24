## 1. Operator decisions

- [x] 1.1 Choose the owner rule for `SEMANTIC_OWNER_PROVEN`: C, operator decision 2026-12-24
- [x] 1.2 Choose when `LATENT_FAMILY_PROVEN` is required: B, operator decision 2026-12-24
- [x] 1.3 Choose whether the last three checks move to a promotion gate: B, operator decision 2026-12-24

## 2. Implementation (after section 1)

- [x] 2.1 Check whether the daily steps can keep output unpromoted. **They can't.** `ast-treesitter-facts.mjs` updates `codebase_chunk_index`, `qdrant-tag-mirror.mjs` changes Qdrant payloads, and `sync-atlas-feature-map-from-qdrant.mjs` inserts into `atlas_feature_map`, all in place
- [ ] 2.1a Build an unpromoted state for daily output, with a promote step and readback. Until then, live writes need all 11 checks
- [ ] 2.2 Define the evidence receipt and `PASS` rule for each of the five checks
- [ ] 2.3 Implement both gates with tests for missing, stale and wrong-revision evidence. Partly done: `evaluateProjectionGatesV1` reports both gates per representation, and missing or wrong-representation evidence is tested. Stale and wrong-revision tests wait for the receipts in 2.2
- [ ] 2.4 Re-run the audit and keep the old and new results side by side

## 3. Related blockers

- [ ] 3.1 Move verified packets to the admitted revision (`parent-atlas-eg2-turbo8-projection-reuse`, task 2.1c)

## HANDOFF 2026-12-24 (operator break, goal paused)

**Done**
- Two-gate code and tests: 52 of 52 pass across the six related test files. `overall_verdict` and the daily gate still require all 11 checks, so ordinary daily runs are still blocked.
- Graphify alignment check fixed. Execution `01a2aa2d-1cde-7bb2-919e-74a7d06750ee` completed with 34,918 files.
- Redundant files, part 1: 819 files packed and read back, 0 mismatches, 200 restored as a test. Files are in `deeds_labs/archive/2026-12-24-redundant-files/` (local only, not in git). Originals are still in place.

**Check first when resuming**
- Redundant files, part 2 (seven snapshot folders) was still packing when this was written. It is good only if `snapshots.receipt.json` exists in that folder with `ok: true`. If it is missing, move the partial `snapshots.*` files aside and rerun `py -3.13 deeds_labs/archive/2026-12-24-redundant-files/archive-and-verify.py . snapshots` from the repo root.
- The live audit has not been run with the new `gates` output. To run it without replacing the dated report, set `ATLAS_AUDIT_REPORT_DIR` to an existing folder under `.tmp/review/`.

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
