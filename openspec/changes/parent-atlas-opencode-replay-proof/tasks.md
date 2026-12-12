# Tasks — OpenCode replay / startup backlog

This backlog is frozen around the current live evidence:

- `valkey-seed-opencode-rules.mjs` was broken by a wrong package script path and is now fixed.
- OpenCode replay/history corruption remains open.
- Phase 3–5 graph sync and bounded Phase 6 simulator are already proven.
- Topology Search `:8101` and TurboVec MCP `:8792` are soft dependencies, not blockers.

## P0 — unblock startup and prove OpenCode replay

- [x] Fix `valkey:seed:rules:embed` path.
  - Proof: `npm run valkey:seed:rules:embed` now resolves `sveltekit-frontend/scripts/atlas/valkey-seed-opencode-rules.mjs` and seeds 3 rules into Valkey.
- [x] Resolve the effective OpenCode binary to `1.18.18`.
  - Proof: `opencode --version` returns `1.18.18`.
- [ ] Reproduce a clean sequential Ornith turn-2 replay.
  - Turn 1: one native tool call succeeds.
  - Turn 2: the replayed assistant history preserves `tool_calls[]`.
  - `role:"tool"` must retain the matching `tool_call_id`.
  - `reasoning_content` must remain present when emitted.
  - No raw `<tool_call>` XML may appear in `function.arguments`.
  - Current live evidence: turn-2 replay preserved `assistant.tool_calls[]` and `tool_call_id`, but reading `ACPToolRegistry.ts` produced a 1.2 MB tool result and exceeded the 65,536-token context budget. That is a context-size failure, not XML leakage.
  - **Root cause found (2026-08-31)**: not `ACPToolRegistry.ts` the *file* — `GET /api/acp/tools`
    (`sveltekit-frontend/src/routes/api/acp/tools/+server.ts`), the ACP tool-listing endpoint,
    always returned the full ~108-tool registry with complete `inputSchema`/`outputSchema`/
    `examples` per tool, unfiltered. That's the 1.2MB payload the turn-1 tool call fetched and
    turn-2 replayed verbatim. The sibling MCP server (`src/mcp/server.ts`) already solved this
    exact shape of problem on 2026-08-31 via `selectMcpToolSubset()` — a query-hint-scoped tool
    selector (MCP-SELECT-03/04/05) that shrinks the advertised tool list when a caller supplies a
    relevance hint, fails open to the full list otherwise.
  - **Fix applied (2026-08-31, doc-accuracy + code pass)**: ported the same pattern to
    `/api/acp/tools` — optional `?queryHint=` query param, reuses
    `scripts/atlas/runtime-mcp-tool-selector.mjs`, fails open (unfiltered full list, existing
    ETag/cache-control behavior) on missing hint, selector-load failure, or empty match set.
    Filtered responses skip ETag/caching (`Cache-Control: no-store`) so a query-scoped subset is
    never mistaken for the stable catalog, mirroring MCP-SELECT-04. Typecheck (`tsgo --noEmit`)
    clean on the modified file. **Not yet done**: re-running the actual turn-2 Ornith replay
    against this fix to confirm it stays under the 65,536-token budget — this is a payload-size
    mitigation, not a proof that the replay now passes end-to-end. Do that re-run before checking
    this box.
- [ ] Prove 10 sequential single-tool turns pass.
  - Keep `parallel_tool_calls=false` during this isolation run.
- [ ] Re-test parallel tool calls only after the sequential replay path is stable.

## P1 — freeze graph proof artifacts

- [ ] Generate `atlas-phase3-6-proof.json`.
- [ ] Generate `atlas-phase3-6-proof.md`.
- [ ] Record the current canonical row count for Phase 3 as the acceptance baseline.
- [ ] Promote Phase 3, Phase 4, and Phase 5 to `PROVEN`.
- [ ] Mark Phase 6 as `PROVEN_BOUNDED`.
- [ ] Persist projection / dedup accounting for Phase 4 and Phase 5.

## P2 — grounded execution lane

- [ ] Prove feature-grounded task materialization.
- [ ] Prove claim + runId propagation through worker routing.
- [ ] Prove worker router dispatch for Codex / Claude Code / OpenCode.
- [ ] Prove `ExecutionReceipt` creation and attempt finalization.
- [ ] Prove protocol-violation handling when a worker exits without a terminal board action.

## P3 — leave soft dependencies soft

