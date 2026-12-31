## 1. Read-only plan

- [x] 1.1 Add planning rules and tests (22/22, `node --test scripts/atlas/lib/eg2-turbo8-vector-reuse-plan-v1.test.mjs`)
- [x] 1.2 Add the planner and run it on live data (`.tmp/review/eg2-turbo8-vector-reuse-plan-20261224-v2.json`; 18,918 planned, `writesPerformed: false`)
- [x] 1.3 Count the 42,127 points without a `workspace_id` separately (34,360 could take new metadata only)

## 2. Make the points returnable

- [x] 2.1 Find why 18,005 of the 18,918 planned chunks have no matching packet lineage (2026-12-24, read-only SQL; query and output: `.tmp/review/eg2-turbo8-lineage-funnel-20261224.sql` and `.txt`). None has an `atlas_packet_chunk_lineage` row:

  | Chunks | Files | State |
  |---|---|---|
  | 12,279 | 1,167 | No packet for the file; chunk also lacks `workspace_revision` and `lineage_binding_checksum` |
  | 5,592 | 574 | File has a packet at the same `source_revision`; only the lineage link and the two chunk fields are missing |
  | 75 | 34 | Chunk has both fields; no packet for the file |
  | 59 | 4 | Packet exists only at another `source_revision` |

- [ ] 2.1a Dry-run lineage links for the 5,592 chunks. Review `scripts/atlas/register-orphaned-chunks.mjs` and `scripts/atlas/apply-pkt-lineage-09-historical-promotion-v1.mjs` first; do not add a second lineage writer. Findings so far (2026-12-24, read-only):
  - All 5,592 map to exactly one packet per file at the same `source_revision`: 4,001 chunks in 468 packets with no members yet, 1,591 chunks in 106 packets that already have other members (`.tmp/review/eg2-turbo8-lineage-evidence-20261224.sql` and `.txt`)
  - `scripts/atlas/freeze-pkt-lineage-09-proposal-v1.mjs` stopped with `DETERMINISM CHECK FAILED`: live data no longer matches its September baseline. No proposal was written
  - Do not refresh that baseline and apply. The script joins chunks on `relative_path = source_ref`, never compares chunk and packet `source_revision`, and labels every row `PROVEN`
  - Use `scripts/atlas/freeze-pkt-lineage-current-single-chunk-v1.mjs` (with and without `--multi`) instead: it requires packet, chunk and Graphify file digests to match and skips a whole packet on any mismatch. It considers only packets on the admitted workspace revision that have no members, so the 106 packets with existing members need separate handling
  - Run on 2026-12-24 against `sha256:93181392…`: 0 candidates in both modes (`.tmp/atlas/pkt-lineage-20261224.json`, `.tmp/atlas/pkt-lineage-20261224-multi.json`). No packet is on that revision: 16,151 are on `sha256:e24bb971…` and 45,567 have none
  - Rerun after step A (2026-12-24, read-only, `93181392…`): **4,006 links proposed** for 469 packets (42 single-chunk, 3,964 multi-chunk), 0 skipped. They are the 4,001 expected plus 5 from `proto/active/turbovec.proto`. All 4,006 chunk texts are verbatim in their files. Proposals: `.tmp/atlas/pkt-lineage-202612242347-single.json` and `-multi.json`. Nothing written; the rehearsal and insert need approval. The 1,591 chunks in packets that already have members are still unhandled. Rerun if a new snapshot is admitted
  - So the order is: move verified packets and chunks to the admitted revision, freeze a proposal, rehearse, then apply. Each write, and the rehearsal (a rolled-back write transaction), needs approval
