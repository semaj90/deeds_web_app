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
  - So the order is: move verified packets and chunks to the admitted revision, freeze a proposal, rehearse, then apply. Each write, and the rehearsal (a rolled-back write transaction), needs approval
- [ ] 2.1c Plan the packet move to the admitted revision (needs a new snapshot first; writes need approval). Read-only count on 2026-12-24: of 16,151 packets on `sha256:e24bb971…`, 14,786 have the same `source_revision` as today's bound file, 1,156 differ and 209 have no bound file (`.tmp/review/packet-revision-advance-20261224.sql` and `.txt`). Review the `*wave35*rebind*` scripts first; `rehearse-pkt-lineage-refresh-01-v1.mjs` is retired and must not be reused. The same gap keeps `IDENTITY_ALIGNED` and `REVISION_QUALIFIED` at `NOT_PROVEN` (`docs/reports/atlas-canonical-projection-fabric-audit-2026-12-24.json`: 0 packets on the admitted revision)
- [ ] 2.1b Decide whether the 1,201 files with no packet should get packets, and which producer owns that
- [ ] 2.2 Decide what to do with the 232 chunks that use an old 16-character content hash

## 3. Writes (each needs its own approval)

- [ ] 3.1 Review a writer that takes this plan's ID list, reads FP32, writes both collections, and reads every point back
- [ ] 3.2 Decide whether the 34,360 metadata-only points may be labelled FP32, or need their vectors uploaded again
- [ ] 3.3 Add the planned points to both turbo8 collections
- [ ] 3.4 Move existing points and both mappings to one workspace revision, then check with a signed-in Go search