- [ ] Keep Topology Search `:8101` as a soft dependency unless a live active lane needs it.
- [ ] Keep TurboVec MCP `:8792` as a soft dependency unless a live active lane needs it.
- [ ] Populate authority / GPU ranking keys only when their lane is activated.

## Acceptance gates

- `VALKEY_SEED_RULES_PATH_FIXED`
- `OPENCODE_11818_RESOLVED`
- `ORNITH_TURN2_REPLAY_PROVEN`
- `SEQ_TOOL_TURNS_10_PASS`
- `PHASE3_PROVEN`
- `PHASE4_PROVEN`
- `PHASE5_PROVEN`
- `PHASE6_PROVEN_BOUNDED`
- `GROUNDED_EXECUTION_LANE_PROVEN`

## Handoff 2026-12-11 (EG2 embedding repoint; batch queue not started)

Status words per CLAUDE.md. Nothing applied to Valkey, Postgres, Qdrant, or any service.

- [x] `valkey:seed:rules:eg2` added; seeder embeds only via EG2 worker `/embed` on `:18094`, fails closed. Guard tests: `sveltekit-frontend/scripts/semantic-valkey/seed-opencode-rules.test.mjs`. Live run NOT_PROVEN (worker unreachable).
- [x] `requestEg2EmbeddingV1` added to `scripts/atlas/lib/embedding-api-client-v1.mjs`; focused EG2 and legacy client tests pass 10/10 together. EG2 receipt validates the pinned RTX model, input/artifact/tokenizer digests, execution provider, instance, and GPU lease. Legacy `requestEmbeddingV1` remains unchanged.
- [ ] `scripts/atlas/build-mcp-tool-manifest-packets.mjs` now calls the EG2 client and records its provenance. Apply is still blocked until `ATLAS_MCP_TOOL_MANIFEST_EG2_COLLECTION` names a dedicated MCP tool-manifest EG2 collection whose live schema is verified; the old `codebase_chunks_768` default was removed. Syntax and caller contract tests pass; no builder apply, inference, PostgreSQL, Neo4j, or Qdrant write was run.
- [ ] OPEN (operator): Valkey hot-vector index contract still names EG1 `embeddinggemma_300m_768_native_v1` (`scripts/atlas/ensure-valkey-hot-vector-index.mjs`). Needs EG2 cutover gates first.
- [ ] OPEN (operator): `valkey:seed:rules:embed` kept as alias; docs reference it.
- [ ] OPEN: batch queue for openspec workboard / kanban taskboard / DSPy with DB receipts. Scratch-only first pass exists and its focused tests passed (bounded pool 2, cap 3; JSON receipt under `.tmp/atlas/` with `writesPerformed: 0`; preview-only ACE packets keyed by canonical `task_id`). Receipt-table SQL remains a draft; PostgreSQL 18.4 scratch rollback rehearsal verified its columns/indexes/constraints and confirmed the relation absent after rollback. No live schema apply or canonical receipt write has occurred.
- [ ] OPEN: EG2 worker `:18094` unreachable; `graphify:validate` exits 1 until it is up. ACE data gates (summary coverage 25%/85%, XGBoost rows 0/50,000) are separate and unchanged.
- [ ] OPEN: `scripts/atlas/build-mcp-tool-manifest-packets.mjs` line 163 `requiresFor` unused (pre-existing).

## Handoff 2026-12-11b (batch queue tests, receipt SQL rehearsal, offline GRU trainer)

Status words per CLAUDE.md. The explicitly approved PostgreSQL schema DDL is applied; no receipt row or other data-store, Valkey, Qdrant, Neo4j, or service write was made in this continuation. No production dataset model trained; the only training execution below uses a synthetic fixture.

