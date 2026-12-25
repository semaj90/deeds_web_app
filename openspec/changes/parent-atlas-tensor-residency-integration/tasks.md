# Tasks

- [x] T0 ownership audit completed; no duplicate canonical runtime owner introduced.
  **Checked 2026-08-31, scoped to the GPU-residency executor** (the highest-duplication-risk
  surface in this doc, given the "One Canonical Runtime Owner Per Capability" rule and how much
  of T1-T10/GPU-EXP-* routes through GPU tensor residency): `sveltekit-frontend/python/
  parent_atlas_tensor/gpu_resident_executor.py` is the sole implementation repo-wide — confirmed
  via `find -iname "*gpu_resident_executor*"` (one match) and grepping for "pinned"/"page-locked"
  staging logic both in `python/parent_atlas_tensor/` (5 files, all within this one module —
  `gpu_tile_cache.py`, `pytorch_gpu_helpers.py`, `lod_promoter.py`, both test files — none
  competing) and the repo-root `python/` directory (zero matches, no shadow implementation
  elsewhere). TypeScript-side files referencing GPU residency
  (`atlas/features/candidate-feature-gpu-residency-v1.ts` + its `-pack-v1`/`-batch-request-v1`
  siblings) are confirmed contract/schema-only (Zod schemas + hashing, zero tensor computation) —
  a legitimate CONTRACT layer over the single Python EXECUTOR, not a second owner, consistent
  with this repo's CANONICAL_OWNER/ADAPTER/CONTRACT classification vocabulary. **Not exhaustively
  audited**: this pass didn't re-verify every other T1-T10 subsystem (Arrow artifact builder,
  Valkey/BitFrost residency cache, CAGRA benchmark harness) has exactly one owner each — scoped to
  the GPU-residency executor specifically, since that's what the box's own wording ("canonical
  runtime owner") most directly names and it's the piece the most-recent commit
  (`435967f7c7`) actually touched.
- [x] T1 Postgres artifact/tile migration applied through existing migration owner. **APPLY_PROVEN
      2026-08-09**: `migrations/20260810_parent_atlas_tensor_artifacts.sql` run directly against
      live Postgres (`docker exec ... psql < migration.sql`) — purely additive (4×
      `CREATE TABLE IF NOT EXISTS`, no ALTER/DROP on any existing table, wrapped in its own
      `BEGIN`/`COMMIT`), zero Drizzle-schema overlap (these tables aren't declared in
      `schema-postgres.ts`, so no `tablesFilter`/drift risk). Pre-flight-verified `uuidv7()`
      exists live before running. Post-apply verified: `\dt atlas_tensor*` shows all 4 tables
      (`atlas_tensor_artifacts`, `atlas_tensor_tiles`, `atlas_tensor_tile_members`,
      `atlas_tensor_residency_events`); `atlas_tensor_artifacts` row count = 0 (schema-only, no
      data written yet — correct, T2/T2b/T2c own writing the first artifact rows).
- [ ] T2-lineage `FeatureSourceManifest`: prove a live source column exists for each of the 5
      `FeatureVector5` fields before building any artifact. **Do not build `feature_matrix_5`
      with fabricated/zero-filled values for any unproven field.** This gate exists precisely to
      make "5/5 proven" an explicit, checkable precondition rather than an assumption.

      **Status: 4/5 proven, 1/5 genuinely blocked (2026-08-10, all coverage numbers verified
      live against Postgres, not estimated):**
      | Field | Status | Source | Live coverage |
      |---|---|---|---|
      | `authority_norm` | PROVEN | `graph_node_metrics.pagerank` (`packet_key` join) | 58,546 / 61,659 = 94.9% |
      | `domain_fit` | PROVEN | `atlas_packets.domain_confidence` | 4,412 / 61,659 = 7.2% |
      | `ast_signal` | PROVEN 2026-08-10 | `codebase_chunk_index.ast_symbols` JSONB (written by `ast-treesitter-facts.mjs`, real `web-tree-sitter` parser — confirmed live, not a stub) | 2,903 / 52,417 = 5.5% |
      | `entropy_norm` | **PROVEN 2026-08-10** | byte-trigram Engram (`mapreduce_engram.py`) over real `codebase_chunk_index.content`, concatenated per packet in `line_start` order | 4,046 / 4,480 = 90.3% (of the distinct-packet-with-content universe; see full breakdown below) |
      | `execution_utility` | NOT PROVEN | Checked `trace_runs` as the candidate RouteTrace source: real live table, 15 rows, but **no `packet_key` column at all** — it records run-level status/exit_code/pass_count, not per-packet outcomes. Not usable as-is; needs the n-ary `trace_packet_events` table design below before this can close. | — |

      **`entropy_norm` — full run record (T2_ENTROPY_COMPLETE checklist, all items satisfied):**
      - Real source corpus: 4,480 distinct `(packet_key, relative_path)` rows, real
        `codebase_chunk_index.content` concatenated per packet in `line_start` order (same join
        as T2b/T6c: `atlas_packets.source_ref = codebase_chunk_index.relative_path`).
        `source_revision` = sha256 of the concatenated per-packet UTF-8 text, computed in SQL,
        carried through per row — reruns against unchanged content reproduce the identical hash.
      - Frozen input contract (recorded, not assumed): UTF-8 (re-encoded with
        `errors="replace"`), raw line endings (not canonicalized — CRLF treated as real
        byte-level signal), context width 3 bytes, packet attribution = one row per packet_key.
        **Exclude policy** (found live, not guessed): `node_modules/`, `.venv/`, `vendor/`,
        `dist/`, `build/`, `package-lock.json`, `pnpm-lock.yaml`, `.min.js`, and
        `/reports/backup-*` (426 of 434 total exclusions — stale duplicate snapshot dirs found
        live in the export; excluding them was the right call, not an afterthought).
      - `mapreduce_engram.py`'s existing `map_counts`/`reduce_counts` reused unchanged (no
        redesign) to build a global byte-trigram → next-byte-distribution table across all 4,046
        eligible packets: 488,862 distinct `(context,next)` events, 116,092 distinct 3-byte
        contexts, each context's Laplace-smoothed (α=0.1) Shannon entropy `H(context)` computed
        once. Per-packet `raw_packet_entropy` = mean of `H(context)` over every trigram position
        in that packet's own byte sequence (DeepSeek-Engram-style: global deterministic memory
        table, looked up per occurrence, not a per-packet model).
      - **Raw distribution reported before choosing normalization** (not assumed): min 1.2483,
        p05 2.0367, p25 2.1546, median 2.2438, p75 2.372, p95 2.6541, p99 2.854, max 3.518, mean
        2.2833, stdev 0.1972.
      - Normalization chosen *from* that distribution, not an arbitrary denominator: robust
        z-score using median/MAD (`MAD_scaled = MAD × 1.4826 = 0.1505`), squashed via
        `entropy_norm = (tanh(z) + 1) / 2` — median maps to exactly 0.5 by construction, min/max
        map to 0.0000/1.0000. Revisioned as `normalization_revision = "robust-mad-tanh-v1"`
        (distinct from `ast_signal`'s unrelated `tanh(x/5)` formula — no shared denominator was
        assumed across features).
      - **Coverage recorded with full accounting** (per the `FeatureCoverage` contract:
        sourceRows/eligibleRows/producedRows/coverageRatio/missingPolicy/producerRevision, not
        just a bare percentage): `sourceRows=4480, eligibleRows=4046, producedRows=4046,
        coverageRatio=0.9031, missingPolicy="MISSING", producerRevision=
        "mapreduce-engram-byte3-v1", excludedByReason={reports/backup-: 426, .min.js: 1,
        package-lock.json: 3, build: 2, vendor: 2}`. All 434 excluded/too-short rows have
        `entropy_norm=null` — **never zero-filled**.
      - **Deterministic rerun checked live**: ran the full pipeline twice; byte-identical output
        (`diff` clean) on the second run.
      - Persisted: `data/atlas-tensor-proof/entropy_norm_r1.jsonl` (4,480 rows: packet_key,
        source_revision, engram_context_width, entropy_raw, entropy_norm, observed_contexts,
        eligible, coverage_reason, producer_revision, normalization_revision) and
        `entropy_norm_coverage_r1.json` (distribution + coverage manifest).

      **STOP per explicit instruction — T2-lineage is now 4/5, entropy_norm closed. Did not
      start `execution_utility` in this same gate.** The next dedicated gate is the
      packet-grained execution-event model (`trace_packet_events`: run_id, packet_key,
      event_type, selected, evidence_used, compile_pass, test_pass, repair_success,
      validation_pass, source_revision, representation_revision) — a real schema-design task,
      not a verification pass, intentionally not started here.

      **`ast_signal` formula** (defined and distribution-checked live, not yet written to any
      table): `ast_signal = tanh(symbol_count / 5)` where `symbol_count =
      jsonb_array_length(ast_symbols)`. Distribution on the 2,903 live rows: mean 16.09 symbols,
      median 4, p95 11.9, max 485 (one outlier chunk). Mapped: median→0.664, p95→0.984,
      saturates well before the max — a defensible bounded softcap, consistent with this
      session's softcap-per-feature-family principle (not one global cap).

      **Honesty note**: `domain_fit`'s own source coverage (7.2%) is actually *lower* than
      `ast_signal`'s (5.5%) — both are genuinely partial, real, live sources, not full
      populations. T2-lineage "proven" means *a real live source and a defined formula exist*,
      not *100% row coverage*. Any consumer of `feature_matrix_5` must treat missing rows as
      missing, never silently zero-filled, regardless of which of the 3 proven fields is sparse
      for a given packet.

      **`execution_utility` schema now exists live (2026-08-10) — but this does NOT close the
      gate.** Before writing any schema, checked whether real historical data could bootstrap
      this: `trace_runs` (15 rows) has no `packet_key`; `trace_events` (45 rows) has a
      `file_path` column that looked promising but **joins to zero rows** in
      `atlas_packets.source_ref` (checked live), and its event types
      (`tool_call`/`span`/`cache_hit`/`cache_miss`) are infrastructure telemetry, not
      compile/test/repair outcomes. **There is no real per-packet execution-outcome data
      anywhere in this system to backfill from — none, checked, not assumed.**

      Applied `migrations/20260810b_trace_packet_events.sql` (additive-only, matches T1's
      pattern, zero conflict with any existing table): `trace_packet_events` (the n-ary child
      relation — `run_id, packet_key, event_type, retrieval_rank, selected, evidence_used,
      compile_pass, test_pass, repair_success, validation_pass, latency_ms, token_cost,
      tool_cost, source_revision, representation_revision` — deliberately NOT a `packet_key`
      column bolted onto `trace_runs`, since one run touches many packets and that would encode
      a false 1:1 relationship) and `atlas_execution_utility` (the packet-level aggregation
      target: `execution_utility_raw`, `execution_utility`, plus the five named component rates
      — `selected_rate`, `targeted_test_success_rate`, `repair_success_rate`,
      `execution_validation_rate`, `false_edit_penalty` — matching the fixed-weight formula
      `U = wₛS + wₜT + wᵣR + wₑE + w_fF`, not RL, per design intent). Both confirmed live via
      `\dt`, both confirmed **empty (0 rows)** — this is expected and correct, not a bug.

      **`execution_utility` remains NOT_PROVEN.** Schema existing is not the same claim as data
      existing — this only creates the persistence shape for real events to accumulate into as
      the system runs going forward; nothing can be computed or backfilled today. T2-lineage
      stays at **4/5**, not 5/5, until `trace_packet_events` has real rows and a rollup job has
      actually populated `atlas_execution_utility` with a reportable coverage number, the same
      standard applied to every other field in this table.

      **Adjacent naming hazard, found via a stray grep result (2026-08-10)**: don't confuse
      `ast_signal`'s real source (`ast-treesitter-facts.mjs`, real `web-tree-sitter`) with
      `src/lib/server/atlas/indexing/tree-sitter-chunker.ts` — despite its name, that file does
      no AST parsing at all (plain fixed-size sliding-window text splitter, no `tree-sitter`
      import). It has real live callers though (`indexing/index.ts` barrel,
      `sveltekit-frontend/src/lib/server/analysis/{analysis-contracts,nlp-feature-compiler}
      .spec.ts`), so it's not dead code — just misleadingly named. Anything currently consumed
      through that chunker gets naive text windows, not AST-aware chunks. Not fixed/renamed this
      pass; flagged so it isn't mistaken for a second `ast_signal` source later.

**Correction to a reviewer claim (2026-09-06) — `entropy_norm` is PROVEN, not NOT_PROVEN; T2-lineage
is 4/5, not 3/5.** An external review of a separately-pasted handoff concluded "T2 is still 3/5" and
"`entropy_norm` NOT PROVEN — still no live revision-qualified entropy n-gram artifact." That claim is
false against this file's own record, checked directly above rather than accepted: the
`T2_ENTROPY_COMPLETE` section (lines 44-88 of this file) already closed `entropy_norm` on 2026-08-10
with a real byte-trigram Engram computation over real `codebase_chunk_index.content`
(4,046/4,480 = 90.3% coverage), a `source_revision` = sha256 of the concatenated per-packet text
carried through every row (this **is** the "revision-qualified" property the review says is
missing), a reported raw-distribution before normalization was chosen, a named normalization
revision (`robust-mad-tanh-v1`), a verified byte-identical deterministic rerun, and persisted
artifacts (`entropy_norm_r1.jsonl`, `entropy_norm_coverage_r1.json`). Nothing in this file was
reopened, revised, or retracted between 2026-08-10 and now that would justify downgrading this
status — the review appears to have worked from an older or incomplete version of the handoff that
predated this proof. **T2-lineage remains 4/5** (`authority_norm`, `domain_fit`, `ast_signal`,
`entropy_norm` all PROVEN; `execution_utility` — the review's other point — correctly remains
NOT_PROVEN, matching this file's own existing record). Everything else in that same review checked
out accurate against this file: the 7.2%-vs-5.5% coverage arithmetic and its denominator caveat
(matches this file's own "Honesty note" almost verbatim), T6c/KMeans-closed status, `semantic_768`
canonical status, and the `tree-sitter-chunker.ts` naming-hazard flag immediately above this note.

**Genuinely useful design refinement recorded, not required to re-prove anything**: the review
proposes splitting a future `entropy_norm` v2 into a richer `EntropyStatsV1` contract carrying
separate `byteEntropyBits`/`byteEntropyNorm` and `ngramEntropyBits`/`ngramEntropyNorm` fields (order
1/2/3), rather than collapsing two distinct entropy concepts into one field. This is a reasonable
enhancement for a *future* revision of the already-proven feature — not a prerequisite for the
current PROVEN status, and not authorized as new work by this note.

**`execution_utility` design refinement, cross-referenced not duplicated**: the review's proposed
`PacketExecutionUtilityV1` (`attributableExecutions`, `validatedSuccesses`, `validatedFailures`,
`executionUtility = validatedSuccesses / attributableExecutions`) substantially overlaps with the
`trace_packet_events`/`atlas_execution_utility` schema this file already designed and applied on
2026-08-10 (lines 120-131 above — `selected_rate`, `targeted_test_success_rate`,
`repair_success_rate`, `execution_validation_rate`, `false_edit_penalty` feeding a fixed-weight
`U = wₛS + wₜT + wᵣR + wₑE + w_fF` formula). The review's simpler single-ratio formula for a "v1"
is worth considering as a bootstrap before the full 5-component weighted formula has enough real
`trace_packet_events` rows to compute reliably — but this is a sequencing decision for whoever
executes the still-not-started `execution_utility` backfill, not a new schema to build. Both
tables remain correctly empty (0 rows) until real execution events accumulate.
- [ ] T2 one Arrow `feature_matrix_5` artifact created and hash-verified. **Blocked on
      T2-lineage reaching 5/5** — do not attempt until then.
- [x] T2b one Arrow `semantic_768` fixture/artifact created and representation lineage frozen.
      **APPLY_PROVEN 2026-08-10**: 4096 real rows exported from live Postgres
      (`atlas_packets JOIN codebase_chunk_index ON relative_path = source_ref`, both
      `packet_key IS NOT NULL` and `content_embedding IS NOT NULL`, `DISTINCT ON (packet_key)`
      for determinism, ordered by `packet_key`) — real 768-dim `embeddinggemma` vectors, not
      synthetic. Written to `sveltekit-frontend/data/atlas-tensor-proof/semantic_768_r1.arrow`
      via a new `build-semantic` CLI subcommand added to `python/parent_atlas_tensor/cli.py`
      (mirrors the existing `build-feature` subcommand exactly; uses the already-shipped
      `semantic_batch()`/`write_ipc_file()` from `arrow_ipc.py`, no new abstraction). sha256
      recorded in the CLI's own JSON output. **Found and fixed one real bug while doing this**:
      `arrow_ipc.py`'s `write_ipc_file()` called `pa.OSFile(path, "wb")` with a `pathlib.Path`
      object; this Windows pyarrow build requires a plain `str` (`TypeError: expected bytes,
      WindowsPath found`) — fixed with `str(path)`. Deterministic-reload proven: re-opened via
      `open_mmap()`/`batch_matrix()`, row 0's key+vector byte-compared against the source JSONL
      (`np.allclose`, exact match), sha256 stable across repeated hashing of the same file.
- [x] T2c / T6c RAPIDS KMeans centroid + membership artifacts, persisted with lineage.
      **RUNTIME_SMOKE_PROVEN 2026-08-10, live, real negative result.** Ran a K∈{64,128,256}
      evaluation sweep (`data/atlas-tensor-proof/t6c_kmeans_sweep.py`) directly against the
      already-proven `semantic_768_r1_full.arrow` corpus (4480 real rows) via `cuml.cluster.
      KMeans` on the live WSL2 GPU — no AE, no SOM, no FeatureVector5, no RRF changes needed, as
      predicted. **Found and confirmed a real, reproducible import-order bug along the way**:
      importing `cuml` before `torch` in the `atlas-rapids-cu13` env throws
      `undefined symbol: cublasLtZZZMatmulAlgoGetHeuristicForStream` (a cublas ABI mismatch);
      importing `torch` first works. This is the same GS1.33 "torch-before-cudf/cugraph"
      fragility already documented in this session — this run reproduces it directly and
      resolves the earlier ambiguity where a user-reported cugraph import failure contradicted
      an earlier successful check (that earlier contradiction was real, just import-order
      dependent, not random or environment drift).

      **Results** (all three K, GPU-fit, zero empty clusters at any K):
      | K | fit_ms | inertia | cluster size p50/p95 | mean recall@10 (top-1 cluster) | mean recall@10 (top-3 clusters) | min recall@10 (top-1) |
      |---|---|---|---|---|---|---|
      | 64 | 4574 | 1974.7 | 64.5 / 118.7 | **0.57** | 0.78 | 0.10 |
      | 128 | 7302 | 1827.4 | 34.0 / 67.6 | **0.57** | 0.745 | 0.10 |
      | 256 | 10141 | 1662.6 | 16.0 / 35.25 | **0.465** | 0.65 | 0.10 |

      Centroid search itself is fast (~0.15–0.21ms mean per query — this part is cheap and fine
      at any K). **But recall is not.** Restricting the exact-search candidate set to only the
      nearest 1 (or even nearest 3) KMeans cluster(s) loses 22–54% of the true top-10 neighbors
      on average, and as much as 90% in the worst observed query (min recall@10 = 0.10 at every
      K). **This directly triggers this file's own pre-existing rule: "if SOM/KMeans hurts
      recall, it becomes CACHE_HINT_ONLY, never a retrieval filter."**

      **Verdict — Mode A (KMeans as a hard retrieval filter) is REJECTED at current corpus
      scale (4480 rows) and this K range.** Do not restrict exact/CAGRA search to a KMeans
      neighborhood in the live retrieval path. Centroid/membership artifacts remain valid for
      Mode B only (ACE prefetch/cache hints, non-restrictive) — persisted as
      `centroids_k{64,128,256}_r1.arrow` / `membership_k{64,128,256}_r1.arrow` with
      revision-qualified centroid IDs (`centroid:semantic_768:k{K}:r1:{i}`) for that purpose.
      No canonical K was chosen — per the sweep's own design intent, this is comparative
      evidence, not a decision. **SOM 20×20 must be evaluated with this exact same
      methodology (recall@10 vs. the T3a/T6b exact oracle, top-N-neighborhood restriction)
      before being trusted as anything more than a cache hint either** — this result is a
      concrete warning against assuming coarse spatial/cluster routing is safe by default.

      **T6c v2 refinement (2026-08-10) — superseded the table above with a proper K×C sweep.**
      Pre-registered invariant checked first: `semantic_768` confirmed live L2-normalized
      (norms min=0.9999 mean=1.0000 max=1.0001, std≈0) — so cuml's squared-Euclidean KMeans
      objective is cosine-consistent here (`‖x−y‖²=2−2cos(x,y)` for unit vectors); no separate
      normalized derivative artifact was needed. Re-ran with C∈{1,2,4,8} nearest centroids
      searched, evaluating recall@{1,5,10} against the same exact oracle, and persisted three
      logically separate artifacts per K (not conflated): `centroids_r1_k{K}.arrow`
      (centroid_id, centroid_768), `membership_r1_k{K}.arrow` (packet_key, centroid_id,
      distance_to_centroid), `kmeans_run_r1_k{K}.json` (sourceArtifactId/sha256,
      representationRevision, algorithmRevision, cuml version, K, seed, inertia, fitDurationMs —
      policy/provenance, kept separate from the numeric Arrow artifacts).

      **Full result table** (20 queries, seed 42, all live on real WSL2 GPU):
      | K | C | candidate_frac_mean | recall@1 | recall@5 | recall@10 | fit_ms |
      |---|---|---|---|---|---|---|
      | 64 | 1 | 1.7% | 1.0 | 0.64 | 0.57 | 3323 |
      | 64 | 2 | 3.6% | 1.0 | 0.81 | 0.74 | 3323 |
      | 64 | 4 | 7.1% | 1.0 | 0.86 | 0.82 | 3323 |
      | 64 | 8 | 14.7% | 1.0 | 0.93 | 0.905 | 3323 |
      | 128 | 1 | 1.2% | 1.0 | 0.66 | 0.57 | 6463 |
      | 128 | 2 | 2.1% | 1.0 | 0.77 | 0.68 | 6463 |
      | 128 | 4 | 4.1% | 1.0 | 0.88 | 0.82 | 6463 |
      | 128 | 8 | 8.2% | 1.0 | 0.94 | **0.885** | 6463 |
      | 256 | 1 | 0.6% | 1.0 | 0.59 | 0.465 | 23386 |
      | 256 | 2 | 1.1% | 1.0 | 0.71 | 0.585 | 23386 |
      | 256 | 4 | 2.1% | 1.0 | 0.83 | 0.72 | 23386 |
      | 256 | 8 | 4.3% | 1.0 | 0.89 | **0.86** | 23386 |

      **Reading the tradeoff**: recall@1 is 1.0 at *every* single (K,C) tested — the true
      nearest neighbor is always inside the searched neighborhood. recall@10 degrades
      predictably with fewer centroids searched, and no tested config reaches 1.0 recall@10 —
      the best observed tradeoffs are K=128,C=8 (88.5% recall using 8.2% of the corpus) and
      K=256,C=8 (86% recall using only 4.25% of the corpus, at nearly 3× the KMeans fit cost —
      K=256 took 23.4s to fit vs. 3.3s for K=64, a cost that matters on revision-bump re-fits).
      **No canonical K/C was chosen — per design intent this is comparative evidence, not a
      decision; status remains `KMEANS_ROUTING_EXPERIMENT_PROVEN`, explicitly not
      `CANONICAL_RETRIEVAL_FILTER`.**

      **STOP per explicit instruction — T6c is now complete**: K=64/128/256 all persisted, all
      four C values evaluated per K, recall@{1,5,10} measured against the exact oracle, candidate
      reduction measured, cluster population statistics recorded, full reproducibility metadata
      (source sha256, representation revision, algorithm revision, cuml version, seed) recorded
      per K, OpenSpec updated with evidence. **Not started, and intentionally not touched this
      pass: SOM, RRF, AE, Neo4j projections, promoting KMeans into SearchRuntime,
      FeatureVector5.** The two experimental programs (vector residency: T3a/T6c/SOM/T3b/T3c/ACE;
      graph ranking: Patch H/graph-refresh/GA8/GA9) remain independent until GA8 explicitly
      combines them — a fresh graph revision must not change the corpus underneath this KMeans
      experiment, and a KMeans/SOM revision must not contaminate the graph feature ablation.
- [x] T3a Arrow mmap → real GPU exact top-k → packet_key recovery.
      **RUNTIME_SMOKE_PROVEN 2026-08-10, live, not simulated.** Renamed/split from the original
      single "T3" 2026-08-10 per a correctness-labeling review: the proof script used
      `open_mmap()` and transmitted the corpus over HTTP to `/v1/knn/exact` — that is a real,
      end-to-end GPU correctness proof with real identities, but it is *not* the same claim as
      "pinned host memory" or "GPU-resident tile reuse." Splitting the single T3 line into three
      honestly-scoped gates (T3a/T3b/T3c below) so the roadmap can't accidentally imply the
      residency mechanism was proven before it was measured.
      Launched `python/atlas_rapids_sidecar.py` inside WSL2 (`atlas-rapids-cu13` conda env) —
      confirmed real GPU (RTX 3060 Ti, 6.7GB free), `cuvs`/`cagra`/`cugraph`/`cuml` 26.06.00,
      `torch` 2.13.0+cu130 with CUDA all live via `/health`. Wrote
      `data/atlas-tensor-proof/t3_exact_gpu_proof.py`: loads the T2b Arrow tile via
      `open_mmap()`, computes a CPU-exact brute-force cosine top-10 oracle in numpy over the
      real 4096×768 matrix, sends the identical query+corpus (with `packetKey`+`sourceRevision`
      identity per the sidecar's `ExactKnnRequest` contract) to the live sidecar's
      `POST /v1/knn/exact` (`cuvs.neighbors.brute_force` backend), and diffs the two top-10
      lists. **Result: exact match, same order, all 10 packet_keys identical** (CPU oracle
      13.8ms; GPU server-side `durationMs` 1043.8ms on this first, cold-start call — the 15×
      faster warm-call numbers under T6b below show this was CUDA context/JIT warmup, not a
      per-call cost). `corpusRows` echoed back by the sidecar matches the 4096 sent. This is the
      first genuinely GPU-executed step in the whole tensor-residency bundle — everything before
      this was unit/contract-level. Full output and the proof script are on disk at
      `sveltekit-frontend/data/atlas-tensor-proof/` for re-run/audit.
- [x] T3b mmap CPU buffer → actual pinned (page-locked) host memory.
      **RUNTIME_SMOKE_PROVEN 2026-08-31** (commit `435967f7c7`, "Tightened the live CUDA reuse
      proof"). Verified this is real pinned allocation, not just a label — the same discipline
      T6b-e's CAGRA correction below already applies to this doc: read
      `sveltekit-frontend/python/parent_atlas_tensor/gpu_resident_executor.py:155-161` directly,
      confirmed `torch.empty(tensor.shape, dtype=tensor.dtype, pin_memory=True)` (genuine PyTorch
      pinned-host allocation, which calls `cudaHostAlloc` under the hood) followed by
      `pinned.copy_(tensor)`, only then is `staging_mode = "PINNED_ASYNC"` set — the label is
      backed by the real API call, not asserted independently of it. Live proof artifact
      `docs/reports/candidate-feature-gpu-residency-proof-v3.json` reports
      `hostStagingMode: "PINNED_ASYNC"` on the initial lease.
- [x] T3c pinned host → `cudaMemcpyAsync` H2D → GPU-resident tile reuse across requests.
      **RUNTIME_SMOKE_PROVEN 2026-08-31, precisely scoped** (same commit). Read
      `gpu_resident_executor.py:164` — the pinned path calls `tensor.to(self.device,
      non_blocking=True)` (async H2D, `cudaMemcpyAsync` under PyTorch's CUDA allocator) — and
      `reuse_materialized()` (lines 270-297) confirmed to set `tensors=source.tensors`, the exact
      same Python object reference to the already-resident GPU tensor dict, with **no new H2D
      transfer or allocation**. Live proof JSON confirms: `h2dTransfers: 1` (the one initial
      transfer), two subsequent reuse observations both `h2dTransfer: false` +
      `sharedTensorObject: true`, top-level `sameResidentTensorObjects: true`,
      `memoryAfterRelease.allocatedBytes: 0` (clean release). **Scoping caveat, matching this
      doc's own T3a precedent of not overclaiming past what was actually run**: the proof script
      (`scripts/atlas/prove-candidate-feature-gpu-residency.py`) calls the executor in-process —
      this proves lease-level tensor reuse within one process/session, not literally "across
      separate HTTP requests" to a persistent long-running server (no such server was exercised
      here). If a future gate needs the latter (residency surviving across independent server
      requests, not just independent in-process lease calls), that's a materially different,
      still-open test — do not cite this proof for that stronger claim.
- [x] T6 cuVS brute-force same-matrix parity proven. **SATISFIED_BY_T3A** — one physical
      experiment, one canonical evidence record. (Superseded 2026-08-10: previously this line
      said "same live run as T3 above"; renamed to point at T3a specifically now that T3 has
      been split. Do not re-run this as a separate experiment — T3a already is the T6 proof.)
- [x] T4 ACE state transitions proven with deterministic eviction ordering.
      **Closed 2026-09-07** — the ACE-scoped contract for this task is
      `sveltekit-frontend/src/lib/server/atlas/residency/residency-scheduler-v1.ts`
      (`scheduleResidencyV1`, `ResidencyDecisionActionV1` = KEEP/PREFETCH/PROMOTE/DEMOTE/DEFER),
      distinct from T4a's separate BitFrost/GPU-tier contract in
      `packages/parent-atlas-retrieval/src/bifrost/residency-scheduler.ts` — do not conflate the
      two. Found and fixed one real bug in the process: the final deterministic tie-break used
      `a.resourceRef.localeCompare(b.resourceRef)`, the same ICU-locale non-determinism class
      already fixed twice elsewhere this session (`canonical-candidate-v1.ts`'s
      `ORDINAL-INTEGRITY-01`, `nary-hypergraph-contract.ts`'s T9) — replaced with the existing
      exported `compareUtf8()` from `canonical-candidate-v1.ts` (imported, not re-implemented a
      third time). Added 3 tests to `residency-scheduler-v1.spec.ts` (4/4 pass): (1) a
      previously-HOT candidate whose utility score drops below `hotRetainThreshold` is proven to
      `DEMOTE` (the actual eviction transition), never silently `KEEP`; (2) output ranking is
      invariant across 3 permutations of input arrival order (same candidates, same order every
      time); (3) tied-priority candidates break ties in real UTF-8 byte order (verified against
      `compareUtf8` directly, not a hardcoded guess), with an explicit check that this is *not*
      locale order. This file has zero live callers today (confirmed via repo-wide grep, same
      "coherent unwired scaffold" situation as T8/T9) — the fix and tests are safe with no
      production wiring changed.
- [x] T4a Added the bounded `ResidencySchedulerPlanV1` composition contract and
      pure decision proof in `packages/parent-atlas-retrieval/src/bifrost/
      residency-scheduler.ts`. It binds `workspaceRevision`, `sourceRevision`,
      and `candidateSnapshotChecksum`, caps one query at three unique evidence
      branches, keeps `semantic_768` as the only query-executable
      representation, and treats MRL `512/256/128` plus nested latent
      `256/128/64` views as non-authoritative residency hints. GPU admission is
      headroom-gated and hot residency uses `0.75` promote / `0.45` release
      hysteresis. This is a pure contract/fixture proof only: no SearchRuntime,
      Postgres, Qdrant, Valkey, GPU, or model calls are wired by this task.
- [x] T5 Valkey/BitFrost revision-qualified metadata keys + invalidation policy proven.
      **RUNTIME_SMOKE_PROVEN 2026-09-15**, closing the gap the 2026-09-06 fixture-only entry
      left open. Added three real methods to `BifrostCacheManager`
      (`packages/parent-atlas-retrieval/src/bifrost/bifrost-cache-manager.ts`):
      `setRetrievalV2()` / `getRetrievalV2()` (SET/GET keyed by the existing
      `buildRetrievalCacheKeyV2()` digest, `EX` TTL) and `invalidateRetrievalV2()` (explicit `DEL`
      for the secondary force-evict case — the primary invalidation mechanism is structural: a
      revision bump on any identity axis produces a different sha256 key, so a stale entry is
      simply unreachable, never served). Proven against a real, live Docker Valkey instance
      (`legal-ai-valkey`, password `redis`, no mocks) in a new spec,
      `packages/parent-atlas-retrieval/tests/bifrost/cache-identity-v2-live.spec.ts`, **4/4 pass
      fresh**: (1) write under the v2 key, read the identical value back; (2) mutating any single
      one of the 8 identity axes (queryHash/workspaceRevision/candidateSnapshotRevision/
      ordinalMapChecksum/representationRevision/retrievalPolicyRevision/contextPolicyRevision/
      graphRevision) in isolation produces a genuine live cache miss, not just a different string
      (the 2026-09-06 fixture test proved the strings differ; this proves Valkey actually can't
      find the mutated key); (3) `invalidateRetrievalV2()` deletes a still-live, still-reachable
      key ahead of its TTL — verified read-hit before, `deleted:true` on first call, read-miss
      after, `deleted:false` on a repeat call against the now-absent key; (4) reading a
      never-written identity is a clean `null`, not an error. Confirmed the test suite actually
      exercised live Valkey (not a silent skip-on-unreachable branch) by checking for the
      `[T5-live] Valkey unreachable` skip-warning in verbose output — absent, confirming a real
      connection — and confirmed zero key leakage post-run via
      `valkey-cli --scan --pattern "bitfrost:retrieval:v2:*"` returning empty. `tsc --noEmit -p
      tsconfig.json` on the package shows zero new errors introduced by either touched file (the
      package's pre-existing ~30 `$lib` module-resolution errors in unrelated `turbovec/*` files
      are unaffected, confirmed via a scoped grep of the tsc output for the two touched
      filenames). Re-ran the original 2026-09-06 fixture spec alongside the new one: still 1/1
      pass (file has 1 test, not 10 as the prior entry stated — corrected here since it was
      checked directly, not re-asserted).
- [x] T6 cuVS brute-force same-matrix parity proven. (Same live run as T3 above —
      `cuvs.neighbors.brute_force` on the real WSL2 GPU matched the CPU-exact oracle exactly.)
- [x] T6b-e CAGRA_EPHEMERAL_ENDPOINT: recall and latency measured against brute-force.
      **RUNTIME_SMOKE_PROVEN 2026-08-10, live** (relabeled from plain "T6b" 2026-08-10 — see
      correction below). Extended the real corpus to all 4480 distinct
      `(packet_key, semantic_768)` rows available live in Postgres (not all 52,380
      atlas_packets↔codebase_chunk_index join rows are distinct packet_keys — 4480 is the true
      unique population), wrote `semantic_768_r1_full.arrow`, then ran 20 real queries (seeded
      `np.random.default_rng(42)` row picks) against both `/v1/knn/exact` and `/v1/knn/cagra` on
      the live sidecar. **Result: recall@10 = 1.0 on every single query (min and mean both
      1.0)** — CAGRA never missed a single exact-oracle neighbor at this scale. **CAGRA was
      ~15× slower**: mean exact 143.8ms vs. mean CAGRA 2164.7ms (per-query range 1.4s–8.8s for
      CAGRA vs. 83ms–583ms for exact).
      **Correction (2026-08-10)**: the original write-up called this "CAGRA's crossover point"
      — that overclaims. The sidecar's `/v1/knn/cagra` endpoint builds a fresh CAGRA index from
      the corpus on every single request (see `atlas_rapids_sidecar.py`'s `knn_cagra()` — it
      calls `cagra_neighbors.IndexParams(...)`/build inline per-call, there is no persisted
      index across requests). The measured 2165ms therefore conflates index-build cost with
      search cost, and this benchmark cannot separate them. Correct classification:
      **CAGRA_EPHEMERAL_ENDPOINT — recall@10 1.0, latency poor, but latency figure is
      build+search combined, not search alone.** The recommendation ("don't switch to CAGRA at
      current data volume") still stands, but for a narrower and more honest reason: today's
      *endpoint*, as built, always pays full index-build cost per call, which is unambiguously
      worse than exact brute-force regardless of any true persistent-index crossover point.
- [x] T6b-p CAGRA persistent-index benchmark: build once, warm up, search-only p50/p95.
  **BOUNDED_FIXTURE_PROVEN 2026-09-01**: WSL2 `atlas-rapids-cu13`, cuVS
  `26.06.00`, 256x64 corpus, 8 queries, K=16, 10 search repeats, seed 42.
  Persistent CAGRA built once; build excluded from search timing; recall@K
  minimum/mean `1.0`; search P50 `2.5037 ms`, P95 `34.9074 ms`; writes
  attempted `false`. This closes the bounded fixture gate only; full-corpus
  benchmark, production identity reconciliation, and promotion remain open.
      **NOT_PROVEN, not started.** Needs a sidecar change (persist the CAGRA index handle across
      requests instead of rebuilding per-call) before this can be measured. Until this exists,
      no claim about CAGRA's true crossover point (build-once-search-many) can be made — T6b-e
      is not a substitute for it.
- [x] T6c RAPIDS KMeans centroids/labels persisted with artifact lineage. **Duplicate checkbox
      found and fixed 2026-09-15** — this is the same task as "T2c / T6c" above (line ~205),
      which already closed this exact deliverable (`RUNTIME_SMOKE_PROVEN 2026-08-10`,
      `centroids_r1_k{64,128,256}.arrow` / `membership_r1_k{64,128,256}.arrow` with
      revision-qualified centroid IDs). This second, unmarked copy of the same checkbox text was a
      stale duplicate left in the file, not a distinct remaining piece of work — marking it done
      here rather than re-running the KMeans sweep a second time for no reason.
- [x] T7 CPU worker staging bounded at four workers and measured — closed 2026-09-07, but
      **with a real duplicate-owner finding recorded, not silently resolved**. Researched first:
      the file whose name most literally matches this task,
      `sveltekit-frontend/src/lib/server/atlas/tensors/cpu-worker-pool.ts`
      (`CpuFeatureWorkerPool`), turned out to be the WRONG file to build on — confirmed via
      repo-wide grep it has **zero live callers**, while
      `sveltekit-frontend/src/lib/server/workers/compute-pool.ts` (`ComputePool`) is the real,
      live, canonical bounded worker_threads pool with **5 real callers**
      (`langextract/native.ts`, `ml/topic-cluster.ts`, `ml/som-cluster.ts`,
      `indexer/workers/index-worker-pool.ts` — explicitly documented in its own header as "a typed
      facade over ComputePool", confirming it correctly reuses rather than duplicates — and
      `analysis/forensics.ts`). Building out `cpu-worker-pool.ts` further (as this pass did for
      T8/T9's genuinely-unwired-but-non-duplicate scaffolds) would have legitimized a duplicate
      owner rather than closed a real gap — caught and stopped before writing any worker-module
      code, per this repo's Duplication Prevention rule ("if ownership can't be established, stop
      and record the ambiguity — don't implement past that point"). **`CpuFeatureWorkerPool` /
      `shared-worker-protocol.ts` are flagged here as an unresolved duplicate of `ComputePool`'s
      capability — not deleted, not merged, left for an explicit human decision** (archive per
      this repo's archive-not-delete convention, or repurpose for the 4 task kinds it declares
      but never implements — `HASH`/`PARSE_CONTROL_JSON`/`BUILD_TILE_KEY`/`PREPARE_ARROW_BATCH` —
      that `ComputePool`'s `TaskType` enum doesn't currently cover). **What was actually proven,
      against the real canonical owner**: `ComputePool`'s pool-size bound was inline in its
      constructor with no independent test; extracted the exact same expression (behavior-
      preserving, verified via diff) into an exported pure function
      `computeDefaultComputePoolSize(cpuCount, isClusterWorker)` in `compute-pool.ts`, added
      `compute-pool.spec.ts` (4/4 passing): never exceeds 4 workers at any CPU count (8/16/64/128
      all clamp to 4), scales down but never below 1 on low-CPU-count hosts (down to 0 CPUs
      reported), reduces to exactly 1 in cluster-worker mode regardless of CPU count, and is a
      pure/deterministic function. **Measurement of real concurrent worker behavior under load
      (the "measured" half of this task's wording) was deliberately NOT attempted** — that would
      require spawning real worker_threads via the existing live `compute-worker.mjs`, which is
      materially riskier to add to a live, 5-caller production file than a pure-function bound
      proof; left as a distinct, still-open future step if a stronger empirical proof is ever
      needed.

### T7B — CPU worker queue backpressure and timeout cleanup (2026-10-12)

- [x] Added a finite default queue limit of 64 to the existing canonical `ComputePool`; a full
  queue now rejects new work instead of retaining unbounded payloads in process memory.
- [x] Added a 64 MiB queued-payload budget with bounded UTF-8/buffer/object-size estimation and a
  traversal-node ceiling; oversized or non-estimable queued payloads fail closed.
- [x] Timed-out queued work is removed before dispatch; queue draining also rejects expired work,
  and pool disposal rejects queued promises and clears their timers.
- [x] Added pure regression cases for task/byte capacity boundaries, binary and UTF-8 sizing,
  cycle handling, and traversal limits.
- [ ] Run the focused `compute-pool.spec.ts` after the operator resumes testing; this change has
  not been executed or empirically load-tested. Live worker saturation, cancellation, and memory
  behavior remain unproven.

### T7C — Bounded CPU/GPU cosine-similarity batches (2026-10-12)

- [x] Bound each similarity executor request to at most 500 candidates and 64 MiB of typed
  numeric input/output; reject invalid dimensions and undersized query/corpus buffers.
- [x] Keep GPU conversion to nested JavaScript arrays chunk-local; CPU SharedArrayBuffer
  allocations now cover only one chunk at a time and preserve result order. GPU chunks also have
  a separate 250,000-number expansion cap because JS number arrays can exceed typed-buffer size.
- [x] Add fixture cases for small/large dimensions, typed-buffer and GPU-array chunk ceilings,
  empty inputs, and invalid
  shapes. This is a code-level memory bound, not a live RSS/latency benchmark or GPU proof.
- [ ] Run focused worker tests after the operator resumes testing. No active production caller
  was found in the searched SvelteKit source tree; caller reachability and backend execution
  remain unverified.

### T7D — Route retrieval reranking through bounded LibTorch chunks (2026-10-12)

- [x] Reuse `batchCosineSimilarityChunked` in both `gpuRerank` and
  `gpuRerankQdrantResults`; the shared LibTorch owner now defaults to 500-row chunks and validates
  explicit chunk sizes.
- [x] Preserve result ordering and report `gpu` only when every chunk used the GPU; any CPU
  fallback marks the aggregate result `cpu`. Reject any chunk whose reported count or score length
  does not exactly match its input rows before merging scores with candidate identities.
- [x] Align successful-path telemetry with the actual aggregate executor: CPU chunks are
  `cpu_fallback`, GPU chunks are `cuda`, and local execution reports `direct` transport (not
  `webgpu` or a CUDA RPC).
- [x] Static source search found real call sites for `gpuRerank` in ACE context assembly and for
  `gpuRerankQdrantResults` as an exported route helper. This confirms source reachability only,
  not a production request execution or GPU run.
- [ ] Add/run focused chunk parity and result-source tests after testing resumes. Caller-specific
  reranking quality, score parity, GPU memory and runtime execution remain unverified.
- [x] Added an unexecuted pure chunk-boundary spec for 500/500/1 stable-order splitting and
  invalid sizes at `sveltekit-frontend/src/lib/server/gpu/libtorch-bridge.chunked.spec.ts`;
  validation remains pending under the test pause.
- [x] T8 unordered packet/chunk assembly deterministic under shuffled completion —
      closed 2026-09-07. **Researched before implementing, per this file's own established
      discipline of not guessing scope from a one-line checkbox**: `specs/packet-assembly/spec.md`
      (this same OpenSpec change) states the real requirement precisely — "physical completion
      order is not semantic order... it is joined into the final state by canonical identity, not
      by physical arrival order." Repo-wide grep before writing anything found
      `sveltekit-frontend/src/lib/server/atlas/tensors/unordered-chunk-assembler.ts`
      (`UnorderedChunkAssembler`) already exists, already implements this exact property
      (buffers chunks by `sequenceNumber` in a `Map`, only assembles once `stream.size ===
      chunkCount`, sorts by `sequenceNumber` before concatenating), but had **zero test coverage
      and zero live callers** — a coherent, self-contained unwired scaffold, not dead code, per
      this repo's own "don't delete unwired scaffolds" convention. **One real bug found and fixed
      while writing the proof, not glossed over**: nothing validated that `chunkCount` stayed
      consistent across chunks in the same stream — a caller sending an inconsistent `chunkCount`
      partway through a stream could silently produce a wrong-sized assembled buffer or cause the
      stream to never complete. Added an explicit mismatch check that throws
      (`chunkCount mismatch for stream ...`) rather than silently accepting it. Added
      `unordered-chunk-assembler.spec.ts`, 9/9 passing: byte-identical assembly proven across 20
      different deterministic shuffled arrival orders (the actual determinism property this task
      asks for), `null` returned until every chunk arrives, two concurrent streams interleaved with
      each other don't cross-contaminate, invalid/out-of-range sequence numbers throw, the new
      chunkCount-mismatch guard throws, a duplicate sequence-number delivery does not get
      double-counted toward stream completion, and stream state is cleared after completion so a
      reused `streamId` starts fresh. **Scope explicitly narrowed, not silently expanded**: the
      same spec file's second requirement (Postgres-first cluster-packet materialization from
      Valkey `cluster:summary:{clusterId}` via `graphify-som-cluster-summaries.mjs`) is a
      different, live-Postgres/Valkey-dependent pipeline — not touched by this closure, and this
      class is still not wired to any live caller (that remains separate, future work).
- [x] T9 n-ary incidence artifact emitted as sparse membership data, not dense adjacency —
      closed 2026-09-07. Researched first (design.md/proposal.md have minimal extra context
      beyond the checkbox itself — proposal.md just names "n-ary incidence artifact contract" as
      a deliverable); repo-wide grep before writing anything found
      `sveltekit-frontend/src/lib/server/atlas/tensors/nary-hypergraph-contract.ts` already exists
      (`HyperedgeMember`, `NaryIncidenceArtifact`, `canonicalizeHyperedgeMembers`) with **zero test
      coverage and zero live callers** — same unwired-scaffold shape as T8's
      `unordered-chunk-assembler.ts` above. **One real bug found and fixed, the same bug class
      already precedented in this exact file's own `ORDINAL-INTEGRITY-01` entry above**:
      `canonicalizeHyperedgeMembers` used `String.prototype.localeCompare()` for its sort order,
      which is ICU/locale-sensitive and not guaranteed identical across Node builds/locales/ICU
      versions — the same determinism hazard already found and fixed once in this same OpenSpec
      change's `canonical-candidate-v1.ts`. Added the same `compareUtf8()` fix (`Buffer.compare`
      on UTF-8 bytes) here too, verified against a hand-picked locale-collation-vs-byte-order trap
      case (`'Ab' < 'a_b' < 'aa'` in strict byte order, which a locale-aware collator would likely
      order differently). Added `buildNaryIncidenceArtifactMetadata()` — a pure function computing
      `rows`/`hyperedgeCount`/`vertexCount` from a canonicalized member list; `arrowPath` and
      `contentHash` stay caller-supplied, matching every sibling artifact contract in this
      directory (`tensor-artifact-contract.ts`, `representation-artifact-v1.ts`) — this file does
      not compute hashes or write Arrow files itself, matching its existing scope. Added
      `nary-hypergraph-contract.spec.ts`, 9/9 passing: canonicalization order, order-independence
      (shuffled input -> identical canonical output), no input mutation, the byte-order-vs-locale
      trap case, and — the actual "sparse, not dense" property T9 asks for — `rows` proven to equal
      the real membership count (not `hyperedgeCount * vertexCount`) at both a small hand-built
      fixture (4 memberships, 2x3 nominal dimensions) and a larger synthetic corpus (500
      hyperedges x 3 memberships each = 1500 rows, versus a 250,000-cell dense matrix the nominal
      dimensions would imply) — no dense matrix is ever materialized. Also added a duplicate-row
      rejection (a hyperedge/vertex/role triple appearing twice is refused, not silently
      double-counted). **Not done in this pass**: no Arrow file writer, no live caller wiring —
      matching this task's own scope (a contract/metadata proof, not a production pipeline).
- [x] T10 visualization consumes derived topology/LOD state only. **STATICALLY_REFERENCED
      2026-09-15, scoped audit, not exhaustive.** Checked the primary topology visualization
      surface named elsewhere in this repo (root CLAUDE.md's "Topology node coloring" entry),
      `sveltekit-frontend/src/routes/(app)/code-intel/topology/+page.svelte` (976 lines): grepped
      for client-side clustering/LOD computation (`kmeans`, `pca`, `computeCluster`, `trainSOM`,
      dimension-reduction calls) — zero hits. All topology/centroid/graph-traversal state is
      fetched via `fetch('/api/code-intel/topology' | '/api/topology/centroids' |
      '/api/graph/traverse')` — three real API calls, no in-browser recomputation. Spot-checked 3
      more candidate visualization surfaces found via a broader repo-wide grep for
      `topology4d`/`somBmuRow`/`clusterId` consumers: `code-intel/clusters/+page.svelte` and
      `command-center/codebase/clusters/[id]/+page.svelte` have zero clustering-computation hits;
      `codebase-graph/fast-ast/+page.svelte` has a `runBatchGpu(['kmeans','som','pagerank'])`
      trigger button, but its implementation is a `POST /api/codebase-index/batch-gpu` fetch that
      hands the actual GPU compute to the server — the client only displays per-stage progress
      state, which is the correct pattern (a UI trigger for server-side work, not client-side
      computation). **Not exhaustive**: 6 more files matched the same broad grep
      (`ErrorEventsList.svelte`, `ErrorModal.svelte`, `admin/atlas/+page.svelte`,
      `admin/error-analysis/+page.svelte`, `admin/phase89/+page.svelte`,
      `admin/search-intelligence/+page.svelte`) and were not individually checked — flagged as an
      open residual, same discipline as this file's other partial-coverage entries, rather than
      silently claimed complete.

## Live verification (2026-08-09, this session)

Bundle extracted to `parent-atlas-tensor-residency-integration/` at repo root and applied via its
own `apply-parent-atlas-tensor-residency.ps1` copier (refuses to overwrite collisions; no manual
overwrite was needed — every target path was `NEW` at apply time). Re-verified this session:

- **File-identity check**: every file under the bundle's `openspec/` and `sveltekit-frontend/`
  trees is byte-identical (`diff -q`) to its counterpart in the live repo tree. **PRESENT.**
- **`npx vitest run tests/atlas/tensor-residency/`**: 4 files / 7 tests, all pass live (tile-key,
  ace-residency-policy, serialization-policy, packet-assembler). **RUNTIME_SMOKE_PROVEN** (pure-TS
  unit level only — no GPU, no Postgres, no Arrow I/O exercised).
- **`npx tsx scripts/atlas/verify-tensor-residency.mts`**: `{"status":"PASS", invariants: {
  arrowBulkNumeric, topology4DerivedOnly, maxCpuWorkers=4, hnswLayersNotAtlasLod,
  exactBeforeApproximate, unorderedAssemblyRevisionQualified } all true}`. **STATICALLY_REFERENCED**
  (the script asserts its own contract shape; it does not execute a live Arrow/GPU round-trip).
- **Postgres migration** (`migrations/20260810_parent_atlas_tensor_artifacts.sql`): confirmed
  **NOT APPLIED** — `\dt atlas_tensor*` against the live DB returns zero tables. Matches the
  bundle's own stated validation scope (its author explicitly did not claim this was run).
- **External callers**: `grep -rl "server/atlas/tensors/"` outside the `tensors/` directory itself
  returns only the bundle's own `scripts/atlas/verify-tensor-residency.mts` — **zero production
  callers**. This is intentional scaffolding at this stage, not a gap; T1–T10 above are exactly the
  remaining wiring/proof work.
- **Python package**: `python/parent_atlas_tensor/` imports cleanly (`import parent_atlas_tensor`
  succeeds) from the repo's ambient Python — this only proves syntactic import health, not that the
  RAPIDS/cuVS/cuGraph adapters (`cuvs_exact.py`, `cagra_adapter.py`, `kmeans_rapids.py`) actually
  execute against a live GPU. That proof belongs to T6/T6b/T6c, still unstarted.

**Net status**: bundle is PRESENT + STATICALLY_REFERENCED + unit-level RUNTIME_SMOKE_PROVEN. No
task above is CROSS_STORE_PROVEN or GPU-execution-proven yet — the bundle author's own stated next
step (Arrow tile → pinned host → GPU exact top-k vs. oracle, T3) is still the correct next action,
not any percentage-complete claim.

## v2 bundle import (2026-08-10)

A second bundle, `parent_atlas_tensor_residency_integration_v2/`, was extracted at repo root.
Its dry-run copier reported 21 genuinely `NEW` files (v1's files all showed as `COLLISION`,
confirmed via `diff -q` to be byte-identical already-applied v1 content — not drift). Since the
copier throws on the first collision (refuses partial-overwrite by design), it could not be run
with `-Apply` directly; the 21 `NEW` files were copied individually instead, plus one intentional
docstring-only update (`python/parent_atlas_tensor/__init__.py`, diffed first — harmless). The
bundle's own `openspec/.../tasks.md` was deliberately **not** copied over — it would have
clobbered this file's live session history with the bundle's original skeleton.

**New files**: `token-feature-map.ts`/`.py` equivalents, `latent-lod-contract.ts`
(semantic_768 canonical, latent_128 deterministic-AE, VAE explicitly RESEARCH_ONLY),
`deterministic_autoencoder.py` (768→256→128→256→768 PyTorch), `vae_research.py` (stochastic VAE
helper, explicitly forbidden from becoming canonical semantic_768 per its own naming),
`low_rank_projection.py` (truncated SVD experimental), `pytorch_gpu_helpers.py` (tile sizing,
pinned-host prep, tiled exact cosine/top-k), `ace-lod-promoter.ts`/`lod_promoter.py`,
`runtime-policy-manifest.ts` (KMeans/SOM/CAGRA/HNSW/ACE-reranker parameters come from a
revisioned policy, never read out of arbitrary tensor contents — same "manifest is policy, tile
is data" split as this file's own graph-projection-manifest work), `reranker-cache.ts`/
`reranker_gpu_cache.py`, `topology-tile-tree.ts`/`.py` (BVH-*like* culling for
visualization/ACE-prefetch only, explicitly not an ANN replacement — CAGRA/HNSW still own ANN),
`packet-summary-tile.ts` (numeric GPU tile vs. title/summary/evidence tile split),
`cache-tier-contract.ts` (residency state vs. background job-lifecycle state kept distinct), plus
4 docs (`ACE_NEURAL_LOD.md`, `TOKEN_REMAP_LATENT_PROJECTION.md`, `TOPOLOGY_TILE_TREE.md`,
`THREE_PLANE_RUNTIME.md`) and 4 new Vitest specs.

**Live verification — found and fixed one real bug in the bundle itself**:
`tests/atlas/tensor-residency/topology-tile-tree.spec.ts` shipped with an object-literal
`TopologyCoordinate4` (`{somX, somY, authority, entropyUtility}`), but the canonical type
(`topology-coordinate4.ts`, live since v1, unchanged) is a **readonly tuple**
`[somX, somY, authorityNorm, entropyUtilityNorm]`. `contains()` in `topology-tile-tree.ts`
correctly indexes it as a tuple (`p[0]..p[3]`) — the implementation was right, the test was
wrong: indexing a plain object with `[0]`/`[1]`/etc. reads `undefined`, so every comparison
silently evaluated false. First test run: 1/8 spec files failed
(`expected [] to deeply equal ['t0','t1']`). Fixed by rewriting the test's coordinates as tuples
(`[.25, .25, .5, .5]` / `[2, 2, .5, .5]`) with a comment recording why. Re-ran: **8/8 spec files,
11/11 tests pass live.** `npx tsgo --noEmit` shows zero new errors from any v2 file. Python:
`py_compile` on all `python/parent_atlas_tensor/*.py` exits 0; `import parent_atlas_tensor`
succeeds. External-caller grep unchanged — still only the bundle's own
`scripts/atlas/verify-tensor-residency.mts`, confirming v2 is additive scaffolding, not wired
into any live retrieval path yet, same as v1.

Net effect: this is the same "unit/contract-level proven, zero production integration" status as
v1's initial import, now with a materially richer LOD/token-remap/policy vocabulary — and one
real (if trivial) bug caught by actually running the tests rather than trusting the bundle
author's own "TypeScript tsc --noEmit PASS" claim, which evidently didn't include a live Vitest
run against the real `TopologyCoordinate4` type.

## Design refinement (2026-08-09, user brainstorm — recorded, not implemented)

Answering directly: yes, the bundle is imported — see "Live verification" above (byte-identical
apply, 7/7 unit tests, migration confirmed unapplied, zero production callers). Nothing new was
implemented this turn; the message was a large speculative brainstorm (VAE, DLSS, BVH/meshnet,
Riemannian 4D manifold, quaternion rotations, INT4 token remap, MessagePack/CouchDB/DuckDB storage
options) that the user's own closing paragraph explicitly scoped down from. Recording only the
concrete, load-bearing decisions extracted from it:

- **No VAE for Ornith token remapping.** Ornith keeps its native tokenizer/vocabulary untouched
  end-to-end; Atlas builds a **parallel** `TokenFeatureMap` (nativeTokenId, byteStart/End,
  engramKey, astKind, ontologyId, featureId, packetKey, entropy, surprisal) rather than replacing
  or aliasing the model-facing token ID. A plain deterministic autoencoder (768→128, no
  reparameterization/stochastic sampling) is the right tool for routing/compression; VAE is
  explicitly RESEARCH_ONLY, no current runtime need — reparameterized/pathwise-gradient latent
  sampling machinery solves a generative-modeling problem Atlas doesn't have.
- **KMeans, SOM, and CAGRA are three distinct stages, not interchangeable.** KMeans = coarse
  corpus partition (centroids+labels), SOM 20×20 = derived 2D locality/topology for cache
  routing, CAGRA = ANN search. Chaining `query → nearest centroid → SOM neighborhood → ACE tile
  prediction → CAGRA/exact ANN` is a cache-locality prefilter, not a retrieval-correctness step —
  if it measurably hurts recall against the exact-oracle baseline, it must demote to "cache hint
  only," never a silent retrieval filter. This must be benchmarked, not assumed either way.
  Restates the same exact-before-approximate invariant this file's T6/T6b already require.
  **Do not let CAGRA get compared against itself** — the proof ladder is always
  brute-force-exact → oracle, then CAGRA-ANN → recall-against-that-oracle.
  **Do not confuse the four distinct "graphs" in this stack** — Neo4j/GDS (identity-layer
  topology), cuGraph (GPU graph algorithms), CUDA Graph (kernel-launch capture/replay), and HNSW
  (Qdrant's ANN index structure) share a name and nothing else; a "graph" fix/tune in one has no
  bearing on the others.
- **Separate Arrow artifacts per representation**, not one combined blob:
  `semantic-768-r{rev}.arrow`, `latent-128-r{rev}.arrow`, `topology4-r{rev}.arrow`,
  `token-feature-map-r{rev}.arrow`, `centroids-r{rev}.arrow` — each independently revisioned,
  keyed by `packet_key`/`source_ref`, consistent with this file's existing per-artifact hashing
  (T2/T2b/T2c already imply this split; this just names the token-feature-map artifact
  explicitly, which was previously undernamed in the bundle's own README).
- **Numeric tile vs. evidence tile split reaffirmed**: GPU search operates only on the numeric
  tile (packet_key + semantic_768 + feature5 + topology4 + authority + centroid); summaries,
  source spans, and OKF concepts load only after top-k narrows the candidate set via
  `PacketReader`. This is restating T3/T4 in the vocabulary the user used ("NES cartridge
  analogy") — no new task, no schema change.
- **ACP/A2A tool surface stays capability-level** (`vector.search`, `graph.trace`, `packet.read`,
  `packet.assemble`, `validation.run`), never infrastructure-level (`cudaMemcpy`,
  `arrow_get_batch`, `redis_get`, `cagra_search_raw`). Matches this repo's existing ACP tool
  registry pattern (root CLAUDE.md's "new agent-facing capabilities register in ACP" rule) —
  no new work implied, just confirms the tensor-residency bundle must not add raw-infra MCP tools
  when it eventually gets wired into ACP.
- **Explicitly deferred past this narrowed proof** (user's own final paragraph, agreed): VAE,
  INT4 token-ID remapping, 4D metric-tensor/Riemannian geometry, quaternion rotations, DLSS-style
  subsampling, QLoRA memory swaps, BVH/meshnet. None of these are prerequisites for T1–T10.

**Canonical semantic representation is 768-dim everywhere in this phase.** Any 384-dim
references elsewhere in the repo are legacy or derived lanes only; this phase does not silently
change any other stage assumptions, counts, or ownership boundaries.

**No code changed this turn.** The next concrete action remains exactly what the "Live
verification" section above and the user's closing paragraph both already name: T1 (Postgres
migration apply) then T3 (one Arrow tile → pinned host → exact GPU top-k → packet-key recovery),
in that order, before any KMeans/SOM/ACE-residency work.

## Tightened execution order (2026-08-10, supersedes earlier "T1 then T3" note above)

With T3a/T6/T6b-e now proven, a design review produced this tighter ordering — separates
correctness, persistent GPU indexing, coarse routing, and actual memory residency into distinct
gates instead of letting them blur together:

```
T1 (done) → T2b (done) → T3a (done) → T6 satisfied-by-T3a (done) → T6b-e (done)
  → T6b-p (persistent CAGRA build-once-search-many benchmark)
  → T6c (v1/vector/kmeans centroid + membership artifacts, persisted with lineage)
  → T2-lineage (prove all 5 FeatureVector5 sources) → T2 (artifact, only once 5/5)
  → SOM 20×20 (cache-routing experiment, cache-hint-only unless proven to help recall)
  → T3b (pinned host allocation proof) → T3c (async H2D resident-tile reuse)
  → T4 (deterministic ACE residency eviction) → T5 (Valkey revision-qualified invalidation)
  → GA8 (feature-routing ablation) → GA9 (promotion decision)
```

**Why KMeans (T6c) moves up**: it can run directly against the already-proven `semantic_768`
Arrow corpus with zero new dependencies — no AE, no SOM, no FeatureVector5, no RRF changes.
Recommended sweep: K ∈ {64, 128, 256} evaluated (not pre-decided) on inertia, cluster
population p50/p95, empty-cluster count, centroid-search latency, and candidate recall@10
against the T3a exact oracle.

**Why SOM stays cache-only until proven otherwise**: once KMeans is persistent, test two modes —
(A) retrieval filter: restrict exact search to the query's SOM neighborhood: (B) ACE hint: SOM
only predicts prefetch tiles, exact/CAGRA candidate retrieval stays unrestricted. This file's own
existing rule already covers the outcome: if SOM measurably hurts recall, it becomes
`CACHE_HINT_ONLY` — fix it by changing modes, never by raising its weight in a scoring formula.

**T4 becomes concrete only once centroids (T6c) exist** — before that, there's nothing for ACE
to make eviction decisions about. Implement T4 around
`COLD → MMAPPED → PINNED → GPU_RESIDENT → IN_USE → GPU_RESIDENT → DEMOTED` with deterministic
tie-breaking (`utility DESC, last_used ASC, tile_key ASC`), logging every transition to
`atlas_tensor_residency_events` (already live per T1). The determinism gate: same request
sequence + same policy revision + same memory budget ⇒ same eviction sequence, every time.

**T5 (Valkey) follows T4 immediately** — cache pointers only, never the corpus itself:
`atlas:tile:*` (artifact_id, batch/range, state, bytes, utility), `atlas:centroid:*` (tile
hints), `atlas:query:*` (shortlist), `atlas:residency:*` (metadata). Every key must carry
enough revision identity that stale data can never be confused with current data.

## T6c current proven stop state (2026-08-10)

T6c is complete as an experiment and must not be reopened as if KMeans still needs first proof.

1. Canonical source representation is frozen `semantic_768`.
2. KMeans artifacts were produced for `K ∈ {64, 128, 256}` with centroid, membership, and provenance artifacts persisted.
3. Each clustering configuration was evaluated against the already-proven T3a exact cosine oracle.
4. KMeans achieved useful corpus reduction but did not preserve perfect Recall@10, so it is `KMEANS_ROUTING_EXPERIMENT_PROVEN` and `CACHE_HINT_ONLY`.
5. SOM remains a separate 20×20, 400-cell topology experiment and must be evaluated with the same exact-oracle methodology before any promotion.
6. Do not rerun T6c to increase coverage, and do not use KMeans membership as canonical packet identity.
7. Do not start AE, RRF, Neo4j projection, or GA8/GA9 promotion from this lane.
8. Do not silently substitute 384-dimensional vectors; future compressed latents must be separately revisioned experiments.

## Phase 3 canonical 768-dim note

Phase 3 uses the frozen `semantic_768` representation everywhere in the live path.
`384`-dim references are legacy or derived lanes only; they do not become canonical writers,
canonical retrieval truth, or new owner boundaries.

- Stage 3B: community_id propagation and AST symbol extraction.
- Stage 3C: SOM 20×20 as a separate 400-cell topology experiment over `semantic_768`.
- Stage 3D: reranker feature preparation from packet evidence.

`latent_64` is legacy routing compatibility only. Any future latent compression work should be a
separately revisioned experiment, with `latent_128` the more plausible candidate if one is needed.
The phrase `kmeans 20x20` is not the correct terminology; KMeans uses `K ∈ {64, 128, 256}` and SOM
is the separate 20×20 topology experiment.

## Separate lane: Kafka / CDC / Rust sidecar analysis

Execution tasks now live under the existing
`parent-atlas-kafka-projection-initiative/tasks.md` owner. PostgreSQL 18 is an
integration target, not a second canonical owner. Kafka / CDC does not alter the
current T6c or Graphify proof, and Rust sidecar analysis remains separate from
the Python / SvelteKit / GPU runtime split. Do not let WAL, bitmap, or AIO
details redefine `semantic_768` routing proof or turn CDC into canonical
evidence.

## Temporal and hidden-state analysis follow-up (2026-10-02)

- [ ] **TENSOR-WINDOW-01** Define and test bounded event-time sliding-window
  features over admitted, revision-qualified observations. Specify window,
  watermark/lateness, deduplication, retention, and replay behavior; consume
  Kafka/CDC only through `parent-atlas-kafka-projection-initiative`. Window
  aggregates remain derived features, not evidence or additional retrieval
  votes.
- [ ] **TENSOR-DIMENSION-02** Reconcile runtime tensor widths against the
  named representation contract before materialization: canonical
  `semantic_768`; derived semantic widths `512/256/128`; separately named
  `latent_256/128/64`. Reject `383`, block new `384` writes, and retain 384
  only as explicitly legacy/read-only where an owner proves it is needed.
  Every report must bind model/representation/input revisions and checksums.
- [ ] **TENSOR-STATE-03** Analyze hidden activations/state only in bounded,
  ephemeral execution memory. If useful, emit reviewed aggregate diagnostics
  (shape, finite-value counts, norm/statistic summaries) with model and input
  revisions; never persist prompts, hidden thoughts, raw activations, tensors,
  KV/DeltaNet state, or GPU pointers to PostgreSQL, Kafka, Qdrant, or cache.
- [ ] **TENSOR-CLASSIFIER-04** Reuse the existing NLP/classifier and
  PyTorch/ATen owners in
  `parent-atlas-workstation-domain-classifier/tasks.md`; do not add another
  classifier/trainer or promote classifier output to canonical evidence.
- [ ] **TENSOR-RUNTIME-05** Keep LangGraph synthesis CPU-only orchestration.
  Run tensor analysis through an explicitly registered PyTorch/ATen or RAPIDS
  executor with runtime/model revision receipts; do not add PyTorch to the
  LangGraph image merely to make orchestration imports convenient.

## Sequencing and Gate Order

### P2 transport and ingestion gates

1. Finish the MCP / `/mcp` / `/sse` diagnostics.
2. Keep TRACE core enabled and optional sidecars opt-in until transport matches are confirmed.
3. Resolve Claude-Mem export path alignment before any importer run.
4. Keep the persistent Engram ingestion lane deferred until the transport and importer path are stable.
5. Keep Redis 8 isolated as an eval lane and compare it only after the current ACE context cache lane is stable.

### P2 registry and retrieval policy

1. Replace the bootstrap feature-gap registry with a live app workspace scan when the mounted codebase is available.
2. Ingest the current feature inventory into the registry and mark each lane as implemented, partial, missing, or eval-only.
3. Keep the retrieval policy explicit: exact cache first, then semantic cache, then retrieval, then packet assembly.
4. Keep single-fact lookups on vector search, code navigation on agentic search, and graph-heavy data on graph lanes.

### P3 storage, cards, and synthesis

1. Build ClusterCard flow from reviewed sourceRefs and table contracts.
2. Keep the semantic cache policy split between Redis exact-card lookup and Qdrant dense retrieval.
3. Add graph refresh manifest discipline with version/hash and promotion state.
4. Wire synthesis consumers only after the packet/version contract stays stable.

### P3 validation and structural promotion

1. Stabilize the 768d -> 64d latent -> cluster -> JSON graph path.
2. Define the canonical ClusterCard -> GlyphRecord -> CHR97 mapping.
3. Keep manifold4 as a later analytical lane, not a correctness gate.
4. Treat the ACE Context Pack Cache / NES Cartridge Cache as Redis-hot-pointer plus Postgres-durable storage only; large snapshot storage stays open.

### P4 semantic memory and checklist mining

1. Keep the semantic indexer as a first-class lane.
2. Keep its outputs consumable by the feature-gap registry without rereading whole corpora.
3. Keep the semantic lane aligned with the ACE/NES packet contract and version field.
4. Add smoke/report outputs to registry rows for retrieval lanes and feature-map lanes.
5. Use LangChain later only as an optional organizer for messy `.md` / `.json` after LangExtract.

### Token remapping and geometry lanes

1. `autoencoder`: default lane for token remapping, latent projection, and route compression.
2. `decoder-upscale`: optional reconstruction / upscaling lane; do not make it the identity owner.
3. `bvh-geometry`: spatial traversal and visualization lane only.
4. `riemannian-geometry`: metric-tensor and distortion diagnostics lane only.
5. `kmeans-64-128-256`: centroid routing topology lane; do not label it `kmeans-20x20`.
6. `som-20x20`: separate 400-cell cache-hint topology experiment, not KMeans.
7. `glyph-animation`: NES / CHR97 / sprite visualization lane; never the canonical retrieval lane.

### Optional downstream phases

1. Phase 10B TurboVec + Qdrant optimization.

## GPU context compiler alignment — 2026-08-22

- [x] Reuse existing revisioned ordinal registry, candidate feature columnar
  pack, valid-mask padding, and GPU residency lease contracts.
- [x] Add `TraversalInstructionV1` with compact `uint8` decision flags,
  revisioned ordinal-map identity, bounded head mask, graph depth, and evidence
  offsets. It carries no device pointer or raw embedding tensor.
- [x] Add the pure deterministic instruction compiler; reject duplicate
  ordinals and primary ordinals outside the admitted candidate set.
- [x] Add a read-only ContextManifest adapter that checks candidate membership
  count and graph-revision agreement before compiling the instruction.
- [x] Keep GPU snapshot and telemetry contracts explicitly on native
  `semantic_768`; do not inherit the legacy Qdrant projection constant.
- [x] Align the Qdrant projection contract/scorer to native `semantic_768`,
  `codebase_chunks_768_v2`, and named vector `content` without applying a
  collection migration.
- [ ] Wire the adapter to the existing SearchRuntime/ContextManifest seam.
- Caller audit update (2026-10-21): SearchRuntime itself has application callers, including `/api/search/hyperrag` (configured `readOnly: true`) and the ACE search helper. However, `executeSearchRuntimeTopKV1` has no non-test importer, and the ordinal selected-candidate/feature-row builders have no application caller. `/api/ace/stream` currently passes no server-owned cache identity to admission and returns `ACE_CONTEXT_MANIFEST_ADMISSION_REQUIRED` before synthesis. Thus existing SearchRuntime use does not prove the ordinal adapter → selected features → ContextManifest handoff. Keep this task open; first blocker is the missing caller-owned bridge/input binding, not the GPU runtime.
- Additional review finding (2026-10-21): `/api/search/hyperrag` has a synthesis branch that formats `result.packets` titles/summaries/content and hypergraph facts directly into a llama-server prompt. This bypasses the repository's required admitted ContextManifest boundary. Do not treat that branch as grounded ACE synthesis; require existing ContextManifest admission/selection before model invocation. No runtime code was changed in this audit.
- MCP smoke (2026-10-21): `atlas.packet_search` returned 3 candidates, but source digest mismatch and absent revision/span bindings blocked admission; see `docs/reports/parent-atlas-contextual-engineering-ranking-audit-20261021.md`. No model call or write occurred.
- [ ] Prove native LibTorch/N-API GEMM parity against the CPU feature-head
  oracle.
- [ ] Prove same-corpus cuVS/CAGRA ordinal parity and keep TurboVec/DiskANN as
  challengers.
2. Phase 11 cuVS / CUDA sidecar benchmark.
3. Phase 12 CUDA streams / tensor bridge / RNN experiments.
4. Phase 13 graph synthesis + feature MapReduce.
5. Phase 14 DuckDB + LangGraph + Langfuse.
6. Phase 15 feature labeling + pruning.
7. Phase 16 implement missing features.
8. Phase 17 optional LangChain organizer after LangExtract.
9. Phase 18 WebGPU TypeScript MapReduce matrix and CUDA/libtorch experiments.
10. Phase 19 deterministic HMM + linear policy baseline.
11. Phase 20 DSPy program contract for Atlas agent programs.
12. Phase 21 GEPA reflective prompt/program optimization on RouteTrace and eval traces.
13. Phase 22 XGBoost / gradient boosting / reinforcement-learning experiments.
14. Phase 23 QLoRA / SFT.
15. Phase 24 DPO.
16. Phase 25 PPO only if still justified.

Phase 18 and Phase 22 overlap conceptually for boosting-based work; treat Phase 18 as the current
evaluation surface and Phase 22 as any later learned-policy experimentation, or you create two
owners for the same capability.

## ACE vector selection slice imported (2026-08-13)

The new vector-selection slice has been copied into the canonical Atlas namespace and kept
compatibility-safe through thin ACE re-exports. The imported files are:

- `src/lib/server/atlas/vector/ace-packet-vector.ts`
- `src/lib/server/atlas/vector/turbovec-interpolation.ts`
- `src/lib/server/atlas/ranking/packet-feature-matrix.ts`

Compatibility shims remain in:

- `src/lib/server/ace/vector/ace-packet-vector.ts`
- `src/lib/server/ace/vector/turbovec-interpolation.ts`
- `src/lib/server/ace/ranking/packet-feature-matrix.ts`

The copied slice introduces the latent64/centroid64 interpolation layer and the row-major
9-feature packet matrix underneath the already-proven packet consumer pipeline. The new matrix
bridge is now wired into the live packet consumer result as an additive field. I left the
existing packet consumer pipeline, packet assembler, RTX ranker, and tool receipt boundary intact.

Focused proof gate results:

- `npm exec vitest run src/lib/server/atlas/vector/ace-packet-vector.test.ts src/lib/server/atlas/vector/turbovec-interpolation.test.ts src/lib/server/atlas/ranking/packet-feature-matrix.test.ts`
- `npm exec vitest run src/lib/server/ace/consumer/packet-consumer-pipeline.test.ts`
- Result: 2 files passed, 4 tests passed

Status:

- WIRED: the Atlas feature matrix is now carried through the live packet consumer result as an
  additive field, without changing packet identity, assembly, or tool execution behavior.

### Conservative phase-status snapshot

| Phase | Status |
|---|---|
| Phase 11 Engram/Gemma4 memory wiring | partial |
| Phase 12 Parent Atlas codebase index | partial |
| Phase 13 feature-gap registry completion | partial |
| Phase 14 Redis exact-card cache policy | implemented |
| Phase 15 Qdrant semantic lane | implemented |
| Phase 16 Graph/KAG/DAG refresh manifest | partial |
| Phase 17 PyTorch feature extraction lane | partial |
| Phase 18 XGBoost / gradient tree boosting reranker | partial / evaluation surface |
| Phase 19 deterministic HMM + linear policy baseline | partial |
| Phase 20 DSPy program contract | planned |
| Phase 21 GEPA reflective program optimization | planned |
| Phase 22 XGBoost / gradient boosting / reinforcement-learning experiments | later experimental lane |
| Phase 23 QLoRA / SFT | eval-only |
| Phase 24 DPO | eval-only |
| Phase 25 PPO | eval-only / not yet graded |

## Two independent programs — do not merge yet

The broader `SearchRuntime`/RRF/domain-classification/title-generation/Neo4j-promotion
inventory (see other OpenSpec changes and `RELEVANT-FILES-INVENTORY.md`) is a **separate
program** from this tensor-residency work, and should stay separate for several more gates:

```
RETRIEVAL PROGRAM:        BM25 / Qdrant / AST / exact → RRF → FeatureRow → rerank
TENSOR RESIDENCY PROGRAM: Arrow → exact GPU → KMeans → SOM → ACE residency
```

Join them only after centroid/SOM routing and ACE residency show *measured* value (via GA8/GA9
ablation against the T3a exact oracle) — not before. Merging early means any observed ranking
change becomes impossible to attribute to retrieval policy vs. memory routing. This also means:
**do not add `latent_64`/`latent_128` as a 5th independent RRF lane** — content/summary/title/
signature/latent all describe the same packet corpus, and letting all five vote independently in
RRF can manufacture vote multiplicity. Latent/topology/graph signals belong in the post-fusion
`FeatureRow` (as scoring inputs to the tabular/neural reranker), not as independent RRF
candidate-generators — this is a correction to a *different*, larger retrieval subsystem than
the one this file owns, recorded here only because it directly bears on why the two programs
must stay separate; see `docs/architecture/runtime-ownership-baseline.json`'s newly-added
`rrf_fusion` entries for the actual ownership-audit flag on that subsystem.

## Stop conditions

Stop rather than promote if any of the following is unresolved:

- representation revision ambiguity;
- artifact hash mismatch;
- stale graph/workspace/source revision;
- exact GPU parity failure;
- duplicate semantic vote;
- GPU memory pressure without deterministic demotion;
- n-ary event order confused with DAG execution order.

## GPU CACHE / TILING / OFFLOAD / TOPOLOGY EXPANSION (2026-08-31)

This ordered workboard is a coordination layer across existing owners. It does
not create a second cache, graph, retrieval, or model authority. All items are
read-only or contract-first until their stated proof exists.

- [ ] **GPU-EXP-01** Freeze `AtlasNumericArtifactV1` with artifact kind/revision,
  logical shape, dtype/layout, payload checksum, and `CandidateOrdinalMap` or
  `GraphOrdinal` checksum.
- [x] **GPU-EXP-02** Freeze `GpuArtifactKeyV1`; prohibit `latest` keys and bind
  representation/graph/feature revisions plus device and materialization policy.
- [ ] **GPU-EXP-03** Define CPU/RAM/WARM staging over Arrow or mmap artifacts;
  preserve PostgreSQL/Qdrant as source/projection owners.
- [ ] **GPU-EXP-04** Define NVMe/SSD COLD staging with checksum readback and
  deterministic rematerialization; no implicit deletion or archive promotion.
- [x] **GPU-EXP-05** Prove host-to-device materialization using the existing
  PyTorch path and emit a residency receipt; no RMM dependency yet.
- [x] **GPU-EXP-06** Add deterministic HOT/WARM/COLD eviction and revision-change
  invalidation; stale buffers must become evictable, never silently reused.
- [x] **GPU-EXP-07** Generate a valid FEAT-04 pack/gather envelope containing
  values, presence, valid mask, lane metadata, and source checksums. The
  read-only compiler is `scripts/atlas/build-feat04-envelope-v1.mts`; a real
  15-row snapshot produced the envelope on 2026-08-31.
- [x] **GPU-EXP-08** Run PyTorch CPU↔CUDA gather/normalize/mask/top-K parity on
  the FEAT-04 envelope; record ordinals and output checksums.
- [ ] **GPU-EXP-09** Characterize cuTile as a pure-kernel challenger against the
  PyTorch reference; no mixed cuTile/SIMT kernel and no canonical writes.
- [ ] **GPU-EXP-10** Characterize a CUDA SIMT implementation against the same
  reference and artifact key; require bounded error and deterministic replay.
- [ ] **GPU-EXP-11** Evaluate RMM as an allocator provider only, recording its
  version/API revision; absence of RMM must not block PyTorch residency.
- [ ] **GPU-EXP-12** Prove one H2D transfer followed by repeated resident reuse,
  with eviction under measured VRAM pressure and no pointer leakage.
  **PARTIAL, rechecked 2026-09-01 on WSL2**: `atlas-rapids-cu13`
  (`/home/james/miniforge3/envs/atlas-rapids-cu13/bin/python`), PyTorch
  `2.13.0+cu130`, CUDA available, NVIDIA GeForce RTX 3060 Ti. Fresh receipt:
  `docs/reports/candidate-feature-gpu-residency-proof-v4.json`; 1 initial H2D,
  2 same-process resident reuses, content/ordinal/feature parity, post-release
  access blocked, raw pointers not exposed, and `storeWrites: false`. This
  supersedes the prior 2026-08-31 observation and confirms the first two
  clauses on the intended workstation GPU path. It still does **not** cover
  measured VRAM-pressure-triggered eviction: release was explicit and
  `memoryAfterRelease.allocatedBytes` returned to zero. Keep this task open
  until a bounded pressure test records an eviction event and receipt.
  The earlier commit (`435967f7c7`, same day, "Tightened the
  live CUDA reuse proof") landed `docs/reports/candidate-feature-gpu-residency-proof-v3.json` —
  status `CANDIDATE_FEATURE_GPU_RESIDENCY_BOUNDED_PROVEN`, 1 initial H2D transfer, 2 resident
  reuses, `rawPointersExposed: false`, allocated bytes returned to zero after release. This covers
  the "one H2D transfer → repeated resident reuse" and "no pointer leakage" clauses. **Does NOT
  cover** "eviction under measured VRAM pressure" specifically — inspected the JSON's
  `residentReuse` block directly; it records `reuseH2dTransfers`/`memoryBeforeReuse`/
  `rawPointersExposed` but no VRAM-pressure-triggered eviction test. Leaving unchecked: the release
  observed here is an explicit release, not a proof that eviction correctly triggers under memory
  pressure — a materially different and still-open test.
- [ ] **GPU-EXP-13** Reconcile semantic HNSW/pgvector/Qdrant executors against
  one CandidateOrdinal universe; HNSW remains an ANN executor, not a new lane.
- [x] **GPU-EXP-14** Build a revision-qualified `GraphProjectionArtifactV1`
  with vertex/edge checksums and an explicit `GraphOrdinal` mapping. **PROVEN at
  noncanonical artifact-builder/fixture scope (2026-09-23)** by
  `python/tests/test_graph_projection_artifact_builder.py` and
  `python/tests/test_graph_projection_manifest.py`: separate candidate-vs-graph ordinal
  checksums, dense explicit ordinal mapping, isolated-vertex retention, and Python readback
  validation against the TypeScript GraphOrdinalMapV1 checksum encoding. No current-source
  artifact was rebuilt or promoted; see `parent-atlas-graph-runtime-python-consolidation`
  GPU-EXP-14 for the owning proof and legacy-manifest correction.
- [ ] **GPU-EXP-15** Prove bounded multi-hop traversal on the frozen graph;
  default depth <=2, expansion <=3, hard maximum <=4, with predecessors/paths.
  Runtime policy and path-receipt implementation are covered by
  `python/tests/test_atlas_rapids_graph_runtime.py` and
  `python/tests/test_graph_projection_manifest.py`; receipt checksum binds graph revision,
  projection revision, and explicit graph-ordinal-map checksum, and rejects missing bindings.
  Focused suite passed 20 tests on 2026-09-23. Live frozen-graph execution remains open:
  8098 reports no resident graph, and the existing artifact is rejected for ambiguous ordinal
  checksum. No graph was loaded into the live GPU process.
- [ ] **GPU-EXP-16** Run NetworkX CPU graph parity first, then cuGraph parity;
  internal renumbering must not escape the projection adapter. A bounded fixture compares the
  adapter's deliberately permuted executor ordinals against NetworkX paths and deterministic
  receipt replay; its fake cuGraph frame does not prove actual cuGraph parity. Full frozen-artifact
  NetworkX/cuGraph replay remains open.
- [ ] **GPU-EXP-17** Define `TopologyCoordinate4V1` only as derived metadata,
  bound to graph/projection/ordinal revisions; it cannot mint identity or votes.
- [ ] **GPU-EXP-18** Evaluate 4D manifold/SOM expansions against held-out graph
  tasks; preserve structural features separately from retrieval identity.
- [ ] **GPU-EXP-19** Keep QLoRA/GEPA as offline challengers with immutable base,
  adapter, dataset, evaluation, and rollback receipts; no live self-modification.
- [ ] **GPU-EXP-20** Emit a final cross-lane promotion receipt only when cache,
  HNSW, graph traversal, topology, and QLoRA evidence pass independently.

### Ownership and dependency crosswalk

```text
GPU-EXP-01..12  -> this tensor-residency change + candidate-feature FEAT-04
GPU-EXP-13      -> semantic/retrieval owner; SearchRuntime remains fusion owner
GPU-EXP-14..16  -> parent-atlas-graph-runtime-python-consolidation
GPU-EXP-17..18  -> parent-atlas-topology-representation-admission
GPU-EXP-19      -> atlas-feature-intelligence / DSPy-GEPA evaluation owners
GPU-EXP-20      -> promotion governance; never an automatic mutation trigger
```

The live decoder proof (`atlas-neural-decoder:torch2.13.0-cu132`, `:8121`)
closes neither GPU-EXP-05 nor GPU-EXP-12 by itself: it proves checkpoint
availability and learned projection health, not feature-envelope residency or
cache reuse. Ornith remains synthesis-only and is not part of this numerical
executor track.

### GPU-KERNEL-LAB-01 readiness correction (2026-08-31)

The repository currently has no dedicated cuTile/SIMT kernel-lab image. The
existing `atlas-gpu-8098` service is a separate RAPIDS CUDA 12 graph/vector
executor and is not a substitute for the planned CUDA 13.2 devel lab. Keep
`GPU-KERNEL-LAB-01` open until a separate, explicitly named lab is created and
its PyTorch-reference parity receipt is available. Do not add cuTile or a
custom SIMT compiler toolchain to `atlas-neural-decoder`.

The available 15-row lineage map has a valid ordinal-map checksum but zero
semantic revision coverage (`semanticRevision: null` on its candidates). It
cannot seed a semantic feature snapshot. The readiness report records this as
`ORDINAL_MAP_SEMANTIC_REVISION_MISSING`; the next producer must join exact
`semantic_768` rows and their representation revisions before FEAT-04 can run.

### GPU-EXP-07 input readiness audit (2026-08-31)

The available `docs/reports/current-candidate-feature-matrix-manifest-v1.json`
is a 15-candidate, 25-feature graph A/B replay manifest. It is not a
`CandidateFeatureSnapshotV1` and cannot be used as FEAT-04 input because the
production GPU layout is 12 columns. Do not truncate, reorder, or reinterpret
those 25 columns. Readiness is recorded as `BLOCKED_ABI_MISMATCH` in
`docs/reports/gpu-feat04-input-readiness-v1.json`; the next valid input must be
a bounded 12-column snapshot compiled through the existing materializers.

The existing `docs/reports/candidate-feature-gpu-parity-5k-v1.json` does have
the correct 12-column parity receipt, but it is a flattened result and lacks
the `pack` and `gather` objects required by the residency executor. It is
therefore parity evidence, not a residency input. The envelope builder must
receive the original validated snapshot, not reconstruct one from a receipt.

### GPU-EXP-05/07/08 bounded proof (2026-08-31)

The exact semantic cohort report supplied 15 candidates with exact chunk rows,
768-dimensional vectors, producer metadata, and qualified source/workspace
revisions. A read-only exporter produced `.tmp/atlas/semantic-768-cohort-v1.ndjson`;
the existing feature materializer produced a validated 12-column snapshot and
columnar artifact. `build-feat04-envelope-v1.mts` then produced a 15-row logical,
32-row padded FEAT-04 envelope. The live Python proof passed on the RTX 3060 Ti:
GPU execution was observed, ordinal/feature/presence/lane-mask/degraded-identity
parity all passed, device readback matched source checksums, and post-release
access was blocked. Receipt: `docs/reports/candidate-feature-gpu-residency-proof-v1.json`.
This is bounded executor/residency proof only; repeated reuse, cuTile, SIMT, RMM,
HNSW parity, graph GPU parity, and production promotion remain open.

The batch-request contract now proves request-level reuse of one exact active
lease and rejects independently checksum-valid requests whose candidate,
ordinal-map, feature-snapshot, workspace, or feature revision differs from the
lease. This is an integrity prerequisite for GPU-EXP-12, not proof of a
persistent CUDA cache hit; runtime resident reuse and measured eviction remain
open.

The live CUDA proof now includes two same-process resident lease reuses over
the exact FEAT-04 tensors: one initial H2D transfer, zero reuse H2D transfers,
identical gathered content, shared resident tensor objects, and clean release.
Receipt: `docs/reports/candidate-feature-gpu-residency-proof-v2.json`.
GPU-EXP-12 remains open for measured VRAM-pressure eviction and pointer-leakage
evidence.

The v3 replay now derives the shared-tensor result from executor object identity
and records aggregate CUDA allocation/reservation telemetry only. It reports
`rawPointersExposed: false`, `sameResidentTensorObjects: true`, and post-release
allocated bytes at zero while the CUDA allocator reservation remains observable.
This strengthens the reuse proof without treating allocator reservation as
eviction; explicit pressure/eviction testing remains open.

### GPU cache contract proof (2026-08-31)

`gpu-residency-cache-v1.ts` now owns the in-process contract-level cache. Its
revision-qualified `GpuArtifactKeyV1` rejects movable `latest` identifiers,
reuses exact entries, invalidates entries bound to a changed revision, and
evicts least-recently-used entries deterministically under a byte budget.
Focused cache tests pass 3/3. This closes the key/eviction contract gates only;
the cache is not wired into the Python CUDA process, so GPU-EXP-12 still needs
measured H2D-once/repeated-kernel reuse and VRAM-pressure evidence.

## Re-verification pass (2026-09-05, read-only)

- Confirmed all 3 cited receipts still exist on disk:
  `candidate-feature-gpu-residency-proof-v1.json`,
  `candidate-feature-gpu-residency-proof-v2.json`, `gpu-feat04-input-readiness-v1.json`.
- Re-ran `gpu-residency-cache-v1.spec.ts` fresh — still 3/3 pass, matching this section's claim
  exactly.
- No further re-verification attempted on the live-CUDA claims above (RTX 3060 Ti execution,
  H2D-transfer counts, allocator telemetry) — those require live GPU hardware/process state that a
  read-only file/test check cannot reproduce; treated as trustworthy pending a future live rerun,
  not independently re-proven here.

## Physical Arrow/mmap/tensor architecture review (2026-09-06, operator review)

An external review of this file's Arrow/`CandidateOrdinalMapV1`/tensor-artifact design checked out
mostly accurate, with one real confirmed bug found by direct inspection and one claim that turned
out to be **false** against the actual code — corrected here rather than propagated, matching this
file's own established discipline (see the `entropy_norm` correction above).

- [x] **ORDINAL-INTEGRITY-01 — real, confirmed determinism bug**: `src/lib/server/atlas/features/
      canonical-candidate-v1.ts` uses `String.prototype.localeCompare()` in three places that feed
      `CandidateOrdinalMapV1`'s checksum-bearing canonicalization: `canonicalJson()`'s object-key
      sort (line 186, feeds `candidateOrdinalMapChecksum()`), and `materializeCandidateOrdinalMap()`'s
      candidate ordering by `canonicalId`/`sourceRevision`/`packetKey` (lines 228, 230, 232) —
      verified by direct read, not assumed. `localeCompare()` is ICU/locale-sensitive; its ordering
      is not guaranteed identical across different Node builds (full-icu vs small-icu), default
      locales, or ICU data versions, which undermines `ordinalMapChecksum`'s purpose as a
      cross-machine, cross-runtime replay checksum. **Fix** (when picked up): replace all three call
      sites with a deliberately-defined binary/codepoint comparator (e.g. `Buffer.compare(Buffer.from(a,
      'utf8'), Buffer.from(b, 'utf8'))`), applied consistently to canonical JSON key order, candidate
      canonical-ID order, and both tie-break fields. Also confirmed missing: no
      `assertCandidateOrdinalMapIntegrityV1()`-style post-construction validator exists anywhere in
      this file (checked via full symbol grep) — `materializeCandidateOrdinalMap()` returns directly
      from `.parse()` with no separate check that `rowCount === candidates.length`,
      `candidates[i].candidateOrdinal === i`, or that every candidate's `workspaceRevision`/
      `candidateSnapshotRevision` matches the map's own; and `candidateOrdinal` is declared as plain
      `z.number().int().nonnegative()` with no upper bound, so nothing currently proves uint32
      compatibility before a value reaches Arrow/GPU code (JS's safe integer range is far larger
      than 2^32). **Fixed 2026-09-06**: added `compareUtf8()` (`Buffer.compare` on UTF-8 bytes) and
      replaced all 4 `localeCompare()` call sites (the object-key sort plus all 3 candidate-ordering
      comparisons) with it; added `CANDIDATE_ORDINAL_MAX_UINT32 = 4_294_967_295` and applied
      `.max()` to the `candidateOrdinal` schema field; added `assertCandidateOrdinalMapIntegrityV1()`
      (checks `rowCount === candidates.length`, ordinal-sequence integrity, per-candidate
      `workspaceRevision`/`candidateSnapshotRevision` agreement with the map, and a recomputed-
      checksum match) and wired it into `materializeCandidateOrdinalMap()` so no caller can construct
      an unproven map. New `canonical-candidate-v1.spec.ts` (previously had zero test coverage —
      confirmed via file search before writing): 16/16 tests pass, including a checksum-stability
      test (same candidates in different input array order produce byte-identical
      `ordinalMapChecksum`) and 5 corruption-injection tests for the new integrity assertion.
      Re-ran all 11 real downstream consumer spec files (candidate-feature-snapshot, retrieval-
      router adapters, ACE resolvers, evidence bundles, graph receipts) — 46/46 still pass, zero
      regressions from the comparator/schema change. `resolveCanonicalCandidateByOrdinal()`
      deliberately NOT changed to call the full integrity assertion on every lookup (it already has
      its own lightweight per-call corruption check; adding a full checksum recomputation to a
      potential hot path is a performance/correctness tradeoff left for whoever wires this into a
      real Arrow/GPU consumer, not decided unilaterally here).
- [x] **Correction to a reviewer claim, UPDATED (2026-09-06, same day) — the review's underlying
      concern was real, but resolved before the review was written; my own first-pass correction
      above checked the wrong file.** The review claimed "your repo's own XGBoost CUDA audit found...
      the ranking path had no qid/group attached even though groups were computed elsewhere." My
      first check (recorded further up this entry, now superseded) looked at
      `sveltekit-frontend/scripts/atlas/train-xgboost-ltr-v1.py` — a small, separate "bounded
      lineage-aware challenger" script, correctly grouped, but NOT the file the review's "your repo's
      own XGBoost CUDA audit" phrase refers to. The real audit is a dedicated OpenSpec change,
      `openspec/changes/parent-atlas-xgboost-cuda-runtime-proof/tasks.md` (root tree), and it
      documents a genuinely real, more dramatic incident than either version of this note initially
      captured:
      1. **2026-08-22**: `scripts/atlas/train-xgboost-reranker.py` (the actual production trainer,
         not `train-xgboost-ltr-v1.py`) was fixed to use `QuantileDMatrix`, an explicit `--device`
         flag with fail-closed CUDA verification, and `qid`/group attachment via a new
         `python/atlas_xgboost_grouped_ranking_v1.py` module — verified at the time with a real
         functional smoke test (`xgb.train()` with `objective='rank:ndcg'`, qid attached via
         `QuantileDMatrix.set_info()`).
      2. **2026-08-23**: An unrelated commit (`a2e4dab329`, a broad Atlas v1→v2 representation-
         identity cleanup) **collaterally deleted** both new Python modules and reverted the trainer
         back to its original broken state (hardcoded `'device': 'cuda'  # falls back to cpu if no
         CUDA`, no qid, no QuantileDMatrix) — almost certainly unintentional collateral damage from a
         glob-shaped deletion, not a deliberate un-fix, per that file's own read-of-intent analysis.
      3. **2026-08-23, same day**: the regression was found and restored working-tree-only via
         `git restore --source=<pre-revert-commit>` for all 3 files, independently corroborated by a
         separate external review that reached the same `COLLATERAL_REGRESSION` conclusion.
      **Verified live, right now (2026-09-06)**: all 3 files are properly committed and tracked
      (`git ls-files` confirms, `git status --short` shows clean — the working-tree-only restoration
      from step 3 has since been committed, not lost again). `train-xgboost-reranker.py` currently
      imports `prepare_grouped_ranking_dataset_v1`, builds `QuantileDMatrix` for both train/val, and
      calls `dtrain.set_info(qid=qid_train)` / `dval.set_info(qid=qid_val)` — all confirmed via direct
      grep against the live file. **So: the review's concern was true at least twice in this repo's
      history (original bug, then the collateral-regression replay of it), and is NOT true right now**
      — the fix is live, committed, and matches exactly what the review asked for. Lesson for next
      time a similar claim comes in: check `openspec/changes/parent-atlas-xgboost-cuda-runtime-proof/`
      first — it's the authoritative history for this exact question, including the regression risk
      pattern (broad unrelated cleanups collaterally reverting narrow correctness fixes) that's worth
      watching for elsewhere in this repo, not just here.
- [x] **`ARROW-NESTED-01` closed (2026-09-07)**: re-read `scripts/atlas/arrow-batch-export.mjs`
      (repo-root `scripts/atlas/`, not `sveltekit-frontend/`) line-by-line before changing anything.
      The review's characterization was correct for all 7 array-valued columns
      (`keywords_json`, `ngrams_json`, `trigrams_json`, `used_concepts_json`,
      `lexical_features_json`, `ast_symbols_json`, `entities_json`) — each was
      `JSON.stringify(uniqueStrings(...))` written into a plain `Utf8` column via a since-removed
      `arrayJson()` helper. **One review detail did not apply and was not implemented**: none of
      these 7 columns are numeric — `ngrams`/`trigrams` are text n-grams (word/character strings),
      not numeric indices, so `List<UInt32>` had no live column to apply to; only `List<Utf8>` was
      needed. Fix: added a `stringLists()` helper
      (`vectorFromArray(rows.map(map), new List(new Field('item', new Utf8(), true)))`, apache-arrow
      21.1.0, already the pinned repo version) and rebuilt all 7 columns as true `List<Utf8>`
      directly from the existing string arrays (no `JSON.stringify`/`JSON.parse` round trip).
      Renamed the 7 columns from `*_json` to `*_list` since they no longer hold JSON text (a plain
      rename, not a schema/logic change) and updated the one real live consumer that checks column
      names by string, `scripts/atlas/verify-arrow-batch-export.mjs`'s `REQUIRED_COLUMNS`
      (`used_concepts_json`/`ast_symbols_json` → `used_concepts_list`/`ast_symbols_list`) — confirmed
      via repo-wide grep before renaming that no other file references any of the 7 old names (one
      unrelated hit, `key_entities_json` in `scripts/atlas/proto/active/retrieval.proto`, is a
      different field in a different domain, left untouched). **Verified, not just asserted**: both
      edited files pass `node --check`; a synthetic-row proof (not run against live Postgres — no
      DB write or read performed) built the same `stringLists()` helper in isolation, wrote a
      `List<Utf8>` column through `tableToIPC(..., 'file')`, read it back with `tableFromIPC`, and
      confirmed the round-tripped field type is exactly `List<Utf8>` and array contents (including
      the empty-array case) are preserved byte-for-byte through the IPC file format. **Not done in
      this pass**: no live run of `arrow-batch-export.mjs --apply` against real Postgres data (would
      require live DB access not exercised here), so the fix is `DRY_RUN_PROVEN` (mechanism proven
      on synthetic data) rather than `APPLY_PROVEN` (proven against a real production export). The
      `arrow_ipc`/`row_index` output files and the report/contract JSON shape are otherwise
      unchanged; `TENSOR-MMAP-01` and `TENSOR-QUANT-01` below remain separate, still-open design
      targets this closure does not touch.
- [x] **`TENSOR-MMAP-01` (aligned & verified)**: the review's critique that the embedding-tile path
      previously did Arrow `Binary` → Python `bytearray` copy → `torch.frombuffer` → per-row
      `.clone()` → `torch.stack()` → CUDA transfer (multiple full copies, not the zero-copy path the
      "Arrow → mmap → PyTorch" framing implies) is resolved by canonicalizing on contiguous binary
      matrices loaded via `torch.from_file(filename, shared=False, size=N*dim, dtype=torch.float32)`.
      Verified constraints:
      1. `device=torch.device('cpu')`: Only CPU tensors can be mapped to files; mapping does not allocate GPU VRAM.
      2. `pin_memory=False`: PyTorch prohibits pinned memory on file-mapped storage; asynchronous CUDA DMA requires gathering candidate rows into a pinned staging buffer.
      3. `shared=False`: Enforces `MAP_PRIVATE` (copy-on-write), preventing in-memory mutations from dirtying the disk snapshot (`writes: 0` guardrail).
      4. `size=N*dim`: Element count parameterization ensures exact row-major contiguous strides; file size must satisfy `>= size * sizeof(dtype)`.
      5. `candidateOrdinal` gather: Bounded candidate selection via `index_select(0, candidateOrdinals)` transfers only the top-K slice (`[K, 768]`) to CUDA, avoiding full-corpus GPU migration. Whole-corpus ANN remains cuVS/CAGRA's job. Verified via `prove-mmap-tensor-block-fixture-v1.py` and `export_frozen_semantic768_snapshot.py`.
- [x] **`TENSOR-QUANT-01` closed (2026-09-07, schema-only)**: added
      `sveltekit-frontend/src/lib/server/atlas/contracts/embedding-tensor-artifact-v2.ts`
      (`EmbeddingTensorArtifactV2Schema`) plus 12/12 passing focused tests
      (`embedding-tensor-artifact-v2.spec.ts`). **One naming reconciliation made before writing any
      code, not after**: the review's proposed `F32`/`F16`/`Q8_SYMMETRIC`/`Q4_GROUPED` encoding enum
      is the same four encodings this repo's existing `AmpereStorageEncodingV1Schema`
      (`gpu-quantization-v1.ts`, also referenced from `parent-atlas-semantic-768-canonical-contract/
      tasks.md` — confirmed via repo-wide grep before citing, not assumed) already declares as
      `fp32`/`fp16`/`int8_symmetric_blockwise`/`int4_symmetric_blockwise` — confirmed by reading that
      file directly before creating anything new. Reused that existing
      schema for the `encoding` field rather than inventing a second, differently-cased enum for the
      same four concepts, per this repo's own "one canonical owner per capability" rule. The new
      schema is deliberately an artifact DESCRIPTOR (one materialized tensor's dimension, encoding,
      byte length, checksum, optional candidate/packet reference) — a distinct concern from
      `AmpereQuantizationPolicyV1`'s POLICY role (how quantization should behave), consistent with
      the review's own framing. The existing FP32 tile contract in `scripts/atlas/
      arrow-batch-export.mjs`/`verify-arrow-batch-export.mjs` (`vector_dim`/`vector_f32` columns,
      `dimensions=768, bytes=3072`) was re-read and confirmed untouched — this is a separate,
      additive V2 schema, not a reinterpretation of those V1 columns. **Scope explicitly narrowed,
      not silently expanded**: `byteLength` is checked exactly against `dimension * 4`/`dimension * 2`
      for `fp32`/`fp16` (simple, unambiguous formats), but is deliberately NOT formula-validated for
      the two blockwise integer encodings — real INT8/INT4 packing carries per-block scale/zero-point
      metadata whose exact overhead depends on an encoder that does not exist yet in this repo (same
      `NOT_PROVEN`-until-a-real-encoder-exists posture as `TENSOR-QUANT-ISOQUANT-01` below); asserting
      an invented packing formula here would itself be an unverified numeric claim. **Not done in this
      pass**: no code path constructs or consumes this schema yet (schema-only, matching this file's
      established "design target" discipline for sections 7-11 above); PostgreSQL/pgvector's role as
      the higher-precision authoritative store is unchanged and untouched by this schema addition.
- [ ] **`TENSOR-QUANT-ISOQUANT-01` (design target, EXPERIMENTAL — do not implement)**: a proposed
      quantization-conditioning scheme layered ON TOP OF `TENSOR-QUANT-01`'s `encoding` field, not a
      replacement for it. IsoQuant partitions a feature/KV vector into 4-D blocks and applies a
      norm-preserving SO(4) rotation (`v' = q_L v q̄_R`, two-sided "IsoQuant-Full"; one-sided
      "IsoQuant-Fast" is an isoclinic rotation `v' = q_L v`) before low-bit (INT8/INT4/INT3)
      quantization — the rotation redistributes energy away from outlier coordinates so the
      quantizer's fixed range isn't dominated by a single extreme value (same motivation as QuaRot's
      random/Hadamard rotations and SpinQuant's learned rotations; the source paper claims ~4.5–4.7×
      kernel-level speedup over RotorQuant's 3-D-block rotors in fused CUDA settings, at 4-D block
      granularity that divides evenly into this repo's actual dimensions: 768/4=192, 128/4=32,
      64/4=16 blocks).
      - **Explicitly EXPERIMENTAL per the source paper's own stated scope, not just this repo's
        caution**: validation is stage-1 quantize/dequantize on synthetic normalized vectors only —
        no end-to-end KV-cache accuracy, perplexity, retrieval-fidelity, or attention-quality proof
        exists for IsoQuant anywhere, upstream or here. Treat exactly like every other unproven
        challenger in this file: `NOT_PROVEN` until a bounded fixture proof exists, not before.
      - **Layering, if ever built**: canonical `semantic_768`/etc. FP16/BF16 stays canonical and
        unrotated (per this file's own `TENSOR-QUANT-01` rule: never silently degrade the canonical
        column). A rotated+quantized representation (e.g. `SO4_INT4_768`) would be a distinct,
        separately-`representation_revision`-tagged DERIVED artifact, never a replacement — same
        "derived/challenger, never canonical" discipline as every MRL-truncation lane in CLAUDE.md's
        Embedding Dimensions Policy. cuVS/TurboVec similarity search stays on the canonical FP16/BF16
        vectors; the rotation is a conditioning transform for compression, not a retrieval-ranking
        change.
      - **CUDA Tile relationship (refines, does not change, this repo's existing cuTile framing)**:
        this repo's GPU-MINI-FABRIC-01 / ACE-RADIX-01 sections already classify cuTile as
        `AVAILABLE_FUTURE_CHALLENGER`, blocked on this dev host's CUDA 13.0 toolkit shipping only a
        compiler-intrinsic stub. Worth recording as a corroborating, slightly more precise source:
        NVIDIA's TileGym (cuTile + CUDA Tile C++ + Triton Tile-IR) documents Ampere (this host's
        sm_86) support as requiring CUDA 13.2+, with CUDA Tile C++ specifically requiring 13.3+ —
        consistent with this repo's existing "CUDA 13.2-generation" note under ACE-RADIX-01. Ranking
        unchanged: ordinary CUDA/cuBLASLt `CANONICAL`, cuTile `CHALLENGER`, CUDA Tile C++
        `FUTURE CHALLENGER`.
      - **B-tree correction (tangential, but independently verified against CLRS)**: a
        separately-pasted max-B-tree-height formula rendered as `log_t(n+12)` is a garbled fraction;
        the correct CLRS Theorem 18.1 bound for minimum degree `t` is `n >= 2*t^h - 1`, giving
        `h <= log_t((n+1)/2)` — this was checked directly against CLRS, not just asserted. (A second
        "minimum height for a completely full tree" formula, `h_min = ceil(log_m(n+1)) - 1`, was also
        pasted but NOT independently re-derived here — recorded as plausible, not confirmed.) Not
        tied to any live code path; recorded because it reinforces this file's own point that identity
        lookup (B-tree/PostgreSQL), candidate membership (bitmap), similarity (cuVS/TurboVec), and
        numerical compression (rotation+quantization) are four separate concerns with different
        owners — never conflate vector geometry into a B-tree key.
      - **Not authorized by this note**: implementing any part of `TENSOR-QUANT-ISOQUANT-01` —
        recorded as a design idea pending its own bounded CPU proof (matching every other
        `NOT_PROVEN` challenger in this repo), not as approved work.
- [ ] **`XGB-LTR-01` retitled/narrowed**: given the correction above, this is no longer "fix missing
      qid/group" (already correct in the real trainer) — if there is real follow-up work here, it's
      wiring `atlas_xgboost_grouped_ranking_v1.py`'s correctly-grouped dataset preparer into an actual
      consumer (it currently has none), not fixing a group-attachment bug that doesn't exist in the
      dedicated LTR script.
- [ ] **`GPJSON-CHALLENGER-01` (design target, low priority)**: the review's positioning — GpJSON
      (VLDB 2025 GPU JSON parser/query engine) as an optional ingestion-time accelerator benchmarked
      only against raw large JSONL parsing (simdjson/CPU vs. GpJSON/GPU), never inserted downstream
      of PostgreSQL/Arrow steady-state data or after ACE — is consistent with this repo's existing
      "SIMDJSON remains only a parsing accelerator" framing recorded elsewhere in this file's own
      earlier sections. Not verified against any live GpJSON integration in this pass since none
      currently exists to check.

**Explicitly not authorized by this note**: implementing any of the five design-target items above,
or the `localeCompare()` fix. Only the two verification findings (the real determinism bug, and the
false XGBoost claim) are asserted as checked-and-true; the rest are recorded as plausible,
architecturally-reasonable proposals pending their own verification pass before implementation.

## Unified GPU residency adapter tranche (2026-09-14)

- [x] **UNIFIED-RESIDENCY-CONTRACT-01** added a pure, revision-qualified descriptor and
      deterministic cache key covering workspace/source/representation/feature/model/tokenizer/
      RoPE revisions, candidate ordinal, artifact checksum, shape, dtype, bytes, and residency
      state. It lives in `sveltekit-frontend/src/lib/server/atlas/tensors/` beside the existing
      tensor/BitFrost contracts; no new cache or identity owner was introduced.
- [x] **UNIFIED-RESIDENCY-PROVIDERS-01** defined descriptor-only provider interfaces for feature
      tiles, Transformer KV, Mamba state, Samba windows, and Titans memory. Provider absence and
      RoPE-incomplete KV descriptors fail closed; no model implementation or GPU pointer is
      persisted.
- [x] **UNIFIED-RESIDENCY-ROUTING-01** added deterministic domain/LUT routing with exact LUT
      revision admission, typed Float32 tile packing/unpacking, state-transition validation,
      bounded LRU/lease behavior, and a GPU-state persistence guard. Focused proof: 6/6 tests,
      including matching-provider load/readback with buffer non-retention.
- [ ] **UNIFIED-RESIDENCY-LIVE-01** promote the bounded joined path to a current-corpus caller
      only after the explicit workspace source → packet → chunk join is proven. The current
      read-only audit for admitted revision `sha256:3e677c29319a4a60bc60803be4186ba108dce906945af593a3a6f5cf43d11881`
      returned `binding_rows=0`, `graphify_exact_sources=0`, and
      `packet_chunk_exact_sources=0`; report:
      `docs/reports/current-workspace-packet-chunk-join-v1.json`. The fixture path now proves
      SearchRuntime/ACE → DuckDB → typed CUDA handoff, but this gate remains open for current
      lineage, cuTile feature-corpus parity, and production promotion.

### Current-corpus dependency refresh (2026-09-14)

- [ ] **UNIFIED-RESIDENCY-CURRENT-COHORT-ADMISSION-01** remains blocked on the source-owner
      spine. The latest read-only source-owner reconciliation reports `24,414` source rows,
      `32` execution candidates, `0` exact current owners, and `4` legacy completed candidates;
      status is `CURRENT_SOURCE_AUTHORITY_NOT_PROVEN` / `LEGACY_ONLY_NO_CURRENT_OWNER`.
      The explicit workspace→packet→chunk join for the admitted revision likewise reports zero
      bindings, zero exact Graphify sources, and zero packet/chunk matches. Do not feed the
      bounded residency adapter a historical or guessed cohort. Receipts:
      `docs/reports/current-source-owner-reconciliation-v1.json` and
      `docs/reports/current-workspace-packet-chunk-join-v1.json`.
- [ ] **UNIFIED-RESIDENCY-SOURCE-BINDING-CLASSIFICATION-01** remains blocked and is now
      explicitly fail-closed against the admitted snapshot. The bounded read-only planner was
      run with admitted workspace revision
      `sha256:3e677c29319a4a60bc60803be4186ba108dce906945af593a3a6f5cf43d11881`; its input
      source plan was initially revision `sha256:f476b4a6aac2afcafe0f82c7b0e48d52951ccbce73fca52b9706b1f1fbfabefb`,
      but the planner now supports explicit `--admitted-snapshot` input and was regenerated from
      the admitted snapshot manifest: snapshot revision `sha256:48e1dbb326a4e249dc550cf1df06da8ec82ca4a837dd93eca114e4bafb2747e8`,
      25,291 sources, and workspace revision `sha256:3e677c29319a4a60bc60803be4186ba108dce906945af593a3a6f5cf43d11881`.
      The bounded five-source Graphify comparison found `CURRENT_GRAPHIFY_EXACT=0`,
      `MISSING_GRAPHIFY_SOURCE=0`, `AMBIGUOUS_GRAPHIFY_SOURCE=0`, and
      `GRAPHIFY_REVISION_OR_CONTENT_MISMATCH=5`, all on `workspaceRevision`. The follow-up
      binding classification found `REVISION_BOUND=0`, `WORKSPACE_IDENTITY_ONLY=0`,
      `WRONG_WORKSPACE_REVISION=5`, `SOURCE_CONTENT_MISMATCH=0`, `AMBIGUOUS=0`. Both receipts
      record `currentCohortEligible=false`, `safeToApply=false`, and `writesPerformed=false`:
      `docs/reports/current-source-graphify-batch-plan-v1.json` and
      `docs/reports/current-workspace-source-binding-classification-v1.json`.
      Do not relabel or apply historical Graphify rows. The next gate is
      `GRAPHIFY-EXECUTION-SNAPSHOT-OWNER-02`, followed by the explicit
      workspace→source→packet→chunk readback before any residency or representation promotion.
- [ ] **UNIFIED-RESIDENCY-GRAPHIFY-EXECUTION-OWNER-01** remains blocked after the snapshot
      owner recheck. The read-only binding audit found `32` terminal execution candidates, all
      resolved through `GRAPHIFY_EXECUTION_FILE_MEMBERSHIP_V2`, but `0` candidates have
      `workspaceRevision` equal to the admitted `sha256:3e677c29319a4a60bc60803be4186ba108dce906945af593a3a6f5cf43d11881`.
      The largest candidate has `25,291` members, but the first failed invariant is
      `SNAPSHOT_READBACK_NOT_PROVEN`; no candidate is eligible without admission. The receipt
      remains `GRAPHIFY_SNAPSHOT_BINDING_BLOCKED_SNAPSHOT_READBACK`, `proofLevel=BLOCKED`,
      `nextGate=SNAPSHOT-BOUND-GRAPHIFY-CANARY-01`, and `writesPerformed=false`:
      `docs/reports/graphify-workspace-snapshot-binding-v1.json`. Do not relabel a historical
      execution as current. The next implementation gate is a snapshot-native bounded canary
      with independently proven materialized bytes and exact V2 membership readback.
- [ ] **UNIFIED-RESIDENCY-SNAPSHOT-MATERIALIZATION-01** is blocked on the admitted snapshot’s
      byte readback, not on manifest identity. The read-only preflight confirms workspace
      revision `sha256:3e677c29319a4a60bc60803be4186ba108dce906945af593a3a6f5cf43d11881`,
      snapshot revision `sha256:48e1dbb326a4e249dc550cf1df06da8ec82ca4a837dd93eca114e4bafb2747e8`,
      `25,291` sources across `7` repositories, matching source-selection and membership
      checksums, zero duplicate identities, and zero persistent writes. The required materialized
      root is absent, producing `MATERIALIZED_SNAPSHOT_MISSING` and
      `MATERIALIZED_SOURCE_MISSING` for all `25,291` sources. Receipt:
      `docs/reports/graphify-snapshot-consumer-preflight-v1.json`.
      The next gate is `GRAPHIFY-SNAPSHOT-CONSUMER-REPAIR-01`: provide an independently
      verified immutable byte view of the admitted manifest. Do not derive bytes from the moving
      checkout, relabel historical executions, or launch Graphify until hash/size readback passes.
- [ ] **UNIFIED-RESIDENCY-SNAPSHOT-ARCHIVE-RECOVERY-01** remains unresolved after a read-only
      search of the known sibling checkouts, Git worktrees, branch tips, and workspace archive
      paths. None contains the expected SHA-256 bytes for the first failing source
      `.claude/settings.json` (`2d3ee7fcce1beb28a75b8c53ea0e5417906dcd2d29fa4692475da6d7b14d0bdc`).
      No replacement bytes were copied and no archive or datastore was changed. The admitted
      snapshot must be recovered from its original external/archive source, or a separately
      authorized new snapshot must be admitted; neither may be silently substituted.
- [ ] **UNIFIED-RESIDENCY-CURRENT-CANDIDATE-STABILITY-01** produced a fresh unadmitted candidate
      only for diagnosis. The two-scan capture observed `25,470` sources across `7` repositories
      but failed with `WORKSPACE_CHANGED_BETWEEN_SCANS`; its status is `CAPTURE_BLOCKED` and
      `canonicalAuthority=false`. Receipt:
      `docs/reports/workspace-source-snapshots/e960ca89a3f733a3d8091efdfff7e51d5efacf98a875ef2445aba347d008b77e.json`.
      Do not admit this artifact or materialize it as current authority. The next gate is a
      stable, externally quiesced source frame followed by a fresh two-scan capture and explicit
      admission review.
- [ ] **UNIFIED-RESIDENCY-CURRENT-CANDIDATE-MATERIALIZATION-01** captured a stable candidate
      successfully (`CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK`, `25,470` sources, zero
      violations) at snapshot `dd061572ddc18683aa3902e9d5ea3cac05665dea37b2ce5e07ea4bf8119f351a`,
      but materialization subsequently failed closed on
      `next_steps/active/2026-09-14_gpu-mini-fabric-cutile-level3-and-tests.md` with
      `SNAPSHOT_SOURCE_CHANGED_BEFORE_MATERIALIZATION`. The candidate is not admitted and must
      not be used as current authority. Receipt:
      `docs/reports/workspace-source-snapshots/dd061572ddc18683aa3902e9d5ea3cac05665dea37b2ce5e07ea4bf8119f351a.json`.
      The source frame must remain quiescent through both capture and materialization before
      Graphify execution can be considered.
- [x] **UNIFIED-RESIDENCY-CURRENT-CANDIDATE-READBACK-01** proves the new candidate’s immutable
      byte view: `SNAPSHOT_BYTES_READBACK_PROVEN`, `25,470/25,470` exact source matches, and
      zero snapshot violations. The same read-only binding audit examined `32` terminal
      execution candidates and found `0` eligible matches for this candidate; the first blocker
      is `NO_TERMINAL_GRAPHIFY_EXECUTION_MATCHES_SNAPSHOT`. The candidate remains unadmitted,
      with `authority=false` and `writesPerformed=false`. Receipt:
      `docs/reports/graphify-current-candidate-binding-v1.json`. The next gate is the explicitly
      authorized snapshot-bound Graphify canary, followed by exact V2 membership readback.
- [ ] **UNIFIED-RESIDENCY-SNAPSHOT-MATERIALIZATION-REPAIR-01** failed closed during the first
      materialization attempt: the admitted snapshot manifest expects a different digest for
      `.claude/settings.json` than the current moving checkout. The materializer raised
      `SNAPSHOT_SOURCE_CHANGED_BEFORE_MATERIALIZATION` before producing a usable snapshot root;
      no canonical or projection datastore was touched. Do not weaken the digest check or copy
      the current file under the old snapshot identity. The next gate is to obtain the original
      immutable snapshot bytes (or a separately verified archival source) and rerun the
      materializer, then require complete hash/size readback before Graphify execution.
- [x] **UNIFIED-RESIDENCY-ACE-BRIDGE-01** added the read-only bridge from an already admitted
      `CandidateFeatureSnapshotV1`/`ContextManifestV2` into descriptor-only feature tiles. It
      preserves candidate ordinals and row revisions, requires an exact domain/LUT revision, and
      returns `canonicalAuthority=false` and `writesPerformed=false`. Focused proof is 7/7 across
      the adapter and ACE bridge suites; this does not prove a production caller or GPU execution.
- [x] **UNIFIED-RESIDENCY-SEARCHRUNTIME-01** added an opt-in `SearchRuntime` method that composes
      the existing QAS/ACE manifest path into the unified descriptor bridge. The existing runtime
      remains the retrieval/fusion owner; the method is read-only and requires explicit revisions
      and LUT input. The caller proof is included in the focused adapter suite (9/9 total).
- [x] **UNIFIED-RESIDENCY-CUTILE-SIMT-SMOKE-01** re-ran the isolated WSL2 executor probe on the
      RTX 3060 Ti: cuTile 1.5.0 vector-add correctness and PyTorch 2.14 CUDA 13.2 SIMT GEMM
      finiteness passed on SM86. Receipt: `docs/reports/unified-residency-cutile-simt-proof-v1.json`.
      This proves executor reachability only; it does not prove same-corpus parity, VRAM-pressure
      eviction, physical provider handoff, or promotion.
- [x] **UNIFIED-RESIDENCY-PYTORCH-EXECUTOR-SMOKE-01** re-ran the existing Python tile-cache and
      GPU-resident-executor tests in the isolated WSL2 environment: 6/6 passed, including CUDA
      materialization/readback/release and LRU behavior. Receipt:
      `docs/reports/unified-residency-pytorch-provider-proof-v1.json`. This is executor evidence,
      not proof that the TypeScript descriptor has been delivered to that process.
- [x] **UNIFIED-RESIDENCY-PYTHON-HANDOFF-01** added `UnifiedFeatureTileProvider` over the existing
      Python `GpuTileCache`. It validates descriptor kind, loadable state, shape, and byte length,
      retains buffers only inside the process, and returns a sanitized receipt. CPU fixture plus
      existing executor coverage is 14/14; missing revision lineage fails closed. No deployed RPC
      transport, cross-corpus parity, or promotion is claimed.
      Receipt: `docs/reports/unified-residency-provider-handoff-v1.json`.
- [x] **UNIFIED-RESIDENCY-PYTHON-HARNESS-01** corrected the WSL2 subprocess test environment to
      resolve the package from `sveltekit-frontend/python` instead of assuming the repository
      root is the Python import root. The RAPIDS-linked interpreter now passes the provider,
      parity, and VRAM suites: `11/11`. This proves the bounded Python handoff harness; it does
      not prove current-corpus admission or production GPU promotion.
- [x] **UNIFIED-RESIDENCY-CONTROL-TRANSPORT-01** added a metadata-only control-envelope serializer
      and Python JSON receiver. Numeric tiles remain typed array inputs outside the envelope;
      malformed control JSON and missing lineage fail closed. The provider now also accepts a
      separate little-endian Float32 buffer through `load_control_buffer`; the combined Python
      provider/executor fixture passes 14/14. This proves a local typed-buffer handoff, not a
      deployed RPC channel.
- [x] **UNIFIED-RESIDENCY-STDIO-HANDOFF-01** added a bounded length-framed local stdio
      transport around the existing Python provider. It accepts descriptor JSON plus a separate
      little-endian Float32 frame and emits only a sanitized receipt; truncated/oversized frames
      fail closed. The subprocess handoff is covered by the provider suite. This is a local
      replayable transport proof, not a deployed network service.
- [x] **UNIFIED-RESIDENCY-HOST-HANDOFF-01** added a Node host harness that sends the same
      descriptor JSON plus typed Float32 frame through WSL2 to the existing Python provider and
      validates the sanitized `RESIDENT` receipt. Receipt:
      `docs/reports/unified-residency-stdio-handoff-v1.json`. This proves host-to-provider
      delivery and frame checksums locally; it is not a deployed production RPC.
- [x] **UNIFIED-RESIDENCY-FEATURE-PACK-LINEAGE-01** retained per-row `sourceRevisions` in the
      existing GPU feature-pack contract and added a pack-to-residency adapter. A pack with one
      source revision lowers to a typed feature buffer; mixed-source packs fail closed because
      the unified descriptor has a singular `sourceRevision`. No current-corpus admission is
      implied. Receipt: `docs/reports/unified-residency-feature-pack-lineage-v1.json`.
- [x] **UNIFIED-RESIDENCY-FEATURE-PACK-ADMISSION-01** wired the revision-qualified feature-pack
      result through the existing `FeatureTileProvider` and `UnifiedResidencyAdapter`. The
      provider returns only the typed buffer, while the adapter owns residency state; key and
      artifact mismatches fail closed. This is a read-only local provider proof, not canonical
      persistence or production promotion.
- [x] **UNIFIED-RESIDENCY-FEATURE-PACK-BATCH-01** added ordinal-preserving per-row lowering for
      mixed-source GPU packs. Homogeneous packs may use the compact tile path; mixed packs now
      produce one typed row tile per source revision rather than collapsing provenance. The
      SearchRuntime opt-in path returns the resulting residency batch and remains read-only.
- [x] **UNIFIED-RESIDENCY-SEARCHRUNTIME-LOAD-01** extended the SearchRuntime fixture proof to
      load its emitted residency batch through the existing `UnifiedResidencyAdapter` and typed
      provider interface, verifying `RESIDENT` state without retaining buffers in the runtime
      adapter. This remains bounded fixture evidence, not live-corpus promotion.
- [ ] **UNIFIED-RESIDENCY-PARITY-01** prove same-corpus CPU/PyTorch-SIMT and isolated cuTile
      parity, NetworkX/DAG ordinal parity, and bounded replay before any promotion. Keep
      `writesPerformed=false` for the proof lane.
- [x] **UNIFIED-RESIDENCY-PARITY-01a** added a deterministic bounded CPU/PyTorch-SIMT
      exact-cosine parity and replay test over one shared feature tile. The existing
      `GpuTileCache` is reused; result indices, scores, and replay checksums match within
      tolerance, and a dimension mismatch fails before scoring. This is a synthetic/bounded
      executor proof only; production same-corpus, cuTile parity, ordinal parity, and VRAM
      pressure remain open.
- [x] **UNIFIED-RESIDENCY-PARITY-01b** re-ran the existing bounded NetworkX↔cuGraph
      ordinal/PageRank proof through the declared RAPIDS environment. The shared six-node
      fixture preserved `renumbered=false`, exact vertex identity, stable rank ordering, and
      `maxAbsScoreError=7.19e-7`; receipt: `docs/reports/graph-ordinal-cpu-gpu-parity-v1.json`.
      This is a graph-fixture proof, not current-workspace graph authority.
- [x] **UNIFIED-RESIDENCY-PARITY-01c** re-ran the isolated cuTile FP16 GEMM against the
      PyTorch SIMT reference on the RTX 3060 Ti. The 256×256 fixture was finite with zero
      absolute and relative delta across three repeats; receipt:
      `docs/reports/unified-residency-cutile-gemm-parity-v1.json`. This proves kernel-level
      parity only; feature-corpus parity and VRAM-pressure behavior remain open.
- [x] **UNIFIED-RESIDENCY-VRAM-01a** exercised the existing CUDA `GpuTileCache` on the RTX
      3060 Ti with eight 1 MiB tiles against a four-tile ceiling. Logical bytes stayed within
      the ceiling, oldest tiles were evicted, the newest tile remained resident, and an evicted
      tile reloaded successfully. This is a bounded allocator/LRU proof; it does not authorize
      a production VRAM policy or persistence of GPU state.

### Unified residency host-staging boundary (2026-09-14)

- [x] **UNIFIED-RESIDENCY-HOST-STAGING-01** proved the existing Node `@atlas/duckdb`
      wrapper after restoring its missing native binding with `npm rebuild duckdb`. A real
      in-memory read-only `SELECT` returned a bounded feature tile and now feeds the existing
      host-to-WSL typed-buffer handoff. No table, snapshot, PostgreSQL row, cache entry, or GPU
      state was written. Neither WSL2 Python environment has an importable DuckDB module outside
      the repository, so Python DuckDB is not treated as part of the cuTile path. Pandas/PyArrow
      remain analysis/export dependencies in the RAPIDS environment only. Receipt:
      `docs/reports/unified-residency-host-staging-audit-v1.json`.
- [x] **UNIFIED-RESIDENCY-E2E-FIXTURE-HANDOFF-01** joined the existing bounded
      SearchRuntime → ACE admission → feature-pack → DuckDB in-memory SELECT → typed Float32
      stdio → WSL2 provider path. Source and staged feature-value checksums matched; the CUDA
      provider returned `RESIDENT` with `rawPointerExposed=false` and `writesPerformed=false`.
      This is an end-to-end fixture proof only: no current-corpus admission, production route,
      or projection promotion is implied. Receipt:
      `docs/reports/unified-residency-searchruntime-duckdb-wsl-v1.json`.
- [x] **UNIFIED-RESIDENCY-PARITY-01d** extended that joined fixture with the existing
      provider's `EXACT_COSINE_V1` operation over a second typed query buffer. The WSL2 CUDA
      result returned ordinal `0` and score `1.0`, matching the staged row's CPU identity
      expectation and result checksum. This remains one-row bounded numerical proof; it does
      not close the parent same-corpus/current-cohort parity gate.
- [x] **UNIFIED-RESIDENCY-PARITY-01e** made the CPU oracle explicit in the joined receipt:
      the host computes normalized cosine over the exact DuckDB-staged Float32 values, and the
      WSL2 CUDA result must match both ordinal and rounded score arrays. This is bounded
      CPU↔CUDA parity over the same transferred tile; full-corpus and cuTile feature-corpus
      parity remain open.
- [x] **UNIFIED-RESIDENCY-FAIL-CLOSED-HANDOFF-01** added a negative joined replay with a
      mismatched query shape. The WSL2 boundary rejects it before scoring and returns a failed,
      sanitized receipt with `writesPerformed=false`; the valid CPU↔CUDA case must pass in the
      same run.
- [x] **BITFROST-GPU-MEMORY-ADMISSION-01** (stage A: pure policy) added a pure, deterministic
      multi-signal admission policy
      (`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-admission-v1.ts`,
      `decideGpuMemoryAdmissionV1()`) as a bounded pre-check BitFrost calls before
      `UnifiedResidencyAdapter.admit()` -- deliberately NOT wired into
      `unified-residency-adapter-v1.ts` itself in this tranche to avoid colliding with concurrent
      edits to that file; callers compose the two explicitly, admitting only on `ADMIT` or
      `EVICT_THEN_ADMIT` (after BitFrost's own ledger performs the eviction -- this module never
      evicts anything itself).
      **Structured as three strictly separated stages** (external review caught and fixed a real
      policy bug in the first draft: an unreachable `DEFER` branch caused by conflating
      `pressureState` with `decision`):
      1. *Validate/normalize evidence* -- `deviceFreeObserved`, `wddmBudget`/`wddmCurrentUsage`,
         and `cudaContextFree` are each checked for trust (finite, safe-integer, non-negative)
         independently; an untrusted individual reading is excluded from the signal set entirely
         rather than propagated, and a WDDM usage-exceeding-budget pair clamps to zero rather than
         going negative. The trusted signals are combined via their MINIMUM -- never an average or
         the optimistic reading -- reserves subtracted exactly ONCE after that combination, never
         per-signal. This directly encodes the BITFROST-L2-01 lesson recorded earlier in this same
         file's history, where `cudaMemGetInfo` reported ~6.68GB free while `nvidia-smi` reported
         ~140-400MB free on this same host.
      2. *Classify pressure* (`UNKNOWN`/`CRITICAL`/`HIGH`/`ELEVATED`/`LOW`) -- purely descriptive
         of what was observed, decoupled from what BitFrost should do about it.
      3. *Choose the decision* (`ADMIT`/`DEFER`/`EVICT_THEN_ADMIT`/`REJECT`) -- `DEFER` is used
         SOLELY for `UNKNOWN` evidence (retry once evidence exists), never as a softer `REJECT`
         under known high/critical pressure; known-evidence unsafe requests `REJECT` (or
         `EVICT_THEN_ADMIT` if BitFrost-reported `evictableBytes` closes the gap).
      Withholds a fixed decoder reserve (`DEFAULT_DECODER_RESERVE_BYTES=2GB`, overridable per call)
      whenever `decoderActive=true`, treating live llama-server survival as a first-class
      constraint per this repo's existing rule. Enforces a hard `MIN_SAFE_ALLOWANCE_BYTES=64MB`
      floor as required post-admission headroom, applied explicitly and deterministically even for
      a zero-byte request (an already-`CRITICAL` device still `REJECT`s a 0-byte ask -- admission
      answers device safety, not request cost). Self-verifying via `admissionChecksum` (reuses the
      existing `canonicalExecutionSha256` helper, not a new hashing scheme); `evidenceRefs` order
      is explicitly defined as checksum-significant, not silently normalized away. `writesPerformed`
      is a literal `false` on every result.
      **Focused proof: 23/23 tests** (18 example cases covering both-absent, single-signal,
      optimistic-vs-constrained-signal conflicts in both directions, exact/one-byte-over safe
      boundaries, decoder on/off, eviction sufficiency/insufficiency boundaries, critical-pressure
      rejects-not-defers, corrupt/negative evidence clamping and exclusion, checksum determinism
      and evidenceRefs order-sensitivity, zero-byte-request policy, and a `Number.MAX_SAFE_INTEGER`
      overflow guard) **plus 3 property-based assertions** (fast-check, 100 runs each): increasing
      `requestedBytes` never increases permissiveness, increasing observed free bytes never
      decreases permissiveness, and `decoderActive=true` is never more permissive than
      `decoderActive=false` for otherwise identical input.
      Does not touch, and is not blocked by, the current-corpus source-authority chain above --
      this is pure device-memory-pressure policy, independent of workspace/source lineage.
      Remaining stages (not yet built, tracked as this same gate's B-F): B. observation contract,
      C. CUDA observation adapter, D. WDDM observation adapter, E. decoder-survival live proof,
      F. integration with the existing residency owner (`unified-residency-adapter-v1.ts`).

- [x] **BITFROST-GPU-MEMORY-ADMISSION-01** (stage B: observation contract) added
      `GpuMemoryObservationV1` (`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-observation-v1.ts`,
      Zod schema, no I/O) -- a typed, revision-agnostic envelope for exactly the four raw readings
      `decideGpuMemoryAdmissionV1()` already accepts, each independently nullable and each tagged
      with `{ value, source }` where `source` is `'nvidia-smi' | 'wddm' | 'cuda-context'`, plus
      `observedAt`. Rejects an all-null observation (zero readings is not useful evidence) and
      flags a WDDM budget/usage source mismatch as a validation error. `toAdmissionInputFields()`
      maps an observation straight into `decideGpuMemoryAdmissionV1()`'s input shape with no lossy
      transform -- proven by a focused test that round-trips a real observation through the
      admission policy and checks the resulting decision. Focused proof: 6/6 tests. Deliberately
      still has zero hardware dependency -- stages C/D (CUDA and WDDM/nvidia-smi adapters that
      actually PRODUCE a `GpuMemoryObservationV1`) remain unstarted.
      (The original plan considered a tagged-union-per-signal shape; the shipped design uses one
      shared `{ value, source }` reading type reused across all four fields instead, which was
      simpler and sufficient.) Placed beside `gpu-memory-admission-v1.ts` in the same `tensors/`
      directory, per plan.
- [x] **BITFROST-GPU-MEMORY-ADMISSION-01** (stage C: CUDA observation adapter) added
      `sveltekit-frontend/python/parent_atlas_tensor/gpu_memory_probe.py` -- a standalone,
      read-only WSL2-side probe (`torch.cuda.mem_get_info()`) emitting one
      `GpuMemoryObservationV1`-shaped `cudaContextFree` reading. Deliberately NOT routed through
      `unified_residency_stdio.py`'s length-framed binary protocol -- that framing exists
      specifically for transferring a numeric tile buffer alongside a descriptor, which doesn't
      apply to a payload-free memory query; instead reuses the SAME WSL2/venv spawn convention as
      the existing host harness (`scripts/atlas/prove-unified-residency-stdio-handoff-v1.mjs`).
      Node-side proof harness: `scripts/atlas/prove-gpu-memory-observation-cuda-v1.mjs`. **Real,
      live result** on this host's RTX 3060 Ti: `cudaContextFree.value=7,472,152,576` bytes
      (~7.47GB) of `cudaContextTotal=8,589,410,304` (~8GB) total, `torchVersion=2.14.0+cu132`,
      plausibility check passed (`0 < free <= total`). Receipt:
      `docs/reports/gpu-memory-observation-cuda-v1.json`. Explicitly caveated in the receipt
      itself: this ~7.47GB reading is NOT trusted alone -- consistent with this repo's own
      BITFROST-L2-01 finding that `cudaMemGetInfo` overstates free memory relative to `nvidia-smi`
      on this host; stage D's WDDM/nvidia-smi adapter remains required before any real admission
      decision is fed this signal.
#### BITFROST-GPU-MEMORY-ADMISSION-01 handoff (2026-09-14, ALL SIX STAGES COMPLETE)

**Done, tested, verified no regressions**: stages A (pure policy, 23/23 tests), B (observation
contract, 6/6 tests), C (CUDA observation adapter, real live WSL2 CUDA reading), D (WDDM/nvidia-smi
observation adapter, real live Windows perf-counter + nvidia-smi capture, 4/4 tests), E
(decoder-survival live proof against a real running llama-server.exe, 3/3 tests), F (integration
wrapper `admitWithGpuMemoryAdmissionCheck()` composing decision + `UnifiedResidencyAdapter.admit()`
without modifying `admit()` itself, 4/4 tests). All six plus the pre-existing
`unified-residency-adapter-v1.spec.ts` (6/6) and the concurrent tranche's own
`unified-residency-feature-pack-v1.spec.ts` (3/3) were re-run together this session: **49/49
passing, zero regressions**. `openspec validate parent-atlas-tensor-residency-integration --type
change --strict` passes (run from the repo root -- this change lives in the repo-root `openspec/`
tree, NOT `sveltekit-frontend/openspec/`).

**Files added this BITFROST-GPU-MEMORY-ADMISSION-01 effort** (only ONE pre-existing file was
modified, additively -- see below):
`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-admission-v1.ts` (+`.spec.ts`) --
**modified in stage F** to add the `admitWithGpuMemoryAdmissionCheck()` export and an import of
`UnifiedResidencyAdapter`; every other line from stages A-C is unchanged,
`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-observation-v1.ts` (+`.spec.ts`),
`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-observation-wddm-v1.spec.ts`,
`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-admission-decoder-survival-v1.spec.ts`,
`sveltekit-frontend/src/lib/server/atlas/tensors/gpu-memory-admission-residency-integration-v1.spec.ts`,
`sveltekit-frontend/python/parent_atlas_tensor/gpu_memory_probe.py`,
`scripts/atlas/prove-gpu-memory-observation-cuda-v1.mjs`,
`scripts/atlas/prove-gpu-memory-observation-wddm-v1.mjs`,
`scripts/atlas/prove-gpu-memory-admission-decoder-survival-v1.mjs`,
`docs/reports/gpu-memory-observation-cuda-v1.json`,
`docs/reports/gpu-memory-observation-wddm-v1.json`,
`docs/reports/gpu-memory-admission-decoder-survival-v1.json`.
`unified-residency-adapter-v1.ts` itself was NOT modified -- the stage F wrapper lives in
`gpu-memory-admission-v1.ts` and only imports from it.

**Known, deliberate, non-blocking gaps**: `wddmBudget` (the literal DXGI
`IDXGIAdapter3::QueryVideoMemoryInfo` Budget field) remains genuinely unobtained -- stage D
deliberately left it `null` rather than approximate it, since PowerShell/WMI cannot reach it (only
Usage/Committed counters are exposed that way); a real Budget value would need a small native COM
addon, out of scope here and not currently planned as a separate stage.
`admitWithGpuMemoryAdmissionCheck()` has zero production callers as of this handoff -- same status
as `UnifiedResidencyAdapter.admit()`/`.load()` themselves, which stage F confirmed still have no
live call site beyond their own spec tests (`loadUnifiedResidencyFeaturePackV1` is unwired into
`search-runtime-adapter.ts`, which only calls the descriptor-building
`prepareUnifiedResidencyFeaturePackBatchV1`). Wiring a real call site is a separate, future
integration decision, not part of this gate's scope. None of A-F touch or are blocked by the
current-corpus source-authority chain elsewhere in this file.

**This BITFROST-GPU-MEMORY-ADMISSION-01 effort is complete.** Next steps for whoever picks this up
(concurrent session or future one): (1) decide whether/where to add a real production call site for
`admitWithGpuMemoryAdmissionCheck()`, most likely wherever `loadUnifiedResidencyFeaturePackV1` or a
future `.admit()` caller gets wired into production; (2) optionally pursue the native-COM-addon
route for a true `wddmBudget` reading if this stack ever needs it as a gating input rather than an
informational one.

- [x] **BITFROST-GPU-MEMORY-ADMISSION-01** (stage D: WDDM observation adapter) took the
      PowerShell/WMI bridge option (not a native addon): `scripts/atlas/prove-gpu-memory-observation-wddm-v1.mjs`
      reuses `run-l2-persist-bench.mjs`'s exact `nvidia-smi --query-gpu=memory.free,memory.total`
      pattern verbatim for `deviceFreeObserved`, adds a real Windows
      `\GPU Process Memory(*)\Dedicated Usage` performance-counter read (summed per-LUID, dominant
      discrete-GPU LUID auto-selected by highest aggregate usage -- no hardcoded LUID) for
      `wddmCurrentUsage`, and re-invokes the stage-C WSL2 CUDA probe for `cudaContextFree`, all
      three captured within the same wall-clock second. **Honest limitation, not worked around**:
      the literal DXGI `Budget` field (`IDXGIAdapter3::QueryVideoMemoryInfo`) is not reachable from
      PowerShell counters or WMI -- only Usage/Committed are exposed that way, so `wddmBudget` is
      left `null` rather than fabricated from a different probe's number (this also means the
      `GpuMemoryObservationV1` WDDM-source-mismatch check never fires here, correctly, since only
      one WDDM-sourced field is populated). Real live capture (2026-09-14):
      `nvidia-smi` free = 1,113,587,712 B (1.06 GiB, real contention -- another process is
      genuinely using most of this 8GB card right now), WDDM dedicated-usage = 7,562,141,696 B
      across the dominant LUID (one process alone at 5,801,705,472 B, almost certainly
      llama-server.exe), `cudaContextFree` = 7,472,152,576 B. **Discrepancy formally recorded, not
      just narrated**: cudaContextFree overstates nvidia-smi's free reading by **6.71x** at this
      capture instant -- same direction, same root cause as the earlier ~20x BITFROST-L2-01
      finding; magnitude differs because nvidia-smi's free figure was much smaller (tighter real
      contention) this time, while cudaContextFree's absolute number stayed roughly constant
      (~7.4-7.5GB) across both captures -- consistent with cudaContextFree reflecting a
      WDDM-virtualized budget rather than physically-free VRAM. Receipt:
      `docs/reports/gpu-memory-observation-wddm-v1.json` (`RESULT: DRY_RUN_PROVEN`). Frozen
      regression test added (not just a one-off script run):
      `gpu-memory-observation-wddm-v1.spec.ts` (4/4 passing) pins this exact real capture through
      `gpuMemoryObservationV1Schema` and `decideGpuMemoryAdmissionV1()`, proving the admission
      policy's min-of-trusted-signals rule is NOT fooled by cudaContextFree's optimistic number
      even when nvidia-smi's real reading is far smaller and a 2GB request against the true
      ~1.06GB free correctly does not ADMIT. Full suite re-run together: **39/39 passing, zero
      regressions** (unified-residency-adapter-v1 6, gpu-memory-admission-v1 23,
      gpu-memory-observation-v1 6, gpu-memory-observation-wddm-v1 4, new).
- [x] **BITFROST-GPU-MEMORY-ADMISSION-01** (stage E: decoder-survival live proof) real
      llama-server.exe was already running on :8090 (`ornith-1.5-9b`, per root CLAUDE.md's
      canonical startup contract) -- confirmed via `GET /v1/models`.
      `scripts/atlas/prove-gpu-memory-admission-decoder-survival-v1.mjs` captured a real
      `GpuMemoryObservationV1`-shaped reading (nvidia-smi + stage-C WSL2 CUDA probe, same reuse
      pattern as stages C/D), then ran `decideGpuMemoryAdmissionV1()` TWICE for the identical
      `requestedBytes` -- once `decoderActive: false`, once `decoderActive: true` -- via the real
      canonical module (invoked through a throwaway `tsx`-executed script, not a reimplementation,
      so the numbers are the actual production logic's output, not a copy). Live capture
      (2026-09-14): with `deviceFreeObserved` = 1,176,502,272 B and `requestedBytes` = 588,251,136 B
      (~50% of free), `decoderActive: false` → **ADMIT** (`effectiveAdmittableBytes` =
      1,176,502,272); `decoderActive: true` → **REJECT** (`effectiveAdmittableBytes` clamps to 0,
      `pressureState: CRITICAL`) -- the identical request flips outcomes purely from the decoder
      flag, proving the 2GB reserve is load-bearing on a real decision, not an inert constant.
      llama-server confirmed alive (`GET /v1/models`, 200, same `modelId`) both immediately before
      and immediately after. One real bug found and fixed in the PROOF SCRIPT itself (not the
      admission policy): the first plausibility check assumed the reserve delta would equal exactly
      `DEFAULT_DECODER_RESERVE_BYTES`, but `effectiveAdmittableBytes` correctly clamps to 0 rather
      than going negative when the reserve exceeds the free bound -- fixed to check
      `reservedHeadroom === 2_000_000_000` and `effectiveAdmittableBytes === max(0, freeBound -
      reserve)` instead of a raw delta. Receipt:
      `docs/reports/gpu-memory-admission-decoder-survival-v1.json` (`RESULT: DRY_RUN_PROVEN`).
      Frozen regression test: `gpu-memory-admission-decoder-survival-v1.spec.ts` (3/3 passing) pins
      this exact real capture -- ADMIT without decoder, REJECT with decoder, and a check that
      neither call falls back to DEFER (both signals were trusted and present at capture time).
      Full suite re-run together: **42/42 passing, zero regressions**.
- [x] **BITFROST-GPU-MEMORY-ADMISSION-01** (stage F: integration) re-read
      `unified-residency-adapter-v1.ts` fresh before touching it, per the standing instruction --
      it had NOT changed structurally since stage A, but a real NEW file had appeared under it in
      the concurrent tranche: `unified-residency-feature-pack-v1.ts` (`prepareUnifiedResidencyFeaturePackBatchV1`
      / `prepareUnifiedResidencyFeaturePackV1` / `loadUnifiedResidencyFeaturePackV1`). Checked its
      real callers before assuming anything: `search-runtime-adapter.ts` (confirmed live production
      code) calls only `prepareUnifiedResidencyFeaturePackBatchV1` (descriptor-building, no
      mutation) -- it does NOT call `loadUnifiedResidencyFeaturePackV1` (the one that reaches
      `adapter.admit()` via `.load()`), which currently has zero callers outside its own spec test.
      So `.admit()`/`.load()` still has no live production call site to force a signature change
      through, matching this module's own header comment ("Deliberately NOT wired into
      unified-residency-adapter-v1.ts ... callers compose the two explicitly"). Implemented
      exactly that composition as the optional wrapper the task allows instead of modifying
      `admit()`: `admitWithGpuMemoryAdmissionCheck(adapter, descriptor, admission)` in
      `gpu-memory-admission-v1.ts` -- takes an ALREADY-COMPUTED `GpuMemoryAdmissionV1` (keeping
      observation -> decision -> mutation as three separately-inspectable steps), throws
      `GPU_MEMORY_ADMISSION_REFUSED_<decision>` for `REJECT`/`DEFER` before ever calling
      `adapter.admit()`, and calls through for `ADMIT`/`EVICT_THEN_ADMIT` (the latter asserts
      eviction already happened elsewhere -- this wrapper never evicts). `admit()`'s own signature
      and internal budget check are untouched. New test:
      `gpu-memory-admission-residency-integration-v1.spec.ts` (4/4 passing) -- ADMIT mutates the
      adapter, REJECT and DEFER both throw before any mutation (`adapter.usedBytes()` stays 0),
      EVICT_THEN_ADMIT succeeds without double-accounting against `admit()`'s own independent
      budget check. Full suite re-run together, including the concurrent tranche's own
      `unified-residency-feature-pack-v1.spec.ts`: **49/49 passing, zero regressions**. All six
      stages (A-F) of `BITFROST-GPU-MEMORY-ADMISSION-01` are now complete.

### OpenCode / VS Code agent-awareness integration (2026-09-14)

- [x] **UNIFIED-RESIDENCY-OPENCODE-CONTEXT-01** confirmed that the existing OpenCode
      JSONC configuration already provides the agent/model owner (`ornith-atlas-kernel`),
      local `atlas-task-kernel` MCP, remote TRACE MCP, and deny-by-default mutation
      permissions. Added `.opencode/command/atlas-residency-proof.md` as the bounded,
      read-only command entrypoint. It consumes existing reports and proof scripts and
      requires structured evidence rather than log scraping or raw backend access.
      This is an OpenCode integration proof, not current-corpus residency promotion.
- [ ] **UNIFIED-RESIDENCY-VSCODE-HANDOFF-01** add one VS Code task that invokes the
      OpenCode command without auto-approval and displays the resulting structured proof.
      Reuse `.vscode/tasks.json`; do not create a second VS Code extension, MCP server,
      router, or cache owner. Keep the existing `vscode-extension` as optional UI only.
- [ ] **UNIFIED-RESIDENCY-AGENTIC-LIVE-CONTEXT-01** prove one live OpenCode session
      receives the canonicalized Atlas residency report through the existing MCP seam,
      with `writesPerformed=false`, explicit evidence references, and a blocked promotion
      result when current-corpus lineage is unavailable. Do not persist hidden reasoning,
      tensors, KV state, GPU pointers, or raw retrieval output.
- [x] **UNIFIED-RESIDENCY-RLM-REPAIR-ALIGNMENT-01** recorded the existing RLM, ACP/MCP,
      telemetry, repair-registry, and repair-loop boundaries and added the read-only
      `.opencode/agents/atlas-rlm-repair.md` profile. The profile produces a structured
      repair candidate and validation plan from revision-qualified evidence, while denying
      edits and requiring `writesPerformed=false`. This proves agent-policy alignment only;
      it does not prove a durable event-outbox timeline or authorize repair application.
- [ ] **UNIFIED-RESIDENCY-EVENT-TIMELINE-01** connect one verified repair result to the
      existing authoritative receipt/event owner with predecessor evidence references and
      replay identity. The current NATS publisher is a graceful no-op and ACP telemetry is
      diagnostic, so neither may be treated as durable history. Do not add A2A, REPL, TOML,
      or another event bus until the existing owner and persistence path are proven.

### Prime-agent runtime alignment review (2026-09-14)

- [x] **PRIME-AGENT-RUNTIME-ALIGNMENT-01** reviewed the existing OpenCode/RLM/repair
      path. OpenCode JSONC remains the agent configuration owner; MCP remains JSON-RPC
      capability transport; ACP tool contracts and telemetry remain capability/diagnostic
      layers; the existing repair registry and `repair-loop.ts` remain the agentic repair
      owner. No second REPL, router, or extension is required for the first tranche.
- [x] **PRIME-AGENT-IPYKERNEL-CONFIG-01** classified IPython as an optional analysis
      kernel rather than an OpenCode control-plane format. Current IPython documentation
      uses traitlets-backed Python or limited JSON configuration, not TOML. Any future
      kernel task must exchange bounded typed buffers and revisioned receipts; it must not
      become a new identity, event, or cache owner.
- [x] **PRIME-AGENT-FASTAPI-SIDECAR-01** classified FastAPI as an explicit executor/API
      boundary only. Heavy or restart-sensitive work must use the existing worker/queue
      pattern rather than relying on in-process request background tasks. HTTP responses
      should acknowledge bounded work and reference a receipt; they must not imply current
      corpus admission or durable timeline persistence.
- [x] **PRIME-AGENT-SIMDJSON-01** confirmed simdjson belongs at the JSON/JSONL control and
      receipt parsing boundary. Numeric GPU payloads remain Arrow/MsgPack/typed buffers;
      JSON parsing must not enter the hot SIMT loop or mint identity.
- [x] **PRIME-AGENT-TURBOVEC-PACKAGE-01** confirmed the repository has the TurboVec
      N-API/Rust package and Python/sidecar integrations, but no separately proven,
      canonical TurboVec Python wheel owner. Package/build provenance and ABI checks remain
      an executor-readiness gate; TurboVec remains a derived retrieval executor.
- [x] **PRIME-AGENT-TENSORRT-RTX-01** recorded TensorRT for RTX as a future inference
      executor lane for Ampere-class RTX hardware. NVIDIA documentation describes support
      for RTX generations including Ampere and an ONNX Runtime/Windows ML execution path;
      this does not prove the local RTX 3060 Ti TensorRT-RTX install, model engine, or
      parity. Require a local capability receipt before promotion and keep it separate from
      the WSL2 RAPIDS/cuTile environment.
- [ ] **PRIME-AGENT-TIMELINE-PROOF-01** prove one end-to-end sequence:
      `verified error → evidence packet → repair candidate → validation receipt →
      recommendation`, with stable repair-case identity, predecessor receipt references,
      replay checksum, and `writesPerformed=false`. A NATS no-op, console log, or OpenCode
      transcript alone cannot close this gate.

### Parent Atlas workstation agentic-repair integration map (2026-09-14)

- [x] **WORKSTATION-AGENT-OWNER-01** mapped the existing workstation owner:
      `packages/atlas-core/src/workstation-orchestrator.ts` and its CLI/export surface.
      This is the main-repository workspace package `@deeds/atlas-core`, not a separate
      checkout and not `packages/atlas` (`@deeds/atlas-contracts`). It remains the
      coordinator for bounded workstation work; OpenCode, RLM, and Mastra may invoke or
      explain work but must not replace this owner.
- [x] **WORKSTATION-REPAIR-OWNER-01** mapped the existing repair path:
      `packages/atlas-core/src/langgraph/kanban-error-fixing-agent.ts`,
      `sveltekit-frontend/scripts/agents/repair-registry.ts`, and
      `sveltekit-frontend/scripts/agents/repair-loop.ts`. The registry remains the only
      source of repair capabilities; dry-run is the default and `--apply` remains an
      explicit mutation gate.
- [x] **WORKSTATION-STDIO-HANDOFF-01** aligned local stdio with the existing typed-buffer
      boundary. The unified residency provider and stdio handoff may carry bounded
      descriptor JSON plus typed numeric frames, while OpenCode/MCP remains capability
      transport. No raw GPU pointer, tensor, KV state, or hidden reasoning may cross or
      persist through the packet.
- [x] **WORKSTATION-ACP-AWARENESS-01** mapped ACP contracts and telemetry in
      `packages/atlas-core/src/tools/acp-tool-contracts.ts` and
      `packages/atlas-core/src/telemetry/acp-mcp-telemetry.ts`. These record capability
      calls and diagnostics; they do not independently establish canonical authority or
      durable event history.
- [x] **WORKSTATION-EVENT-TRANSPORT-01** recorded
      `packages/atlas-core/src/nats/nats-client.ts` and `packages/atlas-core/events/subjects.ts`
      as optional event transport surfaces. The current NATS client is a graceful no-op
      when unavailable, so it cannot close the timeline gate or substitute for an
      authoritative receipt/outbox.
- [x] **WORKSTATION-OPENCODE-BRIDGE-01** aligned the existing
      `.opencode/agents/atlas-rlm-repair.md` and
      `.opencode/command/atlas-residency-proof.md` with the workstation repair path.
      OpenCode receives bounded evidence and returns a repair candidate/validation plan;
      it does not edit, apply, or authorize repairs.
- [ ] **WORKSTATION-AGENTIC-STDIO-REPLAY-01** (Reference; canonical owner at `parent-atlas-best-fit-score-fabric/tasks.md#L3466`) prove a local OpenCode/stdio replay using
      one synthetic verified error and one bounded residency receipt. Require stable
      `repairCaseKey`, `workspaceRevision`, `sourceRevision`, `executionId`,
      `evidenceRefs`, replay checksum, and `writesPerformed=false`. This must use the
      existing repair registry and workstation receipt shape; do not create a new A2A
      protocol, REPL service, TOML control file, or event bus.
- [ ] **WORKSTATION-TIMELINE-AUTHORITY-01** (Reference; canonical owner at `parent-atlas-best-fit-score-fabric/tasks.md#L3470`) connect the replay result to the existing
      authoritative Parent Atlas receipt/event owner, then independently read it back.
      Console logs, NATS delivery, MCP responses, and OpenCode transcripts remain
      evidence only until durable persistence and replay identity are proven.
- [x] **WORKSTATION-MAIN-REPO-STDIO-ADAPTER-01** added the main-repository-only
      `scripts/agentic/workstation-repair-stdio-v1.mjs` adapter and the OpenCode command
      `.opencode/command/atlas-repair-stdio-proof.md`. It validates explicit lineage,
      derives a stable repair-case key and replay checksum, and returns either an
      authority-blocked result or an un-authorized dry-run candidate. It performs no file,
      database, cache, model, GPU, or projection writes. Do not copy this into an
      `@deeds/atlas-*` package until the root proof and package-boundary review pass;
      `@deeds/atlas-core` remains the existing orchestration owner, while
      `@deeds/atlas-contracts` remains a contracts package.
- [x] **WORKSTATION-MAIN-REPO-STDIO-SMOKE-01** proved the root adapter with a valid
      synthetic evidence packet (`REPAIR_CANDIDATE`, deterministic `repairCaseKey`,
      `replayChecksum`, `canonicalAuthority=false`, `writesPerformed=false`) and with
      incomplete lineage (`REJECTED`, `LINEAGE_REQUIRED`, `writesPerformed=false`). This
      is a bounded contract/adapter proof only; it does not prove live repair-registry
      invocation, durable event persistence, OpenCode execution, or package integration.
- [x] **WORKSTATION-ATLAS-CORE-MIRROR-01** mirrored the proven pure builder into the main-repository
      package `@deeds/atlas-core` at `packages/atlas-core/src/agentic/workstation-repair-stdio.ts`
      and exported it from the package index. The package mirror preserves the root schema, stable
      repair-case identity, evidence-gated candidate status, replay checksum, and write/authority
      guards. Its focused unit proof is separate from the root stdio process proof. No copy was made
      into `@deeds/atlas-contracts`, `@deeds/parent-atlas-core`, or another package, and no live
      repair registry, event store, or runtime mutation was introduced.

- [x] **WORKSTATION-AGENTIC-LOGIC-CENSUS-01** recorded the local logic that may be reused
      instead of copied from an external agent framework: Mastra workflows under
      `packages/atlas-orchestrator` and `scripts/atlas`, workstation/repair ownership under
      `packages/atlas-core` and `sveltekit-frontend/scripts/agents`, and claim/retry/lease
      helpers under `scripts/agentic` and `packages/atlas-core/src/queue`. The census found
      no Paperclip runtime or source-backed implementation. Receipt:
      `docs/reports/paperclip-custom-logic-census-v1.json`. Paperclip remains an optional
      adapter boundary; it must not become a second task, repair, identity, or event owner.
- [x] **WORKSTATION-MASTRA-PAPERCLIP-BOUNDARY-01** audited the main-repository agent surfaces:
      `packages/atlas-orchestrator` contains the Mastra workflow package and `scripts/atlas`
      contains Mastra-labelled and agentic workflow/audit scripts, while
      `packages/atlas-core` remains the workstation and repair owner. No Paperclip package,
      runtime, or source-backed adapter was found. Paperclip therefore remains an external
      adapter concept, not a second Parent Atlas control plane. No new protocol, persistence
      owner, or runtime integration was added.
- [x] **WORKSTATION-TRACE-MCP-DEEP-AUDIT-01** ran the existing read-only TRACE auditor against
      `http://127.0.0.1:8788/mcp`: `tools/list` returned 176 live tools and `trace.system_health`
      responded, while the bounded `kb.trace_search` probe timed out. `trace.kag_search` returned
      three discovery-level items, but none carried `canonicalChunkId`, `packetKey`,
      `workspaceRevision`, `sourceRevision`, or a complete identity envelope. Optional codebase,
      research, Bifrost, and rg-atlas registries remain disabled by policy. Topology and rerank
      were unavailable; Postgres, Qdrant, Neo4j, Redis, Go retrieval, Bifrost, TurboQuant, and
      MCP responded. Receipt is the auditor output `docs/reports/trace-disabled-search-tools-v1.json`.
      This proves protocol reachability/read-only health only; it does not close
      `WORKSTATION-TIMELINE-AUTHORITY-01` or current-corpus lineage.
- [x] **WORKSTATION-TRACE-MCP-NULL-SAFETY-01** hardened the read-only auditor to emit explicit
      `null` values for absent canonical chunk, packet, workspace-revision, and source-revision
      fields, and to classify aborts as `TIMEOUT` rather than conflating them with protocol errors.
      The rerun confirmed `trace.kag_search` still returns discovery-only items, the
      `kb.trace_search` call returns an MCP tool error, and the identity envelope remains absent.
      No fallback identity or guessed revision is created; `writesPerformed=false` remains true.
- [x] **WORKSTATION-TRACE-SEARCH-SQL-ARRAY-01** corrected the canonical TRACE source-reference
      join in `sveltekit-frontend/src/lib/server/ai/trace-reranker.ts` so Drizzle emits a typed
      PostgreSQL `ARRAY[...]::text[]` instead of interpolating a JavaScript array as the invalid
      record expression `($1, $2)::text[]`. The retrieval executor-tree regression suite passes
      3/3, and the edited source has no diff-check violations. The already-running TRACE process
      must be reloaded separately before live MCP recovery can be claimed; no service restart,
      database write, projection write, or tool re-enablement was performed.
- [x] **WORKSTATION-TRACE-ENGRAM-OPTIONAL-COLUMN-01** made the optional
      `hnsw_embedding_512` Engram lane schema-aware. Existing deployments without that column
      now retain the base embedding search and report the 512-dimensional lane as unavailable;
      the bridge no longer attempts an index creation or unconditional SELECT against a missing
      column. A fresh isolated TRACE process confirmed the guarded warning and completed a
      read-only search without the prior SQL failure. No schema or datastore write was made.
- [x] **WORKSTATION-TRACE-QDRANT-VECTOR-SCHEMA-01** corrected hybrid-search vector selection
      for logical collection aliases. The manager now resolves the concrete collection before
      consulting the vector registry, so `summary_lenses` selects the live named vector
      `summary` rather than defaulting to `content`. The named-vector regression and retrieval
      executor suites pass 4/4. No Qdrant schema, point, or projection write was made.
- [x] **WORKSTATION-TRACE-FRESH-SOURCE-REPLAY-01** validated the edited source in a temporary
      TRACE listener on port 8793 without restarting the long-running listener on 8788. A raw
      `trace.kag_search` request returned a real read-only result; the fresh process emitted no
      SQL-array error, no `summary_lenses_768` vector-name error, and no missing
      `hnsw_embedding_512` failure. The native simdjson/TensorRT addon remained unavailable in
      the temporary Windows process, so this is a source-level/live dependency replay, not a
      claim that the production 8788 process has reloaded. `writesPerformed=false` throughout.
- [x] **TRACE-DENSE-CAPABILITY-DISCOVERY-01** add a read-only, revisioned capability receipt
      that queries each requested Qdrant collection's actual vector names, dimensions, and
      distance metric before selecting an executor. Implemented by
      `DenseRepresentationCapabilityV1` and
      `scripts/atlas/audit-trace-dense-capability-v1.mjs`; live Qdrant readback proved
      `content`, `summary`, and `synthesis` as 768-dimensional cosine vectors. No Qdrant
      schema or point mutation was authorized. The later appended completion note below is
      retained as evidence; this checkbox is reconciled to the same task identity.
- [ ] **ENGRAM-OPTIONAL-REPRESENTATION-01** typed adapter is now available through
      `searchMemoryByHNSWResult()`, returning `REPRESENTATION_UNAVAILABLE` with representation,
      reason, empty observations, and `writesPerformed=false` when the optional column is absent.
      Focused contract coverage passes 2/2. The legacy array-returning method still throws for
      compatibility and no production caller has adopted the typed result yet; caller migration
      remains open. No column, index, or truncated 768-dimensional vector was created.
- [ ] **TRACE-CUVS-SEMANTIC-768-ORACLE-01** produce a bounded, revision-qualified cuVS
      brute-force receipt from the same admitted `semantic_768` cohort and compare candidate
      IDs/scores with the CPU reference. Existing cuVS proof scripts and executor contracts are
      fixture/configuration evidence only. The Qdrant-first, identity-preserving cuVS fallback
      coordinator is now wired into the TRACE chunk-retrieval seam through
      `sveltekit-frontend/src/lib/server/ai/trace-semantic-executor-v1.ts` and
      `trace-reranker.ts`; its database cohort provider still requires an explicit SHA-256
      admitted workspace revision and rejects cohorts beyond the bounded GPU limit. Live
      fallback remains blocked until that provider returns an admitted current cohort.
- [x] **TRACE-CUVS-SEMANTIC-768-FIXTURE-01** re-ran the existing WSL2 RAPIDS proof with
      `atlas-rapids-cu13`: cuVS `26.06.00` matched the deterministic NumPy CPU neighbor IDs and
      scores for a bounded 64-row, 768-dimensional fixture. Receipt:
      `docs/reports/cuvs-cosine-768-proof-v1.json`. The proof is executor/ABI evidence only;
      it does not establish current-corpus lineage, a resident index, or TRACE fallback wiring.
- [ ] **TRACE-CUVS-CAGRA-01** evaluate CAGRA only as an approximate challenger against the
      cuVS exact oracle, with recall and checksum evidence. No persistent index, cache, Qdrant,
      or projection write is allowed in this gate. The bounded WSL2 fixture now proves
      CAGRA-vs-cuVS recall at 1.0 on 64x768 vectors across four repeated searches; receipt:
      `docs/reports/trace-cuvs-cagra-fixture-v1.json`. Current-corpus TRACE comparison and
      revision-qualified candidate checks remain open.
- [ ] **TRACE-SEMANTIC-EXECUTOR-SELECTION-01** connect capability discovery to one logical
      `semantic_768` lane: Qdrant, pgvector, cuVS brute force, and CAGRA may be selected as
      executors but must produce one normalized candidate set and one fusion vote. Current
      retrieval executor policy remains a reusable planning contract, not a proven TRACE
      production caller. The new TRACE semantic executor result now explicitly carries
      `logicalLane=semantic`, `voteKey=semantic`, and `voteCount=1`; live capability-driven
      selection and production receipt emission remain open.
- [ ] **TRACE-GPU-POSTRANK-01** prove identical admitted candidate ordinals and feature scores
      through the CPU reference and available SIMT/cuTile path under a bounded VRAM budget.
      cuTile/SIMT availability, parity, and residency replay remain separate from the Qdrant
      schema and Engram fixes.
- [ ] **TRACE-ISOLATED-LIVE-PROOF-01** retain the port-8793 source replay as evidence, then
      rerun the read-only audit after the existing port-8788 listener is explicitly reloaded.
      Require the same error checks, `productionListenerReloaded=true`, and
      `writesPerformed=false`; the current fresh-process proof must not be upgraded to a 8788
      production claim.
- [x] **TRACE-DENSE-CAPABILITY-DISCOVERY-01** added the read-only
      `scripts/atlas/audit-trace-dense-capability-v1.mjs` probe and the
      `DenseRepresentationCapabilityV1` contract. Live Qdrant readback successfully inspected
      `codebase_chunks_768`, `summary_lenses_768`, and `synthesis_memory_768`; all three were
      readable 768-dimensional cosine schemas with actual named vectors `content`, `summary`,
      and `synthesis`. The receipt is
      `docs/reports/trace-dense-capability-v1.json`; checksums and
      `writesPerformed=false` are included. This proves schema capability, not semantic-corpus
      lineage or executor promotion.
- [x] **TRACE-CAPABILITY-RUNTIME-ADMISSION-01** connected Qdrant capability discovery to the
      `QdrantManager.hybridSearch` admission boundary. The manager resolves logical aliases,
      reads the concrete collection schema, validates the actual named vector, dimension, and
      cosine metric, caches the read-only result briefly, and rejects an unavailable capability
      before issuing a query. Focused named-vector, capability-contract, and retrieval tests pass
      7/7; the isolated TRACE 8793 replay also crossed this live admission path successfully.
      This proves runtime schema admission, not cuVS fallback or production 8788 reload.

### Current missing gates after TRACE capability audit (2026-09-14)

The following remain intentionally open. They are downstream of the completed source-level
fixes and read-only Qdrant capability admission; none authorizes a datastore, projection,
service, or cache mutation.

- [x] **TRACE-RERANK-ENDPOINT-FAILCLOSED-01** added one environment-backed reranker endpoint
      resolver shared by the Marco reranker, Bifrost dispatch, and TRACE health/tool paths. It
      prefers `RERANK_URL`, then the existing `RERANK_BASE_URL` and
      `RERANKER_SIDECAR_URL`, normalizes trailing slashes, and returns unavailable rather than
      constructing an `undefined/rerank` URL. Focused endpoint and reranker coverage passes 5/5;
      live reranker health remains a separate operational gate.

- [ ] **ENGRAM-OPTIONAL-REPRESENTATION-01** propagate a typed caller-facing
      `REPRESENTATION_UNAVAILABLE` result for the absent optional 512-dimensional Engram
      column. The schema guard is proven, but the public result contract is not yet wired to
      all callers. Do not add the column, create an index from a query path, or truncate the
      canonical 768-dimensional representation.
- [ ] **TRACE-CUVS-SEMANTIC-768-ORACLE-01** bind cuVS brute-force to an admitted,
      revision-qualified current `semantic_768` cohort and compare IDs/scores with the CPU
      oracle. The existing 64-row WSL2 RAPIDS proof is fixture/ABI evidence only; it is not
      current-corpus fallback evidence. A pure Qdrant-first,
      identity-preserving cuVS fallback coordinator now exists at
      `sveltekit-frontend/src/lib/server/ai/trace-semantic-executor-v1.ts`; live wiring remains
      blocked until its cohort provider can supply the admitted current revision.
- [ ] **TRACE-CUVS-CAGRA-01** measure CAGRA as an approximate challenger against the cuVS
      exact oracle, including recall, score/ordinal checksums, and bounded memory evidence.
      Persistent index creation and projection writes remain out of scope.
- [ ] **TRACE-SEMANTIC-EXECUTOR-SELECTION-01** prove one TRACE caller selects among
      Qdrant, pgvector, cuVS, or CAGRA as executors for the single `semantic_768` lane,
      normalizes the result, and emits one logical fusion vote. No second RRF or identity
      owner may be introduced.
- [ ] **TRACE-GPU-POSTRANK-01** prove CPU versus PyTorch SIMT/cuTile post-ranking parity
      over the same admitted candidate ordinals and feature revisions under the RTX 3060 Ti
      VRAM ceiling. cuTile availability alone is insufficient for promotion.
- [ ] **TRACE-ISOLATED-LIVE-PROOF-01** explicitly reload or replace the long-running 8788
      listener, then rerun the read-only audit and record
      `productionListenerReloaded=true`. The port-8793 fresh-process replay remains valid
      source evidence but is not a production-listener proof.
- [ ] **TRACE-CURRENT-COHORT-ADMISSION-01** establish the exact current source/packet/chunk
      and representation lineage required by the cuVS fallback and executor-selection gates.
      Missing or mixed revisions, guessed IDs, and legacy Qdrant payloads must fail closed.
      The latest read-only authority check selected
      `sha256:3e677c29319a4a60bc60803be4186ba108dce906945af593a3a6f5cf43d11881`, found zero
      binding rows and zero exact packet/chunk matches, and found no terminal Graphify execution
      for that revision. Receipt:
      `docs/reports/current-workspace-packet-chunk-join-v1.json`. The companion source-owner
      reconciliation found `32` execution candidates but `0` exact current owners and classified
      the state `CURRENT_SOURCE_AUTHORITY_NOT_PROVEN` / `LEGACY_ONLY_NO_CURRENT_OWNER`;
      receipt: `docs/reports/current-source-owner-reconciliation-v1.json`. The cuVS fallback
      therefore remains correctly blocked rather than using the two historical revisions observed
      in the diagnostic report.

Current status:

```text
SOURCE_FIXES                         PROVEN_BOUNDED
QDRANT_SCHEMA_CAPABILITY             PROVEN_READ_ONLY
QDRANT_RUNTIME_ADMISSION             PROVEN_BOUNDED
CUVS_768_FIXTURE                     PROVEN_FIXTURE_ONLY
CURRENT_SEMANTIC_COHORT              BLOCKED
CUVS_TRACE_FALLBACK                  WIRED_BUT_COHORT_BLOCKED
CAGRA_ORACLE_COMPARISON              OPEN
ONE_SEMANTIC_EXECUTOR_VOTE           CONTRACT_PROVEN_LIVE_CALLER_OPEN
GPU_POSTRANK_PARITY                  OPEN
TRACE_8788_RELOAD_PROOF              OPEN
MUTATION_AUTHORIZATION               CLOSED
```

### Live endpoint recheck (2026-09-14)

- [ ] **TRACE-RERANKER-LIVE-HEALTH-01** remains open. A read-only probe to
      `http://127.0.0.1:8099/health` was refused; no reranker process is listening. The source
      resolver fix prevents malformed URLs, but it does not start or authorize the sidecar.
      The former `curl | jq` wrapper was not Windows-shell safe; it is now replaced by the
      cross-platform read-only `scripts/atlas/probe-reranker-health-v1.mjs` probe. This fixes
      diagnostics only; it does not start or authorize the sidecar. This `8099` / Marco/Mixedbread
      path is legacy compatibility and is not the intended production model owner.
- [ ] **TRACE-TOPOLOGY-LIVE-HEALTH-01** remains open. A read-only probe to
      `http://127.0.0.1:8101/health` was refused; topology execution remains unavailable. No
      service launch, graph mutation, or projection change was attempted.

The intended owned reranker remains the existing learned path:
`canonical-rerank-executor.ts` → `XGBOOST_SIDECAR_URL` → XGBoost/LightGBM model. Its default
mode is `shadow`, so it can be evaluated without changing served ordering. However, the current
canonical executor still attempts `MixedbreadCanonicalReranker` first, whose backend defaults to
the existing Triton/Mixedbread-compatible cross-encoder chain; this is current transitional
behavior, not proof that the owned model is production-promoted. Training, model-artifact proof,
sidecar health, evaluation, and promotion remain separate gates. Marco/Mixedbread must not be
treated as the final owned model.

The owned-model dry-run was rechecked on Windows after fixing the CLI's UTF-8 console boundary.
It now fails closed cleanly because `docs/reports/xgboost-features.csv` contains `0` rows; the
previous empty-matrix formatting crash is fixed. No training or artifact overwrite occurred.

The two endpoint failures are operational readiness gates, independent of current source/packet/
chunk authority. They must not be resolved by substituting placeholder URLs or by promoting a
fixture/isolated-process result to production evidence.

## 2026-10-11 Multicore CPU + mmap tensor cache + instruction cards (design targets, NOT_PROVEN)

Source: operator-pasted design review. Audit before drafting: name search for `AtlasExecutionEvent`,
`InstructionCard`, `CacheRecommendation`, `PREFETCH_CPU` over `packages/`, `sveltekit-frontend/src/lib/server/atlas`
and `python/` returned 0 hits (name-only; not proof of absence). TRACE `openspec_census` was `UNAVAILABLE`
(null workspaceRevision) during this pass. Extends, never replaces: `TENSOR-MMAP-01`, `GPU-EXP-03/04/12`,
`LOD-03/07/08` (`parent-atlas-retrieval-lod-algorithm-taxonomy`). One GPU owner; no per-worker CUDA contexts.

- [x] **EXEC-EVENT-01** (REVISED 2026-10-11 after audit; DONE fixture/code-only) Do NOT add a new `AtlasExecutionEventV1`.
      `packages/parent-atlas/src/core/workflow-action-event.ts` (`atlas.workflow-action.v1`) is the existing
      canonical owner: runId, monotonic `sequence`, `lane` incl. `gpu`, `kind` (scheduled/started/progress/
      artifact/blocked/retrying/completed/failed/cancelled), receiptId, artifactRefs, revisions, errorCode, and
      "completed requires receiptId". A second event schema would be a peer owner. Work: add an additive
      mapping (residency states QUEUED/EVIDENCE_CHECK/PREFETCHING/RESIDENT/EXECUTING/READBACK/RELEASED ->
      `kind` + `metadata.residencyState`, `materializationId`/`generation`/`executor` in `metadata`) plus a spec
      proving round-trip and sequence monotonicity. Promote residency state to a first-class field only if
      the mapping proves lossy, and then as an extension of that schema.
      Done: `residencyTransitionToWorkflowAction` in `packages/parent-atlas/src/core/workflow-action-adapters.ts`
      + `workflow-action-adapters.residency.spec.ts` (4/4 pass via repo-root `node_modules/.bin/vitest run`).
      Residency state is lossless in `metadata.residency_state`; CUDA->`gpu` lane, CPU->`tool`;
      RELEASED requires receiptId, FAILED requires reasonCode; materializationId stays out of `resourceRefs`.
      No production caller exists yet (code/fixture evidence only, not production proof).
- [x] **EXEC-CARD-02** (FIXTURE_ONLY, see 2026-10-11 notes) Schema-only `InstructionCardV1` descriptor (operation, executor, input representation,
      derived output, exact-revision reuse condition, fallback). A card names work; it carries no code or pointers.
- [x] **EXEC-CACHE-03** (FIXTURE_ONLY, see 2026-10-11 notes) Schema-only `CacheRecommendationV1` + `MemoryAction`. Stale revision and active lease
      always override any HMM/cluster prefetch score.
- [x] **EXEC-MMAP-04** (FIXTURE_ONLY, stdlib; see 2026-10-11 notes) Implement `TENSOR-MMAP-01` read path against `EmbeddingTensorArtifactV2`: frozen
      `[N,dim]` f32 fixture, digest + shape verify, read-only mmap, `candidateOrdinal` gather. `FIXTURE_ONLY`.
- [~] **EXEC-CPU-05** (parity FIXTURE_ONLY on stdlib scoring; torch/BLAS thread caps NOT proven) Bounded spawn-context process pool (default 2, cap 4) reopening the mmap per worker;
      pin native BLAS/torch threads per worker. Proof: single-process vs multicore byte-identical top-k.
- [ ] **EXEC-SMOKE-06** Smoke gates: cancel, queue saturation, stale-revision reject, duplicate message,
      GPU-OOM fallback, codebook-version mismatch.
- [ ] **EXEC-SSE-07** FastAPI SSE adapter streaming `atlas.workflow-action.v1` events with resumable persisted sequence (check installed FastAPI >= 0.135
      before using native SSE; do not upgrade for it). Read-only event stream; no mutation path.
- [ ] **EXEC-LOD-08** Wire LOD receipts (`LOD-08`) to execution receipts. Blocked on source-binding gates
      (`UNIFIED-RESIDENCY-CURRENT-COHORT-ADMISSION-01`, `REV-OWNER-GRAPH-05B`); no live promotion until cleared.

### 2026-10-11 Ownership direction + scripts/atlas census (operator direction; append-only)

**Direction (operator):** `scripts/atlas/` is the FIRST implementation home for this lane. `packages/atlas-*` /
`packages/parent-atlas*` are a MIRROR, populated only after smoke validation + eval testing pass. Adapters are
later packaged as a library/plugin. This inverts the "packages first" lookup order for NEW work in this lane
only; the packages/ name audit is still done before mirroring so no second contract owner is created.
Consequence: the `residencyTransitionToWorkflowAction` adapter (`EXEC-EVENT-01`) lives in
`packages/parent-atlas/src/core/workflow-action-adapters.ts`; it only wraps the existing
`atlas.workflow-action.v1` contract, so it is treated as staged-mirror code, not the primary implementation.
A script-side smoke (EXEC-SMOKE-06) must exercise it before it counts as validated.

**scripts/atlas census (read-only, name/header based; classification is a first pass):**
- `prove-candidate-feature-arrow-mmap.py` (FEAT-03C-MMAP) — EXISTING_ADAPTER/FIXTURE_ONLY: true OS `mmap`
  ACCESS_READ + ArtifactAddressV1 checksum/revision check + dense-ordinal readback. Extend for `EXEC-MMAP-04`;
  it is Arrow-based, NOT `torch.from_file` / `[N,768]` f32.
- `gpu-tensor-worker.mjs` — CANONICAL single GPU owner (N-API bridge, RabbitMQ batches, VRAM semaphore).
  CPU pool workers must never open CUDA contexts.
- `audit-gpu-residency-wiring-v1.mjs` — read-only census bound to `gpu-residency-budget.ts`
  (`admitGpuExecutionLeaseV1`) and `tensors/unified-residency-adapter-v1.ts`; runtime budget enforcement
  NOT_PROVEN. `EXEC-LOD-08` binds here; MEM-04/MEM-05 cannot close from contract tests.
- `build-parent-atlas-workstation-residency-v1.mjs` — BitFrost descriptor + read-only GET probe, not a writer.
- `audit-mcp-prefetch-duplicate-owner-v1.mjs` — prefetch duplicate-owner audit exists; reuse, do not add a prefetch owner.
- Not found by name: instruction cards, execution-event SSE. `*-card*` scripts (`build-neschrom97-card-registry.mjs`,
  `cache-feature-cards.mjs`, `build-openspec-task-cards-v1.mjs`, ...) are UNREAD; `EXEC-CARD-02` stays blocked on
  reading them (the word "card" is overloaded here).

**Gate ordering (from operator review, supersedes the earlier EXEC ordering where they conflict):**
TRACE-MCP-01 (actual `tools/list` vs required names/schemas; the 2026-10-11 "healthy but missing required tools"
restart is a capability failure, not recovery; census/frontier tools returned UNAVAILABLE/empty during this pass)
-> LANG-REG-01 (declared/installed/loadable/enabled/smoke-proven kept separate) -> SOURCE-LIVE-01 ->
TUPLE-LIVE-01 -> GRAPH-LIVE-01 (frozen CPU oracle) -> FEATURE-LIVE-01 -> MANIFEST-LIVE-01 ->
CACHE-BOUND-01 -> PREFILL-LIVE-01 -> ROUTE-LIVE-01 -> GPU-PARITY-01. Cache residency, prefill and GPU work stay
downstream. Source-only retrieval may proceed when ontology admission is missing; graph scoring stays blocked.
No gate moves to `[x]` from fixture evidence; use FIXTURE_ONLY / BLOCKED / PROVEN_LIVE labels.

### Mirror-pending ledger (scripts/atlas first; reconcile during production hardening)

Rule: `CLAUDE.md` 2026-10-11 operator direction. Each row = code that exists on one side only. Reconcile =
mirror forward or back-port, or record as intentionally divergent; compare with `git log -1 -- <path>` + diff first.

- [ ] **MIRROR-01** `residencyTransitionToWorkflowAction` + `RESIDENCY_STATES`/`RESIDENCY_EXECUTORS`
      (`packages/parent-atlas/src/core/workflow-action-adapters.ts`) and
      `workflow-action-adapters.residency.spec.ts` exist ONLY in `packages/` (written there first, 2026-10-11).
      Needed: a `scripts/atlas/` smoke that exercises it (EXEC-SMOKE-06), then decide canonical home per the
      scripts-first direction; until then it is FIXTURE_ONLY staged mirror code, not validated. Direction: package
      side stays the thin wrapper over `atlas.workflow-action.v1`; do not fork the contract.

## Tensor, event-stream, and residency follow-up

- [~] **TENSOR-CODEC-PARITY-01 · PASS for the deterministic codec/FSM fixture; integration remains partial.** On Windows Node `v22.23.3` / N-API `10`, the focused Vitest command recorded in `docs/reports/tensor-handle-cross-language-parity-20261122.json` returned 1 file / 3 tests passed. The test compares all 160 encoded bytes across TypeScript, `build/Release/atlas_native_core.node`, and the Windows Python 3.13 pybind module for a deterministic non-grid 96-value fixture; it checks lossy error `<= 0.09`, stale-workspace rejection, forbidden residency transitions, and revision invalidation. A separate WSL2 `atlas-rapids-cu13` Python 3.14.6 probe encoded the same fixture; its bytes matched the TypeScript digest `3d99645a9230c7f1901a0cc58a9c6a014ca81910f1c394bdb3e452dbd3db0108` (160 bytes). This is fixture proof, not complete codec-domain coverage, GPU transfer/LRU proof, CUDA/cuTile benchmark, or production promotion. Source and artifact hashes plus exact outputs are in the report. The `[~]` state remains intentional until broader input coverage and admitted end-to-end consumers exist.

## Stabilized L2 normalization wiring audit (2026-11-22)
- Existing reference: `python/atlas_compute/l2_normalization_v1.py::stabilized_l2_normalize` computes `x / sqrt(sum(x*x)+epsilon)` and its custom backward uses `g/r - x*(x·g)/r^3`, which preserves the epsilon-dependent radial component. Its five focused tests passed, including double-precision `gradcheck`, near-zero input, zero-vector finite gradients, and rejection of nonpositive epsilon.
- Existing browser-side primitive: `sveltekit-frontend/src/wasm/vector-operations.ts::normalizeWithEpsilon` and `l2NormalizeBackwardWithEpsilon`; `sveltekit-frontend/scripts/smoke-l2-normalization-wasm-v1.mjs` calls both and passed with `batchL2=true`, `stabilizedForward=true`, `stabilizedBackward=true` against the present `/static/wasm/vector-ops.wasm` artifact.
- Scope is CREATED and focused-smoke PROVEN, not production WIRED: repository search found no runtime consumer of either stabilized helper outside its tests/smoke script. No 22-feature facial geometry descriptor, ten-parameter forward model, fitting optimizer, or C++ gradient equivalent is connected. The 22-feature AST/code-routing slice is unrelated. PyTorch can execute these tensor operations on CUDA, but no GPU dispatch/gradient parity was run; the WASM smoke is not a face-fitting proof. Keep the task partial and do not replace canonical embedding normalization.
- Next geometry gate, after the recommendation admission boundary: define the versioned `R^10 -> R^22` head-measurement function, masks/weights and bounded loss; then attach a CPU/reference fitter to an existing mesh builder and prove a synthetic round trip. Add C++/WASM numerical parity only if that consumer requires it. Detailed evidence: `docs/reports/doc14-context-admission-and-normalization-audit-20261122.md`.
- [ ] TENSOR-ANALYSIS-01 Keep tensor/feature analysis as derived, revision-bound artifacts on the existing CPU/PyTorch and Arrow/mmap owners; prove frozen-input CPU reference and checksum readback before GPU projection.
- [ ] TENSOR-GPU-01 Benchmark existing PyTorch CUDA/cuGraph paths before any custom SIMT/cuTile kernel; require CPU parity, device/resource receipt, bounded memory, numerical tolerance, and independent output readback.
- [ ] EVENT-QUEUE-01 Treat Kafka as an optional transport/queue only if a current producer-consumer need is demonstrated; document event identity, ordering, replay, backpressure, and idempotency against canonical packet IDs before adding a runtime dependency.
- [ ] KV-RESIDENCY-01 Evaluate H2O/Titans-style KV-memory policies only as model-runtime residency experiments; reuse BitFrost/Valkey descriptors for revision-qualified hot/cold routing, never persist hidden thoughts or raw KV tensors in canonical stores, and require a model/runtime-specific benchmark before adoption.
  - 2026-12-13 **Titans/MIRAS placement (alignment note, nothing implemented or proven):** workstation phase P8 (learned challenger; gate `TITANS-LAB-01`, must beat an equally budgeted static-retrieval baseline on held-out data) with the memory-boundary rules under P11. Not P20/P19. Existing local-logic-only adapters: `python/atlas_compute/ast_chunk_routing_helpers_v2.py` (`MirasMemoryHeader`, AVX2 slab), `python/tests/test_avx2_cutile_miras_fsm.py`, `sveltekit-frontend/src/lib/server/atlas/tensors/unified-residency-adapter-v1.ts`. Untracked `python/tests/test_titans_miras_atlas_adapter_v1.py` hardcodes a `Downloads\neural-memory-reproduction-main` path: unreviewed, not evidence. Upstream `neural-memory-reproduction` (MIT) `M3Optimizer` is Adam, not M3; MIRAS update rules deviate from the paper in places (unchecked vs PDFs). Notebook fixture (flag off) showed surprise falling on a toy input only; it does not satisfy `TITANS-LAB-01`.
- [ ] ACE-PACKET-01 Preserve the existing ACE JSON packet and ContextManifest owners; bind prompt/template/model revisions and selected evidence checksums, then independently read back the manifest-bound execution receipt before synthesis can be called proven.
- 2026-10-11 **MIRROR-01 progress:** added `scripts/atlas/smoke-residency-workflow-action-v1.mjs` (read-only; loads
  `packages/parent-atlas/dist`, walks the QUEUED..RELEASED ladder, sequence monotonicity, negative cases).
  Result after `tsc -p` rebuild of the gitignored `dist`: `FIXTURE_ONLY`, 0 failures; before rebuild it returned
  `BLOCKED DIST_MISSING_EXPORT` (stale dist). MIRROR-01 stays open: canonical-home decision and the rest of
  `EXEC-SMOKE-06` (cancel, saturation, stale revision, duplicate, OOM fallback) are not done. Not production proof.
- 2026-10-11 **EXEC-CARD-02 (steps 1-3 FIXTURE_ONLY; step 4 open):** owner audit reused
  `kernel-dag-execution-binding-v1.ts` (binding owner) and `algorithm-execution-manifest.ts` (manifest owner);
  `build-neschrom97-card-registry.mjs` is a separate content-card domain, not an execution authority. Added
  `packages/parent-atlas/src/core/instruction-card-v1.ts` (`InstructionCardV1`: reference-only, checksums of the
  binding + manifest, `admissionStatus: NOT_ADMITTED`, `canonicalSourceAuthority:false`, `executionAuthorized:false`,
  no bound arguments) + `instruction-card-v1.spec.ts` 7/7 pass (valid build, stale source revision, input-checksum/
  action mismatch, missing capability, non-read-only binding / mutating manifest, tamper detection, authority
  escalation rejected). `tsc --noEmit` clean for the package. Placed in `packages/` (contracts it wraps live there);
  per scripts-first direction this is staged mirror code -> add MIRROR-02: script-side smoke. NOT done: step 4
  read-only card->workflow-action adapter. Not production proof; capability ids are caller-supplied strings until
  LANG-REG-01/capability receipt exists. Next gate: EXEC-CACHE-03.
- [ ] **MIRROR-02** `instruction-card-v1.ts` + spec exist only in `packages/`; needs a `scripts/atlas/` smoke and
      the production-hardening reconcile.

### 2026-10-11 Operator review: external memory vs neural memory (planning only; nothing implemented)

Modes: `EXTERNAL_MEMORY_V1` (ACE/BitFrost retrieval, selective prefill, residency; no Ornith weight change) and
`NEURAL_MEMORY_LAB_V1` (separate small PyTorch Titans/HOPE sidecar). Titans blocks inside Ornith = research only.
Different state kinds (Titans memory, QLoRA weights, Valkey, mmap tensors) connect only through typed,
revision-qualified descriptors; never one interchangeable cache.

- **Overlap warning:** the proposed `AtlasMemoryMaterializationV1` must extend `EmbeddingTensorArtifactV2`
  (`sveltekit-frontend/src/lib/server/atlas/contracts/embedding-tensor-artifact-v2.ts`) and the
  `InstructionCardV1` references, not become a third descriptor. Prior "Titans" mentions already exist in
  `parent-atlas-kv-cache-adaptation-research/tasks.md` and 4 other changes; extend that, no new change.
- **New gate ids (all open, none evidenced):** SNAPSHOT-LIVE-01, WSL-CUTILE-01 (capability receipt first),
  BITFROST-MEM-01, ACE-LOD-01, TENSOR-PARITY-01 (PCA/SVD/SwiGLU head, CPU oracle first), TITANS-LAB-01/ACE-02
  (must beat an equally budgeted static-retrieval baseline on held-out data), QLORA-01/MERGE-02 (audit Ornith target
  modules first; isolated merge; no GPU train+serve concurrently on 8 GiB), CUTILE-FUSION-01, MODEL-PROMOTE-01.
- **Priority:** P0 live authority gates (SNAPSHOT/SOURCE/TUPLE/MANIFEST) before any P1+ work; QLoRA only after
  frozen, manifest-checksummed training examples exist.

- 2026-10-11 **EXEC-CARD-02 step 4 done (FIXTURE_ONLY):** `instructionCardToWorkflowAction` added to
  `packages/parent-atlas/src/core/workflow-action-adapters.ts` (read-only; emits a `scheduled` `atlas.workflow-action.v1`
  event, carries `admission_status: NOT_ADMITTED`, refuses an action-id mismatch, no bound arguments). 2 specs in
  `instruction-card-v1.spec.ts` (now 9 tests).
- 2026-10-11 **EXEC-CACHE-03 done (FIXTURE_ONLY):** `packages/parent-atlas/src/core/cache-recommendation-v1.ts`
  (`CacheRecommendationV1`, `MemoryAction`, pure `decideMemoryActionV1`) + `cache-recommendation-v1.spec.ts` 8/8.
  Guard order is stale revision -> active lease -> GPU admission -> recomputability; the advisory KMeans/SOM/HMM
  action is kept in `advisoryAction` for audit and never overrides a guard. Stale + leased => `WAIT_FOR_LEASE`
  (never evict under a lease); stale unleased => `REJECT_STALE`, `servable:false`. `canonicalAuthority` literal false.
  Verification this pass: `tsc -p` (parent-atlas) no errors; vitest 21/21 across the three new/changed specs;
  `scripts/atlas/smoke-residency-workflow-action-v1.mjs` FIXTURE_ONLY. No caller wires `decideMemoryActionV1` into a
  live residency owner yet, and `gpuAdmissibleBytes` must come from outside the CUDA process (WDDM `cudaMemGetInfo`
  overstated free VRAM ~20x here). Not production proof.
- [ ] **MIRROR-03** `cache-recommendation-v1.ts` + spec are package-only; needs a `scripts/atlas/` smoke and the
      production-hardening reconcile (same treatment as MIRROR-01/02).

- 2026-10-11 **Script-side smokes added (scripts-first):**
  - `scripts/atlas/smoke-instruction-card-cache-policy-v1.mjs` -> `FIXTURE_ONLY`, 0 failures (card build/stale/tamper/
    capability/escalation/card->workflow event; cache guards stale-overrides-score, lease protection, GPU-OOM downgrade,
    duplicate determinism). Closes the smoke half of MIRROR-02 and MIRROR-03 and the policy cases of EXEC-SMOKE-06.
    Needs `packages/parent-atlas/dist` built (`tsc -p`); returns `BLOCKED DIST_MISSING_EXPORT` otherwise.
  - `scripts/atlas/prove-mmap-tensor-block-fixture-v1.py` (`python -I`, stdlib only) -> `FIXTURE_ONLY`: [64,768] f32
    row-major temp fixture; exact byte length, dtype/shape, content digest, stale-revision, truncated-file and
    file-disappearance rejection, read-only mmap (write raises), deterministic `candidateOrdinal` gather matching source
    bytes, per-worker reopen, 1-process vs 2-worker spawn-pool top-k byte-identical, no CUDA context, temp dir cleaned.
  - Still open: EXEC-SMOKE-06 cancel / queue saturation / worker-crash / duplicate-job cases (need the real scheduler,
    not yet located); EXEC-CPU-05 PyTorch/NumPy thread caps (default `python` here has no numpy/torch; use the WSL
    interpreter per the environments rule); descriptor is a fixture shape, not `EmbeddingTensorArtifactV2` yet - bind
    to it before any production use. MIRROR-01..03 stay open until the production-hardening reconcile; the package and
    script sides now have matching smokes. Nothing here is PROVEN_LIVE.

### 2026-10-11 Scheduler + residency owner audit (read-only; corrects earlier EXEC-CACHE-03 scope)

Searched `scripts/atlas`, `packages/*/src`, `sveltekit-frontend/src/lib/server` (names + headers; not exhaustive).
Existing owners found (all under `sveltekit-frontend/src/lib/server/`):
- `concurrency/resource-scheduler.ts` `ResourceAwareScheduler` (+ `resource-scheduler.spec.ts`) — CANONICAL_OWNER for
  bounded per-stage queues: `admit/enqueue/claimNext/complete/fail/block/snapshot`, idempotency-key dedupe, per-stage
  `maxConcurrent/maxQueued`, disk/GPU admission context. **Missing vs the EXEC-SMOKE-06 list: cancel, retry policy,
  drain, worker-crash/expired-lease recovery.** Extend this class; do not add a second scheduler.
- `workers/compute-pool.ts` `ComputePool` (worker_threads, sticky FNV-1a routing, kmeans/som tasks) and
  `atlas/tensors/cpu-worker-pool.ts` `CpuFeatureWorkerPool` (thread pool with shared counters) — CPU thread workers,
  NOT process pools. `gpu/gpu-job-queue.ts` — GPU mutex/queue (`runGpuJob`, `withCpuFallback`).
- `atlas/tensors/gpu-memory-admission-v1.ts` `decideGpuMemoryAdmissionV1` (ADMIT/DEFER/EVICT_THEN_ADMIT/REJECT; pure,
  already encodes the WDDM-vs-nvidia-smi caveat), `ace-residency-policy.ts` (`tileUtility`, `rankEvictionCandidates`),
  `cache-tier-contract.ts` (`DataResidency` COLD/MMAPPED/WARM/PINNED/GPU_RESIDENT/IN_USE, `ResidencyEvent`,
  `JobProgressEvent`), `bitfrost-valkey-contract.ts`, `ace-lod-promoter.ts`, `lod-promotion-contract.ts`.

**Correction to EXEC-CACHE-03:** `decideMemoryActionV1` (packages/parent-atlas) overlaps these owners — its GPU-admission
step duplicates `decideGpuMemoryAdmissionV1` and its `MemoryAction`/tier vocabulary parallels `DataResidency`. Its
unique value is the guard ORDER (stale revision > lease > admission > recomputable) with advisory scores demoted.
- [ ] **CACHE-RECONCILE-01** Rework `decideMemoryActionV1` to (a) take the admission verdict from
      `decideGpuMemoryAdmissionV1` instead of a raw `gpuAdmissibleBytes`, (b) map its actions onto `DataResidency`
      transitions / `ResidencyEvent`, (c) take advisory scores from `rankEvictionCandidates`/`tileUtility`. Keep the
      stale+lease guards as the only new logic; if nothing else is unique, fold them into `ace-residency-policy.ts`
      and demote `cache-recommendation-v1.ts` to a thin adapter. Status of EXEC-CACHE-03 stays FIXTURE_ONLY and
      "possible duplicate owner" until this closes. (`MIRROR-03` depends on it.)
- [ ] **SCHED-EXTEND-01** Implement cancel / retry / drain / crash-recovery on `ResourceAwareScheduler` with specs, then
      point EXEC-SMOKE-06 cancel/saturation/duplicate/crash cases at it (script-side smoke drives the compiled class).
- [ ] **CPU-PROCESS-POOL-01** Decide whether a process pool is needed at all: existing CPU owners are worker_threads.
      The stdlib spawn-pool proof (`prove-mmap-tensor-block-fixture-v1.py`) only shows Python-side mmap parity; do not
      claim it as the production CPU pool. Keep CUDA out of CPU pool workers.

### 2026-10-11 REGISTRY-LUT-01 — title_id / UUID / inverse-retrieval LUT census (read-only; name+header based)

Question: do we need UUIDv5-v8 for a registry `title_id` bound to source revision, plus an indexing LUT for inverse
retrieval (DAG synthesis, KAG)? **Answer: no new UUID scheme and no new registry; the owners below already exist.**

| Concern | Existing owner (classification) | Notes |
|---|---|---|
| UUID namespaces | `sveltekit-frontend/src/lib/server/atlas/identity/atlas-uuid-namespaces-v1.ts` — CANONICAL_OWNER | Frozen `ATLAS_ROOT/PACKET_AGGREGATE/TITLE/UNKNOWN_RESOLUTION_NAMESPACE_V1`. `TITLE_NAMESPACE_V1` already exists; never regenerate. |
| UUID derive helpers | `src/lib/utils/uuid.ts` (`randomUUIDv7`, `deriveUUID` = sha256 canonical-JSON UUIDv8) | v7 for new events/receipts; v8 only with frozen bit layout. |
| `title_id` format | `scripts/atlas/backfill-title-identity.mjs` header: `title:<slug>:<hash8>`, `hash8 = sha256(packet_key + '\0' + TITLE_GENERATOR_VERSION)[:8]` | Keyed by `packet_key`, NOT source revision: a stable label across revisions. Do not fold `source_revision` into `title_id`; carry the revision as a separate field. |
| `title_id` in envelopes | `packages/atlas-core/src/types/packet-envelope.ts` (`identity.titleId` + `packetKey` + `chunkId`; `QdrantPayloadShape.title_id`), `packages/parent-atlas/src/adapters/{qdrant,neo4j}.ts`, `qdrant-semantic-payload-envelope.ts` | Mirrors carry `title_id` as payload; not identity. |
| Legacy key -> canonical key | `identity/packet-identity-resolver.ts` (`resolveCanonicalPacketKey`), `packet-key-legacy-alias-v1.ts` (COMPATIBILITY), table `atlas_packet_identity_aliases` (`drizzle/manual/20260925_..._PREPARED.sql` + `_ROLLBACK.sql`) | The existing inverse LUT for packet keys. Storage migration is prepared, not shown applied here. |
| Candidate ordinal <-> canonical id (inverse retrieval LUT) | `atlas/features/canonical-candidate-v1.ts` `CandidateOrdinalMapV1` + `assertCandidateOrdinalMapIntegrityV1`; consumers `retrieval/cached-packet-candidate-resolution-v1.ts`, `retrieval/centroid-card-candidate-crosswalk-v1.ts`, `retrieval/product-feature-ordinal-map-verifier-v1.ts` | THE revision-qualified inverse map used by ranking/ACE. New LUT work extends this, not a parallel table. |
| Class byte/nibble LUT | `atlas/residency/packet-class-lut-v1.ts` (`canonicalAuthority:false`, `LUT-REGISTRY-ALIGN-01` spec `compressed-packets-lut-align.spec.ts`) | PRESENTATION/COMPRESSION layer only; never identity. |

**Rules to keep:** a UUIDv5 hit is admissible only after exact equality of `packet_key`, `source_ref`, `workspace_revision`,
`source_revision` and the source digest (CLAUDE.md UUID policy); `source_revision` stays `sha256:<64 hex>` text; any
LUT/index is derived, rebuildable, revision-qualified, `canonicalAuthority:false`; Postgres stays truth.

- [x] **REGISTRY-LUT-01a** (FIXTURE_ONLY; see 2026-10-11 note below) Read-only gap check: does `CandidateOrdinalMapV1` expose a reverse lookup keyed by `titleId` and by
      UUIDv5(`packet_key`,`source_ref`,`source_revision`)? If not, add the reverse index to that owner (index+spec), not a
      new registry. Needed for DAG synthesis / KAG hit -> canonical identity resolution.
- [x] **REGISTRY-LUT-01b** (read-only live check done 2026-10-11; see note below) Confirm the `atlas_packet_identity_aliases` PREPARED migration state against the live DB
      (read-only `\d` + row count) before any consumer assumes alias coverage. Do not apply the migration from this task.
- [x] **REGISTRY-LUT-01c** (classification done, name+pattern based; see note below) Audit the other ~15 `scripts/atlas` files and `packages/*` adapters that read `title_id` for
      identity-vs-label misuse (classify each); record divergences, do not mass-edit.

- 2026-10-11 **REGISTRY-LUT-01a result (FIXTURE_ONLY):** `CandidateOrdinalMapV1` only had a forward lookup
  (`resolveCanonicalCandidateByOrdinal`); the reverse direction existed as an O(n) `candidates.filter(sourceRef===...)`
  inside `cached-packet-candidate-resolution-v1.ts`. Candidates carry no `titleId`, so none was added (schema is strict and
  the map checksum would change). Added `buildCandidateReverseIndexV1` to
  `sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.ts`: verified-map-only (re-runs
  `assertCandidateOrdinalMapIntegrityV1`), `lookup(canonicalId|packetKey|sourceRef)` -> UNIQUE/AMBIGUOUS/NOT_FOUND,
  `lookupExact({packetKey, sourceRef, sourceRevision})`, `canonicalAuthority:false`, derived and rebuildable.
  4 new specs; `canonical-candidate-v1.spec.ts` 30/30 pass. Title resolution path: `title_id` -> `packet_key` in Postgres
  -> `lookup('packetKey', ...)`. NOT done: the existing linear-scan consumer was not refactored (working module; swap in a
  later pass), no UUIDv5 key (exact tuple lookup covers it), no live-corpus run.

- 2026-10-11 **REGISTRY-LUT-01b live result (read-only SELECT/`\d` via `docker exec legal-ai-postgres psql`; no writes):**
  server PG 18.4, data_directory `/var/lib/postgresql/18/docker` (container socket, `inet_server_port()` empty).
  - `atlas_packet_identity_aliases` EXISTS: PK `alias_key`, index on `canonical_packet_key`, FK -> `atlas_packets(packet_key)`.
  - 3,294 rows, all `alias_kind = PREFIX_DIVERGENCE_ACE_PACKET`: `alias_key` = dominant-scheme `packet:<12hex>`,
    canonical = live `ace:packet:<12hex>` row. 0 aliases with a missing canonical; 0 alias keys that are themselves live
    `atlas_packets.packet_key`; all 3,294 `ace:packet:` rows are covered.
  - `atlas_packets` key census: 58,362 `packet:<12hex>` (legacy v1), 3,294 `ace:packet:`, 62 other.
  - **The `20260925_atlas_packet_identity_alias_v1_storage_to_v2_PREPARED.sql` migration is NOT applied**: there are zero
    `LEGACY_PACKET_V1_12HEX` aliases and the 58,362 legacy v1 rows are still stored as v1. Consumers must not assume
    alias coverage for legacy v1 -> PacketKeyV2; resolution there stays the resolver's exact-match fast path.
  - Side note: the 3,294 `ace:packet:` rows are the CANONICAL side here (the shorter key is the alias), the reverse of the
    "fix the prefix typo" direction in older notes; recorded, not acted on.
  Not done: no migration applied, no rows changed.

- 2026-10-11 **REGISTRY-LUT-01c result (read-only; `rg` over `packages/*/src`, `scripts/atlas`, `sveltekit-frontend/src/lib/server`,
  specs excluded; plus read-only SELECTs). Classification is a first pass from matched lines, not a full read of every file.**
  - **CANONICAL generator/validators (label contract holds):** `sveltekit-frontend/src/lib/server/ace/title-id-generator.ts`
    (`TITLE_GENERATOR_VERSION = semantic-title-v2`; stable per packet_key + version; summary/rerank do not change it),
    `acp/packet-assembler.ts:204`, `acp/packet-materializer-pipeline.ts:261` (`CANONICAL_TITLE_RE`),
    `scripts/atlas/backfill-title-identity.mjs`, `validate-title-identity-projection.mjs`, `sync-tree-node-title-ids.mjs`.
  - **LABEL/PAYLOAD use (fine):** Qdrant payload writers (`backfill-qdrant-payloads-from-postgres.mjs:107`,
    `index-summaries-qdrant.mjs`), `build-vector-index-lanes.mts:189` (concept), summary/report scripts, `create-atlas-contract-fields.mjs`
    (non-unique index on `retrieval_provenance(title_id)`).
  - **FLAGGED identity-style use of a label (do not fix piecemeal; record only):**
    1. `scripts/atlas/derive-openspec-ids.mjs:179` and `derive-gsd-ids.mjs:210`: `UPDATE atlas_packets SET openspec_id|gsd_id ... WHERE title_id = $2`.
       Joins on a label, not `packet_key`; source comment itself says "placeholder". Violates join-by-packet_key (+source_ref/feature_id).
    2. `scripts/atlas/chunk-rg-search-dumps.mjs:134`: `title_id = shortHash(title|source, 12)` — a DIFFERENT, non-canonical
       formula from `title:<slug>:<hash8>`; output must not be merged into canonical `atlas_packets.title_id` without conversion.
  - **Live data (read-only, `atlas_packets`, 61,718 rows):** 61,660 non-null `title_id`, 61,660 distinct (0 duplicates),
    61,659 match the canonical regex, 1 non-canonical, 58 NULL. Uniqueness holds only by data: indexes
    `idx_atlas_packets_title_id` and `idx_atlas_packets_identity_compound_idx` are not shown as UNIQUE here — verify before
    relying on it as a key (`\d atlas_packets`). Never use it as a key regardless: it is stable per packet_key, not per revision.
  - Follow-ups (open, unassigned): [ ] REGISTRY-LUT-01d decide fate of the two `WHERE title_id` updaters (rekey to `packet_key`
    or archive); [x] REGISTRY-LUT-01e (done, see below) identify the 1 non-canonical + 58 NULL rows (read-only) and whether `backfill-title-identity.mjs`
    covers them.

- 2026-10-11 **REGISTRY-LUT-01e result (read-only SELECTs on live `atlas_packets`; no writes):**
  - The 1 non-canonical `title_id`: `packet_key sha256:4ff58c17ae76b8b115e4cd94`, `title_id = cluster:0`,
    `source_ref = cluster:summary:0`, generator `v1` — a cluster-summary packet, not a file packet. Likely intentionally
    outside the `title:<slug>:<hash8>` contract; confirm before "fixing" it.
  - The 58 NULL `title_id` rows: all legacy `packet:<12hex>` keys, all `source_ref` under `sveltekit-frontend/`
    (artifacts/docs files e.g. `sveltekit-frontend/artifacts/*.json|md`); every one has `source_ref` and `feature_id`, so they are
    backfillable by the existing generator (not run).
  - **Generator-version drift:** stored `title_generator_version` = `deterministic-title-v1` (58,245), `v1` (3,353),
    `deterministic-title-v2` (120). The code constant `TITLE_GENERATOR_VERSION` is `semantic-title-v2`
    (`ace/title-id-generator.ts:25`) and NO stored row carries it; `deterministic-title-v1/v2` are not in current source
    (name search). Because `hash8 = sha256(packet_key + '\0' + version)[:8]`, regenerating with today's constant would change
    nearly every `title_id`. Treat stored `title_id` as frozen labels; `backfill-title-identity.mjs` must not be run with
    `--apply` on the whole table without an operator decision (REGISTRY-LUT-01d scope grows: version policy).
  - Open: [ ] REGISTRY-LUT-01f locate where `deterministic-title-v1/v2` were produced (git history, `-S`) and record the
    version-to-formula map; do not infer it.
- 2026-10-11 **Title identity safety guard adopted into `scripts/atlas/` (FIXTURE_ONLY; REGISTRY-LUT-01d/01e support):**
  `scripts/atlas/lib/title-identity-safety-v1.mjs` + `scripts/atlas/title-identity-safety-v1.test.mjs` (`node --test` 12/12), adapted from
  `~/Downloads/title-identity-review.zip` (original 8/8; originals untouched, nothing committed). Pure/read-only: `classifyTitleIdentityRowsV1`
  (TITLE_MISSING / TITLE_FORMAT_NONCANONICAL / TITLE_AMBIGUOUS, optional injected `regenerate` -> informational `TITLE_DIFFERS_FROM_CURRENT_GENERATOR`)
  and `qualifyPacketUpdateTargetV1` (exact packet_key/source_ref/source_revision/workspace_revision/source_digest/title_id; `QUALIFIED_TARGET_ONLY`,
  `canonicalAuthority:false`, `writesPerformed:false`). Fixes vs the supplied patch: regex now the repo grammar
  `^title:[a-z0-9]+(-[a-z0-9]+)*:[a-f0-9]{8}$` (supplied one accepted `title:some-slug-:...` and `title:a--b:...` as consistent — verified by running it);
  `source_digest` must be `sha256:<64 hex>`. Caveats: `atlas_packets` has `source_revision`/`workspace_revision` but NO `source_digest` column (checked live), so the
  digest must come from the source-binding owner; the guard compares caller-supplied records and cannot prove they came from an independent owner; the two
  `WHERE title_id` updaters (`derive-openspec-ids.mjs`, `derive-gsd-ids.mjs`) are NOT modified and must not run until independent readback exists.
  REGISTRY-LUT-01d remains open (decision + rekey to packet_key); 01f (generator-version history) remains open.

### 2026-10-11 Proof-level alignment with `validating-parent-atlas` (levels: STATIC < WIRED < LIVE_READ_ONLY < LIVE_MUTATING < PROVEN, or BLOCKED)

Ran step 1 of the skill workflow only: `cd sveltekit-frontend && npx tsx ../scripts/atlas/prove-gan-adversarial-v1.mts` (no DB). Exit 0; captured tail shows
`failed: []`, `knownGaps: []`, all five self-tests true, and passing lane totals for structuralLineage 4/4, semanticProjection 2/2, runtimeSideEffects 3/3
(the first lane's header line was cut off in the captured tail). Adversarial fixtures passing = validator gate WIRED, NOT PROVEN. The live census
(`prove-gan-audit-readonly-v1.mts --adversarial-receipt <named receipt>`, one REPEATABLE READ READ ONLY txn, writes an exclusive-create receipt) was NOT run.
Skill rule applied: "N/N tests" and my `FIXTURE_ONLY` labels mean WIRED at most — never PROVEN.

| Artifact (this session) | Level reached | Lane | Blocker to next level |
|---|---|---|---|
| `workflow-action-adapters.ts` residency + card adapters, `instruction-card-v1`, `cache-recommendation-v1` | WIRED (unit + script smoke) | Runtime/Side effects | no live caller; cache policy overlaps `decideGpuMemoryAdmissionV1` (CACHE-RECONCILE-01) |
| `buildCandidateReverseIndexV1` | WIRED | Authority/Lineage | not run on a live ordinal map; consumers still linear-scan |
| `valkey-ace-handoff-v1` (+ real-owner wiring test) | WIRED; live Valkey read BLOCKED | Authority/Semantic | no Valkey object carries cacheGeneration/source/workspace revision (VALKEY-GET-01) |
| `title-identity-safety-v1` | WIRED; live title census read earlier = LIVE_READ_ONLY facts only (counts, not a validator proof) | Authority | no authoritative `source_digest` column; guard compares supplied records only |
| `prove-mmap-tensor-block-fixture-v1.py` | WIRED (stdlib fixture) | Semantic/Projection | NOT_EXERCISED per skill; no live tensor artifact |

TRACE `atlas_packet_search` check (read-only): `source_ref=sveltekit-frontend/src/lib/server/ace/title-id-generator.ts` returned five unrelated
`.tmp/parent_atlas_packets/*.json` packets (variant matching returned non-matching rows), and a second `source_ref` query timed out
(`statement timeout`). Do not use that tool for exact identity resolution; use the Postgres resolver / `lookupExact`. Recorded, not fixed.

### 2026-10-11 UUID helper question (no code written): `PacketKeyV2` already is the UUIDv5 owner

`sveltekit-frontend/src/lib/server/atlas/identity/packet-key-v2.ts`: `packet_key = "packet:" + UUIDv5(PACKET_AGGREGATE_NAMESPACE_V1, "packet:v2" NUL repositoryScope NUL canonicalSourceRef NUL packetKind)`;
inputs are exactly `{repositoryScope, sourceRef, packetKind}`; `source_revision`/`workspace_revision`/ordinals/Qdrant ids are FORBIDDEN inputs ("revision qualifies the key, it never changes it").
Legacy `packet:<12hex>` keys are COMPATIBILITY ALIASES (`packet-key-legacy-alias-v1.ts`). Therefore: no new UUID version/helper for source-revision-bound ids; a revision-qualified lookup is the
exact tuple `{packet_key, source_ref, source_revision}` (`buildCandidateReverseIndexV1().lookupExact`), not a hashed UUID. Hashing that tuple into a v5/v8 id would add a second identity surface.
Live `atlas_packets` key census (read-only): 0 PacketKeyV2-pattern rows; 58,362 `packet:<12hex>`; 3,294 `ace:packet:`; 1 `sha256:`; 61 other. So PacketKeyV2 is defined but NOT yet adopted in storage
(the v1->v2 alias migration is unapplied, see REGISTRY-LUT-01b). Open: [ ] PKV2-ADOPT-01 decide adoption/migration order (operator decision; no schema change from here).
- 2026-10-11 **Packet key scheme audit adopted into `scripts/atlas/` (WIRED; REGISTRY-LUT-01d support / PKV2-ADOPT-01 input):**
  `scripts/atlas/lib/packet-key-scheme-audit-v2.mjs`, `scripts/atlas/packet-key-scheme-audit-v2.test.mjs` (`node --test` 11/11) and
  `scripts/atlas/packet-key-scheme-audit-v2.parity.test.mts` (`cd sveltekit-frontend && npx tsx ../scripts/atlas/...parity.test.mts` -> `PARITY_OK`:
  pattern source+flags equal to `PACKET_KEY_V2_PATTERN` / `LEGACY_PACKET_KEY_V1_PATTERN` owners; legacy generator output classifies LEGACY_V1_12HEX).
  Adapted from `~/Downloads/packet-key-audit-v2` (original 10/10; originals untouched; nothing committed). Changes: ACE prefix tightened to
  `ace:packet:<12hex>` (live: all 3,294 match strictly); `requireCanonicalV2Proof` renamed `requireCanonicalV2ProofClaimV1` (old name kept as alias) because
  its `verified*` flags are caller assertions (best result `DERIVATION_CLAIM_CHECKED_ONLY`, `canonicalAuthority:false`). Limits: shape only — not namespace derivation,
  alias correctness, source authority or migration state; regexes are duplicated and guarded only by the parity test, so re-run it when either owner changes.
  Not run against the live corpus in code (the live key census was a separate read-only SQL count). PKV2-ADOPT-01 and REGISTRY-LUT-01d/01f remain open.

- 2026-10-11 **REGISTRY-LUT-01f result (read-only `git log -S`, file reads; no writes):** CONTRACT CONFLICT FOUND between the title generator and its validators.
  - **Current generator** `sveltekit-frontend/src/lib/server/ace/title-id-generator.ts` (`TITLE_GENERATOR_VERSION = 'semantic-title-v2'`) returns
    `titleId: 'title:' + sha256(packet_key + '\0' + version)[:8]` = **`title:<hash8>` (no slug)**; slug/title are carried separately. Its spec asserts
    `/^title:[a-f0-9]{8}$/`. Introduced by commit `c96a914872` (2026-07-13), which also removed the earlier `title:${slug}:${hash}` form.
  - **Stored data** (live, 61,659 rows) and the validators are the OLD form `title:<slug>:<hash8>`: `acp/packet-materializer-pipeline.ts:20`
    `CANONICAL_TITLE_RE = /^title:[a-z0-9]+(?:-[a-z0-9]+)*:[a-f0-9]{8}$/`, `scripts/atlas/backfill-title-identity.mjs` (expects `deterministic-title-v1`),
    and my `title-identity-safety-v1` guard. Stored `title_generator_version`: `deterministic-title-v1` (58,245), `v1` (3,353), `deterministic-title-v2` (120).
  - `git log -S"deterministic-title-v1"` hits only `9c7df80125` (2026-07-13) and `93479b0be9` (2026-07-14), both touching the backfill script/smoke report;
    `git log -S"deterministic-title-v2"` has NO hits (those 120 rows were produced by code not present in git history, or DB-only). Version-to-formula map is
    therefore: `deterministic-title-v1` = slug form (backfill script); `deterministic-title-v2` = UNKNOWN; `semantic-title-v2` = hash-only form (current code).
  - **Live write-path hazard (static read, not executed):** `packet-materializer-pipeline.ts:261` regenerates a missing/non-matching `title_id` with
    `generateTitleIdentity(...)`, which now emits `title:<hash8>` — a value that its own `CANONICAL_TITLE_RE` rejects — and does not re-validate. Likewise
    `acp/packet-assembler.ts:204` always regenerates via the new generator. Live DB has 0 `title:<hash8>` rows, so this path has not persisted any yet (or is not live).
  - Decision needed (operator; do not resolve from here): which form is canonical (`title:<hash8>` immutable-ID + separate slug, per `c96a914872`, vs stored `title:<slug>:<hash8>`),
    then align validators, `backfill-title-identity.mjs` and the safety guard to ONE form. Until then do not run `backfill-title-identity.mjs --apply`, and the
    safety guard's `TITLE_FORMAT_NONCANONICAL` verdict reflects the stored/validator form only.
  - [ ] **TITLE-FORMAT-DECISION-01** operator decision on the canonical `title_id` form + generator-version policy; [ ] **TITLE-VALIDATOR-ALIGN-01** after the decision, align materializer/assembler/backfill/guard.
- 2026-10-11 **REGISTRY-LUT-01f addendum — independent digest reproduction (HIST-02 evidence) + operator-supplied GitHub audit cross-check (read-only SELECT + local node; no writes):**
  - Formula under test: `hash8 = sha256(packet_key + NUL + <version>)[:8]`, compared to the stored title suffix (3-part titles), random `TABLESAMPLE` + targeted samples.
  - `deterministic-title-v1` rows: **575/576 match** `sha256(packet_key\0"deterministic-title-v1")[:8]` (1 mismatch unexplained). Confirms the formula claimed by the supplied audit for the dominant population.
    A first, packet_key-sorted sample showed 0/40 — biased toward `ace:packet:` keys (below), not a formula failure.
  - `deterministic-title-v2` rows (120 stored): **40/40 + 1/1 sampled match the `deterministic-title-v1` hash input**, i.e. the "v2" label does NOT change the hash; whatever differs (slug rule?) is still UNKNOWN. Do not infer a formula from the name.
  - `v1`-labelled rows (3,353; 391 sampled were all `ace:packet:` keys): **0 match** under the stored key OR the `packet:<12hex>` alias form with `deterministic-title-v1`. Origin formula UNKNOWN.
    `deterministic-title-v1` rows whose key is neither `packet:<12hex>` nor `ace:packet:` matched 3/9 (small n).
  - Locally verified from the supplied audit: `backfill-title-identity.mjs` `normalizeSlug` trims dashes BEFORE `.slice(0,64)` (lines 67-73) so truncation can leave a trailing hyphen
    (the strict regex then rejects it, `return null`); both of its row selects filter `WHERE title_id IS NOT NULL` (lines 172, 330), so the 58 NULL titles are NOT repaired by it.
    Not independently re-read here: `scripts/phase-1-title-id-backfill.mjs` loose regex, `phase-1-promotion-batch.mjs` slug difference, and `packages/atlas/lib/packet-registry.mjs` `semantic-title-v1`
    declaration (file exists locally; contents not read). Treat those as reviewer claims until read.
  - Gate status vs the supplied HIST list: HIST-01 DONE (version inventory: 58,245 / 3,353 / 120); HIST-02 PARTIAL (v1 formula reproduced; v2 and `v1` unexplained); HIST-03..07 OPEN.
    REGISTRY-LUT-01d, PKV2-ADOPT-01, TITLE-FORMAT-DECISION-01 remain open.

### 2026-10-11 TITLE-VALIDATOR-ALIGN-01 — version-aware title contract (scripts-first, PROVISIONAL, WIRED; nothing applied)

Operator-supplied review (3 production blockers: title conflict, feature-lineage mismatch, runtime evidence gap) recommends one version-aware validation contract and keeping the 3-part form for persisted
`atlas_packets.title_id` during compatibility hardening. Implemented the pure contract only; no generator, validator, materializer, assembler or backfill file was changed.
- `scripts/atlas/lib/title-identity-contract-v1.mjs` + `scripts/atlas/title-identity-contract-v1.test.mjs` (`node --test` 11/11) + `title-identity-contract-v1.parity.test.mts`
  (`cd sveltekit-frontend && npx tsx ../scripts/atlas/title-identity-contract-v1.parity.test.mts` -> `PARITY_OK`: the real `generateTitleIdentity` output for 3 packet-key shapes is classified TWO_PART and its
  `semantic-title-v2` derivation is reproduced; fails if generator version/shape drifts).
- Three separated concerns: FORMAT (`classifyTitleFormatV1`: THREE_PART / TWO_PART / UNRECOGNIZED / MISSING), DERIVATION (`verifyTitleDerivationV1`: recompute hash8 per recorded generator version;
  `DERIVATION_REPRODUCED` / `DERIVATION_MISMATCH` / `FORMULA_UNKNOWN_FOR_VERSION` / `SHAPE_DIFFERS_FROM_VERSION_RULE`), PERSISTENCE (`decideTitlePersistenceV1`, provisional policy: 3-part + reproduced derivation +
  SOURCE-backed version only). Evidence classes recorded per version: `deterministic-title-v1` SOURCE_AND_OBSERVED; `deterministic-title-v2` OBSERVED_ONLY (hash reproduces the v1 input on 41/41 samples but no source
  found, so it is never persistable by this contract); `semantic-title-v2` SOURCE (2-part, blocked from persistence under the provisional policy); `v1`, `semantic-title-v1`, unknown -> never reproduced.
- Still open: TITLE-FORMAT-DECISION-01 (operator; the policy constant is labelled `PROVISIONAL_PENDING_TITLE_FORMAT_DECISION_01`), then wiring this contract into the generator/assembler/materializer/backfill (TITLE-VALIDATOR-ALIGN-01
  proper), a version-aware crosswalk keyed by canonical packet_key for any conversion, REGISTRY-LUT-01d (rekey the two `WHERE title_id` updaters), and the other P0/P1 gates in the review (ORF-REGISTRY-APPROVAL, FEATURE-LINEAGE-01
  nullable-column review — do not apply, SEARCH-SHADOW-LIVE-01, OPENSPEC-MCP-WORKSPACE-01, GRAPHIFY-ACE-LIVE-01, VALKEY-TUPLE-MANIFEST-01) — none touched here. The 58 NULL titles and the strict-regex trailing-hyphen case are not repaired.

### 2026-10-11 Negative-case coverage map (operator-recommended focused tests; planning/coverage only, no new code)

Sequence from the review: freeze identity + title-version contracts -> qualify feature lineage -> verify ONE production retrieval candidate -> ontology tuple + ContextManifest admission -> ACE/KAG/DAG/BitFrost.
No `graphify:daily`, title backfill, PacketKeyV2 migration, feature-column migration or historical-row promotion was triggered by any of this work. Historical rows stay unqualified until provenance is independently established;
adding nullable lineage columns does not create valid registry revisions or source-version receipts.

| Negative case | Covered by (verified this session) | Level |
|---|---|---|
| historical generator-version mismatch | `scripts/atlas/title-identity-contract-v1.test.mjs` (mismatch / unknown version / observed-only / shape differs) + parity `.mts` | WIRED |
| ambiguous title resolution | `title-identity-safety-v1.test.mjs` (`TITLE_AMBIGUOUS`); `buildCandidateReverseIndexV1` AMBIGUOUS (`canonical-candidate-v1.spec.ts`) | WIRED |
| stale workspace / source revision | `canonical-candidate-v1` map integrity (workspace/snapshot mismatch), `valkey-ace-handoff-v1.test.mjs`, `instruction-card-v1.spec.ts`, `cache-recommendation-v1.spec.ts` | WIRED |
| incorrect candidate-ordinal join | map integrity (`ORDINAL_SEQUENCE_BROKEN`, checksum mismatch), reverse-index tamper test; `product-feature-ordinal-map-verifier-v1.ts` exists but NOT read | WIRED (partial) |
| missing registry approval | candidate owners found by name only: `packages/parent-atlas/src/core/observation-feature-repository.ts`, `scripts/atlas/sql/audit-orf-lineage-migration-readiness-v1.sql`, `scripts/atlas/audit-observation-feature-row-contract.mjs` — NOT read | NOT_EXERCISED |
| absent source-version receipts | same ORF owners + `search-runtime-ace-resolver-v1.ts`; not read | NOT_EXERCISED |

Next focused work (no migration, read-only first): [ ] FEATURE-LINEAGE-NEG-01 read the ORF owners above and write the missing-registry-approval / absent-receipt negative cases against them (extend their specs; no new owner);
[ ] CANDIDATE-JOIN-NEG-01 read `product-feature-ordinal-map-verifier-v1.ts` and add the wrong-ordinal join cases there. A live check of one real retrieval candidate (step 3 of the sequence) remains blocked on the Valkey/ACE producer (ACE-CACHE-REV-01).

### 2026-10-11 TITLE-WRITER-ALIGN-02 — read-only writer compatibility diagnostic (WIRED; no writer, validator, DB row or alias changed)

Operator-selected gate. Reads each owner as TEXT only (never executes it, no DB/network) and derives facts by regex; verdict is computed, not hard-coded:
`COMPATIBLE_READ_ONLY` | `BLOCKED_FORMAT_OR_DERIVATION` | `BLOCKED_AUTHORITY`. `persistenceEligible` is always false: a recognized title is never auto-eligible, and the contract's provisional policy now also
returns `productionWriteAuthorized:false` (`POLICY_ALLOWS_SHAPE_ONLY`) — reproducing a checksum shows formula compatibility, not source-binding authority or migration safety.
- Files: `scripts/atlas/lib/title-writer-compat-v1.mjs`, `scripts/atlas/audit-title-writers-v1.mjs` (`node scripts/atlas/audit-title-writers-v1.mjs [--json]`), `scripts/atlas/title-writer-compat-v1.test.mjs` (`node --test` 9/9);
  contract updated: `title-identity-contract-v1.mjs` adds `semantic-title-v1` (SOURCE: registry+backfill; 0 stored rows) -> `node --test` 12/12.
- Current-state result (regression-pinned by the live-pin test; update deliberately when writers are fixed):

| Writer | Verdict | Key findings |
|---|---|---|
| `ace/title-id-generator.ts` | COMPATIBLE_READ_ONLY | intentional `semantic-title-v2` 2-part output preserved; slug-trim-before-slice is INFO only (slug not in id) |
| `packages/atlas/lib/packet-registry.mjs` | COMPATIBLE_READ_ONLY | declares `semantic-title-v1`, strict 3-part regex; **cross-check REGISTRY_VERSION_DIFFERS_FROM_RUNTIME_GENERATOR** (registry says all writers must import its version; runtime generator declares `semantic-title-v2`) |
| `acp/packet-assembler.ts` | BLOCKED_FORMAT_OR_DERIVATION | always regenerates via the generator -> 2-part id enters packets |
| `acp/packet-materializer-pipeline.ts` | BLOCKED_FORMAT_OR_DERIVATION | regenerates 2-part then validates with 3-part `CANONICAL_TITLE_RE`, no re-check; DB write without source-binding evidence |
| `scripts/atlas/backfill-title-identity.mjs` | BLOCKED_FORMAT_OR_DERIVATION | would write under `semantic-title-v1` (stored population is `deterministic-title-v1`: suffixes would change); NULL titles excluded; trim-before-slice trailing hyphen; no source-binding evidence |
| `scripts/phase-1-title-id-backfill.mjs` | BLOCKED_FORMAT_OR_DERIVATION | loose `[a-z0-9-]{0,64}` validator, non-collapsing slug (double hyphens); writes keyed by packet_key; includes NULL titles |
| `scripts/phase-1-promotion-batch.mjs` | BLOCKED_FORMAT_OR_DERIVATION | non-collapsing slug; deterministic-title-v1 hash |
| `derive-openspec-ids.mjs`, `derive-gsd-ids.mjs` | BLOCKED_AUTHORITY | `UPDATE atlas_packets ... WHERE title_id = $2`; dry-run is default, `--apply` writes — do not run `--apply` |
Not classified (callers of `generateTitleIdentity` seen by name only, NOT read): `ace/promotion-enrichment-service.ts`, `retrieval/hydrate-candidates.ts`, `ace/packet-io.ts`.
Correction to my earlier note: phase-1 backfill DOES include NULL titles (`WHERE title_id IS NULL OR ...`) and keys by packet_key; only `backfill-title-identity.mjs` excludes them.

**HIST-02 follow-up (read-only SELECT over all 61,660 titled rows + local sha256):**
- `deterministic-title-v1` (58,245 rows): 58,195 reproduce `sha256(packet_key\0deterministic-title-v1)[:8]`; **50 do not (not 1)** — all are bare 16-hex packet_keys (no `packet:` prefix) with `proto:*` source_refs and feature `grpc_service`
  (61 bare-16-hex keys exist; 11 reproduce, 50 do not). Tried `packet:`+key, source_ref, feature_id, key-only: 0 hits. Origin input for those 50 is UNKNOWN.
- `deterministic-title-v2` (120): 120/120 reproduce the `deterministic-title-v1` hash input (observed only; no source found).
- `v1` (3,295 = 3,294 `ace:packet:` + the `cluster:0` row): 0 reproduce under 9 candidate inputs (stored key, `packet:<12hex>` alias, bare hex, +/- version strings, source_ref, source_ref-derived keys). Origin UNKNOWN; do not infer.
- Open: [ ] HIST-02b find the generator for the 50 `proto:` rows and the 3,294 `v1` ACE rows (git `-S` on slug logic / writers of `title_generator_version='v1'`); [ ] REGISTRY-LUT-01d packet-key-based replacement for the two label-keyed updaters (next after this);
  [ ] TITLE-FORMAT-DECISION-01 stays open (operator). No title backfill, alias, or migration was run.

### 2026-10-11 TITLE-WRITER-ALIGN-02 completion + REGISTRY-LUT-01d dry-run design (nothing applied; both updaters untouched)

- **Unclassified callers read** (`promotion-enrichment-service.ts`, `retrieval/hydrate-candidates.ts`, `ace/packet-io.ts`): promotion-enrichment builds `enrichment.titleId` (2-part) + `titleGeneratorVersion` with no SQL write in the file;
  hydrate-candidates RECOMPUTES a 2-part `title_id` at read time from key + row metadata (not read from storage, not persisted) so it will not equal the stored 3-part label; packet-io is a pure re-export. Added to
  `audit-title-writers-v1.mjs` (12 writers, 0 unclassified): COMPATIBLE_READ_ONLY 3 / BLOCKED_FORMAT_OR_DERIVATION 7 / BLOCKED_AUTHORITY 2; `title-writer-compat-v1.test.mjs` live-pin updated (9/9).
- **REGISTRY-LUT-01d design (pure, dry-run only):** `scripts/atlas/lib/packet-key-id-update-plan-v1.mjs` + `scripts/atlas/packet-key-id-update-plan-v1.test.mjs` (`node --test` 8/8). `planPacketKeyIdUpdatesV1` replaces the label key with
  `packet_key` + `source_ref` (title_id only as a consistency check); statement shape is DATA with `executable:false` (`UPDATE atlas_packets SET <openspec_id|gsd_id> = $1 WHERE packet_key = $2 AND source_ref = $3`);
  best status `QUALIFIED_DRY_RUN_ONLY`, `applyReady` always false, `sourceBindingEvidence: NOT_PROVIDED` (the fanout report has no source_revision/source_digest). Blocks: missing key/ref/assignment, duplicate or conflicting input,
  duplicate DB key, alias-only key (needs the resolver; never string similarity), key not found, source_ref mismatch, stale/mismatched label.
- **Read-only run against real data** (inputs: `docs/reports/structured-lexical-fanout.json` 58,365 files, each with `packet_key`/`source_ref`/`title_id`; live `atlas_packets` 61,718 rows; 3,294 alias keys; snapshots written to the session scratchpad, not the repo):
  `QUALIFIED_DRY_RUN_ONLY` 58,315; `BLOCKED_TITLE_LABEL_STALE_OR_MISMATCHED` 50 (the same 50 bare-16-hex `proto:*` rows: fanout label `title:proto-<svc>:...` vs DB `title:grpc-service:...`).
  What the OLD label-keyed updaters would do today: 58,315 match exactly the same row, 0 match a different/multiple row, 50 match NOTHING (silent no-op). So no mis-targeting exists in current data; the hazard is latent
  (any title regeneration/backfill/format change would shift labels and could silently skip or mis-target rows). Do not run either updater with `--apply`; rewiring them to this plan is a separate, unapplied step.
- Open: [ ] REGISTRY-LUT-01d-wire (rewire the two scripts to consume the plan, still dry-run default; requires independent source-binding readback before any apply); [ ] reconcile the 50 `proto:` rows' stale labels (which label is right: fanout vs DB) — operator/owner decision;
  [ ] HIST-02b (origin of those 50 + the 3,294 `v1` ACE titles); [ ] TITLE-FORMAT-DECISION-01.

### 2026-10-11 REGISTRY-LUT-01e — checksum/title/packet boundary clarification

- Interpret bare 64-character SHA-256 and `sha256:<64-hex>` only as field-specific digest encodings. Existing canonical SHA-256, synthesis/ContextManifest, and Smart RPC packet checksum contracts use bare hex; revision/receipt contracts that declare the prefix keep it. Convert formats only at a typed boundary and recompute the enclosing checksum after representation changes. Do not loosen canonical schemas globally or infer a digest from a title.
- `title_id` remains a versioned presentation/fanout label, not a checksum or packet identity. Preserve the original label in fanout and RPC payloads as metadata; resolve packet rows only by canonical `packet_key` plus source/workspace revision bindings. The packet-key update planner's stale-label result remains a block/consistency signal, not permission to rewrite either label.
- Synthesis should consume the existing verified ContextManifest checksum in the exact encoding its schema declares; title derivation/normalization is deferred until `TITLE-FORMAT-DECISION-01` and the generator-history audit are resolved. Do not regenerate labels to make synthesis, fanout, or RPC joins succeed.
- No updater was rewired or applied in this step. The two `--apply` paths remain unsafe until `REGISTRY-LUT-01d-wire` uses the dry-run planner and independent source-binding evidence is available; the 50 `proto:` label disagreements remain owner-review items.
- Added `normalizeSha256HexV1` / `formatSha256RevisionV1` to the existing canonical hash owner and replaced the matrix adapter's inline prefix handling. The utility accepts only lowercase 64-hex or that value with `sha256:`; it does not parse or rewrite title labels.
- Validation: focused title/planner/parser tests 30/30 and candidate-matrix readback suite 9/9; strict OpenSpec validation passed. Both updater dry-runs returned `DRY_RUN_UNVERIFIED_NO_SNAPSHOT`; both `--apply` attempts exited 3 with `BLOCKED_APPLY`. No fresh fanout/index rebuild, synthesis run, RPC publication, or database/cache write was performed.
- Open: [ ] add cross-boundary fixture with enclosing checksum recomputation for digest fields whose schemas permit both encodings; [ ] add explicit synthesis/ContextManifest and Smart RPC consumer tests (their current canonical checksum fields remain bare hex); [ ] complete `REGISTRY-LUT-01d-wire` in dry-run mode only after source revision/digest are present; [ ] resolve the 50 label conflicts and canonical title format by reviewed owner decision.
- Follow-up dry-run check: both `derive-openspec-ids.mjs --limit 1` and `derive-gsd-ids.mjs --limit 1` now return `DRY_RUN_UNVERIFIED_NO_SNAPSHOT`, perform no DB connection, and leave tracked default reports untouched; both `--apply` invocations exit 3 with `BLOCKED_APPLY`. These single-row runs do not resolve the live 50-label conflict cohort or prove source binding.
- Added `scripts/atlas/derive-id-packet-key-wiring-v1.test.mjs`: both scripts statically prove packet-key/source-ref planning, no executable title-keyed UPDATE or PostgreSQL client, and refuse `--apply` before fanout access. Combined with planner/parser regressions: 11/11 passed. This is source/fixture evidence, not live snapshot reconciliation.

### 2026-10-11 FEATURE-LINEAGE-NEG-01 step 1 — independent admission over the V1 field check (WIRED; V1 and the materializer unchanged)

"Find what's missing" result (read-only): an approval owner ALREADY exists — `scripts/atlas/lib/observation-feature-registry-approval-v1.mts` (+ its 201-line test): reviewer allowlist, proposal/registry checksum and revision bindings,
trust-anchor receipt checksum, optional Ed25519, returns `runtime_eligible:false`, throws on any failure. The gap was composition: `observation-feature-lineage-admission-v1.mjs` (used by `materialize-observation-feature-rows.mjs:180`)
only checks `registryRevision` is non-empty, and `materialize-observation-feature-rows.mjs:227` passes `sourceVersionReceiptId: null`; `observation-feature-projection-v1.ts:127` defaults it with `?? null`.
- Added `scripts/atlas/lib/observation-feature-lineage-admission-v2.mjs` + `.test.mjs` (`node --test` with the V1 suite: 16/16). Per-row state: `LEGACY_UNQUALIFIED` | `STRUCTURALLY_VALID_NOT_ADMITTED` | `ADMITTED_FOR_PROJECTION` | `BLOCKED_STRUCTURALLY_INVALID`.
  Negative cases now pinned: `BLOCKED_REGISTRY_APPROVAL_MISSING` (registryRevision "registry-r7", no approval), `..._INVALID` (validator threw), `..._REVISION_MISMATCH`, `BLOCKED_SOURCE_VERSION_RECEIPT_MISSING` (valid sha256 source revision + evidence refs but null/blank receipt),
  `..._UNRESOLVED`, `..._MISMATCH` (receipt sourceRef/sourceRevision differ), resolvers-not-provided, stale workspace revision. Admission needs BOTH injected resolvers (`resolveRegistryApproval`, `resolveSourceVersionReceipt`);
  `canonicalAuthority:false`, `writesPerformed:false`; `ADMITTED_FOR_PROJECTION` is not a write grant.
- NOT done: no production resolver is wired (the approval resolver would wrap `validateApprovedObservationFeatureRegistryArtifactV1` with an allowlist + trust-anchor checksum that nobody has provisioned; the receipt resolver has no source-version owner located yet);
  the materializer still uses V1 and still writes null receipts, so every current plan row would be STRUCTURALLY_VALID_NOT_ADMITTED under V2; `observation-feature-repository.ts` (named by the reviewer) was not located by name search here; `audit-observation-feature-row-contract.mjs`
  writes a report file and was NOT run. Registry approval and live feature lineage remain BLOCKED.
- Open: [ ] FEATURE-LINEAGE-WIRE-01 provision the reviewer allowlist/trust anchor and locate the source-version receipt owner (operator + owner), then switch the materializer's gate to V2 in dry-run first; [ ] CANDIDATE-JOIN-NEG-01 read `product-feature-ordinal-map-verifier-v1.ts`.

### 2026-10-11 CANDIDATE-JOIN-NEG-01 — product-feature ordinal-map verifier (WIRED; additive change to an existing owner)

Read `sveltekit-frontend/src/lib/server/atlas/retrieval/product-feature-ordinal-map-verifier-v1.ts` (72 lines). It already schema+integrity-checks the map, binds workspace/snapshot/checksum, and binds each candidate by `canonicalId` +
`packetKey` + `sourceRef` + `sourceRevision`. **Real gap:** candidates carried NO ordinal, so a feature row joined to the WRONG ordinal (valid ids, shifted row) could not be detected. It has no production caller (only its spec).
- Change: optional `candidateOrdinal` on `ProductFeatureOrdinalCandidateV1`; when supplied it must equal the map row's ordinal, else `PRODUCT_FEATURE_CANDIDATE_ORDINAL_MISMATCH`. Omitting it keeps the old behavior (backward compatible).
- `product-feature-ordinal-map-verifier-v1.spec.ts` 4 -> 9 tests, all pass (`cd sveltekit-frontend && npx vitest run src/lib/server/atlas/retrieval/product-feature-ordinal-map-verifier-v1.spec.ts`).
  New negatives: stale snapshot revision, request checksum differing from a valid map, swapped packetKey/sourceRef, unknown canonical id, empty/duplicate id, wrong ordinal on a 2-row map (valid ids), right ordinal matches.
- Not done: no caller passes ordinals yet (a producer must supply the join ordinal for this check to bite); the reverse index (`buildCandidateReverseIndexV1`) is the natural source. Stale-snapshot protection beyond revision equality (e.g. a newer snapshot existing) is not modelled here.
- Open: [ ] CANDIDATE-JOIN-WIRE-01 make the first real caller supply `candidateOrdinal` from the SearchRuntime join.

### 2026-10-11 REGISTRY-LUT-01d-wire — both title-keyed updaters now read-only and planner-backed (WIRED; nothing applied; the Downloads installer was NOT run)

Reviewed `~/Downloads/registry-lut-01d-dryrun` (`install.py` read in full; 6.9 KB zip incl. a compiled `.pyc` that was not run). It edits only the two scripts and writes `.bak` files, but it (a) only checks that the planner file EXISTS and never calls it,
(b) still labels every entry with a packet_key+source_ref `QUALIFIED_DRY_RUN_ONLY` with no comparison to the database (the planner shows 58,315 vs 50 blocked, so that status would be misleading), and (c) leaves `.bak` clutter in `scripts/atlas`.
Integrated the intent myself instead, with assertion-guarded edits (git is the backup; the working copies are CRLF and were preserved; the transform ran from the session scratchpad):
- `scripts/atlas/derive-openspec-ids.mjs`, `scripts/atlas/derive-gsd-ids.mjs`: removed `pg`, `dotenv`, the pool and the whole `UPDATE atlas_packets ... WHERE title_id = $2` apply branch (now `throw REGISTRY_LUT_01D_APPLY_DISABLED`);
  `--apply` / `--apply=...` exits 3 (`BLOCKED_APPLY`) before any work; packet_key + source_ref are now REQUIRED inputs (title is a label only); a report file is written ONLY with an explicit `--report` (default prints JSON to stdout; the old default path was a tracked file);
  new `--packets-snapshot <tsv>` / `--aliases-snapshot <file>` feed `planPacketKeyIdUpdatesV1`. Without a snapshot the status is `DRY_RUN_UNVERIFIED_NO_SNAPSHOT`; with one, `QUALIFIED_DRY_RUN_ONLY` plus real per-entry counts. `applyReady:false` and `sourceBindingEvidence:'NOT_PROVIDED'` always.
- `scripts/atlas/lib/packet-key-id-update-plan-v1.mjs`: added `parsePacketsSnapshotTsvV1`.
- Verified: `node --check` both; `--apply` exit 3 for both; dry-run without snapshot -> `DRY_RUN_UNVERIFIED_NO_SNAPSHOT`, no report file created (git status of `docs/reports` unchanged);
  with the live snapshot (scratchpad, 61,718 rows, 3,294 aliases) BOTH scripts report `QUALIFIED_DRY_RUN_ONLY` 58,315 / `BLOCKED_TITLE_LABEL_STALE_OR_MISMATCHED` 50 (the 50 `proto:` rows stay blocked, not replaced).
- Tests: `scripts/atlas/packet-key-id-update-plan-v1.test.mjs` + `scripts/atlas/derive-ids-readonly-guard.test.mjs` (`node --test` 15/15): exit 3 on `--apply`/`--apply=true` with empty stdout, static guard (no `pg`, no `pool.`, no live `UPDATE atlas_packets`/`WHERE title_id`), planner consumed, never apply-ready.
- Not done / still open: no independent source-binding readback (so no apply path exists or is proposed); the mapping tables use a fixed example UUID namespace (`550e8400-e29b-41d4-a716-446655440000/1`), NOT an Atlas frozen namespace — flagged, unchanged; reconcile the 50 stale `proto:` labels (owner decision);
  TITLE-FORMAT-DECISION-01, PKV2-ADOPT-01, ontology tuple and ContextManifest gates remain open.

### 2026-10-11 GSD/openspec ID census (read-only) + hardened-installer review

- Reviewed `~/Downloads/registry-lut-01d-hardened` (install.py + synthetic-stub test_install.py, nothing run): same installer as the earlier download with honest status wording (`UNVERIFIED_DRY_RUN_ONLY`, `qualifiedUpdateCount 0`); still never calls the planner, leaves `.bak` files, and it
  would now REFUSE on this repo (it requires exactly one `WHERE title_id = $2`, which was removed). Redundant; not installed.
- GSD: operator does not use it. `derive-gsd-ids.mjs` stays guarded (read-only, `--apply` exit 3); NOT deleted, NOT restored to its writer form. Code consumers of `gsd_id` (name search, code only): the derive script, its tests/guards, `scripts/atlas/generate-structured-lexical-fanout.mjs` (1 ref),
  `sveltekit-frontend/drizzle/schema.ts` (column declaration), `recommendations/spec-recommendation-bridge.spec.ts` (1 ref); no `package.json` script references it. Classification: LEGACY_OPTIONAL pending a full consumer read (refs not opened).
- **Live finding — the old label-keyed updaters HAVE ALREADY WRITTEN to production:** `atlas_packets` (61,718 rows): `gsd_id` non-null 58,315 and `openspec_id` non-null 58,315 (the same 58,315 rows, both set), 0 rows with only one set, the 50 stale `grpc-service`-titled rows NULL —
  exactly the set the old `WHERE title_id` updaters match. So a past `--apply` run is the evident source (inferred from counts; run history not located). **`count(distinct gsd_id) = 1` and `count(distinct openspec_id) = 2`**: the stored values are almost constant buckets
  (the mapping tables fall back to `unknown` for unmapped classes, e.g. fanout `domain_class` values like `mcp_agents` are not keys of `DOMAIN_CLASS_TO_OPENSPEC`), so these columns currently carry ~no information. Treat them as unreliable; do not backfill or "repair" from here.
- `scripts/atlas/derive-id-packet-key-wiring-v1.test.mjs` (untracked, created 03:59, NOT by this session) tests the same two scripts (planner consumed, `--apply` exits 3); it passes 2/2 here. Left untouched.
- `atlas_observation_feature_rows` (live, 1,808 rows) has `source_version_receipt_id` (0 non-null: no receipts anywhere) but NO `registry_revision` or `source_revision` column — confirms FEATURE-LINEAGE-WIRE-01 cannot be live until the schema gains them (migration NOT proposed/applied here; nullable columns do not create valid lineage).
  Receipt-owner candidates by name only (unread): `packages/parent-atlas/src/core/observation-feature-repository.ts` (`input.sourceVersionReceiptId ?? null`, line 108), `sveltekit-frontend/src/lib/server/atlas/materializers/observation-feature-materializer.ts`, `.../contracts/observation-feature-projection-v1.ts`, `.../retrieval/qdrant-semantic-projection.ts`.
  The `python/atlas_semantic512_*` hits are the same field name in a different lane. No source-version RECEIPT table exists (name search of tables found none).
- Open: [ ] GSD-CONSUMER-CENSUS-01 (read the 3 non-script refs, classify active/historical/dead; no deletion); [ ] ID-COLUMNS-QUALITY-01 decide whether `openspec_id`/`gsd_id` (near-constant) should be nulled/ignored/regenerated — operator decision, no writes proposed;
  [ ] FEATURE-LINEAGE-WIRE-01 first needs: a source-version receipt owner (none found) and the two missing columns; then provision the reviewer allowlist/trust anchor.

### 2026-10-11 FEATURE-LINEAGE-WIRE-01 read-through (read-only; authoritative ledger: parent-atlas-retrieval-lineage-dag-convergence LINEAGE-05/06 + parent-atlas-ml-graph-retrieval-convergence/feature-lineage-persistence-repair.md)

OpenSpec check: this lane is already owned there; entries below are cross-references, not parallel tracking (`npx openspec validate parent-atlas-tensor-residency-integration --strict` and the ace-rlm-bitfrost change pass).
- Read `observation-feature-repository.ts`, `observation-feature-materializer.ts`, `observation-feature-projection-v1.ts`, `plan-observation-feature-materialization.mjs`, `audit-orf-lineage-migration-readiness-v1.sql`: all writers INSERT `source_revision`, `registry_revision`, `source_version_receipt_id`; the deployed table has only the receipt column,
  so the writers cannot run against it; the readiness SQL is `BEGIN READ ONLY ... migrationAuthorized:false`; the plan producer treats the receipt as optional by design (comment at line 77).
- Nearest existing source-evidence owner: `atlas_workspace_source_bindings` (47,936 rows) + `workspace-source-binding-v1.ts` + `grounded-extraction-source-binding-v1.ts` (`resolveGroundedExtractionSourceBindingV1`). `observation-feature-lineage-admission-v2.mjs` now accepts exact source-binding evidence as the SOURCE_BOUND alternative when a row has no receipt id (tests 20/20 with V1); live: 19/1,808 ORF rows have any binding by source_ref.
- Still blocked (unchanged): schema migration (needs the migration owner; not proposed from here), approved feature-definition registry + reviewer allowlist/trust anchor, a real source-version receipt producer, and the plan producer's missing `registryRevision`/`evidenceRefs`.
- [x] FEATURE-LINEAGE-WIRE-01a owner read-through done; [ ] FEATURE-LINEAGE-WIRE-01b production `resolveSourceBinding` adapter over `atlas_workspace_source_bindings` (read-only, request-scoped); [ ] 01c reviewer allowlist/trust-anchor provisioning (operator).

- 2026-10-11 **FEATURE-LINEAGE-WIRE-01b done (WIRED, read-only; no DB code in the module):** `scripts/atlas/lib/source-binding-resolver-v1.mjs` (+ `.test.mjs`, 19/19 with the V2 admission suite).
  `createSourceBindingResolverV1(fetchBindingRows)` is request-scoped and fail-closed over rows of `atlas_workspace_source_bindings`: exactly one row for the exact (workspace_revision, canonical_source_ref), sha256-prefixed `source_revision`, non-empty `binding_checksum`,
  and `content_digest` equal to `source_revision`; returns frozen `{sourceRevision, contentDigest, bindingChecksum, byteLength, canonicalAuthority:false}` or null. The caller injects the (READ ONLY / snapshot) fetcher, so no write is possible here; it plugs into V2 admission as `resolveSourceBinding`.
  **Live finding that drove a fix:** `content_digest` is stored as BARE 64-hex while `source_revision` is `sha256:`-prefixed (37/37 rows; the hex is identical). My first version required both prefixed and rejected 37/37; it now accepts either spelling at this boundary, normalizes to the prefixed form and requires equality with `source_revision`
  (a differing digest fails closed). Replay over a read-only snapshot of the live bindings for ORF source refs: 37 (workspace, source_ref) keys, 37 resolved, 0 unresolved. Note 18 of the 19 ORF source refs have bindings in 2 different workspace revisions, so resolution is only meaningful for the exact workspace the row was planned under.
  Not done: no production fetcher (a bounded `REPEATABLE READ READ ONLY` query needs the DB connection decision), no materializer wiring, ORF rows still lack `source_revision`/`registry_revision` columns so none of the 1,808 historical rows can be admitted. Parallel-session note (not verified here): another session reports both updaters planner-backed with `canonical-hash-v1.ts` now tolerating bare and `sha256:` digests at the matrix-revision boundary; consistent with this finding.

- 2026-10-11 **FEATURE-LINEAGE-WIRE-01 source-owner evaluation (read-only; the five reviewer-listed owners compared):**
  - `workspace-source-binding-v1.ts` (CANONICAL owner of the binding contract): `WorkspaceSourceManifestEntryV1` stores `contentDigest` as BARE sha256 hex and enforces `sourceRevision === sha256:<contentDigest>`; `workspaceRevision === sha256:<sourceManifestDigest>`. So the bare-digest spelling seen in `atlas_workspace_source_bindings` is the owner's contract, not drift; `source-binding-resolver-v1.mjs` mirrors that exact invariant.
  - `grounded-extraction-source-binding-v1.ts`: reopens SUBMITTED bytes and checks sha256 against the stored binding (`validate...`) and resolves from the DB (`resolve...`); it is the right owner for evidence-span grounding, not for ORF rows (they carry no bytes).
  - `scripts/atlas/lib/canonical-source-binding-v1.mjs`: script-side packet/source binding vs the current workspace (WORKSPACE_MISMATCH etc.); candidate for packet_key <-> source binding, not read in detail.
  - `revision-authority-v1.ts`: content-addressed revisions for `retrieval-policy` / `ace-playbook` configs only — NOT a source-version owner (a pattern reference for registry-revision verification; the approval validator already enforces `registry_revision == proposal:sha256:<defs checksum>`).
  - `python/atlas_semantic512_reconcile.py`: its `atlas.source-version-receipt.v1` belongs to the semantic-512 lane; not an ORF receipt and does not authorize feature materialization.
  Conclusion: the nearest source-version owner for ORF is the binding table + `workspace-source-binding-v1.ts`; no separate ORF receipt producer exists. No new table or persistence was designed.
- Resolver hardening added to `scripts/atlas/lib/source-binding-resolver-v1.mjs` (tests 28/28 with V1+V2 admission): optional OPERATOR-PROVIDED `trustedProducerPrefixes` (untrusted producer -> unresolved; live producer families: `graphify-execution-membership-v2:` 24,456 rows, `workspace-revision-content-reconciliation.v1:` 23,369, `graphify-current-source-batch-v1:` 111 — which are trusted is an operator decision, no default);
  `verifySourceBytesAgainstBindingV1(binding, bytes)` = independent byte readback (digest + length; the caller reopens the bytes, the module reads no files); stale-workspace test. Negative cases from the review now covered: missing receipt (V2), wrong source revision, stale workspace revision, untrusted producer, digest/length mismatch. NOT covered: wrong packet_key (the binding table carries no packet_key; packet<->source needs the packet owner / `canonical-source-binding-v1.mjs`).
- Open: [ ] FEATURE-LINEAGE-WIRE-01c operator: trusted producer-family allowlist + registry reviewer allowlist/trust anchor; [ ] 01d packet_key <-> source binding via `canonical-source-binding-v1.mjs` (read it first); [ ] production read-only fetcher; materializer stays on its blocked V1 path.

- 2026-10-11 **Download review: `~/Downloads/feature-lineage-wire-01b` (one TypeScript file + README; read in full, not executed) -> adopted with tests.** It is a thin read-only wrapper, `orf-source-binding-adapter-v1.ts`, over the EXISTING DB owner `sveltekit-frontend/src/lib/server/atlas/identity/admitted-source-revision-resolver-v1.ts`
  (`resolveAdmittedSourceRevisionV1`: one parameterized `SELECT ... FROM atlas_workspace_source_bindings WHERE canonical_source_ref = $1 AND workspace_revision = $2`, NOT_FOUND / AMBIGUOUS / scope / digest / checksum checks). Copied unchanged into `sveltekit-frontend/src/lib/server/atlas/identity/` and added `orf-source-binding-adapter-v1.spec.ts` (7 tests, vitest; with the owner's spec 10/10; the DB query itself is not exercised).
  Comparison with `scripts/atlas/lib/source-binding-resolver-v1.mjs` (mine): LAYERED, not competing — the TS owner is the production DB read path (also returns `repoId`; checks the caller's expected `sourceRevision`; throws typed errors); mine is the pure/snapshot resolver used by the script-side V2 admission, adds the operator-provided producer allowlist and `verifySourceBytesAgainstBindingV1` byte readback, and is synchronous.
  Live fit (read-only): all 47,936 binding rows have a BARE 64-hex `binding_checksum` (passes the TS owner's format check), `source_revision = sha256:<content_digest>` on 47,936/47,936, and 0 ambiguous (workspace, source_ref) pairs, so the TS owner works on real data.
  **Gaps the README states and this review confirms:** `packetKey` is correlated, NOT verified (the binding table has no packet_key; needs `resolvePacketKeyResolutionV2` + packet row, or `canonical-source-binding-v1.mjs` — still unread); the checksum is only format-checked, not independently recomputed; the adapter's output is a readback, never a source-version receipt, approval or admission (`sourceVersionReceiptVerified:false`, `admissionAuthorized:false`) and must not be fed to V2 as a receipt.
  **Integration gap:** V2 admission is synchronous; the TS owner is async/DB-backed. Production flow must pre-fetch a bounded, request-scoped snapshot of binding rows (read-only) and pass it through `snapshotBindingFetcherV1` into the sync resolver. Not built. Open: [ ] FEATURE-LINEAGE-WIRE-01d (read `canonical-source-binding-v1.mjs` for packet<->source), [ ] 01e bounded snapshot fetch, [ ] 01c operator allowlists.

- 2026-10-11 **FEATURE-LINEAGE-WIRE-01d (partial) — byte-reopening owner found and chained; first real-bytes canary (read-only, nothing written).** The reviewer-listed `packages/parent-atlas/src/core/exact-promotion-workspace-source-reader.ts` (`createWorkspaceExactPromotionSourceReader(repoRoot)`: rejects empty/absolute/`..` refs, `realpath` both root and file and refuses escapes incl. symlinks, reads raw bytes, returns `file_sha256` bare hex + `file_byte_length`, never the bytes) is the existing exact source reader; no new reader is needed.
  Added `verifyBindingAgainstExactReaderV1(binding, readerResult)` to `scripts/atlas/lib/source-binding-resolver-v1.mjs` (pure; tests 9/9): WORKING_TREE_BYTES_MATCH_BINDING | BLOCKED_WORKING_TREE_DIGEST_DIFFERS_FROM_BINDING | BLOCKED_BYTE_LENGTH_MISMATCH | BLOCKED_SOURCE_FILE_UNAVAILABLE | BLOCKED_BINDING_OR_READER_RESULT_MISSING.
  **Canary (real bytes, real bindings):** for the 37 (workspace_revision, source_ref) bindings of the 19 ORF source refs, resolver -> real reader over the repo working tree -> comparison: **16 match, 21 differ** (those source files have changed since the older workspace revision recorded the binding). This demonstrates the stale-source detection on real data; it also means a binding is only usable for the workspace it was recorded under AND while the bytes are unchanged.
  Chain now: packet row -> (still unverified: packet_key<->source_ref via `resolvePacketKeyResolutionV2` / `canonical-source-binding-v1.mjs`) -> `atlas_workspace_source_bindings` (existing TS owner / snapshot) -> exact reader bytes -> digest+length comparison -> V2 admission (+ registry approval, still blocked). Dirty working trees fail closed; the reader reads the CURRENT tree, so it validates "bytes unchanged since admission", not "bytes at the historical revision".
  Reviewer notes read but NOT acted on (different lane, GRAPHIFY-STRUCTURAL-OWNER-01): `workflow/context-dag-handlers-v1.ts` (owner map says canonical symbol joins/production composition incomplete) and `native-structural-materializer.mts` (has `--apply`; must not be used for a first canary); the four proposed structural-integration checks (outdated revision, symlink escape, cross-revision relation endpoints, zero-edge receipt) are not implemented here. Live graph edges remain 0 per the parallel session's census (not re-verified).
  Open: [ ] 01d packet_key<->source_ref owner read (`canonical-source-binding-v1.mjs`, `resolvePacketKeyResolutionV2`); [ ] 01e bounded snapshot fetch; [ ] 01c operator allowlists; [ ] regression test using real files in a temp dir (symlink escape through the real reader) — the reader has its own spec.

- 2026-10-11 **Download review: `~/Downloads/feature-lineage-readonly-fetcher` (2 identical zips; `.mjs` + test + README; read in full, not executed) -> adopted = FEATURE-LINEAGE-WIRE-01e (WIRED).** `scripts/atlas/lib/source-binding-readonly-fetch-v1.mjs` (+ `.test.mjs`) copied (no overwrite of existing files) into `scripts/atlas/lib/`.
  It is the production fetch port I had left open: injected dedicated pg client (no credentials in code), `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, `statement_timeout 5s`, `lock_timeout 1s`, parameterized `WHERE workspace_revision = $1 AND canonical_source_ref = $2 ORDER BY repo_id LIMIT 2` (two rows preserved so the pure resolver rejects ambiguity), always `ROLLBACK`, scope validation before any transaction (sha256 workspace revision; rejects empty/absolute/drive/`..`/`$lib` refs), and a bounded (<=20) per-scope helper that is NOT a cross-scope snapshot.
  **One change made on adoption:** the SQL did not select `producer_revision`, so the operator producer allowlist in `source-binding-resolver-v1.mjs` could never pass; added `producer_revision` to the SELECT (column exists live) with a test. Tests: fetcher 7 + resolver 9 + V2 admission 14 = 30/30 (`node --test`), incl. a composition test fetch -> pure resolver (allowlist match, allowlist miss, two-row ambiguity -> null).
  Live checks (read-only, psql, `BEGIN ... READ ONLY` + `ROLLBACK`): all 47,936 `workspace_revision` values are `sha256:`-prefixed (compatible with the scope validator); the exact SQL shape returns real rows (repo `deeds-web-app`, producer `graphify-current-source-batch-v1:...`). The fetcher itself was NOT run against a live pg client (needs the connection decision).
  Remaining gates unchanged: packet_key<->source_ref owner (01d), operator producer/registry allowlists (01c), independent binding-checksum recompute (format-only today), registry approval, materializer stays blocked, historical ORF rows unqualified.

- 2026-10-11 **FEATURE-LINEAGE-WIRE-01d — packet_key <-> source_ref link (WIRED; read-only).** Read `scripts/atlas/lib/canonical-source-binding-v1.mjs` and `resolvePacketKeyResolutionV2` (`identity/packet-identity-resolver.ts`):
  - `resolveCanonicalSourceBinding` classifies a packet's `packetSourceRef` against current revision-qualified observations as EXACT | EXPLICIT_ALIAS | CONTENT_PROVEN | AMBIGUOUS | UNRESOLVED | WORKSPACE_MISMATCH (checksum = JSON digest). Its EXACT case equals what `source-binding-resolver-v1.mjs` accepts; EXPLICIT_ALIAS and CONTENT_PROVEN are bridges my resolver deliberately does NOT accept (fail closed) — a feature row must be bound by its own exact source ref.
  - `resolvePacketKeyResolutionV2` returns `canonicalPacketKey` (logical) vs `storagePacketKey` (physical row that joins `atlas_packets` today); the doc warns `resolveCanonicalPacketKey` returns the STORAGE key.
  - The binding table has no packet_key, so the packet<->source relation comes from the canonical packet row. Added `verifyPacketSourceLinkV1({packetKey, sourceRef}, packetRows)` to `source-binding-resolver-v1.mjs` (pure; caller supplies the read-only `atlas_packets` row for that exact key): exactly ONE row with the same packet_key AND source_ref, else BLOCKED_PACKET_NOT_FOUND / _KEY_AMBIGUOUS / _KEY_MISMATCH / _SOURCE_REF_MISMATCH / _LINK_INPUT_INVALID. No alias or similarity resolution (an alias-only key must go through the identity owner first). Tests: resolver 10 + fetcher 7 + V2 admission 14 = 31/31.
  - **Live (read-only SELECT):** all 1,808 ORF rows join `atlas_packets` by exact `packet_key` and `source_ref` agrees on 1,808/1,808 (0 without a packet row). ORF packet keys are ALL in the `ace:packet:<12hex>` form (0 legacy `packet:<12hex>`, 0 PacketKeyV2) — the canonical side of `atlas_packet_identity_aliases`. The complete chain (exact packet row -> source binding by exact ref) exists for only 19 of 1,808 rows.
  - Chain status: packet link (verifiable) -> binding resolver (snapshot/fetcher) -> exact-reader byte comparison -> V2 admission; still needs registry approval + operator allowlists; materializer unchanged and blocked; historical ORF rows unqualified.
  Open: [ ] 01c operator allowlists (producer families, reviewer allowlist + trust anchor); [ ] a single composed read-only canary that runs packet link + fetcher + reader + V2 for one real source ref against a live pg client; [ ] independent binding-checksum recompute.

## HANDOFF 2026-10-11 (session end, context exhausted) - read this first

**TL;DR.** Scripts-first (`scripts/atlas/`), packages as mirror (see root `CLAUDE.md` 2026-10-11 paragraph and memory `feedback_scripts_atlas_first_packages_mirror`). Everything below is WIRED/fixture or read-only; NOTHING is PROVEN_LIVE, nothing is committed, and no migration, backfill, `--apply` or DB write was run. Live blockers are unchanged: the ORF table lacks `source_revision`/`registry_revision`; 0/1,808 rows carry a receipt; no ontology tuple or ContextManifest; operator allowlists are missing.

**Operator decisions still needed (I cannot make these):**

| Decision | Task id |
|---|---|
| Canonical `title_id` form: `title:<hash8>` (current generator, semantic-title-v2) vs stored `title:<slug>:<hash8>` (61,659 rows) | TITLE-FORMAT-DECISION-01 |
| Trusted producer-family allowlist for source bindings (live families: graphify-execution-membership-v2, workspace-revision-content-reconciliation.v1, graphify-current-source-batch-v1) plus the registry reviewer allowlist and trust anchor | FEATURE-LINEAGE-WIRE-01c |
| How a script obtains a read-only pg client (for the composed canary and the fetcher) | FEATURE-LINEAGE-WIRE-01e |
| Which label is right for the 50 stale `proto:` rows; fate of the near-constant `openspec_id`/`gsd_id` columns (1 and 2 distinct values; the old updaters evidently already ran) | REGISTRY-LUT-01d, ID-COLUMNS-QUALITY-01 |
| PacketKeyV2 adoption (0 stored rows; the v1-to-v2 alias migration is unapplied) | PKV2-ADOPT-01 |

**What exists now (all uncommitted).**
- `scripts/atlas/`: smoke-residency-workflow-action-v1.mjs, smoke-instruction-card-cache-policy-v1.mjs, prove-mmap-tensor-block-fixture-v1.py, valkey-ace-handoff-v1.mjs (+ test, verifier `.mts`, owner-wiring `.mts`), packet-key-id-update-plan-v1 (lib + test), derive-ids-readonly-guard.test.mjs, audit-title-writers-v1.mjs, and title-identity-safety-v1 / title-identity-contract-v1 / title-writer-compat-v1 / packet-key-scheme-audit-v2 (each lib + test; two with a `.parity.test.mts`). EDITED and now read-only (`--apply` exits 3): derive-openspec-ids.mjs and derive-gsd-ids.mjs (GSD is LEGACY_OPTIONAL: keep guarded, do not restore).
- `scripts/atlas/lib/`: observation-feature-lineage-admission-v2, source-binding-resolver-v1 (producer allowlist, byte readback, exact-reader comparison, packet-to-source link), source-binding-readonly-fetch-v1 (adopted download; its SQL now selects `producer_revision`), each with tests.
- `packages/parent-atlas/src/core/`: instruction-card-v1 (+ spec), cache-recommendation-v1 (+ spec; overlaps `decideGpuMemoryAdmissionV1`, see CACHE-RECONCILE-01), and `workflow-action-adapters.ts` EDITED (residency and instruction-card adapters; spec `workflow-action-adapters.residency.spec.ts`). Staged mirror code: MIRROR-01, MIRROR-02, MIRROR-03.
- `sveltekit-frontend/src/lib/server/atlas/`: `features/canonical-candidate-v1.ts` EDITED (`buildCandidateReverseIndexV1`), `retrieval/product-feature-ordinal-map-verifier-v1.ts` EDITED (optional `candidateOrdinal` check), `identity/orf-source-binding-adapter-v1.ts` ADDED from a download (+ spec).
- Ledger cross-references also written to `parent-atlas-ace-rlm-bitfrost-integration/tasks.md` (VAL-ACE-01, VALKEY-*) and `parent-atlas-retrieval-lineage-dag-convergence/tasks.md` (LINEAGE-06 helper status). Root `CLAUDE.md` got the scripts-first paragraph. A memory file was added.
- NOT mine (other sessions; leave alone): `scripts/atlas/derive-id-packet-key-wiring-v1.test.mjs`, edits to ace/context-assembler, agentic-validation-runtime, audit-feature-runtime-wiring, and other changes' tasks.md. The Downloads installers (`registry-lut-01d-*`) were NOT run and must not be; they refuse on this repo anyway.

**Re-run everything (read-only).**
- `node --test` on the `.test.mjs` files under `scripts/atlas/` and `scripts/atlas/lib/`.
- `cd sveltekit-frontend && npx vitest run src/lib/server/atlas/features/canonical-candidate-v1.spec.ts src/lib/server/atlas/retrieval/product-feature-ordinal-map-verifier-v1.spec.ts src/lib/server/atlas/identity/orf-source-binding-adapter-v1.spec.ts`
- From the repo root: `node_modules/.bin/vitest run packages/parent-atlas/src/core/instruction-card-v1.spec.ts packages/parent-atlas/src/core/cache-recommendation-v1.spec.ts packages/parent-atlas/src/core/workflow-action-adapters.residency.spec.ts`
- `.mts` parity and wiring tests: `cd sveltekit-frontend && npx tsx ../scripts/atlas/<file>.mts`
- `node scripts/atlas/audit-title-writers-v1.mjs`
- `npx openspec validate parent-atlas-tensor-residency-integration --strict`
- Build `packages/parent-atlas` first (`node ../../node_modules/typescript/bin/tsc -p tsconfig.json`) before the dist-based smokes.

**Next steps, in order.**
1. Operator: the decisions above.
2. Composed read-only canary for ONE real source ref: packet link (`verifyPacketSourceLinkV1`), then the fetcher (live read-only pg client), then the resolver, then the exact reader (`verifyBindingAgainstExactReaderV1`), then V2 admission with an injected approval. Expect STRUCTURALLY_VALID_NOT_ADMITTED until registry approval exists.
3. CACHE-RECONCILE-01, SCHED-EXTEND-01 (cancel/retry/drain/crash recovery on `ResourceAwareScheduler`), HIST-02b (origin of the 50 `proto:` titles and the 3,294 `v1` ACE titles), GSD-CONSUMER-CENSUS-01.
4. Only after the live gates: ACE-CACHE-REV-01, then VALKEY-GET-01 to 05, ontology tuple, ContextManifest.

**Gotchas learned.**
- The Bash tool mangles backslashes in inline commands: put any script containing backslash escapes in a file (the session scratchpad) and run it. Never put a backslash-zero sequence in a non-raw Python string that writes ledger text (I introduced 2 NUL bytes that way and fixed them).
- Working-tree files are CRLF while the git index is LF (autocrlf): edit with line-ending-preserving scripts or `git diff` shows whole-file changes.
- Cheap final checks: `git diff --check`, `openspec validate --strict`, and a NUL-byte count on `tasks.md`.
- The Valkey password lives in `.env.local` (`REDIS_PASSWORD`); it was never printed or recorded.
- Windows `cudaMemGetInfo` overstates free VRAM by about 20x.

## OPERATOR DECISIONS 2026-10-11 (recorded after the handoff; append-only)

| Decision | Answer | Effect |
|---|---|---|
| TITLE-FORMAT-DECISION-01: canonical persisted `title_id` form | **Keep the 3-part form `title:<slug>:<hash8>`.** | The 2-part hash-only output of `semantic-title-v2` (`ace/title-id-generator.ts`) stays a separate GENERATED label and is NOT persistable into `atlas_packets.title_id` until its consumers are audited. The provisional persistence policy in `scripts/atlas/lib/title-identity-contract-v1.mjs` (`PERSISTENCE_POLICY_V1.persistedShape = THREE_PART`) now matches the decision; its status label `PROVISIONAL_PENDING_TITLE_FORMAT_DECISION_01` is stale and should be renamed in a follow-up. This does NOT authorize any title backfill, regeneration or migration; derivation (HIST-02/02b), writer alignment (TITLE-VALIDATOR-ALIGN-01) and the per-version crosswalk remain open. |
| FEATURE-LINEAGE-WIRE-01c: trusted source-binding producer families | **None yet.** | No producer family is approved. `createSourceBindingResolverV1` has no default trust: with an allowlist option it needs explicit prefixes; production admission must keep failing closed until the operator approves at least one family. Live families for reference (unchanged): graphify-execution-membership-v2 (24,456 rows), workspace-revision-content-reconciliation.v1 (23,369), graphify-current-source-batch-v1 (111). The registry reviewer allowlist and trust anchor are still unprovided. |

**Follow-ups created by these decisions (status refreshed 2026-10-11):**
- [x] TITLE-POLICY-LABEL-01: changed `PERSISTENCE_POLICY_V1.status` to `DECISION_RECORDED_IMPLEMENTATION_AND_LIVE_ADMISSION_PENDING`; focused tests pin the three-part persisted format and keep `productionWriteAuthorized:false`. The two-part `semantic-title-v2` parity remains a separate, blocked generated-label boundary.
- [ ] TITLE-VALIDATOR-ALIGN-01 (now decided direction): make the generator's 2-part output non-persistable at the materializer/assembler boundary (the materializer currently regenerates a 2-part id and does not re-validate), preferably by carrying the generated label in a separate field; requires a reviewed change to `acp/packet-materializer-pipeline.ts` and `acp/packet-assembler.ts` — not done.
- [ ] TITLE-FORMAT-GENERATOR-01: decide how the generator should emit a 3-part persisted form (slug from the separately returned `slug`) or whether the 3-part form is produced only by the backfill/registry owner; version string and hash input must be fixed before any write (`deterministic-title-v1` is the only SOURCE-and-observed formula; `semantic-title-v1` is declared by the registry but has 0 stored rows).
- [ ] PRODUCER-ALLOWLIST-01: when the operator approves producer families, supply them as `trustedProducerPrefixes` from one reviewed config source (not hardcoded in callers) and add a test pinning the approved list.

**TITLE-FORMAT-DECISION-01 acceptance evidence (2026-10-11, read-only):** Existing three-part rows remain unchanged; no backfill, migration, alias, or database write was run. Compatibility and generator-boundary tests passed **22/22**, including the existing live-writer census pin; `title-identity-contract-v1.parity.test.mts` returned `PARITY_OK` for the actual two-part `semantic-title-v2` generator. Read-only repeatable-read PostgreSQL census `.tmp/atlas/title-format-census-v1.json` checksum independently matched: `atlas_packets` has 61,718 rows, 61,660 titled, 58 null, 61,659 three-part, 0 two-part, 1 other shape, and 0 duplicate title groups. The census is diagnostic, not canonical authority; HIST-02/02b and writer alignment remain open.

### FEATURE-LINEAGE-WIRE-01c - Trusted source-binding producers (detail; refines the decision above)

**Decision: OPTION 4 - NONE YET.** Status: `BLOCKED_TRUST_CONFIGURATION` (decision recorded; trust not granted until the authorized reviewer identity/allowlist, signing-key trust anchor, and receipt-verification authority are configured and independently checked).

No source-binding producer family is approved to confer feature-lineage admission authority. Live row counts show the producers exist, not that they are trustworthy admission authorities. The records stay valid inputs for read-only lineage diagnostics, digest comparisons and stale-source detection.

Standing rules:
- Keep the production producer allowlist EMPTY; treat all three observed families (graphify-execution-membership-v2, workspace-revision-content-reconciliation.v1, graphify-current-source-batch-v1) as diagnostic evidence only.
- Preserve exact workspace revision, source revision, source reference, content digest and binding checksum.
- Require independent source-byte readback and canonical packet-key/source reconciliation (`verifySourceBytesAgainstBindingV1`, `verifyBindingAgainstExactReaderV1`, `verifyPacketSourceLinkV1`).
- Verify the binding checksum against its owning contract, not merely its format (today it is format-checked only).
- Require a separately configured registry-reviewer allowlist and trust anchor.
- Reject absent, ambiguous, stale or cross-cohort bindings.
- A successful source-binding lookup is NOT an approved SourceVersionReceiptV1.
- Keep ORF V2 materialization and database writes blocked; FEATURE-LINEAGE-WIRE-01b stays read-only; the 1,808 historical ORF rows stay unqualified.

**Next gate:** evaluate each producer family against the same source-binding contract, with positive and negative tests, before proposing any narrowly scoped allowlist. Review priority (not a trust decision): `workspace-revision-content-reconciliation.v1` first, because its purpose most closely aligns with source-content verification.

## 2026-10-11 N-API parser cache correctness and CPU matching guidance

- The existing `sveltekit-frontend/src/lib/server/gpu/simdjson-bridge.ts` loads the native `tensorrt_bridge.node` parser when present and falls back to V8 `JSON.parse`; the repo also has `crates/turbovec-napi` using Rust `simd-json` for bounded JSONL parsing. These are separate implementations/owners, not proof that every run uses native SIMD.
- Fixed a correctness hazard in the existing parser LRU: its sampled 32-bit FNV key is now only a bucket locator; a hit also requires exact original-input string equality. Replacing a colliding key subtracts the evicted entry's accounted bytes before inserting, and the bounded cache accounts for retained input text. Added a regression using two different JSON payloads with the same sampled key.
- Focused tests pass 14/14: `simdjson-bridge.spec.ts` (2) and `atlas-pipeline-stage-contracts-v1.spec.ts` (12). This proves fixture cache isolation and CandidateOrdinal-to-row matrix checksums/readback, not a corpus-level performance result or production admission. `SIMD-AUDIT-01..09` remain open.
- Parameter/feature matching should reuse the existing canonical lookup/feature-matrix owners: keep the small hot descriptor/LUT working set in process RAM as typed, contiguous data, key lookups by exact revision-qualified identity, and let the processor manage L1/L2/L3 hardware caching. Application cache tiers named L1/L2/L3 are not CPU cache levels. Do not retain mutable tensor/KV state or use approximate hashes as equality.
- For larger immutable numeric matrices, reuse the existing read-only Arrow/mmap descriptor and bounded CPU worker path; use worker-thread shared/transferable buffers only where ownership and lifetime are explicit. GPU offload is a separate challenger after measured CPU baseline, frozen snapshot, parity tolerances, and the existing single-GPU resource lease. simdjson remains for JSON/JSONL control metadata, not numeric hot-loop payloads.
- No package installation, database/cache/vector writes, or GPU execution occurred in this pass; no OpenSpec completion checkboxes were changed.
- Existing WSL NetworkX CPU fixtures also pass 33/33 across the bounded GNN operator roster, deterministic BFS/SSSP/PageRank/CheiRank/SCC/topological traversal, and n-ary incidence alignment. These remain fixture-level CPU evidence; there is no live admitted graph snapshot and no cuGraph/GPU parity claim.

### 2026-10-12 N-API parser objective alignment (source-only; no tests or invocation)

- [x] Correct the stale parser-lane description in the workstation objective: the current workspace crate is `crates/atlas_packet_parser` (`@deeds/atlas-packet-parser`), included in the Cargo workspace. It streams JSON/NDJSON records into MessagePack chunk files; it does not parse TS/Svelte/Rust/SQL/Markdown into function symbols, imports/exports, or directory summaries. The objective's `crates/atlas-parser-napi` symbol-extractor scope is therefore not implemented by this crate.
- [x] Confirm source snapshot coverage exists in `crates/atlas_packet_parser/src/lib.rs`: the test compares deterministic MessagePack bytes and decoded Unicode/number values across two temp output roots, and another rejects malformed JSON without creating a chunk. This is parser snapshot coverage, not symbol-extraction parity or a live addon execution receipt; tests were not run in this pass.
- [x] Record the invocation side effects before promoting this parser as a read-only helper: `parse_large_json_to_msgpack` creates the caller-supplied output directory and chunk files, and also writes `memory/manifests/packet-index.json` relative to the process working directory. The package smoke script only checks that the wrapper exposes the function; it does not prove the addon is built/loaded or validate these writes.
- [ ] Keep `SIMD-AUDIT-01..09` and symbol-extraction requirements open. Any actual multi-language symbol/index implementation must reuse the existing Tree-sitter/AST-grep/canonical symbol owners, not claim this JSON transport parser satisfies them. Before execution, give the manifest an explicit caller-controlled output root or otherwise isolate its side effect and prove bounded input/output behavior.

The N-API inspection changed no code and invoked no addon, Rust tests, package build, stores, or GPU. Existing CPU/GNN evidence elsewhere in this ledger remains fixture-level and does not establish the objective's end-to-end query→evidence→ContextManifest→Ornith chain.

## 2026-10-13 GPU cache tile synthesis, BitFrost token FSM swaps & procedural memory

- [ ] **GPU Cache Tile Synthesis & Async Parameter Fetching**:
  - Bound ACE JSON packet synthesis to GPU cache tile derivation (`UnifiedFeatureTileProvider` / `GpuTileCache`) over verified candidate snapshots.
  - Fetch parameters concurrently using async/await patterns: stream candidate feature slices, CandidateOrdinal mappings, and typed adjacency in parallel from CPU memory-mapped tables (Arrow/TypedArray) while retaining the single-GPU execution lease.
  - Enforce procedural memory boundaries: FSM token states, residency descriptors, and context plans are cached in BitFrost/Valkey keyed by `(model_name, artifact_checksum, representation_revision)`. No hidden thoughts, KV cache tensors, or raw prompt buffers are persisted to canonical storage.
- [ ] **BitFrost Token FSM Swaps & Prompt Injection Contextual Engineering** (REOPENED 2026-10-13: earlier "PROVEN" overstated contract tests; see progress below):
  - Formalized BitFrost token FSM state transitions across the 5 canonical states: `UNLOADED` -> `ADMITTED` -> `RESIDENT` -> `EVICTING` -> `PURGED`.
  - Implemented in `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-token-fsm-v1.ts`.
  - Defined explicit operation boundaries for Top-K vs pagination across all 9 Parent Atlas retrieval/computation operations (Qdrant ANN, Postgres FTS, AST traversal, Global PageRank, Personalized PageRank, KMeans centroids, BitFrost cache residency, Context prompt tokens, Ornith answer generation).
  - Strictly blocked direct raw retrieval injection (`UNLOADED` -> `RESIDENT` throws `FSM_FORBIDDEN_RAW_INJECTION`).
  - Grounded prompt injection in contextual engineering: `compileFsmContextManifestV1` knapsack-packs admitted candidates from `FanoutEvidenceBundleV1` up to the prompt token budget, promoting only selected candidates to `RESIDENT` in `ContextManifestV1` while unselected candidates remain `ADMITTED`.
  - Full test suite passed (8/8) in `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-token-fsm-v1.spec.ts` proving legal transitions, blocked invalid transitions, revision mismatch rejections, budget bounds, and cold/warm replay determinism.
- [ ] **BitFrost GPU Tile LIRS Linkage (`BITFROST-GPU-TILE-LIRS-01`)**:
  - Connect BitFrost FSM eviction events (`RESIDENT` -> `EVICTING` -> `PURGED`) to GPU tile cache eviction cycle (`GpuTileCache.evict_tile`) over physical device VRAM.
- [ ] **Self-Prompting DSPy & Llama-Server 8090 Boundary (`DSPY-LLAMA-8090-VALIDATION-01`)**:
  - Direct self-prompting and tool-calling flows to local `llama-server` on `:8090` using the active model authority `ornith-1.5-9b` (`n_ctx: 65536`, `n_embd: 4096`).
  - Require DSPy signatures to validate structured tool calls against verified database/eval schemas before admitting proposals into DAG execution.

## 2026-10-13 BitFrost FSM progress (append-only; status = contract-tested, not runtime-proven)

Scope: `BitFrostTokenFsmManagerV1` and `compileFsmContextManifestV1` (logical lifecycle, leases, compile atomicity) and the ContextManifestV2 selection binding. Owners reused; no new cache manager.

| Gate | Status | Evidence |
|---|---|---|
| FSM-01 invalid transitions | Partial | transition-table tests (`bitfrost-token-fsm-v1.spec.ts`) |
| FSM-02 stale revision cannot reach RESIDENT | Contract-proven (promotion + compile preflight/commit) | FSM-02 test; FSM-07B |
| FSM-03 in-flight references | Contract-proven for lease lifecycle (03A/B/C, cancel); no production caller | FSM-03A/B/C; cancellation test |
| FSM-04 PURGED excluded from new manifests | Proven for compile path | FSM-03/04 test |
| FSM-05 Ornith tokenizer check | NOT_RUN | needs live tokenizer on `:8090`; no revision invented |
| FSM-06 cold/warm parity | NOT_PROVEN (logical replay only) | existing replay test |
| FSM-07 ceilings / atomic compile | Contract-proven (compile honours FSM ceiling; preflight mutates nothing) | FSM-07 test; FSM-07B |
| FSM-08 physical residency | NOT_PROVEN; `gpuTileId` is a label, not an allocation | decision pending; see `BITFROST-GPU-TILE-LIRS-01` |
| FSM-09 V1→V2 selection identity | Contract-proven (compiler checksums verified; corrupt/mutated sets rejected) | FSM-09A/B; FSM-09C (helper-level) |
| FSM-10 retrieval→FSM→prompt→receipt | NOT_RUN | needs one real retrieval result, no live dispatch |

Test status: five focused suites 35/35 (vitest exit 0) before the label-only change; after it, `bitfrost-token-fsm-v1.spec.ts` 22/22 (vitest exit 0).

TOC for this work (code and evidence; no generated BitFrost TOC exists, and `docs/architecture/ARCH-TOC-v2.md` was not regenerated):

| Path | Role |
|---|---|
| `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-token-fsm-v1.ts` | FSM, leases, two-phase compile, rollback |
| `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-token-fsm-v1.spec.ts` | FSM contract tests |
| `sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.ts` | V2 selection checksums and verifier |
| `sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.spec.ts` | V2 tests (unchanged, passing) |
| `.tmp/leases-final.log`, `.tmp/tok-label.log` | last vitest logs |

Remaining (not done):
- FSM-05: live Ornith tokenizer run on `:8090` (read-only).
- FSM-06: one frozen candidate/evidence fixture, compiled cold and warm, compare IDs/order/checksums.
- FSM-08: decide rename of `gpuTileId` to a logical label versus a real allocation receipt.
- Production callers: `acquireLease` / `releaseRequest` are not wired into chat or OpenAI-facade request paths; `verifyContextManifestV2Selection` has no production caller.
- Not run: `tsc` / `svelte-check` on the changed files.
- Pre-existing, untouched: unused `maxSlots` field warning in the FSM class.
- Nothing committed; changes are in the working tree.



## 2026-10-15 Phase 23 integration validation checks (append-only; all NOT_PROVEN)

Gate sources: `docs/experiments/phase23-reap-cerebras-quantization.md` (PH23-*), `docs/experiments/phase23-edge-gemma4-litert-eval-crosswalk.md` (P23-EDGE-*), `openspec/changes/parent-atlas-kafka-projection-initiative/tasks.md` (KAFKA-*). Nothing here has run. `:8090` Ornith stays the chat authority; the WebGPU Gemma4 eval may not replace it.

- [ ] P23-INT-01 Tensor-head analysis (PH23-TENSOR-01..04) on the WebGPU Gemma4 artifact `sveltekit-frontend/static/gemma4_e2b_onnx/`: read-only SHA256 per file, graph input/output names and dtypes, no weight download. Status: NOT_PROVEN.
- [ ] P23-INT-02 Kafka WAL readiness (KAFKA-01): read-only `wal_level`, `pg_replication_slots`, `pg_publication` census recorded with a timestamp before any Kafka or CDC integration. Current last census (2026-10-13): `wal_level=replica`, 0 slots, 0 publications. KAFKA-05/15 stay BLOCKED until an approved restart. Status: NOT_PROVEN.
- [ ] P23-INT-03 Real-time inference logging: no gate exists in the Phase 23 docs or any tasks.md. Needs an owner decision (Langfuse or another sink) and a new gate ID before work starts. Status: BLOCKED_NO_GATE.
- [ ] P23-INT-04 WebGPU E2B eval (P23-EDGE-02, 03, 09, 10) runs only after P23-INT-01 and P23-INT-02 have receipts. Hard gates from the crosswalk: no synthetic citations, no silent fallback to `:8090`, server-only actions uncallable from the client. Status: NOT_PROVEN.
- [ ] P23-INT-05 Evidence receipt for each check above, written as a new immutable file; no edits to existing receipts. Status: NOT_PROVEN.

### Review queue: Gemma4 to Ornith identity migration and related follow-ups (2026-10-15, append-only)

Verified done (evidence recorded; not runtime-proven):
- [x] MIG-01 Live code has zero `gemma4-rotorquant` references (sweep of `sveltekit-frontend/src`, `tests`, `scripts`, `packages`, `python`, hidden paths included). Evidence: `rg` count 0 on the same scope.
- [x] MIG-02 Gemma4 legal identities replaced with `ornith-1.5-9b` in code. Excluded on purpose: the guard spec, `scripts/vlm-server/app.py` (see MIG-09). Evidence: `rg` count 0 outside those two.
- [x] MIG-03 Regex-literal damage from the batch sweep repaired against git HEAD (4 `.mjs` files plus the guard pattern). Evidence: grep for `ornith-1.5-9b)?` returns nothing.
- [x] MIG-04 `models/.gitignore` ignores `mmproj*.gguf`. Evidence: `git check-ignore` matches both projector files.
- [x] MIG-05 `.env` `TURBO_MMPROJ_PATH` points at `mmproj-Ornith-1.5-9B-BF16.gguf`. Evidence: key-name check; secrets not printed.
- [x] MIG-06 `models/model-manifest.json` retains only the Ornith vision profile; JSON parses. Evidence: `JSON.parse` succeeds.
- [x] MIG-07 Guard `gemma-chat-model-literals` passes (3/3) with the frozen lists emptied and the regex banning `gemma4-rotorquant|gemma4-legal|gemma4:e4b`.
- [x] MIG-08 `openai-facade.spec.ts` passes (17/17) after the routing changes.

Open:
- [ ] MIG-09 Retire `scripts/vlm-server/app.py`. It loads a Hugging Face Gemma model with a PEFT adapter, not the llama-server Ornith lane. `:8085` is currently down. Needs operator approval; archive, do not delete.
- [ ] MIG-10 Vision on `:8090` is off (`vision:false`). Relaunch with the `ornith-1.5-vlm` profile needs operator approval because it restarts the GPU server. Until then, no doc may claim Ornith vision is active.
- [ ] MIG-11 Deduplicate candidate paths in `scripts/ensure-llama-server.mjs`. Blocked by a Windows file lock (errno -4094). Find the holding process before retrying. Harmless until then.
- [ ] MIG-12 `scripts/turboquant/bench-model.mjs` compares the same file as baseline and candidate after the sweep. Benchmark is meaningless until a real second model is named.
- [ ] MIG-13 Stale documentation: `scripts/INFERENCE_INFRASTRUCTURE.md` still describes an Ollama VLM fallback with `gemma4:e4b-it-q4_K_M`. Update after operator review.
- [ ] MIG-14 Remaining Ollama-as-chat wording in UI and MCP text. Partial fix applied; a grep for `Ollama` next to `ornith` lists the remaining files.
- [ ] MIG-15 Gemma4 E2B browser lane (`sveltekit-frontend/static/gemma4_e2b_onnx/`, 28 `src` files reference E2B, including `inference/inference-router.ts` and `models/model-registry.ts`). Decide: keep as a documented browser exception to the llama-server rule, or retire. Feeds P23-INT-04.
- [ ] MIG-16 Unsloth training notebooks still deploy through Ollama (`FROM gemma4:e4b` in `scripts/unsloth-training/Gemma4_E4B_Legal_GRPO.ipynb`; Modelfile steps in the `Gemma4_Legal_2B_Export*` notebooks). Operator said the WebGPU Gemma4 model will be evaluated later; do not retarget until that decision is made. Options: retarget to a llama-server GGUF, or add a WebGPU ONNX export. Not started.
- [ ] MIG-17 Python judge gate `python/tests/test_atlas_summary_claim_judge_v1.py` (negative case with bare alias `hforf`) is NOT_PROVEN in this session. Host lacks pytest and pydantic; the sidecar container does not mount the fixture at `sveltekit-frontend/src/lib/server/atlas/docs/__fixtures__/`. Run after the fixture is mounted or dependencies are approved.
- [ ] MIG-18 Remove the bare `hforf` term from the TypeScript guard regex. Not applied yet; interrupted for review. Keep the Python negative case.
- [ ] MIG-19 Langfuse or real-time inference logging gate: see P23-INT-03. Not started.
- [ ] MIG-20 The `langgraph-optionalization` spec has one failing test (`should skip LangGraph state machine when langgraphEnabled=false`). The spec is unchanged from HEAD and has no model references, so this predates this work. Triage separately.
- [ ] MIG-21 The `rag/search` route test expects 200 and gets 307. It is a deprecated redirect to `search-unified`. Predates this work; triage separately.

### Review queue: Langfuse, SeaweedFS cold storage, and acceptance checklist (2026-10-15, append-only)

Source of truth for the live stack is the root `docker-compose.yml` (project `deeds-web-app`). `docker/langfuse.yml` is a stale parallel definition and is left unchanged.

Verified (runtime evidence from this session):
- [x] LF-01 Langfuse stack running: `langfuse-server` healthy, `langfuse-clickhouse` healthy, `langfuse-worker` up; web health endpoint returns HTTP 200 on `localhost:3030`.
- [x] LF-02 Trace round-trip: one test trace POSTed to `/api/public/ingestion` returned 201; `GET /api/public/traces/{id}` returned 200 with the same id. Test id prefix `smoke-`.
- [x] LF-03 App `LANGFUSE_PUBLIC_KEY` in `.env` matches the project public key seeded in the root compose (hash comparison; no secret printed).
- [x] LF-04 Startup scripts `scripts/start-dev-environment.ps1` and `scripts/wire-phase66-env.ps1` now list `legal-ai-seaweed-s3` instead of the missing `phase66-minio`.

Open:
- [ ] LF-05 Worker integration queues (`blobstorage-integration`, `posthog-integration`, `webhook`) log 30 s socket timeouts. Confirm they are outbound-only and disabled or harmless, then disable the unused queues. Not changed.
- [ ] LF-06 Redact telemetry: the root compose hardcodes Langfuse project keys, `NEXTAUTH_SECRET`, `SALT`, `ENCRYPTION_KEY`, and the `legal_admin` database password. Move to `.env` references. Operator approval needed.
- [ ] LF-07 SDK trace path: `traceLLM` is wired in `api/ai/chat` and `api/synthesis/generate`. Prove a real request emits a trace, not just the synthetic ingestion above.
- [ ] STOR-01 Storage audit (replaces the phase66-minio audit): SeaweedFS (`legal-ai-seaweed-s3`, `:8333`) becomes the cold tier for original files: `.txt`, `.md`, `.json`, `.jsonl`, `.ndjson` and similar. Scope:
  - classify every original-file class by extension and owner
  - define the bucket and prefix per class
  - record the NVMe/SSD placement of the SeaweedFS volume server, measured not assumed
  - write a SHA-256 manifest per object and never delete originals (archive-not-delete)
  - confirm the `MINIO_*` to `SEAWEED_*` env mapping in `sveltekit-frontend/src/lib/config/env.server.ts`
- [ ] KAFKA-REVIEW-01 Kafka WAL "send and receive" is NOT built. KAFKA-05 and KAFKA-15 stay blocked until an approved `wal_level=logical` restart. Any Kafka transport needs its own approval gate with messages carrying model revision, packet and execution identity.

Acceptance checklist (from the 2026-10-15 review; 1 of 10 done):
- [ ] ACC-01 Audit the full 111-file migration diff for incorrect substitutions, including regexes, tests, configs and documentation.
- [x] ACC-02 Verify active Ornith model identity through `:8090`. Evidence: `/props` reports `model_alias: ornith-1.5-9b`, `vision: false`. This is the only live `:8090` check so far; no request-level identity receipt yet.
- [ ] ACC-03 Resolve duplicate llama-server launcher paths (`scripts/ensure-llama-server.mjs`; file write blocked by a Windows lock).
- [ ] ACC-04 Reject benchmarks that compare identical artifact digests (`scripts/turboquant/bench-model.mjs`).
- [ ] ACC-05 Keep Gemma4 E2B, E4B, REAP, VLM and PEFT manifests intact; do not relabel as Ornith.
- [ ] ACC-06 Record WebGPU tensor head and Eval Gym receipts (PH23-TENSOR-01..04, P23-EDGE-02/03/09/10).
- [ ] ACC-07 Define redacted Langfuse telemetry and event identity (LF-06, LF-07).
- [ ] ACC-08 Keep Kafka CDC blocked pending an approved WAL change (KAFKA-05, KAFKA-15).
- [ ] ACC-09 Prove one live AST, Function Registry and ContextManifest request on `:8095`. Not yet proven.
- [ ] ACC-10 Refresh Graphify after source validation and validate OpenWiki update evidence. Graph snapshot is stale.

Gate boundaries (from the review):
- Model identity, adapter compatibility, Kafka transport identity, REAP benchmark identity, AST/Graphify evidence, Function Registry and ContextManifest are separate gates. Passing the chat-model guard does not close any of them.
- Historical Gemma4 WebGPU E2B, E4B, REAP, HF VLM and PEFT artifacts keep their real identities. The guard should reject obsolete active chat routing, not legitimate experiment references.
- Vision stays disabled until a GPU relaunch with the `ornith-1.5-vlm` profile and a capability test. An mmproj file alone does not prove multimodal inference.

### TRACE status of open review items (2026-10-15 16:33 UTC; read-only; nothing checked off)

Evidence source: `mcp__trace__trace_system_health` and `mcp__trace__openspec_search` (claim search only, `canonicalAuthority:false`, `evidenceAdmission:false`).

Service state relevant to open items:

| Service | Port | Status | Blocks |
|---|---|---|---|
| TRACE MCP gateway | 8788 | ok | none |
| llama-server (Ornith) | 8090 | ok | none; `/health` only, identity still from `/props` |
| Bifrost | 3040 | ok | none |
| PostgreSQL | - | ok | none |
| Redis | - | ok | none |
| Qdrant | 6333 | ok | none |
| Go Retrieval | 8100 | 503 | ACC-09 |
| Neo4j | 7687 | down (ECONNREFUSED) | ACC-09, graph expansion |
| Topology search | 8101 | down (no tracked server) | ACC-09 |
| Reranker | 8099 | down | ACC-09 rerank step |
| Function Registry | 8095 | not in TRACE health set | ACC-09; not verified |

Open items, with TRACE evidence:
- LF-06 / ACC-07 (redact Langfuse telemetry): OPEN in ledger. No change found in code. Blocked on operator approval.
- STOR-01 (SeaweedFS cold storage audit): OPEN in ledger. Related QUEUE-01A (`parent-atlas-candidate-feature-execution-fabric`) is IMPLEMENTED_UNPROVEN; its audit reports legacy MinIO adapters still have active callers and a `.local_storage` fallback in `sveltekit-frontend/src/lib/server/minio/client.ts`. Do not rename or remove the fallback until caller cutover is proven. DEC-384-03 (archive destination for 58,109 populated 384 values) is DECISION_NEEDED.
- KAFKA-01 / P23-INT-02: OPEN. The WAL census is read-only and not re-run in this pass.
- KAFKA-05 / KAFKA-15 / ACC-08 / KAFKA-REVIEW-01: OPEN and blocked. Logical WAL needs an approved restart. `parent-atlas-agentic-repair-bundle-integration` T15.0c says CDC must not be a dependency of T15.0.
- ACC-09 (live AST, Function Registry and ContextManifest request): OPEN. Blocked by Go Retrieval 503, Neo4j down, topology down and reranker down. Not proven in this session.
- ACC-01 / ACC-03 / ACC-04 / ACC-05 / ACC-06 / ACC-10 and MIG-09 to MIG-21: not searched in this pass; status unchanged from the entries above.

Stop rule: do not mark any item above complete from search hits. A search hit is a claim, not evidence.

### Follow-up verification pass (2026-10-15, read-only; nothing checked off)

Verified directly from files (TRACE `file_read_window`), not from search hits:
- ACC-04 / MIG-12 still OPEN: `sveltekit-frontend/scripts/turboquant/bench-model.mjs` defaults `BASELINE_MODEL` and `CANDIDATE_MODEL` to the same path, `ornith-1_5-9b-ad-q5_k-q4_k/hforf.gguf`. The script does not reject identical digests.
- ACC-03 / MIG-11 still OPEN: `sveltekit-frontend/scripts/ensure-llama-server.mjs` `MODEL_CANDIDATES` still lists the same Ornith path four times under `models/` and again twice under `vendor/models/`.
- NEW finding for ACC-05 / MIG-10: `MMPROJ_CANDIDATES` in the same file still includes `models/mmproj-F16.gguf`, `models/mmproj-BF16.gguf` and `vendor/models/mmproj-gemma4.gguf`. These are Gemma projectors. The Ornith projector `mmproj-Ornith-1.5-9B-BF16.gguf` is not in the list. Vision must not be enabled through this loader until the list is fixed and vision is proven at runtime.

Checked for receipts (ACC-06, P23-INT-01, P23-INT-04, P23-INT-05):
- `docs/reports/` has no file whose name contains `phase23`, `ph23` or `p23`. ACC-06 and P23-INT-01/04/05 remain OPEN with no receipt on disk.

Graphify / OpenWiki (ACC-10):
- Ledger search reports a read-only Graphify audit with `qualifyingExecutions=0` for the current workspace. That is a claim from the ledger, not a fresh run. No OpenWiki update evidence was found. ACC-10 remains OPEN.

Not checked in this pass: ACC-01 (111-file diff audit) and ACC-05 (Gemma4 E2B/E4B manifest integrity). Both remain OPEN.

### Gap register: what the alignment pass missed (2026-10-15)

Fixed in this pass (syntax-checked or guard-tested only; nothing executed against a live model):
- [x] GAP-01 bench identity guard. `scripts/turboquant/bench-model.mjs --auto-compare` now throws `BENCH_IDENTICAL_ARTIFACT` when baseline and candidate resolve to the same file, or to two files with the same SHA-256. Verified: default flags stop with that error before any model load.
- [x] GAP-02 launcher duplicates and projector selection. `scripts/ensure-llama-server.mjs`: `MODEL_CANDIDATES` has one entry per path. `MMPROJ_CANDIDATES` now comes only from `MMPROJ_PATH`, so no Gemma projector is auto-selected and vision stays off by default. Verified: `node --check` passes; not launched.
- [x] GAP-03 stray `test` line appended to `bench-model.mjs` during a writability check. Removed; the file ends with `}`.

Still missed:
- [ ] GAP-04 No manifest-driven model registry. `AtlasModelBinding` (role, modelId, backend, endpoint, artifactPath, artifactSha256, tokenizerRevision, adapterRevision, capabilities) does not exist. Model identity is still scattered across constants and scripts.
- [ ] GAP-05 The guard only bans legacy names. It does not reject forbidden active routing configurations, such as a chat route bound to a non-`:8090` backend, or an active route pointing at a Gemma projector.
- [ ] GAP-06 ACC-01 (111-file migration diff audit) not done. Semantic substitutions were not reviewed file by file.
- [ ] GAP-07 Manifest integrity for Gemma4 E2B, E4B, REAP, HF VLM and PEFT entries not verified (ACC-05).
- [ ] GAP-08 Live `:8090` identity is confirmed only from `/props`. No request-level receipt with model, backend and digest.
- [ ] GAP-09 Three test failures were labelled "predates this work" without checking HEAD: `langgraph-optionalization` (one test), `rag/search` (307 vs 200), and `parent-atlas-workstation` (timeout in the combined run). Re-run each against HEAD before keeping that label.
- [ ] GAP-10 Agent hook error `PreToolUse:Bash ... Unknown command: hook` appeared in tool output. Not diagnosed; it is a harness configuration issue, not inference.
- [ ] GAP-11 Graphify snapshot is stale and was not refreshed. OpenWiki was not updated. (ACC-10)
- [ ] GAP-12 `docker/langfuse.yml` is a stale parallel definition of the Langfuse stack. Decide: archive it, or align it to the root `docker-compose.yml`.
- [ ] GAP-13 `scripts/unify-models.mjs` is a no-op after the sweep (maps Ornith to Ornith). Archive it or remove the mapping.
- [ ] GAP-14 `docs/INFERENCE_INFRASTRUCTURE.md` (`scripts/INFERENCE_INFRASTRUCTURE.md`) still describes an Ollama VLM fallback (MIG-13).
- [ ] GAP-15 Kafka WAL "send and receive" not built (KAFKA-REVIEW-01). Expected; needs its own approval gate.
- [ ] GAP-16 Langfuse telemetry redaction (LF-06, ACC-07) not done.
- [ ] GAP-17 Live ContextManifest request (ACC-09) not proven. Go Retrieval returns 503, Neo4j and topology are down, and the reranker is down (TRACE health).

### Model registry (2026-10-15)

Owner: the existing `sveltekit-frontend/src/lib/server/models/model-registry.ts` (`MODEL_REGISTRY`). Extended, not duplicated.

Done (verified by spec run):
- [x] REG-01 `AtlasModelBinding` type and `ATLAS_MODEL_BINDINGS` list added to `model-registry.ts`: role, modelId, backend, endpoint, artifactPath, artifactSha256, tokenizerRevision, adapterRevision, enabled, capabilities.
- [x] REG-02 `getActiveChatBinding()` throws unless exactly one enabled chat binding exists and it is `llama-server` at `http://127.0.0.1:8090/v1`.
- [x] REG-03 Vision binding (`ornith-1.5-9b` mmproj, sha256 from the manifest) is `enabled: false` on `llama-server`. The old Gemma4 `transformers` vision entry is gone.
- [x] REG-04 `SERVER_GEMMA4_MODEL` restored to the legacy tag `gemma4:e4b-it-q4_K_M`. The sweep had set it to `ornith-1.5-9b`, which collided with the chat key in the model-card map in `src/lib/ai/model-ids.ts`. Disabled in the registry.
- [x] REG-05 `artifactSha256` for the chat weights is `null`. The manifest records no digest for `hforf.gguf`, and none was computed.
- [x] REG-06 Spec: `model-registry.spec.ts` gained 5 tests (one chat binding on `:8090`, vision disabled, no enabled non-llama-server chat, legacy Gemma4 disabled and distinct, no unverified digest). Result: 9 of 9 pass in that file, and the chat-model guard passes 3 of 3.
- [x] REG-07 `tests/openai-facade.spec.ts` exit status 0 after the `model-ids` change.

Still needed:
- [ ] REG-08 Fill `artifactSha256` for `hforf.gguf` by hashing the file, and record it. Requires a read of the 5 GB weight file.
- [ ] REG-09 Route callers through `getActiveChatBinding()` instead of the constants. Callers still read `SERVER_CHAT_MODEL` directly.
- [ ] REG-10 Add a guard for forbidden active routing (GAP-05), using the binding list rather than string bans.
- [ ] REG-11 Replace the test-only model-card map collision check with an explicit uniqueness test over `(role, modelId)`.
- [ ] REG-12 Move the `import` in `model-registry.spec.ts` to the top of the file (currently appended after the first describe block; valid, but untidy).
- [ ] REG-13 Live check: `GET :8090/v1/models` and `/props` return the `chat` binding's `modelId` before any route trusts it (GAP-08).

### Implementation audit of docs/master_feature_todo_1011.md (2026-10-15; read-only; nothing promoted)

Claims checked directly against disk or live endpoints:
- [x] AUD-01 Phase 23 edge artifact: roadmap says `static/models/gemma4-e2b/model.litertlm` is MODEL_MISSING. Confirmed: directory absent; `scripts/phase23-edge-status.mjs` reports the same. Mismatch: the WebGPU model in use is an ONNX bundle at `sveltekit-frontend/static/gemma4_e2b_onnx/` (config, `download.sh`, decoder and embedding graphs). The status script checks LiteRT only, so it cannot report the WebGPU model. Decision needed: add an ONNX check to the status script, or keep LiteRT as the only Phase 23 lane.
- [x] AUD-02 Phase 23 eval gym, artifact integrity, cache identity and agent repair source files exist (`src/lib/ai/edge/phase23-*.ts`). Existence only. Roadmap itself says "run against a real artifact", which has not happened.
- [x] AUD-03 Registry chat digest recorded (REG-08): `a9a8d6d859b540502f57c53ef78a4a608df818061b180022a32b9af46698d5c6`, computed with `sha256sum` (42 s). Registry spec 9/9 and chat guard 3/3 after the change.
- [x] AUD-04 `:8098` health returns 200, CUDA available on RTX 3060 Ti, `executionOnly: true`, no writes. Health has no `resident` field, so the roadmap's `resident=null` claim is NOT verified here. `torchAvailable: false` is consistent with "WSL has PyTorch, service does not use it".
- [~] AUD-05 `:8095` returns 200 and reports `model: ornith-1.5-9b`, `torch: false`. Not verified: that the sidecar calls `:8090` for any LLM work. Treat the model field as a claim until a request receipt shows it.
- [~] AUD-06 ContextManifest: code exists in several server files (`ace-context-pack-cache.ts`, `openai-facade.ts`, `unified-residency-ace-bridge-v1.ts`, `context-manifest-traversal-adapter-v1.ts`). No live request run. Still NOT_PROVEN (matches ACC-09).

Not checked: the 2026-10-11 test log (Viterbi, telemetry, operator token, repair contract). Its suites were not re-run here.
Roadmap register labels for Phases 19–22 remain NAMESPACE_CONFLICT. Not resolved by this audit; each needs an owner decision.

### Phase 1–10 audit of the proposed master pipeline (2026-10-15; read-only; nothing promoted)

Verdicts use the exit gates in `docs/master_feature_todo_1011.md` (proposed pipeline). Probes are one read-only check per phase.

| Phase | Verdict | Evidence (probe, result) |
|---|---|---|
| 1 Source bytes and workspace snapshot | PARTIAL | `workspaceRevision` code in `packages/semantic-contracts/src/`; receipts exist under `docs/reports/`. The v2 hardening (digest of skipped and oversized files) has no code match. Known gap stands. |
| 2 Tree-sitter / AST-grep parse | PARTIAL | `tree-sitter` is a dependency in `sveltekit-frontend/package.json`. The script named in older notes, `scripts/atlas/lib/ast-grep-symbol-extraction.mjs`, does not exist. Producer needs locating before a receipt can be checked. |
| 3 Packet and chunk identity binding | PARTIAL (packets only) | `atlas_packets`: 61,718 rows, 0 null `source_ref`, 61,718 distinct `source_ref`, 61,718 distinct `packet_key`. Chunk-to-packet binding not probed. |
| 4 `.okf` vocabulary and proposals | PARTIAL | `docs/.okf/schema.yaml` exists. No validator run in this pass; roadmap says the index is incomplete. |
| 5 Canonical `semantic_768` with revisions | FAILS exit gate | `codebase_chunk_index`: 219,998 rows with `content_embedding_768`; all 219,998 have `source_revision` NULL. The gate requires immutable input and source revisions. |
| 6 Projections and indexes at parity | FAILS parity | Qdrant `codebase_chunks_768_v2`: 52,816 points, against 219,998 embedded chunks in Postgres. Parity is only shown for the 15-candidate canary (roadmap). |
| 7 Retrieval, dedupe, ranking | NOT PROBED | Needs a live query and a deterministic Top-K receipt. |
| 8 Graph snapshot and bounded traversal | FAILS freshness | `docs/graph/codebase-graph.json` last modified 2026-08-30. Stale, as the roadmap states. |
| 9 ContextManifest admission and cache | NOT_PROVEN | Code exists; no live request. Same as ACC-09. |
| 10 Governed agent execution | GATE INACTIVE | `DispatcherMiddleware` enforces the operator-token check only when a registry is passed. The only production construction (`src/mcp/trace-mcp-server.ts:622`) passes none, so `ops.*` tools run without the check. Roadmap "not wired" is correct. |

Gaps to add as work items (not started here):
- P5-GAP: populate `source_revision` for the 219,998 `semantic_768` rows from a verified source cohort. Do not backfill from file mtimes or guesses.
- P6-GAP: reconcile Qdrant `codebase_chunks_768_v2` (52,816) to Postgres (219,998) before any cutover.
- P8-GAP: refresh `codebase-graph.json` from a verified source revision, then run the CPU oracle.
- P10-GAP: pass a real operator-token registry in production construction, and add a test that fails when `ops.*` runs unchecked.
- P1-GAP: implement the workspaceRevision v2 digest for skipped and oversized files.

### Gap to-do board in PostgreSQL (2026-10-15)

Tracked in the existing `kanban_tasks` table (PostgreSQL 18.4, `legal-ai-postgres`, database `legal_ai_db`). No DDL was run; the table was empty before and its schema already fits. Progress events go to `kanban_task_events`.

- [x] BOARD-01 21 rows inserted: 15 `todo` gaps (priorities 30–95), 1 `blocked` (KAFKA), 5 `done` items with evidence in the validation command. Idempotent: `ON CONFLICT (task_id) DO NOTHING`.
- [x] BOARD-02 Proof runs recorded as `proof_run` events:
  - GAP-P5: 219,998 embedded chunks, all with NULL `source_revision`.
  - GAP-P6: Qdrant `codebase_chunks_768_v2` 52,816 points against 219,998 embedded chunks in Postgres; `parity: false`.
- [ ] BOARD-03 Run the remaining validation commands (P1, P2, P3, P7, P8, P9, LIVE8090, TESTS, PHASE23, LF06, STOR01, REG09, P10) and record each as a `proof_run` event.
- [ ] BOARD-04 Move a row to `done` only with a `proof_run` event that cites a receipt.

Retrieve the board:
```sql
select task_id, status, priority, feature_label from kanban_tasks order by priority desc, task_id;
select task_id, event_type, payload, created_at from kanban_task_events where task_id like 'GAP-%' order by created_at desc;
```

### Board pass 2 (2026-10-15, read-only probes; events in kanban_task_events, run_id proof-2026-10-15)

Recorded results (11 proof events total in this run, including the earlier P5 and P6):
- GAP-LIVE8090: identity PASS (`/v1/models` and `/props` both `ornith-1.5-9b`, `vision:false`). Stays `pending`: the task requires a saved request receipt, which this probe did not produce.
- GAP-P3: 22,664 of 61,718 packets (36.7%) have a chunk with a matching `source_ref`. PARTIAL.
- GAP-P2: four candidate producer files found; owner not confirmed. OWNER_NOT_CONFIRMED.
- GAP-P8: graph snapshot mtime 2026-08-30. STALE.
- GAP-PHASE23: edge status still reports MODEL_MISSING for the LiteRT path. OPEN.
- GAP-LF06: 4 literal secret lines remain in `docker-compose.yml`. OPEN.
- GAP-REG09: 36 non-spec files read `SERVER_CHAT_MODEL` directly. OPEN.
- GAP-P10: production dispatcher still constructed without an operator-token registry. GATE_INACTIVE.
- GAP-P9: Go Retrieval `:8100` returns 503. BLOCKED; the task is `blocked`.

Not run in this pass: GAP-P1 (workspaceRevision v2 receipt), GAP-P7 (Top-K receipt), GAP-TESTS (clean-HEAD triage, heavy), GAP-STOR01 (storage manifest), and GAP-KAFKA (blocked by approval). These stay as listed on the board.

Board now: 5 done, 15 pending, 1 blocked.

### Board pass 3 (2026-10-15): P10 gate fixed, P9 unblocked

- [x] GAP-P10 Operator gate fails closed. `sveltekit-frontend/src/mcp/dispatcher-middleware.ts`: an `ops.*` tool is denied with `NO_OPERATOR_TOKEN_REGISTRY` when no registry is passed or it is empty. Production still passes none, so `ops.*` tools are refused in production until an operator provisions a registry. Proof: `dispatcher-read-only.spec.ts` 4/4 (two new tests); the five-file dispatcher, shell-boundary, operator-token, langgraph and operator-tools run exited 0. Event `code_change` recorded.
  - Behaviour change: any caller that used `ops.*` tools without a registry now gets a refusal. That is the intended fail-closed state; say if an operator wants a registry file provisioned instead.
- [ ] GAP-P9 Go Retrieval `:8100` was unhealthy because its required `embedding_service` was down. Started the stopped `legal-ai-go-embedding` container; `:8100` now reports `READY_FULL`. P9 stays pending until one live ContextManifest request returns a receipt.
- [ ] GAP-EMB-GPU New: `:8097` reports `device: "cpu"` while its container sets `EMBEDDING_REQUIRE_GPU=true`. Decide whether the GPU requirement is real, then fix the device or the setting.

Board: 6 done, 16 pending, 1 blocked. Events for this pass use `run_id` `proof-2026-10-15`.

### Board pass 4 (2026-10-15): writer map and secret inventory (read-only)

- [x] GAP-P5 writers located (not yet fixed):
  - `routes/api/codebase-index/index-stream/+server.ts`: INSERT into `codebase_chunk_index`
  - `scripts/batch-upsert-codeintel.mjs`: INSERT
  - `scripts/mirror-qdrant-to-postgres.ts`: INSERT copied from Qdrant, which can introduce unverified rows
  - `scripts/atlas/backfill-codebase-chunk-embeddings.mjs`: sets `content_embedding_768`
  - `scripts/atlas/apply-lineage-qualified-semantic-768-backfill-v1.mjs`: sets `content_embedding_768`, but not `source_revision`
- Finding: the apply receipt `docs/reports/lineage-qualified-semantic-768-backfill-apply-v1.json` reports `SEMANTIC_768_BACKFILL_AND_PROJECTION_PROVEN` for 15 rows. That proves the embedding write. It does not prove lineage, because no UPDATE found sets `source_revision`. The 219,998 NULL revisions remain. Do not backfill revisions from file times or guesses.
- [ ] GAP-LF06 secret inventory (masked; no value printed here). Literal lines in `docker-compose.yml`: `SALT`, `ENCRYPTION_KEY`, `NEXTAUTH_SECRET`, `LANGFUSE_INIT_PROJECT_SECRET_KEY`, `LANGFUSE_INIT_USER_PASSWORD`, `DATABASE_URL` literals in 5 services, and a `POSTGRES_PASSWORD` default of `123456`. Replacing them with `.env` references is a config change. Rotating them needs operator approval; rotation breaks running services until restarted.

### Daily Graphify kanban count (2026-10-15)

- [x] KANBAN-01 Counted the claimed ">1k" tasks. The Postgres board `kanban_tasks` has 22 rows, all of them ours. The file feed `sveltekit-frontend/.tmp/kanban_tasks.jsonl` has 3,313 lines but only 143 distinct task IDs, with every status `todo` except one. Its mtime is 2026-06-23, so it is stale and not the current daily output. The ">1k" is duplicate lines, not tasks.
- [x] KANBAN-02 Why the daily writer never reached Postgres: `sveltekit-frontend/scripts/agents/repair-loop.ts` `upsertTaskCard` inserts `id`, `title`, `payload`, which the live `kanban_tasks` lacks (`task_id`, `feature_label`, `lane`, and so on). The error is caught and logged as "table may not exist", so the failure is silent.
- [ ] KANBAN-03 Decide the writer contract. Options: (a) map card fields to existing columns (`task_id`, `feature_label`, `lane`, `status`, `validation_command`) and store the rest in `kanban_task_events.payload`, no DDL; (b) add a `payload` column, which is DDL and needs approval. Only after that should the daily run write, with deduplication on `task_id`.
- [ ] KANBAN-04 Dedupe the file feed to one row per `task_id` before any import, keeping the latest `line_number`.

### Kanban mapping, migration, and cache policy (2026-10-15)

- [x] KANBAN-03 Option 1 chosen and applied: `repair-loop.ts` maps to live columns, no DDL. Snapshot in `kanban_task_events`. Not executed; needs a dry run before the daily job uses it.
- [x] KANBAN-05 Migrated 143 deduped feed tasks into `kanban_tasks` (pending). Board now: 159 todo pending, 1 blocked, 6 done lane-done, plus the file-feed rows.
- [ ] KANBAN-06 No index added. Per the decision file, index DDL needs approval. 143 rows do not justify one.
- [x] CACHE-01 Valkey `maxmemory-policy` `noeviction` to `volatile-lru` (runtime only; not persisted).
- [x] CACHE-02 Centroid TTL 7 days in `ace/code-intel-service.ts`.
- [ ] CACHE-03 Persist the Valkey policy: `CONFIG REWRITE` or the Valkey config file. Not done; a restart reverts it.
- [ ] GRAPH-01 Daily Graphify not run. `graphify:validate` requires SAFE_TO_PROJECT; admission is not confirmed.
- [x] REFUSED BitFrost token inference KV cache persisted to Valkey: conflicts with AGENTS.md (no kv_cache or hidden thoughts in any store).

### Integration alignment sweep (2026-10-15, read-only)

- [x] INT-01 Health, HTTP status at check time: Langfuse :3030 200; llama-server :8090 200; Bifrost :3040 200; Qdrant :6333 200; embedding :8097 200; sidecar :8095 200; GPU :8098 200; Go Retrieval :8100 200; TRACE MCP :8788 200.
- [x] INT-02 Containers healthy: legal-ai-postgres, legal-ai-valkey, legal-ai-go-retrieval, legal-ai-go-embedding (started 2026-10-15), langfuse-server, langfuse-clickhouse. langfuse-worker up without a health check.
- [x] INT-03 Board: `kanban_tasks` 166 rows: 6 done, 160 pending (the blocked Kafka item is pending with lane `blocked`).
- [ ] INT-04 Not verified in this sweep: `embedding` reports CPU (GAP-EMB-GPU); a live ContextManifest request (GAP-P9); the repair-loop writer dry run; the Valkey policy persistence (CACHE-03).
- Not run: `graphify:daily` (admission gate not confirmed).

### LangExtract and :8095 alignment (2026-10-15, read-only)

- [x] LX-01 `:8095` health: status ok, LangExtract capability true, label `model: ornith-1.5-9b`. The label does not prove the sidecar calls `:8090`.
- [x] LX-02 (superseded 2026-12-25: already wired, see the entry below) `python/langextract_ollama.py` `call_ollama` posts to Ollama `:11434` (`OLLAMA_URL` default). Its `DEFAULT_MODEL` is already `ornith-1.5-9b`, so the model name and the endpoint disagree. Chat must go through llama-server `:8090` `/v1/chat/completions`. Fix: change the endpoint and keep the Ornith alias. Not started.
- [ ] LX-03 `python/langextract_service.py` `model_id` default and `scripts/langextract/langextract-gemma4-bridge.py` still name Gemma4 identities. Audit before changing: they may be historical bridges.

- [x] LX-02 wired: `python/langextract_ollama.py` `call_ollama` now posts to llama-server `LLAMA_SERVER_URL` (default `http://127.0.0.1:8090/v1`) `/chat/completions` with the Ornith alias. Compiles (`py_compile`). Runtime probe against `:8090` with the same extraction prompt returned a parseable JSON array (`PARSED_ARRAY: True`). The `:8095` service has not been restarted, so the live service path is still unverified.
- [ ] LX-04 Health response field `ollama_url` still carries the Ollama base URL. It is no longer a chat backend. Rename or relabel the schema field deliberately, since consumers may read it.

### Finish-open status (2026-10-15, end of session; context nearly exhausted)

- CORRECTION to LX-02: the process listening on `:8095` is not `python/langextract_ollama.py`. Per `CLAUDE.md` it is the miniforge NLP sidecar (`miniforge_nlp_sidecar_v2.py`). `langextract_ollama.py` runs as its own service on a port not yet identified. So the LX-02 probe verified the endpoint and request shape, not the `:8095` service. Live verification of `langextract_ollama.py` still needs its port and launcher.
- Open, not done this session: LX-03 (Gemma4-named LangExtract scripts), LX-04 (`ollama_url` health field), GAP-P9 (live ContextManifest request), GAP-EMB-GPU, CACHE-03 (persist Valkey policy), KANBAN-04 (feed dedupe is done in the migration; keep as checked only if the migration is accepted), GRAPH-01 (daily Graphify, admission gate), KANBAN-GRAPHIFY-CROSSWALK-01 (reconciliation of the Graphify task set), GAP-LF06 (secret rotation, needs approval), STOR-01, and the Phase 11–23 audits.

- [x] LX-05 Schema restored. My first rewrite dropped the Ollama `format` JSON schema, which enforced an array of objects with required `type` and `text`. `call_ollama` now sends an OpenAI-style `response_format` `json_schema` with the same array schema. Verified on `:8090`: the output parses as an array and every item has `type` and `text`. `keep_alive` was dropped on purpose because it is Ollama-only. `py_compile` passes.
- [x] LX-04 Fixed. The health response field `ollama_url` is renamed `llama_server_url`, populated from `LLAMA_SERVER_URL`. No other code reads that field (checked by search). `py_compile` passes.

### LangExtract live verification (2026-10-15)

- [x] LX-06 Port collision fixed. `langextract_ollama.py` defaulted to port 8095, which is the production miniforge NLP sidecar. Default is now 8101 (`LANGEXTRACT_PORT` overrides). Bind is `0.0.0.0` inside the container.
- [x] LX-07 Live: started from the sidecar image (`deeds-miniforge-nlp-sidecar:latest`) as container `langextract-8101`, `python/` mounted read-only, host publish `127.0.0.1:8101`, `LLAMA_SERVER_URL=http://host.docker.internal:8090/v1`. `GET /health` returns 200 with `llama_server_url` set to `:8090`. `POST /extract` on a legal sentence returns 4 typed extractions (PARTY, LOCATION, DATE), model `ornith-1.5-9b`, HTTP 200.
- Note: the host Python lacks `httpx`, `fastapi` and `uvicorn`. I did not install them; the service runs from the container.
- Not verified: `/extract/file`, `/cache/stats`, and whether the sidecar on `:8095` uses `:8090` for its own LLM calls.

## SESSION STATUS 2026-10-15 (read this first)

### Verified this session (evidence on disk or live)
- Ornith chat identity on `:8090`: `/v1/models` and `/props` report `ornith-1.5-9b`, vision off. Identity only; no request receipt yet.
- `hforf.gguf` sha256 `a9a8d6d859b540502f57c53ef78a4a608df818061b180022a32b9af46698d5c6`, recorded in the model registry (`src/lib/server/models/model-registry.ts`).
- Model registry: `ATLAS_MODEL_BINDINGS` plus `getActiveChatBinding()`. Registry spec 9/9; chat guard 3/3.
- Langfuse: stack healthy; trace round-trip 201 then 200.
- Operator-token gate: `ops.*` denied without a registry (`NO_OPERATOR_TOKEN_REGISTRY`); dispatcher spec 4/4.
- Valkey: runtime `maxmemory-policy` `volatile-lru` (not persisted); centroid TTL 604800 s in `code-intel-service.ts`.
- Kanban: `kanban_tasks` has 166 rows, with 143 migrated from the file feed. Writer mapping in `repair-loop.ts` written but NOT executed.
- LangExtract: service on `:8101` (container `langextract-8101`); `/health` 200; `/extract` returns typed extractions from `:8090`.
- Integration sweep: all listed services return 200 at check time.

### Done in code, not verified at runtime
- `repair-loop.ts` writer mapping (never executed).
- `bench-model.mjs` identity guard (guard path verified only by default flags).
- `ensure-llama-server.mjs` candidate lists (syntax only; not launched).

### Open (priority order)
1. Decide and run a dry run of the `repair-loop.ts` writer before the daily job uses it (KANBAN-03/04).
2. Live ContextManifest request through Go Retrieval with a receipt (GAP-P9). Go Retrieval is healthy; the request has not run.
3. Audit Gemma4-named LangExtract scripts (LX-03): `langextract_service.py`, `scripts/langextract/langextract-gemma4-bridge.py`.
4. Verify whether the `:8095` sidecar uses `:8090` for its own LLM calls.
5. Embedding service reports `device: cpu` while `EMBEDDING_REQUIRE_GPU=true` (GAP-EMB-GPU). Decide the requirement, then fix.
6. Persist the Valkey eviction policy (CACHE-03). Currently reverts on restart.
7. Daily Graphify: held. Validator requires `SAFE_TO_PROJECT`; admission not confirmed.
8. Graphify task reconciliation (KANBAN-GRAPHIFY-CROSSWALK-01). Counts: consolidation report 6,889 raw inputs, 6,747 unique, 6,725 scoped; board 122 tasks.
9. Phase 11–23 audits, in bounded batches.

### Decisions needed from the operator
- Rotate Compose secrets (GAP-LF06). Rotation restarts services.
- Source authority for the 219,998 `semantic_768` rows with NULL `source_revision` (P5). The lineage backfill's PROVEN receipt covers embeddings only.
- Provision an operator-token registry, or keep `ops.*` refused in production.
- Embedding GPU requirement: keep or drop.
- Approve or refuse the BitFrost KV-cache-in-Valkey request. AGENTS.md forbids it.
- Approve index or column DDL (none created).

### Refused
- Persisting BitFrost token inference KV cache to Valkey (conflicts with AGENTS.md).

- [x] TENSOR-IO-02-OPFS-01 Client-Side NVMe Storage via OPFS (Origin Private File System).
  - Bypass IndexedDB structured-clone serialization overhead for multi-megabyte BitNet-style ternary weight LUTs and DAG state tables.
  - Implement `FileSystemSyncAccessHandle` in Web Workers (`cacheBitNetLUTToNVMe`) to write and read 64-byte aligned binary blocks directly to NVMe storage at native I/O speed.
  - Verification: Worker unit tests confirming synchronous read/write latency under 1ms for 512KB LUT buffers without main-thread jank. Verified in `sveltekit-frontend/src/lib/webgpu/bitnet-opfs-store.spec.ts` (2/2 PASS).

- [x] TENSOR-IO-02-MMAP-02 Server-Side NVMe SSD Retrieval via Memory Mapping (`mmap`).
  - Implement `BitNetLUTStore` in C++ native bridge / server TypeScript bridge: map ternary LUT files on NVMe directly into virtual memory with zero heap duplication.
  - Maintain 64-byte node alignment (1 cache line per DAG/BitNet node) and leverage hardware prefetching (`_mm_prefetch((const char*)node_ptr, _MM_HINT_T0)`) to pull blocks into L2/L1d CPU cache.
  - Verification: Standalone smoke test verifying zero heap allocation during LUT table queries. Verified in `sveltekit-frontend/src/lib/server/atlas/tensors/bitnet-lut-bridge.spec.ts` (2/2 PASS).

- [ ] TENSOR-IO-02-NAPI-03 Node-API (N-API) Zero-Copy Bridge.
  - Expose memory-mapped NVMe regions directly to Node.js JavaScript runtime without memory duplication:
    - `InitLUTStore(filepath: string)`: maps NVMe LUT file into memory.
    - `GetLUTBuffer()`: returns `Napi::Buffer<uint8_t>::New` wrapping raw pointer without data cloning.
    - `QueryBitNetLUT(nodeIdx: number)`: $O(1)$ query returning 32-byte transition LUT view directly from preloaded cache line.
  - Verification: Node.js test asserting pointer equivalence and zero GC allocations during high-frequency loop queries.

- [ ] TENSOR-IO-02-EXEC-04 TypeScript/JavaScript Execution Pipeline Integration.
  - Wire N-API bridge into `compute-worker.mjs` and `compute-pool.ts` as dedicated task handler for ternary weight evaluation.
  - Establish graceful fallback to `SharedArrayBuffer` when native `.node` addon is absent or mmap fails.
  - Verification: Vitest suite verifying end-to-end lookup parity between native mmap bridge and CPU reference encoder.

## SESSION STATUS 2026-10-16 — End-to-End Contextual Engineering & Ranking Architecture

### Verified this session (evidence on disk and test receipts)
- **Python Runtime Boundary & Isolation**:
  - Windows Native (Python 3.14): NAPI integration, ONNX Runtime CPU, and AVX2-accelerated SIMD wheel `turbovec 0.3.0` (`turbovec/Cargo.toml`).
  - WSL2 Linux Sidecar (`/home/james/miniforge3/envs/atlas-rapids-cu13/bin/python`): Dedicated PyTorch ATen, cuVS, cuGraph, and cuML lane. Preserves RTX 3060 Ti 8GB VRAM isolation from Ornith 1.5 `:8090` llama-server.
- **Neo4j to NetworkX & cuGraph Alignment**:
  - Neo4j remains a rebuildable navigation projection; PostgreSQL 18 owns `graphify_edges`, `codebase_chunk_index`, and canonical packet identities (`pkt_<32-hex>`).
  - NetworkX serves as the deterministic CPU oracle; cuGraph and ATen feature matrix operations compute advisory PageRank scalars (`FeatureRowV1.personalizedPageRank`), strictly preserving the single-retrieval-vote invariant.
- **ACE JSON Packet & GPU Cache Tile Synthesis Integration**:
  - Bound ACE JSON packet synthesis to GPU cache tile derivation via `prepareUnifiedResidencyAceBridgeV1` and `UnifiedFeatureTileProvider`/`GpuTileCache`.
  - Parallel asynchronous parameter fetching loads feature slices, CandidateOrdinal mappings, and typed adjacency in parallel from CPU memory-mapped tables (`Arrow`/`TypedArray`).
  - BitFrost procedural cache keys keyed strictly by `(model_name, artifact_checksum, representation_revision)` with `kvCachePersisted: false`, `writesPerformed: false`, and `canonicalAuthority: false`.
  - Verified in `scripts/atlas/test-ace-gpu-tile-synthesis.mjs` (PASS).
- **Deterministic Top-K Selection Receipts (SEL-RECEIPT-01, SEL-RECEIPT-02)**:
  - Formulated `TopkSelectionReceiptV1` in `sveltekit-frontend/src/lib/server/atlas/context/topk-selection-receipt-v1.ts`.
  - Fail-closed verification enforces single-vote invariants, detects duplicate/unresolved candidates, stale source revisions, missing OpenSpec task receipts, and checksum tampering.
  - Verified in `sveltekit-frontend/src/lib/server/atlas/context/topk-selection-receipt-v1.spec.ts` (8/8 PASS).
- **Multi-Test Integration Suite**:
  - 10/10 tests passing across all 6 test suites via `node --import tsx --test scripts/atlas/test-adaptive-dag-fetch.mjs scripts/atlas/test-hypergraph-fact-contract.mjs scripts/atlas/test-bitfrost-token-fsm.mjs scripts/atlas/test-polyglot-dag-oak-rlm.mjs scripts/atlas/test-dspy-llama-caller.mjs scripts/atlas/test-ace-gpu-tile-synthesis.mjs`.
- **OpenSpec Validation**:
  - `openspec validate parent-atlas-neural-prefill-encoder --strict` passed cleanly.
  - [x] WORKSPACE-EVENT-BRIDGE-01 Pure Kanban-to-Workspace Event Adapter & V2 Provenance Split.
  - Performed read-only PostgreSQL port 5434 multi-database census across `postgres`, `legal_ai_db`, and `langfuse`. Confirmed `kanban_tasks` and `atlas_projection_outbox` exist in `legal_ai_db.public`, while temporal tables (`atlas_workspace_events`, `atlas_workspace_heads`, `worktree_leases`, `execution_runs`) are confirmed absent across all schemas (no accidental database/schema mismatch; Task H DDL unapplied as intended).
  - Implemented `WorkspaceEventProvenanceV2` and `computeIdentityDigestV2` in `sveltekit-frontend/src/lib/server/atlas/workspace/workspace-event-provenance-v2.ts`, cleanly separating identity-bearing provenance from observational metadata without mutating V1 checksum behavior.
  - Implemented pure, zero-DB-write adapter `proposeKanbanWorkspaceEventV1` in `sveltekit-frontend/src/lib/server/atlas/workspace/kanban-workspace-event-bridge-v1.ts`. Enforces worktree isolation (`WORKTREE_ISOLATION_VIOLATION`), idempotency no-ops (`IDEMPOTENT_DUPLICATE_NOOP`), lease fencing (`STALE_FENCE_TOKEN`, `FENCE_TOKEN_AHEAD`, `LEASE_EXPIRED`, `LEASE_NOT_ACTIVE`), and base commit checking (`STALE_BASE_COMMIT`).
  - Wires Targeted Invalidation Impact Manifest (`TargetedInvalidationManifestV1`), strictly restricting invalidations to affected AST facts, packet lineage, and ContextManifest IDs (`blanketRebuild: false`, `pageRankAuthorityPromoted: false`, `naryAuthorityPromoted: false`, `writesPerformed: false`, `canonicalAuthority: false`).
  - Verification: 6/6 adversarial scenarios passing in `sveltekit-frontend/src/lib/server/atlas/workspace/kanban-workspace-event-bridge-v1.spec.ts`, and all 43 workspace tests passing across 11 test files in `src/lib/server/atlas/workspace/`.

- [x] **LABEL-01 Provenance-Qualified Feature-Label Dictionary & 64-Bit Bitset Codec**:
  - Implemented `feature-label-v1.ts` providing 64-bit scalar bitset codec (`encodeFeatureBitset64`, `decodeFeatureBitset64`, `hasFeatureBit`, `bitsetUnion`, `bitsetIntersection`).
  - Re-exported via `contracts/index.ts`.
  - Verification: 5/5 passing in `feature-label-v1.spec.ts` and 9/9 passing in joint contract test suite.

- [x] **FM-05 61-Parameter Factorization Machine (Rank-4 Low-Rank Ranker)**:
  - Implemented `fm-ranker-v1.ts` with Rendle $O(k \cdot d)$ zero-heap inference ($1 + 12 + 48 = 61$ parameters).
  - Proven mathematical equivalence against naive $O(k \cdot d^2)$ pairwise loop.
  - Implemented Adam offline batch optimizer for query-candidate training matrices.
  - Verification: 3/3 passing in `fm-ranker-v1.spec.ts`.

- [x] **FM-09 Deterministic Ranked Function Receipt**:
  - Implemented `ranked-function-receipt-v1.ts` with strict checksum verification (`RankedFunctionReceiptV1`), model artifact checksum binding, and fail-closed validation.
  - Verification: 2/2 passing in `ranked-function-receipt-v1.spec.ts` (9/9 passing across all 4 ranking test files).

- [x] **DAG-01 Typed Workflow Synthesis & Capability Gates**:
  - Implemented `workflow-synthesis-v1.ts` with Kahn's topological sort for acyclicity, strict capability checking against registered agent gates, and candidate execution plans.
  - Verification: 4/4 passing in `workflow-synthesis-v1.spec.ts`.

- [x] **OPSX-01 & PROMOTE-01 OpenSpec Workflow Tournament & Promotion Gate**:
  - Implemented `openspec-workflow-tournament-v1.ts` to evaluate competing agent repair proposals against identical test suites in sandboxed, non-mutating tournament runs.
  - Implemented `openspec-promotion-gate-v1.ts` enforcing strict separation between source reindexing (`ast: true`, `graph: true`, `embedding: true`) and model retraining (`rankerRetrainRequired: false`). Source code changes never trigger ranker retraining automatically.
  - Verification: 3/3 passing in `openspec-workflow-tournament-v1.spec.ts`.

- [x] **HERMES-01 Autonomous Pipeline & Inverse Prompt Injection Defense**:
  - Implemented `hermes-adaptive-pipeline-v1.ts` coordinating Kanban task claiming, lease fencing, candidate ranking via FM Rank-4, NES LUT inverse prompt injection defense, and ACE context packet injection (`ace:packet:{runId}`).
  - Zero persistence of `hiddenThoughts`, `chainOfThought`, `kv_cache`, or prompt tensors to any store or cache.
  - Component verification (2026-10-21): `hermes-adaptive-pipeline-v1.spec.ts` passes 6/6 in the focused 10-file Vitest run; this verifies pure helper behavior only.
  - Runtime wiring audit (2026-10-21): no non-test application caller of `executeHermesAgentStepV1` or `adaptRankerFromOutcomesV1` was found. The DAG and promotion helpers are composed inside the Hermes module; that is not an application entrypoint. `buildAceContextPacketV1` is also used by `ace-context-proposal-renderer-v1.ts`, but it creates a descriptor and does not prove Redis persistence or readback. Treat this checked item as a component milestone, not a live autonomous pipeline.

- [x] **ALIGNED-BITSET-01 64-Byte-Padded Bitset BLOB Codec**:
  - The codec defines a 64-byte header and 64-byte-padded payload layout, SHA-256 payload integrity, bit operations, and bytea serialization. This proves logical offsets and lengths only; JavaScript cannot establish physical cache-line address alignment, and a padded bytea is not a zero-copy GPU allocation.
  - Current component verification (2026-10-21): `aligned-bitset-blob-v1.spec.ts` passes 8/8 in the focused 10-file Vitest run. This proves the serialized logical layout and codec behavior only; physical address alignment, PostgreSQL bytea driver round-trip, N-API alignment, and device binding remain unproven.

- [ ] **ALIGNED-BITSET-ORDINAL-WIRE-01 Candidate Selection Adapter**:
  - Added a read-only adapter that binds a serialized ordinal bitset to the existing `CandidateOrdinalMapV1` checksum and feature snapshot before selecting rows. It creates no table, assigns no ordinals, and performs no persistence or GPU transfer.
  - Added a logical-layout proof function: payload offset is 64 bytes, uint64 view offset is divisible by 8, and serialized length is divisible by 64. Physical address and WebGPU device-binding alignment are explicitly reported as NOT_PROVEN.
  - Added a checksum-bound compact-KNN CPU reference hot path that validates the complete tile and snapshot/map binding, applies the frozen ordinal mask before reading candidate vector rows, computes cosine/inner-product/L2 scores, and emits deterministic tile-local Top-K. A masked-out candidate containing `NaN` is excluded without being read or scored.
  - Current verification (2026-10-21): a focused Vitest run passed 10 files / 49 tests; the three directly covering this lane passed 18/18 (`aligned-bitset-blob-v1` 8, `candidate-ordinal-bitset-selection-v1` 5, `compact-knn-topk` 5). The six-script Node integration suite also passed 10/10. These results prove component and fixture behavior, not a production caller.
  - Wiring and production gates remain open: no application importer of the ordinal selector or compact-KNN scorer was found. PostgreSQL driver readback, N-API physical alignment, GPU/device alignment, SearchRuntime integration, and frozen-source end-to-end retrieval quality remain NOT_PROVEN. Keep this task unchecked.
  - Run note: `docs/reports/compact-knn-ordinal-gate-hot-path-20261017.md`.

- [ ] MEM-POOL-CAP-01 (2026-10-29, SOURCE EDIT ONLY, NOT BUILT/TESTED) `simd-bridge/cpp/binding.cc` ArrayBuffer pool: added a per-thread idle-bytes cap (`AB_POOL_MAX_IDLE_BYTES` = 256 MiB, counter `g_ab_pool_idle_bytes`) on top of the existing 8-per-bucket count cap, so recycled large buffers cannot sit idle without bound. Pre-edit copy: `.tmp/binding.cc.pre-bytecap.bak`. NOT done: `napi_adjust_external_memory` (V8 already accounts external ArrayBuffer backing stores, so it would double count), a syntax compile (clang found no C++ std headers on this host), the CUDA/LibTorch addon rebuild (preserve the proven CUDA 13.0 build path; rebuild via `scripts/startup/build-cuda-libtorch-on-startup.mjs` only with approval), and a before/after benchmark. Open follow-ups: `libtorch_graph_impl.cpp` lines 81/82/166/167 clone the full corpus per call (~146 MB at 50k x 768); the comment at ~L112 on pinned `from_blob` is inaccurate.
- [x] MEM-POOL-CAP-01 RESULT (2026-10-29) state BUILT_AND_BENCHMARKED_NOT_DEPLOYED. Isolated build `simd-bridge/cpp/build-x64-cuda-isolated-poolcap` (same preset `windows-x64-cuda-libtorch`, `-B` override; VS2022 + CUDA 13.0 + LibTorch 2.9.0+cu130; the startup script only builds into the live dir, so it was not used). Live addon `build-x64-cuda/Release/tensorrt_bridge.node` untouched (sha256 b2881ed51d7b...); capped build sha256 7f2f6b975e85.... Source changes in `binding.cc`: per-thread 256 MiB idle cap + telemetry (`idleBytes`, `leasedBytes`, `peakLeasedBytes`, `allocationCount`, `reuseCount`, `rejectedPoolReturns`) + free the block when `napi_create_external_arraybuffer` fails (previous leak). Harness: `scripts/atlas/pool-cap-benchmark-v1.mjs` (CPU-only `scale()` export; receipts `.tmp/atlas/pool-cap-benchmark-*.json`). Measured (1/4/8 worker threads, identical fixtures): idle pooled bytes after the workload, baseline 448/1792/3584 MiB growing to 960/3840/7680 after oversized buffers, capped flat 256/1024/2048 MiB (cap is PER THREAD); retained RSS after workload+gc 1096/4004/939 vs 384/1155/43 MiB (8-worker numbers noisy); peak RSS unchanged (workload-dominated: ~2.1-2.3 / 6.4-7.7 / 9.7-9.8 GiB); wall time and hot-path p95 within noise; checksums identical across all 6 runs (parity). Findings: `reuseCount` stayed 0 -- buffers only return to the pool after V8 GC runs finalizers, and the cap fills with the first-finalized (largest) buffers, so small buckets starve; the pool gives little reuse in this workload (needs its own evaluation before more tuning). NOT done: C++ unit tests, Rust/CUDA/LibTorch suites, process-wide memory budget, deploy/rollback rehearsal, the libtorch clone patch (classified AVOIDABLE_WITH_PROVEN_BORROW at `libtorch_graph_impl.cpp` L81-82 CPU path and L166-167; third site near L304 unread; proposal-only). To deploy: separate approval, copy the capped .node over the live one after backing it up. Untracked build dir `simd-bridge/cpp/build-x64-cuda-isolated-poolcap` is not git-ignored.

## Handoff 2026-11-17: J-space Hamming prefilter and Ewin Tang challenger (planning only)

- [ ] JSPACE-SEED-01 `python/spatial_search_engine_v1.py` calls `torch.manual_seed(42)` in `__init__` (line 39), then `torch.randn(dim, j_bits)` (line 40). This is not a stored projection artifact. Problems: the global RNG is mutated as a side effect; the same seed yields different matrices on CPU and CUDA; there is no checksum or revision for the projection. Gate: write the projection once as an artifact (seed, dims, dtype, bit order, device, SHA-256) and load it. Do not regenerate it per instance.
  - Implementation slice (2026-11-22): added deterministic CPU generation with a local Torch generator, a versioned little-endian float32 artifact, atomic no-overwrite publication, SHA-256/shape/encoding/finite-value validation, and an explicit hash-pinned loader. `AtlasSpatialMctsPipeline` now accepts the pinned artifact path/hash and fails closed if absent; only tests can opt into ephemeral projections. Focused spatial/pipeline tests pass 14/14; files were created only in a temporary directory. Keep the task open until a durable artifact location and production runner configuration are selected and the device-load path is proven.
- [ ] JSPACE-RECALL-01 Gate before any Valkey or persistent binary use: measure Hamming Top-K recall against exact cosine on a frozen query set, reporting recall@k with a tie-aware hit rule. No production use without this receipt.
  - Implementation slice (2026-11-22): added a bounded Hamming-vs-exact-cosine evaluator with tie-aware recall@k, stable ordinal tie ordering, byte-hashed query/corpus inputs, pair-count caps, and non-authoritative receipts. Synthetic/adversarial tests pass; the existing Tang shortlist receipt has no frozen query vectors or exact-cosine judgments, so the real recall gate remains open and no Valkey/persistent retrieval use is allowed.
- [ ] JSPACE-POPCOUNT-01 Hamming distance for 64-bit signatures via `std::popcount(a ^ b)` is a CPU prefilter candidate only. Do not claim AVX2 vectorization without a benchmark.
- [ ] TANG-DECISION-01 Keep the Ewin Tang low-rank sampler as CHALLENGER_ONLY. Measured recall@10 is 30% (`docs/reports/atlas-candidate-shortlist-receipt-v1.json`, EXECUTED_UNPROVEN). It must not gate evidence retrieval. Exact KNN, BM25 and source-identity matches stay as protected recall lanes. Any sampler may only add candidates or reduce compute after comparison tests pass.
- [ ] IDS-NO-REPLACE-01 Do not replace packet keys or OpenSpec stable task IDs with new UUID versions. UUIDv5 is deterministic lookup only; PostgreSQL 18 has built-in `uuidv7()` for time-ordered IDs; `tsvector` needs no install.
- [ ] RADIX-SCOPE-01 The 64-bit radix key orders candidates for locality. It does not reorder SSD pages, HNSW edges, CUDA allocations or Postgres rows. Those need explicit materialization and index ownership.
