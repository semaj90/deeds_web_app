# Parent Atlas — P0/P1 Authority and Runtime Reconciliation

**Status:** RECONCILIATION_ONLY. No item is DONE. No database writes, migrations, GPU leases, Docker actions or service changes were made.
**Evidence date:** 2026-12-10. Live reads are read-only SELECTs against `legal_ai_db` (PostgreSQL 18.4, container `legal-ai-postgres`).

## 1. Identity (P0)

| Item | Existing canonical owner | Current evidence | Missing join or contract | Proposed patch target | Acceptance test | Operator approval | Rollback |
|---|---|---|---|---|---|---|---|
| Logical packet identity | `identity/packet-key-v2.ts` (`computePacketKeyV2`, UUIDv5 under `PACKET_AGGREGATE_NAMESPACE_V1`) — self-described as the single canonical key | 0 live rows in `packet:<uuid>` form; not wired into the writer | Writer and resolver use different resolution paths; no owner decision recorded | Evaluate only (no change yet) | Offline fixture: same (repositoryScope, sourceRef, packetKind) → same key across runs; different scope → different key | **Yes** — choose canonical scheme | Keep legacy keys; no rewrite |
| Physical legacy keys | `atlas_packets.packet_key` | 58,362 `packet:<12hex>`; 3,294 `ace:packet:<hex>`; 62 `rpc_method` rows (source_kind = `rpc_method`; per-key uniqueness and prefix not verified) | None for existing rows | None | Count-invariant readback before/after any change | Yes for any mutation | Archive-only |
| Alias table | `atlas_packet_identity_aliases` (`PREFIX_DIVERGENCE_ACE_PACKET`) | 3,294 rows; every alias_key is a `packet:` form and every canonical_packet_key an `ace:packet:` form present in `atlas_packets`; zero overlap | Direction is unproven: the alias resolves the dominant `packet:` form to the divergent `ace:packet:` rows. Reversal is **not** permitted until its resolution semantics are proven | None now | Fixture: resolving both forms returns the same stored row; reversal dry-run shows identical resolved set | Yes | Keep table; reversal would be additive alias rows only |
| First-time minting | Missing. `semantic-packet-writer.ts` resolves a provided key via `resolveCanonicalPacketKey` (throws for unknown keys) and otherwise mints raw hex64 (`packet-key-builder.ts`) when `treeNodeId`+`titleId` are present | No stored hex64 row exists; the structured branch has never committed | Minting and existing-record resolution are merged in one function | Split into `mintCanonicalPacketKey` (insert-only, explicit flag) and `resolveExistingPacketKey` (read-only) | Fixture: unknown key with mint flag → mint; without flag → refuse; known key → resolve, never mint | Yes | Revert the split; no data written |
| Writer integrity | `embedding/semantic-packet-writer.ts` | Upsert is real (`onConflictDoUpdate` on `packetId`) | Conflict target is `packet_id`, not `packet_key` | Document only | Fixture for conflict-on-packet_key path | Yes | n/a |
| 62 unexplained records | — | Sampled: the 62 rows listed are `source_kind = rpc_method` (not all 62 checked) | Not yet classified as defective or valid; cause of the "unexplained" label unknown | Read the 62 rows' writer before deciding | Count query partitions 61,718 = 58,362 + 3,294 + 62 | No | n/a |
| Separate Workstation PostgreSQL identity | Not yet verified | Only `legal_ai_db` was inspected (the operator's current production database) | The brief names a "Workstation" database; its identity is unconfirmed | None | `inet_server_port()`, `current_database()`, `data_directory` fingerprint for each candidate | **Yes** — name the database | n/a |

## 2. Source and extraction

| Item | Owner | Evidence | Gap | Patch target | Test | Approval | Rollback |
|---|---|---|---|---|---|---|---|
| 284,905 chunk rows | `codebase_chunk_index` | Reported 284,905 (earlier census) | Not re-counted in this pass | None | Re-count before and after | No (read-only) | n/a |
| 166,418 prefixed paths | Chunker `index-full-repo-for-search.mjs` (repo-root relative) | Reported | Prefix is the correct form | None | Path-prefix audit | No | n/a |
| 39,118 bare `src/` rows | Older indexing root (unconfirmed) | Reported; root not confirmed | No fixed prefix rule approved; fuzzy matching prohibited | Needs an approved one-line prefix rule | Fixture: rule maps each bare path to exactly one prefixed path, or refuses | **Yes** | Archive the mapping, do not rewrite rows |
| 10,440 span records | `source_span` column | Reported | 274k rows cannot be byte-checked | Re-index, not re-embed | Byte-span readback on a sample | Yes | n/a |
| Extraction owners | Tree-sitter (`tree-sitter` 0.25.1), ts-morph (27.0.2), ast-grep (0.45.3), entity extraction, POS tagging, `code_feature_registry` stage in `analysis/worker.ts` | All present in `package.json` and the worker's stage registry | Join by qualified source identity and normalized byte span is not yet proven | Extend existing owners only | Fixture: one file yields the same span through all three parsers | No | n/a |
| Preserve EG2 vectors | `semantic_768_eg2_trt_rtx_v1` (135,287 rows, reported) | Reported | Preservation requires verified input and representation lineage (guard checks, see `eg2-write-authority-guard-v1.mjs`) | None | Guard reasons census (read-only) | No | Keep rows |

## 3. GPU and Go Retrieval

| Item | Evidence | Finding | Patch target | Approval |
|---|---|---|---|---|
| Lease generation 70 granted while llama-server was `RUNNING_IDLE` | Operator status output (2026-12-09): lease gen 69 `VERIFIED_STOPPED`; `:8090` PID 44708 `RUNNING_IDLE`, 2,554 MiB free | Traced: `scripts/lib/llama-8090-vram-guards.ps1` `Get-LlamaGpuAdmissionStateV1` returns `RUNNING_IDLE` with `admissible = true` when `:8090` is idle, has no active lease, and has enough VRAM (lines 106-113). `manage-llama-8090-vram.ps1` `admit-gpu` grants when `admissible` is true, so an idle llama-server yields a lease the EG2 launcher (`eg2-reembed-batch-v1.mjs` `validateGpuLeaseV1`, expects `VERIFIED_STOPPED`) can never accept. The grant gate and the launch gate disagree. The `Assert-Eg2GpuLeaseAdmissionStateV1` helper was not read. Gen 69 had expired before the status read, so gen 70 was the first grant that found an idle server with no active lease. | Read the grant script only; no edit yet | Operator |
| Launcher admission | `launch-eg2-trt-rtx-worker-v1.ps1` refused with `EG2_GPU_LEASE_ADMISSION_UNVERIFIED` | Correct refusal. Do not bypass | None | — |
| Graceful shutdown | Operator report: `INFERENCE_DRAIN_AND_GRACEFUL_SHUTDOWN_NOT_IMPLEMENTED` | Blocks any safe release of `:8090` VRAM | Future typed tool, separately gated | Yes |
| Go Retrieval Docker health | Container reported unhealthy while `/health` responds; started NOT_READY during the restart | Not investigated; likely the health check depends on postgres/qdrant state at start | Read compose health definition only | Operator for any rebuild |
| Stale image revision | Image built 2026-12-07 08:47 PST; `main.go` modified 09:06 by an outside change | Image does not include that edit | Rebuild | **Yes** (Docker is human-gated) |
| Empty receipt-policy config | `EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED` on EG1 search | Compose pins are empty | Compose config | Yes |

## 4. Taxonomy, ABI and learning

| Item | Evidence | Finding | Action | Approval |
|---|---|---|---|---|
| 96-label taxonomy | Not found in repo | Proposed design, not an artifact. The +32 runtime labels make a proposed 128-label capability registry | Reconcile with `taxonomy-crosswalk-v1.json` and domain owners before registering | Yes |
| 13D feature ABI | `atlas/contracts/gpu-runtime-abi-v1.spec.ts` exists | Not yet verified as the 13D feature ABI; the file is the GPU runtime ABI | Producer-consumer fixture test against the real feature vector | No (fixture only) |
| ACE 4,096-token ceiling | `atlas-adaptive-evidence-contracts-v1.ts` enforces `tokenCount.max(4096)` per canonical evidence item | Enforced at the contract, not at the packet total; the target tokenizer is not yet verified | Verify with the actual Gemma tokenizer and a packet-level ceiling | Yes (tokenizer) |
| HMM/FSM, RRF, Prompt Gym, feature remap | Owners exist (`SearchRuntime` for RRF; agentic contracts for FSM/HMM) | Not run in this pass | CPU fixtures only | No |
| QLoRA and learned-model promotion | Project rules | Blocked until reviewed labels (200 rows, 30 per class) and provenance receipts qualify | None | Blocked |

## 5. Operator decisions required

1. Canonical logical packet key: `packet-key-v2` UUIDv5 or another scheme.
2. Whether a first-time minting path may exist, and under what flag.
3. Name of the separate Workstation database (or confirmation there is none).
4. Approved one-line prefix rule for the 39,118 bare `src/` rows.
5. Folder exclusions: `sveltekit-frontend/memory/` and `scripts/api-cleanup/`.
6. Docker rebuild of `go-retrieval` and any compose receipt-policy values.
7. Stopping `:8090` for the RTX worker, once graceful shutdown exists or the operator stops it.

## 6. Not verified in this pass (explicit)

- Live writer behaviour under a real request.
- The 13D ABI contents and the packet-level token ceiling.
- Lease grant logic for generation 70.
- Any Workstation database identity.
- Go Retrieval health-check definition.

## 7. Rollback principle

Archive before any change; never delete. Legacy physical keys and the alias table stay. Any future mutation requires a pre-image, a rollback transaction rehearsal, and an operator approval recorded in this file.