- [x] `scripts/atlas/batch-queue-receipt-v1.mjs`: read-only scratch queue over `docs/reports/openspec-workboard-v1.json`; bounded pool 2 (cap 3); preview ACE packets keyed by exact `taskKey` + `blockHash`, fail-closed (`TASK_ID_MISSING`, `BLOCK_HASH_MISSING`, `SOURCE_LOCATOR_MISSING`). Receipt under `.tmp/atlas/` with `writesPerformed: 0`. Current focused tests: `scripts/atlas/batch-queue-receipt-v1.test.mjs` 12/12 pass (`node --test`). DRY_RUN_PROVEN (scratch only).
- [x] `sveltekit-frontend/drizzle/manual/20261211_batch_queue_receipts_DRAFT.sql`: rolled back in `legal_ai_live_integration_scratch` inside one `BEGIN`/`ROLLBACK` with `ON_ERROR_STOP=1`. Created 25 constraints and 3 indexes; relation absent after rollback.
- [x] APPLIED (operator approved 2026-12-11): base receipt-table DDL was applied to `legal_ai_db` in one transaction (pre-image: table absent; post-check at that step: table present, 0 rows, 3 indexes, 25 constraints). The `_DRAFT` filename is retained for traceability and must not be rerun.
- [x] APPLIED (operator approved 2026-12-11): `drizzle/manual/20261211_batch_queue_receipts_alignment_v1.sql` added the 15 lineage/alignment columns to the existing table after a read-only preimage check and scratch rollback rehearsal. Independent PG18 readback: 28 columns, 26 validated constraints, 3 indexes, 0 rows. `training_eligible` is `NOT NULL DEFAULT false`; lineage fields remain nullable. No receipt row was inserted.
- [x] `sveltekit-frontend/drizzle/schema.ts` now declares the existing table and all 28 columns, including nullable lineage metadata and `trainingEligible` defaulting to false. This is a schema source representation only; no Drizzle push was run.
- [x] `scripts/atlas/train-gru-safetensors-v1.py`: offline GRU trainer. Compiles under `py -3.13`; dry run on a 120-row synthetic fixture validates reviewed-label, finite-feature and family-grouped split checks (train 91 / test 20 / held-out 9). Writes safetensors only, never `.pt`; `--confirm-run` required. The separate scratch CUDA smoke is recorded below; real-dataset training remains NOT_PROVEN because no reviewed, revision-pinned snapshot was supplied.
- [ ] OPEN: a reviewed, revision-pinned labelled snapshot is required before any real training. None has been supplied.
- [x] Device decision: keep the trainer on Windows `py -3.13` (torch 2.8.0+cu128, CUDA available). WSL2 shares the same RTX 3060 Ti VRAM and would require stopping `:8090` first, which is operator-gated. Measured at decision time: 6633 MiB / 8192 MiB used by the existing llama-server.
- [x] Scratch CUDA smoke run of the trainer on the synthetic fixture (`py -3.13 scripts/atlas/train-gru-safetensors-v1.py --dataset C:/Users/james/AppData/Local/Temp/claude/s/214588579885/scratchpad/fixture.jsonl --snapshot-revision fixture-rev --out-dir C:/Users/james/AppData/Local/Temp/claude/s/214588579885/scratchpad/out --epochs 3 --batch-size 4 --confirm-run`): exit 0; 120 rows split train/test/heldout 91/20/9; safetensors checkpoint + receipt written. GPU-vs-CPU max logit diff `1.564621925354004e-7` (tolerance `1e-3`, PASS), peak VRAM `25,846,784` bytes (24.65 MiB). Checkpoint SHA-256 `951b5c6c4e15da9e076dc15afbb3ea2f1b4b56d7c7d6fd662c8623f381fdbf5c` verified against the receipt; artifact and receipt are under the scratchpad path above. Synthetic random-label accuracy (`0.4444`) is not evidence of learning. TRAINING_PATH_SMOKE_PROVEN only; real training remains NOT_PROVEN (no reviewed snapshot).
- [x] 2026-12-12 bounded synthetic-smoke hardening and rerun: `train-gru-safetensors-v1.py --smoke-synthetic` generates explicitly unreviewed synthetic rows internally, forces one epoch / hidden 8 / batch 4, requires an empty output folder under system temp, and labels checkpoint metadata/receipt `SMOKE_NOT_EVIDENCE`, `syntheticSmoke=true`, `trainingEligible=false`. Tests pass 23/23 across trainer, bundle, exporter and custom-file gates. CUDA smoke wrote a 2,376-byte safetensors checkpoint under `%TEMP%\parent-atlas-gru-smoke-20261212T0637`; receipt checksum independently matched, max GPU/CPU logit diff `4.470348358154297e-7` (tolerance `1e-3`, PASS), peak allocated VRAM `25,460,736` bytes, and 64 synthetic rows were grouped across train/test/heldout. GPU lease generation 79 was released as generation 80 after process exit; post-run VRAM readback was 7,290 MiB free. No reviewed data was used; no training eligibility, learning quality, or promotion is established.
- [ ] NOT BUILT: todo-list recommendations, OBO tuples, 8095 top-k candidate alignment, Kanban write path, and DAG/KAG/hypergraph concatenation through SearchRuntime. Each needs its owner checked before work starts.