- [x] 2.1c Plan the packet move to the admitted revision (needs a new snapshot first; writes need approval). Read-only count on 2026-12-24: of 16,151 packets on `sha256:e24bb971…`, 14,786 have the same `source_revision` as today's bound file, 1,156 differ and 209 have no bound file (`.tmp/review/packet-revision-advance-20261224.sql` and `.txt`). Review the `*wave35*rebind*` scripts first; `rehearse-pkt-lineage-refresh-01-v1.mjs` is retired and must not be reused. The same gap keeps `IDENTITY_ALIGNED` and `REVISION_QUALIFIED` at `NOT_PROVEN` (`docs/reports/atlas-canonical-projection-fabric-audit-2026-12-24.json`: 0 packets on the admitted revision). Plan done 2026-12-24 (`scripts/atlas/plan-packet-workspace-advance-v1.mjs`, tests 19/19, `.tmp/review/packet-workspace-advance-plan-20261224-v2.json`): 14,446 movable; 340 of the 14,786 blocked by stricter rules (259 stored digest differs, 81 old `ace:packet:` keys)
- [x] 2.1d Step A: move the 1,506 packets with no linked chunks. They include all 468 packets behind the 4,001 chunks in 2.1a. **Needs operator approval, including the rehearsal.** Rerun the plan on the new admitted revision first and regenerate the draft SQL (`.tmp/review/packet-workspace-advance-DRAFT-step-a-20261224.sql`, never run). Copy the pre-image file somewhere durable first **Applied 2026-12-24 with operator approval** after a passing rolled-back rehearsal: 1,506 packets moved to `sha256:93181392…`, and a separate read confirmed exactly those IDs. 14,645 stay on `e24bb971…`. Backup, SQL, log and readback: `docs/reports/archive/2026-12-24-packet-move-step-a/`. To undo, restore the four changed columns from `preimage.ndjson`; no undo script has been written or tested. Not done: Valkey packet keys were not checked or cleared. Next: rerun 2.1a for the 4,001 chunk links
- [ ] 2.1e Step B: 12,726 packets that can only move with 99,962 chunk rows. On hold: `codebase_chunk_index` must not be batch-updated, and Go search needs packet and chunk revisions to match. 214 more packets need review
- [ ] 2.1b Decide whether the 1,201 files with no packet should get packets, and which producer owns that. Evidence 2026-12-24: 1,197 distinct files (four were counted twice), 12,354 chunks, all bound at the admitted revision. Recommended: create them through `admit-packets-current-live-identity-v1.mjs`, for these files only, after adding a file filter and fixing its `content_hash` (it stores the whole-file digest there)
- [ ] 2.2 Decide what to do with the 232 chunks that use an old 16-character content hash. Evidence 2026-12-24: the short hash is a true prefix, but none of the 232 texts is in the file it is bound to (5 files under root `src/`). Recommended: keep them excluded; do not lengthen the hashes. Withdrawing the wrong revision and 180 packet links is a separate repair that needs approval
- [x] 2.3 Check that each chunk's text is in its bound file, since a matching file digest does not prove it (`scripts/atlas/lib/chunk-text-in-file-v1.mjs`, 57/57 tests across both planners). Plan v3, 2026-12-24: **18,315 planned**, 603 refused: 489 differ only in line endings, 111 not in the file, 2 lines not together, 1 edge whitespace. All 5,592 chunks in 2.1a pass. Use `.tmp/review/eg2-turbo8-vector-reuse-plan-20261224-v3.json`, not v2, and rerun it before any write
- [x] 2.3a Accept the 489 line-ending-only chunks as normalized matches, never as exact (operator decision 2026-12-24; done: plan v4 has 18,803 chunks, 18,315 exact plus 488 normalized; 115 refused, including 1 of the 489. Plan: `.tmp/review/eg2-turbo8-vector-reuse-plan-20261224-v4.json`. The Qdrant payload doesn't mark the 488, so a writer must read `.normalized-text.ndjson`. `qualifyNormalizedLineEndingSpanV1` already covers this case)
- [x] 2.3b Run the same check on points already in Qdrant that have a `workspace_id`, and on existing `PROVEN` packet links. Done, read-only: 517 of 127,927 `PROVEN` links have text that isn't in the bound file (111 files); 18,850 couldn't be checked. Of 93,160 Qdrant points, 0 are wrong and 111 couldn't be checked. Report: `.tmp/review/chunk-text-in-file-audit-20261224-v1.json`
- [ ] 2.3c Decide how to correct the 517 wrong links. Relabelling is a PostgreSQL write and needs approval

## 3. Writes (each needs its own approval)

- [ ] 3.1 Review a writer that takes this plan's ID list, reads FP32, writes both collections, and reads every point back
- [ ] 3.2 Decide whether the 34,353 metadata-only points (34,360 before the text check) may be labelled FP32, or need their vectors uploaded again
- [ ] 3.3 Add the planned points to both turbo8 collections
- [ ] 3.4 Move existing points and both mappings to one workspace revision, then check with a signed-in Go search

## Blocker: `:8100` switch to the `b2f3f976` collection pair (2026-12-30)

- [ ] **BLOCKED** (waiting on source_revision deferral, or an explicit lift of it). `:8100` stays on the old pair.
  - Switch attempted 3 times, rolled back each time; old-pair search returns 200.
  - Cause: results fail `EG2_TURBO8_CANONICAL_LINEAGE_UNQUALIFIED:NO_PROVEN_LINEAGE`. Read-only trace of one query, top 200: new pair 0 pass (12 proven lineage, 0 packets at the chunk's workspace revision); old pair 9 pass.
  - Chunks bound at `b2f3f976` (234,437): 10,440 match a packet; 103,577 (11,093 files) have no packet; 120,325 (14,687 files) have a packet at another revision (`packet_key` is unique, derived from `source_ref`); 95 lack a workspace revision.
  - Ready already (not the blocker): Qdrant `projection_revision` and 15 payload indexes on both new collections, registry rows.
  - Do not loosen the Go lineage check.

## Handoff 2026-12-30: b2f3f976 lineage gate (read-only findings; no database writes)

Gate: `canonicalChunkLineageSQLByID` (`services/go-retrieval-service/main.go`), via `atlas_packet_chunk_lineage`, not `metadata->>'packet_key'`. `:8100` stays on the old collection pair.

Census of 223,539 chunks: 128,610 no lineage row; 94,869 packet at `e24bb971...`; 58 packet with NULL source/workspace revision; 2 pass.

- [x] LINEAGE-B2F3-01 Checksum recipe recovered and reproduced on the passing packets (`scripts/atlas/lib/workspace-source-binding-reconciliation-v1.mjs:54`; includes workspace revision).
- [x] LINEAGE-B2F3-02 Read-only rebind plan (`.tmp/review/packet-advance-plan-b2f3-v1.json`): 14,392 MOVABLE packets.
- [x] LINEAGE-B2F3-03 SQL simulation of the gate with target values (`.tmp/review/packet-advance-gate-replay-b2f3-v1.json`): +90,435 chunks would pass (90,437 = 40.5%). SIMULATION_ONLY; Go service not run.
- [ ] LINEAGE-B2F3-04 Before any apply: keep packet and chunk coupled. Planner reports 10,103 chunks coupled at older revisions; only 271 ALL_MEMBERS packets (9,195 chunks) move together; 908 others would unpair and could break current `:8100` search.
- [ ] LINEAGE-B2F3-05 Produce packets/lineage for 128,610 chunks: 103,193 no packet; 16,102 older packet, content changed; 5,623 older packet, content same; 3,669 NULL revision; 23 at current revision. Existing proposer `freeze-pkt-lineage-current-single-chunk-v1.mjs`. CAUTION: `apply-pkt-lineage-09-historical-promotion-v1.mjs` COMMITS unless `--rehearse`.
- [ ] LINEAGE-B2F3-06 Give the 58 lineage-linked packets source/workspace revisions.
- [ ] LINEAGE-B2F3-07 Any write above needs operator approval and is deferred until after Phase 20 (source_revision rule).

Other open items:
- [ ] P4-PROVENANCE-01 Verify a person approved the ontology crosswalk mappings (pagerank->graph, bm25->retrieval) before building on the DSPy canary (canary numbers are pasted, not re-run).
- [ ] P4-QRELS-01 Draft 120-query set (60/30/30), labels left for human review. No GEPA compile before review.
- [ ] TASK-TUPLES-01 `scripts/atlas/task-evidence-chain-v1.py` (uncommitted): one task, 47 nodes, 48 PROPOSAL_ONLY tuples in `.tmp/atlas/`; semantic and BM25 overlap 1; 4/47 proven lineage. Not judged for relevance; nouns not POS-tagged; not stored in DB.