- [x] Batch queue packet previews carry read-only ACE evidence via the pure helper `buildAceEvidenceBlocks` (`--ace-context=<json>`; default `NOT_PROVIDED`; only `ADMITTED` contributes text, max five cards). Tests 9/9 pass. `runRecommendationWorkflow` deliberately NOT wired (calls llama-server and can write board proposals). No ADMITTED context has been exercised yet.
- [x] DECIDED (operator, 2026-12-11): canonical OBO producer is the OAKLIB adapter behind `:8095` (`load_oaklib_label_candidates_v1`, parent-atlas-ontology). The `.obo` producers under `python/atlas_graph_runtime/` are not canonical for OBO tuples; their status was not audited. No OBO tuple work has started.
- [ ] OPEN: a reviewed, revision-pinned labelled dataset is required before any real GRU training (none supplied).
- [ ] OPEN: an admitted ACE packet is required to exercise the batch-queue ACE wiring against real data (none exists; the only packet is BASELINE_UNVERIFIED_INPUTS).
- [x] Receipt insert builder `scripts/atlas/batch-queue-receipt-insert-v1.mjs`: pure, no database I/O. Validates receipts against table constraints, includes all nullable alignment columns, returns an idempotent parameterized INSERT (`canonical=false`, `writes_performed=0`, `training_eligible=false`), and preserves missing lineage as SQL NULL. Covered in the 12/12 focused queue/builder suite. NOT executed against any database.
- [ ] OPEN (operator): approve running receipt inserts into `legal_ai_db`. Each insert is a write; a bare "yes" to the table apply does not cover it.

## Next steps (from 2026-12-11b review)

Ordered. Each item is scoped; none is started unless noted.

- [ ] NS-1 Trainer padding: use `pack_padded_sequence` (or mask) in `scripts/atlas/train-gru-safetensors-v1.py` so padded steps don't bias the final GRU state. Re-run the scratch smoke test with mixed-length sequences. Scratch only.
- [ ] NS-2 Trainer parity: compare GPU vs CPU logits across all held-out batches, not only the first, and record the max diff over all of them.
- [x] NS-3 SQL header and sidecar catalog now identify the base DDL as historical/applied and the alignment SQL as applied. Both files are retained and must not be rerun.
- [x] NS-4 Packet checksum now covers the complete preview payload, including `aceEvidence`; a focused test confirms admitted ACE content changes the checksum.
- [ ] NS-5 Review the external edit to `batch-queue-receipt-v1.mjs` and the test file that changed on disk during the session, then confirm or revert it with the operator.
- [ ] NS-6 Housekeeping: the rehearsal wrapper in the Windows temp folder is kept under archive-not-delete; move it to an archive folder with a manifest entry.
- [ ] NS-7 OPEN (operator): approve or decline one test receipt insert into `atlas_batch_queue_receipts` in `legal_ai_db`. Pending.
- [x] NS-8 RESOLVED: operator authorized additive columns on the existing `public.atlas_batch_queue_receipts`; all 15 requested columns are applied and independently read back. No receipt rows were inserted.
- [ ] NS-9 OPEN (operator): supply a reviewed, revision-pinned labelled dataset before any real GRU training.
- [ ] NS-10 OPEN (operator): supply an admitted ACE packet to exercise the queue's ACE wiring against real data.
- [ ] NS-11 NOT BUILT: Kanban write path; SearchRuntime concatenation of DAG/KAG/hypergraph candidates; todo-list recommendations; 8095 top-k alignment; OBO tuple work (canonical producer is decided; work not started).
- [x] Receipt insert builder now includes all alignment columns, preserves absent lineage as SQL `NULL`, validates optional checksum/revision formats and nonnegative counts, hard-codes `training_eligible=false`, and uses `ON CONFLICT (receipt_sha256) DO NOTHING`. It remains a pure SQL builder; no database insert was executed. Queue + insert-builder suite passed 12/12.
- [x] Fresh read-only PG18 verification after alignment: `legal_ai_db` on `legal-ai-postgres`, 28 columns / all 15 alignment columns present, 3 indexes, 0 receipt rows, 0 training-eligible rows. Read transaction ended with `ROLLBACK`.
- [ ] Current caller-order gate remains open: `canonical-rerank-executor.ts` passes `scoreRows: null`; the downstream feature-bundle provider cannot supply pre-rerank inputs. Full-feature snapshot production still needs qualified supplementary observations and a shared current candidate map.
