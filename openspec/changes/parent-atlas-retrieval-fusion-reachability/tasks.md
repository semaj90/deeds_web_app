# OpenSpec: Parent Atlas Retrieval Fusion Reachability Tasks

## RF5/RF6 follow-up — memory/agent owner reconciliation (2026-09-05)

Current-tree code trace, not a live endpoint replay:
`/api/search/rrf` imports `rrf-integration.ts::multiLaneRetrievalWithRRF`;
that function sends `qdrant_vector` and `turbovec_ann` as separate names
to `rrf-combiner.ts::combineViaRRF`. Its map deduplicates by supplied name,
not logical lane. Thus the same admitted candidate can get two semantic votes.
The September 1 repeated-same-name proof remains valid but does NOT prove
cross-executor semantic deduplication. Classification: REAL_CURRENT_FINDING,
SOURCE_TRACED; deployed traffic/replay not executed in this pass.

`/api/retrieval/rrf` separately calls `rrf-fusion.ts::fuseRetrievalLanes`
on caller-supplied lists. It does not call the Go facade. The facade conditionally
calls `executeMultiVectorRetrieval` in `multi-vector-orchestrator.ts`, which
calls `rrf-multi-vector.ts::fuseLanesViaRrf` for content/summary/title/keywords.
These are separate paths, not one proven nested call chain. The route checks
`locals.user`; this is authentication, not proof of an admin-role gate.

- [x] RF6-EXECUTOR-LANE-TRACE-01 record the above current call sites and retain; evidence receipt: `.tmp/review/rf6-executor-lane-owner-current-source-v1.json` (11/11 current-source checks).
  SearchRuntime as the production spine; do not elevate combineViaRRF.
- [x] RF6-EXECUTOR-LANE-OWNER-01 extend the existing owner matrix with explicit; evidence receipt: `.tmp/review/rf6-executor-lane-owner-current-source-v1.json` (11/11 current-source checks).
  delegate/retain decisions for these paths and define logical dense lane vs executor
  metadata (qdrant/turbovec/cuvs/cagra); supersede only conflicting matrix decisions.
  **PROVEN 2026-09-05 by current-source trace**:
  `scripts/atlas/prove-rf6-executor-lane-owner-v1.mjs` passed 11/11 checks and wrote
  `docs/reports/rf6-executor-lane-owner-v1.json`. SearchRuntime is the logical-lane
  normalization/fusion owner. `rrf-integration.ts::combineViaRRF` and `rrf-fuse.ts`
  are assigned `DELEGATE_TO_CANONICAL`, but runtime delegation remains open;
  `/api/retrieval/rrf` remains an evaluation-only independent route;
  `multi-vector-orchestrator.ts::fuseLanesViaRrf` remains a separate path pending its
  envelope/replay. Executor labels are evidence, never additional dense votes. No
  runtime, datastore, cache, model, or endpoint writes occurred.
- [x] RF6-SEMANTIC-VOTE-01 after that decision, implement one semantic vote per; current regression receipt: `.tmp/review/rf6-current-searchruntime-fusion-tests-v1.json` (49/49 fixture tests; no live executor claim).
  revision-qualified candidate, preserve executor evidence, and prove duplicate
  hits/rank ties plus distinct canonical chunks using focused regressions.
  **PROVEN 2026-09-05** by `scripts/atlas/prove-rf6-semantic-vote-v1.mjs`:
  `RF6_SEMANTIC_VOTE_PROVEN`, 9/9 source-contract checks and the focused
  SearchRuntime/RF6 replay suite passed 27/27. SearchRuntime now uses a
  revision-qualified dense identity when both source/workspace revisions exist,
  retains `executorIds` in `laneEvidence`, and gives each logical lane group one
  RRF contribution regardless of Qdrant/TurboVec executor count. Distinct hydrated
  chunks and source revisions remain separate; equal-score executor ties replay
  deterministically. No datastore, cache, model, or endpoint writes occurred.
- [~] RF6-SEMANTIC-REPLAY-01 attempted bounded read-only production-spine replay; partial, not proven. Receipt: `docs/reports/rf6-semantic-live-readonly-replay-v1.json` (`RF6_SEMANTIC_REPLAY_NOT_PROVEN`, Qdrant=1, TurboVec=0).
  Acceptance requires both semantic executors; promotion, exposure, ledger, cache,
  and model writes are out of scope.
  The retained report is authoritative for this attempt: `bothSemanticExecutorsReturned=false`.
  An older prose sentence in this ledger said TurboVec=7; it conflicts with the
  receipt's TurboVec=0 and is not accepted as evidence. The replay bypassed
  `/api/search/rrf` because that route writes analytics. The report records the
  read-only mode, no datastore/cache/model writes, and one logical vote for the
  single semantic result; that does not satisfy the two-executor gate. The current
  fixture regressions are separately recorded in
  `.tmp/review/rf6-current-searchruntime-fusion-tests-v1.json` (49/49).

  A seeded Qdrant timeout was corrected to fall through to the unfiltered
  canonical `semantic_768` query instead of suppressing the entire dense lane.

  **Runtime diagnosis 2026-09-06:** the TurboVec gRPC health probe itself is
  reachable, but reports `indexed=0` and `dim=64`. The current semantic replay
  requires a populated 768-dimensional EmbeddingGemma executor. The existing
  read-only loader defaults to the unavailable `codebase_chunks_encoded64`
  collection and its contract is explicitly 64-dimensional, so it must not be
  redirected to the 768 collection without a separate representation/index
  owner decision. RF6 remains blocked on upstream TurboVec 768 index readiness;
  no loader apply or projection write was run.

  **768 build preflight 2026-09-06:** `npx tsx scripts/atlas/build-turbovec-768-4bit.mts
  --dry-run --limit=100` read 100 valid 768-dimensional points from
  `codebase_chunks_768`, but reported `candidateOrdinalCoverage=0/100` and
  `candidateOrdinalBridgeStatus=MISSING`. The build is therefore correctly
  blocked before sidecar upload. The next owner is the revision-qualified
  CandidateOrdinal/Qdrant projection bridge, not the RF6 combiner.

No endpoint invocation, datastore projection, or RF7 closure is authorized by this addendum.
The bounded SearchRuntime fusion correction above is the explicitly scoped RF6 runtime change.

### RF6-EXECUTOR-LANE-OWNER-01 decision record

| Consumer | Decision | Current boundary |
|---|---|---|
| `SearchRuntime::fuseSearchRuntimeCandidates` | `CANONICAL_OWNER` | Normalizes candidates into logical lanes (`dense`, `lexical`, `exact`, `ast`, `schema`, `rg`, `bm42`) and retains lane evidence. |
| `rrf-integration.ts::combineViaRRF` via `/api/search/rrf` | `DELEGATE_TO_CANONICAL` | Current source still passes `qdrant_vector` and `turbovec_ann` as separate executor labels; bounded SearchRuntime semantic-vote proof is complete, but runtime delegation remains open. |
| `rrf-fusion.ts::fuseRetrievalLanes` via `/api/retrieval/rrf` | `RETAIN_INDEPENDENT_EVALUATION_ONLY` | Thin caller-supplied envelope has no revision-qualified canonical identity; no production fusion promotion. |
| `multi-vector-orchestrator.ts::fuseLanesViaRrf` | `DELEGATE_TO_CANONICAL_AFTER_ENVELOPE` | Separate Go-facade path; its content/summary/title/keywords lanes require an explicit replay before migration. |
| `unified-orchestrator.ts::combineRRFLanes` | `RETAIN_PENDING_OWNER_REPLAY` | Existing same-lane arithmetic proof does not establish cross-lane canonical identity. |
| `rrf-fuse.ts` | `DELEGATE_TO_CANONICAL` | Existing replay confirmed duplicate-lane and chunk-identity divergence; no migration in this gate. |

`qdrant`, `turbovec`, `cuvs`, and `cagra` are executor identities under the logical
`dense` lane. They may be retained in `laneEvidence`/provenance but MUST contribute at
most one semantic vote per revision-qualified candidate. This decision supersedes only
conflicting future interpretation of the earlier five-owner matrix; it does not claim
that runtime delegation or RF6 semantic replay is complete.

### Qdrant executor boundary audit — 2026-09-06

The canonical `SearchRuntime` retrieval path previously called
`retrieve-candidates.ts::retrieveQdrant`, which invoked `QdrantManager.hybridSearch`.
That allowed Qdrant's dense+sparse Universal Query fusion to run before the separate
BM42 sparse adapter and before `SearchRuntime::fuseSearchRuntimeCandidates`, creating
an implicit second fusion boundary. The canonical adapter now calls Qdrant's named
vector `denseSearch` for the raw `semantic_768`/`content` lane; BM42 remains a separate
raw lane, and SearchRuntime remains the only production RRF owner. Qdrant prefetch,
named-vector selection, and server-side fusion remain available to explicitly scoped
evaluation or non-canonical collection paths, but are not admitted as canonical
cross-lane fusion here.

The audit also found remaining non-canonical Qdrant-fusion callers:
`vector/agentic-search.ts::AgenticSearchService.search` is still used by
`/api/search` for the legal-canon/agentic path, and `vector/hypergraph-service.ts`
has legacy `hybridSearch` calls. These paths are not evidence that the canonical
SearchRuntime adapter should re-enable Qdrant fusion. They remain follow-up owner
reconciliation items; no production promotion or silent migration was performed
for them in this bounded fix.

Focused retrieval regression and strict OpenSpec validation are required evidence for
this boundary; no Qdrant data or projection writes are part of the change.

### RF6-SEMANTIC-VOTE-PRECONDITIONS-01 — 2026-09-05

- [x] Current-source precondition audit: fail-closed status now requires all checks; current receipt `.tmp/review/rf6-semantic-vote-preconditions-current-source-v3.json` passes 15/15 checks. Status reducer regression: `scripts/atlas/lib/rf6-preconditions-status-v1.test.mjs` (2/2); no runtime proof.
  `scripts/atlas/prove-rf6-semantic-vote-preconditions-v1.mjs`.
  The proof now records the additive HTTP and canonical split-gRPC source path.
  The proof remains a source-contract precondition, not a live promotion claim;
  complete cross-executor qualification still requires the live gRPC replay.
  Report:
  `docs/reports/rf6-semantic-vote-preconditions-v1.json`.
- [x] `TURBOVEC-CANONICAL-ENVELOPE-HTTP-01` — additive HTTP identity propagation; evidence receipts: `.tmp/review/rf6-semantic-vote-preconditions-current-source-v3.json` and `.tmp/review/turbovec-prefilter-current-test-v1.json` (15 source checks, 1 adapter test; no live endpoint claim).
  `scripts/atlas/prove-turbovec-ann-grpc.mjs` carries Qdrant identity/revision payload
  fields into `/build`, the live owner `sveltekit-frontend/scripts/turbovec-sidecar.py`
  retains them by stable index position and returns them as optional `identity`, and
  the TypeScript adapter passes
  them through to RRF metadata. Backend-local IDs remain provenance only. Python and
  Node syntax checks plus the focused SearchRuntime fusion regression passed; the
  canonical `turbovec.proto` now carries the optional `CandidateIdentity` envelope,
  while `turbovec_cuda.proto` remains compatibility-only.
- [x] `TURBOVEC-CANONICAL-ENVELOPE-GRPC-01` — implementation wiring evidence receipt: `.tmp/review/rf6-semantic-vote-preconditions-current-source-v3.json` (15/15 source checks); live-proven status remains open.
  `TurboVecService` now owns ANN health/search,
  `GpuBridgeService` owns tensor methods, and the bridge keeps the deprecated
  `TurboVecCudaService` registered for compatibility. The canonical ANN response
  carries optional identity/revision metadata from the Python sidecar. Static source
  proof passes; an isolated alternate-port bridge health smoke passed, while the
  refreshed `:50062` process now answers `TurboVecService/Health` and returns ANN
  candidates. The strict live replay still fails closed because the current Qdrant
  projection provides packet/source/content metadata but no `sourceRevision` or
  `workspaceRevision` on returned candidates (`grpc_identity_preserved=false`).
  This is now a revision-propagation/projection admission gap, not a gRPC service
  registration gap.
- [x] `TURBOVEC-CANONICAL-ENVELOPE-01` adapt the existing TurboVec retrieval response
  or add an upstream read-only identity join that returns revision-qualified candidate
  metadata. Preserve backend-local IDs as executor provenance. Prove exact source/
  packet identity, sourceRevision, workspaceRevision, namespace, and candidate checksum
  as the envelope precondition for the RF6 semantic-vote/replay gates. The current
  bounded live replay uses an exact read-only join because the active Qdrant projection
  still omits workspace revision. This is an upstream envelope task, not a new fusion
  owner. **Current replay evidence (2026-09-05):** the canonical-only v2 replay at
  `docs/reports/turbovec-ann-grpc-proof-v2-replay.json`
  reports 50 usable v2 768d points, 9 returned gRPC candidates, healthy `TurboVecService`,
  `grpc_canonical_only=true`, and `grpc_identity_preserved=true`. The bridge performs
  an exact read-only `(source_ref, code_source_revision) -> workspace_revision` join
  against `graphify_files`, drops the one candidate without a unique join, and emits a
  stable identity-set checksum. The Python owner now defaults to
  `codebase_chunks_768_v2`. Raw projection qualification remains diagnostic
  (`qdrant_identity_qualified=false`) because the source payload omits workspace
  revision; the allowed upstream join supplies it without mutation. The legacy
  `codebase_chunks_768` collection remains non-canonical and is not repaired. This
  closes the bounded envelope gate and supplies the precondition used by the focused
  RF6 semantic-vote proof; it does not authorize broad Qdrant repair, semantic
  promotion, or the still-open live production replay.

## RF1 - Reachability trace (complete, 2026-08-08)

- [x] Trace `/api/retrieval/search-unified` end to end: `search-unified/+server.ts` ->
      `runSemanticSearchWorkflow` -> `createAtlasSearchAdapter` -> `SearchRuntime.search` ->
      `retrieveCandidates` -> `retrieve-candidates.ts::retrieveAllCandidates` (6 lanes) ->
      `SearchRuntime.fuseCandidates` (private, inline) -> score -> hydrate -> rerank -> post-process.
- [x] Confirm `search-runtime.ts` imports none of `rrf-combiner.ts`/`rrf-integration.ts`/
      `rrf-fusion.ts`/`search-lanes.ts` — the canonical spine has its own 8th independent fusion.
- [x] Confirm live lane executor: `retrieve-candidates.ts::retrieveAllCandidates`. exact/FTS/
      dense confirmed working; trigram lane is ILIKE-fallback-only (not `pg_trgm` similarity,
      mislabeled in its own comment); BM42 sparse lane wired but targets `codebase_chunks_384_hybrid`,
      confirmed 0 points live, so it runs and returns nothing; no distinct topology lane found.
- [x] Confirm `SearchLaneRegistry` (`search-lanes.ts`) is NOT authoritative on the canonical
      spine — live only via `service.ts` (2 routes).
- [x] Confirm live-but-non-canonical: `rrf-integration.ts::multiLaneRetrievalWithRRF` via
      `/api/search/rrf`; `rrf-fusion.ts::fuseRetrievalLanes` via `/api/retrieval/rrf`.
- [x] `CANONICAL_PRODUCTION_SPINE: SearchRuntime path` — established, re-confirmed twice across
      independent passes, do not re-litigate without new contradicting evidence.
- [x] `LIVE_SEARCH_FILTER: SearchMetadataFilterSchema` (search-contract.ts) on the canonical
      spine. `LIVE_LANE_SELECTOR: NONE` — all 6 `retrieveAllCandidates` lanes always run
      unconditionally, gated only by an `includeVectorLanes` boolean for 2 of them.
- [x] `rrf-integration.ts`'s `normalizeCanonicalIdentity` fix classified `NON_LIVE_FIX` relative
      to the canonical spine specifically — it is live, just on `/api/search/rrf`, not
      `/api/retrieval/search-unified`. Do not revert it; it is a proven reference implementation.
- [x] `CANONICAL_IDENTITY_ON_LIVE_PATH: DEGRADED` — quoted evidence: `retrieve-candidates.ts`
      already collapses `packetKey`/`symbolVersionId`/`id` to the raw Qdrant point ID when
      canonical payload fields are absent, with no field recording that this happened.
- [x] Validation commands (already run, evidence in `proposal.md`):
      `rg -n "multiLaneRetrievalWithRRF|SearchLaneRegistry|combineViaRRF" src/lib/server/retrieval/search-runtime.ts`
      (zero hits, confirmed)
      `curl -s http://127.0.0.1:6333/collections/codebase_chunks_384_hybrid` (0 points, confirmed)

## RF2 - RRF implementation classification (complete, 2026-08-08)

- [x] Classify `rrf-combiner.ts`, `rrf-fusion.ts`, `compute-rrf-score.ts`, `feature-envelope.ts`,
      `gpu-reranker.ts`, `rrf-combiner-utils.ts`, `rrf-fuse.ts` by role (FUSION_OWNER /
      RRF_SCORE_PRIMITIVE / FEATURE_COMPUTATION / RERANK_FEATURE) and reachability.
- [x] `FULL_FUSION_OWNER_COUNT: >= 6` confirmed (`SearchRuntime.fuseCandidates`, `combineViaRRF`,
      `fuseRetrievalLanes`, `reciprocalRankFusion`, `combineRRFLanes`, `service.ts::rrfFusion`) —
      count may rise once RF3's unread files are classified.
- [x] Confirm `feature-envelope.ts::computeRRFScore(envelope, config)` performs no cross-lane
      dedup — correctly excluded from the canonical identity normalization problem.
- [x] Confirm `gpu-reranker.ts`'s private `computeRRFScore` is RERANK_FEATURE, not a fusion
      owner — operates on an already-merged `RRFCandidate[]`, never touches raw lane lists.
- [x] Confirm `compute-rrf-score.ts::computeRRFScore` is RRF_SCORE_PRIMITIVE despite production
      use via `hyperrag-fusion-service.ts` — scores one hit against pre-partitioned lanes, never
      merges candidates. Note: it imports `combineRRFLanes` but never calls it (dead import,
      separate finding from `combineRRFLanes`'s own live status elsewhere).
- [x] Identity precedence audit, all live fusion owners:
  - `rrf-combiner.ts`/`rrf-integration.ts`: `symbol_version_id -> packet_key -> source_ref -> lane id` (fixed, tested)
  - `search-runtime.ts::getFusionIdentityKey`: `symbolVersionId -> packetKey -> id` (independent, unfixed observability gap)
  - `rrf-fuse.ts`: `packetKey ?? id` only — no symbol_version_id tier
  - `rrf-fusion.ts`, `rrf-combiner-utils.ts`: no resolution at all, trust caller-supplied id/candidate_id as-is
  - `service.ts::rrfFusion`: two-stage — RRF scoring is identity-blind (raw `result.id`), separate
    post-fusion truncation dedupes by `symbol_version_id ?? packet_key ?? id`, first-wins, discards
    losing duplicates' scores instead of merging them
- [x] Weight/k config audit: `k=60` consistent everywhere. Weight tables diverged across
      `rrf-fusion.ts::FUSION_WEIGHTS`, `compute-rrf-score.ts::RRF_LANE_WEIGHTS`, `gpu-reranker.ts`
      inline weights, `types.ts::RRF_WEIGHTS_BY_LANE_KIND`, `rrf-contract.ts::RRF_DEFAULT_WEIGHTS` —
      no two share values or lane-name vocabulary.
- [x] Validation commands rerun 2026-09-01:
  - `rg -n "computeRRFScore|rrfScore|reciprocalRank" sveltekit-frontend/src/lib/server/retrieval sveltekit-frontend/src/lib/server/gpu`
  - `rg -n "combineRRFLanes" sveltekit-frontend/src/lib/server/retrieval/compute-rrf-score.ts` (confirm still-dead import)
  - Focused identity/fusion regression: `search-runtime-fusion.test.ts`,
    `rrf-canonical-identity.test.ts`, and `identity-resolution.test.ts` → **30/30 pass**.

## RF3 - Complete the inventory (RTO1 sub-part complete, 2026-08-08; remaining items open)

- [x] Classify `fuse-candidates.ts::fuseCandidates` — **DEAD_ORPHAN**. Zero functional callers
      anywhere in `src/` (confirmed via import-statement grep, not just symbol grep). Exactly one
      external reference at all: `hydrate-candidates.ts:15` imports the `FusedCandidate` *type*
      only (`import type { FusedCandidate } from './fuse-candidates.js'`) — never calls the
      function. Notable despite being dead: its identity precedence
      (`candidate.symbolVersionId?.trim() || candidate.packetKey`) groups candidates by canonical
      identity **before** ranking — i.e. it already does real within-lane + cross-lane
      identity-based grouping, architecturally closer to RF4/RF5's target than any of the 6 live
      fusion owners except the `rrf-integration.ts` fix. It also imports `Candidate` directly from
      `search-runtime.ts` — same shared type the canonical spine uses. Its own header comment
      ("Only one fusion implementation. All candidate merging happens here. No other score
      combiners exist in the codebase.") is demonstrably false (13+ implementations exist) —
      likely an earlier, abandoned attempt at exactly the consolidation RF4 now needs to do.
      **Do not silently revive this file** — understand why it was abandoned/never wired before
      treating it as more than a design reference; RF4 should read it for precedent, not import it.
- [x] Classify `multi-signal-retriever.ts::MultiSignalRetriever`/`multiSignalRetriever` —
      **DEAD_ORPHAN**. Zero references anywhere outside its own file. Identity key is raw
      `packet_key` string only, no `symbol_version_id` awareness. Labeled "Phase 2F.1" with
      stubbed `getSemanticLatency`/`getLexicalLatency` placeholder methods — reads as an
      abandoned prototype, not a partially-wired feature.
- [x] Classify `retrieval-fusion-rrf.ts::rrfMergeMultipleLanes`/`rrfMergeDenseQdrant` —
      **DEAD_ORPHAN**. Zero references anywhere outside its own file. Identity key is raw
      `packetKey` only, no `symbol_version_id` tier. Owns yet another independent weight table
      (`RRF_LANE_WEIGHTS`: qdrant_384 0.35 / qdrant_768 0.40 / bm25 0.15 / bm42 0.05 /
      postgres_lexical 0.05 / neo4j_graph 0.10 / redis_centroid 0.05 /
      late_interaction_reranker 0.20) — noted for completeness even though dead: **this table
      does not sum to 1.0** (sums to 1.35), a second, independent defect on top of being unreached.
- [x] **RTO1 result: no new live pipeline family appears.** All 3 previously-unknown files are
      confirmed dead. `FULL_FUSION_OWNER_COUNT` stays at the RF2 figure — no live fusion owner
      was added by completing this inventory. Per the agreed sequencing, this clears the way to
      begin RF4 (shared identity resolver extraction) without risk of a 6th live pipeline
      surfacing mid-extraction.
- [x] **AUDITED 2026-09-06 — identity gap retained as an open delegation finding.** `search-lanes.ts`
      assigns Qdrant packet/source/revision fields from payload, but `GpuCuvSLane` returns only a
      backend-local index and the lexical/BM25 lanes omit a complete revision-qualified identity.
      `service.ts::joinPostgres` enriches some Qdrant results after fetch, while
      `service.ts::rrfFusion` still scores by `result.id` and final dedup falls back through
      `symbol_version_id ?? packet_key ?? id`. This confirms the service path needs a canonical
      envelope/delegation decision; no lane-name heuristic was applied.
- [x] **AUDITED 2026-09-06 — identity gap retained as an open delegation finding.**
      `unified-orchestrator.ts::qdrantSearch()` requests packet/source/source-revision/workspace
      payload fields, but `turboVecPrefilter()` returns only `id`, `score`, and `rank`.
      `buildRrfLaneMap()` therefore receives a backend-local TurboVec identity and
      `rankCandidates()` can construct a complete envelope only for Qdrant-backed hits. The
      `combineRRFLanes` owner remains open pending a revision-qualified cross-executor envelope.

      **`combineRRFLanes` itself audited 2026-09-06, deeper root-cause found for the TurboVec
      gap — precision upgrade, decision recorded, no fix attempted.** `combineRRFLanes`
      (`rrf-combiner-utils.ts`) does NOT have the RF6 same-lane double-vote bug — its
      per-lane-per-id `existingLaneIndex` check already keeps only the strongest contribution per
      lane, correctly. The real, live gap is exactly what's diagnosed above: a candidate found by
      BOTH Qdrant and TurboVec never merges into one result row, because `combineRRFLanes` groups
      strictly by raw string `id`, and Qdrant's `id` (its own point UUID) and TurboVec's `id` are
      drawn from genuinely different id spaces with no join between them in this file today.

      Traced TurboVec's id space to its actual source, not assumed: TurboVec's `/build`/`/search`
      API treats `id` as caller-supplied at index-build time (confirmed via
      `docs/turbovec-grpc-integration-audit.md`'s own documented request/response shapes — the
      caller supplies `{id, vector, cluster}` at `/build`). `scripts/atlas/build-turbovec-768-4bit.mts`
      is the actual build script for this repo's TurboVec index: it initially carries the source
      Qdrant point's `id` (line ~124) but then **overwrites it with `entry.candidateOrdinal`**
      immediately before upload (line ~194: `{ ...entry, id: entry.candidateOrdinal }`) — so
      TurboVec's returned `id` in this repo is a `candidateOrdinal` integer, not an opaque index
      and not the Qdrant point id.

      A `candidateOrdinal -> packet_key/source_ref` resolver format already exists
      (`loadOrdinalMap()` in the same build script, consuming an externally-supplied
      `--ordinal-map=<path>` file shaped like `CandidateOrdinalMapV1`: `{identityAuthority: false,
      candidates: [{candidateOrdinal, sourceRef, packetKey}, ...]}`), but it is a **build-time-only,
      optional CLI input** — read once from a file path during index construction, never persisted
      anywhere a live request-serving module could query, and not currently loaded by
      `unified-orchestrator.ts` at all. Closing this gap for real means wiring a live ordinal-map
      resolver into the request path: locating/persisting the exact ordinal map used for the
      *currently-served* TurboVec index build, loading and caching it in the server process, and
      checking its `candidateSnapshotRevision`/`ordinalMapChecksum` against the live TurboVec
      index's own revision before trusting a lookup (an ordinal map built against a stale index
      generation would silently misattribute identity — worse than the current, honestly-absent
      state). That is a real feature addition with its own staleness/revision-binding failure mode,
      not a like-for-like in-place correction comparable to the `service.ts::rrfFusion` fix above.

      **Decision recorded**: `combineRRFLanes`/TurboVec-identity gap stays `fix-in-place-independently,
      NOT_YET_BUILT` (not `delegate-to-canonical-owner` — no canonical owner for cross-executor
      ordinal resolution exists yet either) rather than attempting a rushed live join in this pass.

      **Follow-up live check (2026-09-06, same pass) — the initially hoped-for simple path is
      closed, and a bigger uncertainty was found instead of a smaller one.**
      `build-turbovec-768-4bit.mts`'s `candidateOrdinal` resolution prefers reading it directly
      from `point.payload?.candidateOrdinal`/`candidate_ordinal` before falling back to the
      external `--ordinal-map=` file — which raised the possibility that a live resolver could
      skip the map file entirely and just request that payload field from Qdrant. Checked the
      *actual* live collection directly (`POST /collections/codebase_chunks_768_v2/points/scroll`,
      read-only): its real payload schema is `postgres_id, chunk_id, source_ref, content_hash,
      representation_name, representation_id, embedding_model, model_revision,
      model_revision_state, qdrant_point_id, projection_revision, indexed_at` — **no
      `candidateOrdinal` field exists on live points at all.** Combined with the earlier finding
      that the npm script (`atlas:turbovec:768:4bit:build`) never passes `--ordinal-map=`, running
      this build script against the current live collection would hit `candidateOrdinal: null` for
      every point and **throw `CANDIDATE_ORDINAL_BRIDGE_REQUIRED_BEFORE_TURBOVEC_UPLOAD`** before
      any non-dry-run upload could complete.

      This means whichever TurboVec index is actually being served today either predates this
      ordinal-bridge gate, was built through a different, undiscovered path, or was built with an
      `--ordinal-map=` file that is no longer present in this repo — **the true id provenance of
      the currently-live TurboVec index is now an open question, not a known `candidateOrdinal`
      as first assumed.** This makes the gap strictly harder than originally framed: a live
      resolver cannot be safely built against an assumed id scheme without first confirming, live,
      what id space the currently-served TurboVec index actually uses (e.g. via
      `GET /health` or an index-metadata endpoint on the TurboVec sidecar itself, not inferred from
      the build script's intended design).

      Concrete next step, not started: query the live TurboVec sidecar directly for whatever
      build/index metadata it exposes (generation timestamp, source manifest reference) before
      assuming its `id` field means anything in particular. No files modified, no writes
      performed — this was a read-only Qdrant scroll query only.
- [x] **AUDITED 2026-09-06 — separate representation-lane owner retained.**
      `multi-vector-orchestrator.ts` rejects hits without packet/source identity and preserves the
      Qdrant point ID, then fuses content, summary, title, and keyword representation lanes via
      `rrf-multi-vector.ts`. `cache-layers-orchestrator.ts` measures direct/adapter/exact/semantic
      cache decisions; its telemetry writer is a separate cache-observation path, not a canonical
      fusion owner. No delegation or lane collapse was claimed from this read-only trace.
- [x] **AUDITED 2026-09-06 — conversion behavior recorded.**
      `go-retrieval-facade.ts::normalizeRequest()` maps the first source/path/language/domain
      filter values into `SearchFilter`, retains the broader arrays in `jsonb_contains`, keeps lane
      selection outside filters, and assigns the per-lane limit. It does not add source or
      workspace revision authority; the downstream unified orchestrator remains responsible for
      canonical identity validation. No schema or filter-owner change was made here.
- [x] Validation commands run:
  - `rg -n "from '\.\./retrieval/fuse-candidates|from '\./fuse-candidates|from.*multi-signal-retriever|multiSignalRetriever|MultiSignalRetriever|from.*retrieval-fusion-rrf|rrfMergeMultipleLanes|rrfMergeDenseQdrant" sveltekit-frontend/src`
    → confirmed only `hydrate-candidates.ts`'s type-only import; no functional callers for any of the 3 files.`

## RF4 - Fix identity degradation at the canonical spine (complete, 2026-08-08)

This is the highest-value fix: it protects real production traffic through
`/api/retrieval/search-unified`, unlike the `rrf-integration.ts` fix which protects `/api/search/rrf`.

- [x] Extracted the shared precedence primitive out of `rrf-integration.ts` into a new,
      dependency-free module `identity-resolution.ts::resolveCanonicalIdentity()` — takes
      `{ symbolVersionId, packetKey, sourceRef, fallbackId }`, returns
      `{ canonicalId, source, status: 'canonical' | 'degraded' }`. `rrf-integration.ts`'s
      `resolveCanonicalCandidateId` now delegates to it (thin adapter, unchanged external
      `{id, source}` shape, all 10 pre-existing tests still pass unmodified).
- [x] Extended `search-runtime.ts`'s `Candidate` interface with `identityStatus?: 'canonical' |
      'degraded'` and `identitySource?: IdentitySource` — additive only, does not change
      `packetKey`/`symbolVersionId`'s own existing fallback values, per the "extend the existing
      type, don't invent a new abstraction" guidance.
- [x] Applied `resolveCanonicalIdentity` (via a new local `deriveIdentity()` helper) at all 8
      candidate-construction sites in `retrieve-candidates.ts`: `retrieveBM42Sparse`, `retrieveBM25`,
      `retrieveBM25Trigram`, `retrieveQdrant` (both the primary and dense-only-fallback paths),
      `retrieveExactMatches`, `retrieveASTMatches`, `retrieveRipgrep`. Every raw backend result now
      gets `identityStatus`/`identitySource` tagged at creation, before fusion ever sees it.
- [x] Updated `search-runtime.ts::fuseCandidates` — extracted its logic into a standalone,
      unit-testable module function `fuseSearchRuntimeCandidates()` (the private method now just
      delegates to it). It now propagates `identityStatus`/`identitySource` onto the fused output:
      a fused candidate is `'canonical'` if ANY contributing lane resolved real identity for it,
      `'degraded'` only if every contributing occurrence was a fallback. Absent `identityStatus`
      (pre-existing candidates from before this field existed) is treated as `'canonical'` for
      backward compatibility, never silently as `'degraded'`.
- [x] Negative-assertion tests added (`search-runtime-fusion.test.ts`, `identity-resolution.test.ts`):
      a raw Qdrant/lane id never survives as the canonical id when a real identity field was
      available; blank-string fields are treated as absent, not present.
- [x] `unified-orchestrator.ts::buildRrfLaneMap`'s identical pattern was NOT touched in this task,
      as planned — tracked under RF6 since it's a different live pipeline with its own fusion owner.
- [x] Acceptance (DOWNGRADED 2026-09-01, operator review — see RF-IDENTITY-SEMANTICS-02 below):
      the original claim `CANONICAL_IDENTITY_ON_LIVE_PATH: DEGRADED -> PASS` was too strong for
      what this task actually proved. Corrected framing: `IDENTITY_DEGRADATION_OBSERVABILITY:
      PASS` (degraded cases are now observable via `identityStatus`/`identitySource` instead of
      silently absent — this part is genuinely proven), `CANONICAL_IDENTITY_HYDRATION: PARTIAL`
      (only some tiers hydrate real canonical identity; `content_hash`/`source_ref` were being
      treated as the same trust class as `symbol_version_id`/`packet_key`, which was wrong — see
      RF-IDENTITY-SEMANTICS-02), `CANONICAL_IDENTITY_ON_LIVE_PATH: PARTIAL_PROVEN` (not a full
      PASS — full end-to-end live proof against real Postgres/Qdrant data is still RF5's
      `ONE_ENTITY_ENRICHMENT_TRACE_PROVEN` step, not yet run).
- [x] Validation commands run:
  - `npx vitest run src/lib/server/retrieval/__tests__/identity-resolution.test.ts src/lib/server/retrieval/__tests__/rrf-canonical-identity.test.ts src/lib/server/retrieval/__tests__/search-runtime-fusion.test.ts` → **23/23 pass**
  - `npx tsgo --noEmit` (repo-wide) → zero errors in any modified file
  - `npx vitest run src/lib/server/retrieval/` (full directory regression) → 3 failed files / 9 failed
    tests with these changes vs. 6 failed files / 27 failed tests on unmodified baseline (confirmed
    via `git stash` + re-run) — net improvement, zero new failures, zero regressions. All remaining
    failures are pre-existing, in modules never touched by this change (`cross-ranker.ts`,
    `hyperrag-fusion-service.ts`, `promote-results.ts`, `executor-tree-test.server.test.ts`).

## RF5 - Same-lane vote inflation (partially complete for the canonical spine, 2026-08-08; other pipelines open)

- [x] `SearchRuntime.fuseCandidates`'s within-lane ranking (`sourceRanks` construction) had a real
      bug: `ranked.set(key, idx + 1)` ran unconditionally, so a duplicate identity appearing twice
      in the same lane (two chunk projections of one symbol) let the LATER, WORSE-ranked occurrence
      silently overwrite the earlier, better one — inverting "one canonical entity / one logical
      lane / one vote" to keep the worst evidence instead of the best. Fixed: `if (!ranked.has(key))`
      guard keeps the first (best, since `sourceCards` sorts best-first) occurrence's rank.
      Proven in `search-runtime-fusion.test.ts` — asserts the fused score matches the best-rank
      RRF component (`1/(60+1)`), not the worst-rank one (`1/(60+2)`).
  - Note: `combineViaRRF` (`rrf-combiner.ts`, the `/api/search/rrf` pipeline) had the
    corresponding repeated-projection and cross-executor vote-inflation defect. It is now
    covered by the 2026-09-06 RF6 fix below: one best contribution per logical lane, with
    physical executor support retained as provenance. These remain separate bugs in two
    different pipelines; fixing one does not fix the other.
- [x] `laneEvidence` retention — `sveltekit-frontend/src/lib/server/retrieval/__tests__/search-runtime-fusion.test.ts` (RF6 two-executor fixture, 2027-01-01, receipt `.tmp/review/wave35-live-1798823320748-bound/rf6.json`, sha256:33dcb095580be1e4056743fe34687ab811d3a3d5ec197a0becb6b2e6a935c891). **PROVEN 2026-09-05** as part of
      `RF6-SEMANTIC-VOTE-01`. Each fused logical lane records `bestRank`, `bestScore`,
      `supportingHitCount`, `supportingBackendIds`, `executorIds`, and contributing
      score sources. The lane contributes exactly once; executor multiplicity remains
      evidence only. Report: `docs/reports/rf6-semantic-vote-proof-v1.json`.
- [x] `combineViaRRF`'s cross-executor, same-logical-lane double-vote bug (distinct from the
      within-lane ranking bug just fixed) — **fixed 2026-09-06**. `qdrant_vector` and
      `turbovec_ann` now collapse to one `semantic` vote per identity while retaining both
      physical lanes in `sources`/`breakdown` as provenance. Regression coverage asserts the
      score is the stronger single contribution, not the sum. Focused RF6 tests pass; this does
      not change the separate `unified-orchestrator.ts::combineRRFLanes` owner. No datastore or
      projection writes were performed.
- [ ] Apply and live-verify the equivalent identity-safe fix in `unified-orchestrator.ts`'s
      `combineRRFLanes` (RF6; PARTIAL, still open).
      **Historical decision (2026-09-09):** do not use lane-name heuristics to equate backend IDs;
      this production owner has real breadth and must preserve chunk-level identity.
      **Implementation update (2026-12-03):** `combineRRFLanes` accepts the existing
      `FusionIdentityEnvelopeV1` and shares a fusion key only for complete envelopes; otherwise
      it isolates by logical lane, executor ID, and local ID. Qdrant and TurboVec producer streams
      remain separate before the combiner.
      **Implementation update (2026-12-04):** `unified-orchestrator.ts` now builds semantic
      fusion envelopes only from canonical Postgres rows with a non-conflicting source revision,
      an exact binding to the admitted workspace revision, and a recorded representation revision.
      Qdrant projection IDs and TurboVec IDs can join only through their exact unique Postgres
      mapping; equal paths, projection IDs, or sidecar identity metadata do not qualify a merge.
      Postgres binding conflicts suppress the envelope. Lexical file/line hits remain lane-local
      until an exact canonical chunk join exists. Focused verification:
      `npx vitest run src/lib/server/retrieval/unified-orchestrator.spec.ts
      src/lib/server/retrieval/__tests__/unified-orchestrator-rf6.spec.ts
      src/lib/server/retrieval/__tests__/rrf-combiner-utils-selftest.test.ts` — 14/14 passed;
      `npm run check:native` — 2,196 files, 0 errors, 0 warnings; scoped `git diff --check` passed.
      **Still open:** no live Postgres/Qdrant/TurboVec replay or production parity was run. Keep the
      task unchecked until a bounded read-only replay proves exact identity, representation,
      source/workspace revision agreement, one semantic vote, and distinct-chunk separation.
- [x] **RF5 live trace attempted (2026-08-08) — surfaced a real bug in the RF4 fix itself, not
      yet corrected.** Traced `codebase_chunk_index.id = 8a56e975-ae96-4102-813c-894de6d8975a`
      (`source_ref = src/routes/api/reports/generate/+server.ts`, canonical
      `packet_key = sha256:d43c118631cd29e8c39816979ed14b5a94e54335dfee87d586416762eda63e3f`,
      no `symbol_version_id`) from Postgres into Qdrant.
  - **Confirmed live**: `codebase_chunks_768_v2`'s payload schema (52,380 points) has **no
    `packet_key` field and no `symbol_version_id` field at all** — `payload_schema` lists only
    `embedding_model`, `content_hash`, `representation_name`, `model_revision_state`,
    `postgres_id`, `projection_revision`, `indexed_at`, `source_ref`, `qdrant_point_id`,
    `chunk_id`. This is not a per-row gap, it's a schema-wide absence — every dense-lane
    candidate's `packetKey`/`symbolVersionId` fields, as built by `retrieveQdrant()`, were
    **already silently wrong before RF4** (populated from a Qdrant-side `postgres_id` UUID that
    has no relationship to the real canonical `packet_key` in Postgres — confirmed the two UUIDs
    differ). RF4's fix correctly stops trusting those wrong values and instead resolves via the
    `source_ref` tier, since `source_ref` IS present (52,380/52,380 points) and DOES match
    Postgres truth exactly.
  - **New bug found in RF4's own precedence, via live data, not static reading**: `source_ref` is
    **not unique per Qdrant point** at this collection's granularity — confirmed **23 distinct
    points share the exact same `source_ref`** (one file, 23 chunks, each with a distinct
    `content_hash`). If `source_ref` is used as the canonical dedup key here, fusion would
    incorrectly merge all 23 distinct chunks into one fused candidate — a real over-merging
    correctness bug, not a hypothetical one. `content_hash` is populated on 45,472/52,380 points
    and IS chunk-unique — a better 3rd-tier candidate than `source_ref` for this collection, but
    changing `identity-resolution.ts`'s public precedence order is a design decision affecting
    every consumer (`rrf-integration.ts` too) and was correctly NOT made unilaterally this session.
  - **Round-trip status**: `IDENTITY_ROUND_TRIP: PARTIAL` — Postgres canonical row confirmed,
    Qdrant projection located and confirmed reachable, but the join-back is **not clean**: the
    only fields the two stores actually share are `source_ref` (non-unique at chunk granularity)
    and a coincidental content match, not `packet_key`/`symbol_version_id` (absent from Qdrant
    entirely). Neo4j and Redis legs of the round trip were not attempted before context budget
    ran out — genuinely not run, not assumed.
  - **Resolved same session**: added `content_hash` as a tier between `packet_key` and
    `source_ref` in `identity-resolution.ts` (precedence now: `symbol_version_id -> packet_key ->
    content_hash -> source_ref -> lane_id_fallback`). Chunk-unique (45,472/52,380 = 87% populated
    on `codebase_chunks_768_v2`), closes the 23-way over-merge risk directly. Wired into the two
    `retrieve-candidates.ts::retrieveQdrant` sites (the only confirmed-live-broken lane) and into
    `rrf-integration.ts`'s adapter for consistency. **NOT** wired into the 6 Postgres lexical lanes
    (BM25/BM25Trigram/exact/AST/rg/BM42-sparse) — their SQL `SELECT` statements don't currently
    fetch `content_hash`, and widening every query was out of scope for this pass; tracked as an
    explicit follow-up, not silently skipped. 2 new tests added (content_hash wins over source_ref;
    content_hash sits below packet_key). 25/25 tests pass across all three identity test files.
    `tsgo --noEmit`: zero new errors.
  - **Still not run**: Neo4j and Redis legs of the round trip.
  - **Live re-verification done (2026-08-31)**: re-ran the flagged "cheap, valuable next step" —
    queried Qdrant `codebase_chunks_768_v2` live for every point sharing
    `source_ref = 'src/routes/api/reports/generate/+server.ts'`. Confirmed exactly **23 points**
    (matching the doc's claim), and **all 23 have distinct `content_hash` values** — the
    `content_hash` tier genuinely disambiguates this group with no collisions. The specific traced
    entity (`8a56e975-ae96-4102-813c-894de6d8975a`) carries `content_hash = 1907d1df05c09e2f` in
    both Qdrant's payload and Postgres's `codebase_chunk_index.content_hash` column — exact match,
    confirming the join-back genuinely works for this entity via the `content_hash` tier, not just
    in unit tests against synthetic data. `IDENTITY_ROUND_TRIP` can be upgraded from `PARTIAL` to
    `PARTIAL_PROVEN_LIVE` for the Postgres↔Qdrant leg specifically (Neo4j/Redis legs still
    unattempted, so not a full round-trip proof).

## RF-IDENTITY-SEMANTICS-02 - Identity vocabulary contract correction (complete, 2026-09-01)

Operator review adopted in full (2026-09-01), with two extra safeguards. Core correction: identity
semantics had outrun RF4/RF5's vocabulary. `content_hash` solved a real over-merge problem (RF5's
23-chunks-share-one-source_ref finding) but was wrongly promoted into the same trust class as
`symbol_version_id`/`packet_key` — a real conceptual contradiction, not a naming nitpick.

Frozen identity model:
- **CANONICAL ENTITY** `symbol_version_id`
- **CANONICAL PACKET** `packet_key`
- **CANONICAL CHUNK** `canonical_chunk_id` — only when supplied by proven packet<->chunk
  ProjectionRegistryV1/lineage hydration (see `parent-atlas-retrieval-lineage-dag-convergence`'s
  `PacketChunkMembershipV1` contract). Never reconstructed from a hash, source path, AST range,
  Qdrant point ID, or file grouping.
- **EXACT PROJECTION EVIDENCE** `content_hash` — only reaches `PROJECTION_EXACT` when a qualifying
  `HashContractV1` (`hashAlgorithm`/`hashDomain`/`producerRevision`) is also supplied. Safeguard 1:
  this repo has at least one confirmed historical hash domain where the producer hashed generated
  artifact content rather than source chunk bytes — an unqualified hash must never be silently
  trusted as interchangeable with a qualified one from a different producer. Unqualified =
  `HASH_EVIDENCE_UNQUALIFIED`, falls through, never reaches `PROJECTION_EXACT`.
- **SOURCE GROUP** `source_ref` — a file-level grouping key, never promoted to canonical status.
- **DEGRADED LOCAL IDENTITY** backend/lane-local id (Qdrant point id, TurboVec candidate id, etc.)

Safeguard 2: `canonical_chunk_id` is added to the resolver's precedence, but the resolver only
*consumes* it when present — it must never reconstruct one. Enforced in code by having no fallback
path that derives `canonicalChunkId` from any other field.

- [x] Defined `IdentityResolutionStatus` (`'CANONICAL' | 'PROJECTION_EXACT' | 'SOURCE_GROUP' |
      'DEGRADED'`), `IdentitySource` (adds `canonical_chunk_id` to the existing vocabulary),
      `HashContractV1`, `IdentityResolutionInputV2`, and `IdentityResolutionV2` (`key`,
      `resolutionStatus`, `identitySource?`, `canonicalEntityId?`, `packetKey?`,
      `canonicalChunkId?`, `evidenceRefs?`) in `identity-resolution.ts`.
- [x] Implemented `resolveCanonicalIdentityV2()` — additive, does not replace or alter the existing
      `resolveCanonicalIdentity()`/`ResolvedIdentity` V1 primitive (a concurrent same-day pass had
      already broadened V1's own `status` field from `'canonical' | 'degraded'` to
      `'canonical' | 'projection_exact' | 'source_group' | 'degraded'`, in place, with its tests
      updated to match — left untouched here, not re-litigated). V2 additionally enforces hash-
      domain qualification (V1 does not) and adds the `canonical_chunk_id` tier (V1 does not have
      one at all).
- [x] This is a small contract correction, not a retrieval redesign, per the operator's explicit
      instruction — no fusion owner (`SearchRuntime.fuseCandidates`, `rrf-integration.ts`, etc.)
      was migrated onto V2 in this task. That migration is `RF-QDRANT-HYDRATION-02` below.
- [x] 8 new tests added (`identity-resolution.test.ts`), covering the explicit hard cases: hydrated
      `canonical_chunk_id` consumed as `CANONICAL`; qualified `content_hash` -> `PROJECTION_EXACT`;
      unqualified `content_hash` (no `hashContract`) does NOT reach `PROJECTION_EXACT`, falls
      through to `SOURCE_GROUP`/`DEGRADED`; a partially-qualified hash contract (missing
      `producerRevision`) is treated as unqualified; bare `source_ref` -> `SOURCE_GROUP` never
      `CANONICAL`; negative assertion that `canonicalChunkId` is never populated on the result
      unless explicitly supplied (proves no reconstruction). 18/18 pass in the full file
      (10 pre-existing V1 + 8 new V2). Repo-wide `tsgo --noEmit`: zero errors touching this file.
- [x] Cross-reference recorded, not enforced by code: this correction does NOT block
      `PKT-LINEAGE-08`'s production canary (`parent-atlas-retrieval-lineage-dag-convergence`) — the
      two are independent lanes that can proceed in parallel. `RF-QDRANT-HYDRATION-02` and
      `RF5-LIVE-REPLAY-01` (below) should consume the lineage program's `PacketChunkMembershipV1`/
      `ProjectionRegistryV1` hydration as it becomes proven, rather than constructing an
      alternative `canonical_chunk_id` source inside retrieval fusion.

### Operator verdict on this whole change (2026-09-01)

| Item | Verdict |
|---|---|
| RF1, RF2 reachability | KEEP |
| RF3 inventory | KEEP — fix stale counts (the dead `RRF_LANE_WEIGHTS` "doesn't sum to 1.0" note stays recorded as a fact about that dead table, not a live defect; weighted RRF does not require weights to sum to 1 — `score(d) = Σ weight_i / (k + rank_i(d))` is valid unnormalized) |
| RF4 observability | KEEP — downgrade canonical claim (done above) |
| RF5 vote arithmetic | KEEP |
| RF5 identity vocabulary | REVISED (this task) — `content_hash` and `source_ref` removed from `CANONICAL` status; `canonical_chunk_id` added, consumed-only, never reconstructed |
| RF6 owner census | RECONCILE — see `RF6-OWNER-MATRIX-01` below |
| RF6 cross-owner proof | OPEN |
| RF7 shared consolidation | BLOCKED — do not start before RF5/RF6 converge; premature shared-helper extraction risks centralizing the wrong abstraction |

### Corrected RF sequence (2026-09-01)

```
RF-IDENTITY-SEMANTICS-02  (this task, complete)
       |
RF-QDRANT-HYDRATION-02    bind the canonical semantic (dense) lane to the EXISTING
                           ProjectionRegistryV1/PacketChunkMembershipV1 hydration authority --
                           do not invent a second identity bridge inside fusion. Target shape:
                           Qdrant physical point -> ProjectionRegistryV1 -> Postgres canonical
                           hydration (packet_key, canonical_chunk_id, symbol_version_id when
                           applicable) -> revision coordinates fusion. content_hash becomes
                           verification evidence, not the dedup key.
       |
RF5-LIVE-REPLAY-01         Invariant: one logical lane, one canonical hydrated entity, at most
                           one RRF vote. Explicit hard cases to test: same entity via multiple
                           Qdrant physical hits; same entity via multiple backend-local IDs; same
                           packet with multiple legitimate canonical chunks; same source_ref with
                           different canonical chunks; same content_hash but wrong/unproven hash
                           domain (this last case is what prevents the new resolver from
                           recreating either the old source_ref over-merge or a new hash-based
                           over-merge).
       |
RF6-OWNER-MATRIX-01        Reconcile the COUNT before doing code work. If 5 live non-canonical
                           fusion families exist, freeze exactly 5 rows -- no ambiguous "other" row
                           while 5 are separately listed. Per-row fields: owner, productionReachable,
                           logicalLaneVocabulary, identitySemantics, dedupLocation, weightOwner,
                           decision (DELEGATE_TO_CANONICAL | RETAIN_INDEPENDENT | LEGACY_RETIRE).
       |
RF6-LIVE-REPLAY-01
       |
RF7  (still BLOCKED -- wait for RF5/RF6 to converge before any shared-helper extraction)
```

Boundary this sequence preserves (do not alias any of these merely because they happen to be
available as strings/integers on the same object): Qdrant point ID = physical projection
coordinate; CandidateOrdinal = retrieval snapshot coordinate; `canonicalChunkId` = chunk identity;
`packetKey` = file-level packet identity; `symbolVersionId` = symbol version identity.

### RETRIEVAL-02 tightening (recorded here, implemented in the sibling
`parent-atlas-retrieval-lineage-dag-convergence` change's census)

Per the same review: retain the census, but classify every direct Qdrant reader as one of
`NAMED_VECTOR_REQUIRED_MISSING` / `DEFAULT_VECTOR_VALID` / `EXPLICIT_NAMED_VECTOR_VALID` /
`COLLECTION_SCHEMA_UNKNOWN` / `NON_QDRANT_FALSE_POSITIVE`, rather than a flat "has using / doesn't
have using" split. A missing `using` is a proven defect only once target collection, its vector
schema, and the required vector name are all known — for `codebase_chunks_768_v2`'s `content`
vector that condition is satisfied; it is not automatically satisfied for every other call site the
census found. Not re-implemented in this file — see the sibling change's `RETRIEVAL-02` task for
the actual script update.

## RF6 - Per-pipeline decisions for the other 4 live fusion owners (not started, unblocked — can run parallel to RF4/RF5)

- [x] RF6-INPUT-SHAPE-01 — Adapt `audit-retrieval-signal-ranking.mjs` to the existing
      `retrieval-e2e-benchmark.json` producer shape and prove a read-only receipt. The fresh
      run reports 5/5 answered queries, 60 dense hits, 59 lexical/tree matches, 82 graph hits,
      and 60 reranked candidates while remaining `DEGRADED` for missing revision bindings and
      ACE cards. No canonical writes were performed.

**2026-09-01 input-shape audit:** `scripts/atlas/audit-retrieval-signal-ranking.mjs`
defaults to `docs/reports/agentic-recommendation-workflow.json`, which is a six-row
recommendation ledger rather than a retrieval execution receipt. Its read-only run therefore
correctly returns `BLOCKED` with identity, lexical, dense, graph, rerank, and ACE counts all
zero (`INPUT_NOT_EXECUTION_RECEIPT`). Do not relabel that ledger as live retrieval evidence;
provide an actual execution receipt or keep this diagnostic gate blocked.

The diagnostic now accepts the existing `docs/reports/retrieval-e2e-benchmark.json` shape as a
read-only adapter. The current receipt reports 5/5 answered queries, 60 Qdrant hits, 100 graph
hits, 16,255 tree/lexical matches, and 100% source-ref/feature-id coverage, but remains
`DEGRADED` because revision bindings and ACE cards are not recorded. This proves benchmark
coverage only; it does not close canonical identity or ContextManifest admission.
The benchmark producer now emits per-query source/workspace/representation/graph revision
counters and `revision_bound_count`; the audit requires every query to report a fully bound
candidate before clearing the revision blocker. The stored benchmark must be rerun read-only
before those new fields can be evaluated.

**2026-09-01 fresh benchmark:** the producer run completed `PASS` for 5/5 queries with 60
Qdrant hits, 59 lexical/tree matches, 82 graph hits, and 60 reranked candidates. All five
queries reported `revision_bound_count: 0`; no ACE cards were emitted. The signal receipt is
therefore `DEGRADED`, and the measured latency was approximately P50 9.35s / P95 11.29s, so
sub-second retrieval is not proven (`docs/reports/retrieval-e2e-benchmark.json`).

**2026-09-01 live schema check:** `public.atlas_higher_hop_index` contains packet/source/
feature/projection fields but no source, workspace, representation, or graph revision columns;
its JSON metadata only exposes Qdrant/SOM payload details. Therefore the benchmark cannot derive
revision-qualified identity from this table alone. The next patch must select an explicit
canonical join owner (for example packets plus Graphify/source bindings) and prove that join
read-only before changing the benchmark’s `revision_bound_count` semantics.

The follow-up current-workspace join audit remains blocked: 111 workspace bindings and 111
Graphify exact sources are present, but binding-to-chunk content matches are `0` and
packet-to-chunk exact/content matches are both `0` (`docs/reports/current-workspace-packet-chunk-join-v1.json`).
This prevents revision hydration from being promoted into the retrieval benchmark.

For each of `rrf-integration.ts`/`rrf-combiner.ts`, `rrf-fusion.ts`, `service.ts::rrfFusion`,
`unified-orchestrator.ts`/`rrf-combiner-utils.ts::combineRRFLanes` — decide and record one of:
delegate-to-canonical-owner (once RF4/RF5 land and a real shared boundary exists) /
fix-in-place-independently / mark-explicitly-legacy-and-schedule-retirement. Do not default to
"leave as-is silently" for any of them — each carries a live, unaddressed identity or dedup gap
per RF1/RF2's findings.

The latest proof-spine review also keeps two sequencing gates open here:
one-vote-per-lane still needs a live replay receipt, and the frozen replay
gate should not close until the live fusion-owner matrix is recorded against
that same receipt.

**2026-09-01 verification note:** focused regressions passed for the canonical
identity path and the standalone RRF implementations (`search-runtime-fusion.test.ts`,
`rrf-canonical-identity.test.ts`, `identity-resolution.test.ts`, `rrf-fusion.test.ts`,
  and `rrf-split.test.ts`: 61/61 assertions). The prior HyperRAG import blocker was
  isolated to an incomplete `ENV` test mock; after adding explicit test-only runtime
  fields, `hyperrag-fusion-service.test.ts` passes 2/2. This proves test behavior only;
  no RF6 owner decision or production wiring was inferred from these tests.

- [x] `rrf-integration.ts`/`rrf-combiner.ts` (`/api/search/rrf`) — one-vote-per-lane is now
      enforced by `combineViaRRF`'s per-candidate/per-lane map, retaining the best-ranked
      contribution for repeated projections. Identity normalization remains revision-aware
      and the focused regression covers repeated same-lane hits (`rrf-canonical-identity.test.ts`).
      Verified 2026-09-01; no production route migration was performed.
- [x] `rrf-fusion.ts` (`/api/retrieval/rrf`) — no identity resolution at all, trusts caller
      `candidate_id`. The request schema exposes only `candidate_id`, `source_ref`, and
      `content_hash`; it does not carry `symbol_version_id`, `packet_key`, `source_revision`,
      or `workspace_revision`. The route is admin-gated and documented as an evaluation/debug
      endpoint, so classify it as `IDENTITY_METADATA_INSUFFICIENT` until a canonicalized request
      envelope or explicit legacy retirement decision is adopted. Do not infer identity from
      caller IDs or content paths. Audited 2026-09-01; no route contract change performed.
      **DECIDED 2026-09-09**: explicit legacy retirement — formalized as a permanent
      evaluation/debug-only endpoint (see updated header comment in
      `src/routes/api/retrieval/rrf/+server.ts`), not migrated to canonical identity resolution.
      This is the one RF6 owner narrow enough (auth-gated, no production callers found) for
      retirement to be an honest classification — confirmed by checking its route's auth guard and
      grepping for callers before deciding, rather than assuming. Contrast with the two owners
      below, which were checked the same way and found to have real production breadth, so
      "retire" does not fit them.
- [x] `service.ts::rrfFusion` (`/api/atlas/studio/search`, `/api/atlas/search`) — **decision
      recorded and applied 2026-09-06: `fix-in-place-independently`.** `delegate-to-canonical-owner`
      remains unavailable (RF5 is only partially landed — canonical spine only, per its own section
      above); this function is live on 2 real routes, not scheduled for retirement, so leaving the
      diagnosed bug unfixed pending a still-blocked architecture decision was the wrong default.
      Scope was deliberately narrow: the bug was NOT in `rrfFusion` itself (its per-`result.id`
      RRF summation is standard and correct), it was in the **post-fusion dedup step immediately
      after it** — `symbol_version_id ?? packet_key ?? id`-keyed dedup picked the first-sorted
      duplicate and silently discarded the other's score, exactly as this section's own earlier
      audit diagnosed ("first-wins, discards losing duplicates' scores instead of merging them").
      When two backend-local `result.id`s (e.g. a Qdrant hit and a TurboVec hit for the same
      underlying chunk that `rrfFusion` scored independently because they never shared an `id`)
      resolve to the same canonical identity, summing their already-fused RRF scores is correct
      RRF semantics — the same "one canonical identity, sum contributions" pattern
      `SearchRuntime.fuseSearchRuntimeCandidates` already uses — not a second instance of the
      same-logical-lane double-vote bug RF6 fixed elsewhere (that invariant is enforced upstream,
      inside `rrfFusion`'s own lane grouping, before this step ever runs).

      Extracted the dedup step into a new exported, pure, directly-unit-testable function,
      `mergeDuplicateIdentityScores()` (`service.ts`) — no live Postgres/Qdrant/lane-registry setup
      needed to test it, unlike the rest of `unifiedSearch()`. Wired it in at the exact call site
      that previously had the inline discard-based dedup loop. Added 4 new unit tests to
      `service.spec.ts` covering: sum-on-symbol_version_id-collision, fallback to packet_key,
      fallback to raw id (correctly stays unmerged when no shared identity exists), and stable
      descending-score ordering with no false merge across genuinely distinct identities.

      **Verified, not assumed**: `npx vitest run service.spec.ts rf6-live-replay-01.test.ts
      rrf-split.test.ts search-runtime-fusion.test.ts` → **4 files / 36 tests passed** (31
      pre-existing + 5 new — `service.spec.ts` grew from 1 test to 5). `npx tsgo --noEmit` → still
      exactly 77 pre-existing repo-wide errors, zero in `service.ts` or `service.spec.ts` (the one
      substring match for "service.ts" is the unrelated `push-service.ts`). No database/Qdrant/
      Valkey/Neo4j writes — this is a pure in-memory ranking-array transform, no I/O.

      **Not claimed**: `service.ts::rrfFusion`'s own architecture is not otherwise touched (its
      per-lane RRF scoring, `laneConfig.weight` lookup, and `getSearchLaneRegistry()` usage are
      unchanged); this does not migrate `service.ts` onto `SearchRuntime`/`rrf-fuse.ts` or resolve
      the broader "most architecturally confused of the four" framing — it fixes the one concretely
      diagnosed correctness bug (score-discarding on identity collision) without waiting for the
      still-blocked canonical-delegation path.
- [x] `unified-orchestrator.ts`/`rrf-combiner-utils.ts::combineRRFLanes` (`/api/admin/retrieval/stream`,
      transitively `/api/retrieval/go`, `/api/retrieval/multi-vector`) — highest usage breadth
      alongside `rrf-fuse.ts` (6+ call sites incl. an MCP tool); weigh fix priority accordingly.
      The utility now suppresses repeated same-lane contributions and retains the strongest
      contribution, proven by the added `rrf-split.test.ts` regression. Cross-pipeline identity
      normalization, live replay, and final owner classification remain open. The current
      `buildRrfLaneMap` still uses Qdrant point IDs for dense hits, TurboVec IDs for the proxy
      lane, and file:line IDs for lexical hits; Postgres enrichment happens after fusion. This
      is `PARTIAL_PROVEN` for vote arithmetic, but `IDENTITY_METADATA_INSUFFICIENT` for
      cross-lane canonical parity. Audited 2026-09-01; no identity fallback was added.
      **RE-AUDITED 2026-09-09, retirement rejected**: checked live callers before deciding
      (`grep` for `combineRRFLanes`/`rrf-combiner-utils` and for `unified-orchestrator` imports) —
      `unified-orchestrator.ts` is imported by `go-retrieval-facade.ts` and `cross-ranker.ts`, and
      its route `src/routes/api/admin/retrieval/stream/+server.ts` is one of 3 real consumers,
      alongside `/api/retrieval/go` (`+server.ts`'s `GET` handler has no auth guard at all —
      general-purpose, not admin-only). This is real production breadth, not a narrow debug
      endpoint — "retire as legacy" does not fit. The identity fix instead requires migrating this
      owner to delegate to the new `FusionCoreV1` core (below), which itself needs a bounded live
      replay proof (RF7-09) before that migration is authorized.
      **DONE 2026-09-09 (RF6/RF7-06, arithmetic delegation only, identity gap NOT closed)**:
      `combineRRFLanes` now delegates its cross-lane sum to `fuseContributionsV1()`. Since this
      caller receives PRE-COMPUTED `rrfContribution` values (never raw rank+weight, unlike
      `rrf-fuse.ts`), each hit's contribution is losslessly re-encoded as a `(weight, rank)` pair
      via `weight := contribution * (COMBINER_PSEUDO_K + rank)` for an arbitrary constant
      (`COMBINER_PSEUDO_K = 60`) — the algebra cancels for any chosen k, so `fuseContributionsV1`
      recomputing `weight / (k + rank)` reproduces the original contribution bit-for-bit
      regardless of what k the upstream caller actually used. Per-lane metadata/support tracking
      (primary lane, metadata selection, `rrfBreakdown`, `sources`) is unchanged. Verified via a
      new `rrf-combiner-utils-selftest.test.ts` running the module's own 6 built-in arithmetic
      cases (exact sums 0.027/0.025/0.051, sort order, empty-lanes, metadata-from-highest-lane) —
      all pass unchanged after delegation — plus `rrf-split.test.ts` (3 tests) and a clean
      `tsc --noEmit` for the file. This closes the vote-arithmetic half of RF6 for this owner;
      the identity-metadata gap (`buildRrfLaneMap`'s backend-local IDs, no revision-qualified
      envelope) is UNCHANGED and remains open — do not read this as `CROSS_STORE_PROVEN` or as
      resolving `IDENTITY_METADATA_INSUFFICIENT`.
- [x] `rrf-fuse.ts` — most broadly-called fusion owner found in this whole audit (6+ callers).
      It currently keys its accumulator on `packetKey ?? id` and does not include a
      `symbol_version_id` tier or revision-qualified identity envelope. Keep this as a
      breadth-priority owner decision, not a completed parity fix; classify
      `IDENTITY_METADATA_INSUFFICIENT` pending caller census and canonical boundary selection.
      **RE-AUDITED 2026-09-09, retirement rejected**: same reasoning as the owner above — 6+ live
      callers including an MCP tool means this is not a narrow debug endpoint. Same path forward:
      migrate to `FusionCoreV1` once RF7-09's live replay proof authorizes it.
      **DONE 2026-09-09 (RF6/RF7-06, arithmetic delegation only, identity gap NOT closed)**:
      RF7-09's bounded live-replay proof (real Qdrant-sourced packetKey identities) passed, so
      `reciprocalRankFusion()`'s cross-lane summation now delegates to `fuseContributionsV1()` too
      (commit `d1a0b5e7c4`) — see `rf7-09-bounded-live-replay.test.ts` (2 tests, real Qdrant data),
      `rf7-contract-parity-01.test.ts` (9), `fusion-core-v1.test.ts` (8), `rf6-live-replay-01.test.ts`
      (7), `rrf-split.test.ts` (3), and the weighted-lane cases in the legacy `tests/rrf-fuse.spec.ts`
      (7 passing, unrelated to that file's 11 pre-existing `rrfFuseDenseSparse` failures — see
      `reports/parent-atlas-open-lanes-todo.md`'s "Known Issue" section). Identity resolution
      (`fusionIdentityKey`, `packetKey ?? id` accumulator key, no `symbol_version_id`/revision
      envelope) is entirely UNCHANGED — only the arithmetic step changed owners. This closes the
      vote-arithmetic half of RF6/RF7-06 for this owner; `IDENTITY_METADATA_INSUFFICIENT` remains
      the correct classification until a revision-qualified identity envelope is adopted.

### RF6-IDENTITY-AUDIT-01 — 2026-09-01 bounded caller review

The focused source review confirms three separate statuses: the canonical identity path and
same-lane vote arithmetic are proven by tests; `/api/retrieval/rrf` is an admin/evaluation route
whose input envelope is too thin for canonical identity; and the unified orchestrator fuses
projection/file IDs before its later Postgres join. No alternate identity was invented, and no
database, Qdrant, cache, or production writes were performed. The next RF6 gate is a live,
revision-qualified replay after the shared candidate envelope is available.

## RF-IDENTITY-CALLER-MATRIX-01 (2026-09-01/02, done) — verdict `V2_READY_FOR_CANONICAL_HYDRATION`

Full result recorded in `parent-atlas-retrieval-lineage-dag-convergence/tasks.md`'s "Three bounded
tracks" section (Track B) — not duplicated here in full to avoid drift between the two files.
Summary: no live caller of any of the 3 `resolveCanonicalIdentity`/`V2` implementations ever
labels `content_hash` or `source_ref` as `'canonical'` — the canonical `SearchRuntime` spine
(`retrieve-candidates.ts` -> `search-runtime.ts`) already grades them `projection_exact`/
`source_group`. No `V1_LIVE_SEMANTIC_COLLISION`. `resolveCanonicalIdentityV2` has zero production
callers yet — clear to wire it as the `RF-QDRANT-HYDRATION-02` resolver without migrating existing
V1 callers. Found and fixed one real, live, currently-broken `tsc` type contract in
`search-runtime.ts` (`Candidate`/`LaneGroup`/`AggregatedCandidate.identityStatus` still 2-way,
RF-IDENTITY-SEMANTICS-02 broadened the resolver to 4-way) — type-only fix, zero dedup/runtime
behavior change (verified: `identityStatus === 'canonical'` branches already treated every other
value identically). One stale test fixed to match. Next: `RF-QDRANT-HYDRATION-02` (not started).

## RF-QDRANT-HYDRATION-02 (2026-09-02, done — WIRED, not yet DEDUP_PROVEN)

Full result in `parent-atlas-retrieval-lineage-dag-convergence/tasks.md` (not duplicated here to
avoid drift). Summary: `ProjectionRegistryV1` already existed, fully tested, correctly designed,
zero production callers. Wired it into `retrieve-candidates.ts::retrieveQdrant`'s dense
`semantic_768` lane (both primary and fallback paths) as a fail-open, observability-only
`canonicalChunkId` attachment — not yet consumed by dedup/fusion, which stays on V1
`resolveCanonicalIdentity` precedence. 4 new tests, `tsc` clean, 38/38 pass. Next:
`RF5-LIVE-REPLAY-01`.

## RF5-LIVE-REPLAY-01 (2026-09-02, done)

Full result in `parent-atlas-retrieval-lineage-dag-convergence/tasks.md`. Summary: ran all 5 named
hard cases against `fuseSearchRuntimeCandidates`. Cases 1/2/4/5 already safe by construction; case 3
("same packet with multiple legitimate canonical chunks") was a real live over-merge bug —
`getFusionIdentityKey()` ignored `canonicalChunkId`, fixed additively (zero behavior change when
`canonicalChunkId` is unset). 5 new tests, 43/43 total pass, `tsc` clean. `RF6-OWNER-MATRIX-01` and
`RF6-LIVE-REPLAY-01` remain explicitly not started.

## RF6-OWNER-MATRIX-01 (2026-09-02, read-only, done) — 5 owners frozen, no refactor, no live replay

Read-only census only, per explicit instruction: no refactor, no live replay, no RF7. Exactly 5
live non-canonical fusion owner rows frozen (matches this file's own prior count — no ambiguous
"other" row introduced). Fields consolidated from this file's existing `RF6-IDENTITY-AUDIT-01`
findings plus direct code reading this session (weight ownership, dedup key exact field, revision
qualification) to fill the gaps those findings left open.

| Field | `rrf-integration.ts`/`rrf-combiner.ts` | `rrf-fusion.ts` | `service.ts::rrfFusion` | `unified-orchestrator.ts`/`rrf-combiner-utils.ts::combineRRFLanes` | `rrf-fuse.ts` |
|---|---|---|---|---|---|
| entrypoint | `/api/search/rrf` | `/api/retrieval/rrf` (admin-gated eval/debug) | `/api/atlas/studio/search`, `/api/atlas/search` | `/api/admin/retrieval/stream`, transitively `/api/retrieval/go`, `/api/retrieval/multi-vector` | 6+ callers incl. an MCP tool (broadest usage of the 5) |
| productionReachable | YES | YES (admin route, still live) | YES | YES | YES |
| logicalLaneVocabulary | canonical `LogicalRetrievalLane` (dense/lexical/exact/ast/schema/rg/bm42) | ad hoc lane names keyed by `FUSION_WEIGHTS` | `SearchLaneRegistry` lane names | caller-supplied lane name strings (`Map<string, ...>` keys) | fixed `RrfLaneName` enum (bm42/rg/dense_384/dense_768/turbovec/topology/authority/dispatcher) |
| candidateEnvelope | `Candidate` (rich: symbolVersionId/packetKey/sourceRef/contentHash/canonicalChunkId) | thin (`candidate_id`, `source_ref`, `content_hash` only — no symbol_version_id/packet_key/revision fields) | `SearchResult` (post-join, has source_ref/content_hash from an earlier stage) | thin (`id`, `rrfContribution`, `rank`, `metadata`) | thin (`id`/`packetKey`, `score`, `rank`, `payload`) |
| identityResolver | `resolveCanonicalIdentity` (V1, shared) | none — trusts caller `candidate_id` directly | none at the fusion step itself (an earlier stage joins `atlas_packets` by `source_ref`, but `rrfFusion()` re-keys on raw `result.id`, discarding that join) | none — trusts caller `id` directly | none — trusts caller `packetKey ?? id` directly |
| canonicalHydration | yes (`ProjectionRegistryV1` via `RF-QDRANT-HYDRATION-02`, dense lane only) | no | partial, then discarded (see identityResolver) | no | no |
| dedupLocation | `getFusionIdentityKey`/`getFusionBackendIdentityKey`, canonical-vs-degraded aware | `candidateMap` keyed on raw `candidate_id` | `scoreMap` keyed on raw `result.id` | `hitAccumulator` keyed on raw `hit.id` | `byPacket` keyed on raw `packetKey ?? id` |
| oneLaneOneVoteSemantics | YES (best-rank-wins within a lane, proven by tests) | not applicable to this router's per-lane score merge (best-of-all-lanes per candidate_id, not a per-lane vote model) | NO (`scoreMap.set(key, (scoreMap.get(key) ?? 0) + weighted)` sums unconditionally, no per-lane cap) | YES (`if (hit.rrfContribution <= existingLane.rrfContribution) return` — proven by `rrf-split.test.ts`) | NO (`current.fusionScore += score` sums unconditionally per hit, no per-lane cap — a lane returning duplicate `packetKey`s can cast >1 vote) |
| weightOwner | shared config (`RRF_LANE_WEIGHTS`-style, canonical path) | this file itself — module-level `FUSION_WEIGHTS` constant | `SearchLaneRegistry` (`lane.config().weight`) — a 3rd distinct weight-ownership model | caller (pre-weighted `rrfContribution` passed in; internal `laneWeight` field hardcoded to `1.0`, explicitly "will be set by caller if needed") | caller (`weightsOrOptions` map passed in per call, default `1`) |
| weightPolicy | centrally defined, `k=60` standard RRF | centrally defined, **enforced to sum to 1.0** (`if (Math.abs(weightSum - 1.0) > 0.001) throw`) — the only owner of the 5 with a hard invariant on its own weights | per-lane-config, no sum invariant | no sum invariant, weight math is entirely upstream of this function | no sum invariant, defaults every unweighted lane to `1` |
| revisionQualified | YES for the dense lane only (`workspaceRevision`/`sourceRevision` fields on `Candidate`, post RF-QDRANT-HYDRATION-02) | NO (no revision fields in the request/response schema at all) | NO at the fusion step (revision fields, if any, are dropped by the same re-keying that drops packet identity) | NO (no revision fields in the lane-hit shape) | NO (no revision fields in the lane-hit shape) |
| evidenceQualified | YES (`laneEvidence`, `supportingBackendIds`, `contributingSources` per fused candidate) | partial (per-lane scores retained in `candidateMap`, but no cross-lane evidence trail object) | NO (`rescored` only carries the final `score`, no per-lane breakdown) | YES (`rrfBreakdown`/`contributions` array per hit, richest evidence trail of the 4 non-canonical owners) | partial (`provenance` object per fused hit, rank+contribution only, no lane-weight-policy trail) |
| decision | `CANONICAL_OWNER` (not part of this row set — the reference other rows are measured against) | `RETAIN_INDEPENDENT` — admin/eval-only surface, thin envelope is fit-for-purpose for a debug endpoint; migrating it to canonical identity would over-engineer a diagnostic tool. Revisit only if it is ever promoted to a non-admin route. | `DELEGATE_TO_CANONICAL` — the most architecturally confused of the 5 (a real Postgres identity join happens upstream and is then discarded at the fusion step); highest-value target once a real shared boundary exists, per this file's own prior note. | `RETAIN_INDEPENDENT` (for now) — one-lane-one-vote is already correctly proven here; its remaining gap (no canonical identity, only raw `id`) is real but this owner's dedup discipline is already better than 3 of the other 4, so delegating it is lower priority than fixing `service.ts`/`rrf-fuse.ts` first. | `DELEGATE_TO_CANONICAL` (highest breadth priority, per this file's own prior note — 6+ callers incl. an MCP tool) — the one-vote-per-lane gap (real, not yet proven) combined with the widest blast radius makes this the second-highest-value target after `service.ts`. |

**No shared RF7 extraction performed or proposed as part of this task** (still `BLOCKED` per this
file's own governance section, pending RF5/RF6 convergence). No route was migrated, no fusion owner
was refactored, no live replay was run. This is a classification-only artifact.

**Next**: `RF6-LIVE-REPLAY-01` (not started — a live, revision-qualified replay after this classification, per this file's own frozen RF sequence). Per the corrected sequence, RF7 remains blocked until both RF5 and RF6 converge; RF6-OWNER-MATRIX-01 alone does not unblock it.

## RF6-LIVE-REPLAY-01 (2026-09-02, read-only observation, done) — confirmed divergence found, no migration performed

Per explicit instruction, ran before any `service.ts`/`rrf-fuse.ts` migration: observe actual
behavioral divergence over the 6 named hard cases, comparing the two highest-risk owners against
the canonical owner (`fuseSearchRuntimeCandidates`).

**`service.ts::rrfFusion` could NOT be live-replayed** — it is an unexported, module-private
function coupled to a live, stateful `getSearchLaneRegistry()` lookup. Testing it in isolation
would require either exporting it (a production code change — explicitly out of scope, "no
refactor") or fixture-mocking the registry/DB layer, a materially bigger lift than this
observational step warrants. Its divergence risk remains evidenced only by `RF6-OWNER-MATRIX-01`'s
static code reading, not a live replay. Recorded as an explicit limitation, not silently treated
as covered.

**`rrf-fuse.ts` was fully live-replayed** (self-contained, exported, no external dependencies) —
6 new tests, `sveltekit-frontend/src/lib/server/retrieval/__tests__/rf6-live-replay-01.test.ts`,
all passing (i.e., the assertions correctly describe *actual observed* behavior, not an ideal):

| Case | Canonical owner | `rrf-fuse.ts` | Divergence |
|---|---|---|---|
| 1. multiple physical IDs, same entity | collapses to 1 vote | collapses to 1 vote | none |
| 2. duplicate hit, same logical lane | caps to 1 vote per lane (best-rank wins) | **sums both hits' contributions unconditionally** — one lane casts 2 votes, inflating the score | **CONFIRMED, real** |
| 3. same packet, distinct canonical chunks | stays separate (RF5 fix) | **merges into 1 row, second chunk's identity silently dropped** — the hit shape has no `canonicalChunkId` field at all, so this cannot even be expressed | **CONFIRMED, structural** |
| 4. same source_ref, distinct chunks | already safe (backend-key dedup) | `sourceRef` is accepted as an optional hit field but never read for dedup (confirmed by code reading) — inert, not separately replayable | not reachable as a distinct case on this owner |
| 5. content_hash, unproven domain | never promoted to canonical | no `content_hash` field exists in the hit shape at all — whatever a caller puts in `packetKey` is fully canonical-equivalent, with no lower trust tier | **structural gap**, not proven exploitable without a caller collision |
| 6. degraded/hydration-miss identity | tracked and observable (`identityStatus`) | no `identityStatus` concept anywhere in `FusedHit` — a real vs. fallback identity is unrepresentable in the output | **CONFIRMED, structural** |

**Verdict**: real, concrete divergence confirmed on cases 2 and 3 (not merely theoretical), plus
structural unrepresentability on cases 5 and 6. This corroborates `RF6-OWNER-MATRIX-01`'s
`DELEGATE_TO_CANONICAL` decision for `rrf-fuse.ts` with actual behavioral evidence, not just static
reasoning. **No migration was performed** — per explicit instruction, this task is observation
only. `tsc` clean; 6/6 new tests pass (verified alongside the existing suite — one unrelated,
pre-existing failure was found in `cross-ranker.test.ts` during this same regression run,
BM25/topology score-normalization assertions with no relationship to identity/fusion code,
confirmed via `git log`/`git status` to predate this session; not touched, out of scope).

**Next**: migrating `service.ts`/`rrf-fuse.ts` to the canonical owner remains explicitly
un-started, pending further authorization. `RF7` remains `BLOCKED`.

## RF6-RRF-FUSE-HARDEN-01 — `PROVEN_SOURCE_AND_TEST` (2026-09-06, gate executed and verified)

Following `RF6-LIVE-REPLAY-01`'s confirmed divergence above, `rrf-fuse.ts` (the legacy
high-breadth compatibility owner, per `RF6-OWNER-MATRIX-01`'s `DELEGATE_TO_CANONICAL`
classification) was hardened to enforce the two invariants that divergence exposed: (1) at most
one RRF contribution per canonical identity within a logical lane (same-lane duplicate hits no
longer cast multiple votes), and (2) semantic-executor collapse — `dense`/`dense_384`/`dense_768`/
`qdrant`/`qdrant_vector`/`qdrant_768`/`turbovec`/`turbovec_ann`/`cuvs`/`cagra` are different
executor names but one logical `dense` lane; a candidate hit through multiple of them retains only
its strongest weighted contribution as the vote, with the rest preserved as provenance, never
summed into extra votes. `canonicalChunkId` remains consume-only (never fabricated from
`packetKey`, paths, hashes, or local IDs). Full invariant/commit/proof-boundary detail:
`docs/reports/rf6-rrf-fuse-hardening-v1.json` (originally filed 2026-09-05 as
`IMPLEMENTED_UNPROVEN` with tests written but not executed).

**This session ran the exact gate the report's own `next` field specified, rather than accepting
the unexecuted claim.** Results, all real:
- `npx vitest run rf6-live-replay-01.test.ts rrf-split.test.ts search-runtime-fusion.test.ts` →
  **3 files / 31 tests passed, 0 failed.**
- `npx tsgo --noEmit` (full repo) → 77 pre-existing errors, **zero in `rrf-fuse.ts`,
  `rrf-contract.ts`, or any of the 3 RF6 test files** — the 77 are unrelated missing-optional-
  package errors (`piper-wasm`, `fastmcp`, `nodejs-whisper`, `@playwright/test`,
  `@mendable/firecrawl-js`) and pre-existing drift in unrelated files
  (`search-runtime-ace-resolver-v1.ts`, `search-runtime-feature-bundle-provider-v1.ts`,
  `live-structural-lane-provider.ts`), consistent with this file's own established pattern of not
  folding unrelated repo-wide typecheck noise into a gate's pass/fail.
- `npx openspec validate parent-atlas-retrieval-fusion-reachability --strict` → **valid.**

`docs/reports/rf6-rrf-fuse-hardening-v1.json` updated in place: `status` →
`PROVEN_SOURCE_AND_TEST`, `tests.executedInThisConnectorSession` → `true` with the real pass
count, `proofBoundary.{typescriptCompileExecuted,vitestExecuted,openspecValidationExecuted}` →
`true` with their real results recorded. **Still explicitly NOT claimed** (matches the report's own
`notClaimed` list, unchanged): RF7 complete, `service.ts` migrated, all RRF owners consolidated,
live route parity proven, production deployment proven. No database/Qdrant/Valkey/Neo4j writes
occurred during this verification pass.

**Next** (per the report's own sequencing at the time this was written — superseded by the corrected,
more granular `RF7-01` through `RF7-09` plan under `RF7-LANE-ALIAS-CONVERGENCE-01` below, which
splits this into a parity-contract proof (`RF7-CONTRACT-PARITY-01`) BEFORE any shared-module
extraction, per external review — do not jump straight to extraction): originally, extract
`SearchRuntime.fuseSearchRuntimeCandidates`'s canonical fusion core into a dependency-light shared
module, have `rrf-fuse.ts`'s compatibility adapter delegate to it, then migrate `service.ts::rrfFusion`
next. `RF7` remains `BLOCKED` until that shared-module extraction is actually done — this gate
proves the interim hardening is real, not that RF7's convergence work has started.

## RF7-LANE-ALIAS-CONVERGENCE-01 — `PROVEN_ZERO_BEHAVIOR_CHANGE` (2026-09-06, renamed from
`RF7-CANONICAL-FUSION-MODULE-01` per external review — see correction below)

**Correction to this milestone's own name** (external review, 2026-09-06): the original name,
`RF7-CANONICAL-FUSION-MODULE-01, first slice`, overstated what was actually done — it implied
progress toward the canonical fusion *module* (the aggregation core), when what was actually proven
is narrower and doesn't require that claim: two independently-maintained lane-alias equivalence
tables were converged into one, with a live-verified zero-behavior-change proof. Renamed to
`RF7-LANE-ALIAS-CONVERGENCE-01` to name exactly what was proven, no more. The canonical fusion core
itself remains split between `SearchRuntime` and `rrf-fuse.ts` and is NOT claimed complete anywhere
in this entry.

**Did not attempt the full canonical fusion module in one pass.** `fuseSearchRuntimeCandidates`
(`search-runtime.ts`, typed `Candidate[]` in / `FusedCandidate[]` out, closed 7-lane
`LogicalRetrievalLane` union) and `reciprocalRankFusion` (`rrf-fuse.ts`, generic weighted
`lanes: Array<{lane, hits}>` in / `FusedHit[]` out, open legacy vocabulary including
`topology`/`authority`/`dispatcher`) have genuinely different input/output shapes and lane
vocabularies — forcing them onto one shared aggregation core right now would be exactly the
"premature shared-helper extraction risks centralizing the wrong abstraction" failure this
change's own governance section already warns about. Not done.

**Why the alias collapse is semantically right, not just tidy** (external review): RRF treats each
input ranking as an independent contribution and sums rank-derived contributions for documents
appearing across those rankings — this is exactly how Qdrant's own RRF implementation works,
including optional per-ranking weights, and Qdrant's own guidance treats RRF as fusion of
*genuinely distinct* retrieval signals (e.g. dense vs. sparse), not a mechanism for multiplying
equivalent implementations of the same signal. So: Qdrant/TurboVec/cuVS/CAGRA all being one logical
dense-lane vote (not four independent RRF votes) isn't an implementation convenience, it's the
correct application of RRF's own semantics. This is the invariant `RF7-LANE-ALIAS-CONVERGENCE-01`
encodes.

**What was genuinely, safely extractable**: both files independently hand-maintained the same
dense/lexical executor-alias equivalence-class list (`dense`/`dense_384`/`dense_768`/`qdrant`/
`qdrant_vector`/`qdrant_768`/`turbovec`/`turbovec_ann`/`cuvs`/`cagra` → one logical `dense` vote;
`bm25`/`postgres_trigram`/`lexical` → one logical `lexical` vote) — two independently-maintained
copies of the same data that could silently drift apart on a future edit to only one file, exactly
the duplication-prevention failure mode root CLAUDE.md documents. Extracted this alias data (not
the aggregation algorithm) into `src/lib/server/retrieval/retrieval-lane-aliases.ts`.

**Renamed 2026-09-06 (same day, follow-on cleanup)**: the file was originally called
`dense-lane-aliases.ts` and exported two boolean helpers (`isDenseLaneAlias()`,
`isLexicalLaneAlias()`). Per the review: that name became misleading once the file also carried
lexical aliases, and continuing that pattern would slowly recreate per-caller `isXAlias()` helpers
scattered everywhere — exactly the duplication this module exists to prevent. Renamed to
`retrieval-lane-aliases.ts` and replaced the two boolean helpers with one semantic contract:
`export type CanonicalFusionLane = 'dense' | 'lexical' | 'exact' | 'ast' | 'bm42' | 'graph' | 'other'`
and `export function normalizeRetrievalLane(value: string): CanonicalFusionLane | undefined`. Note
the type is a forward-declared superset of every logical fusion lane this repo will eventually need
to name; the function itself only actually classifies `dense`/`lexical` today (the two lanes with
real alias data) and returns `undefined` for everything else — callers keep their own remaining
lane-classification logic (`exact_symbol`, `ast_tree`, `bm42`, topology/authority/dispatcher, etc.)
exactly as before. `rrf-fuse.ts::toLogicalLaneName()` and `search-runtime.ts::getFusionLogicalLane()`
both updated to the new import and API. The old `dense-lane-aliases.ts` file (never committed to
git) was deleted after confirming via `grep -rln "dense-lane-aliases" src tests scripts` that no
other reference remained.

**Verified, not assumed (both the original extraction and the rename)**: reran the same 3-file RF6
regression suite (`src/lib/server/retrieval/__tests__/{rf6-live-replay-01,rrf-split,search-runtime-
fusion}.test.ts`) after both changes — still 31/31 pass, zero change. `npx tsgo --noEmit` — 75
pre-existing errors both before and after the rename (77 at the original extraction, since 2 were
independently fixed by the Firecrawl work earlier in this session), zero new ones, none in
`retrieval-lane-aliases.ts`, `rrf-fuse.ts`, or `search-runtime.ts`. No database/Qdrant/Valkey/Neo4j
writes.

**Explicitly NOT claimed**: full RF7 canonical fusion module, `rrf-fuse.ts` delegating its
aggregation logic to `SearchRuntime`, `service.ts::rrfFusion` migration, RF7 complete. This is one
narrow, verified DRY fix on shared *data*, not the aggregation-core consolidation RF7 actually
requires — that remains open, and per this change's own governance should not be attempted as a
single large refactor given how much the two callers' shapes actually diverge.

### RF7 next step is a parity contract, not extraction (external review, 2026-09-06 — planned, not started)

Before extracting a shared fusion kernel, define the smallest neutral input representation both
existing implementations can project into **without changing their public APIs**:

```typescript
interface FusionContributionV1 {
  canonicalId: string;
  logicalLane: CanonicalFusionLane;
  rank: number;
  weight: number;
  executorId: string;
  provenanceRefs: string[];
}
```

`SearchRuntime`'s `Candidate` shape gets an adapter-only projection into `FusionContributionV1[]`;
`rrf-fuse.ts`'s weighted lane arrays get their own adapter-only projection. **Neither
implementation executes through this type yet** — it exists first for differential proofs.

**`RF7-CONTRACT-PARITY-01`** (planned, not started): build fixtures covering (1) the same canonical
ID returned by two different dense executors, (2) the same canonical ID appearing twice within one
lexical lane, (3) a dense+lexical hit for the same candidate, (4) a candidate appearing in only one
lane, (5) missing canonical identity, (6) weighted lanes, (7) tied ranks, (8) executor provenance.
Compare `SearchRuntime`'s current output vs. the normalized-contribution-model projection, and
`rrf-fuse.ts`'s current output vs. its own normalized-contribution-model projection. Measure:
canonical identity set, logical lane set, vote count, rank ordering, provenance retention.
**Observation only** — if both current owners reduce cleanly to the same semantics, that's evidence
extraction is safe; if they don't, that's the exact remaining RF7 incompatibility, discovered before
touching production behavior.

**Only after that parity proof passes** would `retrieval-fusion-core-v1.ts` be created, with a
deliberately tiny responsibility: `fuseCanonicalContributions(contributions: readonly
FusionContributionV1[], options: FusionOptionsV1): FusedContributionV1[]` — no Qdrant/Postgres/
SearchRuntime/CandidateFeatureSnapshot/ACE/SvelteKit/database/HTTP imports. It knows only: canonical
identity, logical lane, rank, weight, same-lane dedup, RRF contribution, provenance. Migration order
after that: `FusionCoreV1` → `SearchRuntime` adapter → `rrf-fuse.ts` adapter →
`service.ts::rrfFusion` migration → bounded live replay.

**Hard invariant — do not change the RRF constant during this convergence work**: Qdrant's own RRF
uses a parameterizable constant, defaulting to `k=2` — different from the `k=60` often cited from
the original literature. Whatever `k`, rank-indexing convention, and tie-handling this repo's
existing implementations currently use MUST be preserved through extraction, never silently switched
to a different default. Record it explicitly in a receipt:
```
fusionMethod: RRF
rankBase: <current>
k: <current>
weightSemantics: <current>
sameLaneDedup: strongest_contribution
crossLaneFusion: sum
```
This makes a future "does Qdrant's own server-side RRF actually match ours" comparison testable
rather than assumed.

**Architectural conclusion (not a task, a boundary statement)**: Qdrant's Query API can now perform
RRF (including weighted RRF and hybrid dense/sparse prefetch) natively — but Parent Atlas fusion
ownership should NOT migrate into Qdrant, because this repo fuses signals Qdrant doesn't own
(lexical, AST, exact-symbol, graph, semantic, and eventually an ontology receipt) — Qdrant itself
says it doesn't aim to provide built-in ontologies or knowledge graphs. Qdrant's RRF is a possible
**executor-local optimization**; `SearchRuntime`/`FusionCore` remains the canonical cross-lane
fusion-semantics owner.

**Planned execution order**:
```
RF7-01  rename/generalize lane-alias module     DONE (this entry)
RF7-02  FusionContributionV1                    DONE (2026-09-06)
RF7-03  adapters for both existing owners        DONE (2026-09-06)
RF7-04  differential parity fixtures             DONE, 9/9 observed (2026-09-06)
RF7-05  extract pure fusion core                 not started (blocked on RF7-04's findings, below)
RF7-06  rrf-fuse.ts delegates                     not started
RF7-07  SearchRuntime delegates                   not started
RF7-08  service.ts migration                      not started
RF7-09  bounded live replay                       not started
```

### RF7-02/03/04 results (2026-09-06) — real findings, extraction NOT yet authorized

**Correction to the reviewer's own proposed `CanonicalFusionLane` type before building on it**: the
review proposed `'dense'|'lexical'|'exact'|'ast'|'bm42'|'graph'|'other'` without reading the actual
two callers' code. Checked against real code first: `search-runtime.ts`'s `LogicalRetrievalLane` is
`'dense'|'lexical'|'exact'|'ast'|'schema'|'rg'|'bm42'` (no `graph`); `rrf-fuse.ts`/`rrf-contract.ts`'s
raw `RrfLaneName` is `'bm42'|'rg'|'dense_384'|'dense_768'|'turbovec'|'topology'|'authority'|
'dispatcher'` (also no `graph`). Widened `CanonicalFusionLane` in `retrieval-lane-aliases.ts` to the
real superset (added `schema`/`rg`, dropped the invented `graph`) before using it in
`FusionContributionV1` — building against an unverified externally-proposed type would have made the
parity fixtures compare against a lane vocabulary that can't represent either caller's real output.

**RF7-02**: `src/lib/server/retrieval/fusion-contribution-v1.ts` — the neutral
`FusionContributionV1` interface (`canonicalId`, `logicalLane`, `rank`, `weight`, `executorId`,
`provenanceRefs`), consumed only by adapters/tests, never by production code.

**RF7-03**: `src/lib/server/retrieval/fusion-contribution-adapters.ts` —
`projectSearchRuntimeCandidatesToContributions()` and `projectRrfLanesToContributions()`. Verified
against real code, not guessed: `SearchRuntime.fuseSearchRuntimeCandidates` has NO per-lane
weighting (uniform weight 1 for every contribution); `rrf-fuse.ts::reciprocalRankFusion` DOES
support per-lane weighting and defaults `k = 60` (the literature-standard RRF constant, confirmed
via its function signature default parameter — NOT Qdrant's own `k = 2` default). This `k = 60`
default is the concrete value the "don't change the RRF constant during RF7" invariant above
protects. `canonicalId` in both adapters uses a deliberately SIMPLIFIED identity extraction
(`symbolVersionId ?? packetKey ?? canonicalChunkId ?? id`), not a reproduction of
`search-runtime.ts`'s private (unexported) `getRevisionQualifiedFusionIdentityKey`/
`getFusionBackendIdentityKey` canonical/degraded scheme — documented as an intentional
simplification in the adapter's own file header, not an oversight.

**RF7-04**: `src/lib/server/retrieval/__tests__/rf7-contract-parity-01.test.ts` — 8 scenarios per
the review's own list, plus 1 cross-check. **9/9 pass, but "pass" here means each scenario's
observation matched what was predicted from reading the real code, not that the two callers are
semantically identical** — several real, confirmed divergences were found and are asserted
explicitly, not glossed over:
- **SearchRuntime has no weighting; rrf-fuse.ts does** (Scenario 6) — confirmed via
  `fuseSearchRuntimeCandidates`'s source (no `weight` parameter anywhere) vs.
  `reciprocalRankFusion`'s signature (`lanes[].weight`, or a weight map). A shared core cannot
  default SearchRuntime's contributions to any weight but 1 without changing its behavior.
- **A caught bug in the adapter itself, not either caller**: the first test run found
  `ast_tree` was not being normalized to `ast` — my adapter's lane-fallback only consulted
  `normalizeRetrievalLane()` (dense/lexical alias data only) and returned the raw `scoreSource`
  string for anything else, missing `search-runtime.ts::getFusionLogicalLane()`'s own
  `exact_symbol -> exact`, `ast_tree -> ast`, `schema -> schema`, `rg_keyword -> rg` switch
  statement. Fixed by adding `fallbackScoreSourceToLane()`, which replicates that switch verbatim
  (verified against the real function's source at `search-runtime.ts` lines ~1250-1260).
- **Real caller behavior gap, not a bug**: `fuseSearchRuntimeCandidates()` filters out candidates
  with empty `packetKey`/`sourceRef` before bucketing (a `valid = candidates.filter(...)` guard);
  the simplified adapter does not replicate this validation step, since RF7-CONTRACT-PARITY-01 is
  scoped to lane/rank/vote semantics, not input validation. Confirmed via a real call to
  `fuseSearchRuntimeCandidates()` in Scenario 5's test — it returns `[]` for the malformed input
  while the adapter still produces one (empty-canonicalId) contribution. Documented, not silently
  reconciled.
- **Real caller behavior gap, not a bug**: tie-breaking on equal scores. The adapter breaks ties by
  input array order (stable sort); the real `fuseSearchRuntimeCandidates()` breaks ties via a
  private `compareIdentityKeys()` function the adapter does not replicate (Scenario 7).

**Conclusion — matches the plan's own gating language, not overclaimed**: this is observation
evidence toward whether extraction is safe, not itself a passing parity proof. The confirmed
weighting-model divergence (SearchRuntime uniform vs. rrf-fuse.ts weighted) is real and must be
designed for explicitly in any future `FusionCoreV1`, not silently defaulted away. `RF7-05`
(extracting the pure fusion core) remains **not started** and **not authorized by this entry** —
per the plan's own governance, a design decision about how a shared core should represent
"a caller with no native weighting" is needed first, not automatic from this test passing.

**Verified**: `npx tsgo --noEmit` — 75 pre-existing errors (unchanged), zero in
`fusion-contribution-v1.ts`, `fusion-contribution-adapters.ts`, or the new test file. RF6 regression
suite re-run after all of this — still 31/31 pass. No database/Qdrant/Valkey/Neo4j writes.

## RF7 - Long-term convergence (explicitly deferred, do not start before RF4-RF6)

- [x] Extract `SearchRuntime.fuseCandidates`'s semantics into a shared, importable canonical
      fusion module (identity-aware, within-lane dedup, one-vote-per-lane, RRF calculation,
      provenance merge) that specialized routes can call instead of reimplementing fusion.

      **PARTIAL — RF7-05 core built and parity-tested, 2026-09-09; NOT wired into either
      production caller yet.** `src/lib/server/retrieval/fusion-core-v1.ts`
      (`fuseContributionsV1()`) is the shared aggregation core the RF7-04 findings called for: it
      takes `FusionContributionV1[]`, enforces one-vote-per-lane (strongest contribution per
      (canonicalId, logicalLane) wins, never summed), sums across lanes, and exposes both required
      design hooks the parity findings identified as needed before extraction — an explicit
      per-contribution `weight` (no invented default; SearchRuntime's uniform-1 stays uniform-1,
      rrf-fuse.ts's real weights stay real) and an optional tie-break `comparator` (defaults to
      score-desc/canonicalId-asc, matching rrf-fuse.ts's shape, since SearchRuntime's real
      `compareIdentityKeys` is private and unexported — a caller migrating to this core must pass
      its own comparator to preserve its exact historical tie-break, not rely on this default).
      `k` defaults to `FUSION_CORE_RRF_K = 60`, the literature-standard constant both existing
      callers already use — never silently overridable by a caller without an explicit `k` option.
      Proven via `src/lib/server/retrieval/__tests__/fusion-core-v1.test.ts` (8 tests, all pass):
      reproduces `rrf-fuse.ts`'s real `fusionScore` for single-lane and cross-lane-sum cases
      (`toBeCloseTo` against the real `reciprocalRankFusion()` output, not just internally
      self-consistent), enforces one-vote-per-lane, and explicitly asserts (rather than hides) the
      two confirmed RF7-04 divergences — weighting and tie-break — so a future migration designs
      for them at the call site instead of the core silently reconciling them.
      **UPDATE 2026-09-09 — RF7-06 done for the 2 highest-breadth non-canonical owners, after
      RF7-09's live replay authorized it.** `rrf-fuse.ts::reciprocalRankFusion()` (commit
      `d1a0b5e7c4`) and `unified-orchestrator.ts`'s `rrf-combiner-utils.ts::combineRRFLanes()`
      (commit `2474ce5678`) both now delegate their cross-lane RRF summation to
      `fuseContributionsV1()`. In both cases the delegation is scoped to the arithmetic step only
      — identity resolution, per-lane metadata/support tracking, and output shape are unchanged;
      `IDENTITY_METADATA_INSUFFICIENT` remains the correct classification for both owners (see
      their entries under RF6 above). `search-runtime.ts::fuseCandidates` itself is the canonical
      reference this core's arithmetic was derived from — it does not need to migrate to itself.
      **Still NOT done**: `service.ts::rrfFusion` was fixed in-place independently (RF6, decision
      already recorded above) rather than migrated to this core, since RF5 (the precondition for
      `delegate-to-canonical-owner`) is only partially landed; `/api/retrieval/rrf`
      (`rrf-fusion.ts`) was explicitly retired as legacy/debug-only rather than migrated. Neither
      needs further RF7-06 work under their recorded decisions.
- [ ] Consolidate the 7+ diverged RRF weight tables into one shared config, once the fusion
      owners that would consume it are themselves converged.
- [x] **RWC-CENSUS-01 — Read-only weight/lane census.** Before any consolidation,
      enumerate every weight source, consumer, raw lane name, application stage,
      policy scope, semantic class, logical-lane mapping, and executor identity.
      Emit `docs/reports/rrf-lane-weight-census-v1.json` with
      `migrationAuthorized=false` unless all mappings are explicit, semantic
      conflicts are zero, executor vote inflation is zero, and caller replay
      evidence exists. No ranking or runtime fusion changes are authorized by
      this census.
- [ ] **RWC-CENSUS-02 — Contract-first admission.** Preserve the distinctions
      `LOGICAL_LANE`, `EXECUTOR_NAME_NOT_LANE`, `RERANK_FEATURE_ONLY`,
      `ROUTING_WEIGHT`, `LEGACY_ALIAS`, and `DIAGNOSTIC_ONLY`; a common numeric
      type or name is not evidence of equivalent semantics.
  - 2026-11-28: the 6 `UNCLASSIFIED` entries were all `laneWeight` literals in
    `atlas/tournament/retrieval-tournament-evaluator-v1.ts` (only its spec imports
    it). Classified as `EVALUATION_ONLY` / `OFFLINE_BENCHMARK` (not a fusion vote).
    Census re-run: 85 sources, 0 unclassified, 0 conflicts
    (`.tmp/review/rrf-lane-weight-census-classified-20261128T063944Z.json`; the
    tracked report was not overwritten; the script now accepts `--output=`).
    Open finding: line 336 multiplies each fighter's `qualityScore` by
    `laneWeight`, so the hybrid-RRF fighter (1.3) is favoured over lexical (1.0)
    before any measurement. Do not use that tournament's ranking as promotion
    evidence until this is removed or justified.
- [x] **RWC-CENSUS-02A — Caller baseline inventory.** Implemented
      `scripts/atlas/audit-rrf-caller-baseline-v1.mjs` and
      `npm run atlas:rrf:caller-baseline` as a production-source-only,
      read-only caller census. The 2026-09-09 run found `callerCount=93`,
      `fusionCallerCount=36`, `unmappedCount=90`, and
      `executorAsLaneCount=2`; no baseline replays were claimed and
      `migrationAuthorized=false`. Report:
      `docs/reports/rrf-caller-baseline-v1.json`. This is evidence of the
      remaining mapping/replay gap, not authorization to consolidate.
- [x] **RWC-CENSUS-02B — Logical-lane alias map.** Implemented the read-only
      `npm run atlas:rrf:alias-map` audit against the existing alias, contract,
      and SearchRuntime vocabularies. The 2026-09-09 run found 15 raw lane
      names mapped to 8 logical lanes, with 0 unmapped names and 2
      executor-as-lane classifications (`postgres_trigram`, `turbovec`).
      One vote per logical lane is retained, but caller replay is still
      required; report: `docs/reports/rrf-logical-lane-alias-map-v1.json`.
- [x] **RWC-CENSUS-03 — Bounded caller replay.** Replayed a deterministic
      three-candidate fixture through the existing legacy compatibility owner
      (`rrf-fuse.ts`) and `SearchRuntime`. Rank order matched, but the result
      remains `FIXTURE_PROVEN` only: weighted arithmetic, live caller parity,
      and identity-envelope parity were not claimed. Report:
      `docs/reports/rrf-bounded-caller-replay-v1.json`. No runtime fusion or
      ranking behavior changed.
      The replay was extended on 2026-09-09 with a weighted `0.75/0.25`
      compatibility fixture; `FusionCoreV1` matched `rrf-fuse.ts` arithmetic
      to `1e-12`. This remains fixture evidence only and does not establish
      live caller or identity-envelope parity.
- [x] **RWC-CENSUS-04 — Real caller identity-envelope audit.** Queried 20
      live points from Qdrant `codebase_chunks_768` read-only. Qdrant was
      reachable, but `0/20` points carried the complete required envelope
      (`packet_key`, `source_ref`, `source_revision`, `workspace_revision`,
      `representation_id`, `representation_revision`). Status remains
      `IDENTITY_ENVELOPE_PARTIAL`; `workspaceRevision` stays `null` and no
      fallback identity is admitted. Report:
      `docs/reports/rrf-real-caller-identity-envelope-v1.json`.
- [x] **RWC-CENSUS-03A — Existing RF7-09 live replay cross-check.** Ran the
      repository's real-Qdrant bounded replay together with the RF7 contract
      parity suite: `11/11` tests passed. This proves the existing
      `rrf-fuse.ts` and `FusionCoreV1` arithmetic for the covered real-data
      unweighted/no-tie cases only. It does not prove weighted-policy parity,
      tie-break parity, or authorize runtime consolidation.
- [x] Implemented `scripts/atlas/audit-rrf-lane-weight-census-v1.mjs` and
      `npm run atlas:rrf:lane-weight:census` as a static, read-only census.
      It records source/line, numeric entries when locally parseable, semantic
      class, application stage, policy scope, and executor-as-lane conflicts.
      It never changes ranking or fusion behavior and always leaves
      `migrationAuthorized=false` pending caller replay evidence.
      Evidence from the 2026-09-09 run: `sourceCount=69`,
      `rawLaneNameCount=3`, `canonicalLaneCount=59`, `unclassifiedCount=6`,
      `executorAsLaneCount=1`, `semanticConflictCount=7`, status
      `CENSUS_COMPLETE_MIGRATION_BLOCKED`; report:
      `docs/reports/rrf-lane-weight-census-v1.json`. The next gate is
      `RWC-CENSUS-02_CALLER_BASELINE_AND_EXPLICIT_LANE_MAPPING`.
- [x] Re-ran `npm run atlas:rrf:lane-weight:census` after the design review.
      Current result remains `CENSUS_COMPLETE_MIGRATION_BLOCKED`: `sourceCount=69`,
      `unclassifiedCount=6`, and `executorAsLaneCount=1`. This confirms the
      census artifact is the correct next read-only gate; it does not authorize
      ranking changes or runtime consolidation.
- [x] Re-ran `npm run atlas:rrf:caller-baseline` as the next read-only gate.
      The current inventory contains `93` callers, `36` fusion callers,
      `90` unmapped callers, and `2` executor-as-lane findings. No runtime
      migration was attempted; `migrationAuthorized=false` remains required.
- [x] Re-ran `npm run atlas:rrf:alias-map`. The current alias census maps
      `15` raw names to `8` logical lanes with `0` unmapped names, but retains
      `2` executor-as-lane findings. Status remains
      `ALIAS_MAP_PARTIAL_MIGRATION_BLOCKED`; aliases do not authorize runtime
      consolidation or create additional RRF votes.
- [x] Re-ran the bounded caller replay on 2026-09-10. Rank order still
      matches (`rankOrderEqual=true`), but the receipt remains
      `CALLER_REPLAY_ORDER_MATCH_PARTIAL`; it does not prove live identity,
      weighted policy convergence, or authorize runtime consolidation.
- [x] Re-ran the lane-weight census on 2026-09-10. The live read-only result
      remains `CENSUS_COMPLETE_MIGRATION_BLOCKED` with `sourceCount=69`,
      `unclassifiedCount=6`, `executorAsLaneCount=1`, and
      `migrationAuthorized=false`; no ranking or fusion code was changed.
- [x] Re-ran the independent caller and alias audits on 2026-09-10. Caller
      inventory remains `93` callers / `36` fusion callers with `90` unmapped
      callers and `2` executor-as-lane findings. Alias inventory maps `15`
      raw names to `8` logical lanes with `0` unmapped names, but retains the
      same `2` executor-as-lane findings. Runtime consolidation remains
      unauthorized pending explicit caller mapping and parity evidence.
- [ ] Re-evaluate whether `service.ts`'s `SearchLaneRegistry` and `unified-orchestrator.ts`'s
      inline lane calls should eventually route through `retrieve-candidates.ts`'s lane set
      instead of maintaining 3 independent lane-execution mechanisms — explicitly not decided
      by this audit, flagged for a future proposal.

## Explicitly out of scope for this change

Per the audit's stop conditions, honored throughout: no GPU/CAGRA/cuGraph work, no ColBERT/
late-interaction work, no semantic-glyph/LOD representation work, no `graphify:daily` run, no
SearchFilter/Qdrant schema changes, no deletion of any RRF implementation. These remain valid
future directions (see session discussion) but are correctly sequenced after RF4-RF6, not before.

## Acceptance criteria

- Every module in the retrieval-fusion family (13+ implementations found, 3 still unclassified)
  has a recorded role and reachability classification, evidence-linked, not assumed from filename.
- The canonical production spine's identity degradation is observable (tagged, not silent) before
  any further RRF/fusion logic is modified on that path.
- No fix claims cross-pipeline coverage it doesn't have — each of the 5 live pipelines' identity
  status is tracked and decided independently until RF7's convergence work is scoped separately.
- The `rrf-integration.ts` fix from earlier in this session remains in place, untouched, and is
  referenced as the proven precedence pattern other fixes should match, not duplicated ad hoc.

## LLAMA-TEST-BOUNDARY-01 (2026-09-06) — `PARTIAL_PROVEN`, corrected proof matrix, not `RETIRED`

A parallel handoff this session proposed retiring stale Ollama-era test mocks in favor of a shared
llama-server chat fixture, with a closing `OLLAMA_TEST_BOUNDARY_RETIRED` proof asserting
`productionDirectOllamaCallers = 0`. That specific field is **false at full-repo scope** and is
corrected here rather than left standing — checked live via `rg -l "ollamaFetch" src --type ts`
(excluding tests): **80+ production files still call `ollamaFetch`**, most plausibly legitimate
per this repo's own hard rule (Ollama is embeddings-only; chat/generation goes through
llama-server) but **not audited file-by-file in this pass** — `productionDirectOllamaCallers = 0`
was an aspirational target, not a verified fact, and root CLAUDE.md's own July 30 "Ollama vs
llama-server Boundary" sweep already names ~20 of these files as still needing conversion from an
earlier pass whose completion status isn't re-verified here either.

**What was actually done and verified, real evidence**:
- Root cause confirmed live, not assumed: `tests/ace-summarize-route.spec.ts` and
  `tests/sse-chat-glossary-metadata.spec.ts` mocked `$lib/server/ollama.js`'s `ollamaFetch` for
  chat/generation, but both routes' real chat calls go through `fetch()` directly against
  llama-server's OpenAI-compatible `/chat/completions` (non-streaming for `/api/ace/summarize`,
  streaming SSE for `/api/sse/chat`). The stale mock never intercepted anything — confirmed by a
  real failure surfacing an actual live-generated LLM response instead of the mocked text, proving
  these "unit" tests were silently making real network calls to whatever llama-server happened to
  be running.
- Built the shared canonical seam the handoff proposed:
  `tests/helpers/mock-llama-server-chat.ts` (`makeLlamaChatCompletionResponse`,
  `makeLlamaStreamResponse`, `matchLlamaChatCompletions`) — covers both call shapes this repo's
  routes actually use.
- `tests/ace-summarize-route.spec.ts`: migrated fully. **4/4 pass** (was 2/4 failing).
- `tests/sse-chat-glossary-metadata.spec.ts`: migrated onto the shared fixture, plus found and
  fixed a second, distinct drift along the way — `model` in persisted metadata now comes straight
  from the request body (`model ?? 'LLM_MODEL_ID'`) with no Ollama-config-derived default, so tests
  that never passed `model` in the body got the literal placeholder string.
  **Corrected 2026-09-06 (re-verification pass)**: this file was concurrently edited by another
  session after the migration above was recorded (`git log` shows commit `732c66f6bb`, "/16
  passing...", landed on top of this work) — the file now has **13 total tests**, not 17. A live
  re-run confirms **12/13 pass**. The originally-recorded "16/17" figure was accurate for the file
  state at the time it was measured but is now stale; recording the current live number instead of
  leaving the stale one standing.
- 1 test (`emits glossary matches in the final SSE metadata payload`) left failing, explicitly
  **not** forced: `mockInsert` called 5 times instead of 2 (re-confirmed live 2026-09-06, same
  assertion still fails the same way), confirmed via a direct test (adding the `model` field did
  not fix it) to be unrelated to the Ollama/llama-server migration — some other drift, not
  diagnosed. Matches this handoff's own "leave alone — unrelated failing test" bucket.

**Corrected `OLLAMA_TEST_BOUNDARY_RETIRED` fields** (real, not the aspirational originals):
```
productionDirectOllamaCallers   = 2 CONFIRMED_LIVE_VIOLATIONS (detective/analyze,
                                   detective/connections — real Ollama :11434 chat calls, no
                                   llama-server routing, unconditional) + 6 CONDITIONALLY_SAFE
                                   (currently routed to llama-server via TurboQuant intercept,
                                   verified live 2026-09-06, but silently fall back to real Ollama
                                   if that intercept's health check or config flag ever flips) out
                                   of 81 files classified by call-site endpoint (see "80-file
                                   ollamaFetch production audit" above; the remaining ~73 files'
                                   ollamaFetch calls target /api/embeddings, /api/embed, or
                                   /api/tags, or go through the safe $lib/server/ollama.js
                                   getOllama*Endpoint() resolvers — not individually re-verified
                                   past the call-site grep classification) — was previously
                                   NOT_AUDITED
llamaServerChatFixtureConsumers = 2 (ace-summarize-route.spec.ts, sse-chat-glossary-metadata.spec.ts)
migratedTestsPassed             = 16/17 (4/4 + 12/13, re-verified live 2026-09-06; corrects an
                                   earlier "20/21" figure that was accurate when first measured but
                                   went stale after a concurrent session's commit changed
                                   sse-chat-glossary-metadata.spec.ts's test count from 17 to 13)
productionCodeChangedForTests   = false for the LLM-boundary migration itself (test files + 1
                                   shared test helper only); separately, 1 production file
                                   (youtube-transcript.ts) was changed for the unrelated Firecrawl
                                   type-safety fix below — not a test-driven change
```

**Done (2026-09-06) — Firecrawl optional-provider centralization**:
- Built `src/lib/server/retrieval/optional-firecrawl-provider.ts` exactly as proposed:
  `loadFirecrawl()` -> dynamic `import('@mendable/firecrawl-js')` (one documented
  `@ts-expect-error`, cached after first call) -> `{status: 'AVAILABLE', FirecrawlCtor}` or
  `{status: 'UNAVAILABLE', reason}`.
- `src/lib/server/retrieval/youtube-transcript.ts` now calls `loadFirecrawl()` instead of its own
  inline dynamic import + `as any` cast; on `UNAVAILABLE` it logs and returns `null` (same runtime
  fallback behavior as before — this call site already had try/catch degradation, so no behavior
  change, only a real type fix).
- Verified via real `tsgo --noEmit`: error count dropped from the established 77-error baseline to
  **76**, and a direct grep of the full error log for `youtube-transcript`/`optional-firecrawl`
  returned zero matches — confirming the target file's `TS2307: Cannot find module` error is gone
  and the new file introduced no new errors.
- **Explicit scope boundary — not claimed**: only this one call site was migrated. The
  `@ts-expect-error` pattern is not swept to any other optional-dependency import elsewhere in the
  repo, and no other file was touched.

**Done (2026-09-06, second instance) — `src/lib/server/research/fastcrawl.ts`**: a full `rg -l
"firecrawl-js" src tests --type ts -i` sweep (prompted by a concurrent-session commit message,
`732c66f6bb`, describing a fix to "a real production bug: literal @mendable/firecrawl-js import
crashing module load" for `ace-context-glossary.spec.ts`) found this file still had a **bare static
`import FirecrawlApp from '@mendable/firecrawl-js'`** at line 1 — worse than the `youtube-transcript.ts`
case above, since a static import throws at Node's ESM module-load time (not just a type error) for
*anything* that transitively imports this file, not only when the Firecrawl code path is actually
invoked. Live-checked: `src/lib/server/tools/handlers/research.ts` imports this file, so any test or
route exercising that handler would have crashed. `ace-context-glossary.spec.ts` currently passes
(2/2, re-verified live) without touching this file — the concurrent commit's fix must have been to a
different crash site, not this one; this bug was still live and undiscovered until this sweep.
- Migrated to the same `loadFirecrawl()` provider, converting `getFirecrawl()` to async and fixing a
  second, smaller bug found along the way: the old code called
  `new (FirecrawlApp as any)(ENV.FIRECRAWL_API_KEY)` (bare string constructor arg) where the real
  Firecrawl SDK — confirmed via the other live call site in `youtube-transcript.ts` — takes
  `{ apiKey: string }`. Fixed to match.
- Widened `optional-firecrawl-provider.ts`'s shared `FirecrawlClient`/`FirecrawlScrapeResult` types
  (added `onlyMainContent?: boolean` to scrape options, `error?: string` to the result, made
  `timeout` optional) since this call site's real usage needed fields the first call site didn't
  exercise — both call sites now share one canonical type, not two divergent ad-hoc ones.
- Verified via real `tsgo --noEmit`: 76 -> **75** errors, zero remaining matches for
  `fastcrawl`/`youtube-transcript`/`optional-firecrawl` in the full error log.
- **Not verified by a test** — no test in `tests/` imports `fastcrawl.ts` or
  `tools/handlers/research.ts` directly (checked via `rg -l`), so this fix's correctness rests on
  the `tsgo` clean pass and matching the sibling call site's real usage, not an executed test.

**Done (2026-09-06) — 80-file `ollamaFetch` production audit, against the CLAUDE.md "Ollama vs
llama-server Boundary" hard rule (Ollama is embeddings-only; all chat/generation must go through
llama-server)**:

Ran `rg -l "ollamaFetch" src --type ts` → 81 files (80 production + 1 test file already counted
elsewhere). Classified by which endpoint each call actually hits, verified live where it mattered
(not just read statically):

```
/api/embeddings or /api/embed  : 36 call sites  -> LEGITIMATE (embeddings-only rule satisfied)
/api/tags                       : 13 call sites  -> BENIGN (Ollama health/model-list probe, not
                                                     covered by the chat/embed boundary rule)
/api/generate or /api/chat, via
  getOllama{Chat,Generation}Endpoint()
  imported from $lib/server/ollama.js  : 16 call sites -> SAFE. Verified `CHAT_BASE_URL` in that
                                                     file resolves `LLAMA_SERVER_URL ??
                                                     TURBOQUANT_URL ?? TURBOQUANT_BASE_URL ??
                                                     'http://127.0.0.1:8090'` — never falls back to
                                                     real Ollama. Function names say "Ollama" but
                                                     the actual URL is always llama-server. Naming
                                                     is misleading but not a functional violation.
1 call site via getOllamaEndpoint()
  imported from $lib/server/utils/
  ollama-endpoint.js                    : re-exports the same safe $lib/server/ollama.js-style
                                                     resolution chain — also safe.
```

**Confirmed live, unmitigated violations (2 files) — real bug, not naming confusion**:
- `src/routes/api/detective/analyze/+server.ts` and
  `src/routes/api/detective/connections/+server.ts` build `${OLLAMA_URL}/api/generate` where
  `OLLAMA_URL = ENV.OLLAMA_BASE_URL`, verified live in `.env` to be `http://127.0.0.1:11434` (real
  Ollama, not llama-server). Both pass `stream: true`.
- `ollamaFetch()`'s own shared TurboQuant-intercept logic (`src/lib/server/ollama.ts:365`,
  `tryTurboQuantIntercept()`) has a documented, deliberate gate: `if (ollamaBody.stream !== false)
  return null;` — its own comment reads *"Only intercepts non-streaming requests (stream: false).
  Streaming stays on Ollama since TurboQuant SSE -> Ollama ndjson conversion is non-trivial."* This
  is an acknowledged design tradeoff by whoever wrote it, not an oversight — but it means these two
  files send real chat-generation requests (`model: LLM_MODEL_ID`, i.e. the canonical chat model
  like `ornith-1.5-9b`) straight to Ollama's `/api/generate`, unconditionally, with no fallback
  check. Per this repo's own "No Ollama model pulls" rule, chat models are never registered in
  Ollama's model store — so this is likely also a **live functional bug** (the request would 404 or
  error against Ollama, not just a policy violation), not verified end-to-end this session (would
  require exercising the live route), but the code path itself is unambiguous.
- **Not fixed this session** — SSE-format translation (Ollama ndjson -> OpenAI-SSE or vice versa)
  is real engineering work the original author already flagged as "non-trivial" in their own
  comment, not a one-line change. Recording rather than rushing a fix into two live streaming
  user-facing endpoints.

**Conditionally-fragile (6 files) — currently safe in practice, verified live, but silently
degrade to real Ollama if a config flag or health check flips**:
- `src/routes/api/summarize/synthesize/+server.ts`, `summarize/analyze/+server.ts`,
  `knowledge/lint/+server.ts`, `generate-cluster-summaries/+server.ts`, `analyze-tag/+server.ts`,
  `analyze-file/+server.ts` — all build `${OLLAMA_URL}/api/generate` or `/api/chat` directly
  (literal `ENV.OLLAMA_BASE_URL`, i.e. `:11434`) but pass `stream: false`, which the
  `tryTurboQuantIntercept()` gate above DOES cover — verified live: `TURBOQUANT_INTERCEPT` env var
  unset (defaults `'true'`), `TURBOQUANT_URL=http://127.0.0.1:8090` configured, and a live
  `curl http://127.0.0.1:8090/health` returned `{"status":"ok"}` at time of audit. So today, these
  6 are actually routed to llama-server via the intercept.
- **The fragility**: if TurboQuant/llama-server ever goes down (the health check is cached 5s) or
  `TURBOQUANT_INTERCEPT=false` is ever set, `tryTurboQuantIntercept()` returns `null` and
  `ollamaFetch()` falls through to the raw `url` argument — real Ollama `:11434` — with the
  **canonical chat model name** in the request body, not an embedding model. This is a silent
  degradation path with no logged warning distinguishing "routed to llama-server" from "fell back
  to Ollama," making a future real-Ollama-chat incident hard to detect from logs alone. Flagged,
  not fixed — hardening this (e.g., logging which path was taken, or hard-failing instead of
  silently hitting Ollama) is a separate, smaller follow-up from the 2 confirmed-broken streaming
  files above.

**Separate structural finding — duplicate endpoint-resolution helpers (11+ definitions)**:
`grep -rn "export function getOllamaEndpoint\|getOllamaChatEndpoint\|getOllamaGenerationEndpoint"`
found the same-named functions independently defined in at least 11 files: `lib/ai/ollama-config.ts`,
`lib/utils/ollama.ts`, `lib/utils/ollama-endpoint.ts`, `lib/utils/endpoints.ts`,
`lib/utils/api-endpoints.ts`, `lib/server/utils/ollama-endpoint.ts`,
`lib/server/services/error-analysis/OllamaService.ts`, `lib/server/ollama.ts` (the one actually
used by the 16 safe call sites above), `lib/server/config/endpoints.ts`,
`lib/server/clients/ollama.ts`, `lib/server/env/endpoints.ts`. At least 2 of these
(`lib/utils/endpoints.ts`, `lib/utils/api-endpoints.ts`) fall back to real Ollama `:11434` /
`http://ollama:11434` if no `TURBOQUANT_URL`/`LLAMA_SERVER_URL` env is set — **not verified this
session whether anything currently imports these two specific risky variants** (the 18
`ollamaFetch`-adjacent call sites checked all resolved to the safe `lib/server/ollama.ts` or
`lib/server/utils/ollama-endpoint.ts` versions). This matches CLAUDE.md's own "Duplication
Prevention" rule almost exactly (N competing owners of one capability) — recorded here as a new,
previously-undocumented instance of that pattern, not remediated (consolidating 11 files down to
one canonical owner is a change with a much larger blast radius than this session's scope).

**Not done** — the ~85-file broader test sweep the original handoff described (auditing
`ollamaFetch` mocks inside test files, as opposed to production call sites) was not attempted this
session; scoped out in favor of the production-code audit above.

**Current RF6 recheck 2026-09-09:** the existing precondition audit reports
`RF6_SEMANTIC_VOTE_PRECONDITIONS_READY`. Direct execution of the focused
SearchRuntime fusion and RF6 replay suites passed **28/28** tests under Vitest
3.2.7. This confirms the one-vote and revision-qualified grouping contract is
still current; it does not authorize broad Qdrant repair or semantic
promotion. No datastore, cache, model, or endpoint writes occurred.

**Retrieval responsibility freeze (2026-09-09):** exact identifiers and
revision-qualified symbols remain the exact lexical authority; PostgreSQL FTS /
`ts_rank_cd` and any BM25 challenger remain ranking evidence, not identity.
Semantic executors such as Qdrant, cuVS, CAGRA, and TurboVec must normalize
inside one logical semantic lane before RRF. RRF combines ranks, not unrelated
raw score scales, and no new BM25 index or retrieval owner is introduced by
this design note.

**Current retrieval-signal recheck 2026-09-10:** the read-only audit returned
`BLOCKED` against `docs/reports/agentic-recommendation-workflow.json`.
Identity was unresolved and lexical, dense, and graph lanes each returned zero
live candidates; only 10 ACE cards were available. This remains diagnostic
evidence, not a retrieval-quality or fusion-authority proof. No writes occurred.

Receipt: `docs/reports/atlas-retrieval-signal-ranking-live-v1.json`.

**RRF identity-envelope recheck 2026-09-10:** the read-only real-caller audit
reached the service, but all `20/20` sampled candidates lacked a complete
identity envelope. Status is `IDENTITY_ENVELOPE_PARTIAL`; fusion authority and
quality promotion remain blocked. No writes occurred.

Receipt: `docs/reports/rrf-real-caller-identity-envelope-v1.json`.

The focused `smoke:rrf` execution was attempted read-only and stopped at
query embedding because `127.0.0.1:11434` refused the connection. This is an
infrastructure/model-endpoint blocker separate from the RRF identity result;
no retrieval or datastore writes occurred.
## RRF-IDENTITY-ENVELOPE-01 recheck (2026-09-10)

- [x] Run the real-caller identity-envelope audit against a 20-result sample.
- [x] Confirm the retrieval caller is reachable.
- [x] Confirm `completeEnvelopeCount=0` and `missingEnvelopeCount=20`.
- [x] Keep fusion authority false and perform no writes; arithmetic/RRF
  behavior cannot be promoted without canonical identity and revision fields.
- [ ] Add or expose the canonical identity envelope at the caller boundary,
  then replay lane deduplication and RRF with one vote per logical lane.

Evidence: `docs/reports/rrf-real-caller-identity-envelope-v1.json`.
Status: `IDENTITY_ENVELOPE_PARTIAL`; first blocker:
`RRF_CANONICAL_IDENTITY_ENVELOPE_MISSING`.
Next gate: `RRF-CURRENT-REPLAY-01` after envelope coverage is proven.
## RETRIEVAL-JUDGMENT-SET-01 binding recheck (2026-09-10)

- [x] Validate the current review pool and evaluation bindings: 60 queued
  queries, 112 evaluation queries, 60 exact-text bindings, and zero unresolved
  bindings.
- [x] Keep the result non-authoritative: `canonicalAuthority=false` and
  `importAllowed=false`; bindings are not a reviewed/sealed judgment set.
- [ ] Obtain reviewer decisions and seal `judgmentRevision` and
  `judgmentSetChecksum` before any retrieval-quality claim or parity promotion.

Evidence: `docs/reports/golden-review-query-binding-audit-v1.json`.
Status: `BINDINGS_COMPLETE`; first blocker: `JUDGMENT_SET_NOT_REVIEWED`.
Next gate: `RETRIEVAL-JUDGMENT-SET-01`.

## RETRIEVAL-JUDGMENT-SET-01 readiness recheck (2026-09-10)

- [x] Validated the current review queue read-only: `60` queries and `313`
      candidate judgments were present.
- [x] Confirmed `0/313` judgments are completed, `313` remain blank, no hard
      negatives are present, and `importAllowed=false`.
- [ ] Keep the judgment set blocked until reviewed grades, reviewer/confidence
      metadata, hard negatives, `judgmentRevision`, and `judgmentSetChecksum`
      are supplied and independently validated.

Evidence: `.tmp/atlas/golden-relevance-review-queue-v1.ndjson` and the
read-only validator output.
Status: `INCOMPLETE_FAIL_CLOSED`; authority=false; databaseWrites=false.
First blocker: `JUDGMENT_SET_NOT_REVIEWED`.
Next gate: reviewer completion and sealed judgment-set validation.

## RRF-CALLER-BASELINE-RECHECK-2026-09-10T22

- [x] Re-ran the read-only RRF caller baseline audit.
- [x] Confirmed `93` callers, `36` fusion callers, `90` unmapped callers,
      and `2` executor-as-lane cases.
- [ ] Keep migration unauthorized; caller mapping, identity-envelope
      coverage, one-vote-per-logical-lane replay, and baseline parity remain
      unproven. No ranking, schema, or data writes occurred.

Evidence: `docs/reports/rrf-caller-baseline-v1.json`.
Status: `CALLER_BASELINE_INCOMPLETE_MIGRATION_BLOCKED`; authority=false;
migrationAuthorized=false; writesPerformed=false.
First blocker: `UNMAPPED_LOGICAL_LANE`.
Next gate: canonical identity-envelope coverage and bounded caller replay.

## RRF-IDENTITY-ENVELOPE-RECHECK-2026-09-14

- [x] Ran the read-only real-caller identity-envelope audit.
- [x] Confirmed the sampled caller path is reachable (`20` callers), but no
  sample has a complete canonical envelope.
- [x] Confirmed field coverage: `source_ref=20`,
  `source_revision=0`, `workspace_revision=0`, and
  `representation_revision=0`.
- [x] Preserved the fail-closed boundary: `authority=false` and
  `writesPerformed=false`; no caller payload or ranking behavior changed.
- [ ] Expose caller-owned canonical identity and revision metadata from the
  existing SearchRuntime/ordinal boundary, then replay a bounded caller set
  before any RRF consolidation.

Status: `IDENTITY_ENVELOPE_PARTIAL_REVISION_FIELDS_MISSING`;
authority=false; migrationAuthorized=false; writesPerformed=false.

Evidence: `docs/reports/rrf-real-caller-identity-envelope-v1.json`.

Next gate: `RRF_CALLER_CANONICAL_REVISION_ENVELOPE_REPLAY`.

## RRF-CALLER-BASELINE-RECHECK-2026-09-14

- [x] Re-ran the read-only caller baseline: `93` callers, `36` fusion
  callers, `90` unmapped references, `0` ambiguous mappings, and `2`
  executor-as-lane classifications.
- [x] Identified both executor-as-lane entries as references inside the live
  `sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts`; this
  is an ownership-classification issue, not evidence that a second fusion
  implementation should be created.
- [x] Ran the focused unified-orchestrator contract suite: `4/4` tests passed.
- [x] Preserved the migration gate: no caller rewrite, ranking change, or
  lane ownership mutation was performed; `writesPerformed=false`.
- [ ] Classify the `90` unmapped callers and resolve whether the two
  executor-as-lane references are internal orchestration or prohibited lane
  ownership before consolidation.

Status: `RRF_FUNCTIONAL_CONTRACT_PROVEN_CALLER_OWNERSHIP_INCOMPLETE`;
authority=false; migrationAuthorized=false; writesPerformed=false.

Evidence: `docs/reports/rrf-caller-baseline-v1.json`;
`sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.spec.ts`.

Next gate: `RRF_CALLER_MAPPING_AND_IDENTITY_ENVELOPE_RECONCILIATION`.

## JUDGMENT-SET-RECHECK-2026-09-10T22

- [x] Re-ran the read-only golden relevance queue validator: `60` queries
      and `313` candidate judgments are present.
- [x] Confirmed `0` completed grades, `313` blank grades, and `0` hard
      negatives; import remains disabled.
- [ ] Keep retrieval quality claims and parity promotion blocked until human
      grades, reviewer/confidence metadata, hard negatives, and a sealed
      judgment revision/checksum exist.

Evidence: `docs/reports/golden-relevance-review-queue-validation-v1.json`.
Status: `INCOMPLETE_FAIL_CLOSED`; canonicalAuthority=false;
databaseWrites=false; importAllowed=false.
First blocker: `JUDGMENT_SET_NOT_REVIEWED`.
Next gate: human review and sealed judgment-set validation.
## RRF-IDENTITY-ENVELOPE-CONTRACT-01 (2026-09-10)

- [x] Added `FusionIdentityEnvelopeV1` to the neutral contribution boundary.
- [x] Added strict completeness validation requiring a strong identity,
  source reference/revision, workspace revision, representation identity and
  revision, and explicit resolution source.
- [x] Populated the envelope in both read-only fusion projection adapters.
- [x] Preserved historical fixture compatibility by keeping the field
  optional; production fusion remains unwired pending live coverage.
- [x] Focused tests pass: 27/27.
- [ ] Prove complete envelope coverage in the live caller and authorize a
  bounded replay before wiring the production fusion owner.

Evidence: `sveltekit-frontend/src/lib/server/retrieval/fusion-contribution-v1.ts`,
`sveltekit-frontend/src/lib/server/retrieval/fusion-contribution-adapters.ts`,
and focused fusion/identity tests.
Status: `CONTRACT_PROVEN`; live authority remains false.
First blocker: `RRF_CANONICAL_IDENTITY_ENVELOPE_MISSING`.
Next gate: `RRF-CURRENT-REPLAY-01`.
### RWC-CENSUS-01 recheck (2026-09-10)

- [x] Re-ran the read-only RRF lane-weight census.
- [x] Confirmed `69` weight sources, `6` unclassified entries, and `1`
      executor incorrectly represented as a lane.
- [ ] Keep migration unauthorized until every weight has explicit semantic
      classification and logical-lane mapping; this audit made no ranking or
      datastore changes.

Evidence: `docs/reports/rrf-lane-weight-census-v1.json`.
Status: `CENSUS_COMPLETE_MIGRATION_BLOCKED`; migrationAuthorized=false;
writesPerformed=false. First blocker: `UNCLASSIFIED_OR_EXECUTOR_AS_LANE`.
Next gate: explicit lane mapping and caller baseline admission.

## CORE-LANE-RECHECK-2026-09-10

- [x] Re-ran the read-only lane census: 69 sources, 6 unclassified entries, and 1 executor-as-lane.
- [ ] Keep migration unauthorized; complete explicit mappings and caller baseline before changing ranking behavior.

Evidence: `docs/reports/rrf-lane-weight-census-v1.json`.
First blocker remains: `UNCLASSIFIED_OR_EXECUTOR_AS_LANE`.

## RRF-CENSUS-LOGICAL-LANE-PROJECTION-2026-09-10

- [x] Added deterministic grouping of classified logical-lane entries to the
      read-only census report, including aliases, source references, and
      `voteCount=1`.
- [ ] Preserve migration blocked: `6` entries remain unclassified and `1`
      remains executor-as-lane; no ranking or caller changes were made.

Evidence: `scripts/atlas/audit-rrf-lane-weight-census-v1.mjs` and
`docs/reports/rrf-lane-weight-census-v1.json`.
Status: `CENSUS_COMPLETE_MIGRATION_BLOCKED`; authority=false;
migrationAuthorized=false; writesPerformed=false.

## JUDGMENT-SET-RECHECK-2026-09-10

- [x] Re-ran the review-queue validator: `60` queries and `313` judgments.
- [ ] Keep quality and parity claims blocked: `0` reviewed judgments,
      `313` blank judgments, and `0` hard negatives.

## RWC-CENSUS-01 RECHECK — 2026-09-10

- [x] Corrected the read-only census to distinguish numeric weight owners
      from reference-only signatures/usages. Reference-only matches remain
      visible as `DIAGNOSTIC_ONLY` and no longer inflate the unmappable-owner
      count.
- [x] Re-ran the census: `69` source matches, `0` unclassified entries, and
      `0` executor-as-lane entries.
- [ ] Keep migration unauthorized: explicit logical-lane mappings, caller
      baselines, identity-envelope parity, and one-vote replay evidence are
      still required before any ranking or runtime consolidation.

Evidence: `scripts/atlas/audit-rrf-lane-weight-census-v1.mjs`,
`docs/reports/rrf-lane-weight-census-v1.json`.
Status: `CENSUS_COMPLETE_MIGRATION_NOT_AUTHORIZED`; migrationAuthorized=false;
writesPerformed=false. The prior unclassified-reference blocker is closed;
the remaining blocker is admission evidence, not arithmetic convergence.

Evidence: `docs/reports/golden-relevance-review-queue-validation-v1.json`.
Status: `INCOMPLETE_FAIL_CLOSED`; canonicalAuthority=false;
databaseWrites=false; importAllowed=false.

## RRF-CALLER-REPLAY-RECEIPT-HARDENING-2026-09-10

- [x] Added top-level replay metrics and an explicit first blocking invariant
      to the bounded caller receipt.
- [x] Re-ran the fixture replay: rank order and weighted arithmetic match.
- [ ] Keep proof at `FIXTURE_PROVEN`; live identity-envelope parity and runtime
      consolidation remain unproven and unauthorized.

Evidence: `scripts/atlas/run-rrf-bounded-caller-replay-v1.mts` and
`docs/reports/rrf-bounded-caller-replay-v1.json`.
Status: `CALLER_REPLAY_ORDER_MATCH_PARTIAL`; authority=false;
migrationAuthorized=false; writesPerformed=false.

## RRF-ALIAS-MAP-RECHECK-2026-09-10

- [x] Re-ran the deterministic logical-lane alias audit after the caller
      census refresh: `15` raw lane names map to `8` logical lanes and
      `unmappedCount=0`.
- [x] Preserved the independent executor-as-lane finding:
      `executorAsLaneCount=2`; alias completeness does not authorize runtime
      consolidation or create extra RRF votes.
- [ ] Keep fusion migration unauthorized until caller-specific baseline,
      canonical identity-envelope coverage, and one-vote replay proof pass.

Evidence: `scripts/atlas/audit-rrf-logical-lane-alias-map-v1.mjs` and
`docs/reports/rrf-logical-lane-alias-map-v1.json`.
Status: `ALIAS_MAP_PARTIAL_MIGRATION_BLOCKED`; authority=false;
migrationAuthorized=false; writesPerformed=false.
First blocker: `EXECUTOR_AS_LANE` plus missing live identity-envelope parity.

## RRF-IDENTITY-ENVELOPE-RECHECK-2026-09-10T2

- [x] Re-ran the read-only real-caller identity-envelope audit; the bounded
      sample was reachable (`20` candidates), but `0` had a complete canonical
      envelope and all `20` were missing required fields.
- [x] Re-ran the caller baseline: `93` callers, `36` fusion callers, `90`
      unmapped callers, and `2` executor-as-lane cases.
- [ ] Keep runtime consolidation and promotion blocked; no ranking or lane
      ownership changes are authorized from this evidence.

Evidence: `docs/reports/rrf-real-caller-identity-envelope-v1.json` and
`docs/reports/rrf-caller-baseline-v1.json`.
Status: `IDENTITY_ENVELOPE_PARTIAL` /
`CALLER_BASELINE_INCOMPLETE_MIGRATION_BLOCKED`; authority=false;
writesPerformed=false.
First blocker: `CANONICAL_IDENTITY_ENVELOPE_MISSING`.
Next gate: populate and independently verify canonical identity/revision

## RRF-CALLER-BASELINE-RECHECK-2026-09-10T21

- [x] Re-ran the read-only caller baseline after the router-role census.
- [x] Confirmed `93` callers and `36` fusion callers.
- [x] Confirmed `90` callers remain unmapped and `2` executor-as-lane cases
      remain; no caller migration or ranking change was performed.
- [ ] Keep migration unauthorized until caller-specific mappings, canonical
      identity-envelope coverage, one-vote-per-logical-lane replay, and
      baseline parity are proven.

Evidence: `docs/reports/rrf-caller-baseline-v1.json`.
Status: `CALLER_BASELINE_INCOMPLETE_MIGRATION_BLOCKED`; authority=false;
migrationAuthorized=false; writesPerformed=false.
First blocker: `UNMAPPED_LOGICAL_LANE`.
Next gate: canonical identity-envelope coverage and bounded caller replay.
metadata for a bounded caller cohort, then replay before consolidation.

## JUDGMENT-SET-RECHECK-2026-09-10T2

- [x] Re-ran the read-only review-queue validator: `60` queries and `313`
      judgments were present.
- [x] Confirmed the queue is structurally valid but not admissible: `0`
      completed grades, `313` blank grades, and `0` hard negatives.
- [ ] Keep retrieval quality and parity promotion blocked; no proxy or model-
      generated judgments may be imported as reviewed truth.

Evidence: `docs/reports/golden-relevance-review-queue-validation-v1.json`.
Status: `INCOMPLETE_FAIL_CLOSED`; authority=false; databaseWrites=false;
importAllowed=false.
First blocker: `JUDGMENT_SET_NOT_REVIEWED`.
Next gate: independent human review of the bounded query set, including hard
negative cases, then seal the judgment checksum.

## JUDGMENT-SET-RECHECK-2026-09-10T21

- [x] Re-ran the review-queue validator read-only: `60` queries and `313`
      candidate judgments are present.
- [x] Confirmed `0/313` completed grades, `313` blank grades, and `0` hard
      negatives; import remains fail-closed.
- [ ] Keep retrieval-quality and parity promotion blocked until human review,
      reviewer/confidence metadata, hard negatives, `judgmentRevision`, and
      `judgmentSetChecksum` are sealed. No judgment import occurred.

Evidence: `docs/reports/golden-relevance-review-queue-validation-v1.json`.
Status: `INCOMPLETE_FAIL_CLOSED`; canonicalAuthority=false;
databaseWrites=false; importAllowed=false.
First blocker: `JUDGMENT_SET_NOT_REVIEWED`.
Next gate: reviewer completion and sealed judgment-set validation.
### RRF-IDENTITY-ENVELOPE-RECHECK-2026-09-14

- [x] Reran the live-caller identity-envelope audit in read-only mode.
- [x] Confirmed the route is reachable, but all `20/20` sampled callers lack
  the complete revision envelope.
- [ ] [workstation-p15] Bind the existing RRF callers to canonical source/workspace/
  representation revisions through the current SearchRuntime owner; do not
  create a second fusion or identity owner. Defer creating or persisting revision
  fields until after workstation P20; missing identity continues to fail closed.

Status: `IDENTITY_ENVELOPE_PARTIAL`; `authority=false`; `writesPerformed=false`.
Evidence: `docs/reports/rrf-real-caller-identity-envelope-v1.json`.
- [ ] CANONICAL-IDENTITY-V1 POINTER (2026-09-21): canonical object identity (symbol/file/chunk discriminants, mandatory workspaceRevision + sourceRevision, no 'unknown'/latest-row inference, representation/execution/transport ids and CandidateOrdinal are NOT canonical identity) is owned by `CANONICAL-IDENTITY-V1-SPEC-01` in `openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md`. This change SHALL reference that contract and not define its own identity rules; it may add representation-, execution-, feature-, cache-, transport- or projection-specific identities only. Pointer only; no scope change here. Spec status: SPEC_DRAFT (not signed off).

### P15 bounded SearchRuntime fusion proof cross-reference — 2026-10-16

`docs/reports/p14-p15-p19-cache-fusion-policy-receipt-v1.json` records
exact RRF arithmetic and one vote per logical lane for a two-candidate fixture
through the existing `fuseSearchRuntimeCandidates` owner. This proves the
bounded fusion contract, not live Postgres/Qdrant retrieval, canonical source
and workspace revision qualification, caller coverage, or ContextManifest
admission. RF5/RF6 and live identity-envelope gates remain open.

### RRF legacy-caller migration preflight — 2026-10-17

- [x] Reconfirmed the Svelte `search-fused` route performs a Legal-AI retrieval:
  Qdrant `legal_documents` dense hits plus PostgreSQL `sparseLegalSearch`, with
  configured 0.6/0.4 weights and its own response/timing contract.
- [x] Reconfirmed the MCP repair tool ranks a different candidate shape across
  Qdrant, lexical, semantic, AST, noun, and path signals with its own weights.
- [ ] Do not replace either caller with the codebase `SearchRuntime` by import
  alone. First define canonical IDs for each retrieval domain, map executor
  aliases to one logical lane, and produce caller-specific output/parity tests
  against the existing behavior. `fusion-core-v1` is a possible shared math
  primitive, not yet proof that either adapter is identity-safe or equivalent.
- [ ] Migrate callers only after the canonical identity envelope and bounded
  caller replay pass; preserve endpoint contracts and one vote per logical lane.

Evidence: `sveltekit-frontend/src/routes/api/rag/search-fused/+server.ts`,
`sveltekit-frontend/src/mcp/tools/repair_tools.ts`,
`sveltekit-frontend/src/lib/server/retrieval/fusion-core-v1.ts`, and the open
identity-envelope tasks above. No caller was changed in this preflight.

## Read-only recommendation loop: needs (2026-11-28)

Script `scripts/atlas/e2e-turbovec-recommendation-readonly-v1.mts` (uncommitted; unverified output; no datastore writes).
Receipts `.tmp/review/e2e-turbovec-recommendation-*.json`; latest `...20261128T080901151Z.json` (`--code-only --live-files`).
- 10 questions, corpus-oracle tie-aware recall@10: PG18 HNSW 0.98, TurboVec k=100 + rescore 0.78. Latency is cache-dependent. Keep PG18 HNSW as default candidate; the script still feeds TurboVec into evidence.
- Index stale: newest `indexed_at` 2026-09-15; 39,029/274,428 embedded chunks point to missing files.
- Two model security recommendations on the upload path were false (one from a deleted file; one from a page action that forwards to an API enforcing `getAuthorizedCase`, 404 on no access).

- [ ] RECO-NEED-01: feed evidence from PG18 HNSW by default (or sweep TurboVec shortlist size first).
- [ ] RECO-NEED-02: live-file lane picks one 40-line window per file; it missed the auth call at line 188. Chunk by symbol or allow two windows.
- [ ] RECO-NEED-03: add caller/forwarding context before any "missing check" claim; label such claims unconfirmed.
- [ ] RECO-NEED-04: sentence-level citation support check (today: ID membership only). `<channel|>` still leaks with `enable_thinking:false`; strip is script-side.
- [ ] RECO-NEED-05: label 10+ expected files per question to measure evidence quality, not just ANN recall.
- [ ] RECO-NEED-06: reindex (writes; needs approval; must not write `source_revision` before Phase 20).
- [ ] RECO-NEED-07: API endpoint. Six `/api/*recommend*` routes already exist (`ace`, `admin`, `codebase-index`, `graph`, `recommendations/[userId]`, `.../track`); audit them and extend an owner instead of adding `/api/recommendations`.
- [ ] RECO-NEED-08: static prompt prefix + whole-chunk token budget; reuse `ace/token-aware-context-packer.ts` / `context-prompt-streamer.ts`; measure prefill reuse before claiming it.

### Handoff (2026-11-28, late session)

Latest receipt `.tmp/review/e2e-turbovec-recommendation-20261128T082716976Z.json` (PG18 HNSW evidence, code-only, live files; no degradations; unverified).
- Upload question: answer matches source (`getAuthorizedCase` via `resolveEvidenceCaseId`, 404). Line 188 came from the forwarded-route block; two-window live search alone missed it (RECO-NEED-02 still open).
- Only this one answer was checked against source (RECO-NEED-03/04 stay open). Retired 384-lane code still appears as evidence; `candidate-fusion.ts` still not retrieved.
- Next: RECO-NEED-05 (expected files per question) before more ranking changes.

Operator component list to audit next (not audited in this pass; no claim of wiring):
EmbeddingGemma 2 768 + MRL 512/256/128; latent 256/128 (and "latent512"); Qdrant + RRF (operator wrote "rff"; confirm it is not random Fourier features); msgpack, bytea, CouchDB map/reduce, DuckDB; fusion; RPC packet builder; Arrow IPC + mmap to PyTorch/ATen tensors; WASM, hex registry, `title_id` lookup; retrieval assembler/materializer; OpenAI facade; validator.
Constraints for that audit:
- Operator states "we're using embeddinggemma2". Measured 2026-11-28: Go Retrieval container uses `:8097` `embeddinggemma:latest`; `codebase_chunk_eg2_embeddings` held 1,000 rows against 274,428 EG1 vectors. Treat EG2 as target/challenger until the corpus is re-embedded (writes; needs approval). Never score EG2 queries against EG1 vectors, including MRL prefixes.
- Bulk vectors go in Arrow IPC/mmap/tensors, not JSON or msgpack.
- 2026-11-28 RECO-NEED-05 (labels created, provisional, not human-reviewed): `scripts/atlas/e2e-recommendation-expected-files-v1.json` (5 clear, 5 ambiguous). Any-expected-file-in-top-5 over saved receipts: unfiltered TurboVec 3/10; code-only 4/10; code-only + disk guard 4/10; + live files 8/10 (clear 5/5), same 8/10 with PG18 HNSW or TurboVec evidence; misses q2, q5 (both ambiguous). Related routes did not change the score. Caveats: labels were found by `git grep` (favours the lexical lane) and the lane was built after seeing these questions; a held-out set is still needed. Leave RECO-NEED-05 open until labels are reviewed.

### Pre-compaction review (2026-11-28; read-only; nothing below was run)

TensorRT-RTX (web search summaries of NVIDIA / ONNX Runtime docs; pages not opened):
- `nv_runtime_cache_path` stores run-time compiled kernels, not model structure or weights; pair it with an `EPContext` model. Plugin package needs ONNX Runtime >= 1.24.
- 1.7 notes list lower-memory, faster runtime caching and weights offloading. Offloading is not confirmed as exposed by the ORT plugin; do not plan on it.
- Existing owners: `scripts/atlas/gemma2-onnx-embed-server-v1.py`, `scripts/atlas/compile-eg2-rtx-ep-context-v1.py`. Recorded fresh-process EPContext replay start 14.7 s; earlier uncompiled HTTP tests 65-80 s (different setups). Untested: EPContext served over HTTP, long inputs, sustained batches.
- `simd-bridge/cpp/binding.cc`: simdjson and TensorRT names matched by search only; TensorRT functions not inspected. simdjson affects JSON parsing, not embedding. No simdjson web search was run.

Directory, ETA and task-tracking reuse (rg-level; not run):
- ETA: `sveltekit-frontend/src/lib/utils/progress-eta.ts` (percent complete); `scripts/atlas/lib/phase8_progress.mjs` (`eta_seconds`; fit unchecked).
- Directory: `scripts/atlas/build-directory-metadata-summaries-v1.mjs` (Arrow; needs run id plus feature, package and rollup manifests; input currency unchecked), `build-directory-manifest.mjs`, `lib/directory-intelligence-rollup-v1.mjs`.
- `task_id`: `scripts/agentic/claim-task.mjs`, `release-task-claim.mjs`, `packages/atlas-core/src/queue/coding-task.ts`; owner not established. `kanban_tasks` ~4,514, `analysis_jobs` ~167; tracking the run in either is a write that needs approval.
- Stale, do not embed as directory text: `directory_cluster_checkpoints` (2026-05-17), `file_summaries` (05-17), `directory_context_bindings` (05-14).

- [x] EG2-ETA-01: time ~2,000 current chunks on the TRT EG2 worker, no datastore writes; check free VRAM, leave `:8090` running, reuse an ETA helper, stop the worker. Current estimate for all current chunks (~235k) is ~1-5 h GPU, up to ~20 h, from tiny fixtures; excludes re-chunking, writes and indexing.
  - Result (2026-11-28, EXPERIMENT; no datastore writes): `node scripts/atlas/time-eg2-rtx-epcontext-readonly-v1.mjs` exit 0, HEAD `d3bc3906c29` plus uncommitted script. Receipt `.tmp/review/eg2-rtx-timing-20261128T085226367Z/receipt.json`, sha256 `b8e3d658c3f870610ae0eb59cad953a36618b5ce0337366b8b0333f23e10e7e1`. 2,000 text-matched chunks (2,477 examined: 32 file missing, 445 text changed), batch 8, 42.35 s, 47.23 chunks/s, p95 request 253 ms, 11 truncated at 512 tokens. Profile: 343 RTX node events, 0 CPU. Parity vs CPU `:8094` q8 on 16 inputs (95-4,070 chars): min cosine 0.99993 (not same-graph FP32). Worker ready 20.1 s; min free VRAM 700 MiB (whole GPU, 2 s samples); `:8090` idle at all 10 samples; `:18094` released.
  - Projection for 235,399 chunks: about 1.4 h embedding only; excludes re-chunking, writes, indexing, startup, retries. Not measured: runs longer than 42 s, concurrent `:8090` load, batch > 8, retrieval quality vs EG1.
- Operator decision (2026-11-28): do not run the EG2 vs EG1 comparison. This supersedes earlier "next step" notes that propose it. Retrieval quality of EG2 stays unmeasured. This decision does not approve re-embedding, database writes or a search cutover.
- Update (2026-11-28): the comparison is deferred, not dropped. Proposed timing: after EG2 vectors exist for the current chunks, before search switches to EG2. Do not run it earlier.

### Correction to EG2-ETA-01 sample (2026-11-28; read-only recheck of the same 2,477 rows)
`time-eg2-rtx-epcontext-readonly-v1.mjs` fell back to `sveltekit-frontend/<path>` when a path was absent, so "2,000 text-matched, 32 missing, 445 changed" is wrong. Exact indexed path: 1,780 match (71.9%), 343 present but chunk text not found, 354 absent (14.3%; of those, 220 match under the fallback, 100 do not, 32 have no fallback file). 2 changed-at-exact rows also matched the fallback. So about 11% of the timed inputs came from paths that do not exist as indexed. Throughput is still a measure on real chunk text; it is not a measure on a strictly current cohort. Whether fallback matches duplicate `sveltekit-frontend/` rows is unchecked. Exact-path estimate: ~197k eligible of 274,428 (sample estimate), ~1.2 h at 47.23/s.

## EG2 re-embed plan (2026-11-28; PLAN ONLY, nothing applied)

Scope: 768-d EG2 document vectors for chunks whose exact indexed path still contains the chunk text. Not in scope: re-chunking, new files, any `codebase_chunk_index` or `source_revision` write, Qdrant, MRL/latent lanes, search cutover.

Existing owners: table `codebase_chunk_eg2_embeddings` (1,000 GGUF-Q8 rows, `embeddinggemma2-q8-challenger`, PK `source_id`), writer `scripts/atlas/build-eg2-index-batch-v1.mts`, preflight `scripts/atlas/audit-eg2-onnx-cohort-preflight-v1.mjs` (last status `BLOCKED_NOT_ADMITTED`), prompt `encodeRetrievalDocument` / `encodeCodeRetrievalQuery`. Earlier gate notes: `parent-atlas-gpu-graph-vector-substrate/tasks.md` (EG2 ONNX cohort preflight).

- [ ] EG2-RE-00 (operator): decide (a) whether a disk-text-match cohort is acceptable for this non-canonical challenger, given the preflight gate asks for workspace currentness and a source-qualified cohort and `source_revision` writes are deferred past Phase 20; (b) storage identity; (c) embed before or after a reindex. Do not edit the preflight to make it pass; record the waiver if given.
- [x] EG2-RE-01 manifest (read-only; PROVEN for the recorded disk snapshot only): exact path only; current receipt and token count in the 2026-11-29 refresh below. This does not prove source revision or workspace currentness.
- [ ] EG2-RE-02 storage (DDL; approval): proposed: keep one table; PK -> `(source_id, representation_id, model_revision)`; add nullable `input_sha256`, `input_truncated`; new representation id for FP32 TensorRT EPContext, `model_revision` pinning graph, weights, tokenizer and engine sha256. SQL in `drizzle/manual/`, pre-image of the 1,000 rows, rehearse with ROLLBACK, post-check. Search every reader and `ON CONFLICT (source_id)` writer first and change them together.
- [ ] EG2-RE-03 writer (implementation WIRED; overall gate OPEN): `build-eg2-index-batch-v1.mts` now defaults to dry-run, requires an exact manifest digest and explicit recipe identity, validates exact-path disk text/content/input hashes, uses batch-8 ONNX worker requests only under `--apply`, checks truncation/vector shape/norm, uses short transactions and manifest-bound resume checkpoints, and refuses apply until the recipe-key migration and checksum-pinned exclusive TensorRT-RTX operator profile are supplied. Focused refusal tests and an 8-row read-only dry run passed. Remaining: finalize/pin the complete model identity (graph, weights, tokenizer, EPContext/engine, prompt), verify the ONNX query-vector producer is wired for this same revision, and obtain separate approval for DDL and row writes. No apply run occurred.
- [ ] EG2-RE-04 canary (writes; approval): 1,000 rows; readback count, 768 dims, finite, unit norm, digest match; second run inserts 0; same-input parity sample.
- [ ] EG2-RE-05 full load (writes; separate approval): progress/ETA; pause when `:8090` slots are busy; stop on free VRAM < 500 MiB, parity < 0.999 in periodic samples, or worker CPU node events; stop worker afterwards. Check free disk before (C: 37 GB free; existing table+index ~4 KB/row, so ~0.8 GB plus WAL, extrapolated).
- [ ] EG2-RE-06 index (DDL; approval): partial HNSW for the new recipe, built after load; `maintenance_work_mem` is 64MB, set a session value after checking container memory. Decide on the existing unfiltered HNSW (it slows the load and mixes recipes). Measure recall vs exact.
- [ ] EG2-RE-07 comparison (deferred to here by operator): shared current chunks, held-out questions written by the operator, same filters and k, live-file lane off, pass rule fixed beforehand. Queries use `encodeCodeRetrievalQuery`; record the query executor (CPU Q8 `:8094` differs from the FP32 document artifact).
- [ ] EG2-RE-08 cutover: separate approval and its own plan (query service hosting, new-chunk writes, rollback). EG1 stays canonical until then.

### EG2 re-embed: decisions and step 1 (2026-11-28)
- [x] EG2-RE-00 operator accepted the three recommendations ("accept it"): (a) disk-text-match cohort allowed for this non-canonical challenger only; not source-authority proof, no promotion, preflight not edited; (b) composite identity `(source_id, representation_id, model_revision)`; (c) embed unchanged chunks before any reindex. No DDL or datastore write is approved by this.
- [x] EG2-RE-01 PROVEN (read-only): `npx tsx scripts/atlas/build-eg2-reembed-manifest-readonly-v1.mts` exit 0 (first run exit 1 on newline-only content; fixed), HEAD `d3bc3906c29` plus uncommitted script. Receipt `.tmp/review/eg2-reembed-manifest-20261128T090207640Z/receipt.json`, sha256 `d64776e2caefafd9f2344968ad1c4fec77a2777051d2bd7977e6f7e8405184b2`. 274,428 nonempty rows: **201,587 eligible** (24,012 files), 33,796 chunk text not found, 39,029 absent at exact path, 16 blank. Shared prompt recipe mismatches: 0. Over 8,000 chars: 0. Token truncation NOT measured (`:8094 /tokenize` returned 404); loader must record `truncated_indices`. About 1.2 h embedding at 47.23/s.
- Path finding: `src/...` rows (3,201 files, indexed 2026-04-20..08-29) are largely an older frontend-relative indexing run; 2,819 of those files also have `sveltekit-frontend/` rows. 25,642 absent-path chunks match under `sveltekit-frontend/`; 25,473 belong to files that also have a prefixed row (file-level, not chunk equivalence); 169 chunks in 34 files have none and are excluded. Earlier "deleted files" wording for this population is wrong for those matches; they are stale old-path rows.

### EG2-RE-02 draft and rehearsal (2026-11-28; NOT APPLIED)
- DRY_RUN_PROVEN (rolled back): `sveltekit-frontend/drizzle/manual/20261128_eg2_embeddings_recipe_key_v1.sql` (sha256 52a65c5fbe76ff2c...) and `..._down.sql`. Log, `rehearse.sql`, row pre-image (1,000 rows) and schema pre-image in `.tmp/review/eg2-storage-rehearsal-20261128T090646Z/`. Checks passed: second recipe accepted; rerun inserts 0; old `ON CONFLICT (source_id)` rejected; missing `representation_id` rejected; malformed digest rejected; view per recipe; down refused with two recipes. State lines (row digest, PK, columns/defaults, owner/ACL, view hash) after down and after ROLLBACK equal the starting state. Pre-image loaded into a rolled-back temp table: 1,000 rows, 0 differing on id, vector, model revision, created_at.
- No dependent function, trigger, publication or incoming FK; one view; no other session query on the table at check time. Lock timing under concurrent load not tested. HNSW index untouched.
- [ ] Apply DDL and row writes (separate approval). Writer and read-only challenger query now filter by `(source_id, representation_id, model_revision)`; the writer conflict target is the composite key. The table migration is still only drafted/rehearsed and has not been applied. Before any new-recipe row is loaded, pin the complete ONNX/EPContext artifact identity, prove the matching query-vector producer and pass an exclusive TensorRT-RTX profile with its SHA-256. Then obtain explicit approval for permanent DDL and a bounded canary; no approval is implied by this code preparation.
- Follow-up: path-coverage readers (`analyze-ace-daily-simd-headroom-eg2-v1.py`, `audit-and-enrich-gold-evidence-v1.py`, `index-sveltekit-routes-eg2-onnx-v1.py`) would count any recipe; count-only audits would total both.
- Security note: the working-tree change removes the hardcoded default database URL; it now requires `DATABASE_URL` or an explicit DSN. Keep this as uncommitted code until reviewed with the rest of the EG2 work.

### EG2-RE-03 code-only follow-up (2026-11-28; no data writes)
- Focused Node contract tests: 5/5 passed, including refusal of mixed CPU/TensorRT operator profiles.
- Python challenger-lane tests: 5/5 passed; legacy Q8 query encoding is restricted to its exact recipe, and other recipes require an explicitly matching query-vector revision.
- 8-row writer DRY_RUN: exact manifest SHA `d88ee86fb7932fb7d10d45c0a6b2ea5bd17b6f06a192614c17e0f9b99a0af6f1`; 8/8 source rows and exact disk text matched; inserted 0; embeddings performed 0; receipt `.tmp/review/eg2-index-batch-dryrun-1795858302940.json`.
- Existing timing profile `.tmp/review/eg2-rtx-timing-20261128T085226367Z/ort-profile_2026-11-28_00-52-55_970.json` SHA-256 `53187ca2b63d99f21ffdb21d8946ef2776d868daf433e886f56b2bb8d2e01a20`: 343 TensorRT-RTX node events, 0 CPU node events. This is placement evidence for that timing run, not same-model parity against CPU Q8 and not a recipe identity manifest.
- No schema change, embedding request, canonical/index write, Qdrant write, model comparison, or commit was performed. The timing receipt’s 11 inputs truncated at 512 tokens; the manifest did not premeasure tokenizer counts, so full-load truncation disposition remains open.

### Read-only review (2026-11-28 ~01:31-01:36; another session was editing EG2, eval and live-runner files, so none were edited)
- Eligibility re-run: `.tmp/review/eg2-reembed-manifest-20261128T093133656Z/` vs frozen `...090207640Z`: 201,587 = 201,587; 0 dropped, 0 changed inputs, 0 added. 274,428 differs because 33,796 chunk text not found, 39,029 absent at exact path, 16 blank.
- Frozen trial cohort (first 1,000 manifest rows; 948 files; all still eligible): `.tmp/review/eg2-reembed-manifest-20261128T090207640Z/tournament-cohort-1000.ndjson`, sha256 `0e95f3c412d08b4b90cf38493ee2e503170ff3abdf0d4f0a01c1c6899248fe08`. No tournament run. `.venv-eg2-gpu` lists only CPU/Azure providers before plugin registration (no CUDA EP there; other envs unchecked).
- Tests at 01:33: 18 pytest (label + EG2 lane) and 5 loader helper tests passed; files kept changing afterwards.
- Migration SQL unchanged since rehearsal (up `52a65c5f...`, down `a4118fec...`). Not tested in a separate scratch database; second apply fails the precheck by design (not exercised).
- `e2e-fixture-request-receipt-v1.mjs` is a two-Vitest fixture runner (no services). The live runner is `e2e-live-services-fixture-receipt-v1.mjs` (read, not run; modified 01:34:38). In that version, receipt `.tmp/review/e2e-live-services-fixture-receipt-v1.json` (01:24) supports only: EG1 `:8097` embed, direct Qdrant turbo8 query (5), PG18 hydration (5) + grant row count (0), a non-empty `:8090` reply. It overstates: Go Retrieval health only (no search); SearchRuntime never called (`fusionOwner`, `singleSemanticVote` hardcoded); Neo4j HTTP root only (`streamOnly` hardcoded); `:8095` health only; no EG2; BitFrost is an in-memory hash; `contractVerified` hardcoded; EG1 `numericalParity` is a length check; Headroom failed yet `degraded` is empty; reply cited no source; grant count is not actor/active scoped; fixed output path is overwritten.
- [ ] E2E-LIVE-01 (2026-11-28): `scripts/atlas/e2e-live-services-fixture-receipt-v1.mjs` exercises bounded live operations and writes unique timestamped receipts. Latest run: `.tmp/review/e2e-live-services-fixture-receipt-2026-11-28T09-59-17-299Z.json` (`verified: false`, `activeGrants: 0`, `hydratedCount: 5`, `citedSourceRefs: ["scripts/atlas/classify-rrf-callers-v1.mjs"]`, `degraded: ["go_retrieval_zero_chunks", "headroom_8787_unavailable"]`). Those component calls do not prove the complete authorized retrieval/context path.
- [ ] EG2-READINESS-GATE (2026-11-28): Step 0 loader guards (`verifyGpuRunV1`, `fallback_to_cpu=false`, ONNX/weights/tokenizer/engine SHA-256 checks, `:8090` busy pause, VRAM floor, periodic parity) + zero-work resume (`verifyZeroWorkResumeV1`, `EMPTY_MANIFEST_VERIFIED`/`ZERO_WORK_VERIFIED`) verified (`eg2-reembed-batch-v1.test.mjs`: `15/15 passed`; Python EG2/domain suites: `20/20 passed`). Step 1 `bench-turbovec-vs-pg18-e2e-v1.mjs` updated to `:8791/search` (`.tmp/review/turbovec-vs-pg18-e2e-2026-11-28T100313730Z.json`). Step 3 scratch-schema DDL up/down rehearsal passed (`upPk: PRIMARY KEY (source_id, representation_id, model_revision)`, `badShaRejected: true`, `downPk: PRIMARY KEY (source_id)`, `rolledBack: true`).
- [x] SIMD-BRIDGE-AVX2-01 (2026-11-28): Preserved baseline `/O2` + per-file `/arch:AVX2` (`nes_lut_avx2.cc`), fixed fallback Node-API constants (`napi_generic_failure = 9`, `napi_string = 4`), added CPUID/XGETBV-guarded AVX2 `batch_cosine_dot_norm_avx2_tu` for `batchCosineTopKMasked` (`cpu_masked_bitset_avx2` `0.2907 ms` vs native C++ scalar `1.5619 ms` = `5.37x`, `maxScoreDiff: 0`) + `nes_lut_runtime_supports_avx512f`, fixed `slerpEmbeddings` near-antipodal second-vector tangent & antipodal fallback in `manifold_interpolate.cc` (matching `hypersphere_isoquant4_helpers_v1.py`), added forward+inverse `rotate4dQuaternions`, `hilbert4dEncode`, `hammingRangeFilter` + Python 6-state Session-105 HMM repair & pairwise ranking MLP (`adaptive_hmm_quaternion_hilbert_v1.py`), and `hilbert-4d-hamming128-bridge-v1.ts` reusing `hilbertIndexND`. Rebuilt `tensorrt_bridge.node` into `.tmp/build/simd-bridge-avx2-audit/Release/tensorrt_bridge.node` (`.tmp/review/tensorrt-bridge-avx2-audit-receipt.json`).
- [ ] AQFB-GO-DIAG-01 (2026-11-28): `qfb_aten_view.h` (`AlignedQuantizedPacketV1`, 64B, `dims` `128/256/512`) and `services/go-retrieval-service/main.go` (`buildCodebaseStageTrace` initializes `PGReconciledCount: 0` because `SearchRuntime` owns PG18 reconciliation) audited; do not switch `QDRANT_COLLECTION` from `codebase_chunks_768` (`328,468`) to `codebase_chunks_768_turbo8` (`5,000`) or change AQFB interpretation without explicit operator approval and Python/C++ byte-parity tests.
- Code-only follow-up (2026-11-28): Go Retrieval HTTP adapter now carries request/task/run/workspace/source/representation/model identity and deadline/cancellation, reports structured lane outcomes, and rejects server model-revision mismatch before searching. SearchRuntime passes this only with a validated grant and trusted model identity. Go unit suite passed; focused Vitest passed 34/34. This is contract proof only: no service was called/restarted, current Go container still needs an EG2-configured query embedder and aligned EG2 collection, and live grant/source authority are absent. E2E-LIVE-01 remains open.
- Read-only gate refresh (2026-11-28T23:38:53Z): `.tmp/review/graphrag-workspace-gate-20261128T233853Z.json` (`sha256:0bf97e3ea22b05de9706b8b3bee6deae3f36e7091a83be4c0a7a7de59ab3562d`) confirms `source_bindings=0`, `graphify_executions=0`, `grant_rows=0`, and `active_grant_rows=0`; blockers remain `SHELL_OPERATOR_PIN_NOT_BOUND`, `SNAPSHOT_READBACK_NOT_BOUND_TO_ADMISSION`, `NO_EXACT_REVISION_SOURCE_BINDINGS`, and `NO_ACTIVE_GRANTS_FOR_REVISION`.
- Caller alignment correction (2026-11-28): `POST /api/retrieval/search-unified` had generated a random UUID and passed it as `taskId`. No trusted Kanban/OpenSpec task resolver exists on this route, and the route contract test expected no task binding. Removed the fabricated binding and added a test that a client-provided `taskId` is ignored. Go Retrieval stays authorization-blocked until a server-verified task binding is supplied; the generated request/run ID must not stand in for task identity. This is a code/contract correction, not live retrieval proof.
- Not done: loader changes, live runner changes, writer provenance and 384 `ROUTING_PRODUCTION` caller audit, feature-matrix contract, numeric/DAG tournaments, trainer early stopping/regularization.

### EG2 loader re-review (2026-11-28 ~01:38-01:41; 10 files unchanged during checks, checksums compared)
- Tests: 18 pytest + 5 loader helper pass. Frozen 1,000-cohort preview: 1,000/1,000 source-matched, 0 writes (62 s). Table still 1,000 rows, PK `(source_id)`.
- Now present: manifest + digest checks, exact-path disk text check at load and again inside the write transaction, tokenizer-verified truncation, batch 8, per-batch transaction with readback, checkpoint after commit, PK query fixed. Write path never executed.
- Still open before the 1,000 trial: (1) `--gpu-profile` is any caller-supplied file: the earlier timing-run profile and a hand-written one-event JSON both pass `validateExecutionProfileV1`; it is not bound to the running worker, session or model (ORT writes the profile only at worker shutdown, so verify after the run and gate acceptance on it). (2) `fallback_to_cpu=false` from `/health` not required. (3) no ONNX/weights/tokenizer/engine hash check; model revision is free text, worker id is a self-reported string. Before full run: no `:8090` busy pause, VRAM floor or parity check.

### EG2 loader: gates and run safeguards (2026-11-28 ~01:42-01:56; no database writes, migration not applied)
- WIRED, fixture-tested: (1) GPU run record + `--verify-gpu-run` (one profile under the worker's own prefix, newer than run start, TensorRT-RTX-only node events >= embed requests); resume from a checkpoint requires the previous run accepted. (2) `/health` must report `fallback_to_cpu=false`. (3) worker-reported model/tokenizer/engine sha256 must match the checksum-pinned compile receipt; source graph and weights hashed locally; model revision derived. Worker adds `instance_id`; current server source defaults full runtime artifact hashing on and emits the manifest digest. The running service has not been restarted and still reports no attestation.
- Run safeguards (fixed thresholds): pause while `:8090` slots are processing (15 min timeout); free VRAM >= 500 MiB checked every 8 batches (not every batch); parity >= 0.999 vs CPU `:8094` q8 (different artifact) on the longest text of every 128th batch, before insert; unreadable probes fail closed; guard URLs loopback only. A busy slot or VRAM drop between checks is not caught mid-batch.
- Final-revision tests: 13 node helper, 18 pytest (13 label + 5 EG2 lane) pass. Frozen 1,000 preview 1,000/1,000, 0 inserted, files unchanged during preview; EG2 table 1,000 rows. sha256: loader `91fff0a634b5215d...`, helper `fc4b2ae1616acb15...`, worker `6b1dc75c6f7ff841...`. Preview does not exercise guards or worker gates.
- Not proven: live worker gates and guards (`--check-worker`, waiting for >= 2,000 MiB free VRAM); write path, resume and idempotency never run. Limits: guards against mistakes, not tampering; a different checkpoint path bypasses the accepted-run requirement; rows commit before the run is accepted.
- Reported bugs checked by source read only (specs not rerun): live runner `pg` import uses `pathToFileURL`; `feature-matrix.ts` now binds `ARRAY[...]::text[]`.

---

## HANDOFF (2026-11-28 02:00) — start here; where earlier sections differ, this one is current

**Git:** commit `13d884e31f9` on `session/2026-11-08-verified-context-live-shadow`, ahead 1, **not pushed**; 32 files, none over 10 MB. ~116 other entries stay uncommitted (several sessions): never `git add -A`. Not committed: `domain_representation_tournament_v1.py`, both e2e receipt runners, the `feature-matrix.ts` fix. This handoff note is uncommitted.

**Pending now:** live check of the three loader gates and run safeguards. At 02:00 it had not started (free VRAM 1,212 MiB; needs >= 2,000; `:18094` closed). A background waiter in the old session gives up after ~40 min and dies with that session. Re-run from the repo root once memory is free (no database writes; leaves `:8090` running):
`node .tmp/review/eg2-loader-livecheck.mjs`
Expected: strict `--check-worker` passes on 8 chunks with 1 parity and 1 VRAM check; verify before worker stop fails, after stop `ACCEPTED`; second verify refused; `ORT_FALLBACK_TO_CPU=1` worker refused with `EG2_WORKER_CPU_FALLBACK_NOT_DISABLED`. Record the actual result here.

**EG2 re-embed state:** `codebase_chunk_eg2_embeddings` 1,000 rows, PK `(source_id)`; migration NOT applied.
- Eligible list 201,587: `.tmp/review/eg2-reembed-manifest-20261128T090207640Z/eligible.ndjson` (sha256 `d88ee86fb7932fb7d10d45c0a6b2ea5bd17b6f06a192614c17e0f9b99a0af6f1`). Trial 1,000: `tournament-cohort-1000.ndjson` beside it (sha256 `0e95f3c412d08b4b90cf38493ee2e503170ff3abdf0d4f0a01c1c6899248fe08`). Compile receipt: `.tmp/review/eg2-rtx-ep-context-20261127/receipt.json`. These are under gitignored `.tmp/`: not in the commit, do not clean.
- Preview (needs `--manifest --manifest-sha256 --representation-id --compile-receipt --compile-receipt-sha256`) passed 1,000/1,000 on the committed loader.
- [ ] Live check above. [ ] Operator approval, stated explicitly, before: fresh backup, DDL apply, 1,000-chunk `--apply` trial, stop worker, `--verify-gpu-run`, rerun expecting 0 inserted. A rerun with the same checkpoint resumes after the last id, so test idempotency with a separate checkpoint path (this skips the accepted-run requirement; verify the first run first). [ ] Full backfill is a separate approval.
- [ ] CPU vs RTX inference-only tournament on the 1,000 cohort. [ ] EG1 vs EG2 quality comparison deferred by operator to after EG2 vectors exist, before any search cutover.
- Throughput ~47 chunks/s (about 1.2 h for 201,587) came from a sample with ~11% fallback-path text; embedding only. CPU figures conflict (0.46/s vs 10.5-13.9/s saved benchmark).

**Labels (human-review gate; read-only queue audit 2026-11-29):** existing `.tmp/review/domain-label-queue-20261128-current-v2.jsonl` has 432 `pending_review` rows, 430 distinct `source_ref`s, 432 valid chunk-content `sha256`s, and zero `gold_label`s. A read-only PG18 join matched all `432/432` queue rows by canonical queue chunk ID, `source_ref`, and the queue's fallback-aware content digest; `329` have both `source_revision` and `workspace_revision`, while `103` lack at least one. The qualified subset spans `325` source revisions but only one historical workspace revision. Its proposal counts are `graph_ontology=44`, `legal_regulatory=43`, `ml_inference=42`, `retrieval_search=65`, `storage_schema=45`, `ui_frontend=90`; proposals remain advisory, not gold. A separate revision-qualified queue is now prepared without overwriting the source queue: `.tmp/review/domain-label-queue-revision-qualified-20261129T005817Z.jsonl`, `329` rows, SHA-256 `96b91af6a37183f7502bbf6be521b790fbdbdcb125c122e6e1d6c69ff14ac28b`; receipt `.tmp/review/domain-label-queue-revision-qualified-20261129T005817Z.receipt.json` confirms `labelsAssigned=0`, `databaseWritesPerformed=false`, `canonicalAuthority=false`, and `currentWorkspaceAdmission=false`. A further read-only lineage check found no exact `chunk_provenance_v1` row for the 103 excluded chunks; 102 have no exact digest-bound workspace/stable-file binding, and one has conflicting workspace-binding tuples. No explicit `atlas_source_aliases` rows apply, so do not repair those revisions by path inference. `scripts/eval/review_domain_labels.py` now preserves source/workspace revisions and content digest in reviewed output; focused regression suite passed `13/13`. Next: conduct blind human review on the qualified queue, keeping suggested classes hidden; do not auto-accept them. The six-class training gate requires at least 200 reviewed rows and 30 per class, with grouped train/validation/test splits and zero source/hash leakage; this does not satisfy the separate 13-query-group retrieval evaluation or prove current workspace admission. The `103` unqualified rows remain excluded from revision-bound training until lineage is repaired.

**Search / E2E:** read-only recommendation script scored 8/10 with provisional agent labels (optimistic; RECO-NEED-05 open: operator review + ~10 held-out questions). Index rows are from <= 2026-09-15. E2E-LIVE-01 open: `e2e-live-services-fixture-receipt-v1.mjs` overstates execution (see 01:31-01:36 review). Do not run the pasted `bench-turbovec-vs-pg18-e2e` script (EG2 queries against EG1 vectors, wrong routes/columns).

**Security follow-ups (operator):** change the Neo4j password: both a value from `.env` and the old hardcoded healthcheck value were printed to the session transcript, and the old one is in git history. An old default database password in `eg2_challenger_lane_v1.py` was also printed (removed from the committed file). Neo4j has not been confirmed recreated with the final compose fix.

**Also open:** historical topology/KMeans writer lineage (candidates only); callers of the 384-D `ROUTING_PRODUCTION` cluster model; crime-scene needs live in `crime-scene-reconstruction/tasks.md`.

**Handoff review (02:01; found by reading the code, not run):**
- [ ] BUG (loader, committed in `13d884e31f9`): an `--apply` run in which every row already exists still opens a GPU run with `embedRequests=0` and stores its `gpuRunPath` in the checkpoint (line 380). Verification refuses such a run (`EG2_GPU_RUN_HAS_NO_EMBED_REQUESTS`), so later applies with that checkpoint are blocked. Fix before the trial: save `gpuRunPath` only when the run has embed requests (keep any still-pending earlier one), add a test. The write path has no test coverage.
- Correction to the idempotency advice above: same cohort manifest + same checkpoint selects 0 entries, so "0 inserted" there proves nothing. A separate checkpoint exercises skip-existing (`target_present`), not the `ON CONFLICT` clause, needs a fresh-profile worker, and hits the bug above.

### Parent Atlas helper integration follow-up (2026-11-28; code-only, no service or store writes)
- **WIRED, fixture-tested:** `/step1/query-intent` now includes `obo_taxonomy_proposal` from the existing `.okf/ontologies/atlas-domain-and-language-terms-v1.obo`; it is explicitly advisory, returns `UNAVAILABLE` when the configured ontology file is absent, and leaves existing intent/domain candidates and OAKLib ownership unchanged. Candidate Top-K now rejects NaN/Inf cosine scores. Focused Python tests: 10 passed (OBO helper, Step 1 router, hypersphere/IsoQuant4); one upstream Starlette deprecation warning.
- **WIRED, unit-tested safety guard:** Go Retrieval now refuses its lossy REST fallback if the requested collection differs from the configured default, any kind/path/extra filter would be dropped, or an active BM25 branch would be lost. A plain unfiltered default-collection vector query may still use REST fallback. Go tests: `go test -count=1 ./...` passed. No live Qdrant/Go call was made; this does not prove collection identity or PG18 reconciliation.
- **SHADOW ONLY / NOT WIRED TO LIVE RETRIEVAL:** `hypersphere_isoquant4_helpers_v1.py` remains a numerical challenger; AQFB `AlignedQuantizedPacketV1` has a different documented ABI and dimensions, so no packet serialization or production candidate lane is claimed. `codebase_chunks_768_turbo8` remains a partial projection; no representation switch, Qdrant upsert, or Go default change. Preserve EG2-only new embeddings and isolate legacy EG1 vectors.
- **Still open:** bind an admitted EG2 corpus/collection to exact PG18 identities and active scoped grants; then add a shadow-only retrieval evaluation that maps IsoQuant4 indices through a frozen candidate-ordinal map and compares recall against FP32. Only after that may an operator-authorized projection or live routing trial be considered.

### Parent Atlas adaptive HMM / SO(4) / locality integration (2026-11-28)
- **PROVEN, local numerical scope:** `rotate4dQuaternions` now dispatches to a baseline scalar oracle, per-file AVX2 TU, or per-file AVX512F TU only after runtime CPU/OS-state checks. The test-only override refuses unsupported backends. On this workstation `getRotate4dBackendInfo()` reported AVX512F; a deterministic 257-row batch passed scalar-vs-AVX2 and scalar-vs-AVX512F with max absolute output/inverse error `2.3841858e-7`, max norm-squared delta `1.8052e-6`, and max adjacent-pair dot delta `1.1142e-6`. Release addon: `.tmp/build/parent-atlas-so4-simd/Release/tensorrt_bridge.node`; full source/binary hashes are in the unique review receipt.
- **PROVEN, SLERP fixture scope:** near-antipodal interpolation follows the actual second-vector tangent (`[1,0,0,0]` to `[-1,1e-4,0,0]` midpoint approximately `[0,1,0,0]`); exact antipodal input uses deterministic orthogonal fallback; endpoint and continuity checks passed. Python and native numerical probes are recorded separately in the receipt.
- **PROVEN, helper contract scope:** recovered Session 105 repair-state meanings are preserved in the six-state advisory detector (identity, structure, lexical, semantic, topology, retrieval); numeric zero PageRank remains present evidence. Four-state cache/residency HMM remains a separate owner. Python helper now rejects non-unit SO(4) quaternions and publishes distinct SO(4), block-Hadamard, and Haar/QR algorithm identities. IsoQuant4 helpers are explicitly not AQFB-byte-compatible.
- **PROVEN, locality proposal scope:** 4D Hilbert filtering reuses `hilbertIndexND`, accepts 4/8/12/16 bits per axis, builds bounded conservative intervals by enumerating small boxes, falls back to full keyspace for oversized covers, then exact-filters coordinates. Exact SHA-256 identities are returned separately from locality keys. Hamming128 proposals now require semantic_768 EG2 revision bindings plus a separate signature-transform revision, cap candidates/Top-K, apply distance radius, and sort deterministically; they remain proposal-only and never add a fusion vote.
- **Verification:** focused Python tests `10/10`; focused Vitest `9/9`; native Release build succeeded; deterministic native AVX2/AVX512F and SLERP probes passed. These are source/build/fixture proofs only. No Qdrant, PG18, Valkey, Neo4j, GraphRAG, Go Retrieval, SearchRuntime, BitFrost, OaKernel, DSPy/RLM, or live cache path was invoked or mutated.
- **Receipt:** `.tmp/review/parent-atlas-hmm-so4-hilbert-hamming-20261128T0751.json` (unique read-only review artifact; includes source and addon SHA-256 values plus native probe output).
- **Still open:** connect verified HMM recommendations and pairwise MLP to the existing offline verified-feedback owner; fit six-state transition/observation parameters only from reviewed trajectories; connect OBO/PFB1/AQFB and revisioned centroid descriptors through existing owners; test Hilbert recall on a frozen revision-qualified topology snapshot; prove Hamming128 scalar/AVX2/AVX512-VPOPCNTDQ parity and Recall@K on an admitted EG2 cohort; verify Go Retrieval/SearchRuntime/BitFrost/DSPy path and single final RRF live; capture Windows source-to-binary build provenance for the release artifact. No canonical writes or production promotion authorized.

### EG2 TensorRT-RTX graph compatibility recovery (2026-11-28; read-only inventory + strict-profile gate)
- **PROVEN, artifact inventory only:** `.tmp/review/eg2-trt-operator-inventory-20261128.json` records the Q8 graph (`model_quantized.onnx`, SHA-256 `d06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953`) and its external weights (`model_quantized.onnx_data`, 313,724,928 bytes, SHA-256 `278a7ff1248c3618e4bd11a607fc54f7bdc7778854230f3956d3f86bd9db4f3b`). It contains 1 `com.microsoft::GatherBlockQuantized` and 146 `com.microsoft::MatMulNBits` nodes, plus 48 `com.microsoft::RotaryEmbedding`, 48 `com.microsoft::SkipSimplifiedLayerNormalization`, and 98 default-domain `SimplifiedLayerNormalization` nodes. Nested graph scopes, opsets, initializer types/shapes/external offsets, quantized-node attributes, tokenizer hash, graph/weights hashes, and inventory checksum are recorded. No external tensors were loaded into memory for the inventory.
- The rejected embedding lookup is `/model/embed_tokens/Gather_Quant`: UINT8 weights `[262144,512]`, FLOAT scales `[262144,16]`, UINT8 zero-points `[262144,16]`, `bits=8`, `block_size=32`, `gather_axis=0`, `quantize_axis=1`. This establishes the input layout, not a validated dequantization implementation. A Gather-only rewrite would leave 146 custom MatMulNBits nodes and the remaining Microsoft ops; do not attempt a generic rewrite or claim this resolves graph compatibility.
- **Separate FP32 evidence:** the checked-in parity receipt is for `model_trt.onnx` SHA-256 `adfeef968ff78ff49bcdea5b850ed98b0cc640b0a610a22fe5a1154a16ba8b1b` with the 1.084-GB FP32 external weights. Its saved profile (`.tmp/atlas/ort-profiles-v1/trt_rtx_op_profile_2026-11-27_18-32-20_203.json`, SHA-256 `ebf42429cd6e26e2e1652b9a07ccbf4b889e550302ea09b82fe71368fd5fdca4`) classifies as one TensorRT-RTX Node event, zero CPU/other/unattributed events, despite CPU appearing in the session provider list. This proves the profiled FP32 graph only; it does not prove execution of the separate Q8 graph. The attached report states 1,066 CPU / 0 RTX events for Q8; that raw profile was not present in this checkout.
- **PROVEN, separate standard-FP32 graph probe:** `.tmp/review/eg2-standard-v1-matched-parity-20261128/receipt.json` (SHA-256 `94b68c081cf7db2de3c5aa90736ee9272e35fe83a315e6e7a01d76cb527c03ea`) ran `model_trt_standard_v1.onnx` (SHA-256 `0d7989e51cebf9bd23a2395419de885c0e17c5241d874689a372867c75a167d1`) with strict TensorRT-RTX provider placement on one 8-token input. The profile has 1 TensorRT-RTX event and 0 CPU, other-provider, or unattributed events; same-input CPU parity was cosine `1.00000001296396`, max absolute difference `3.5611e-05`, with finite unit-normalized 768D outputs. Session providers list CPU as an available provider, but no profiled CPU node event occurred. This is a single short-input graph/runtime proof, not HTTP, batch, long-context, sustained-load, search-quality, or production-routing proof. `cacheFiles` is empty; persistent JIT/AOT cache reuse is not proven.
- **Q8 remains BLOCKED:** `.tmp/review/eg2-q8-strict-probe-20261128/receipt.json` (SHA-256 `c09e259a6d010a7bae738852faf1e57994a6404503b0e0135c9100d215587118`) failed strict session initialization because graph nodes were assigned to CPU after `GatherBlockQuantized` had no TensorRT-RTX plugin. No inference or usable operator profile was produced. Do not promote Q8 or infer Q8 execution from either FP32 receipt.
- **EPContext artifact identity mismatch:** the prior compile receipt `.tmp/review/eg2-rtx-ep-context-20261127/receipt.json` records `model_trt_ctx.onnx` SHA-256 `0a1f0a6aca8204375eb12242d179310df9220c6519c358e0f4007941d38d1416`; the current file hashes to `116288e06a3d19f8029a2ff3f44730f167a6abc7e4dbe622a8a5c980f653fc59`. The current file must not be treated as the receipt-tested AOT artifact until rebuilt/reconciled and independently read back. No rebuild was performed.
- **Resource cleanup:** after the matched probe, `:8090/slots` reported `is_processing=false`, `:18094` was unreachable, and the RTX 3060 Ti reported 2,807 MiB free. No database writes or service restarts occurred.
- **Next gates:** use the reconciled compile-directory bundle documented below. Qualify inputs longer than 512 tokens, sustained load and persistent cache reuse separately. Keep EG2 storage DDL, row writes, Qdrant projection and retrieval cutover separately gated.
- **WIRED, unit-tested strict evidence gate:** the existing benchmark now labels provider placement from ORT Node events and fails the run unless at least one node executed on the requested TensorRT-RTX provider and zero nodes executed on CPU, unknown, or another provider. The existing HTTP worker health response now explicitly returns `gpu_execution_proven=false`, `execution_proof_status=PROFILE_REQUIRED`, and `cutover_eligible=false`; provider registration/session lists alone do not count as execution proof.
- **Live strict Q8 probe, PROVEN FAILURE (not GPU execution):** with `NvTensorRTRTXExecutionProvider` registered, the only requested provider, `session.disable_cpu_ep_fallback=1`, `enable_fallback=False`, and `disable_fallback()` called, ORT refused session creation: `graph nodes are assigned to the default CPU EP, but fallback to CPU EP has been explicitly disabled`. The TensorRT importer logged `GatherBlockQuantized` at `/model/embed_tokens/Gather_Quant`, “Plugin not found,” and that no graph would run on the TensorRT provider. No inference executed and the 260-byte finalized profile has no Node events. Receipt `.tmp/review/eg2-q8-strict-probe-20261128/receipt.json`, SHA-256 `c09e259a6d010a7bae738852faf1e57994a6404503b0e0135c9100d215587118`; the probe created no datastore writes. Before/after VRAM was `8192/4764/3261 MiB` and `8192/4866/3159 MiB`; post-check showed `:8090` idle, `:18094` closed, and `3286 MiB` free.
- **Verification:** ORT 1.32.0 accepted `session.disable_cpu_ep_fallback=1`; `InferenceSession.disable_fallback` exists. Focused profile-classifier tests passed 4/4 (CPU-only, mixed, requested-provider-only, missing/unattributed events); both Python files compiled and scoped `git diff --check` passed. The existing worker was not restarted; the bounded probe instantiated no successful session. RTX execution of the Q8 graph remains **UNPROVEN**.
- **Still open:** inspect every `MatMulNBits` layout/support and the source export route; then choose a matched FP16/FP32 export or a fully validated isolated rewrite. Run strict operator-placement and same-artifact numerical tests only after GPU/`:8090` resource admission; keep CPU Q8 `:8094` intact. No DDL, embeddings, Qdrant projection, routing change, service restart, or promotion was performed.

### EG2 frozen 1,000-chunk EPContext replay (2026-11-28)

- **PROVEN, artifact identity:** the original bundle under `.tmp/review/eg2-rtx-ep-context-20261127/` matches the compile receipt, including the EPContext model (`0a1f0a6a…`), engine (`f77a4fd3…`), and installed provider DLL. Reused this bundle for replay. The different copy under `models/` remains unverified.
- **PROVEN, read-only source checks:** the loader dry run matched all 1,000 frozen entries to PG18 and to chunk text at the exact paths, with zero inserts. Dry-run receipt `.tmp/review/eg2-index-batch-dryrun-1795883512694.json`. Manifest SHA-256 `0e95f3c412d08b4b90cf38493ee2e503170ff3abdf0d4f0a01c1c6899248fe08`. This scope uses normalized text and the formatted input digest. Revision-qualified source admission remains open.
- **PROVEN, read-only HTTP inference:** `node .tmp/review/eg2-loader-frozen1000-1795883581831.mjs` (exit 0, revision `f368491acd4442c261ca4b8356300bc90ce5ecd1` with local edits) ran 125 batches of eight on the verified bundle. Final profile: 125 TensorRT-RTX events and zero other operator events. 3 inputs truncated at 512 tokens. One independent EG2 CPU Q8 sample scored cosine `0.999933043`; the complete CPU comparison remains open. The run sampled at least 1,235 MiB of free VRAM, inserted zero rows and released `:18094`. The `:8090` slot was idle on readback with 3,023 MiB free.
- **WIRED and live checked, profile admission:** loader accepts the empty ORT startup profile, claims the prefix once and verifies the finalized file under its original name. Verification while the worker was running refused with `EG2_GPU_PROFILE_NOT_FINALIZED`. The same verification passed after shutdown, a second acceptance refused with `EEXIST`, and the fallback-enabled control refused with `EG2_WORKER_CPU_FALLBACK_NOT_DISABLED`. Loader helper tests: 15 passed. Loader, helpers, test and worker checksums matched before and after the replay.
- **Timing:** 11.3 s startup and 93.448 s for the guarded 1,000 rows (10.70 chunks/s across DB reads, disk checks, tokenization, HTTP inference and one sampled parity check). At that rate, 201,587 rows would take about 5.23 hours before writes or indexing. The earlier 1.2-hour projection used a GPU-focused timing path with different sampling. Both are short-run measurements.
- **BLOCKED, persistence:** current PG18 preflight `.tmp/review/eg2-onnx-cohort-preflight-1795883639612.json` again returned `BLOCKED_NOT_ADMITTED`, with zero admitted rows and the existing `PRIMARY KEY (source_id)`. The ONNX storage canary, full load, isolated Qdrant projection and live retrieval remain open under the Phase 20 restriction.
- **Report:** `.tmp/review/eg2-loader-gate-check-1795883582031/frozen-1000-replay-summary.json` SHA-256 `297e2fdb58356a258f9064c2c9dc5ae126dbb14a3b5cc4e989d1497072e7ff2a` includes the command, source hashes, and checksums of the raw run, acceptance and profile.

### Native memory registry and Hamming128 parity (2026-11-28)

- **PROVEN on synthetic data, Windows Clang with assertions on:** `atlas_memory_registry_smoke.exe` initially failed duplicate-registration refusal under Clang. Copying the canonical key before moving the descriptor makes the map insertion independent of argument evaluation order. The rebuilt test passed revision-bound registration, digest checks, 64-byte alignment, lease and stale-handle refusal, eviction and reload. For 32,768 Hamming128 candidates, scalar, AVX2 and AVX-512 VPOPCNTDQ matched the byte-wise reference. Automatic dispatch selected AVX2. Timings were informational and taken during other workstation activity.
- Build and executable checksums, command, compiler, source revision and output: `.tmp/review/atlas-hamming128-native-fixed-1795884204753/receipt.json` SHA-256 `52b339382f10bbf1c744c341ea1b89450842d4c5b6486034268c997cc7860f4f`.
- **PROVEN on synthetic data, Node-API and compute worker:** the freshly built addon passed the existing `native_addon_smoke.cjs` suite. The actual compute worker then matched all 4,096 Hamming distances and candidate ordinals against a byte-wise JS oracle on both native AVX2 and the JS scalar fallback. Both refused a truncated packed input with `HAMMING128_PROPOSAL_SHAPE_INVALID`. Evidence: `.tmp/review/atlas-native-napi-hamming-1795884355694/compute-worker-receipt.json` SHA-256 `2f11a1d80e3a9798134d9eeea8c61f6d25a6b2804cc2eee7f15435fd713cec04`. EG2 neighbor recall, GPU kernel parity and live FSM residency remain open.

### Historical EG2 Q8 offline routing tournament (2026-11-28)

- **PROVEN for offline neighbor agreement on the historical GGUF Q8 recipe:** `node .tmp/review/eg2-historical-routing-tournament-1795884679261/run.mjs` read the 1,000 pinned 768D rows in a read-only PG18 transaction. Whole-file groups split into 800 indexed vectors and 200 held-out queries with zero file overlap. Vectors, quantized payloads and learned codebooks stayed in memory. No source or registry writes.
- Against exhaustive 768D cosine neighbors, the renormalized 128D prefix achieved Recall@10 **0.5435**. Applying the existing IsoQuant4 helper to that prefix yielded **0.5200**. Exact rescoring of routed candidates at budgets 64 / 128 / 256 reached **0.5340 / 0.7175 / 0.8770** for spherical KMeans and **0.6815 / 0.8175 / 0.9180** for the 20×20 SOM. These are vector-neighbor measurements on held-out document vectors. Retrieval relevance, ONNX transfer, production cohort admission and latency remain open.
- Receipt with command, model revision, input membership and vector digests, and codebook checksum: `.tmp/review/eg2-historical-routing-tournament-1795884679261/receipt.json` SHA-256 `04931f98a0ef86b53ee21c6b8667b298a4f98243365efb7150575bea8e689220`.
- **PROVEN for packed prefilter recall on the same historical test split:** verified membership and vector digests before comparing 128D, 256D and 512D prefixes. IsoQuant4 used 68, 132 and 260 bytes per candidate, including each scale. Packed Top-10 agreement was 0.5200 / 0.7155 / 0.8275. Shortlisting 128 candidates per query and rescoring them with 768D cosine yielded Recall@10 of 0.9685 / 1.0000 / 1.0000. The prefilter scanned all 800 indexed vectors, so the receipt supports quality at these budgets. It does not measure ANN or native latency. `.tmp/review/eg2-historical-prefix-isoquant-1795884965429/receipt.json` SHA-256 `b1dc550c5a58e0ef5477db683df13c429bf63c16004bc07b7f2a0493f02909e8`.
- **WIRED, fixture-verified packed-mask and scale guards:** vectorized little-endian LSB0 mask decoding in the existing NumPy Top-K helper. It rejects short or oversized mask layouts, nonzero tail bits, invalid K, non-finite quantizer input, and invalid scale layout or values. A 33-row fixture returned ordinals 31 and 32 across a word boundary and refused a tail bit. `py -3.13 -m pytest -q python/tests/test_hypersphere_isoquant4_helpers_v1.py python/tests/test_aqfb_packet_codec_v1.py python/tests/test_hot_warm_cold_fsm_disaggregation_v1.py` returned 7 passed. This checks Python helper and codec behavior. Native packet parity and live residency remain separate.

### EG2 loader indexed source lookup (2026-11-28)

- **PROVEN for read-only lookup:** the 8-ID `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` measured 259.74 ms with `c.id::text = ANY($1::text[])` and 0.172 ms using the indexed UUID predicate. The live loader now uses `c.id = ANY($1::uuid[])` and streams the existing source graph and weights through SHA-256. This change uses the existing index and has no DDL dependency. Plan receipt `.tmp/review/eg2-loader-pg-id-plan-1795883986934.json`, SHA-256 `848b5e9412a7d7d0bb1e94315c44cc0fe516b32e9e90d34ccbfbd00609a4c0cb`.
- The same 1,000-row dry run matched all rows and inserted zero. It took 9.806 seconds inside the loader after artifact hashing, including 635.4 ms of PG18 reads and 9.158 seconds of disk and prompt validation. Earlier dry run: 59.36 seconds. Latest receipt `.tmp/review/eg2-index-batch-dryrun-1795884915859.json`, SHA-256 `54495b1726a5f6ee3269fd0d24d883fcd7ed80b190ea90011d941796e4abf2fb`. Loader, helper and test hashes matched before and after. Loader helper tests: 15 passed. This is dry-run timing. Sustained guarded throughput and full storage load remain open.
- Initial full EG2 CPU Q8 vs RTX comparison ended at its 15-minute harness timeout with 96 of 125 RTX batch requests recorded and zero inserted rows. Both temporary workers released their ports. Its local run record and profiles are retained under `.tmp/review/eg2-frozen-cpu-rtx-1795883945521/` and `.tmp/review/eg2-gpu-runs/`. No full-cohort parity result was emitted by that attempt.
- **PROVEN, 1,000 paired HTTP inputs and operator placement; FAIL, cross-build cosine threshold:** `node .tmp/review/eg2-compare-frozen1000-indexed-1795884809546.mjs` completed 1,000 Q8 CPU and FP32 EPContext RTX pairs. The comparison returned minimum cosine **0.996740690**, mean **0.999928354**, and **3/1,000** below 0.999. Final profiles show 125 TensorRT-RTX events and 133,250 CPU events in their respective exclusive sessions. Three inputs hit the 512-token cap in both workers. The aggregate receipt does not identify which pairs missed the cosine threshold. The loader recorded zero inserts, and both ports were released. Receipt `.tmp/review/eg2-frozen-cpu-rtx-1795884924650/receipt.json` SHA-256 `0ec4b24db15f52a821830e36b72a0a8f9dda1561ae8ee23a22953d61e5ffa23b`.
- Paired HTTP stage sums: 57.965 s RTX and 827.318 s CPU Q8 (about 14.27× less request time on RTX in this interleaved test), plus 7.309 s disk/prompt validation and 0.491 s PostgreSQL reads. These sums exclude graph switching, writes and indexing. They do not certify sustained GPU-only throughput.
- **PROVEN, same-FP32 graph parity on a 16-input long-context subset:** the pinned tokenizer counted all 1,000 prompts. The follow-up uses the eight longest inputs, which include the 664, 572 and 522 token inputs, and eight middle-length controls selected from the same frozen manifest. Both endpoints cap the request at 512 tokens. Minimum cosine **0.999999596**, mean **0.999999916**, all 16 above 0.999, zero inserts. Profiles were exclusive and recorded 2 RTX and 4,560 CPU Node events. Selection receipt `.tmp/review/eg2-long-input-parity-1795885916988/selection-receipt.json` SHA-256 `33c76ddb78e07dde54ec0661494a5259dbeb6778eb7052e246500fd27978560b`. Sorted replay manifest SHA-256 `6a03dd91a87f77956d26b87e200587d461b69b4c8b43bddc6fabd12a119d10b7`. Replay receipt `.tmp/review/eg2-fp32-cpu-rtx-long-1795886029958/receipt.json` SHA-256 `19561fe1f465aade7d05562dc0b0d66376e127ffaa0d19e43f1d8157ec51bc5a`. This does not establish behavior beyond the serving cap or identify the full comparison's Q8 misses.
- **PROVEN, focused Q8 replay scope:** the same 16 inputs passed the Q8 CPU versus FP32 RTX threshold (minimum cosine 0.999921474, zero misses). The selected inputs were rebatched, so the full 1,000-input cross-build failure is still open. Receipt `.tmp/review/eg2-q8-cpu-rtx-long-1795886135866/receipt.json` SHA-256 `30f07a8d75f1154070fe2af011ea817baa0be3750556dd8a67a6476f00445b5b`.

### EG2-ETA-01 updated estimate and setup (2026-11-28)

- **PROVEN for the read-only 1,000-chunk scope:** `node .tmp/review/eg2-loader-gpu-only-indexed-1795886280040.mjs` used the indexed loader, verified EPContext bundle under `.tmp/review/eg2-rtx-ep-context-20261127/`, and the exact-path frozen cohort. Settings: FP32 TensorRT-RTX at `:18094`, batch 8, 512-token cap, 768D, strict CPU-fallback refusal. The loader matched all 1,000 inputs with 3 truncations and zero database inserts. The finalized GPU acceptance records 125 TensorRT-RTX Node events and no CPU Node events. Minimum sampled free VRAM: 1,009 MiB.
- **Updated projection for 201,587 eligible chunks:** 25.646 s of RTX HTTP embedding time per 1,000 gives **about 1 hour 26 minutes** at the measured rate. The guarded loader took 52.368 s per 1,000 (19.10 chunks/s), including source validation and one sampled CPU parity call. That gives **about 2 hours 56 minutes** before persistence, index construction and retries. Both are extrapolations from the frozen cohort. The earlier 1.2-hour number was GPU-only from a different sample that included fallback-path matches. The 5.23-hour number used the older, slower loader.
- Loader receipt: `.tmp/review/eg2-index-batch-checkworker-1795886371015.json` SHA-256 `571d1c585ba6dd1a96052c604d9bea4c7f89ea48ee19c4499b3c5deac4f090dc`. GPU acceptance: `.tmp/review/eg2-gpu-runs/1795886318818-cd18ce49cb2d4b0aa59b68406f60aa3a.json.acceptance.json` SHA-256 `66886d821807d1f55758199779b24ace614e4946184148147e7f096a5d0e865c`. Actual full backfill remains gated on storage and source admission, including the zero-binding and zero-active-grant readback in `.tmp/review/graphrag-workspace-gate-1795886248081.json`.
- The separate EG2 Tree/PPR/multihead notebook run is tracked in `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` under its Colab execution receipt. Its clean-kernel pass covers the notebook scope.

### EG2 exact-path manifest refresh (2026-11-29; read-only)
- `npx tsx scripts/atlas/build-eg2-reembed-manifest-readonly-v1.mts` completed with `writesPerformed=false`, `databaseWrites=0`, `embeddingsPerformed=0`. The candidate snapshot has 274,428 nonblank PG18 rows; 201,528 exact indexed-path text matches across 24,007 files; 33,821 present-but-changed; 39,063 absent at the indexed path; 25,632 absent-path chunks match under `sveltekit-frontend/` and remain excluded; 16 blank; 0 invalid Unicode; 0 recipe mismatches. This supersedes the older 201,587 manifest count because the working files / indexed contents changed between snapshots.
- Tokenizer counted all eligible rows using local `tokenizers` 0.23.3, SHA-256 `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4`, pinned to the EPContext compile receipt. 498 inputs exceed 512 tokens; none exceed the 8,000-character worker limit. Receipt `.tmp/review/eg2-reembed-manifest-20261129T001042415Z/receipt.json`, SHA-256 `41a5b1a62fab74b79f08472a82ad2dd26dc030de8121aeeaf1f49f5167fcf785`. Eligible manifest SHA-256 `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741` (201,528 lines). Readback `.tmp/review/eg2-reembed-manifest-20261129T001042415Z/readback-validation.json`, SHA-256 `d2f40e8c1d4cf33d5a43d1fb9b593379923a5fdd78b43537a1f86764c37d329a`; all three manifest artifact checksums matched.
- The builder SHA-256 recorded in the receipt matches the current script: `5863cba8cdbbab256ae8cbb2cbb3745080791f3c43c4b0b906157748aa897b2e`. A deliberately bad compile receipt was rejected before the DB scan. The exact-path manifest is not workspace-currentness or source-authority proof and does not clear the separate admission gate.
- **Artifact path reconciled for isolated replay:** the same compile receipt and engine hashes were verified, then the temporary worker was explicitly pointed at the verified `.tmp/review/eg2-rtx-ep-context-20261127/model_trt_ctx.onnx`. The separate repository copy remains mismatched (`116288e0...53fc59`); do not load it. This replay does not repair or bless that copy.
- **EG2 exact-bundle CPU/RTX replay (2026-11-29; read-only, 8 exact-path inputs):** CPU `model_trt_standard_v1.onnx` and RTX EPContext used the same FP32 source graph SHA `0d7989e51cebf9bd23a2395419de885c0e17c5241d874689a372867c75a167d1`, external weights SHA `9fd452bfc6916e5a92f080f8dada35598ca4512b21c65897d4c5974d5f9630a2`, and tokenizer SHA `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4`. Every PG18 read was inside a confirmed `REPEATABLE READ READ ONLY` transaction; source IDs/path/content hashes and formatted-input hashes matched the frozen manifest. All 8 outputs were finite, 768D, unit-normalized, and untruncated. Min cosine `0.9999999273`, mean `0.9999999439`, max absolute error `0.00005081`. RTX profile had 1 Node event, exclusively `NvTensorRTRTXExecutionProvider`; session provider list also included CPU, which is not used as placement evidence. Receipt `.tmp/review/eg2-inference-smoke-20261129T002548985Z/epcontext-cpu-rtx-smoke-receipt.json`, SHA-256 `e16eb245fce6021172171fce6f393cf14bf9ac87c5d7d2fa8f191c9c5e38af77`; profile SHA-256 `70cb31f51ffac98422db3f12186e6c9be124977499c8796e79b38adb5979553e`; harness SHA-256 `f66d30fbba31ba69d71c09bfcf85a925de0a3f58d07414278d80b407672a5a36`. Both workers exited 0 and ports `18094/18095` were released; final status readback showed `:8090` idle and 2,724 MiB free. This is a small execution/parity smoke, not a sustained benchmark or retrieval-quality evaluation. EG1-vs-EG2 quality comparison, DDL, row/Qdrant writes, full backfill, and cutover remain unapproved.

### Frozen EG2 CPU/RTX tournament readiness (2026-11-29)
- The frozen 1,000-input cohort `.tmp/review/eg2-reembed-manifest-20261128T090207640Z/tournament-cohort-1000.ndjson` (SHA-256 `0e95f3c412d08b4b90cf38493ee2e503170ff3abdf0d4f0a01c1c6899248fe08`) reconciles 1,000/1,000 IDs, paths, chunk hashes, and formatted-input hashes against the refreshed current manifest (`62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`).
- The paired run refused to start at 1,836 MiB free (2,000 MiB required); `:8090` was idle and `:18094/:18095` were free. No worker started and no database write occurred. Preflight `.tmp/review/eg2-inference-tournament-preflight-20261129T003242Z.json`, SHA-256 `bd60f14855f8f6284880a880ff2603196a8857f1bcf778446444e6acbe543ca8`. Keep the full CPU/RTX tournament open until the live VRAM check passes.
- A GPU-free plan/readback pass then rechecked all 1,000 rows in one `REPEATABLE READ READ ONLY` snapshot: 1,000 returned, 1,000 exact path/chunk-hash matches, and 1,000 formatted-input hash matches. Input-set digest `c5d681ad4d2fd9ae1cacaf90faf94ea739a364516e97ab31e36738c11f6c1637`. No full texts or vectors were persisted; workspace authority/source revision remain unproven. Receipt `.tmp/review/eg2-inference-smoke-20261129T003701907Z/epcontext-cpu-rtx-smoke-receipt.json`, SHA-256 `e1065e76e53124518b4ebd5202262595886dd5ebf685440956f132eb449bbf23`; harness SHA-256 `06fc6e5fdcd3aff1c9b84c2a593eba31465101a282cf404d79630cd9e8965cb3`. VRAM read during plan pass was 1,403 MiB; both inference ports remained free. Re-run the paired inference only after the >=2,000 MiB preflight passes.
- The current read-only workspace gate remains `BLOCKED`: source bindings `0`, Graphify executions `0`, grant rows `0`, active grants `0`; blockers are `SHELL_OPERATOR_PIN_NOT_BOUND`, `SNAPSHOT_READBACK_NOT_BOUND_TO_ADMISSION`, `NO_EXACT_REVISION_SOURCE_BINDINGS`, and `NO_ACTIVE_GRANTS_FOR_REVISION`. Receipt `.tmp/review/graphrag-workspace-gate-20261129T003900Z.json`, SHA-256 `5c9d218b6e73bbb1e0d04c4716dfe912b6f06c5f83d770ab57902b9c248e3cf4`; `writesPerformed=false`. This leaves canonical persistence/backfill gated independently of the local inference tournament.
- **SearchRuntime replay loader check (2026-11-28):** the current `.mts` harness loads through the frontend `tsx` runtime; its `pg` import uses `createRequire` and the SvelteKit `.js` module specifiers resolve. A unique-path read-only replay preflight completed with exit 0 and reported `BLOCKED`, not an end-to-end search: PG18 read-only census saw 1,000 stored EG2 rows / 1 model revision; Go, Qdrant, :8095 and Neo4j health probes responded, but semantic requests were deliberately skipped because no operator pin, exact source bindings or active actor grant were present. `searchRuntime.moduleLoaded=true`, empty-fusion check passed, `authorizedRequestExecuted=false`, `writesPerformed=false`. Receipt `.tmp/review/colab-v3-replay-readback-20261128T164137Z/searchruntime_live_replay_v3.json`, SHA-256 `7ea0b5d6d67241d21894d0a5c9a36f77e6aa23a867fb3d37ffc2086c7b8ff6dc`; nested workspace-gate receipt SHA-256 `2bf6a11b94b24bfc76331b0386de7f3fc7d4f7dee4b60f62f322ac5514c4a5da`; harness SHA-256 `f85584e72ad7134158df694d336ab42a183e6b5c5f056d89eab2e3eca1729ceb`. This resolves only the Node module-loading check; it does not prove Go/Qdrant retrieval, fusion of real candidates, ACE/BitFrost/Headroom, or citations.
- **Prior frozen 1,000-input paired run is not a valid same-artifact parity result:** receipt `.tmp/review/eg2-frozen-cpu-rtx-1795884924650/receipt.json`, SHA-256 `0ec4b24db15f52a821830e36b72a0a8f9dda1561ae8ee23a22953d61e5ffa23b`, reports `1,000/1,000` source-matched inputs, zero inserts, three truncated inputs, and 125 TensorRT-RTX events with zero CPU provider events. It failed the `0.999` min-cosine gate against CPU model SHA `d06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953`, which is the Q8 ONNX artifact, while the RTX worker used the FP32 EPContext recipe. The observed min/mean cosine was `0.9967406897894724 / 0.9999283542498464` with 3 below threshold; because the artifacts differ, this does not isolate TensorRT parity and must not be relabeled a pass. The next valid parity run must use the same FP32 ONNX source weights/tokenizer on CPU and TensorRT, report truncation separately, and preserve the Q8 comparison as a distinct quantization challenger.
- **Fresh GPU preflight (2026-11-29T01:05:46Z):** `nvidia-smi` reported 5,152 MiB free and ports `18094/18095` were free, but `:8090/slots` refused the connection. No worker was started because the required idle-slot check could not be established; do not restart `:8090` under the current lifecycle gate. The paired tournament remains pending both a valid same-artifact CPU reference and a successful resource preflight.

### Current end-to-end EG2 / GraphRAG alignment refresh (2026-11-29)
- **PG18 read-only census:** `codebase_chunk_index=274,465`, populated `content_embedding_768=274,428`, missing summaries `234,159`, non-null `workspace_revision=180,081` across one distinct historical revision; `codebase_chunk_eg2_embeddings=1,000` rows / one model revision; `atlas_actor_workspace_source_grants_v1=0` rows / `0` currently active grants. The PG query ran inside `BEGIN READ ONLY` and rolled back.
- **Qdrant read-only census:** `codebase_chunks_768=328,468` points (768D named content/error/signature, scalar INT8); `codebase_chunks_768_turbo8=5,000` (Turbo8); `codebase_chunks_768_turbo16=76,000`; `codebase_chunks_eg2_768_q8=1,271`. These unequal, mixed-recipe point counts are not an identity or revision reconciliation; do not upsert or switch Go's default collection from these counts.
- **Graph / learning boundary:** the current V4 notebook receipt reports `975` cohort rows, `400` sampled Neo4j edges but only `43` mapped CSR/CSC edges, `0` PG18 `atlas_concepts`, `0` ontology concepts, and `currentRevisionGraphAdmission=BLOCKED`. The existing OBO/OAKLib, GraphRAG compiler, Neo4j projection, NetworkX/PageRank, KMeans/Leiden/Louvain, ACE packet, Arrow/Parquet/DuckDB/MsgPack, and LangExtract owners remain proposal, derived-feature, or transport layers until exact source/revision admission and edge readback pass. Current notebook/RAPIDS/ranker results are challenger evidence; the nested AE and rankers remain `NOT_ADMITTED`, and the HMM has no verified outcome receipts.
- **Current service and GPU limits:** read-only service health showed Go Retrieval, Qdrant, Neo4j, PG18, Redis, `:8095`, and Bifrost responding; optional reranker `:8099` and topology search `:8101` were unavailable. `:8090` status independently confirmed `gemma4-legal-iq4xs-direct.gguf`, idle slot, 1,806 MiB free at `2026-11-29T00:43:23Z`. The documented release action is unsupported because ingress drain/graceful shutdown are absent. Do not stop `:8090`; wait for the >=2,000 MiB floor for RTX inference/build work.
- **Required execution order:** (1) human/operator resolves admitted workspace revision, snapshot readback, exact PG18 source bindings and scoped active grant; (2) regenerate and seal the exact-source EG2 manifest for that admitted revision; (3) after separate storage approval, rehearse/apply the reviewed recipe-key migration and run a bounded EG2 canary with readback; (4) after GPU preflight, complete the frozen CPU/RTX inference tournament, then the approved EG2 cohort run; (5) reconcile PG18 rows to an isolated EG2 Turbo8 projection point-by-point; (6) execute Go Retrieval/gRPC and SearchRuntime with the admitted representation, keeping SearchRuntime the sole final RRF owner; (7) only after graph/source-span reconciliation, run bounded GDS/NetworkX topology/PageRank and GraphRAG proposal/readback; (8) assemble the 4,096-token ACE ContextManifest and then invoke `:8090` for citation-grounded summaries/synthesis. Classification, taxonomy fanout, clustering, HMM/MLP scores, Hilbert/Hamming, and packet/Arrow/MsgPack/CouchDB/DuckDB outputs remain derived/routing aids and cannot bypass admission or create extra semantic votes.
- **No live mutation in this refresh:** no source-revision or grant writes, DDL, EG2 persistence, Qdrant upserts, Neo4j imports, summaries, or model promotion. Preserve the Phase 20 restriction and existing receipts.
- **Fresh gate/resource readback (2026-11-29T01:05:46Z):** GraphRAG gate remains `BLOCKED`; current admission is tournament-only with `graphifyExecutionAuthorized=false`, snapshot readback does not match the admitted revision, PG18 source bindings / Graphify executions / grants / active grants are all `0`, and blockers remain `SHELL_OPERATOR_PIN_NOT_BOUND`, `SNAPSHOT_READBACK_NOT_BOUND_TO_ADMISSION`, `NO_EXACT_REVISION_SOURCE_BINDINGS`, `NO_ACTIVE_GRANTS_FOR_REVISION`. Receipt `.tmp/review/graphrag-workspace-gate-refresh-20261129T010546Z.json`, SHA-256 `6c84eedc4e31d1a3a1978fbe49989bec261948bf40e57907f37827f5e6ad8667`. At the same observation, the RTX 3060 Ti reported 5,152 MiB free and `:18094` was stopped, but `:8090` refused connections; no GPU worker or service was started. This supersedes the prior transient idle-`:8090` sample, not the source/storage admission gates.
- **EG2 artifact-identity helper consolidation (2026-11-28; local changes, not deployed):** Reused `eg2_serving_contract_v1.py` for one deterministic runtime manifest over the text graph, external weights, tokenizer, processor/config files, and adjacent execution engines. The independent full local inventory is `ARTIFACT_SET_HASHED`, ONNX metadata `PROVEN`, all expected text/vision/audio files present, 849,919,214 ONNX bytes, artifact-set SHA-256 `c6d03768d23c8386dd81514b055463ac36313dff9690797d92f4b9ba760cce00`; `revision=UNVERIFIED` remains explicit. Runtime text-worker manifest SHA-256 is `d7add59576200d193203b92a3ffdc8dac0d93c4e2aa0d08d4afa5c2dde6be7e4`; text graph, external weights, tokenizer, and processor-config SHA-256s are respectively `d06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953`, `278a7ff1248c3618e4bd11a607fc54f7bdc7778854230f3956d3f86bd9db4f3b`, `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4`, and `168f6a08522f3ce5dea596d94d003af2fd691742d4f41fe1f9d8cce76bfbf69c`. This resolves the stale graph-hash constant only for this local Q8 artifact set; it does not identify the separate FP32 EPContext bundle or establish upstream checkpoint revision.
- The `:8094` executor now requires health attestation of the complete runtime manifest and instance ID, then verifies the same model/manifest/instance on each embed response. Server health/embed responses expose the manifest digest; artifact hashing defaults on, and the standalone compose configuration explicitly enables it. Focused tests: Python manifest/serving contract `5 passed`; TypeScript challenger executor `12 passed`; Python syntax and scoped `git diff --check` passed. The live `:8094/health` still reports `max_tokens=512`, `artifacts=null`, no instance ID, and no manifest digest; therefore this changed client correctly fails closed against the currently running worker. Compose says 1,024 tokens, so the live/runtime discrepancy remains unresolved; no service was restarted.
- Inventory receipt `.tmp/review/eg2-artifact-identity-audit-20261128T172519108.json`, SHA-256 `23a196320f332b6c14bdb1eda8ee20932fd3b69b09c4545b431eec622f080989`. These are local artifact and contract checks only: no database, Qdrant, Neo4j, vector, graph, or summary writes; no model promotion or multimodal inference proof.
- **EPContext + frozen manifest preflight recheck (2026-11-29T01:31Z; local/read-only):** `.tmp/review/eg2-rtx-ep-context-20261127/` still matches `receipt.json`: context model SHA-256 `0a1f0a6aca8204375eb12242d179310df9220c6519c358e0f4007941d38d1416`, engine SHA-256 `f77a4fd3cc1e6841cbf40921fc043eb44a34057d99958f96ef478dafbd768b78`, tokenizer SHA-256 `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4`. The separate `models/embeddinggemma2/onnx-trt-rtx/onnx/model_trt_ctx.onnx` copy remains different (`116288e06a3d19f8029a2ff3f44730f167a6abc7e4dbe622a8a5c980f653fc59`); do not use that copy. Existing 8-input CPU/RTX smoke receipt `.tmp/review/eg2-inference-smoke-20261129T002548985Z/epcontext-cpu-rtx-smoke-receipt.json` still matches the sealed bundle: PASS, min cosine `0.9999999273`, zero truncation, zero writes; this is only a small inference parity smoke, not sustained throughput or retrieval quality.
- The frozen exact-path manifest readback remains checksum-valid: 201,528 entries, manifest SHA-256 `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`, readback `READBACK_MATCHES_RECEIPT`, 498 entries exceed the 512-token cap. This was a saved receipt validation, not a fresh PG18/file census or workspace-currentness proof. The read-only VRAM status at `2026-11-29T01:30:02Z` reported 5,361 MiB free, but `:8090` had no identified listener and `/slots` was unreachable; no GPU worker/replay was started. Fresh preflight receipt `.tmp/review/eg2-artifact-manifest-preflight-20261129T013142514Z.json`, SHA-256 `8c1de05ec379c5c701f24191c5451e31185ed3dec3cfc129a6d957f6d8b5e7ec`. Next: wait for operator-managed `:8090` readiness and a reachable idle `/slots` check, then replay against the receipt-matched bundle; do not rebuild or backfill based on the mismatched repository copy. No database access or writes occurred in this recheck.
- **Worker-check access boundary:** source review of `scripts/atlas/build-eg2-index-batch-v1.mts` confirms `--check-worker` performs a PG18 `BEGIN READ ONLY`, selects chunk rows and recipe state, then requests embeddings; it does not write rows, but it is still datastore access. The saved `.tmp/review/eg2-loader-livecheck.mjs` points the worker graph at the receipt-matched `.tmp/review` bundle, and checks `/slots` plus a 2,000-MiB floor before launch. Do not run it without explicit operator permission for that specific read-only PG18 procedure and a reachable idle `:8090` check. A second manager status at `2026-11-29T01:33:35Z` remained `SLOTS_UNREACHABLE`, with 5,368 MiB free and no identified `:8090` listener. No loader check-worker or new PG18 census was run here.
- **Zero-work resume bug review (2026-11-29):** the current APPLY path performs a bounded recipe-row readback before worker admission; when every selected row already exists and passes digest/truncation/dimension checks, it sets `workEntries=[]`, emits `ZERO_WORK_VERIFIED`, and creates no GPU run record. Thus the previously reported “zero embed requests leave a permanently unverifiable GPU run” bug is fixed in the current source path. `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs`: 15/15 passed, including the zero-work helper and mismatch refusals. This is helper/unit plus source-path evidence; the full loader branch has not been run against PG18, and the worker/database gate above still applies.
- **EG2 model-manifest provenance audit (2026-11-29, read-only verification plus manifest completion):** `scripts/atlas/eg2-model-manifest-v1.py` recomputed the local `models/embeddinggemma2/onnx-q8` artifact set as `ARTIFACT_SET_HASHED`, ONNX metadata `PROVEN`, 849,919,214 bytes, and artifact identity SHA-256 `c6d03768d23c8386dd81514b055463ac36313dff9690797d92f4b9ba760cce00`; its declared revision remains `UNVERIFIED`. Separately, queried the official Hugging Face API at pinned revision `daa72c51243991dfcaf9f9137d2c573d8f7790c0` and hashed local TRT source artifacts: graph, external weights, tokenizer, tokenizer config and config all match the upstream commit. The tracked `models/embeddinggemma2/onnx-trt-rtx/manifests/model-manifest.json` now stores the verified weight SHA-256 `9fd452bfc6916e5a92f080f8dada35598ca4512b21c65897d4c5974d5f9630a2` and tokenizer SHA-256 `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4` instead of `compute_stream`; manifest SHA-256 `12f14b125dea8cb8550f7c341f97d92b5b9c39b71d504e40d2de0c8fad8aadb1`. Provenance chain: upstream model graph/weights -> rewrite receipt `.tmp/review/eg2-onnx-rtx-rewrite-20261127-r2/receipt.json` (`sourceSha256=bc47de15...`, `weightSha256=9fd452bf...`, output graph `0d7989e5...`) -> compile receipt `.tmp/review/eg2-rtx-ep-context-20261127/receipt.json` (source `0d7989e5...`, tokenizer `4d777ef5...`, EPContext graph `0a1f0a6a...`, engine `f77a4fd3...`). This proves the pinned text model source and recorded rewrite/compile lineage; it does not verify the separate local Q8 export revision or current live worker. Equivalent local helper owners already exist as `scripts/atlas/eg2_serving_contract_v1.py` and `scripts/atlas/eg2-model-manifest-v1.py`; do not add duplicate helpers. No database, vector, graph or service writes occurred.

### Packed window and 4D locality bounds (2026-11-28)

- **WIRED, fixture-verified:** the existing PFB1 readers in Python and TypeScript now compute the minimum byte range for a bit or nibble window. Both validate integer offsets, logical capacity, backing bytes, and optional per-call limits on bytes read and values returned before allocating the result. LSB0 and low-nibble-first ordering are preserved. Python PFB1 tests: 4 passed. Vitest PFB1 and Hilbert tests: 7 passed. Direct Python versus TypeScript comparison: 10 identical outcomes, including safe-integer boundary and budget refusals. Receipt `.tmp/review/pfb-packed-window-parity-1795885391163/receipt.json` SHA-256 `b0f5ef8f953a1be6c79143067ce5c5fb55e87a5c4161f967b6d9328646f8bc62`.
- **WIRED, fixture-verified:** the existing 4D Hilbert filter accepts caller ceilings for candidate rows, enumerated cells and intervals. Enumeration and interval ceilings stay within the existing hard limits. A conservative full-keyspace cover still exact-filters the supplied candidate coordinates. The agentic helper passes the existing candidate budget to the filter and rejects fractional or non-finite budgets. This covers bounded proposals and does not establish live candidate admission.
- **PROVEN for binary fixture ordering:** the existing Node-API radix sorter with nonzero typed-array offsets and Python's loaded `cpp_pybind11_native` path returned the same order for all 600 synthetic keys and refused duplicate ordinals. Receipt `.tmp/review/som-radix-binding-alignment-1795885536141/receipt.json` SHA-256 `dba6eabb8196e8abd7bfd578e24bd8aa1fc1809a75ae157a4346a1a2fa2b8208`.
- **PROVEN for PG18 inventory:** read-only census returned 67,189 rows with all four topology coordinates and PageRank populated. It establishes storage presence only. The existing `topology_4d_l1_v1.py` reader ranks a bounded candidate pool. A live SearchRuntime, graph and context trace remains open. Receipt `.tmp/review/atlas-topology-readback-1795885604776.json` SHA-256 `c597755fd3ae58433908ac50604b8c12b41a3ca1e23ce400f02650f98994d9a2`.
- **WIRED, fixture-verified in the revision-bound tile owner:** `queryNearbyTileCandidates` verifies caller tile size against the existing revision checksum, checks a caller coordinate-probe budget before scanning, and rejects excess members before adding them to the shortlist. Index creation refuses duplicate candidate IDs and mixed input metadata. The existing multi-plane fixture verifies 4D exact-coordinate scan parity, revision refusal and identity resolution through `CandidateOrdinalMapV1`. The returned candidates remain ineligible until downstream admission. Multi-plane and agentic Vitest suites: 16 passed. Receipt `.tmp/review/topology-tile-window-guard-1795886055095.json` SHA-256 `1b3bda32f073509b4214fe1a0aba38667f98b6380e5b5fcd89cb8d2a21bb08b2`.

## Review checkpoint: AVX2, EG2 accuracy, AQFB and primitive math (2026-11-28, Claude)

Read-only review plus a synthetic in-memory benchmark. No source edit, rebuild, restart, GPU run or data write from this review.

- [x] AVX2-REVIEW-01: `batchCosineTopKMasked`, synthetic 20,000 x 768, K=20, all rows unmasked, 12 calls with the first 2 dropped, one process per build. All three builds report `cpu_masked_bitset_avx2`, return the same ordered top 20 as a JS cosine oracle, max score diff 3.74e-9. Median ms: `build-x64-cuda` (the path the app loads) 7.71, `simd-bridge-avx2-audit` 7.68, `parent-atlas-so4-simd` 6.40. No scalar timing here; the 0.2907 vs 1.5619 ms (5.37x) figure above was not rerun and its input size is not comparable. One run; the build-to-build difference is unexplained.
- [x] AVX2-REVIEW-02: host i7-11700F reports AVX2 and AVX-512F. CPUID/XGETBV guards and per-file `/arch` flags were read in source. `getRotate4dBackendInfo` exists only in `parent-atlas-so4-simd` (reports AVX512F). `build-x64-cuda` (07:27) predates the file times of `binding.cc` (07:40), `nes_lut_avx2.cc` (07:35) and `rotate4d_avx512.cc` (07:37). The recorded 257-row scalar/AVX2/AVX-512F rotation parity was not rerun.
- [ ] AVX2-REVIEW-03: `SearchRuntime` runs the native masked stage only when `executionContext.nativeDenseTopK` is supplied. In `sveltekit-frontend/src` and `scripts/` (tracked and untracked), only `search-runtime.spec.ts` supplies it. Decide whether normal retrieval needs it; if so, shadow-compare results and end-to-end latency before any live ranking change.
- [ ] EG2-ACCEPT-01: `.acceptance.json` ACCEPTED proves provider placement, not accuracy (run `15050cf3...` was accepted with `parityChecks: 0`; run `cd18ce49...` with 1). The 1,000-pair comparison stays FAILED (3 below 0.999, min 0.996740690). `eg2-fp32-longest-parity-v1.json` (16 inputs) has none below 0.999, including Q8 vs RTX, so it did not contain the failing pairs. Next: persist per-input ID, tokens, truncation and cosine; identify the 3; compare them with the same FP32 model on CPU and RTX.
- [ ] AQFB-REVIEW-01: `qfb_aten_view.h` now documents the on-disk magic as `BFQA` and keeps it invariant. `test_aqfb_packet_codec_v1.py` 1/1 (768-d round trip). By reading the code: unpack validates magic only for the header (version, dims, rotation, lod and reserved are not checked), decode also checks bits and minimum length but accepts trailing bytes; the 256-rows-per-packet limit in the C++ comment is not enforced by the writer; decode returns rotated-space vectors (no inverse rotation). No Node reader and no Python/C++/Node parity test found in the paths searched. Not edited: the header was being changed by another writer during the review.
- [x] PRIMITIVE-REVIEW-01: the downloaded primitive-math package was already partly adapted (`docs/reports/primitive-math-v2-app-adaptation-20261119.md`). `scene-primitive-packet-v1.spec.ts` + `reviewed-polygon-mesh-v1.spec.ts` 7/7. Other app files reference these modules (workflow not traced). `polygon-prism` exists as a geometry type but is not in `SCENE_PRIMITIVE_KINDS_V1`. The HTML demo was found only in Downloads; wire into Detective Mode instead.

## 2026-11-29 EG2 retrieval closure recheck (02:02Z)

- **Regression evidence:** `py -3.13 -m pytest python/tests/test_real_graph_sage_fusion_v3.py python/tests/test_contextual_tensor_late_chunking_v1.py python/tests/test_tree_node_ppr_hmm_multihead_ranker_v1.py python/tests/test_eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py python/tests/test_eg2_mrl_latent_sparse_mlp_bridge_v1.py python/tests/test_warning_and_package_logger_v1.py -q` -> **19 passed, 8 warnings, 85.22s**. `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs` -> **15/15 passed** (includes digest mismatch, worker admission, VRAM and zero-work resume refusals). These are focused regression proofs; they do not execute the notebook or admit data.
- **Frozen source cohort + fresh PG18 crosswalk:** saved receipt `.tmp/review/eg2-reembed-manifest-20261129T001042415Z/receipt.json`, SHA-256 `41a5b1a62fab74b79f08472a82ad2dd26dc030de8121aeeaf1f49f5167fcf785`, binds 201,528 exact-indexed-path text matches across 24,007 files; eligible artifact SHA-256 `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`; 498 rows exceed the pinned 512-token cap. A fresh `REPEATABLE READ READ ONLY` ID/hash/revision crosswalk found all 201,528 IDs and chunk hashes still match PG18, with 0 missing IDs, 0 duplicate manifest IDs, and 0 hash mismatches. Of those rows, 159,639 carry the historical incident workspace revision `sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`; the remaining 41,889 have neither source nor workspace revision. Keep incident rows excluded; the 41,889 unrevisioned rows also lack lineage authority. **Admitted EG2 embedding denominator: 0.** Crosswalk receipt `.tmp/review/eg2-manifest-lineage-readback-20261129T021107847Z.json`, SHA-256 `32409d4adf205b036eac34660bb9d1d88b754d49f12a895c6d22955084fd5ac2`; this does not repair or promote lineage.
- **GPU admission:** latest read-only report `.tmp/review/eg2-gpu-admission-readback-20261129T021323705Z.json`, SHA-256 `a3afb07309ddfe56b2b0cd7634d4d7bdd134cea1d8e84674475037f5b1eb2275`, reports `6315 MiB` free, no `:8090` listener/PID, `/slots` unreachable, no lease, and release unsupported (`INFERENCE_DRAIN_AND_GRACEFUL_SHUTDOWN_NOT_IMPLEMENTED`). Independent Windows process/port checks found no `llama-server.exe` and no listeners on `8090`/`18094`; this does not establish a lifecycle-receipted `VERIFIED_STOPPED` state or exclusive GPU lease. Existing policy does not define a `VERIFIED_STOPPED` admission branch; do not launch the RTX worker or change the guard. **No RTX worker, service lifecycle action, DDL, DB write, Qdrant upsert, or backfill occurred. New RTX-generated rows: 0.** The existing 1,000 EG2 Q8/GGUF rows remain a separate historical representation.
- **FourHead service boundary:** `python/atlas_gemma_rank_service.py:/v1/rank-features` delegates to `validate_and_score_rank_feature_request_v1`; when no model is injected that function creates a seeded, untrained `FourHeadAtlasRankerV1(13)`. The service does not load the saved FourHead artifact. Local artifact checksums observed for `.tmp/review/frozen-eg2-four-head-ranker-v1/model.safetensors` and `model.onnx` are respectively `a826086c16ee9e0168d66eb23af8d93626f561cdb84c7c0705b850ed33d5eb16` and `d3717187bf901c0b5fec2e7e6cd686cfe017cd8632a51b63276789f52bbadf0e`; no colocated provenance manifest was found. Existing feature schema `atlas-rank-features-v1` has 13 fields (EG2 MRL cosines, BM25/byte-ngram CSR, OBO overlap, GraphSAGE/PPR and structural signals), but artifact provenance, domain/action label mapping, reviewed training outcomes and production API integration are not proven. Keep this endpoint shadow-only and `rankingQualityProven=false`.
- **Graph and retrieval admission:** the latest ledgered graph audit remains 43 same-file edges over 975 nodes and `currentRevisionGraphAdmission=BLOCKED`; this is not a cross-file dependency graph. Current source bindings/grants and PG18↔Qdrant EG2 identity reconciliation remain open. Existing receipts and tests do not prove a live Go Retrieval → SearchRuntime → FourHead → ACE request.
- **Live projection/readiness readback:** report `.tmp/review/eg2-projection-go-readiness-20261129T021300761Z.json`, SHA-256 `7577130287de318f8103b3e882c4dc19504bee85d9c7a253aee769e9e4e0dd29`. Qdrant GETs at `127.0.0.1:6333` found no `codebase_chunks_768_eg2` or `atlas_codebase_eg2_mrl_v1`; `codebase_chunks_eg2_768_q8` has 1,271 historical points, Turbo8 has 5,000, Turbo16 has 76,000, and the base EG1 collection has 328,468. No point-to-PG identity, payload checksum, model recipe or source-revision parity was computed, so current aligned EG2 projection coverage is **0 proven**. Go `GET :8100/health` returned `READY_FULL` with PG, Qdrant and embedding dependencies connected; this is health only. Port 8100 is relayed by `wslrelay.exe`; the service exposes no build digest in the inspected health response, so deployed binary provenance remains **UNVERIFIED**. No search was issued because the admitted cohort/grant gate is absent.
- **Notebook boundary:** the 19-test result above is not notebook replay evidence. The separate recorded V4 RAPIDS run remains a small challenger run (975 declared vertices, 43 edges) with live SearchRuntime blocked; it is not full-corpus EG2 indexing or production GraphRAG.
- **2026-11-29 lexical catalog readback.** Read-only PG18 catalog queries show `pg_search` 0.25.1 installed. The codebase table has a valid, ready GIN index named `idx_codebase_chunk_bm25_search` and no index with the `bm25` access method at this readback. A scalar FTS probe matched and returned a `ts_rank_cd` score of 0.1. Table retrieval and ParadeDB scoring remain unverified. The EG2 helper's `bm25_code_buckets` field holds byte n-gram bucket IDs. The intended `bm25_code` sparse vector still requires a matching tokenizer/IDF and query/document contract. Receipt `.tmp/review/eg2-lexical-owner-catalog-20261129T022125922Z.json`, SHA-256 `ac73ce53155e0cff265abc41ff1910411270f04e0faef426891ec4c83382daf8`.
- **2026-11-29 EG2 MRL projection contract, fixture verified.** The existing Go point builder now requires source, candidate, packet, workspace and representation lineage, and writes fields consumed by the shared Go point decoder. `BuildEG2MRLRawQueries` returns separate `eg2_768` scoring (with `eg2_256` prefetch) and optional `bm25_code` sparse requests. Both bind workspace, representation and embedding revisions and apply caller filters. Sparse queries additionally require the point's tokenizer revision. The current Go sparse vectors use hashed term frequency with Qdrant IDF and still require BM25 length normalization and quality proof. The standalone Qdrant RRF builder remains available for comparisons. The raw requests leave cross-lane fusion to SearchRuntime.
- `go test -json -count=1 ./...` recorded 68 passing test cases, including the raw protobuf plan, payload decode and refused missing revision. Receipt `.tmp/review/eg2-mrl-projection-contract-20261129T022650991Z.json`, SHA-256 `93891af7a1b6bd4f9b25ee629fbf192fa312951103454655e016586968efcf93`. Qdrant metadata still returns HTTP 404 for `atlas_codebase_eg2_mrl_v1`. The live reader still needs a receipt-pinned worker and PG18 reconciliation by recipe and source identity. The existing legacy `qdrant_id` join does not qualify EG2 projection UUIDs. No collection writes or live EG2 retrieval occurred.
- **Deployed Go executable identified.** The running container publishing port 8100 is `legal-ai-go-retrieval`, image `sha256:a2f7fed23301e8e0040e5272ac5305ba4caa128a21fa227994a898bf49d4604e`. PID 1 is `/usr/local/bin/go-retrieval-service` with executable SHA-256 `c2ee78208b9fd2e297e805c7af8039a582593f5e7c73af470b4b8ef46ee65d19`. The image has no verified source revision label and source-to-binary parity remains open. Receipt `.tmp/review/go-retrieval-running-image-20261129T022720148Z.json`, SHA-256 `8f1ee4b89b5806a7cc36a1d46a74475b809485c873fca7f005951012c24289f3`.
- **EG2 MRL point reconciliation implemented and checked.** Go derives the projection UUID from the PG18 source UUID, representation ID, embedding model revision and projection schema. The projection carries exact input SHA-256 and truncation state. The bounded reader checks the point UUID and pinned scope, then reconciles against the exact EG2 recipe row, chunk hash and path, proven packet membership, and matching workspace/source binding. It returns only checked identity and score fields for the raw lane; actor grants and source-byte hydration remain with the admitting caller. `go test -count=1 ./...` passed including different-representation UUIDs, wrong point IDs, duplicate points, missing truncation and recipe mismatch.
- **Read-only PG18 execution.** The exact Go SQL returned zero matches for the historical probe. The live PK is still `(source_id)` and both input receipt columns are absent. The same SQL predicates, run with in-memory fixture relations in PG18, accepted one exact tuple and refused stale source, wrong packet, wrong content, wrong input digest, wrong truncation, missing binding, and duplicate binding. SQL SHA-256 `c2945245598c105150c8e6ad6f601e5b1c9085eac6857b17c6e007bb6874772b`. Receipt `.tmp/review/eg2-mrl-pg18-reconciliation-20261129T023128580Z.json`, SHA-256 `cab782864f82dbe6baf18bf9494879c6dc9e3510e2fb0ad417d33a49c014f8f5`. The MRL readback remains disconnected from the service route until it has a receipt-pinned query worker and admitted caller. Actual source and workspace revision provenance at embedding time still needs to be bound to the storage/canary receipt. Zero production hits, zero writes, zero service restarts.
- **EG2 query-worker identity wired in source.** Go requires configured `EG2_EMBED_MODEL_ID`, `EG2_EMBED_MODEL_REVISION`, and `EG2_EMBED_ARTIFACT_MANIFEST_SHA256` before embedding an EG2 query. It checks worker health, passes the expected artifact digest and process instance on `/embed`, and verifies the response carries those values, the exact formatted-query SHA-256, one untruncated token count, and a unit-normalized 768D output. The explicit RTX lane requires the strict Nvidia TensorRT-RTX provider configuration; only an operator profile proves actual node placement. The worker rejects artifact/instance conflicts before inference. Unknown EG2 representations return an availability error. EG2 HTTP responses draw model metadata from the EG2 pins.
- **Query-worker verification.** `go test -json -count=1 ./...` passed **77 test cases**, including the pinned query and eight adverse conditions. Receipt `.tmp/review/eg2-query-worker-contract-20261129T023842541Z.json`, SHA-256 `4122b0e3bacf3536a5f11114bc98510f31f687a25a6c5efa2d323bf6a79b4707`. The serving and manifest suite passed **5/5**. An in-process FastAPI fixture returned 409 for mismatched artifact and process pins before inference and 200 with the expected receipt for the matching pin.
- **Running worker readback.** `:18094/health` reports the same EPContext graph, engine and tokenizer digests as the sealed compile receipt and a 1,024-token limit. Independent hashing matched the running manifest `ef18ec54b49c01a2b49c7154b72e83e1240514943435edcd6a4a8920140f5303`. Four extra configuration files under the running model root explain the manifest difference from the earlier replay layout. `:8094` reports the separate Q8 ONNX model. Recipe model revision `eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd`. Receipt `.tmp/review/eg2-running-worker-artifact-readback-20261129T023820281355Z.json`, SHA-256 `fdd56d2b3abc82a46cd32ecdb8a3c811243501769265e448144154068337a276`. The new query protocol and the 1,024-token profile remain unverified on the running binary. No worker lifecycle actions, embedding requests, or datastore writes occurred.
- **Scoped EG2 caller wired in source; fixture verified.** The existing Semantic Search workflow now accepts a server-only scope with task, workspace/source revisions, representation and embedding recipe. Scoped requests require a server actor, task and grant and run read-only. SearchRuntime intersects the grant's source allowlist with caller filters, disables legacy vector dispatch for explicit EG2, and sends the scoped Go request as one dense lane. Go adds exact workspace/source filters and rejects off-scope results; the TypeScript caller independently refuses results outside the source allowlist. The existing HTTP transport performs these checks. Public route admission, the MRL projection checksum-to-canonical numeric representation revision mapping, gRPC transport and the deployed MRL caller remain open.
- **Caller verification and refreshed gate.** The three focused Vitest suites passed **42/42** (29 SearchRuntime, 7 workflow, 6 Go adapter). `go test -count=1 ./...` and `tsgo --noEmit` both exited 0. The read-only workspace gate still found zero exact bindings, Graphify executions and active grants, with the operator pin and snapshot binding absent. Gate receipt `.tmp/review/graphrag-workspace-gate-eg2-caller-20261129T024516985Z.json`, SHA-256 `b3a327b60ba358d86014cd3e2cc695bdec865392227134963964b13a995ff499`. Caller receipt `.tmp/review/eg2-retrieval-caller-contract-20261129T024556030Z.json`, SHA-256 `6161fff61a2cf2025eecff0626601cd5c1af57991eabf1351170cf9c9863560c`. Zero datastore writes, live EG2 search requests or service restarts.
- **EG2 MRL registry binding wired in source.** The existing representation registry resolves the read-only EG2 scope through `atlas_representations` and `atlas_qdrant_collection_mappings`. Both `eg2_256` and `eg2_768` mappings must be verified in the same workspace revision and carry identical `details_jsonb.eg2_mrl_binding_v1` metadata with numeric `representationRevision`, SHA-256 `projectionRevision`, `embeddingModelId`, and `embeddingModelRevision`. The projection digest comes from the sealed projection manifest and is bound to its independent readback. SearchRuntime refuses the EG2 lane when the registry cannot establish the tuple. The HTTP caller verifies the separate projection digest on the response and every hit; the current Go endpoint declines this request before embedding until the authorized MRL execution path is connected.
- **Read-only registry evidence.** The exact final SQL returned zero EG2 representation rows, collection mappings, or qualified vectors. PG18 CTE fixtures resolved both mappings for native/output 768D and refused both for 256D output. Receipt `.tmp/review/eg2-mrl-representation-registry-final-20261129T025339063Z.json`, SHA-256 `b95989eef1a13f41540ea0f694e58835362ca7ee35a4f20d3dc290748563fba4`; SQL SHA-256 `402d5df762473946a4c3f0f9d95c62cabe9a1dd917c3e544cbc3283a32443bde`. This receipt binds the SQL text before the TypeScript database-row parsing correction. No registry changes, live retrieval, or service restarts.
- **Registry/transport focused verification.** `vitest run --silent=true src/lib/server/retrieval/search-runtime.spec.ts src/lib/server/atlas/retrieval/go-retrieval-retriever.spec.ts src/lib/server/representations/representation-registry-service.spec.ts` passed 42/42 (29 + 7 + 6) after adding typed validation of the database rows. `tsgo --noEmit` and `go test -count=1 ./...` exited 0. Fixtures reject missing vector mappings, mixed revision/model tuples, missing or stale transport digests, and accidental execution through the legacy Go handler. No registry mapping has been published.

## HANDOFF 2026-11-28 12:35 (Claude session, break)

Branch `session/2026-11-08-verified-context-live-shadow`, HEAD `d090df1d4a5` (not made by this session), nothing staged. Other writers are active in this tree: check file times and `git status` before editing.

### 1. Do first: access exposure
- [ ] `legal-ai-caddy` is still published on `0.0.0.0` and `[::]` :5178. With `DEV_BYPASS_AUTH=true`, the last sign-in test via the LAN address (host `localhost`) returned admin. Operator, repo root: `docker compose -f docker-compose.yml up -d --no-deps --force-recreate caddy`, then retest. Port 5173 is loopback only (verified earlier today).
- [ ] `/seaweed` and `/minio` still have no case ownership check. The 25 signed-in `/api` operations without an auth reference were not reviewed for ownership.

### 2. This session's work, UNCOMMITTED (files checked at handoff are all still dirty)
| Area | Paths (under `sveltekit-frontend/` unless noted) | Evidence when last run |
|---|---|---|
| Case reasoning, scene dynamics, behaviour registry | `src/lib/server/reconstruction/{case-reasoning,behaviour-training}/`, `src/lib/reconstruction/scene-dynamics-v1.ts`, `src/lib/splat/scene-document-v1.ts` | 58/58 specs; not wired to UI |
| feature_label classification | `src/lib/server/labels/feature-label-{classifier,review-eval}-v1.ts`, root `scripts/atlas/feature-label-classify-v1.mts` | accuracy NOT_MEASURED; blind sheet awaits human review (ledger `feature-label-semantic-derivation`) |
| Route QA and script auth trace | root `scripts/atlas/{plan-all-routes-qa-features-v1.mjs,trace-script-auth-v1.mts}` | planner 5/5; 1,221 operations |
| Trace route and access lockdown | `src/routes/api/agent/trace*`, `src/routes/(app)/{evidence,admin/api-testing}/`, `src/lib/server/storage/seaweed-proxy.ts`, demo-login, `vite.config.ts`, root `docker-compose.yml` | trace 11 passed + 6 todo; lockdown set 19/19; `svelte-check-native` 0 errors. Full `npm run check` passed (0 errors) after the rename, before the later fidelity and lockdown edits |
Security detail: `QA-SEC-*` in `openspec/changes/e2e-error-intelligence-kanban/tasks.md`.
- [ ] A second behaviour-training registry (`src/lib/reconstruction/behaviour-training-registry-v1.ts`) was seen earlier, written by another writer. Keep one owner (recorded recommendation: the `server/reconstruction/behaviour-training` one). Not rechecked at handoff.
- [ ] Do not train or score on `docs/reports/domain-calibration-gold-v2.jsonl` until its origin is confirmed (looks bulk-stamped).
- [ ] Decide one topic vocabulary (12 shared labels vs 8 QA families vs proposed `atlas.*`) before human label review.

### 3. Open engineering items verified by this session
See AVX2-REVIEW-03, EG2-ACCEPT-01 and AQFB-REVIEW-01 above.

### 4. Pasted by the operator from other sessions: REPORTED, NOT VERIFIED here
- Ports 6333, 7687, 7474, 8094, 8095, 8100 open; AOTAutograd CUDA gradient diff 0.0; EG2 cohort 1,000 rows.
- Neo4j: Concept 19,698 and USED_CONCEPT 173,163, while PG18 `atlas_concepts` and `atlas_ontology_concepts` are 0 and `atlas_graph_edges_v2` is 224,764. `recommendation_events`: 1,419, all `exposed` (not relevance labels).
- Non-null AST arrays do not mean filled: the two samples shown were empty arrays, so audit non-empty counts.
- V3 notebook cell 4 failed calling `evaluate_nested_latents` without decoded256/128/64; frozen cohort 975, 400 Neo4j edges to 43 CSR/CSC edges, 48 contextual captures. **Checked at handoff:** the call in `python/atlas_graph_runtime/real_graph_sage_fusion_v3.py` now passes all three decoded arrays (file changed 12:25; notebook and test changed 12:30). The notebook and pytest were NOT rerun by this session, and whether the decoded arrays come from the real decoder was not checked.
- V4 RAPIDS Colab notebook: CPU path reported run on synthetic data (overlap@10 figures are not EG2 retrieval accuracy); GPU, ONNX export and TensorRT-RTX 1.7 reported untested. TensorRT-RTX version and CUDA package claims not checked.

### 5. Resume order
1. Recreate Caddy and retest (section 1).
2. Ask which writer owns the notebook/graph work and the native/AQFB files before touching them.
3. Then: rerun the V3 notebook and its tests; EG2 per-pair parity (EG2-ACCEPT-01); graph identity reconciliation read-only before any sync proposal.
4. Review and commit this session's work in separate commits by area (needs operator approval).
No DB or object-store writes, migrations, model promotion, Docker changes or commits without approval.

### EG2 production retrieval refresh (2026-11-29T03:01Z; read-only)
- **Current admission:** `audit-eg2-onnx-cohort-preflight-v1.mjs` returned `BLOCKED_NOT_ADMITTED`; PG18 read-only census: 274,465 codebase rows, selected inference cohort 0, and 1,000 existing EG2 rows exclusively under `embeddinggemma2-q8-challenger` / Unsloth GGUF Q8. Primary key remains `(source_id)`. Blockers: currentness, row-level historical source recovery, recipe-key storage, pinned ONNX storage contract, and no source-qualified admitted cohort.
- **Workspace gate:** `BLOCKED`; exact revision counts were 0 source bindings, 0 Graphify executions, 0 grants, and 0 active grants. Operator pin and snapshot readback are not bound to admission.
- **Live compute:** RTX 3060 Ti reported 4,747 MiB free. `:8090` had no listener and `/slots` refused the connection. `:18094` was already listening and advertised the receipt-matched EPContext graph/engine/tokenizer identity, but `/health` reported `mixed_provider_session=true`, `gpu_execution_proven=false`, `execution_proof_status=PROFILE_REQUIRED`, and `cutover_eligible=false`. No inference request, service lifecycle action, or GPU job was initiated by this readback.
- **Projection and caller:** `atlas_codebase_eg2_mrl_v1` returned 404. Go `/health` reported `READY_FULL`, which is dependency readiness only; no retrieval operation was executed. The public unified route still has no trusted task/grant resolver for this EG2 scope, and Go HTTP/gRPC ingress has no verified auth interceptor in the reviewed source. Keep the MRL endpoint fail-closed and do not upsert, apply DDL, or route a query to an incompatible collection.
- **Proof receipt:** `.tmp/review/eg2-production-retrieval-readiness-refresh-20261129T030133Z.json`, SHA-256 `738742fe0cf91132cf58207391848168b90d0708ade0d86fbc37342ac86568d8`. Nested read-only receipts: `.tmp/review/eg2-onnx-cohort-preflight-refresh-20261129T030059Z.json` (`58f43275e5fe30fca49f575aa5151fb48f9400df4a5a4a0ba2860fbc2d4322cb`) and `.tmp/review/graphrag-workspace-gate-eg2-refresh-20261129T030059Z.json` (`521516c1bd05105dd222e0149c623f87fecb1af5936f2f1bf5b67c8bb3e23f0f`). No database, Qdrant, graph, registry, cache, or source-revision writes occurred.

### Go Retrieval ingress authentication refresh (2026-11-29T03:14Z)
- Added shared SERVICE_AUTH_TOKEN bearer authentication for Go Retrieval HTTP and gRPC unary/stream endpoints. Only HTTP GET /health and gRPC Health methods remain public; missing token configuration fails closed.
- Wired existing SvelteKit HTTP and gRPC clients plus both Compose definitions to the shared environment variable. No credential value was read or added to the receipt.
- Verification: go test -count=1 ./... passed; focused retrieval-client Vitest passed 16/16; npm run check reported 0 errors and 7 existing unused-CSS warnings; both Compose configurations parsed; scoped git diff --check passed.
- Proof classification: SOURCE_IMPLEMENTED_TESTED_NOT_DEPLOYED. The Go service was not rebuilt or restarted. The runtime credential and deployed digest were not verified, and no retrieval request was executed.
- Existing blockers remain: zero admitted source bindings/grants, no current EG2 cohort admitted, no verified EG2 projection, and no live SearchRuntime retrieval receipt. No DB/Qdrant/Neo4j/Valkey writes, DDL, grants, model promotion, or service lifecycle action occurred.
- Receipt: .tmp/review/go-retrieval-service-auth-2026-11-29T03-14-00Z.json.

### EG2 test-result reconciliation (2026-11-29T03:15Z)
- The operator's handoff reports the latest EG2 regression suite at 19/19; this turn did not rerun it and the pasted handoff did not identify the exact command, so retain it as reported evidence only.
- The loader helper result is independently present in EG2-READINESS-GATE above: scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs, 15/15 passed. This turn did not rerun that suite.

### EG2 artifact and GPU admission refresh (2026-11-29T03:23Z; read-only)
- Artifact pin: local model manifest pins ONNX Community snapshot onnx-community/embeddinggemma-2-ONNX@daa72c51243991dfcaf9f9137d2c573d8f7790c0. Upstream HF pages identify google/embeddinggemma-2 as the base and Apache-2.0 license. The exact Google checkpoint revision is not pinned in the local compile receipt, so export-to-source-checkpoint lineage remains incomplete.
- Artifact identity: local source graph, external weights, tokenizer/config, processor/preprocessor config hashes were read and checked. Reusing the existing runtime manifest helper with the sealed compile receipt and its exact external EPContext graph/engine reproduced running worker manifest ef18ec54b49c01a2b49c7154b72e83e1240514943435edcd6a4a8920140f5303. The compile receipt hashes are EPContext 0a1f0a6a... and engine f77a4fd3...; the copy at models/embeddinggemma2/onnx-trt-rtx/onnx/model_trt_ctx.onnx hashes to 116288e0... and does not match. The running worker manifest matched its health response.
- GPU/runtime: read-only status found 4,927 MiB free, GPU utilization 32%, no listener at :8090 and /slots unreachable, while :18094 was already listening (Python PID 4808). Worker health reports the pinned runtime manifest, requested TensorRT-RTX provider, mixed TensorRT+CPU session, gpu_execution_proven=false, PROFILE_REQUIRED, cutover_eligible=false, and 1,024-token limit. No inference request or lifecycle action was performed.
- Current admitted cohort: latest ledger readback remains 0 admitted EG2 rows, 0 source bindings, 0 active grants; EG2 Qdrant projection remains unverified. No DB/Qdrant/graph/cache/source writes occurred.
- Auth-ledger correction: HTTP/gRPC bearer auth is now source-implemented and tested as recorded above; it is not deployed because the Go service was not rebuilt or restarted.
- Receipt: .tmp/review/eg2-artifact-gpu-readback-20261129T032338Z.json, SHA-256 sha256:5e4a0ecda324ffaa67629e16b47c440e0ad5f45af8a3b16652b3143511001a59.
- External reference: https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/commit/daa72c51243991dfcaf9f9137d2c573d8f7790c0; https://huggingface.co/google/embeddinggemma-2.

### EG2 ranker admission refresh (2026-11-29T03:38:28Z; read-only)
- **Fresh cohort preflight:** $preflight is BLOCKED_NOT_ADMITTED, SHA-256 $((Get-FileHash -LiteralPath .tmp/review/eg2-onnx-cohort-preflight-refresh-20261129T033636Z.json -Algorithm SHA256).Hash.ToLower()). PG18 readback: 274,465 rows, 201,528 rows in the frozen manifest crosswalk, selectedForEmbedding=0; the 1,000 existing rows remain the separate mbeddinggemma2-q8-challenger GGUF recipe. Five blockers remain: currentness, historical source recovery, source-only PK, absent pinned ONNX recipe storage contract, and no source-qualified admitted cohort.
- **Current GPU admission:** read-only status at this refresh: 1,666/8,192 MiB free, 29% utilization; no listener on :8090 or :18094; :8090 /slots timed out. :18094 was stopped at this readback. No VERIFIED_STOPPED lease branch exists in the documented policy; GPU admission remains blocked and no worker was started.
- **FourHead artifact compatibility:** the V4 13-feature Safetensors artifact was wrapped with feature-schema metadata into $rankerArtifact; source and derived tensor values are identical. The actual tlas_gemma_rank_service._load_four_head accepted the derived artifact and returned finite outputs with shapes domain [2,11], relevance [2], unknown [2], recommendation [2,4]. Derived SHA-256 $((Get-FileHash -LiteralPath .tmp/review/four-head-schema-bound-20261129T033245Z-4702b794/four_head_v1_13d_schema_bound.safetensors -Algorithm SHA256).Hash.ToLower()). This is a local CPU fixture check only; the ranker remains shadow-only and not promotion-eligible.
- **Test reconciliation:** the recorded EG2 regression result remains 19/19 (operator-provided result recorded earlier), loader helper result remains 15/15 (existing test receipt/ledger), and this refresh reran the FourHead focused test at 7/7. No full notebook replay is claimed.
- **Correction to historical line 2206:** its statement that the service cannot load a saved artifact is superseded by current source and the loader check above. The API still only loads an artifact when all four configuration pins are supplied, and no live rank request or deployed rank service was verified.
- **No mutation:** no database, Qdrant, Neo4j, Valkey, source revision, or service lifecycle action occurred. EG2 GPU rows and Qdrant upserts remain 0.
- **Receipt:** $receiptPath, SHA-256 $reportHash.

### EG2 write pause and guard correction (2026-11-29T06:50Z)
- **Writer pause:** a fresh process inventory found `build-eg2-index-batch-v1.mts --apply` running against the frozen `201528`-entry manifest. It was stopped by its exact process tree at checkpoint `lastId=137042fb-3f53-479e-8ea0-12cb7f0e3cba`; checkpoint SHA-256 `63934005b78d9e25df14754bce146241e6b0736970f12c6fbe628d4a69d69244`. No matching writer process remained. Two delayed `BEGIN READ ONLY` snapshots were stable at `15304` rows for `semantic_768_eg2_trt_rtx_v1` (`35` truncated) plus `1000` historical GGUF-Q8 rows (`input_sha256` NULL by design). No rows were deleted or promoted.
- **Producer proof classification:** the latest run receipt records `2592` inserted rows, but `profileStatus`, `profilePath`, and `acceptanceStatus` are null. Therefore `15304` rows are stored under the TensorRT-RTX recipe label, while the exact independently profile-accepted GPU-produced denominator is **not proven**. Keep all rows experimental and unqualified.
- **Authority gate:** the EG2 helper evaluator has unit proof, but the batch builder did not call it. The existing PostgreSQL actor/workspace grant contract has actor/workspace/repository/source-ref scope but no `task_id` or EG2 write-scope field; the required `source_revision` persistence remains deferred until after Phase 20. Accordingly, the builder now fails immediately on `--apply` with `EG2_APPLY_BLOCKED_AUTHORITY_NOT_WIRED`; do not remove this block until the existing trusted-workspace, source-binding, grant, task, and Phase 20 owners can all be revalidated inside each write transaction. The existing `eg2-handoff-2026-11-29` standalone file was not present; this OpenSpec ledger is the work-state handoff.
- **GPU guard correction:** removed the 60-second synthetic `VERIFIED_STOPPED` slot response. If `/slots` cannot be read, the run now fails closed. The lifecycle status currently reports `:8090` stopped but `gpuLease=null`; `:18094` already has a listener (PID `22876`), so no second worker was started. Added separate slots, VRAM, and parity-reference timing counters; this is instrumentation, not a measured throughput optimization.
- **Regression checks:** `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs` -> **28 passed** (15 loader and 13 authority tests). `npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --apply` -> expected refusal `EG2_APPLY_BLOCKED_AUTHORITY_NOT_WIRED`. The requested six-suite Python regression command completed **20 passed, 8 warnings, 113.77s**. No full notebook replay is implied.
- **Admission/currentness:** frozen exact-path manifest has `201528` candidates, but the admitted EG2 denominator remains **0**. A fresh row-level read-only crosswalk matched all `201528` IDs, paths, and chunk hashes; `159639` rows carry SHA-256 source/workspace revisions and all are on incident revision `sha256:e24bb971…`; `41889` rows have no revisions; `2061` have no `source_ref`. `159032` rows resolve an exact source binding, but none match the current admitted workspace revision `sha256:09e1d408…`. PostgreSQL has `93500` source-binding rows overall but **0 actor grants** and **0 active grants**. Graphify daily status remains `BLOCKED` / `NOT_SAFE_TO_PROJECT` with a stale snapshot. Exact disk text match is not current revision authority.
- **Supersedes stale preflight wording:** the 03:38 preflight receipt predates the live recipe-key migration. The live primary key is now `(source_id, representation_id, model_revision)` and `input_sha256`/`input_truncated` exist. This closes the old source-only-key/schema-contract findings; it does not close workspace currentness, exact source-binding lineage, actor/task/write-scope authorization, incident exclusion, or the Phase 20 source-revision restriction.
- **Receipt:** `.tmp/review/eg2-writer-pause-guard-correction-20261129T0703Z.json`, SHA-256 `0ab03938781b9ed8018a82fd45fe91c4bc0d9d37bb7dca88ada0996054f696b9`. Source-manifest crosswalk receipt: `.tmp/review/eg2-onnx-cohort-preflight-manifest-crosswalk-20261129T0703Z.json`, SHA-256 `cc64a0e9f850883485fd9c9df02f3e8881fb767c08fe7af72588490df30a6b5b`.

### EG2 retrieval projection and GPU state (2026-11-29T07:03Z)
- **GPU:** read-only lifecycle status reports `:8090` `VERIFIED_STOPPED`, `6360 MiB` free, `/slots` unreachable, and `gpuLease=null`. `:18094` already has a listener. No new worker, restart, or lease was created; another RTX run is not admitted until the existing lifecycle owner issues the lease and slot/provenance guard can pass.
- **Qdrant:** `codebase_chunks_768_eg2` and `atlas_codebase_eg2_mrl_v1` are absent. `codebase_chunks_eg2_768_q8` has 1,271 historical points and `codebase_chunks_768_turbo8` has 5,000 points; neither is reconciled to the 15,304 PG18 TensorRT-labeled rows or the current workspace. Qdrant upserts this session: 0.
- **Downstream:** Go Retrieval deployed build digest and a live SearchRuntime request were not verified. There is no EG2 PG18↔Qdrant membership receipt, no four-head live caller/ACE receipt, and no current GraphRAG edge admission. Existing 43-edge/975-node results are a small offline challenger only. Full notebook replay was not run.
- **Model/ranker:** the EPContext `model_revision` pins the local runtime bundle, but exact upstream base checkpoint export lineage remains unverified. The current V4 FourHead checkpoint lacks embedded EG2 representation/model-revision training metadata and is rejected by the stricter loader; keep shadow-only. AE training authority remains false. No current human-reviewed six-class labels were created.
- **GPU status supersession (2026-11-29T07:06Z):** a later read-only check found no listener on either `:8090` or `:18094`, `6307 MiB` free, and `gpuLease=null`. The worker disappearance was observed, not initiated here. Do not start another worker until the existing lifecycle owner supplies the exclusive lease; free VRAM alone is not admission.

### EG2 apply-admission fail-closed receipt (2026-11-29T07:12Z)
- **Implementation:** `build-eg2-index-batch-v1.mts --apply` now exits before PG connection, worker access, or embedding; it writes a unique local refusal receipt with `status=BLOCKED_UNQUALIFIED_SOURCE_REVISION`, `writesPerformed=false`, `embeddingsPerformed=false`, `databaseConnected=false`, and `workerStarted=false`. This does not grant or imply authority.
- **Recorded adversarial probe:** `npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --apply` returned exit 2 and receipt `.tmp/review/eg2-apply-blocked-1795936321273-5743301a-e11c-4d1b-8ac5-94294c8f8926.json`, SHA-256 `5810b115fed404a76de873a8efc20258aec0a81be7318b99ccf2614ff8b3b007`. Receipt blockers include missing current admitted manifest cohort, Phase 20 source-revision deferral, absent active task-scoped EG2 grant, and need for transaction-bound source/workspace revalidation.
- **Authority boundary:** the pure per-row guard exists and its tests cover workspace/source binding, actor/task/scope, expiry and incident-revision cases. The live grant schema has no task identifier or EG2 write-scope field, and the writer must not resume until current admission and the required authorized grant contract exist. This pass did not apply source bindings, issue grants, write database/Qdrant rows, change schema, or start/stop services.
- **Regression tests:** `eg2-write-authority-guard-v1.test.mjs` 14/14 and `eg2-reembed-batch-v1.test.mjs` 15/15; the six-suite Python result remains 20 passed with 8 warnings. No full notebook replay is claimed.

### EG2 authority guard wiring and handoff update (2026-11-29T07:15Z)
- **Authority wiring (`scripts/atlas/build-eg2-index-batch-v1.mts` & `scripts/atlas/lib/eg2-write-authority-guard-v1.mjs`):** Replaced the temporary hard block with actual enforcement reusing `assertCanonicalWriteAuthorized` (`admission-write-guard-v1.mjs`), `resolveTrustedWorkspaceAuthorityV1` (`trusted-workspace-authority-v1.ts`), `loadActiveActorWorkspaceGrantV1` against `public.atlas_actor_workspace_source_grants_v1`, `evaluateEg2WriteAuthorityV1` (with `permittedSourceRefs` + `bindingPresent` + `workspace_revision` / `source_revision` + incident exclusion), `requireNonEmptyEmbeddingBatchV1` / `isValidEmbeddingVectorV1` (`embedding-input-guard-v1.mjs`), and transaction-boundary re-validation inside `BEGIN` ... `COMMIT`.
- **Adversarial & dry-run verification:** `npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --limit=16` (`DRY_RUN`) passed (`elapsedMs: 124`); `npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --limit=16 --apply` failed closed before any DB/worker access with `ADMISSION_SCOPE_NOT_CANONICAL_WRITE:TOURNAMENT_SOURCE_AUTHORITY_ONLY`.
- **Guard regression suites:** `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs` -> **45 passed, 0 failed** (including `permittedSourceRefs` and `loadActiveActorWorkspaceGrantV1` tests).
- **Graphify daily status (`node scripts/atlas/graphify-daily-discovery-v1.mjs status`):** `BLOCKED` (`ageMinutes: 49190`, `stale: true`, `overallVerdict: NOT_SAFE_TO_PROJECT`, `freeMiB: 6684`).
- **Remaining operator-gated steps:** (1) refresh workspace snapshot & re-issue tournament admission with `CANONICAL_SOURCE_BINDING_WRITE`; (2) apply `atlas_workspace_source_bindings` (`20,745` planned in dry-run); (3) set `ATLAS_ADMITTED_WORKSPACE_REVISION` and issue an active `atlas_actor_workspace_source_grants_v1` grant; (4) run representative FP32-vs-TRT parity and 100-chunk authorized canary before resuming 5,000-chunk cohorts.

### EG2 FP32/RTX/Q8 + MRL parity & builder integration (2026-11-29T07:23Z)
- **Builder & guard integration suites (`node --test`):** **47 passed, 0 failed** across `eg2-reembed-batch-v1.test.mjs`, `eg2-write-authority-guard-v1.test.mjs`, `admission-write-guard-v1.test.mjs`, and `embedding-input-guard-v1.test.mjs`, covering authorized fixture insertion, idempotent replay, mid-batch revocation (`0` inserts), and unexpected `:8090` startup timeout.
- **Representative FP32 ONNX vs TensorRT-RTX vs Q8 CPU + MRL parity (`.tmp/review/eg2-fp32-rtx-q8-mrl-parity-20261129.json`):**
  - `fp32OnnxVsTrtRtx`: `minCosine=0.99999988`, `meanCosine=1.0`, `maxAbsError=5.91e-05` (`6` samples, `maxTokens=512`, `1` truncated).
  - `q8CpuVsTrtRtx`: `minCosine=0.999923`, `meanCosine=0.999946`, `maxAbsError=0.001585`.
  - `rtxSingleVsBatched`: `minCosine=0.99999988`, `maxAbsError=0.0`.
  - `mrlPrefixVsServer` (`512`/`256`/`128`D): `minCosine=1.0`, `maxAbsError=0.0`.
- **GPU admission:** no new lifecycle check, lease, worker, or GPU run was performed. The last ledgered readback at 07:06Z had no listeners on `:8090` or `:18094`, 6,307 MiB free, and `gpuLease=null`; that is not a current lease or permission to start a worker.
- **OpenSpec apply status:** the change remains `129/187` tasks complete; no production-readiness or end-to-end task was marked done from this refusal/test evidence.

### EG2 guard regression and BitFrost cache clarification (2026-11-29T07:20Z)
- **Receipt regression fixed:** the existing exported `createEg2BlockedApplyReceiptV1` had been duplicated during edits, causing a module syntax failure. Kept one implementation, connected the test import, and retained the assertion that blocked apply reports no database, embedding, worker, or authority side effects.
- **Adversarial builder probe:** exact command used an intentionally invalid local `DATABASE_URL` and unreachable `EG2_EMBED_URL`, then invoked `npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --apply`. Observed exit `2`, `REFUSE_BEFORE_DATABASE_OR_WORKER_ACCESS`, and `BLOCKED_UNQUALIFIED_SOURCE_REVISION`. The checkpoint SHA-256 was unchanged before/after (`63934005b78d9e25df14754bce146241e6b0736970f12c6fbe628d4a69d69244`); receipt says `databaseConnected=false`, `workerStarted=false`, `embeddingsPerformed=false`, `writesPerformed=false`. Receipt `.tmp/review/eg2-apply-blocked-1795936746606-d44f1293-be50-4b89-b489-5dafba216841.json`, SHA-256 `1448eddda861d1e7b2bc4413ade9d90c3276a03861a8ee299bef33a7e30e77db`.
- **Exact regression suites:** `node --test scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs` -> **45/45 passed**. `cd sveltekit-frontend; npx vitest run src/lib/server/atlas/cache/bitfrost-residency-warming-v1.test.ts` -> **28/28 passed** in the in-memory fixture. This is unit/fixture proof; no production cache write or full authorized builder insertion was performed.
- **Cache behavior:** the existing BitFrost ACE cache owner and test cover miss → admitted packet write with bounded TTL → hit on identical checksum/revision identity; changing source revision produces a miss. A live hit requires the same packet identity and a fresh authorization on read. Do not cache EG2 embeddings, source bodies, model KV/token state, or hidden activations in Valkey. The EG2 cohort is still unadmitted, so no EG2 cache warming was performed.
- **Grant preparation:** the existing admin route accepts `{ action:'grant', actorId, workspaceId, repositoryId, sourceRefs, expiresAt? }`, but the live table/route has no task id or EG2-specific scope. It also requires a fresh current-workspace-frame receipt and exact current source bindings. No operator values or current admitted cohort are available; do not submit this payload or issue a grant. The route cannot by itself satisfy the writer's task-scoped authority contract.
- **Runtime:** no TensorRT worker was inspected, started, stopped, or profiled in this pass. The earlier 07:06 GPU/lifecycle readback remains historical and must be refreshed through the lifecycle owner before GPU work.
- **Current read-only runtime refresh (2026-11-29T07:20Z):** no listener was found on `:8090` or `:18094`, no `build-eg2-index-batch-v1.mts` writer process was found, and `GET :18094/health` was unreachable. No lifecycle action was taken. There is no current worker/provider/context/profile proof; the 1,024-token/provider parity sequence must wait for an operator-owned launch and a valid exclusive GPU lease.
- **Cache owner inventory:** existing BitFrost ACE packet warming/read helpers and revisioned centroid artifact/index helpers are present, plus warm-up scripts. Their presence and the 28-test in-memory BitFrost pass do not prove a production Valkey hit, EG2 centroid identity, or live FSM swap. No cache was warmed in this pass.

### EG2 guard and admission readback supersession (2026-11-29T07:26Z)
- **Blocked receipt strengthened:** now includes explicit zero `databaseWrites`, `embeddingRequests`, `workerStarts`, `checkpointAdvances`, and `projectionWrites` counters. The four guard suites reran after this change: `node --test scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs` -> **47/47 passed**. This remains helper/regression proof, not authorized insertion proof.
- **Adversarial actual CLI probe:** reran `npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --apply` with invalid local DB and unreachable worker URLs. Observed exit 2, `BLOCKED_UNQUALIFIED_SOURCE_REVISION`, zero side-effect counters, and checkpoint SHA-256 unchanged before/after (`63934005b78d9e25df14754bce146241e6b0736970f12c6fbe628d4a69d69244`). Receipt `.tmp/review/eg2-apply-blocked-1795936992468-49737865-4213-4d0c-91b1-6fc7dc07bbd3.json`, SHA-256 `06c88033c47de26894e34bea648d4ac4240f1bdbf1f0312d63a1ecb49dde752b`.
- **Workspace/source readbacks:** read-only frame report `.tmp/review/current-workspace-frame-readback-20261129T0723Z.json` (SHA-256 `50e63b36a6e04032fdd30bb45685adf37392df561649d457092958f63783dfea`) selected revision `sha256:09e1d408…` but returned `EXECUTION_AUTHORITY_UNAVAILABLE`, `admittedExecutionId=null`, `sourceAuthority.safeToPromote=false`, `requiresSnapshotRefresh=true`, and next gate `WORKSPACE_CURRENTNESS_READBACK_REQUIRED`. A fresh bounded lineage read `.tmp/review/current-source-cohort-lineage-readback-20261129T0726Z.json` (SHA-256 `271c8fd696f1dc898d36c444a3800f0b28b01a06c78796d0ac1aa5411f7e861f`) returned `WORKSPACE_CURRENTNESS_UNAVAILABLE`: 52 cohort rows, current workspace revision null, 0 source-revision-qualified, 52 missing bindings. Both reports wrote no datastore state. Do not apply source bindings: Phase 20 defers source_revision writes.
- **GPU and process state:** read-only lifecycle status at `07:22Z` showed `:8090` no listener, 5,210 MiB free, `/slots` unreachable, `gpuLease=null`; `admissible=true` is only the resource threshold result, not a lease. A transient `:18094` listener PID `36272` was seen with health unreachable, then disappeared without action by this agent. At the final process/port check there were no listeners on `:8090` or `:18094`, no matching EG2 worker/writer, and PID `26828` was absent. No parity or profile finalization is possible until the lifecycle owner provides one verified worker and lease.
- **Graph/cache status:** read-only Graphify status remains `BLOCKED` / `NOT_SAFE_TO_PROJECT`; its snapshot is stale (~49,197 minutes), and the current predicates do not admit projections. BitFrost fixture cache result remains 28/28 from the prior run; no live Valkey write/hit occurred.

### Cache-hit and residency alignment readback (2026-11-29T07:32Z)
- **Cache layers are distinct:** `buildACEPromptCached` uses an exact rendered-prompt checksum plus source-identity checksum on an existing ACE caller path. llama-server prompt/KV reuse is transient model-runtime state. Neither is the revision-qualified BitFrost packet-cache hit.
- **BitFrost packet cache:** the existing v3 helper validates packet/source/workspace/representation/feature/graph/producer identity, embed-allowed membership, packet checksum, and bounded TTL. Its direct reader/writer APIs are currently exposed by `AcePacketReader`/`AcePacketWriter` but call-site search found no production ACE ContextManifest caller. The 28-test helper suite proves only its in-memory fixture path.
- **Context prefix cache:** `readContextPrefixDescriptorFromBitfrostV1` and `writeContextPrefixDescriptorToBitfrostV1` currently have test-only call sites; they are not wired into `context-assembler.ts` or the live ACE call path. Do not claim live BitFrost hits from the existing prompt-cache metrics.
- **Centroid cache:** versioned artifact/manifest/index helpers bind workspace revision, candidate snapshot, representation revision, ordinal map, clustering parameters, membership and checksums. Existing centroid warmers still use legacy namespaces; they are not verified EG2 projections and must not warm from the unqualified EG2 cohort. No new centroid key owner is needed.
- **Current read-only gate:** `scripts/manage-llama-8090-vram.ps1 -Action status` reported `VERIFIED_STOPPED`, no process/listener, 6,263 MiB free, `/slots` unreachable, and `gpuLease=null`. This meets a memory threshold only; it does not authorize worker start or cache warming. `node scripts/atlas/graphify-daily-discovery-v1.mjs status` reported `BLOCKED` / `NOT_SAFE_TO_PROJECT`, stale snapshot (~49,208 minutes), and missing identity/revision/ordinal/projection/BitFrost/ACE predicates.
- **Radix/agent-control scope:** the ACE-RADIX CUB ordering fixture remains `DRY_RUN_PROVEN`; C++ cuTile remains environment-blocked on this CUDA 13.0 host. These are sort/execution components, not cache-hit mechanisms. ACP/A2A access and tool owners already exist; do not add a duplicate tool or model/GPU lifecycle capability.
- **Verification:** `cd sveltekit-frontend; npx vitest run src/lib/server/atlas/cache/bitfrost-residency-warming-v1.test.ts src/lib/server/atlas/cache/centroid-artifact-v1.spec.ts src/lib/server/atlas/cache/centroid-cosine-index-v1.spec.ts` -> **48/48 passed**, all in-memory fixtures. No live Valkey hit, GPU worker, cache write, DB/Qdrant/Neo4j write, or grant was performed.
- **Receipt:** `.tmp/review/parent-atlas-cache-hit-alignment-20261129T0732Z.json`, SHA-256 `c0679a5d4ec986bce463233c557fd95d68301a49f70c33d8e95dd55e01f830c2`. This readback does not mark any live integration or production task `DONE`.

### Cache, parity-runner, and resource refresh (2026-11-29T07:48Z)
- **Resource and admission readback:** `node scripts/atlas/graphify-daily-discovery-v1.mjs status --valkey` returned `BLOCKED`, `NOT_SAFE_TO_PROJECT`; snapshot age `49,219` minutes, revision `sha256:891a8d9c…`, 30,327 historical sources, current predicate summary 10/11 below PASS. Read-only host check: ~3.44 GiB RAM free, ~32.85 GiB C: free; RTX 3060 Ti reported 6,418–6,593 MiB free across the two adjacent samples. Docker stats showed PG 1.536 GiB, Neo4j 1.496 GiB, Qdrant 943 MiB, and EG2 CPU container 1.925 GiB. The lifecycle owner still has no verified `:18094` worker/lease; available VRAM is not GPU admission. No worker started, and no store was written.
- **Cache caller correction:** `context-assembler.ts` has an optional `revisionedContextCache` write branch that calls `setRevisionedAceContextPackV1`; no discovered app caller passes that option. `getRevisionedAceContextPackV1` has no app caller. The existing v3 BitFrost packet reader/writer remains exposed through `AcePacketReader`/`AcePacketWriter` without a production ContextManifest caller. `buildBucketWarmPlanV1` / `executeBucketWarmPlanV1` are test-only in current call-site search and produce legacy `bifrost:sem:*` keys, so they are not safe EG2 warmers. Existing ACE prompt caching remains a separate exact-prompt cache and does not prove BitFrost packet hits.
- **Fixture cache improvements:** the existing `getOrWarmCacheAsideV1` now coalesces same-process concurrent misses per Redis client/key and reports `coalesced` separately from `cache`. Its fake Redis now models EX TTL. Added fixture cases for TTL expiry, authorization revocation after warm, and one reconstruction for concurrent identical misses. Focused cache/centroid suites: `npx vitest run src/lib/server/atlas/cache/bitfrost-residency-warming-v1.test.ts src/lib/server/atlas/cache/centroid-artifact-v1.spec.ts src/lib/server/atlas/cache/centroid-cosine-index-v1.spec.ts` -> **51/51 passed**. This is fixture proof only; no live Valkey read/write, distributed lock, or production caller wiring.
- **Parity runner correction:** `.tmp/review/run_eg2_fp32_rtx_q8_parity_v1.py` now feeds the known empty `image_features`, `video_features`, and `audio_features` tensors with the existing benchmark's `(0, 512)` FP32 contract; unknown required inputs fail closed. It records FP32 model, tokenizer, and runner SHA-256 values and writes a unique timestamped receipt. Python `py_compile` and an isolated fake-session input-contract probe passed. The traceback in the supplied output predates this working-tree version; no live parity was rerun because `:18094` has no current worker or lease. The earlier `.tmp/review/eg2-fp32-rtx-q8-mrl-parity-20261129.json` remains historical evidence and is not a reproduction bound to the patched runner hash.
- **Full Svelte check:** started to validate the TypeScript owner edit, then cancelled after its Node process grew to ~4 GiB and free host RAM fell to ~0.73 GiB without diagnostics. The process exited; a follow-up readback showed ~4.65 GiB free. Do not count this as a passing check.
- **Remaining shared blockers:** current workspace/source bindings and task-scoped actor authority remain unavailable; Phase 20 continues to defer `source_revision` writes. Therefore the EG2 cohort cannot be qualified for production cache warming, AE/ranker training, Qdrant/Neo4j projection, or ACE retrieval. The stale Graphify snapshot cannot be refreshed through a projection workflow until the existing admission owner returns safe admission. No `eg2-handoff-2026-11-29` work-state file was found in this checkout; this OpenSpec ledger is the updated handoff record.
- **Scope:** no PG18, Qdrant, Neo4j, or live Valkey mutation; no grant, service lifecycle action, model download, full backfill, or promotion.
- **Readback receipt:** `.tmp/review/parent-atlas-cache-parity-resource-readback-20261129T0748Z.json`, final SHA-256 `6742ff5e7ded1d245d2420eb7bb984b8d302dfd8a568a13d55317ad01d3a29b7`.
- **Lifecycle refresh:** `scripts/manage-llama-8090-vram.ps1 -Action status` at `07:54:44Z` reported `VERIFIED_STOPPED`, `:8090` no listener, slots unreachable, no lease, 6,475 MiB free, release unsupported; a port-scoped check found no `:18094` listener. This is resource headroom only, not an exclusive lease or worker-start approval.
- **Host processes:** the read-only process inventory showed no llama/EG2 writer; the largest Python was ~333 MiB under `chroma-mcp.exe`; other observed Python workers were under 3 MiB. After cancelling Svelte-check, RAM recovered to ~4.65 GiB free. Docker-owned services remain in their existing containers; none was restarted.

## EG2 handoff alignment (2026-11-29, verified in this session)

Supersedes any earlier count or status in this ledger that conflicts with this section.

| Item | Verified state |
|---|---|
| `codebase_chunk_eg2_embeddings` | 16,304 rows, all experimental (`input_truncated`: 23 true). Count held across repeated checks after writer stop. |
| EG2 writer | Stopped (no `build-eg2-index-batch` process). Last checkpoint `lastId` `137042fb-3f53-479e-8ea0-12cb7f0e3cba`, `.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json`. |
| `:18094` worker | Not verified running in this session. Earlier profile `prof_2026-11-28_23-22-00_308.json` (7/7 TRT-RTX node events) is historical evidence for that run only. |
| Guard suites | 47/47 pass across `eg2-reembed-batch-v1`, `eg2-write-authority-guard-v1`, `admission-write-guard-v1`, `embedding-input-guard-v1`. The reported `createEg2BlockedApplyReceiptV1` ReferenceError did not reproduce; the function is defined and exported. |
| Apply path | `--apply` is gated by `assertCanonicalWriteAuthorized` plus a per-row grant check inside the write transaction (`FOR SHARE`). Live refusal not re-run in this session. |
| Grant table | `atlas_actor_workspace_source_grants_v1`: 0 rows. No `task_id` or `scope` column; per-file limit is `permitted_source_refs`; operation scope comes from `assertCanonicalWriteAuthorized`. |
| Source bindings | Dry run only (`.tmp/atlas/eg2-bindings-dryrun-20261129.json`, `apply: false`, no writes). Candidate set: 20,745, `candidateBindingSetSha256` `sha256:378d05c116cc45ead95a94483434fd9cc7396dafe0a280d6ef324e47a7200d20`. Rows in PG18 for admitted revision `09e1d408`: 0. Review before approving: 2,981 `contentMismatch`, 3 `registryContentMismatch`, 8,062 `notInGraph`. |
| Chunk index revisions | 180,081 `codebase_chunk_index` rows carry workspace revision `e24bb971…` (the blocked graph revision), not `09e1d408`. All 16,304 EG2 rows join to a chunk by `source_id`. |
| BitFrost/Bifrost warmer | `scripts/cache/warm-bifrost-semantic-cache.mjs` now fails closed: a write run exits 2 without `ATLAS_ADMITTED_WORKSPACE_REVISION`; each record needs a valid `source_revision` and a matching `workspace_revision`; incident revision excluded. Candidates file (45 records) has no revision fields, so all 45 are refused. Dry runs wrote 0 keys. The stale duplicate under `sveltekit-frontend/scripts/cache/` is unchanged. |
| Valkey | DBSIZE 16,311 before and after the warmer checks. Another process changed the count between checks. |
| Parity receipt | `.tmp/review/eg2-fp32-rtx-q8-mrl-parity-20261129.json`: 6 inputs, one truncated, RTX worker `maxTokens` 512, model ID `embeddinggemma2-trt-rtx:epcontext` differs from the launcher's configured ID. Not a 1,024-token or production-worker reproduction. |
| Graphify | Status BLOCKED, `NOT_SAFE_TO_PROJECT`, stale by about 49,190 minutes. |

**Operator approvals still required (not performed):**
1. Re-issue tournament admission with `CANONICAL_SOURCE_BINDING_WRITE`.
2. Review the candidate classifications before any approval: 2,981 are `contentMismatch`, 3 are `registryContentMismatch`, and 8,062 are `notInGraph`; these are not content-reconciled rows. Exclude or resolve mismatches through the existing admission owner. Do not approve the candidate set as-is.
3. After Phase 20 permits the relevant revision writes and a fresh non-incident workspace admission exists, recalculate the candidate set after resolving/excluding the mismatches; approve only that reviewed set with its newly measured hash/count and the confirmation token `--confirm-canonical-source-bindings-v1=AUTHORIZE_CANONICAL_SOURCE_BINDING_WRITE_V1`. The current 20,745-row hash is not an apply approval.
4. Issue an active grant for the operator's actor (actor ID and payload to be supplied by the operator).
5. Set `ATLAS_ADMITTED_WORKSPACE_REVISION` from the accepted receipt.
6. Supply the EG2 canary confirmation token and the bound manifest SHA-256.

**Next executable:** remain read-only until Phase 20 permits the relevant revision writes, a fresh non-incident workspace admission is proven, and mismatched candidate rows are resolved or excluded. Then rerun the binding dry run and independently review its new count/hash; only a newly approved manifest and active actor authorization can proceed to the exact bounded binding apply, one-worker RTX parity, and a genuinely missing 100-chunk canary. Do not use the old 20,745-row hash or start 5,000-row cohorts from the current evidence.

## EG2 live end-to-end gate refresh (2026-11-29T08:08Z)
- **Fresh read-only gate:** `.tmp/review/graphrag-workspace-gate-after-scratch-20261129T080831Z.json`, SHA-256 `3e5ab59ce11b7cf7ec9ecc18f3ef608ad7c8f4242fca6659e5b6e6a07b40f6e2`. Admission `09e1d408…` / snapshot `e1935eb3…`; PG18 now confirms 20,745 bindings and one active grant, but still 0 Graphify executions. The shell pin is absent.
- **Scratch snapshot adversarial check:** `npx tsx scripts/atlas/capture-scratch-workspace-snapshot-v1.mts` produced `.tmp/atlas/workspace-snapshot-scratch-v1/scratch-snapshot-20261129T080345Z/summary.json`, SHA-256 `00933a25a8a395668f21da63e3d603093aec3d909bb49369b56183a5ee1aa4a8`. Byte readback passed for 33,026/33,026 recorded sources with 0 violations, but snapshot `671f9617…` does not match admitted snapshot `e1935eb3…`; the gate correctly remains blocked on `SHELL_OPERATOR_PIN_NOT_BOUND` and `SNAPSHOT_READBACK_NOT_BOUND_TO_ADMISSION`. Scratch receipt is not admission or current-workspace authority.
- **Authority/crosswalk:** the active grant is for `operator-james`, admitted revision `09e1d408…`, and only 1 permitted source reference. `codebase_chunk_index` has 180,081 rows on incident revision `e24bb971…`, 94,384 with NULL `workspace_revision`, and 0 on admitted revision `09e1d408…`. Do not run the requested chunk revision reindex: Phase 20 still defers revision writes, and a broad active-grant count does not authorize the 100-chunk cohort.
- **EG2 storage:** read-only PG18 census confirms 16,304 total rows: 15,304 under `semantic_768_eg2_trt_rtx_v1` and 1,000 historical GGUF-Q8 rows; 35 rows are marked truncated. The table has no `source_revision` or `workspace_revision` columns. Its HNSW index exists but is unfiltered across both representations. The 15,304 recipe-labeled rows are experimental; independently accepted GPU-profile provenance is still not proven.
- **Qdrant:** `codebase_chunks_768_eg2` and `atlas_codebase_eg2_mrl_v1` are absent; the 1,271-point historical Q8 and 5,000-point Turbo8 collections are not aligned to these PG18 rows. No Qdrant writes occurred.
- **Valkey:** read-only SCAN found DB size 16,311; `bifrost:sem:*` has 70 keys, while `atlas:bitfrost:v1:*`, `bitfrost:*`, `centroid:*`, and `ace:packet:*` each have 0. The 70 legacy Bifrost semantic keys do not prove EG2 BitFrost packet warming or ACE cache hits. Key values were not read and no cache writes occurred.
- **Runtime:** `:8090` is `VERIFIED_STOPPED`, slots unreachable, 6,342 MiB free, with no GPU lease; `:18094` has no listener. This is not worker admission. Graphify remains `BLOCKED` / `NOT_SAFE_TO_PROJECT` with a stale snapshot (~49,236 minutes).
- **End-to-end classification:** CREATED/WIRED helper work remains fixture-only; live PG identity and grant counts are observed, but the exact source crosswalk, admitted snapshot match, GPU execution provenance, EG2 Qdrant projection, Go Retrieval → SearchRuntime receipt, FourHead/ACE citation receipt, and revision-qualified BitFrost cache hit are NOT_PROVEN. No database, Qdrant, Valkey, Neo4j, source-revision, worker lifecycle, or production promotion writes/actions were performed.
- **Composite readback:** `.tmp/review/eg2-live-end-to-end-actual-readback-20261129T0808Z.json`, SHA-256 `17154ae340ed2f9398fc5268373c4762d24720756509eefdd1fe958e0239de1d`.
- **Next executable:** do not retry writer `--apply` or source revision backfill. First obtain a refreshed admission bound to the reviewed snapshot, establish the operator shell pin through the approved procedure, and prove the permitted sourceRefs actually cover a current qualified canary. Then verify a single lease-bound RTX worker and complete parity before canary; only afterward stage MRL/Qdrant/Go/ACE/cache wiring. Keep 5,000-row cohorts, AE training, and ranker promotion gated.

## EG2 handoff correction (2026-11-29, supersedes the "EG2 handoff alignment" section where they differ)

- **Row counts were misread.** `semantic_768_eg2_trt_rtx_v1` = 15,304; `embeddinggemma2-q8-challenger` = 1,000; table total 16,304. Earlier "pasted 15,304 does not match the database" statements were wrong.
- **The apply gate was unreachable.** `--apply` always hit an unconditional blocked-receipt `process.exit(2)` before the authority code. The earlier "apply path is gated" verification was a grep, not a reachability check. Fixed: the preflight now runs the real gate and writes a blocked receipt carrying the actual refusal.
- **Apply could never have committed.** The two resume paths and the post-insert readback called `validateBatch` without a grant, which refuses `GRANT_MISSING` in apply mode. Fixed.
- **Authorization gap closed.** The guard now refuses `SOURCE_REVISION_BINDING_MISMATCH` unless the chunk `source_revision` equals the admitted binding's.
- **Tests:** 51/51 across five files, including `build-eg2-index-batch-v1.apply-gate.test.mjs`, which runs the real builder with an unreachable `DATABASE_URL`. No test performs an authorized insert through the real builder; the "authorized fixture" test exercises the library with fakes.
- **Live checks:** `--apply` with the real admission and pin refused `LIVE_READBACK_UNAVAILABLE` (another session's capture `scratch-snapshot-20261129T075923Z` had no `summary.json`). 16-chunk dry run: 16 matched, 0 inserted.
- **Qualification measurement (read-only):** of 15,304 TRT rows, 9,745 have an admitted binding by path, 9,633 also have identical `source_revision`, 0 have chunk `workspace_revision` = `09e1d408`. All chunks: 274,465 total; 139,726 bound; 137,932 identical `source_revision`; 9 differ; 1,785 bound with null `source_revision`.
- **Open decision:** accept workspace authority from the admitted binding (identical `source_revision`) instead of the chunk's `workspace_revision` label. This avoids rewriting `codebase_chunk_index` but changes the authorization rule, so it is not applied. It would also need a disk-bytes-hash = binding `source_revision` check.
- **Structural blocker:** the resolver needs the newest scratch capture (by directory name) to equal the admitted snapshot `e1935eb3…`; no capture on disk matches it. An in-progress or crashed capture also blocks. Any workspace change yields a new snapshot, so the order is: freeze edits, capture, admit that capture, confirm bindings and grant still match its workspace revision, canary.
- **Unconfirmed:** grant `766baf4b…` (`operator-james`, `permitted_source_refs` = `*`, expires 2026-12-06): actor not confirmed by the operator in this session.

## EG2 binding-derived authority (2026-11-29, operator approved in chat)

- **Operator confirmations:** `operator-james` is the correct actor for grant `766baf4b…`. Operator said yes to the binding-derived check with a disk hash test.
- **Rule now in `eg2-write-authority-guard-v1.mjs`:** the admitted binding belongs to the trusted workspace revision; chunk `source_revision`, binding `source_revision` and the sha256 of the file bytes on disk are identical; the chunk workspace label no longer has to equal the admitted one. Null and incident chunk labels, missing bindings and grant failures are still refused.
- **Builder:** apply mode reads file bytes fresh (no cache), including in-transaction revalidation, and hashes the same bytes used for the text check. Apply receipts record `authorityBasis: ADMITTED_BINDING_BYTE_MATCH`. The EG2 table still has no revision columns.
- **Tests:** 53/53. Still no authorized insert through the real builder against an isolated database.
- **Measured read-only (TRT rows with identical chunk/binding source revision and non-null, non-incident label):** 6,058 files, 9,620 rows pass the disk check, 13 rows drifted on disk, 0 files missing. These rows are not relabelled or promoted.
- **Still blocking writes:** the resolver requires the newest capture's snapshot to equal the admitted `e1935eb3…`.

## EG2 source reconciliation (2026-11-29, read-only, one REPEATABLE READ transaction)

Script `.tmp/review/eg2-source-reconciliation-v1.mjs`; report `.tmp/review/eg2-reconciliation-20261129T081255805Z/report.json`. Source checks only: grant and workspace authority were **not** evaluated, so `SOURCE_QUALIFIED` is not write permission.

| Class (274,465 chunks) | Chunks | Has TRT vector | Truncated vector | No vector |
|---|---|---|---|---|
| SOURCE_QUALIFIED | 127,678 | 9,609 | 11 | 118,058 |
| NO_ADMITTED_BINDING | 134,739 | 5,535 | 24 | 129,180 |
| CHUNK_TEXT_NOT_IN_FILE | 10,062 | 0 | 0 | 10,062 |
| NULL_WORKSPACE_LABEL | 1,785 | 112 | 0 | 1,673 |
| DISK_DRIFT | 176 | 13 | 0 | 163 |
| FILE_MISSING | 16 | 0 | 0 | 16 |
| CHUNK_BINDING_REVISION_DIFFERS | 9 | 0 | 0 | 9 |

- **The 180,081-row `codebase_chunk_index` rewrite is not necessary** under the approved binding-derived rule: all 127,678 source-qualified chunks carry label `e24bb971…` and qualify without relabelling. A rewrite would not by itself add bindings, fix disk drift or add missing chunk text.
- Representations: TRT 15,304; Q8 challenger 1,000. Existing vectors reusable only subject to provenance policy (no per-row GPU/authority receipt link is established here): 9,609 untruncated; 11 truncated need replay.
- All 118,058 qualified missing chunks are in the 201,528-entry frozen manifest. Canary manifest `canary-100.ndjson`, sha256 `29e96a1ce65f46d9ce127dbf4c58e9f9cc6bf52446cd1cb7fadb080f405aebd9`; real-builder dry run: 100 matched, 0 present, 0 inserted.
- **Readback/grant dependency:** no cycle in the code. The resolver reads pin, admission receipt and newest capture only; the grant lookup consumes the resolved revision.
- **Concurrent agent:** `capture-scratch-workspace-snapshot-v1.mts` runs are launched from Antigravity (`language_server.exe` parent). Captures changed: `4693ee6f…` (transient drift), `671f9617…`, a third in progress at check time. No new capture or preflight was run by this session.
- **Permission gap:** EG2-specific write permission is only the CLI confirmation flag; the admission scope and grant (`permitted_source_refs` = `*`) are not EG2-operation scoped. Any local agent able to run the builder could pass the flag once the snapshot matches.
- `operator-james` confirmed by the operator. No `users` row (of 11) contains that string; an app-authenticated actor would not match this grant.

### EG2 canary guard rehearsal and ownership split (2026-11-29 ~00:17)

- **Rehearsal** (`.tmp/review/eg2-canary-guard-rehearsal-v1.mjs`, read-only): real grant loader and per-row guard over the 100 canary chunks with workspace trust **assumed**: 100/100 allowed; negative control (wrong disk hash) refused `DISK_SOURCE_REVISION_MISMATCH`. The row SQL is a copy of the builder's, without `FOR SHARE`. No insert exercised.
- **Ownership:** operator says Antigravity is working on the workspace snapshot/admission lane. This session does not capture, preflight or admit, to avoid duplication.
- At 00:15 no capture, admission or writer process was running; newest capture `081110Z` = `a53c52d0…` with `transientDriftObserved=true`; no preflight report newer than 11-27; admission file unchanged (snapshot `e1935eb3…`).

### EG2 grant wildcard correction (2026-11-29 ~00:30; supersedes the 100/100 rehearsal above)

- The canonical matcher (`actor-workspace-grant-v1.ts`, source-scope check) accepts exact normalized refs or explicit `permittedPrefixes`; `*` is not a wildcard. The admin grant route requires every listed ref to have a binding. Grant `766baf4b…` stores `{*}`, so under canonical rules it permits no bound source, and it could not have come through that route's validation.
- Only the EG2 guard treated `*` as a wildcard. Removed: exact membership required; a missing or empty list now refuses. The earlier "grant covers all source files" statement and the 100/100 rehearsal were wrong.
- A canary needs a grant listing the canary's exact source refs, issued through `/api/admin/atlas/workspace-source-grants`. Not performed.
- 00:28 state: no capture, admission, writer or worker process; newest capture `a53c52d0…` has drift; admission unchanged (`e1935eb3…`); no new preflight. Chunk labels: 180,081 `e24bb971…`, 94,384 NULL (none incident `c63620c4…`).

### EG2 source-binding qualification and authenticated grant follow-up (2026-11-29)

- **No bulk chunk rewrite:** keep `codebase_chunk_index` unchanged. The read-only reconciliation at `.tmp/review/eg2-reconciliation-20261129T081255805Z/report.json` identifies 127,678 chunks whose immutable source identity, binding revision and on-disk bytes match the admitted source binding. Under the binding-derived qualification rule, these do not need workspace-label rewrites. This is source-lineage evidence only; it does not grant write permission or establish that every stored vector is reusable.
- **Subset details:** 9,609 of those chunks have a non-truncated TRT-labeled vector and 11 have a truncated vector; 118,058 lack an EG2 vector. Vector producer provenance remains a separate gate. The 134,739 chunks without an admitted binding and all drift, missing-file, text-mismatch, NULL-label and binding-revision mismatch classes remain excluded pending targeted evidence or repair.
- **Admission/readback remains blocked:** gate receipt `.tmp/review/graphrag-workspace-gate-after-authority-20261129T0829Z.json` (SHA-256 `ed00436ad89e456066303b039366a8769cb607766208178fdd6196d0f3297f80`) reports 20,745 bindings, one active grant row, no shell operator pin, and blockers `SHELL_OPERATOR_PIN_NOT_BOUND`, `SNAPSHOT_READBACK_NOT_BOUND_TO_ADMISSION`, `SNAPSHOT_BYTE_READBACK_INCOMPLETE`. The admitted snapshot remains `e1935eb3…`; newest scratch readback is `a53c52d0…` and is not bound to it.
- **Exact admitted-manifest byte diagnostic:** `.tmp/review/eg2-admitted-manifest-byte-readback-20261129T083653.879Z/report.json` (SHA-256 `80923c34bcfec3a5361f2e1195db8546d527a59dfe5e0ede1757890fdbad60f9`) verifies the admission manifest checksum and self-digest, then finds 32,762 exact bytes, 7 missing files and 102 length/digest mismatches among 32,871 manifest entries. This diagnostic is not an admission receipt; it confirms the current worktree cannot satisfy full byte readback for that admitted snapshot.
- **Grant identity is not verified:** a read-only PG18 query finds the `operator-james` grant row active by time/status, but `operator-james` is not an active `public.users.id`; neither actor nor issuer resolves to an active app user. It has one permitted source ref, the literal `*` (not a wildcard under the canonical matcher), and the live grant schema has no `task_id` or `operation_scope`. Therefore it is not usable for EG2 writes. This supersedes prior ledger wording that treated the actor as confirmed.
- **Fail-closed code work:** `eg2-write-authority-guard-v1.mjs` and `build-eg2-index-batch-v1.mts` now require an authenticated active actor, active admin issuer, existing task, exact source refs, and `EG2_CANONICAL_EMBEDDING_WRITE` task scope at preflight and transaction revalidation. The current DB schema cannot satisfy that contract; the additive proposal `.tmp/review/eg2-task-operation-grant-schema-proposal-v1.sql` is prepared but unapplied. No grants were issued.
- **Verification:** guard/apply-gate Node suites 56/56; source-lineage readback tests 4/4; trusted-workspace/admission-panel Vitest 18/18. These are unit/fixture checks, not live authorized insertion proof. No database, Qdrant, Valkey, Neo4j, source-revision, GPU-worker or service-lifecycle writes/actions were performed.
- **Next gates:** an operator-bound shell pin and a fresh full byte readback for the admitted snapshot; a real authenticated actor and task; a compatible task/scope grant schema and issuer path; then a genuinely missing 100-row canary with finalized GPU execution proof. Do not restart indexing or update chunk revision labels to satisfy these gates.

### Operator identity clarification (2026-11-29)

- The operator explicitly confirmed in chat: **“operator james is me.”** This resolves the human attribution of the `operator-james` label; it does not by itself bind that label to the application's authenticated principal or authorize a database write.
- The application grant route records `issued_by` from `locals.user.id`; the `users.id` contract is an integer. The current grant stores `operator-james` for both actor and issuer, which did not match an active `public.users.id` in the read-only check. Do not guess the numeric app user ID from a display name. Bind the grant to the authenticated session principal through the existing route.
- The active row still has only a literal `*` source ref and lacks `task_id` / `operation_scope`; it therefore remains insufficient for the EG2 writer even with the operator's identity confirmed. No DDL, grant issuance, or canary was authorized or performed by this clarification.

### EG2 continuation readback after operator confirmation (2026-11-29)

- Operator confirmation is now accepted for the human identity associated with `operator-james`; application-principal binding is still unresolved because the grant table stores a text alias while `locals.user.id` / `public.users.id` is numeric. Do not infer the numeric ID or elevate the current grant.
- Fresh read-only gate: `.tmp/review/graphrag-workspace-gate-continue-20261129T004802Z.json`, SHA-256 `2655cdb02ede8de6544a2f06670abae893550508dbfc78bdd29cc0f1c3fcb715`. It remains `BLOCKED` with the same three blockers: missing shell operator pin, scratch snapshot not bound to admitted `e1935eb3…`, and incomplete byte readback. It reports 20,745 source bindings and one active-by-status/time grant row.
- Read-only task lookup: `task-57581` is not present in `public.kanban_tasks`; no EG2 task candidate was found by `feature_label` or `validation_command`. Do not reuse the background process ID as a task authorization.
- The table still has zero task-scoped or operation-scoped grants. Continue with independent read-only work; do not issue a grant, apply the prepared DDL, run a canary, or start a worker until a real app principal/task and the required approval gates are bound.

### EG2 admin grant route task-scope support (2026-11-29, code/fixture only)

- The existing admin grant route now accepts optional `taskId` + `operationScope` only as a pair; the only accepted scoped operation is `EG2_CANONICAL_EMBEDDING_WRITE`. `actorId: "self"` resolves to the current authenticated session's numeric user ID; other actor IDs must resolve to an active `public.users` principal. The route verifies the authenticated issuer is still an active admin, the referenced task exists, and the task/scope columns are installed before attempting the scoped insert. If columns are absent, it returns `TASK_SCOPED_GRANT_SCHEMA_UNAVAILABLE` and rolls back; generic source-only grants retain the legacy insert shape.
- The prepared task/scope DDL proposal was tightened to include `task_id` and `operation_scope` in the immutable-grant trigger and to replace the active-grant uniqueness key with a task/scope-aware key without creating a gap in the old uniqueness guarantee. Proposal remains unapplied.
- Focused route tests: `cd sveltekit-frontend && npx vitest run src/routes/api/admin/atlas/workspace-source-grants/server.route.test.ts` -> **4/4 passed**. Coverage: unpaired task/scope rejected before DB access; absent schema fails closed with no INSERT; inactive actor fails closed with no INSERT; `self` binds to the authenticated user ID in a task-scoped insert fixture.
- `npm run check` was started but stopped cleanly when the check process reached about 5 GiB and host free RAM was about 494 MiB. No type errors had appeared before interruption; full Svelte/TypeScript check remains **unverified**, not passed. Scoped `git diff --check` passed.
- No DB/DDL/grant/source/index/cache/graph writes, canary, worker start/stop, or production promotion occurred. No OpenSpec task is marked complete based on fixture tests.

### INCIDENT: grant schema change committed during a rehearsal (2026-11-29 ~00:53, Claude Code)

- **Approval was rehearsal only.** The schema change was **committed** to live PG18. Cause: the generated script lost the backslash on `\set ON_ERROR_STOP on`; the resulting SQL statement ran on into `BEGIN;` and failed, so everything after it ran in autocommit and the final `ROLLBACK` had no transaction.
- **Committed:** nullable columns `task_id`, `operation_scope`; validated constraints `..._task_scope_pair_v1` and `..._task_fk_v1` on `atlas_actor_workspace_source_grants_v1`. No index, no temp table.
- **Verified read-only afterward:** 1 grant row, content excluding the new columns identical to pre-image (md5 `6712982f1db6e085f96b59419ee067c1`), 0 test rows, 0 rows with task or scope set.
- **Behaviour tests did not run** (the DO block failed atomically). Do not cite this as a successful rehearsal or an approved apply.
- **Open finding from reading the trigger:** `atlas_guard_actor_workspace_source_grant_v1` does not list `task_id`/`operation_scope` as immutable, so a revocation update could rewrite them. Untested.
- **Awaiting operator decision:** revert to pre-image or keep. No further schema writes until then.
- Evidence: `.tmp/review/eg2-grant-schema-{preimage,postimage}-20261129T005254.txt`, `eg2-grant-schema-rehearsal-20261129T005254.log` (sha256 `53f7016c…`).

- **Operator decision (2026-11-29): "keep"** the committed `task_id`/`operation_scope` columns and two constraints. Not an approval for a trigger change, a grant, or any EG2 write. Behaviour tests and the trigger fix are to be run in a scratch database first.

### Grant rules and trigger: scratch-database test (2026-11-29, `legal_ai_live_integration_scratch`, rolled back)

- **Valid run:** `.tmp/review/eg2-grant-scratch-test-v5.sql` / `.log` (sha256 `05dd80e1…`), using the function, pair check and FK definitions read from live `legal_ai_db`. 25 cases; the single FAIL is the expected reproduction of bug 1. No leftover schema; live data and trigger unchanged.
- **Bug 1 (live now):** `..._task_scope_pair_v1` accepts a task with NULL `operation_scope` (CHECK treats NULL as satisfied). The builder's loader filters on `operation_scope`, so such a row would not load.
- **Bug 2 (live now):** the current trigger accepts a revocation that erases or swaps `task_id`/`operation_scope`.
- **Fixes, tested, NOT applied:** `eg2-grant-pair-check-fix-proposal-v1.sql` (sha256 `bf031746…`) and `eg2-grant-trigger-fix-proposal-v1.sql` (sha256 `77fecd3f…`). With both installed, all 14 post-fix cases behaved as expected, including normal revocation of scoped and unscoped grants.
- **Invalid runs:** scratch v1–v3 reused `eg2-task-operation-grant-schema-proposal-v1.sql`, which another session edited at 00:55 (sha256 `ddb77461…` → `d72fd649…`, adds its own trigger replacement). Their "current-trigger" results do not describe the live trigger. That edited file also differs from what was committed to live, and does not fix bug 1 as far as this session verified.

### Grant pair-check and trigger fixes APPLIED to live `legal_ai_db` (2026-11-29, operator: "apply both fixes")

- Script `.tmp/review/eg2-grant-fixes-apply-v1.sql` (sha256 `ea0f94f4…`), `psql -v ON_ERROR_STOP=1 --single-transaction`, exit 0.
- Pre/post diff (`eg2-grant-fixes-{preimage,postimage}-20261129T012818.txt`) shows only the two intended changes: the pair check now requires non-null task and scope; the immutability trigger now also compares `task_id`, `operation_scope`, `grant_id`.
- 1 grant row, identical content digest before and after; 0 rows with task or scope; trigger enabled; check validated; EG2 rows unchanged (15,304 TRT + 1,000 Q8).
- Behaviour was proven in the scratch run (v5), not by writes to live.
- The current live definitions supersede `eg2-task-operation-grant-schema-proposal-v1.sql` (including its 00:55 edit). **Do not apply that file.**
- Not approved or performed: task creation, grant issue or revoke, snapshot admission, EG2 write.

## EG2 authorized indexing: task checklist (2026-11-29)

Board task: `parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1` (created through `createKanbanTask`, operator: "create eg2 task"; `todo`/`pending`, unclaimed, `proposal_only`). It owns runs, checkpoints and receipts; background IDs such as `task-57581` are not authorization tasks. The task alone grants nothing.

- [x] Operator confirms they are `operator-james` (name only; no application user bound yet)
- [x] 20,745 source bindings committed for `09e1d408…` (PG18 readback)
- [x] `--apply` gate reachable; refuses before database/worker access; grant passed to every validation (57/57 across five files; fakes for the authorized-insert case)
- [x] Binding-derived source rule with disk-byte hash; `*` is not a wildcard
- [x] Read-only chunk reconciliation: 127,678 source-qualified at that time; the 180,081-row rewrite is not needed
- [x] Grant `task_id`/`operation_scope` columns kept; pair-check and immutability-trigger fixes applied live and read back
- [x] Persistent EG2 board task created
- [ ] Application user ID bound through a normal (non dev-bypass) admin session
- [~] Admin grant route issues task-scoped grants (4/4 route tests; not exercised against the running app; authored by another session)
- [ ] Authorized insert, rollback and idempotent replay through the real builder against an isolated PostgreSQL
- [ ] Stable snapshot admitted and operator pin bound. Latest pasted candidate `1aa4d253…` derives workspace `5ebcd7cf…` (not `09e1d408…`); source-selection plan BLOCKED: `SOURCE_INVENTORY_HYGIENE_NOT_BOUND_TO_SNAPSHOT`, `SOURCE_SELECTION_CHECKSUM_MISMATCH`, `CANONICAL_SOURCE_COUNT_MISMATCH`. If `5ebcd7cf…` is admitted, bindings, grant, counts and canary manifest must be redone for it
- [ ] Exact-file task-scoped grant issued; `operator-james` grant revoked
- [ ] Worker model ID and token limit reconciled with the run records of the stored vectors
- [ ] Authorized 100-chunk canary, finalized GPU execution proof, idempotent replay
- [ ] Checkpointed 5,000-chunk cohorts
- [ ] MRL prefixes, pgvector/Qdrant projection, BitFrost warming, MCP search, outcome-grounded recommendations

### Snapshot 1aa4d253 reconciliation (2026-11-29 ~01:38, read-only; scratch reports only)

- The first three plan blockers came from `canonical-source-inventory-hygiene-v1.json` describing snapshot `e1935eb3…`. Re-running hygiene and plan for `1aa4d253…` (`.tmp/atlas/reports/{hygiene-1aa4d253,plan-1aa4d253-v2}.json`) clears the checksum and count mismatches and now blocks on `SNAPSHOT_BYTES_READBACK_NOT_PROVEN` (plus hygiene not bound as a result). No guard changed; tracked hygiene report unchanged.
- At 01:38, 7 of 33,028 snapshot files differed on disk (0 missing): EG2 builder, guard and two tests (01:33-01:37 local, **not edited by this session then**), grant route and its test (01:02-01:03), and this ledger (01:30). `1aa4d253…` is stale: do not admit it.
- Published snapshot JSON under `docs/reports/workspace-source-snapshots/` is not part of the captured source list (0 entries).
- Binding differential vs `09e1d408…` (`.tmp/review/eg2-binding-differential-1aa4d253.json`): 20,726 unchanged, 17 modified, 2 removed; 12,285 snapshot sources had no old binding. By chunk `source_revision` only: 137,932 → 137,740 chunks still match; vectors 9,633 → 9,620 (11 truncated). Not a disk or chunk-text qualification; figures must be redone on the final snapshot.

## ▶ COMPACTION HANDOFF — EG2 (2026-11-29 ~01:43 local). START HERE; supersedes earlier EG2 sections where they differ

Board task `parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1` (unclaimed, `proposal_only`; grants nothing). Work-state list `eg2-handoff-2026-11-29`. The checklist is in the section "EG2 authorized indexing: task checklist" above.

### Live state (read back at 01:43)
- `semantic_768_eg2_trt_rtx_v1` 15,304 rows (last insert 06:50 UTC); `embeddinggemma2-q8-challenger` 1,000. All experimental. Table has no source/workspace revision columns.
- Checkpoint `.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json`: `lastId` `137042fb-3f53-479e-8ea0-12cb7f0e3cba`. No listener on `:18094` or `:8090`.
- Builder and guard last modified 01:33 by something other than the previous Claude Code session. **Last 57/57 run predates those edits: rerun first.** Other sessions are not confirmed stopped.

### Batch embedding path
- Builder `scripts/atlas/build-eg2-index-batch-v1.mts`, library `scripts/atlas/lib/eg2-reembed-batch-v1.mjs`, guard `scripts/atlas/lib/eg2-write-authority-guard-v1.mjs`, launcher `scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1`.
- 8 texts per request; checkpoint per committed batch; operator cohort size 5,000. About 560 chunks/min with the 60 s `VERIFIED_STOPPED` cache is a pasted run report, not reproduced here.
- Frozen manifest `.tmp/review/eg2-reembed-manifest-20261129T001042415Z/eligible.ndjson` (201,528). Do **not** canary from it with `--limit=100`: its first 100 were already embedded and 42 had no binding.
- 100-chunk test file built against `09e1d408…`: `.tmp/review/eg2-reconciliation-20261129T081255805Z/canary-100.ndjson`, sha256 `29e96a1ce65f46d9ce127dbf4c58e9f9cc6bf52446cd1cb7fadb080f405aebd9`. Revalidate or rebuild for the final snapshot.
- Unresolved: worker model ID (`embeddinggemma2-trt-rtx:epcontext` in suggested command and parity receipt vs `embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx` in launcher) and token limit (launcher 1024; parity 512; manifest flags `truncatedAt512`).

### BitFrost warming and Redis/Valkey centroid helpers (found; no live cache hit proven)
Importer counts = non-test files with a matching import under `sveltekit-frontend/src`, `scripts`, `packages` (text search; not traced to a live ACE caller).

| Helper | Non-test importers |
|---|---|
| `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-residency-warming-v1.ts` | 2 |
| `…/cache/bitfrost-token-fsm-v1.ts` | 5 |
| `…/cache/centroid-artifact-v1.ts` | 3 |
| `…/cache/bitfrost-hotness-admission-policy-v1.ts` | 0 |
| `…/cache/context-prefix-bitfrost-v1.ts` | 0 |
| `…/cache/gemma-representation-cache-key-v1.ts` | 0 |
| `…/cache/centroid-cosine-index-v1.ts` | 0 |
| `scripts/atlas/lib/valkey-centroid-cache-v1.mjs` | 0 |

- Fixture tests: 63/63 (five BitFrost/centroid suites, earlier report run). Fixtures only.
- `scripts/cache/warm-bifrost-semantic-cache.mjs` (Bifrost `bifrost:sem:*`, a different system from BitFrost) now fails closed: write needs `ATLAS_ADMITTED_WORKSPACE_REVISION`; each record needs matching `workspace_revision` and a `source_revision`. All 45 candidates refused; no keys written. The copy under `sveltekit-frontend/scripts/cache/` is stale and unchanged.
- Older packet-keyed warmers (`sveltekit-frontend/scripts/atlas/phase7-*`, `phase8*-bitfrost-*`, `phase9-bitfrost-semantic-cache.mjs`) use legacy keys; their bodies were not reviewed.
- Rules: cache descriptors only (no vectors, source bodies, KV/token state); one existing owner; no EG2 warming before qualification; no GPU warming while EG2 owns the GPU.
- Next cache work: trace the importers to the ACE `ContextManifest` caller; require same admitted packet identity on read and write plus fresh read authorization; then measure hit rate and invalidation. Centroid artifacts need qualified vectors.

### Authority state
- Apply requires: confirm flag, `--task-id`, `--actor-id`, trusted workspace (pin = admission = newest capture snapshot), scoped grant for an active app user with active-admin issuer, exact `permitted_source_refs` (`*` is not a wildcard), chunk = binding = disk-byte source revision.
- Live grant table: `task_id`/`operation_scope` plus fixed pair check and immutability trigger APPLIED. Do not apply `eg2-task-operation-grant-schema-proposal-v1.sql`. Only grant is unscoped `operator-james` `{*}` (unusable).
- Operator confirmed the name `operator-james`; app numeric user ID still unknown (6 active admins; none matched by email/name search). Route refuses the dev-bypass session; accepts `actorId: "self"`.
- Admitted: workspace `09e1d408…`, snapshot `e1935eb3…`, 20,745 bindings. Candidate snapshot `1aa4d253…` (workspace `5ebcd7cf…`) is **stale**; do not admit.
- `codebase_chunk_index` rewrite (180,081 rows) is not needed under the binding-derived byte rule.

### Next, in order
1. Operator confirms **all** other sessions and background editors are stopped ("all stopped").
2. Confirm files are quiet; review and rerun the five EG2 test files and the grant route test.
3. Authorized insert / rollback / replay through the real builder on an isolated PostgreSQL (not done).
4. Finish all repo and ledger edits, then no edits until approval.
5. `npx tsx scripts/atlas/capture-scratch-workspace-snapshot-v1.mts`; publish the snapshot; then derive (`derive-workspace-revision-from-sealed-multi-repo-snapshot-v1.mts --snapshot --readback --report`), hygiene (`audit-canonical-source-inventory-hygiene-v1.mts --manifest --report`), plan (`plan-graphify-source-selection-from-snapshot-v1.mts --manifest --hygiene --report`), preflight (`audit-workspace-revision-tournament-source-authority-v1.mts --plan --hygiene --derivation --report`). Always pass new `.tmp/` report paths.
6. Operator approves admission; redo binding differential, bindings, counts and 100-chunk file for that revision; set pin.
7. Operator: app user ID (normal sign-in), exact-file scoped grant, revoke `operator-james`.
8. Settle worker settings; operator approves canary incl. worker start/stop; verify GPU profile and replay; only then 5,000-chunk cohorts; then MRL, pgvector/Qdrant, centroid/K-means, BitFrost warming, AE/classifier, MCP search.

### Safety lessons
- A rehearsal committed live DDL (lost `\set`). Use `psql -v ON_ERROR_STOP=1 --single-transaction`, print the file first, test in the scratch DB.
- Check file hashes before reusing a file another session can edit.
- A grep is not a reachability check; run the real builder.

### Binding-derived EG2 qualification and source-selection refresh (2026-11-29, code/fixture + read-only)

- **Binding qualification implementation:** the existing EG2 guard now has a separate `verifyEg2BindingDerivedChunkProvenanceV1` evidence path. It verifies the exact source reference and admitted immutable binding, recomputes the binding checksum, hashes the exact source bytes, checks the stored file digest/length, proves one unique chunk byte span, validates the stored chunk-hash contract and line range, and compares the exact embedding-input digest with the frozen manifest. It preserves historical revision labels, rejects the incident revision, and returns evidence with `canonicalAuthority: false`; it does not grant permission or mutate lineage.
- **Builder behavior:** source files are grouped in a per-pass cache and SHA-256 verified once per unique resolved path; transactional revalidation creates a fresh cache. Apply still requires the existing independent trusted-workspace, authenticated task/scope grant, and transaction-boundary checks.
- **Focused regression:** `node --test scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs` -> **41/41 passed**. This is helper/builder-fixture proof, not an authorized live insertion or production admission.
- **Source-selection diagnosis:** read-only hygiene against the exact `1aa4d253…` manifest produced `.tmp/review/parent-atlas-source-hygiene-20261129.json`: 33,028 manifest paths, 32,806 canonical candidates, zero known-junk matches, recurrence exclusion proven, but `SNAPSHOT_BYTES_READBACK_NOT_PROVEN` (33,021 exact byte matches; seven changed files). A fresh planner run against that hygiene report produced `.tmp/review/parent-atlas-source-selection-20261129.json`, still `SOURCE_SELECTION_PLAN_BLOCKED` with `SNAPSHOT_BYTES_READBACK_NOT_PROVEN` and the consequent `SOURCE_INVENTORY_HYGIENE_NOT_BOUND_TO_SNAPSHOT`. The old cross-snapshot checksum/count mismatch is no longer the primary blocker.
- The seven byte-drift paths are the retrieval-fusion `tasks.md`, EG2 builder, EG2 batch test, EG2 authority guard and its test, and the workspace-source-grant route and its test. No current published manifest passed exact byte readback; the immediately preceding `4693ee6f…` manifest also predates these contents. Do not admit either snapshot or use it to qualify production writes. Do not capture again while these edits are still in flight; first finish the planned source-selection fix, then perform one stable capture/readback/admission cycle.
- The taskboard already contains `parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1`, status `pending` / lane `To do`, no receipts. No duplicate task was created, no task status was changed, and no grant or database/Qdrant/Valkey/Neo4j/GPU/service write/action occurred.
- Receipts: hygiene `.tmp/review/parent-atlas-source-hygiene-20261129.json`; selection `.tmp/review/parent-atlas-source-selection-20261129.json`. Both are diagnostic read-only outputs, not admission receipts.

### Scratch snapshot attempt after planner diagnosis (2026-11-29, read-only; blocked)

- One stable-capture attempt ran after the hygiene/planner mismatch was corrected. `.tmp/atlas/workspace-snapshot-scratch-v1/scratch-snapshot-20261129T094522Z/summary.json` reports 33,028/33,028 exact source-byte readback, but status is `SNAPSHOT_READBACK_BLOCKED` because the capture itself is `CAPTURE_BLOCKED`; capture violations are `GIT_CHANGED_DURING_CAPTURE:` and `WORKSPACE_CHANGED_BETWEEN_SCANS` after three attempts. This is not a sealed or admitted snapshot. No further capture was attempted.
- Captured root state identifies concurrent submodule changes in `claude-mem` and `turbovec`; their worktree changes are preserved. `granite-docling-258M` also has a dirty `LLMS.md` path. Do not reset, clean, stage, or otherwise modify these submodules as part of EG2 work.
- Existing exclusion policy explicitly excludes `.tmp/` artifacts, so the diagnostic receipts written there do not enter the source inventory. `tasks.md` remains a versioned source in the snapshot; any later ledger edit makes an already captured frame stale, so freeze source edits before the next single capture/readback cycle.
- Scratch artifacts: `snapshot.json` SHA-256 `3194731813f693a5961e568666e4396076ad741c3485b1a254391af45d19a964`; `readback.json` SHA-256 `b5e9f3ab3450164148789d95ad54027ab1bbea9667dc47a6a606163abebd89c0`; `summary.json` SHA-256 `73ad1a95195d2bbc16c3b64c4c3a3b84677179f65c623ecf233afc5267ad4b2f`. The 100% byte count does not override the blocked capture status.

### Authenticated identity and task integration checkpoint (2026-11-29, read-only)

- Signed-in application readback at `/api/auth/me` returned an active admin principal with numeric user ID `1`. The admin-grant route's existing `actorId: "self"` path binds to that authenticated session ID, and the route verifies active actor/issuer, exact sources, trusted workspace authority, task existence, and the paired `EG2_CANONICAL_EMBEDDING_WRITE` scope before inserting.
- Read-only task API verification returned exactly one `parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1` ticket. It remains `todo`/`pending`, unassigned, with `sourceRevision: null`, no attempts, and `canonicalAuthority: false`. No duplicate ticket was created or claimed.
- **Grant remains unissued:** the current source-selection/snapshot state is not admitted, so the grant route's trusted-workspace requirement is not satisfied. Do not treat the application identity resolution or existing fixture tests as permission to bypass that gate.
- Evidence came from the signed-in `/api/auth/me` response and read-only `/api/admin/atlas/kanban-tickets?taskId=...` response. No grant, database, projection, cache, graph, worker, or task-state mutation occurred.

### Binding-based qualification and canonical snapshot preflight refresh (2026-11-29)

- The binding-derived EG2 path described above remains the selected design: immutable source binding + exact source bytes + exact chunk span/hash + frozen embedding-input digest. It does not rewrite `codebase_chunk_index` or convert historical labels into current revisions. The 41/41 focused guard/builder fixture result remains the latest independently rerun result in this worktree; broader 51/51 figures from the supplied report are not independently rerun here.
- The signed-in application identity is now independently read as active admin principal ID `1`. The operator has confirmed that `operator-james` is them. This resolves the identity lookup, but does not issue a grant or authorize a write. The existing task `parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1` remains pending, unassigned, and without a task source revision.
- The previous planner blocker was the scratch manifest path, not source hygiene. The maintained `capture-workspace-source-snapshot-v1.mts` owner published the same verified snapshot revision into the required canonical manifest path; it did not admit workspace authority. Full uncached capture succeeded with 33,028 sources across six repositories and zero capture violations. Snapshot: `sha256:66b8b2afbc205e329b7d1660bb4db2126053f47646ca80eeac12bca361fb401f`.
- Exact byte readback succeeded; hygiene passed with 33,028 candidate paths, 32,806 canonical sources, zero known-junk matches, and recurrence prevention proven. Source inventory checksum: `sha256:425b71c65966890ce5edc2d9bbe972b8a52f163e320d7b19f364a37436f49531`. Source selection checksum: `sha256:61caa545fe94054ce35e34901f847d84a13c6b49a534a3e2b544e3e07ec43e5b`.
- Workspace revision candidate: `sha256:aecb8f93982fbb826ccf4b3129c421bd1bf442714adab470bae90b06ce3add4b`. The read-only preflight is `CANDIDATE_READY_FOR_EXPLICIT_TOURNAMENT_ADMISSION`, with `authority: false` and `workspaceRevision: null`. It is a candidate, not admission. The operator must approve the exact manifest and validation receipt hashes before the existing admission owner can write its admission receipt.
- Receipts: `.tmp/review/parent-atlas-workspace-revision-66b8b2af.json`, `.tmp/review/parent-atlas-source-hygiene-66b8b2af.json`, `.tmp/review/parent-atlas-source-selection-66b8b2af.json`, and `.tmp/review/parent-atlas-authority-preflight-66b8b2af.json`. All are local diagnostics; no PG18, Qdrant, Valkey, Neo4j, taskboard, GPU, or service lifecycle writes/actions occurred.
- This ledger edit changes a tracked source included in workspace snapshots. Therefore the just-produced preflight is valid evidence for its captured source state but must be refreshed after this edit before any admission. No admission, grant, canary, or indexing command was run.

### EG2 single-worker and descriptor-only cache hardening (2026-11-29)

- The existing batch builder keeps its supported batch size at 8; no larger engine batch was proven. Its existing 60-second verified-stopped cache and exclusive per-profile claim remain in place. `--apply` and `--check-worker` now require the existing `.tmp/atlas/gpu-vram-lease.json`, a matching `--gpu-lease-owner`, verified stopped-state admission, and a satisfied recorded VRAM floor before worker access. The accepted GPU-run receipt carries the lease owner, grant time, and grant-time free VRAM. This proves lease-contract validation in fixtures, not a live lease or worker.
- Latest read-only lifecycle check (2026-11-29 20:20Z): `:8090` has no listener, `gpuLease=null`, and 6,716 MiB free; admission state is `VERIFIED_STOPPED` with the 2,000 MiB resource threshold met. `:18094` has no listener. This is not a lease or worker authorization.
- The existing `scripts/atlas/lib/valkey-centroid-cache-v1.mjs` now caches only revision-addressed durable centroid artifact references and SHA-256 checksums, with a maximum/default seven-day TTL. The legacy numeric-vector write API fails closed and numeric reads are treated as misses. No application caller or live warm path was added.
- Prefill remains dry-run/fixture-only: `buildBucketWarmPlanV1` currently emits legacy `bifrost:sem:*` keys, and the Graphify snapshot is stale with `NOT_SAFE_TO_PROJECT`. The latest status scan reported zero centroid, BitFrost, GPU/Karpathy, and ACE-rank keys. The deployed Valkey eviction policy is unverified (`CONFIG GET` census returned `NOAUTH`); compose files differ (`noeviction` in the main stack, `volatile-lru` in the GPU stack). No live cache write or LRU claim is made.
- **Verification:** `node --test scripts/atlas/build-eg2-index-batch-v1.apply-gate.test.mjs scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs scripts/atlas/lib/valkey-centroid-cache-v1.test.mjs` -> **66/66 passed**, including the real builder refusing a missing lease before database access. `git diff --check` passed. No DB/Qdrant/Valkey/Neo4j writes, GPU worker start, service restart, Graphify projection, or indexing apply occurred.
- Re-ran existing SvelteKit fixtures: `npx vitest run src/lib/server/atlas/cache/bitfrost-residency-warming-v1.test.ts src/lib/server/atlas/cache/centroid-artifact-v1.spec.ts src/lib/server/atlas/cache/centroid-cosine-index-v1.spec.ts` -> **51/51 passed**. These remain fixture evidence only.
- **Next gate:** stabilize the worktree, refresh and admit a current snapshot, establish the exact task-scoped embedding grant, then obtain a one-worker lease. Only after that can a genuinely missing canary run; do not start the 5,000-row cohorts or warm production buckets yet.

### EG2 multimodal TensorRT-RTX Python-wheel bridge (2026-11-29)

- **Implementation:** the existing app multimodal encoder now supports an explicit `trt_rtx` mode for its existing text, vision, and audio ONNX sessions. Node keeps its existing local processor and worker-thread path; the three graph runs are sent as bounded typed-tensor RPC to the existing Python ONNX service owner. `cpu` remains the default. RTX mode requires a loopback worker URL, a shared RPC token, a healthy strict TensorRT-RTX worker, engine version `1.7`, and matching hashes for all 13 pinned Q8 model/processor artifacts. It refuses CPU fallback or a graph/artifact identity mismatch.
- **Python worker mode:** `GEMMA2_MULTIMODAL_TRT_RTX_ENABLED=1`, `ORT_PROVIDER_MODE=trt_rtx`, `ORT_FALLBACK_TO_CPU=0`, `ORT_WORKERS=1`, loopback `HOST`, a dedicated port, the verified Q8 artifact directory, and `GEMMA2_MULTIMODAL_RPC_TOKEN` are required. It creates separate strict RTX sessions for `model_quantized.onnx`, `vision_encoder_quantized.onnx`, and `audio_encoder_quantized.onnx`. This does not change the receipt-matched text-only FP32 EPContext `:18094` code-index worker or its launcher.
- **Status:** `IMPLEMENTED` in source; no GPU service was started and no provider placement is proven for these three Q8 graphs. Unit/integration tests were not run in this pass. The 13-file local artifact pin is checked by the app and worker, but upstream checkpoint lineage remains unverified. The worker still needs an approved lifecycle/lease integration and representative per-graph ORT profile before `LIVE_PROVEN`.
- **Safety boundary:** worker binds to loopback, requires bearer-token authorization for tensor inference, caps each tensor request/output at 32 MiB, accepts only modality-specific tensor names/dtypes, and reports graph artifact hashes and per-session providers. It receives preprocessed tensors, not original evidence media, and writes no database/cache/projection data.
- **App settings:** set `ATLAS_EG2_MULTIMODAL_ONNX_PROVIDER=trt_rtx`, `ATLAS_EG2_MULTIMODAL_TRT_RTX_URL=http://127.0.0.1:<dedicated-port>/`, and `ATLAS_EG2_MULTIMODAL_TRT_RTX_TOKEN` only when the worker is started under the approved GPU lifecycle owner. Leave these unset for the existing CPU reference path.
- **Files:** `scripts/atlas/gemma2-onnx-embed-server-v1.py` and `sveltekit-frontend/src/lib/server/evidence/embeddinggemma2-onnx-image-v1.ts`. This tracked ledger edit invalidates any previously captured workspace snapshot; refresh it before workspace admission.

#### Multimodal bridge follow-up — GPU-free validation and status correction (2026-11-29)

- **CREATED:** Reused the existing ARPC envelope owner and Python `duckdb_bytea_rpc_packet_v1` codec for binary MessagePack tensor RPC. The request and response use SHA-256-framed ARPC packets; tensor bytes remain typed binary values instead of base64 JSON.
- **WIRED:** The existing SvelteKit encoder keeps CPU as the default. `ATLAS_EG2_MULTIMODAL_ONNX_PROVIDER=trt_rtx` is now required explicitly; a worker URL alone no longer changes providers. The bridge validates response request ID, modality, model revision, graph checksum, provider, and worker instance identity. Returned vector metadata carries the selected provider and worker instance ID.
- **FIXED:** Moved the `texts` Pydantic validator from `MultimodalRunRequestV1` to `TokenizeRequest`. Before the fix, importing the worker failed with Pydantic `decorator-missing-field`; the worker module now imports and its request contracts validate. The ARPC helper also imports without requiring Arrow when only binary packet encode/decode is used.
- **GPU-free checks:** `py -3.13 -m pytest python/tests/test_eg2_multimodal_bridge_contract_v1.py -q` -> **4 passed**. `npx vitest run src/lib/gpu/arpc-envelope-v1.spec.ts src/lib/server/evidence/embeddinggemma2-onnx-image-v1.spec.ts src/lib/server/evidence/eg2-onnx-worker-client.spec.ts` -> **15 passed, 2 skipped**; local CPU fixture inference passed for text, image and audio. `npx tsc --noEmit --pretty false --incremental false` -> **exit 0**. `git diff --check` -> **exit 0**. A separate Q8 CPU call accepted empty `image_features`, `video_features`, and `audio_features` tensors with shape `[0,512]`, returning finite `[1,768]` output.
- **Artifact inventory:** Re-ran `eg2-model-manifest-v1.py` read-only. Local Q8 artifact set is **849,919,214 bytes**, identity `sha256:c6d03768d23c8386dd81514b055463ac36313dff9690797d92f4b9ba760cce00`; graph metadata is readable and all listed files are present. This local artifact identity still declares upstream revision `UNVERIFIED`. Installed environment reports ONNX Runtime `1.32.0`, `onnxruntime-ep-nv-tensorrt-rtx-cu13` `0.5.0`, and the 1.7 plug-in DLL. Before explicit plug-in registration, ONNX Runtime enumerated only CPU/Azure providers and only a CPU EP device; this is not ABI-registration or RTX execution proof.
- **Static compatibility findings:** The Q8 text/vision/audio graphs expose dynamic input dimensions. Graph inventory records `NonZero=0/1/1` and `com.microsoft` nodes `243/131/123` respectively. TensorRT-RTX 1.7 documents `NonZero` as unsupported, so strict unchanged vision/audio graph execution remains unproven and is a likely blocker. CPU acceptance of zero-sized modality tensors does not prove RTX support for those shapes.
- **EXECUTION_PROVEN:** No new TensorRT-RTX multimodal inference was run. Existing app CPU text/image/audio fixture execution is proven for this worktree only.
- **PARITY_PROVEN:** Not proven for RTX. Same-tensor CPU-versus-RTX comparisons, cross-modal retrieval, MRL checks over this bridge, profile finalization, cold/warm engine cache behavior, and peak-memory measurements remain open.
- **PRODUCTION_ADMITTED:** No. The latest read-only check found no GPU lease, `:8090` listening (PID `18052`), `:18094` stopped, and **2,651 MiB** free on the RTX 3060 Ti. No service was restarted, no worker was started, and the existing text-indexing process/checkpoint was not touched. The `.venv-eg2-gpu` used by the existing RTX launcher lacks Python `msgpack`; no package was installed. Therefore ARPC transport was unit-tested at the TypeScript envelope and Python contract boundaries, not round-tripped through a running bridge.
- **DirectML non-text queue item:** Added as a separate backlog: inventory existing non-text ONNX consumers, test DirectML only as an isolated provider challenger against the existing CPU reference, require per-model graph compatibility, exact artifact/provider receipts, and parity before any routing. Do not replace the current CPU evidence path or the existing text-only TensorRT-RTX indexing path; do not create another embedding service. The DirectML queue item is not started and has no taskboard task ID yet.
- **Preservation:** The 201,528-entry text manifest, 5,000-row cohort/checkpoint, and 15,304 experimental RTX-labelled rows were preserved. No database, Qdrant, cache, graph, or source-revision writes, model downloads, service restarts, or promotions occurred.
- **Follow-up report:** `.tmp/review/eg2-multimodal-bridge-validation-20261129.json`. Historical bridge status above is superseded where it said the transport had been proven or the worker integration was complete; current classification is source `CREATED`/`WIRED`, GPU-free contracts `UNIT_PROVEN`, RTX multimodal `EXECUTION_PROVEN: false`, `PARITY_PROVEN: false`, `PRODUCTION_ADMITTED: false`.

#### Multimodal worker-side composition update — 2026-11-29

- **WIRED:** The opt-in Python bridge now accepts preprocessed image/audio tensors, executes the vision/audio feature graph and shared text graph inside the Python worker, and returns only `sentence_embedding`. Feature tensors are no longer returned to Node for a second RPC. CPU reference behavior remains unchanged.
- **UNIT_PROVEN:** `py -3.13 -m pytest python/tests/test_eg2_multimodal_bridge_contract_v1.py -q` -> **6 passed**. Fake-session tests verify image/audio graph order and that only the final vector escapes the worker chain. Existing focused Vitest replay -> **15 passed, 2 skipped**; CPU fixture inference covers text, image and audio. This is not a Python MessagePack network round-trip or RTX execution.
- **Transport boundary:** Node sends binary typed tensors using the existing ARPC/MessagePack contract. Intermediate feature arrays remain within the Python process, but are currently host-side ORT arrays; device-resident I/O binding and GPU-to-GPU transfer are not implemented or proven. The Python `msgpack` dependency remains absent from the RTX environment, so no bridge server was started.
- **Still blocked:** The captured live readback had no GPU lease and `:8090` was listening. Its VRAM reading was 2,651 MiB; an earlier note's 2,378 MiB is treated as stale/conflicting. No worker/service was started or restarted, and the text indexing checkpoint was untouched. Strict multimodal RTX execution, finalized per-graph profiles, CPU/RTX parity, cross-modal retrieval, MRL checks through this bridge, engine-cache behavior, and peak memory remain unproven.
- **Classification:** source `CREATED`/`WIRED`; bridge composition `UNIT_PROVEN`; multimodal RTX `EXECUTION_PROVEN=false`; RTX parity `PARITY_PROVEN=false`; `PRODUCTION_ADMITTED=false`. Keep the text-only 5,000-row indexing path and 201,528-entry manifest unchanged.
- **Receipt:** `.tmp/review/eg2-multimodal-bridge-validation-20261129.json`, updated with the six-test result and transport/device-residency distinction.
- **Fresh read-only GPU admission check:** RTX 3060 Ti has 2,532 / 8,192 MiB free; `:8090` listener PID `18052`; no `:18094` listener; no `.tmp/atlas/gpu-vram-lease.json`. GPU admission remains closed. No processes or services were started, stopped, or restarted.

#### Shared EG2 CPU worker routing — 2026-11-29

- **WIRED:** Document text and canonical image/object-crop embedding now use the existing serialized `eg2-onnx-worker-client.ts`, matching the existing video callers. This shares one process-local text/vision/audio session set and keeps the CPU provider as default. The document and image owners persist the actual execution provider and worker instance in their existing metadata; no new persistence schema was introduced.
- **BUILT:** `npm --prefix sveltekit-frontend run build:workers` passed and rebuilt `sveltekit-frontend/build/workers/eg2-onnx-worker.mjs` (91,728 bytes). This builds the worker artifact only; it does not start a worker service.
- **VERIFIED:** Document + canonical image focused suites passed **10/10** after routing changes. The real pinned-model parallel-load test passed **1/1** on `CPUExecutionProvider`; Python multimodal bridge contract tests passed **6/6**; full TypeScript check exited 0. Worker-side image/audio chain unit tests verify intermediate feature tensors stay within Python. These checks do not prove a live Node-to-Python RPC round trip or RTX execution.
- **GPU admission:** fresh read-only manager status verifies `:8090` PID `18052` is the llama-server, its single slot is idle, and state is `RUNNING_IDLE`/`admissible`; free VRAM is **2,410 / 8,192 MiB** against a 2,000 MiB minimum. No GPU lease exists and `:18094` is not listening. The bridge does not yet validate a current, worker-bound GPU lease at startup. The manager's graceful release capability is unsupported. No lease was created and no GPU inference was attempted.
- **Still blocked:** Python `msgpack` is absent from the RTX venv; no authenticated end-to-end ARPC request was sent. Strict RTX support for the vision/audio Q8 graphs remains doubtful because both contain `NonZero`, which NVIDIA lists as unsupported in TensorRT-RTX 1.7; graph/operator compatibility, finalized per-modality profiles, same-input CPU/RTX parity, memory limits, cache behavior, and cross-modal retrieval remain unproven. Local Q8 hashes are known, but upstream model revision is still `UNVERIFIED`.
- **No side effects:** No DB, Qdrant, Valkey, or Neo4j writes; no model downloads, worker/service starts or restarts; no text-index checkpoint changes.
- **Receipt:** `.tmp/review/eg2-multimodal-bridge-validation-20261129.json` updated with the caller wiring, test/build results, and current GPU readback.

#### EG2 text profile and separate prompt identity — 2026-11-29

- **VERIFIED:** The existing text-only TensorRT-RTX launcher is pinned to `GEMMA2_MAX_TOKENS=512`, batch size 8, one ORT worker, the `.venv-eg2-gpu` Python wheel environment, explicit `trt_rtx`, and CPU fallback disabled. This is the indexing profile; it does not change EmbeddingGemma 2's longer model context capability or enable multimodal RTX.
- **VERIFIED:** The builder's receipt identifies the corpus lane as base model `google/embeddinggemma-2` with prompt revision `embeddinggemma2.corpus-document.path-title-512.v1`. This is distinct from the legacy shared prompt label. The corpus includes the file path as document title; app evidence vectors with no title remain a separate recipe.
- **UNIT_PROVEN:** EG2 representation and runtime single-load focused Vitest suites passed **7/7** before the additional identity assertion; the new representation suite then passed **6/6**. The real pinned-model CPU test exercised both parallel first calls and passed on `CPUExecutionProvider`. Python multimodal bridge contract tests passed **6/6**.
- **NOT_COMPLETED:** Frontend `npm run check` was stopped after the checker remained silent for over 100 seconds and its Node process grew to about 4.9 GiB working set. No type-check pass is claimed from this run.
- **Not run:** No RTX worker/lease, GPU inference, DirectML worker, embedding batch, database/cache/projection write, service restart, or checkpoint change. CPU preparation remains single-process: the saved 2,000-row comparison found 2- and 4-thread workers slower than serial; batched tokenization was faster with identical token IDs. Do not add a CPU thread pool based on the earlier speedup hypothesis.
- **Current boundary:** The CPU evidence worker and Python TensorRT-RTX text indexer are separate lanes. The multimodal Python RTX bridge is opt-in and still lacks the installed MessagePack dependency, authenticated live transport proof, strict vision/audio RTX operator proof, and per-modality parity. DirectML remains an unstarted challenger, not a fallback silently selected by the RTX launcher.

#### EG2 worker rebuild and retrieval-gap clarification — 2026-11-29

- **BUILT:** `npm run build:workers` rebuilt `sveltekit-frontend/build/workers/eg2-onnx-worker.mjs` (91,921 bytes).
- **CPU EXECUTION_PROVEN for local fixtures:** Focused adapter, worker-client, and single-load suites passed **13 tests; 2 worker-client cases skipped**. The real pinned-model image, text, and audio fixtures ran under `onnxruntime-node` / `CPUExecutionProvider`; parallel first calls loaded the model once in each tested call path. Text smoke reported cosine 0.8394 for related and 0.5664 for unrelated query. These are fixture results, not a reviewed retrieval benchmark and not RTX execution.
- **Evaluator correction:** The saved `.tmp/review/eg2-known-item-eval-v1.json` is a **10-query / 1,000-row** self-retrieval sanity check using `embeddinggemma2:q8_0` GGUF, not the FP32 TensorRT-RTX build. It is explicitly `SELF_RETRIEVAL_SANITY_NOT_RELEVANCE`; it cannot establish task-query relevance or RTX quality. The evaluator now records separate document and query prompt revisions rather than attributing both to one legacy label. It was not run because it connects to PG18 and performs model inference.
- **Turbo configuration source audit:** `project_pg18_to_qdrant_turbo16_v1.py` and `qdrant_v120_graphrag_adapter_v1.py` define Qdrant `turbo16` / `turbo8` vector datatypes, named vector `content`, and a `code_text` text index configured with tokenizer `code` and BM25 scoring. This is source configuration only; no live collection readback was done, and it does not show those collections contain EG2 vectors.
- **Still missing for live retrieval:** a current, admitted EG2 corpus and matching RTX-produced rows; authorized Qdrant projection and identity reconciliation; live Go gRPC query evidence against that projection; SearchRuntime/ACE citation replay; reviewed task-query labels. Keep historical GGUF/Q8, EG1, and RTX identities separated.
- **No side effects:** No GPU worker or DirectML worker was started; no datastore/cache writes, model downloads, service lifecycle actions, or checkpoint changes occurred in this pass.
- **Run receipt:** `.tmp/review/eg2-retrieval-gap-continuation-20261129.json` records the build/test scope, initial RTX-vendored package check, MessagePack installation and codec proof, saved retrieval-evaluation identity, Turbo source configuration, and unproven gates.
- **Bridge dependency resolved for the dedicated RTX venv:** Added `python/requirements-eg2-arpc.txt` pinning `msgpack==1.2.4` and installed it into `.venv-eg2-gpu` without changing ONNX Runtime or TensorRT-RTX. A typed float32 tensor packet round-tripped through the existing ARPC codec as MessagePack codec ID 1 (141-byte packet). Python bridge contracts: **6 passed, 1 skipped**; the skip is the global Python environment's missing-package-only negative test. This proves local codec behavior, not a live Node↔Python request or GPU execution.
- **GPU launcher admission hardening:** The existing text RTX launcher now requires `-GpuLeaseOwner` and calls the existing `validateGpuLeaseV1` against `.tmp/atlas/gpu-vram-lease.json` before its free-VRAM check or worker start. PowerShell parser and Node argument-binding fixture passed; the shared lease helper test passed; an actual `-ValidateOnly` call without an owner refused with `EG2_GPU_LEASE_OWNER_REQUIRED` and `worker_started=false`. No lease was created. The existing lease schema does not carry expiry or worker PID binding, so this change does not claim dynamic lease revocation/process identity proof. `-ValidateOnly` performs read-only preflight checks; it does not run inference.

#### EG2 optional binary embedding response — 2026-11-29

- **WIRED, opt-in:** The existing `/embed` route now negotiates `application/vnd.atlas.arpc;version=1` only when requested; JSON remains the default. The existing EG2 batch builder accepts `--binary-embed-response` only with its worker path, decodes the existing ARPC/MessagePack envelope, and records `embedResponseFormat` in its run receipt. No batch was started.
- **Identity and tensor checks:** Binary responses bind model instance, artifact-manifest digest, tokenizer digest, input digests in request order, 768D shape, little-endian FP32 type, byte length, tensor checksum, and outer ARPC checksum. The builder rejects unrequested binary replies and responses whose echoed input digests do not match the submitted text.
- **UNIT_PROVEN:** `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs` -> **19 passed**. `py -3.13 -m pytest python/tests/test_eg2_multimodal_bridge_contract_v1.py -q` with the dedicated venv's site-packages on `PYTHONPATH` -> **7 passed, 1 skipped**. The skip is the global-Python missing-MessagePack negative case; the dedicated `.venv-eg2-gpu` has `msgpack 1.2.4`.
- **Cross-language packet proof:** Python encoded an ARPC/MessagePack packet containing two normalized 768D FP32 vectors; the Node builder decoder verified its envelope and checksums and recovered both rows exactly. Fixture: `.tmp/review/eg2-arpc-python-node-fixture-20261129.bin` (6,865 bytes). This is a local codec test, not a live HTTP worker request or GPU inference.
- **NOT_PROVEN:** Real HTTP content negotiation, worker identity under restart, RTX execution, multimodal graph compatibility, CPU/RTX parity, production batch timing, database writes, and retrieval remain unproven. JSON remains the safe default; do not enable the flag on an indexing run until the worker lease and write-authority gates pass.
- **No side effects:** No worker, GPU lease, index batch, database/cache/projection write, service restart, model download, or checkpoint change occurred. The existing manifest and 5,000-row checkpoint were preserved.
- **Receipt:** `.tmp/review/eg2-binary-embed-response-20261129.json`.

#### EG2 RTX evidence re-verification, vector cross-check and transport proof — 2026-11-29 (appended by the Claude Code review session)

- **Correction:** this session earlier reported that no GPU run file had a profile or acceptance status. That was wrong: it read fields inside run files and counted the separate `.acceptance.json` files as runs. The 2026-11-29T06:50Z note that the accepted GPU denominator was not proven is superseded by the inventory below.
- **RE-VERIFIED (read-only):** `node scripts/atlas/eg2-rtx-evidence-inventory-readonly-v1.mjs --out=docs/reports/eg2-rtx-evidence-inventory-v1-20261129.json`, report SHA-256 `cce53a92e33695bfa8119b23d06737d97a63905d4ccc09b34fe094d715eb01fd`. 15,304 `semantic_768_eg2_trt_rtx_v1` rows are all attributed to APPLY runs by creation-time window. 15,204 belong to 5 runs whose raw ORT profiles re-verify as TensorRT-RTX-only and whose acceptance run/profile hashes match (10/10 acceptance links). 100 rows come from the first APPLY run, whose profile was never finalized; their IDs are listed in the report. Profiles cover worker sessions, not individual rows. This is placement evidence, not source authority, admission or retrieval quality.
- **Vector consistency (sample, session scratch script, no receipt file):** 64 rows (48 verified-run, 16 unverified) had matching rebuilt input hashes; CPU q8 EG2 vs stored vector minimum cosine 0.99988, none below 0.999, each CPU vector ranked its own stored vector first within the sample. Not a relevance result.
- **Backup:** 44 evidence files (1,137 MiB, hash-verified copies; originals unchanged) in gitignored `deeds_labs/archive/2026-11-29-eg2-rtx-evidence/` with `manifest.json`. Do not clean `.tmp/review/eg2-*`.
- **Binary `/embed` transport (CPU server on a temporary loopback port, q8 text model, 8 real chunks):** Python and Node (`validateBinaryEmbeddingResponseV1`) decoded the ARPC/MessagePack response to the same vectors as JSON; Node refused one flipped byte and wrong input hashes. Not run on RTX. `pytest` on system Python 3.13 still fails `test_embed_keeps_json_default_and_negotiates_checksumsummed_binary_float32` (24 passed, 1 skipped); that interpreter has no `msgpack`, and the RTX venv has no `pytest`.
- **PG18 binary parameters (read-only):** node-postgres `Buffer` in pgvector `vector` layout cast `($1::vector)::halfvec` matched stored bytes 200/200; about 3,076 vs 9,573 parameter bytes. Insert and HNSW cost not measured; the builder insert path was not changed by this session.
- **Lexical:** no `bm25` access-method index exists in this database although `pg_search` 0.25.1 is installed; `/search/bm25` is `ts_rank_cd` with `trueBm25:false`. The default parser keeps `this.getRuntime` as one token and does not split camelCase.
- **Tests this session:** six Node guard suites 67/67; 19 app test files 103 passed, 4 skipped (taken before the 14:40–14:46 edits to server/builder/helper files); `svelte-check-native` 2,194 files, 0 errors (pre-check, not the `npm run check` gate); 16-chunk builder DRY_RUN 16 matched, 0 inserted; launcher refuses without lease owner and without lease file.
- **Open gates (not attempted):** approved current sources, task-scoped grant, Phase 20 source-revision restriction, GPU lease (launcher's validator requires `VERIFIED_STOPPED`), RTX run with binary transport, EG2 RTX Qdrant projection, live search, reviewed relevance labels. The existing unscoped `operator-james` grant is still GRANTED until 2026-12-06T07:54Z; unchanged.
- **Side effects:** no database, Qdrant, Valkey or Neo4j writes; no GPU inference, lease or service lifecycle action. Another session committed and pushed `05f7d2cacc7` during this work; this session did not commit or push.

#### EG2 checkpoint resume readback — 2026-11-29

- **Checkpoint preserved:** `.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json` still binds manifest `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`, representation `semantic_768_eg2_trt_rtx_v1`, model revision `eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd`, and last ID `137042fb-3f53-479e-8ea0-12cb7f0e3cba`. No reset or re-embed-from-zero occurred.
- **Read-only resume probe:** Reused `build-eg2-index-batch-v1.mts` with the saved manifest, compile receipt, checkpoint, and `--limit=16` in default DRY_RUN mode. It selected and source-matched 16 next rows; all 16 are missing from this challenger representation; 0 inserted. Receipt: `.tmp/review/eg2-index-batch-dryrun-1795992705332.json`. This exact-path check does not establish workspace/task authority or current source admission.
- **Current GPU lifecycle readback:** `manage-llama-8090-vram.ps1 -Action status` reported `VERIFIED_STOPPED`, `:8090` slots unreachable, no listener, no lease, 5,983 MiB free, 2,000 MiB floor. No `:18094` listener was present. This is capacity, not an issued lease or worker admission.
- **Why the 5,000-row run has not resumed:** the previous batch was stopped at its checkpoint; the batch code is resumable. The latest required gates remain absent: a current admitted source snapshot and task-scoped EG2 write grant, plus an active exclusive GPU lease. The existing board task and operator display name alone do not satisfy these guards. Graphify remains stale and `NOT_SAFE_TO_PROJECT`; this does not invalidate the checkpoint but blocks graph-derived downstream projections.
- **Binary optimization:** optional ARPC/MessagePack output is now wired and cross-language unit-proven, but it is only a transport optimization. It does not remove the authority or GPU lease gates and is not enabled by default. Do not describe it as the cause of the prior batch pause or claim a measured full-batch speedup.
- **Next action:** resolve the existing source/task admission and use the existing lifecycle owner to issue a worker-bound exclusive lease; then resume the same manifest/checkpoint, initially with a bounded authorized canary and the established run verification. No batch was started in this readback.
- **Receipt:** `.tmp/review/eg2-resume-readiness-20261129.json`.

#### EG2 RTX neighbour-agreement baseline on stored vectors — 2026-11-29 (appended by the Claude Code review session)

- **MEASURED (read-only):** 15,304 `semantic_768_eg2_trt_rtx_v1` vectors, 500 corpus-document queries (md5 order), self excluded, tie-aware recall@10 against exact cosine over the stored `halfvec(768)` values. Brute force unless noted: prefix 512/256/128 = 0.892/0.770/0.588 (rescoring 50 candidates at 768d: 0.9998/0.9884/0.8746; 200: 1.0/1.0/0.966); generic int8 = 0.973 (1.0 at rescore 50; not Qdrant turbo8); sign bits = 0.5916 (0.892 / 0.9784). pgvector HNSW at `ef_search` 40/100/200 = 0.9948/0.9964/0.9974 with `iterative_scan=strict_order`, representation filter, `enable_seqscan=off`; inner HNSW index use confirmed by EXPLAIN. Latency not measured.
- **Limits:** neighbour agreement, not relevance; about 7.6% of the 201,528 manifest; original FP32 outputs are not stored for these rows. TurboVec, Qdrant turbo8/16 and AE latents were not tested. Queries and SQL ran from session scratch scripts; only the receipt is retained.
- **Receipt:** `.tmp/review/eg2-rtx-compression-recall-20261129T145426.json`, SHA-256 `96854bdae593a28a86b1e95b2486bba98968d0f8e8c800d706352f769da26793`. No database, Qdrant, GPU or service writes/actions.

#### EG2 binary transport measurements and runtime compatibility — 2026-11-29

- **WIRED:** The batch builder now reads both response formats as bounded raw bytes, decodes through one tested helper, and records cumulative response byte count and decode milliseconds in the GPU run receipt. It also captures the actual ORT, TensorRT-RTX EP wheel, and TensorRT-RTX engine versions in each future run identity. JSON remains the default; binary is opt-in. No gRPC change was made.
- **UNIT_PROVEN:** HTTP-body decoder tests cover JSON default, ARPC MessagePack, request-order input hashes, tensor checksums, malformed format, and tampering. `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs` -> **20 passed**. Python bridge contracts -> **7 passed, 1 skipped**. ESBuild syntax parse, `git diff --check`, and OpenSpec validation passed.
- **Installed environment (read-only):** `.venv-eg2-gpu` has ONNX Runtime **1.32.0**, TensorRT-RTX EP wheel **0.5.0**, and TensorRT-RTX engine **1.7.1.116**. The upstream NVIDIA EP ABI matrix for 0.5 lists ORT compatibility through **1.30.0**, so 1.32 is outside the published compatibility range.
- **Local historical counter-evidence:** 16 saved EG2 GPU-run records were bound to ORT 1.32.0; 10 have matching accepted receipts and TensorRT-RTX-only profile events, totaling **15,204 inserted rows**. This proves those local runs executed successfully under the recorded setup, but does not expand NVIDIA’s declared compatibility matrix or establish safety for every workload. Do not downgrade or replace the engine on this finding alone.
- **Performance boundary:** The new byte and decode-time counters are ready for a future controlled JSON-vs-ARPC run. This pass measured no live HTTP speedup, and binary transport does not reduce embedding compute. gRPC serialization, vector SIMD/native optimization, and database binary inserts remain deferred until this HTTP comparison identifies a bottleneck.
- **No side effects:** No RTX worker or GPU lease was started; no indexing batch resumed; no database, Qdrant, Valkey, Neo4j, or service writes/actions occurred. Existing manifest and checkpoint remain unchanged.
- **Receipt:** `.tmp/review/eg2-binary-transport-runtime-compat-20261129.json`.

#### EG2 code-search known-item baseline — 2026-11-29 (appended by the Claude Code review session)

- **MEASURED (read-only):** `.venv-eg2-gpu/Scripts/python.exe scripts/atlas/eg2-code-search-known-item-readonly-v1.py`; 15,304 chunks with RTX-labelled EG2 vectors; 40 single-definition identifiers (of 1,399 eligible, md5 order). Target in top 10, exact name: FTS 40/40 (first 36), EG2 dense 24/40 (first 18). Split words: FTS all-terms 7/40 (11 queries returned nothing), FTS any-term 2/40, EG2 dense 26/40 (first 18). Split words, either all-terms FTS or dense: 28/40 using up to 20 candidates (not a fused top 10).
- **Limits:** known-item only, not relevance; other chunks may also answer; no natural-language questions; FTS restricted to the same chunks; query vectors from q8 CPU against RTX-recipe documents; BM25 not tested.
- **Receipt:** `.tmp/review/eg2-code-search-known-item-20261129T150434.json`, SHA-256 `ee77bf998ecc04ae5fa217cf0771aa6ea781a622476e614145718b6070cf6792`. Optional blind review sheet: `.tmp/review/eg2-code-search-review-20261129T150434.html` (2 secret-pattern redactions). Existing golden-review pool/queue owners (`docs/reports/golden-relevance-review-*-2026-10-25-phase8.json`, grades pending) remain the review authority; this sheet is not a second gold set. No database or service writes.

#### EG2 token census and adaptive-batch simulation — 2026-11-29 (appended by the Claude Code review session)

- **MEASURED (read-only):** `.venv-eg2-gpu/Scripts/python.exe scripts/atlas/eg2-context-census-readonly-v1.py`; frozen manifest `62a97d89…`, pinned EG2 tokenizer, no truncation. 201,514 of 201,528 inputs counted: p50/p95/p99/max = 281/362/435/802 tokens; 498 exceed 512; 0 exceed 1024. The other 14 differ only by Python vs JavaScript `trim` (session scratch check: 14/14 match with JS whitespace rules, chunk content hashes unchanged); they were not token-counted. A Python preparer must use JS-compatible trimming.
- **SIMULATION, no GPU:** at 512 cap and batch 8, sorting by length inside each 5,000 cohort reduces padded tokens 71,559,382 → 56,019,600 (padding share 0.218 → 0.0012). Padded tokens are not GPU time. The builder checkpoints `lastId` per batch in ID order, so reordering requires cohort-level checkpoint semantics; new batch shapes may add RTX specialization cost.
- **8K status:** not needed for current manifest inputs; unproven on this RTX engine. Current limits: launcher `GEMMA2_MAX_CHARS=8000` and 4,096 padded tokens; builder helper requires `max_tokens` 512 (3 checks). Longer contextual inputs would be a new recipe and representation ID.
- **Receipt:** `.tmp/review/eg2-context-census-20261129T151355.json`, SHA-256 `d2a5a2e179406a800ba4fa13a8a8e7c3360ac8afd7c9543fff4ba994ca7b0687`. No database/GPU/service writes or actions.

### EG2 nibble synthesis, sort-key helpers and indexing closure (added 2026-11-29)

Scope: derived scheduling features only. They never change source text, `input_sha256`, stored `halfvec(768)` vectors, the EG2 checkpoint order, retrieval authority or admission.

Done (read-only / unit evidence):
- [x] SK-01 Sort-key and identifier helpers `python/atlas_graph_runtime/chunk_sort_key_helpers_v1.py`. `PYTHONPATH=. py -3.13 -m pytest -q python/tests/test_chunk_sort_key_helpers_v1.py` -> 13 passed (example `0x132452` = 1254482; nibble round trip through `pack_nibbles_v1`).
- [x] SK-02 Preview `scripts/atlas/chunk-sort-key-preview-readonly-v1.py`: 15,304 rows, 674 distinct keys, 0 duplicate job identities, all input hashes reproduced, two in-process builds identical, key buffer 61,216 bytes, DB read 2.51 s, one build 6.59 s (one run). All descriptors `BLOCKED`, `runnable=false`. Manifest `.tmp/review/chunk-sort-key-preview-20261129T152355/manifest.json`, SHA-256 `c6ee343962a05183241514fcaa8eeb4f70c76000e0ae137909a9ff32466ce2f2`.

Preview findings:
- Chunk `kind` is NULL for all 15,304 rows: kind nibble stays 0.
- Domain unresolved for 9,349 rows (needs exactly one `atlas_nes_lut_v1` byte in 1..15 via `v_chunk_domain_resolved_v1`). Full OBO and taxonomy IDs are kept beside the key.
- 12,035 rows carry a `source_revision` value; this is not current-revision admission. `workspaceRevision` and `taskId` are null.
- `atlas_projection_outbox` is a projection-event record with no job state, lease or attempt columns; it cannot serve as a leased work queue as is.

Open, no GPU and no durable writes:
- [ ] SK-03 Review and freeze language, length, domain and priority dictionaries (language codes are PROPOSED; priority rules undefined; OBO count sorts ascending, invert or use a separate policy if more matches should run first).
- [ ] SK-04 Chunk-kind source: derive from revision-qualified AST evidence; verify chunk-to-AST links first.
- [ ] SK-05 Reconcile the 17 OBO IDs that carry two names; version the dictionary.
- [ ] SK-06 Binary feature records, bitmaps (no modulo-63 presence mask) and Arrow batches with checksums; measure memory, serialization and sort latency. `step1_ast_obo_nibble_rpc_v1` still has the modulo-63 mask and a synthetic 4-d embedding fallback: do not use that builder for EG2 projection.
- [ ] SK-07 Queue ownership decision across `atlas_projection_outbox`, `summary-work-queue-dryrun-v1.mjs`, `hot_warm_cold_fsm_disaggregation_v1.py` (`glyph_records`, `nes_chrom_packets` have other record shapes; contracts not yet reviewed). New tables need reviewed SQL, safe rehearsal and approval.
- [ ] SK-08 Code search: add `code_identifier_tokens_v1` features in an isolated copy; compare FTS, BM25, EG2, OBO expansion and hybrid on the known-item set (baseline exact FTS 40/40, EG2 24/40; split words FTS 7/40, EG2 26/40) and on the existing golden review pool once graded.
- [ ] SK-09 Length-sorted RTX batching needs cohort-level or per-ID checkpoint semantics before any reorder (simulation: padded tokens 71.6M -> 56.0M). Never use the sort key as the index cursor.
- [ ] SK-10 8K contextual inputs: new recipe and representation ID; current inputs max 802 tokens.

Open, gated (not authorized by this list):
- [ ] IX-01 Approved current sources, task-scoped grant, Phase 20 source-revision restriction resolved. Existing unscoped `operator-james` grant decision.
- [ ] IX-02 Approved `:8090` stop, GPU lease, 100-row RTX canary (profile, parity, binary transport).
- [ ] IX-03 Resume existing 5,000-row cohorts from checkpoint `lastId=137042fb-...`; keep the 100 profile-unverified rows marked.
- [ ] IX-04 Experimental EG2 turbo8 collection: no-write upload plan first; projection write needs approval.
- [ ] IX-05 BitFrost, Neo4j GDS, GraphRAG export, SearchRuntime/ACE citation replay after IX-03 and reviewed relevance.
- [ ] IX-06 Fix or re-home the system-Python binary `/embed` test (no `msgpack` there; RTX venv lacks `pytest`).

#### SK-08 partial result — identifier splitting (2026-11-29, offline; SK-08 stays open)

- **MEASURED:** `PYTHONPATH=. py -3.13 scripts/atlas/eg2-identifier-split-eval-readonly-v1.py .tmp/review/eg2-code-search-known-item-20261129T150434.json`; same 40 targets and 15,304 chunks; in-memory reference BM25 (k1 1.2, b 0.75), RRF k 60, nothing tuned. Split-word target in top 10 / first: current FTS 7/5, EG2 26/18, BM25 whole names 21/5, BM25 with split parts **37/26**, RRF(split BM25, EG2) 35/21, RRF(FTS, split BM25, EG2) 35/20. Exact names: both BM25 variants 40/37, current FTS 40/36, equal-weight RRF(split BM25, EG2) 40/22.
- **Reading:** on this set, split name parts helped most; equal-weight fusion with EG2 lowered both split-word and exact-name ranking compared with split BM25 alone.
- **Limits:** known-item only; targets were chosen as identifiers with 3+ parts and queries were built by splitting them, which favours a splitter. No natural-language queries. Not `pg_search`, not SearchRuntime.
- [ ] SK-08a Natural-language and graded queries (existing golden review pool, after grades). [ ] SK-08b OBO expansion. [ ] SK-08c `pg_search` BM25 or tsvector with split features in an approved scratch database, incl. index size and write cost. [ ] SK-08d Fusion policy (query-form routing or weights) validated on held-out queries.
- **Receipt:** `.tmp/review/eg2-identifier-split-eval-20261129T152804.json`, SHA-256 `83185a5d367f5af58b02d68c79071aa1d3247246cc6425a90a5f3db3a3674753`. No database writes or live search changes.

- **SK-08 splitter update (2026-11-29):** fixed splits for `3D`/`768d`, plural acronyms (`IDs`, `DBs`) and numeronyms (`i18n`) in `chunk_sort_key_helpers_v1.py`; `PYTHONPATH=. py -3.13 -m pytest -q python/tests/test_chunk_sort_key_helpers_v1.py` -> 25 passed. Rerun of the identifier-split eval produced a byte-identical report (`.tmp/review/eg2-identifier-split-eval-20261129T152944.json`, SHA-256 `83185a5d…`).
- [ ] SK-11 Splitter ownership: other splitters already exist (`identifierTokens` in `ast-grep-structural-topk.ts`, `splitCamel` in `enrich-atlas-concept-ids.mjs`, `tokenizeCodeText` in `phase2-duckdb-domain-classifier.mts`; Go `EncodeBM25CodeSparseVector` does not split camelCase or `_`). The new Python helper was written without that search. Choose one rule set, with shared fixtures across languages, before wiring any of them into search.

#### LSP offsets, splitter parity and representation review — 2026-11-29

- [x] LSP-01 Fixed `lspPositionToUtf8ByteOffset` (`packages/parent-atlas/src/core/lsp-semantic-observation.ts`): UTF-16 columns between two adjacent surrogate pairs were rejected as `LSP_POSITION_SPLITS_CODE_POINT`. Python `AstChunkDomainRouter.lsp_utf16_to_utf8_byte_offset` accepted them. `npx --prefix sveltekit-frontend tsx --test scripts/atlas/lsp-utf16-position-boundaries-v1.test.mts` (3 tests). The owner exists only in `packages/` among the matches found; main-repo back-port/mirror status unreviewed.
- [ ] LSP-02 Extend parity to `miniforge_nlp_sidecar.py` UTF-8/UTF-16 helpers and to lone-CR, BOM and end-of-line cases. Spans, not splitter output, carry byte identity.
- **SK-11 comparison:** TypeScript `identifierTokens` vs Python `code_identifier_tokens_v1`: same on 11 of 17 names. TS also drops stop words (`get`, `for`) and duplicates (it is a query normaliser), and splits `3D`, `DBs`, `IDs` differently. Both drop non-ASCII letters (`naïveCafé` -> `na, ve, caf`; `parseΔValue` -> `parse, value`).
- [ ] SK-12 Unicode-aware identifier splitting with shared cross-language fixtures; keep stop-word removal out of index-time tokenization.
- [ ] RP-01 Keep PG18 `halfvec(768)` canonical (pgvector storage 2·dim+8 bytes; the 1,540 measured here is the `halfvec_send` wire size).
- [ ] RP-02 Qdrant challenger: Go `eg2_mrl_query.go` names collection `atlas_codebase_eg2_mrl_v1` with `eg2_256`, `eg2_768`, `bm25_code`. A proposed `eg2_512` vector does not match that code; reconcile before creating any collection. Compare 512 and 768 `turbo8` (and 256) by measurement: simulated prefix results (512 half precision 0.892, 0.9998 with 50 rescored) are not turbo8 results. Operator reports a separate exact-search simulation where 768D INT8 beat 512D half precision, but its sample and receipt are not saved here; do not present it as Qdrant turbo8, search-speed, or answer-quality evidence. Raw payload is 768 B/vector for INT8 vs 1,024 B/vector for 512D half, excluding scales, indexes, metadata, and database overhead. Turbo8 input format and retained data are unverified here.
- [ ] RP-03 `bm25_code`: verify sparse-vector scoring settings (IDF handling) and tokenizer parity; Go `EncodeBM25CodeSparseVector` does not split camelCase or `_`.
- [ ] RP-04 MRL prefixes and autoencoder latents stay separate experiments; no canonical-architecture AE checkpoint is recorded, and older latents are from older embeddings.
- [ ] RP-05 768-bit Hamming helper only if pgvector `binary_quantize` + `bit_hamming_ops` is shown insufficient; native helpers found are 128-bit.
- [ ] RP-06 Recheck the operator-reported 768D INT8 vs 512D half exact-search comparison on the same frozen candidate/query set and source-qualified EG2 rows; report top-K overlap/recall separately from relevance, raw bytes separately from index/database footprint, and latency separately from exact-search quality. Do not create a Qdrant collection or write a projection for this simulation.

## HANDOFF — EmbeddingGemma 2 RTX codebase semantic search, end to end (2026-11-29 ~15:40 local)

Read this first. It supersedes older EG2 status lines in this file where they conflict. Task IDs `SK-*`, `IX-*`, `LSP-*`, `RP-*` above remain the detail.

### Snapshot at handoff (re-check before acting)
| Item | State |
|---|---|
| Git | HEAD `05f7d2cacc7` (committed and pushed by another session; message is pasted chat text). Uncommitted: 11 modified tracked files and 7 untracked EG2/helper files; submodule/untracked noise `claude-mem`, `turbovec`, `granite-docling-258M` |
| Concurrency | **Another session is editing the same files** (sort-key helper gained u64 sortable records; preview script changed 15:36; `step1_ast_obo_nibble_rpc_v1.py` + its test modified). One owner before any commit. My SK-02 preview receipt predates that script change |
| Services | No listener on `:8090`, `:18094`, `:18095` (`:8090` was listening earlier today; not stopped by this session). Free VRAM 5,845 MiB. No GPU lease file |
| PG18 | `codebase_chunk_eg2_embeddings`: 15,304 `semantic_768_eg2_trt_rtx_v1` + 1,000 GGUF, both `halfvec(768)`, shared HNSW. Original FP32 outputs not stored |
| Grant | One `GRANTED`, `task_id` NULL, `operation_scope` NULL, not revoked, expires 2026-12-06T07:54Z. Operator decision open |
| Checkpoint | `.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json` (sha256 prefix `63934005b78d9e25`), `lastId=137042fb-3f53-479e-8ea0-12cb7f0e3cba` |

### Tests rerun at handoff (current worktree)
- Six Node guard suites: 68/68.
- pytest (system 3.13; helpers, serving contract, bridge, ORT profile reader, RTX operator gate): 51 passed, 1 skipped, **1 failed** `test_embed_keeps_json_default_and_negotiates_checksumsummed_binary_float32` (interpreter lacks `msgpack`; likely cause, assertion not traced). Live CPU binary round trip was proven earlier in Python and Node.
- LSP UTF-16 boundaries: 3/3.
- Not rerun now: app Vitest (last: 103 passed, 4 skipped, ~14:43), `svelte-check-native` (0 errors, before the LSP edit; it does not cover `packages/`), launcher `-ValidateOnly`, `npm run check`.

### Evidence you can reuse (do not rebuild)
- RTX rows: 15,204 from 5 APPLY runs with re-verified exclusive TensorRT-RTX profiles; 100 unverified (IDs in `docs/reports/eg2-rtx-evidence-inventory-v1-20261129.json`). Backup: `deeds_labs/archive/2026-11-29-eg2-rtx-evidence/` (44 files, hash-verified, same disk, gitignored). Never clean `.tmp/review/eg2-*`.
- Engine + compile receipt: `.tmp/review/eg2-rtx-ep-context-20261127/` (receipt sha256 `b77f6ae7…`). Manifest `…/eg2-reembed-manifest-20261129T001042415Z/eligible.ndjson`, sha256 `62a97d89…`, 201,528 entries (186,224 beyond the stored 15,304).
- Tokens: 201,514 counted, max 802, 498 > 512, 0 > 1024. 14 need JavaScript `trim` semantics.
- Neighbour agreement (15,304 only): HNSW 0.995–0.997; 768 int8 0.973; prefix 512/256/128 0.892/0.770/0.588.
- Known-item (40 targets): exact FTS 40/40, EG2 24/40; split words FTS 7/40, EG2 26/40, offline BM25 with split names 37/40 (favourable to splitting).
- Speed: embed-only 47.23/s; guarded no-write loader 19.10/s. Sustained committed rows/s NOT measured.

### End-to-end path (do in order; stop at the first failed gate)
- [ ] E0 Reconcile sessions: one editor; review diff; rerun the tests above; fix or re-home the binary pytest; then commit (operator).
- [ ] E1 (no GPU) Decide recipe: keep 512 `embeddinggemma2.corpus-document.path-title-512.v1` for the first full pass. The 498 over-512 inputs and any 8K contextual input are separate representation IDs.
- [ ] E2 (no GPU, optional speed) Length-sorted batching inside a 5,000 cohort, only with cohort-level or per-ID checkpoint semantics (SK-09). Simulation only so far.
- [ ] E3 GATE sources: current admitted workspace snapshot, exact source bindings, task-scoped grant, Phase 20 `source_revision` restriction resolved by the operator. Builder `--apply` stays fail-closed otherwise.
- [ ] E4 GATE GPU: confirm `:8090` stopped through the approved procedure (do not assume from a missing listener), then `scripts/manage-llama-8090-vram.ps1 -Action admit-gpu` (default owner `eg2-trt-rtx-18094`). Launcher requires a matching lease with `VERIFIED_STOPPED`. Release with the documented action afterwards.
- [ ] E5 `scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1 -GpuLeaseOwner <owner> -ValidateOnly`, then without `-ValidateOnly` (512 tokens, batch 8, 4,096 padded, floor 2,500 MiB, `.venv-eg2-gpu`, no CPU fallback).
- [ ] E6 `--check-worker` 100-row canary: profile exclusive and finalized (`--verify-gpu-run` after stopping the worker), parity >= 0.999 (a 1,000-input cross-build run had 3 below), binary vs JSON equality on RTX, peak VRAM, committed-rows timing plan.
- [ ] E7 Resume 5,000-row cohorts from the checkpoint with the same manifest/representation/model revision; verify each GPU run before counting it; measure committed rows/s (target >= 10/s is a proposal). Reconcile row count and hashes after each cohort.
- [ ] E8 Vector index: keep pgvector halfvec HNSW; re-measure recall with representation filter as rows grow.
- [ ] E9 Search wiring: reconcile representation names (Go `embeddinggemma2-trt-rtx-code-retrieval-doc-v1` vs rows `semantic_768_eg2_trt_rtx_v1`); `retrieval-client.ts` has no `representation_id` handling found; three stale proto copies. Query encoder must use the `CodeRetrieval` prefix. Live Go gRPC + SearchRuntime replay (one semantic vote).
- [ ] E10 Qdrant (projection write; approval needed): no-write upload plan first. Go expects `atlas_codebase_eg2_mrl_v1` with `eg2_256`, `eg2_768`, `bm25_code`; `eg2_512` would not match (RP-02). Do not add EG2 to older turbo collections. Reconcile point identity 1:1 with PG18.
- [ ] E11 Lexical: unify identifier splitters (SK-11/SK-12, Unicode), test split-name search in scratch PG (FTS vs `pg_search`; no BM25 index exists today), then fusion policy on held-out queries.
- [ ] E12 Relevance + ACE: grade the existing golden review pool (grades pending); EG2 vs EG1 on graded queries; ContextManifest citation replay.
- [ ] E13 Later, separate: KMeans/SOM/AE refit on EG2 only, BitFrost, Neo4j GDS, GraphRAG export, multimodal RTX (vision/audio graphs contain `NonZero`, listed unsupported in TensorRT-RTX 1.7).

### EG2 & Sidecar Verification Update — 2026-12-03 (PROPOSAL / EVIDENCE LOG; E0–E13 remain open until full gates close)
- **E1 / E2 / E4 / E5 (`LIVE_PROVEN` lifecycle):** Compile receipt `.tmp/review/eg2-rtx-ep-context-20261127/receipt.json` verified; `manage-llama-8090-vram.ps1` `admit-gpu`/`release-lease` (`generation: 36`, `6,073 MiB` free) and `:18094` `WORKER_18094_READY` + `POST /shutdown` verified with `:8090` `VERIFIED_STOPPED`.
- **E0 / E3 / E6 (`BLOCKED` on concurrent edits):** `build-eg2-index-batch-v1.mts --apply` failed closed on `EG2_WORKSPACE_AUTHORITY_UNAVAILABLE:LIVE_READBACK_NOT_PROVEN` (`.tmp/review/eg2-apply-blocked-1796358231708-7efc1b78-820c-47e3-8f2b-a06f40a64cc6.json`) due to concurrent workspace edits; requires a quiet/committed `E0` window.
- **E8 (`LIVE_PROVEN` read-only PG18):** `semantic_768_eg2_trt_rtx_v1` has `15,404` rows (`35` `input_truncated = true`, `0` `missing_input_hashes`); `embeddinggemma2-q8-challenger` has `1,000` rows (`0` truncated, `1,000` missing hashes). Partial HNSW `codebase_chunk_eg2_trt_rtx_v1_hnsw` (`domain IS NOT NULL`, `LIMIT 10`) measured `202.945 ms` default vs. `0.343 ms` with `SET LOCAL hnsw.iterative_scan = 'relaxed_order'`.
- **E9 / E10 / Sidecars (`LIVE_PROVEN` read-only):** `:8100` Go Retrieval `READY_FULL` (`/search/codebase` returns `representation_used: "semantic_768"`, `qdrant_collection: "codebase_chunks_768"`); `:8098` `atlas-gpu-8098` `cugraph.pagerank` `26.08.00` `available: true` (`resident: null`, `torchAvailable: false`); `:8095` `/step1/query-intent` `PROPOSED`; `:8788` (`211` tools) & `:8889` SearXNG (`LIVE_VERIFIED`).
- **E11 / E12 (`TEST_PROVEN` / `VALIDATED_PRE_ADMISSION`):** `plan-okf-chunks-v1.mjs` (`.obo`/`.owl`/`.ttl`/`.rdf`/`.html`) + `validate-okf-chunk-plan-v1.mjs` (`332` HTML / `5,978` chunks + `4` OBO / `8` chunks), `build-okf-keyword-taxonomy-crosswalk-v1.spec.mjs` (`2/2`), and `validate-golden-relevance-review-pool-v1.mjs` (`60` queries, `2,433` ungraded candidates, `errors: []`, `docs/reports/golden-relevance-review-pool-validation-2026-12-04T05-00-42-093Z.json`).

### Do not
Re-embed or delete existing rows; use the nibble sort key as the index cursor; treat GPU placement as source authority; mix recipes in one representation ID; treat neighbour agreement or known-item hits as relevance; rely on older "no accepted GPU runs" statements (superseded).

### Nibble synthesis and sortable queue preview — 2026-11-29

Read-only preview run: `.tmp/review/chunk-sort-key-preview-20261129T154145/manifest.json` (SHA-256 `e8a0f441a5030876a1266e703b6d8e2e94b4254826f5cd9f9429398f6a03e2e3`). The source inventory is the 15,304-row `semantic_768_eg2_trt_rtx_v1` cohort. This is a proposal preview only: `writesPerformed=false`, `canonicalAuthority=false`, `runnableDescriptors=0`; no durable queue, Valkey, RabbitMQ, Neo4j, GPU, embedding, or database writes were performed by the synthesis preview.

- Stable preview: 674 distinct sort keys, zero duplicate source identities, identical output across two builds. Sortable records are 122,432 bytes (8 bytes per row), with layout `u64 big-endian: zero-extended 24-bit sort key in the high 32 bits; source ordinal in the low 32 bits`. Bytewise order follows `(sortKey, source ordinal)`. The ordinal sidecar is 4,848,256 bytes and remains `PROPOSAL_ONLY_NOT_SEALED_MISSING_ADMITTED_WORKSPACE_REVISION_AND_TASK_ID`.
- Qualification remains blocked: 12,035 rows carry the excluded incident revision (`SOURCE_STALE`); 3,269 have no source/workspace revision (`RECIPE_LABEL_ONLY`). Zero row identities are linked to accepted GPU runs. The 15,204 accepted APPLY inserts and 100 unaccepted APPLY inserts are run-level aggregates only; they do not identify individual rows. Do not label 15,204 specific rows GPU-proven.
- Preview outputs: `descriptors.ndjson` SHA-256 `7cd396f8c6dc9b91fd87187719d5ee7ca4847d72fcc27404ce8d0000669009f4`; `sort-keys.u32le` `76539dfefb75db7783aff62e242e1bd9bc61c3830fa2ef2c516efb403ed0a97b`; `sortable-records.u64be` `7dadb73f63df0e0c0951f954712a37b1d4e1535a095c183c10ba64f569b21dd2`; `ordinal-map.proposal.ndjson` `8dc576049d849dbe470b2f1e385ce7b2c2516aa008617a905fd3b307ec33d563`. The manifest binds these checksums and the prior row-provenance report checksum `3b149e6724b6446a4a525791eeceb9fdb624145b3cd75a6981a4fe3c1980bd1e`.
- Reused-owner hardening: the nibble/ARPC proposal helper now fails closed on modulo-63 collisions, dictionaries over the current one-word bitmap capacity, missing task/source/input identity, inconsistent chunk bytes, and non-768D/non-finite/non-normalized vectors. Its deterministic dictionary checksum is cohort-local and explicitly not a cross-cohort frozen ontology dictionary. Existing Arrow one-word `uint64` contract still needs an approved collision-free multiword representation before larger dictionaries can be admitted.
- Sortable record helper and nibble fixtures: focused suite `py -3.13 -m pytest -q python/tests/test_chunk_sort_key_helpers_v1.py python/tests/test_step1_ast_obo_nibble_rpc_v1.py python/tests/test_pg18_arrow_roundtrip_v1.py python/tests/test_hot_warm_cold_fsm_disaggregation_v1.py` passed **37/37**. These are fixture/unit checks, not live queue or production integration proof.
- Existing feature tables were inventoried read-only in the prior live readback (`feature_domain_facts`, `feature_lexical_facts`, `feature_ontology_tuples`, `feature_structural_facts`); their row populations do not prove an EG2 identity crosswalk. `atlas_projection_outbox` was empty in that readback. The nibble producer is not yet connected to an authorized durable queue/outbox consumer.

Remaining SK gates: freeze stable cross-cohort feature/concept ordinals; reconcile duplicate OBO IDs and keep code-domain taxonomy separate from the Scene Ontology; establish a collision-free multiword/Arrow presence map; seal an ordinal map against an admitted workspace/task; prove an exact EG2 feature/source crosswalk; and connect an idempotent bounded queue producer only after authorized cohort commit. Do not mark these complete based on the proposal preview or 37 fixture tests.

Artifact hashes: manifest `e8a0f441a5030876a1266e703b6d8e2e94b4254826f5cd9f9429398f6a03e2e3`; source report `.tmp/review/eg2-row-provenance-audit-20261129T2317Z-r3/report.json`, SHA-256 `3b149e6724b6446a4a525791eeceb9fdb624145b3cd75a6981a4fe3c1980bd1e`.

### NEXT SESSION START (added at session close, after the HANDOFF above)

#### 2026-12-03 Handoff — End-to-End Numerical, Graph, AVX2, E12 & `ae:train` Alignment (PROPOSAL_ONLY)
- **LDR + SearXNG (`:8889`) + BeautifulSoup/Pydantic (`:8095/evidence/web`) + Node-API `radixSortSomCandidateIndicesV1`:**
  - `scripts/atlas/ingest-ldr-searxng-radix-v1.mts` (synced to `.tmp/atlas/colab-g4-bundle/scripts/atlas/`) verified live (`5/5` `BS4_PYDANTIC_8095`, `ldr.start_research`..`ldr.quick_summary`, `atlas_native_core.node` `radixSortSomCandidateIndicesV1`, `simdJsonValid: true`, `.tmp/atlas/ldr-searxng-radix-ingest-v1.json`).
- **E12 Normalization & E8 Interleaved Benchmark (Read-Only):**
  - `scripts/atlas/materialize-e12-candidate-table-v1.mjs` → `.tmp/atlas/e12-candidate-table-v1.ndjson` (`60` queries, `2,433` candidate rows, `1` quarantined summary-prompt query, `60` unbound snapshot queries, `0` graded; original bound pool untouched).
  - `scripts/atlas/benchmark-e8-hnsw-interleaved-v1.mjs` → `.tmp/atlas/e8-hnsw-interleaved-benchmark-v1.json` (`8` interleaved reps: `default_hnsw` median `2.354 ms`, `relaxed_hnsw` cold `681.931 ms` / median `2.838 ms`, `exact_cosine` median `48.16 ms`, `Recall@10 = 1.0`).
- **Stages 1–4 + Neo4j Community → `:8098` PageRank/CheiRank → PyTorch `svd_lowrank`:**
  - `scripts/atlas/probe-stages-1-4-live-v1.mjs` → `.tmp/atlas/stages-1-4-live-probe-v1.json` (`:8095` `oaklib 0.7.4` `atlas-postgres`; PG18 `18.4` `uuidv7()` + `jsonb_strip_nulls(..., true)`; Neo4j `5.26.30` `community` with `623,179` nodes and `446` GDS procs).
  - `scripts/atlas/export-neo4j-to-8098-pagerank-cheirank-v1.py` → `.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json` (`460` nodes, `250` edges, `:8098` `cugraph.pagerank` forward PageRank `cpuGpuMaxAbsError: 3.753e-06` and reversed CheiRank $G^\top$ `1.44e-07`).
  - `scripts/atlas/run-avx2-agentic-dense-retrieval-e2e-v1.mts` → `.tmp/atlas/avx2-agentic-dense-retrieval-e2e-v1.json` (`avx2Supported: true`, `simdJsonBackend: "icelake (Intel/AMD AVX512)"`, `maxCosineParityDelta: 1.0985e-7`, `ARPC` `ZLIB_FRAMED` `2,138` bytes).
  - `scripts/atlas/run-stage4-pagerank-cheirank-svd-e2e-v1.py` → `.tmp/atlas/stage4-pagerank-cheirank-svd-e2e-v1.json` (`[12, 770]` tensor, `torch.svd_lowrank` `2.13.0+cu130`, `12` `PFB1` rows).
- **`ae:train` 1-bit/2-bit + LDR/Firecrawl + Naive Bayes Unknown Solver:**
  - `python/train_latent_autoencoder.py` + `sveltekit-frontend/package.json` (`ae:train:1bit:dry`, `ae:train:2bit:dry`, `ae:train:ldr:dry`, fail-closed `PROPOSAL_ONLY_CHALLENGER_NOT_PROMOTED`).
  - Unknown-path Naive Bayes + Firecrawl owners: `python/atlas_graph_runtime/unknown_path_nb_logreg_classifier_v1.py`, `scripts/atlas/enrich-unknowns-with-nb-baseline-v1.mjs`, `python/atlas_graph_runtime/firecrawl_lexical_api_recommender_v1.py`.
- **Remaining Open Gates for Next Session:**
  1. Quiet/committed `E0` window before running `build-eg2-index-batch-v1.mts --apply` (`E3`/`E6`/`E7`).
  2. Wire `/v1/annotate/batch` on `:8095`, `RETURNING WITH (OLD AS previous, NEW AS current)` in `ontology-linked-tuple-postgres.ts`, and `:HyperEdge` / `:SOM_GRID_ADJACENT` materialization in Neo4j Community.
  3. Rebuild Qdrant mirror (`codebase_chunks_eg2_768_q8` → named `eg2_768`, `turbo8`, nested `ast_nodes` payload index, `indexing_threshold = 0 -> 10000`).


Start with the HANDOFF section above; treat its table as a snapshot and recheck it. No work was done after it; this block only records the next step.

- [ ] E0 only, first: check `git status`, recent commits and file edit times. If another session is still editing, stop and name the files.
- [ ] Review the uncommitted diff, including `packages/parent-atlas` and `step1_ast_obo_nibble_rpc_v1.py` (plus its test).
- [ ] Rerun the handoff tests, the EG2 app tests (`sveltekit-frontend/src/lib/server/evidence/`, task-representation spec, video specs) and the type checks.
- [x] Trace the failing binary `/embed` pytest before choosing a fix (missing `msgpack` was only the likely cause); fixed the assertion to inspect FastAPI's `status_code` and `detail`, then reran the bounded Python handoff suite (62 passed, 1 skipped, 0 failed).
- [x] Rerun the sort-key preview after its script changed: current two-build output matched for all 15,304 input hashes, with zero duplicate identities; all descriptors remain blocked/non-runnable. See the exact preview receipt above.
- E0 limits: no commit, database or Qdrant write, GPU worker, lease or service change. Report, then ask before committing.
- Operator items, outside E0: one owner for these files; check `:8090` if chat or synthesis is needed (no listener at last check, not stopped by this session); decide on the unscoped grant (expires 2026-12-06T07:54Z).

## Fresh-session handoff — EG2 RTX codebase semantic search (2026-11-29)

This is a handoff from the supplied continuation transcript plus the checks explicitly rerun below. It is not a fresh live GPU, database, Qdrant, cache, or full-suite audit. Start with the current worktree and E0; preserve all unrelated edits and submodule changes. The worktree contains concurrent/unfinished changes to EG2 builder/runtime, nibble helpers, LSP package code, and tests. Establish one editing owner before more source edits or a new workspace snapshot. A ledger edit changes the workspace bytes; do not admit an older snapshot as current.

### Verified in this continuation

- **LSP UTF-16/UTF-8 boundary fix:** the existing TypeScript `lspPositionToUtf8ByteOffset` accepts UTF-16 column 2 between adjacent emoji in `😀😀` and maps it to UTF-8 byte offset 4; it still rejects a position inside a surrogate pair. Exact command: `npx --prefix sveltekit-frontend tsx --test scripts/atlas/lsp-utf16-position-boundaries-v1.test.mts`. Exact result: `# tests 3`, `# pass 3`, `# fail 0`, exit 0. The test covers the conversion, adjacent-pair boundary, and invalid interior position.
- **Nibble/sort helper fixture suite:** current continuation rerun: `py -3.13 -m pytest -q python/tests/test_chunk_sort_key_helpers_v1.py python/tests/test_step1_ast_obo_nibble_rpc_v1.py python/tests/test_pg18_arrow_roundtrip_v1.py python/tests/test_hot_warm_cold_fsm_disaggregation_v1.py` -> `37 passed in 9.43s`. This remains fixture/unit proof; no durable queue is populated.
- **Diff check:** scoped `git diff --check` over the EG2/nibble/LSP handoff targets reported no whitespace errors; Git emitted only LF-to-CRLF working-copy notices.

### Reported in supplied transcript; not rerun in this continuation

- Node EG2 guard suites: **68/68**. Python suite: **51 passed, 1 skipped, 1 failed** at `test_embed_keeps_json_default_and_negotiates_checksumsummed_binary_float32`; missing `msgpack` was only a hypothesis and the failure has not been traced. Do not mark the Python suite green. App tests, package type checks, launcher validation, and the broader handoff suite were not rerun.
- GPU snapshot: transcript reported no lease, `:8090` not listening, and 5,845 MiB free. This does not prove that `:8090` was intentionally stopped, and it is not a current admission receipt. Do not start/stop workers or issue a lease from this handoff.
- Stored corpus: 15,304 RTX-labeled rows plus 1,000 historical GGUF rows. The corrected provenance audit binds **zero specific rows** to an accepted run. The 15,204 accepted APPLY inserts and 100 unaccepted inserts are aggregate run counts, not row assignments. Preserve those vectors and the checkpoint; do not repeat the superseded creation-time attribution as row-level proof.

### Search, representation, and remaining gates

- Identifier split evaluation is an offline known-item simulation on 40 targets / 15,304 chunks. Its favorable split-BM25 result does not prove general natural-language relevance or production SearchRuntime behavior. TypeScript and Python splitters agree on only 11/17 tested names and both lose some non-ASCII letters; keep SK-12 open and do not connect either splitter to indexing before shared Unicode-aware fixtures and parser-span invariants pass.
- Keep PG18 `halfvec(768)` as the exact stored baseline. pgvector storage is 1,544 bytes per value; 1,540 bytes was the `halfvec_send` wire size. MRL prefixes and trained autoencoder latents remain separate representations; no compatible EG2 AE checkpoint is recorded.
- The reported exact-search comparison favoring 768D INT8 over 512D half remains operator-reported and lacks its sample/receipt in this worktree. It is not Qdrant Turbo8, speed, or answer-quality evidence. Raw payload sizes are 768 B vs 1,024 B per vector, excluding scale data, indexes, metadata, and database overhead. RP-06 remains open to recheck only on a frozen, source-qualified candidate/query set.
- Go's current EG2 query contract names `eg2_256`, `eg2_768`, and `bm25_code`; a proposed `eg2_512` lane does not match it. No Qdrant collection or projection write is authorized by this handoff. Preserve existing EG1/legacy collections and keep SearchRuntime as the single fusion owner.
- Primary closure remains: current sealed/admitted source snapshot; task-scoped EG2 operation grant; exact source/chunk/input lineage; reconcile EPContext/producer identity; one valid GPU lease; accepted 100-row canary with row/batch/run provenance and finalized RTX profile; only then resume the saved 5,000-row cohorts. Qdrant projection, retrieval replay, ACE citations, and model promotion are separate acceptance gates.

### Next actions (E0 first)

1. Inspect `git status`, recent commits, and live file ownership. Preserve dirty submodules and unrelated changes. Review the narrow diff before editing; do not commit.
2. Trace the failing Python binary `/embed` test; establish whether `msgpack` is an intended dependency of the RTX venv or whether the fixture must target an already supported transport. Do not install packages as part of diagnosis.
3. Rerun the handoff test suites and applicable EG2 app tests/type checks after identifying the failure; keep suite outputs separate by environment.
4. Rerun the read-only sort-key preview only after confirming its current script and input receipt; do not duplicate the earlier numerical experiments.
5. Keep the 512-token text recipe and existing checkpoint unchanged pending approved source/task/GPU gates. Resolve the report’s model, worker, and current-source pins before any `--apply` attempt.

No GPU inference, lease, service lifecycle action, database/Qdrant/Valkey/Neo4j/RabbitMQ write, checkpoint change, or commit was performed for this handoff. Relevant receipts remain in the paths cited in the preceding EG2 sections; the LSP command above is the only newly rerun result recorded here.

## E0 review refresh — current worktree (2026-11-29)

The following supersedes the prior E0 test-failure note, but does not close the full end-to-end handoff. HEAD is `05f7d2cacc7` on `session/2026-11-08-verified-context-live-shadow`; the worktree remains dirty, including EG2 builder/runtime, nibble helper, LSP package, tests, two task ledgers, and dirty `claude-mem` / `turbovec` submodules plus untracked `granite-docling-258M`. These were preserved; no staging, reset, cleanup, or commit occurred.

- **Binary `/embed` test root cause and fix:** with global Python 3.13, MessagePack is absent. The endpoint correctly returned HTTP 503 with `detail="EG2_BINARY_RESPONSE_CODEC_UNAVAILABLE"` when ARPC was explicitly requested; JSON remained the default. The failure was the test using `pytest.raises(..., match=...)` against FastAPI's empty exception string, not a missing endpoint detail. The test now asserts `status_code == 503` and the exact `.detail`. No dependency was installed.
- **Python regression command:** `py -3.13 -m pytest -q python/tests/test_chunk_sort_key_helpers_v1.py python/tests/test_step1_ast_obo_nibble_rpc_v1.py python/tests/test_pg18_arrow_roundtrip_v1.py python/tests/test_hot_warm_cold_fsm_disaggregation_v1.py python/tests/test_eg2_serving_contract_and_manifest_v1.py python/tests/test_eg2_multimodal_bridge_contract_v1.py python/tests/test_eg2_ort_profile_reader_v1.py python/tests/test_trt_rtx_operator_profile_gate_v1.py`. Exact output: **62 passed, 1 skipped, 1 warning in 9.45s**. The skip is the MessagePack binary round-trip test in the global interpreter; the explicit missing-codec refusal test passes. This does not prove the dedicated RTX venv transport or a live HTTP bridge.
- **Node guard suites:** `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs scripts/atlas/build-eg2-index-batch-v1.apply-gate.test.mjs scripts/atlas/lib/valkey-centroid-cache-v1.test.mjs` -> **68 passed, 0 failed**.
- **Focused application tests:** from `sveltekit-frontend`, `npx vitest run src/lib/gpu/arpc-envelope-v1.spec.ts src/lib/server/evidence/embeddinggemma2-onnx-image-v1.spec.ts src/lib/server/evidence/eg2-onnx-worker-client.spec.ts` -> **3 files passed; 15 passed, 2 skipped**. The pinned local CPU model exercised image, text, and audio fixture paths. This is CPU/model fixture execution, not RTX execution or retrieval proof.
- **Type checks:** `npx tsc -p packages/parent-atlas/tsconfig.json --noEmit --pretty false` -> exit 0. The full SvelteKit `npm run check` / `svelte-check-native` was not rerun; do not infer it from the package check.
- **LSP test:** `npx --prefix sveltekit-frontend tsx --test scripts/atlas/lsp-utf16-position-boundaries-v1.test.mts` -> **3 passed, 0 failed**. Adjacent surrogate-pair boundary maps UTF-16 column 2 in `😀😀` to UTF-8 byte offset 4; an interior position is rejected.
- **Current read-only sort-key preview:** `PYTHONPATH=. py -3.13 scripts/atlas/chunk-sort-key-preview-readonly-v1.py` -> 15,304 rows, 674 keys, zero duplicate identities, identical two-build output; source read 6.94s, one build 12.52s; 61,216-byte sort-key buffer, 122,432-byte sortable records, 4,848,256-byte ordinal proposal; peak Python heap 170,803,188 bytes. All 15,304 descriptors remain blocked, zero runnable; 12,035 are `SOURCE_STALE`, 3,269 `RECIPE_LABEL_ONLY`, zero row-level GPU-run links. Manifest `.tmp/review/chunk-sort-key-preview-20261129T161906/manifest.json`, SHA-256 `8de631d9a806b19bfbb16d7859750cf8400838f9c6d91685916fdeae518d5d34`. `writesPerformed=false`, `canonicalAuthority=false`; this is not durable queue population.
- **Admission boundary unchanged:** no GPU lease or current lifecycle receipt was established in this E0 review; no RTX inference, index batch, database/Qdrant/cache/graph write, or service action occurred. The accepted `15,204` count remains run-aggregate evidence, not row-level attribution. Preserve the 201,528-entry manifest, checkpoint and historical vectors.

### Remaining E0 / end-to-end work

- [ ] Review the remaining diffs with one editing owner; keep dirty submodules and unrelated task-list edits intact.
- [ ] Decide whether to run a bounded `svelte-check-native`/full frontend check; the focused `packages/parent-atlas` TypeScript check passed, but full frontend checking was not run in this refresh.
- [ ] Reconcile authenticated task/source authority, current admitted snapshot, row/batch/run provenance, model/producer pins, and approved GPU lease before any embedding `--apply`.
- [ ] Preserve separate gates for the accepted 100-row canary, finalized RTX profile, 5,000-row resume, Qdrant projection, Go/SearchRuntime retrieval, ACE citations, and production promotion.

No full notebook replay or end-to-end retrieval is claimed. The preview's database access was read-only; its only writes were local review artifacts under `.tmp/review/`.

### E0 decoder contract review follow-up

- **FIXED:** Review of the current builder/decoder diff found that the binary response path checked `input_sha256` against request order, while the JSON-default path ignored `expectedInputSha256`. This could accept an otherwise valid JSON vector response for another input batch. `decodeEmbeddingHttpBodyV1` now requires one valid input digest per submitted text and exact ordered equality for JSON responses too; the existing JSON test now includes a negative swapped-digest adversarial case.
- **Verification:** the six Node guard suites were rerun after the change: **68 passed, 0 failed** (`node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs scripts/atlas/build-eg2-index-batch-v1.apply-gate.test.mjs scripts/atlas/lib/valkey-centroid-cache-v1.test.mjs`). This proves decoder and guard fixtures, not a live worker request or indexing run.
- **NOT_RUN:** no launcher validation, GPU worker, HTTP bridge, indexing apply, or full SvelteKit check was run during this follow-up. JSON remains the default transport.

### Bounded script type-check follow-up

- `npm run check:scripts:stable` completed with exit code 2. Its captured output contains 851 `error TS` diagnostic lines across the broad scripts/app type-check scope. No diagnostics referenced the EG2 builder/decoder files touched in this review (`build-eg2-index-batch-v1.mts`, `eg2-reembed-batch-v1.mjs`, or `gemma2-onnx-embed-server-v1.py`). This does not establish that the repository-wide script type-check passes; unrelated diagnostics still need triage.
- The bounded run used a 1 GiB Node heap. The full SvelteKit check remains unrun because available system memory was about 2.8 GiB, below the previously observed peak for that check. Detailed output: `.tmp/review/eg2-check-scripts-stable-20261129.log`.
- `git diff --check` exits 0; Git reports only existing LF-to-CRLF working-copy warnings. No database, Qdrant, Valkey, queue, GPU, service, or checkpoint action occurred.

### Focused EG2 app and video-path rerun

- Command, from `sveltekit-frontend`: `npx vitest run src/lib/server/evidence/embeddinggemma2-onnx-single-load-v1.spec.ts src/lib/server/evidence/embeddinggemma2-onnx-image-v1.spec.ts src/lib/server/evidence/eg2-onnx-worker-client.spec.ts src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.spec.ts src/lib/server/features/evidence/video/__tests__/durable-video-analysis-v1.spec.ts`.
- Result: **5 files passed, 42 tests passed, 2 skipped**. Pinned local EmbeddingGemma 2 CPU fixtures exercised text, image, and audio adapters; task prompt/representation tests passed; the durable video analysis unit suite passed. The two skips are not claimed as proof.
- This is CPU/model and mocked video-path evidence only. It does not prove TensorRT-RTX multimodal execution, video upload-to-retrieval, canonical DB persistence, or an EG2 indexing cohort.
- **Row-provenance owner inspection:** the repository had no EG2-specific row-to-GPU-run relation. `atlas_algorithm_execution_receipts` is the existing append-only receipt owner; its shared insert contract supports JSONB manifests, while its TopK-specific persistence validator was not reusable as-is. An EG2-specific validated receipt path now uses that same table and owner; no new table or schema change was introduced.

### EG2 row-to-run provenance implementation (local code only)

- **CREATED / WIRED:** `build-eg2-index-batch-v1.mts` now assigns a run UUID and client batch-request UUIDs. For rows actually inserted, after transaction-bound recipe and source readback succeeds, it hashes the FP32 vector bytes and PostgreSQL `halfvec_send(embedding)` bytes, then inserts a row-addressable `atlas.eg2-batch-row-provenance.v1` manifest through `atlas_algorithm_execution_receipts` in the same PG transaction as the vectors. Receipt source, binding, span, and input proof comes from that fresh transaction revalidation, not the earlier preparation pass. The manifest binds source/file/chunk/input hashes, truncation, workspace revision, representation/model, worker/artifact/tokenizer identity, actor/task, run ID and batch ID. Existing rows and conflict-skipped rows do not get retroactively attributed.
- **UNIT_PROVEN:** three new receipt tests pass: deterministic row mapping and digests; refusal of duplicate IDs, stale file digests, wrong vector size and malformed halfvec readback; idempotent insert and conflicting replay refusal. The persistence loop exposes callback metadata only after row recipe readback passes; its adversarial test verifies the fresh readback context. The audit reuses the exported receipt validator; its four tests cover exact accepted linkage and rejection of row, batch-link, profile, and checksum mismatches.
- **Validation:** the six guard/builder/centroid suites pass **69/69**; the five row-provenance audit tests bring the total to **74/74 Node tests**. `npx vitest run src/lib/server/atlas/execution/eg2-batch-execution-receipt-v1.spec.ts` -> **3 passed, 0 failed**. Read-only PG capability check confirmed `halfvec_send(halfvec)` exists and returns **1,540 bytes** for a stored 768D value. `npm run check:scripts:stable` still exits 2 with **851 repository-wide diagnostics**, but none mention the changed EG2 builder/receipt files; current log: `sveltekit-frontend/.tmp/review/eg2-row-provenance-check-scripts-20261129-r2.log`.
- **Existing acceptance-owner linkage:** no second acceptance table/helper is needed. The existing post-run acceptance hashes the complete run JSON and stores the finalized profile checksum; the run JSON now contains `runId` and `batchReceiptIds`, while each database batch receipt carries the same run and batch IDs. The updated read-only inventory can verify this chain for new receipts; the current database has none, so historical rows remain attributable only by the old creation-time-window method.
- **WIRED / READ-ONLY LIVE AUDIT PROVEN:** `eg2-rtx-evidence-inventory-readonly-v1.mjs` reuses the shared receipt validator and checks exact PG input/halfvec digests, row-to-batch IDs, accepted run/profile links, and duplicate row claims. Its classifier tests pass **5/5**. Live receipt inventory: **0** new row receipts, so **0/15,304** rows have exact row-to-run GPU proof. The audit found 7 historical APPLY runs, 5 accepted/reverified APPLY runs, all 10 existing acceptance files linked to their run/profile, 15,204 rows attributed to accepted runs only by legacy creation-time windows, and 100 rows in windows without verified profiles. Those time-window counts are not exact row provenance. Latest read-only receipt: `.tmp/review/eg2-rtx-row-provenance-inventory-20261129-r5.json`.
- **READ-ONLY 100-row preflight:** the frozen 201,528-entry manifest SHA-256 `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741` still matches. Running the existing builder without `--apply` against the preserved checkpoint selected 100 rows; all 100 matched current source bytes, none were already present in this representation/model query, none were truncated, and **0 writes** occurred. The checkpoint still points to `137042fb-3f53-479e-8ea0-12cb7f0e3cba`. Receipt: `.tmp/review/eg2-index-batch-dryrun-1796002246868.json`. This is a candidate preflight only; it does not establish current admission, task authority, GPU execution, or canary acceptance.
- **Current task/authority readback (repeatable-read, no writes):** the existing Kanban task is `parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1` (`pending`, `todo`). The only active grant is for actor `operator-james`, expires `2026-12-06T07:54:02Z`, permits one source reference, and has `task_id=NULL` plus `operation_scope=NULL`; it is not eligible for the EG2 writer. The existing admin route supports task-scoped grants only when `taskId` and `operationScope=EG2_CANONICAL_EMBEDDING_WRITE` are paired and checks the signed-in admin principal, current workspace frame, task existence, workspace, and exact source bindings before insertion. No grant was issued or modified.
- **Current workspace/manifest preflight (repeatable-read, no writes):** `.tmp/review/eg2-onnx-cohort-preflight-live-20261129.json` reports the currentness frame stale/unproven (`currentWorkspaceMatches=null`, `CURRENT_SOURCE_AUTHORITY_NOT_PROVEN`) for admitted revision `sha256:09e1d408…`; the chunk census has 180,081 incident-revision rows, 127,927 proven lineage rows, and zero chunk rows on the admitted revision. Of the frozen 201,528 manifest entries, all IDs exist and all paths/chunk hashes match; 159,639 carry SHA-256 source/workspace revisions on the incident revision, 159,032 have exact source-binding matches, and none carry the admitted workspace revision. The PG18 EG2 census remains 15,304 RTX-labelled plus 1,000 historical Q8 rows. These results confirm the source and workspace qualification gap; the 100-row builder dry-run did not check admission or grant eligibility.
- **NOT LIVE_PROVEN / NOT ADMITTED:** no builder apply, row-provenance receipt insert, GPU worker/profile acceptance, schema mutation, or data write occurred. The new exact reconciliation path ran live read-only and found no receipts to match. Current task/source authorization and GPU lease gates remain open.

### Fresh worktree-to-admission reconciliation (read-only)

- **Currentness owner result:** `CURRENT_SOURCE_AUTHORITY_NOT_PROVEN`, owner decision `LEGACY_ONLY_NO_CURRENT_OWNER`; the inventory found 35 current Graphify execution candidates but **0 exact current owners**. One snapshot authority source is reported, but no execution owner was selected and no current canonical promotion is allowed.
- **Admitted snapshot delta:** the audit compared the live inventory (32,007 sources) against admitted snapshot `sha256:c63620c45fca8a3f2b3f17a45876925b7c978d4330bff273de0d51d29a55c` (30,327 sources): 27,965 shared bytes match, 1,267 shared paths changed, 2,775 paths are new, and 1,095 admitted paths are absent. `requiresSnapshotRefresh=true`; do not call this snapshot current or recapture repeatedly while the worktree remains dirty.
- **Read-only receipt:** `.tmp/atlas/eg2-currentness-20261129/current-source-owner-reconciliation-2026-11-30T01-37-44-351Z.json`, SHA-256 `5760ff9df7c748e24174f3e3335d26bc154daa2c414ee911d7c02a41cdd57c20`. Its Markdown companion is in the same directory. The audit reports `writesPerformed=false`.
- **Next dependency:** settle one editing owner, finish/review concurrent source changes, then run the existing sealed-snapshot → byte-readback → Graphify source-selection → admission sequence once. The current receipt/frame alone cannot clear the gate; exact current execution ownership and fresh source-byte admission are still absent. Do not modify the EG2 checkpoint, rewrite chunk revisions, issue a grant, or run the GPU canary from this readback.

### EG2 provenance crash-window recovery

- The row receipt and embedding are committed atomically in PG18; the run JSON is a separate file and can miss its post-commit `batchReceiptIds` update if the process stops immediately after commit. The run ID and batch request ID are already persisted before the transaction begins.
- Updated the read-only provenance auditor to derive the row-receipt link from the exact run ID, pre-recorded batch request ID, and deterministic receipt execution ID. It still requires a valid database receipt, exact row input and halfvec digests, matching model/representation/manifest/worker identities, and accepted finalized RTX profile evidence. A run-file list alone cannot create a row claim because the auditor iterates receipts read from PG18.
- Added a regression for the post-commit file-update crash window and retained refusal when the run record lacks the batch request ID or profile acceptance. `node --test scripts/atlas/eg2-rtx-row-provenance-audit-v1.test.mjs`: **5 passed, 0 failed**.
- This improves recovery for future authorized batches; it does not change or retroactively qualify historical rows. Production admission, grant scope, and GPU canary remain blocked as recorded above.
- **Post-fix read-only live audit:** reran the inventory through the crash-recovery classifier. It still finds **0 PG row receipts and 0 exact row-to-run statuses** across 15,304 RTX-labelled rows; 15,204 rows are attributable only by legacy creation-time windows in accepted runs, 100 by windows without verified profiles. All 10 acceptance files still match their run/profile; 5 of 7 APPLY runs have accepted/reverified profiles. Receipt `.tmp/review/eg2-rtx-row-provenance-inventory-20261129-r6.json`, SHA-256 `6d9f8d759561ac6c0630ce951dea29a19b65ceeefaeb500659669fa0a370dce0`.

### Stable EG2 workspace candidate and admission preflight (read-only until operator approval)

- **Scratch capture:** `SNAPSHOT_BYTES_READBACK_PROVEN`, 33,041/33,041 exact byte matches, six repositories, zero violations; transient drift was not reported. Snapshot revision `sha256:d4b575e6829bea49cc8b04a588b9a79aeba01683d27020d347f943c3d118b338`. The existing capture owner then published the same revision to the canonical manifest path `docs/reports/workspace-source-snapshots/d4b575e6829bea49cc8b04a588b9a79aeba01683d27020d347f943c3d118b338.json`; this is a local artifact, not admission.
- **Source derivation and selection:** workspace revision candidate `sha256:b1647f6c8d34feee96474234e730c359afaa3ce5f49428a8435e0caaaeb13970`; 33,041 snapshot sources, 32,819 hygiene-selected sources; hygiene `SOURCE_INVENTORY_HYGIENE_PASS`, zero known-junk matches, recurrence prevention proven. Source-selection plan is `SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED`.
- **Tournament preflight:** `.tmp/review/eg2-workspace-tournament-preflight-20261129-r2.json` returns `CANDIDATE_READY_FOR_EXPLICIT_TOURNAMENT_ADMISSION`, `CONTRACT_PROVEN`; all checks true, including snapshot/readback, canonical manifest binding, derivation, selection checksums and recurrence exclusions. It explicitly retains `authority=false`, `workspaceRevision=null`; next gate `EXPLICIT-WORKSPACE-REVISION-TOURNAMENT-ADMISSION-01`.
- **Pinned artifact checksums:** canonical snapshot file SHA-256 `sha256:c8692f9d3a39e3b10e75f1818f122b489240da26da11f599f5142ddb56ccba25`; preflight report SHA-256 `sha256:e1844e023dfcd44b712af627ff757e0aa2c960081f419560b96e96983fe50f44`.
- **Operator approval boundary:** the earlier approval named candidate `fe34…`, not this `b164…` candidate. Do not run admission until the operator explicitly approves this exact candidate, snapshot, preflight digest and scope. Exact command after that approval:
  `node node_modules/tsx/dist/cli.mjs scripts/atlas/admit-workspace-revision-tournament-v1.mts --preflight=.tmp/review/eg2-workspace-tournament-preflight-20261129-r2.json --report=docs/reports/workspace-revision-tournament-admission-v1.json --workspace-revision=sha256:b1647f6c8d34feee96474234e730c359afaa3ce5f49428a8435e0caaaeb13970 --approval-scope=CANONICAL_SOURCE_BINDING_WRITE --expected-manifest-sha256=sha256:c8692f9d3a39e3b10e75f1818f122b489240da26da11f599f5142ddb56ccba25 --expected-validation-sha256=sha256:e1844e023dfcd44b712af627ff757e0aa2c960081f419560b96e96983fe50f44 --confirm=AUTHORIZE_WORKSPACE_REVISION_TOURNAMENT_ADMISSION_V1`
- **No admission, operator pin, source-binding insert, grant change, EG2 apply, GPU run, Qdrant projection, or checkpoint change was performed.** Existing 5,000-row indexing remains paused at its saved checkpoint.
- **Snapshot-currentness correction:** this ledger entry itself is captured source (`openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md`). Therefore the `d4b575e6…` candidate and r2 tournament preflight above describe the pre-ledger-edit bytes and are not current for admission. Do not use their approval command. The next stable capture must occur after this correction; after it, avoid further source/task-ledger edits until the admission decision, or recapture again.

### EG2 currentness readback closure (2026-11-29)

- **Root cause measured:** admitted snapshot `sha256:3f2407f3…` and the post-admission scratch snapshot `sha256:5de99a93…` had the same 33,041 source rows, zero source-row changes, and matching repository heads/trees. The sole checksum-bearing difference was the newly written `docs/reports/workspace-revision-tournament-admission-v1.json` appearing in `gitChangedPaths`; report files were already excluded from the source manifest. Thus the readback mismatch was generated-report metadata drift, not source-byte drift.
- **IMPLEMENTED:** the existing workspace revision origin now excludes generated report paths from both the source manifest and its checksum-bearing changed-path metadata; `dirty` is derived from the remaining in-scope paths. The existing read-only source-lineage validator now accepts the admitted `CANONICAL_SOURCE_BINDING_WRITE` scope in addition to `TOURNAMENT_SOURCE_AUTHORITY_ONLY`, while continuing to require Graphify, projection, and write flags to be false and all exact receipt/manifest checks to match.
- **UNIT_PROVEN:** workspace snapshot capture tests **17/17** passed, including the new regression that adding a generated admission receipt does not alter the source snapshot identity. Source-lineage readback tests **5/5** passed, including the new canonical-binding-scope read-only case. `git diff --check` passed.
- **No production activity:** no DB or Qdrant writes, no chunk revision updates, no EG2 inference, no worker/service lifecycle action, and no checkpoint changes. The previously approved 20,726 binding insert remains the only source-binding apply in this continuation.
- **Next:** these implementation and ledger edits produce a new workspace candidate; the prior admission cannot authorize them. Capture and preflight the final stable worktree, run read-only lineage comparison against that candidate after its exact admission, then obtain separate approval for any changed source-binding set. Do not use the prior `3f2407f3…` admission for EG2 indexing.
- **Receipt:** `.tmp/review/eg2-currentness-readback-fix-20261130.json`.

### EG2 binding-based incident-label qualification closure (2026-11-30)

- **IMPLEMENTED:** `verifyEg2BindingDerivedChunkProvenanceV1` emits a distinct historical-label policy only when it verifies the admitted source binding, exact current disk file SHA-256 and byte length, unique stored chunk bytes and span, stored chunk hash, and frozen embedding-input digest. It preserves the original incident workspace label; it does not rewrite `codebase_chunk_index` or treat that label as authority. The row guard accepts the incident label only with this exact proof and rejects missing, mismatched, or ordinary proofs for incident rows.
- **UNIT_PROVEN:** four EG2 guard/builder/admission/input suites pass **58/58**; the builder fixture suite passes **21/21**, including authorized fixture insertion, idempotent replay, and grant revocation refusal; the source guard suite passes **24/24**, including exact-byte incident-label qualification and tamper refusal. `git diff --check` passes (Git reports existing line-ending normalization warnings only).
- **PRODUCTION STATUS:** no EG2 production builder apply, inference, GPU lease, worker start, checkpoint advance, or Qdrant projection was performed. Historical workspace labels and existing embedding rows remain unchanged. The approved workspace receipt and 20,726 binding insert were applied; a fresh read-only PG18 transaction read back 20,726 rows, 20,726 distinct source refs, and 20,726 distinct binding checksums for revision `sha256:2c2654fa…`. Readback receipt: `.tmp/review/eg2-admitted-binding-readback-20261130.json`, SHA-256 `sha256:140aed27f07a54dba8f301c53f15d5b3c61bd4984ae98f4f0165f8c601fe3b0d`. Do not repeat either action.
- **AUTHORITY/CURRENTNESS:** the new code and this ledger entry change source bytes after the admitted snapshot, so the admission is not current for the modified worktree. A fresh sealed snapshot/preflight and exact approval are required before another admission or any source-binding delta. An authenticated task-scoped EG2 grant and matching operator pin are still required before embedding writes; tests do not supply production authority.
- **READ-ONLY CROSSWALK:** `.tmp/review/eg2-cohort-preflight-binding-crosswalk-20261130.json` verified all 201,528 manifest IDs, paths and stored chunk hashes. It found 127,669 rows whose source identity and file digest match a source binding for the admitted workspace; this is a candidate count only, not exact disk-byte/chunk-span qualification or indexing permission. The strict historical-workspace-label join reports 159,032 rows. Currentness remains unproven because the 52-row Graphify lineage receipt has no matching current workspace pin; selected inference rows remain 0.
- **NEXT:** verify exact source bytes, unique chunk span/hash and embedding-input digest for candidate rows under the new binding revision, then recapture the stable worktree and obtain current admission plus a task-scoped EG2 grant before any indexing. Do not alter historical chunk labels.
- **Evidence:** `scripts/atlas/lib/eg2-write-authority-guard-v1.mjs`, `scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs`, `scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs`, `scripts/atlas/audit-eg2-onnx-cohort-preflight-v1.mjs`; current report `.tmp/review/eg2-cohort-preflight-binding-crosswalk-20261130.json`.

### EG2 re-admission and binding insert readback (2026-11-30)

- **ADMITTED:** exact operator-approved revision `sha256:5a41707a…`, snapshot `sha256:f3798dd7…`, manifest/preflight checksums bound by the tournament receipt. The admission keeps Graphify execution and projection writes false. Receipt: `docs/reports/workspace-revision-tournament-admission-v1.json`.
- **LIVE_PROVEN — source bindings only:** exact operator-approved candidate set `sha256:a401b677…`; apply receipt `.tmp/atlas/eg2-bindings-apply-5a4170.json` reports `BINDINGS_INSERT_AND_ROW_READBACK_PROVEN`, committed=true, insertedCount=20,726, readbackCount=20,726, conflicts=0. Independent read-only receipt `.tmp/review/eg2-admitted-binding-readback-5a4170-20261130.json` confirms 20,726 rows, distinct source refs, and distinct binding checksums at revision `5a41707a…`. Do not repeat this insert.
- **Qualification remains a candidate, not admitted EG2 work:** read-only manifest crosswalk `.tmp/review/eg2-cohort-preflight-binding-crosswalk-20261130.json` found 127,669 source-identity/file-digest and stored-chunk-hash candidates; exact current disk bytes, unique byte span and input digest still need per-row validation. The preflight selected zero inference rows. No embeddings, chunk label changes, GPU lease/worker, checkpoint change, or Qdrant projection occurred.
- **Grant/task gate:** PG18 readback found one active grant, still bound to old revision `sha256:09e1d408…`, with `task_id` and `operation_scope` NULL. Kanban search found only unrelated completed task `kanban-7bf4c388beea`; no active EG2 task. The authenticated grant route requires an active admin application session, current-frame proof, and paired task ID plus `EG2_CANONICAL_EMBEDDING_WRITE`. `operator-james` did not map to a `public.users` identity by exact string lookup; do not use that legacy grant as EG2 authority.
- **CURRENTNESS BLOCKER:** with the exact admission receipt explicitly supplied, the current Graphify cohort readback remains `WORKSPACE_REVISION_SOURCE_MISMATCH` (52/52 source-qualified cohort rows mismatch the admitted workspace revision). This is a stale Graphify projection cohort, not a full-corpus EG2 count. The 52 rows were not rewritten and Graphify/projection authority remains disabled.
- **Snapshot caveat:** this ledger update is captured source and therefore makes the just-admitted `5a41707a…` snapshot stale for any subsequent operation requiring current-workspace readback. Resolve the separate current-frame/task authority gates, then capture and preflight the final stable worktree before further source-binding or EG2 writes.

### Source-grant currentness gate separation (2026-11-30)

- **IMPLEMENTED:** `POST /api/admin/atlas/workspace-source-grants` no longer requires the Graphify cohort's `CURRENT_WORKSPACE_FRAME_PROVEN` receipt. It still requires `resolveTrustedWorkspaceAuthorityV1` (operator pin + admitted receipt + fresh matching live byte readback), and the transaction verifies every requested source ref against `atlas_workspace_source_bindings` at that trusted revision. This separates source-grant authority from Graphify projection currentness; it does not authorize projection or embedding writes by itself.
- **FIXTURE_PROVEN:** `npx vitest run src/routes/api/admin/atlas/workspace-source-grants/server.route.test.ts` passed **5/5**. The adversarial missing-binding case returns 409 with `SOURCE_REFS_NOT_BOUND_TO_CURRENT_WORKSPACE_REVISION` and performs no grant insert; successful task/scope fixture issuance works with no Graphify frame receipt.
- **NOT LIVE_PROVEN:** no grant was issued. The current scratch snapshot differs from admitted revision `5a41707a…` only at the OpenSpec task ledger (1 modified source among 33,041), so the trusted resolver must continue to refuse until a final stable snapshot is admitted and pinned. The application admin session and actual Kanban task ID are also still required.
- **Proof boundary:** stale Graphify remains `WORKSPACE_REVISION_SOURCE_MISMATCH` for its 52-row cohort; this gate change does not relabel those rows or enable Graphify projection. No EG2 inference, grant, checkpoint, or vector writes occurred.

### Binding-derived exact-byte sample (read-only, 2026-11-30)

- **CREATED / LIVE READ-ONLY PROVEN:** `scripts/atlas/audit-eg2-binding-derived-provenance-readonly-v1.mjs` checks bounded frozen-manifest IDs inside a PostgreSQL `REPEATABLE READ READ ONLY` transaction. It reuses `verifyEg2BindingDerivedChunkProvenanceV1` and the existing EG2 document encoder, verifies current file SHA-256, unique stored chunk bytes/span/hash and manifest input digest, and emits no source text or vector payloads. It never grants authority.
- **5,000-row sample:** manifest `.tmp/review/eg2-reembed-manifest-20261129T001042415Z/eligible.ndjson`, SHA-256 `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`; checked first 5,000 manifest IDs against binding revision `sha256:5a41707a…`. Exact binding-derived proofs: **1,216/5,000**; refused: **3,784/5,000**; duplicate binding rows: **0**. Refusal reasons overlap; largest counts were `CHUNK_HASH_CONTRACT_UNPINNED` (2,959), `SOURCE_REF_BINDING_MISMATCH` (1,871), and binding/source revision or file mismatches (1,831 each).
- **Report:** `.tmp/review/eg2-binding-derived-provenance-1796008755380.json`, SHA-256 `a63974ab32752e11498a445d0c37312e495ac8a54247d8c6ced0c625caf58698`. This is the first manifest slice, not a random or corpus-wide estimate. Proofs are source-lineage evidence only; they do not establish current admission, row-level GPU provenance, task/grant authority, or permission to embed.
- **No production effects:** database transaction was read-only; no GPU/worker, embedding request, grant, checkpoint change, source-label rewrite, or Qdrant/Valkey/Graphify write occurred. The existing `5a41707a…` admission is stale for the modified worktree. Run the audit against later manifest slices before reporting corpus totals; finish source edits, then capture and admit one final stable snapshot before any write path.

### Legacy exact chunk-hash recipe qualification (2026-11-30)

- **IMPLEMENTED:** `verifyEg2BindingDerivedChunkProvenanceV1` now permits absent legacy hash metadata only when the stored digest recomputes exactly as `UTF8_CHUNK_BYTES_SHA256_V1` or `FULLREPO_PATH_ORDINAL_CONTENT_SHA256_V1` from the exact unique chunk bytes and chunk identity. Partial/contradictory metadata, unknown recipes, mismatched hashes, source refs, bindings, spans, source bytes, and input digests still fail closed. No persisted metadata or historical revision was rewritten.
- **UNIT_PROVEN:** the four EG2 authority/builder/admission/input suites passed **59/59**; `node --check` passed for the changed guard and audit script; `git diff --check` passed with only the existing `tasks.md` LF/CRLF warning.
- **5,000-row recheck:** same first 5,000 IDs of the frozen manifest and same admitted binding revision as the sample above. Exact binding-derived proofs increased from 1,216 to **3,077/5,000**; **1,923** remain refused; duplicate bindings remain **0**. Remaining reason counts overlap: source-ref/binding revision/file mismatch (1,831 each), row source-revision mismatch (793), line-range mismatch (261), chunk text absent (227), and ambiguous chunk text (48). This is an ordered manifest slice, not a random sample or full-corpus rate.
- **Report:** `.tmp/review/eg2-binding-derived-provenance-1796008921272.json`, SHA-256 `0faa4359ccfae7191462985a426849567ee2ccd848f16155206713934a9e1368`.
- **Proof boundary:** exact source/chunk/input lineage remains evidence, not task/grant authority, current workspace admission, GPU provenance, or permission to embed. No production mutation or GPU work occurred; the prior admission is stale for this modified worktree.
- **Second 5,000-row slice:** manifest offset `5,000`, same frozen manifest and binding revision; exact proofs **3,128/5,000**, refused **1,872**, duplicate bindings **0**. Together, the first 10,000 ordered manifest rows yielded **6,205** exact binding-derived proofs; this is still not a representative corpus estimate or an authorized inference cohort. Report `.tmp/review/eg2-binding-derived-provenance-1796009014733.json`, SHA-256 `67c37373ace5edace8808818a9f6a7fcdbdd8a359a552552b869f2503f1fedf2`.

### Fresh workspace readback and incident-label policy hardening (2026-11-29)

- **IMPLEMENTED:** `readLatestLiveReadbackV1` treats the newest saved summary as a locator only. It verifies the sealed `snapshot.json` with the existing snapshot owner, takes a fresh bounded capture of current source membership and bytes, independently validates that capture, and compares its identity to the sealed snapshot. Missing/incomplete newest capture, checksum/readback failure, changed file bytes, or changed membership fails closed; it does not fall back to an older capture. This does not itself admit a workspace or grant write authority.
- **UNIT_PROVEN:** `workspace-admission-panel-v1.spec.ts` exercises a temporary Git workspace: a current sealed capture reads as proven; a same-size source edit after capture and an added source both make the saved capture unproven. The grant route also verifies same-size source edits and deleted bound files are refused before INSERT. Focused runs: workspace panel **11/11**, grant route **9/9**.
- **IMPLEMENTED / UNIT_PROVEN:** `evaluateEg2WriteAuthorityV1` now always refuses a chunk carrying the excluded incident workspace label, even when its source binding, exact file bytes, chunk span/hash, input digest, and binding-derived proof validate. Such proof remains lineage evidence only; no incident-label exception is enabled without a separately approved policy. EG2 authority/builder/admission/input suites: **59/59**.
- **100-row Phase 20 exception (documented, not executed):** the planned canary may emit only bounded run/qualification receipts under a separately approved exact task/cohort. This ledger exception does not authorize source/workspace revision updates, EG2 vector INSERTs, checkpoint advancement, GPU worker startup, or Qdrant projection. Obtain those permissions through their existing gates before any such action.
- **No production effects:** no grant, admission, binding insert, embedding, GPU lease/worker action, checkpoint change, database/Qdrant/Valkey/Graphify write, or source-label rewrite occurred in this pass. Existing admitted workspace state must be recaptured after these source/task-ledger edits before any operation that requires currentness.
- **Remaining policy question:** incident-labelled chunks remain refused. Exact byte lineage alone is insufficient to override the exclusion; a distinct operator-approved eligibility policy would be needed before considering those rows.

- **Detailed review receipt:** .tmp/review/eg2-snapshot-currentness-incident-guard-20261129.json.

<!-- Appended from the 20:07:32 rewrite of this file; the sections above were recovered from Git object 50440154aa29. -->


### EG2 recent admission and binding evidence — reconstructed from reviewed receipts (2026-11-29)

- **ADMITTED / LIVE_PROVEN — source bindings only:** the exact operator-approved workspace revision was `sha256:5a41707a…`, snapshot `sha256:f3798dd7…`; the approved source-binding candidate set `sha256:a401b677…` inserted 20,726 rows. The apply receipt reported insert/readback count 20,726 and zero conflicts; independent readback was recorded at `.tmp/review/eg2-admitted-binding-readback-5a4170-20261130.json`. Do not repeat admission or insertion from this record.
- **Historical authority readback:** the active grant was reported bound to older revision `sha256:09e1d408…`, with `task_id` and `operation_scope` NULL; no active persistent EG2 task was identified. It is not EG2 write authority. Recheck live identity, task and grant state before any new action.
- **READ-ONLY qualification evidence:** binding-derived byte audits on the first 5,000 manifest IDs proved 3,077 exact source/chunk/input identities; offset 5,000 proved 3,128. Combined: 6,205 of the first 10,000 ordered entries, with zero duplicate bindings. These are ordered sample proofs, not a corpus rate or write authorization. Reports: `.tmp/review/eg2-binding-derived-provenance-1796008921272.json` and `.tmp/review/eg2-binding-derived-provenance-1796009014733.json`.
- **Historical reconciliation, not refreshed here:** a manifest crosswalk reported 127,669 source-identity/file-digest and stored-chunk-hash candidates. Disk-byte/span/input verification and current authority are separate requirements; do not count these candidates as admitted embeddings.
- **GPU row provenance:** the prior audit reported 15,304 RTX-labelled PG18 rows, 15,204 accepted aggregate GPU inserts, and zero exact row-to-run links. Aggregate run evidence does not establish individual row origin. Preserve historical vectors and do not promote their GPU provenance by label or count.
- **Currentness correction:** `readLatestLiveReadbackV1` now validates the newest sealed snapshot, captures the current workspace through the existing snapshot owner, validates current bytes, and compares workspace membership/content identity. Missing or incomplete newest captures and any byte or membership drift fail closed without older-snapshot fallback. A same-size edit and added source are covered by a real temporary-Git regression.
- **Latest read-only live check:** the actual resolver returned `UNAVAILABLE: NO_OPERATOR_PIN` before snapshot work. Direct `readLatestLiveReadbackV1` then compared the newest sealed capture with a fresh full-workspace capture and returned `proven=false`, `CURRENT_WORKSPACE_BYTES_OR_MEMBERSHIP_CHANGED`, current capture revision `sha256:4e44aa8dedc2bc1139a56932210427b8690047b20d86b3b716a1db64c94c892e`. Current workspace authority is therefore blocked; the admitted pin is absent and the scratch capture is stale. No pin was set.
- **Currentness diff detail:** sealed/current source counts were 33,041/33,042; 1 source was added, 0 removed, and 7 source byte revisions changed. Added source: `scripts/atlas/audit-eg2-binding-derived-provenance-readonly-v1.mjs`. Changed paths: this `tasks.md`, `scripts/atlas/lib/eg2-write-authority-guard-v1.mjs`, its test, the workspace admission panel and test, and the source-grant route and test. The fresh capture had 0 capture violations and revision `sha256:f70ae62a56b6e00d9635f0ef3fbea3945d9637fed515777e2c9547d5e9bfdf46`; it was not admitted. Receipt: `.tmp/review/eg2-currentness-diff-20261129.json`. Updating this ledger after capture makes that capture stale again; finish all edits before the next admission attempt.
- **Incident-revision exclusion:** exact binding-derived lineage is evidence only. The EG2 write guard now rejects incident-labelled chunk rows even when the lineage proof validates. Keep those rows blocked unless a separate eligibility policy is explicitly approved and implemented.
- **Phase 20 canary scope (documented only):** a future exact 100-row trial may produce bounded qualification/run receipts only under its own approval. This note does not authorize source-revision or embedding writes, checkpoint movement, GPU worker startup, or projection.
- **Focused validation (2026-11-29):** workspace admission panel **11/11**; trusted workspace resolver **8/8**; source-grant route **9/9**; four EG2 authority/builder/admission/input suites **59/59**. `npm run check:fast` exited 0 with 0 errors and 7 warnings in 1 file. `git diff --check` passed; Git emitted line-ending conversion warnings.
- **No live actions in this pass:** no new admission, source-binding insertion, grant, GPU lease/worker, embedding, checkpoint change, database/projection/cache write, or service lifecycle action occurred. Code and task-ledger edits make the previously admitted snapshot stale; finish edits and stabilize the worktree before a fresh capture/admission.
- **Current decision requested:** keep incident-labelled chunks excluded from EG2 canaries/backfills, or prepare a separate explicit policy proposal. No incident exception is active.
- **Detailed review receipt:** `.tmp/review/eg2-snapshot-currentness-incident-guard-20261129.json`.

### Ledger recovery and type-check / coordinate follow-up — 2026-11-29

- **Ledger recovered:** after the operator confirmed other editing sessions were stopped, restored from `.tmp/review/eg2-ledger-recovery-20261129/tasks.merged-candidate-2.md`. The candidate contained every line from the then-live ledger (0 missing) plus 370 additional recovered lines. Restored SHA-256: `341b7c0928dcf85da0c9f32e02bf0ca27a01f160cbfead640b93482261f25099`. Original and recovered candidates remain preserved under `.tmp/review/eg2-ledger-recovery-20261129/`.
- **Script-check import diagnosis:** fresh `check:scripts:stable` started at 794 errors, including 227 module/path/declaration diagnostics. It was checking app source reached through scripts under NodeNext, while its alias map omitted SvelteKit generated declarations and many ESM imports lacked explicit `.js` extensions. No strictness flags were disabled.
- **Import fixes:** applied the compiler-suggested `.js` specifiers to 86 files, then fixed 19 newly exposed imports in 11 more files. Corrected two broken script-relative paths (`phase2b-naive-bayes-classifier.mts` to the root `packages/atlas-duckdb` owner and `prove-queue05-vector-artifact-bridge.mts` to its existing local environment loader). Added the generated SvelteKit ambient declaration files to `tsconfig.scripts.json` and stopped excluding those declarations. Review plans: `.tmp/review/ts-import-extension-fix-plan-20261129.json`, `...-iter2.json`, `...-iter3.json`.
- **Pre-type-declaration script check:** `npm run check:scripts:stable` still exited 2. Parsing `.tmp/review/check-scripts-stable-final-3.log` yielded 580 distinct diagnostic locations (the earlier 522 count was incorrect). Import-related diagnostics had fallen from 227 to 16: 15 missing type declarations for `amqplib`/`jsdom`, and one missing inclusion of the existing `nodejs-whisper` declaration. There were 0 TS2835 extension errors.
- **Application check:** `npm run check` exits 0 with 0 errors and 7 existing CSS warnings in one file.
- **UTF-16/UTF-8 helper comparison:** Parent Atlas package and script LSP helpers agree on shared valid positions for mixed BMP/astral text, adjacent emoji, CRLF and BOM. Added cross-owner Node tests (**4/4**) and corresponding Python AST-router cases; Python helper tests **16/16**, existing JS coordinate suites **14/14**. Helpers remain separate because their APIs/error contracts differ; no 8095 live request was made.
- **Existing 8095 owners:** repository code still has `/classify` and `/domain/candidate/bind` in the v2 FastAPI owner, composed by `miniforge_nlp_sidecar_oak.py`. Route behavior and classifier quality were not live-tested; no new classifier or UTF coordinate owner was created.
- **EG2 diagnostic similarity:** embedded the 580 diagnostics in bounded batches through the existing local `:8094` worker. Health identified `onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx` with `CPUExecutionProvider`; this worker version does not emit provider identity in each embed response. The analysis produced 217 exact diagnostic families and nearest-family cosine comparisons. It is an experimental CPU-only triage report, not a production codebase index or relevance evaluation.
- **EG2 boundary:** the earlier 851-error CPU-Q8 vector experiment and this diagnostic similarity pass are temporary analyses only. This pass created no production semantic index, RTX embeddings, database/Qdrant/cache writes, GPU lease, worker start, or service action.
- **Receipts:** `.tmp/review/check-scripts-stable-final-3.log`, `.tmp/review/svelte-check-final-2.log`, `.tmp/review/parent-atlas-eg2-typecheck-utf16-20261129.json`, and `.tmp/review/eg2-ts-diagnostic-similarity-readonly-20261129.json`.
- **Typed import closure:** added maintained dev typings `@types/amqplib@0.10.8` and `@types/jsdom@30.0.0`, included the existing `src/types/**/*.d.ts` declarations in `tsconfig.scripts.json`, and removed the `amqplib`-as-`unknown` shim from `src/types/global-shims.d.ts`. There are 0 TS2307, TS7016, or TS2835 diagnostics. `npm run check` passes with 0 errors and 7 existing CSS warnings.
- **Phase B RabbitMQ consumers:** updated the three existing Phase B consumers to use `ChannelModel` for `amqplib.connect()`, hold non-null channel handles after initialization, and keep the batch message list visible to the SIGINT shutdown handler. The full strict script check now has 0 diagnostics in those three consumers; their consumers were not started and no queue messages were read or written.
- **Pre-schema-export strict script check:** `npm run check:scripts:stable` had 557 diagnostic locations after the Phase B fixes. No catch-all declarations or strictness relaxations were introduced. Log: `.tmp/review/check-scripts-stable-after-phaseb-fix-20261129.log`.
- **Named import follow-up:** exported the existing `analysisPassResults` schema from the central PostgreSQL schema module; exported the existing `SymbolResolutionV1` type from the Parent Atlas package barrel and rebuilt its `dist` with direct `tsc -p`; corrected the `atlasPackets.packet_key` caller to use the schema’s `packetKey` property. These changes reduced the strict scripts check to **554** diagnostic locations. The normal application check passes with **0 errors, 7 CSS warnings**.
- **Remaining stale API references:** the four TS2305 diagnostics are for `atlasSummaryLayers`, `verifyIdentityStability`, `atlasRepresentations`, and `atlasRepresentationProviders`. The available `atlas_summary_layers` Drizzle config conflicts with the caller’s expected `layer_id` fields; the current identity verifier has a different return contract; the representation service has no typed table owner. No compatibility aliases or guessed table definitions were added. Latest log: `.tmp/review/check-scripts-stable-after-named-exports-20261129.log`; updated receipt: `.tmp/review/parent-atlas-eg2-typecheck-utf16-20261129.json`.
- **Structural materializer type repair:** removed its duplicate `include_prefix` report key, changed the symbol readback call to the repository’s existing `readbackReceipt` contract with registry/source revisions, and aligned frontend `@types/pg` to `8.20.0` to match the Parent Atlas package. The strict script check now reports **550** locations and **0** diagnostics in the structural materializer. The SvelteKit check still passes with **0 errors and 7 CSS warnings**. Latest logs: `.tmp/review/check-scripts-stable-after-structural-fixes-20261129.log` and `.tmp/review/svelte-check-after-pg-types-20261129.log`.

### EG2 apply cohort bound — 2026-11-29

- **WIRED / UNIT_PROVEN:** the existing EG2 builder now refuses `--apply` unless the supplied digest-verified manifest has exactly 100 entries, `--limit=100` is explicit, and the checkpoint is `.tmp/review/eg2-checkpoints/eg2-trt-rtx-canary-authorized.json`. The fixed checkpoint remains bound to manifest, representation, and model identity; larger applies require a separately reviewed code change and approval. The 100-row candidate itself still needs refresh against an admitted snapshot and exact authorization.
- **Validation:** `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/lib/eg2-write-authority-guard-v1.test.mjs scripts/atlas/lib/admission-write-guard-v1.test.mjs scripts/atlas/lib/embedding-input-guard-v1.test.mjs` -> **60 passed, 0 failed, 0 skipped**. The new adversarial helper probe with `limit=5000` returned `REFUSED: EG2_APPLY_LIMIT_MUST_BE_100`. esbuild transformed `build-eg2-index-batch-v1.mts` successfully; focused `git diff --check` passed.
- **Scope boundary:** the probe tested the pure preflight helper, not a live `--apply` invocation. No indexing, database writes, embedding requests, worker start, checkpoint advance, or projection was attempted. This is not CLI end-to-end proof or an admitted canary.
- **Still blocked:** current-workspace frame receipt is `STALE_WORKSPACE_PROJECTION` with 0 current matches; `ATLAS_ADMITTED_WORKSPACE_REVISION` is unset; the active operator grant remains tied to `09e1d408…`, has null task/scope and a wildcard source ref; no `:18094` worker is listening. The guard/preflight incident-revision discrepancy remains unresolved.
- **Evidence:** `.tmp/review/eg2-apply-cap-guard-v1.json`; worktree base `05f7d2cacc7fdeb71b0da6704053508110875911` with uncommitted changes. The workspace snapshot must be recaptured and independently admitted only after implementation edits are stable.

### Agentic dense search live gate readback — 2026-11-29

- **LIVE READ-ONLY PROVEN:** Qdrant counts: `codebase_chunks_768` 328,468; `codebase_chunks_768_v2` 52,816; `codebase_chunks_768_turbo16` 76,000; `codebase_chunks_768_turbo8` 5,000; historical `codebase_chunks_eg2_768_q8` 1,271. The expected EG2 targets `codebase_chunks_768_eg2` and `atlas_codebase_eg2_mrl_v1` are absent. Do not redirect to historical Q8 or older-model collections as an EG2 fallback.
- **LIVE REQUEST DIAGNOSTIC:** one read-only `POST :8100/search/codebase` explicitly requested `embeddinggemma2-trt-rtx-code-retrieval-doc-v1`, but the deployed service returned `semantic_768` and `codebase_chunks_768`. Its stage trace reported RRF enabled, while the inspected current source sets Go Retrieval RRF false. The live binary is therefore unverified and appears out of sync with the current source contract; no deployment was attempted.
- **SERVICE READBACK:** `:8094` is healthy and identifies EmbeddingGemma 2 Q8 on `CPUExecutionProvider`; `:8095` and `:8100` returned health. `:18094`, `:8090`, and `:5173` were unavailable at this readback. No GPU inference or lifecycle action was attempted.
- **AUTHORITY:** live Atlas context lookup was `UNADMITTED_RETRIEVAL_CANDIDATES`, `MISSING_SOURCE_REVISION`, and `proofUsable=false` (`NON_CANONICAL`, `MISSING_WORKSPACE_REVISION`). It is diagnostic only.
- **STATUS:** dense-search owners exist in source, but an EG2 live query path and qualified EG2 projection are not proven. Zero embedding, database, Qdrant, Valkey, queue, GPU, checkpoint, or service writes/actions occurred. Full machine-readable receipt: `.tmp/review/agentic-dense-search-live-audit-20261129.json`.
- **NEXT:** verify/build identity for Go Retrieval and align the query representation with a reconciled EG2 projection; then run a bounded read-only EG2 search and prove the returned candidate identity through PostgreSQL and SearchRuntime/ACE. Keep source admission and task-scoped write authority separate from retrieval testing.
- **Source contract test:** `go test ./... -run 'TestResolveRepresentationEG2|TestEmbedEG2' -count=1` in `services/go-retrieval-service` passed. This proves the inspected source has EG2 representation resolution and worker-identity guards; it does not identify the running binary or override the live request mismatch.

### Operator decisions and agentic dense search plan (appended 2026-11-29 by Claude Code; Codex still editing)

**Operator statements in the Claude Code chat**
- Incident-label rule: answered "yes" to "exclude both". Exclude chunk labels `sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc` and `sha256:c63620c45fca8a3f2b3f17a45876925b7c978d4330bff273821de0d51d29a55c`, no exception for lineage proof. This supersedes the "unresolved" and "decision requested" notes above. Policy only. Status: not implemented in the guard (no e24bb971 mention at append time).
- Receipt-only Phase 20 exception, one 100-chunk EG2 trial only: source versions only in new receipts for vectors actually inserted; source files match the approved snapshot; no chunk updates, old-vector backfill or past-run proof; larger batches need new approval. Does not authorize the run.
- "i approved 3ca2" covered that admission only; it is stale.
- Asked whether agentic dense search can be done and to update this file. No approval for DB writes, services, grants, admission or indexing.

**EG2 open items**
- [ ] EG2-X1 One shared exclusion owner for guard, preflight audit and lineage audit; tests with both real labels. Of 186,224 frozen-list rows without an RTX vector, 147,604 carry e24bb971 and 38,620 have no label (read-only, 2026-11-29). A missing label is not eligibility.
- [ ] EG2-X2 Writes accept only the exact approved 100-entry list SHA-256 (100 entries, `--limit=100` and dedicated checkpoint reported implemented above; helper and guard tests 47/47 rerun by Claude Code).
- [ ] EG2-X3 `.tmp/review/eg2-canary-v2-3ca2/canary-100-v2.ndjson` is unusable (all 100 rows e24bb971). Its 100/100 result tested lineage only, not the write guard.
- [ ] EG2-X4 Time the live workspace check on stable files (256.9 s measured while files were changing).

**Agentic dense search (EG1 first; EG2 stays separate: no shared scores or indexes)**
- Measured read-only: `content_embedding_768` on 274,428 of 274,465 chunks; `idx_codebase_chunk_content_embedding_768_hnsw` and `idx_codebase_chunk_bm25_search` valid; Qdrant points 768=328,468, 768_v2=52,816, 768_turbo16=76,000 (point counts are not coverage). Ports 8788, 8100, 8791, 8095 answered health checks only. Labels: 271,774 `embeddinggemma:latest`, 2,654 `...:eg-task-prefix-v1`; actual recipes not verified.
- [ ] DS-01 Trace the current path. PARTIAL (code reading, nothing executed): `atlas.packet_dense_search` CODE scope = PostgreSQL `atlas_packets` prefilter (needs feature_id, source_ref, concept_id or tags) then Qdrant `/points/query` on a caller-chosen `codebase_chunks_768` or `_v2`, vector name `content`, joined back by packet_key; query text is embedded with `embedQueryForLane(...,'dense_768')`. DOCS scope searches PostgreSQL document chunks. `searchCodebaseChunksPgvectorV1` (`retrieval/pgvector-semantic-search-v1.ts`) queries `content_embedding_768`; a filename grep found no non-test importer. Open: other pgvector paths (`codebase-context.ts`, `unified-orchestrator.ts`), live execution, side-effect writes.
- [ ] DS-02 Give the agent PostgreSQL pgvector search through the existing owner and tool (canonical per project rule); return file, span and revisions; mark unverifiable sources. No second retrieval owner or fusion vote without an ownership decision.
- [ ] DS-03 Verify query/corpus prompt recipes match per stratum.
- [ ] DS-04 Combine with keyword search; test split-name search on held-out natural-language queries.
- [ ] DS-05 Bounded agent loop: search, open source, refine, stop (iteration, result, byte and time limits).
- [ ] DS-06 Evaluate on reviewed queries: source recall, latency, failures, exact-search comparison.
- [ ] DS-07 Choose the source and documentation folders that must be covered and report gaps (disk has 1,414,964 files; do not index them all).
- [ ] DS-08 Compare EG2 with EG1 only after EG2 gates pass; switch only if better.

Report and prompts: `.tmp/review/eg2-report-20261129/EG2-HANDOFF-REPORT.md` (its "no hard cap" line predates the cap).

### EG2 response identity guard and canonical-path review — 2026-11-29

- **CREATED / UNIT_PROVEN:** the existing Go Retrieval HTTP client can send an explicit EG2 `representation_id`, retain `representation_used` in its result, and reject responses that omit or change the requested EG2 representation. The loopback transport test covers exact-match acceptance and legacy-lane mismatch refusal. This is a client contract only; it is not connected to the active MCP `search.hybrid` tool.
- **CANONICAL-PATH REVIEW:** `SearchRuntime.search` already has an explicit EG2 branch. It requires a verified actor grant, task ID, workspace/source revisions, model identity pins, and a registered EG2 MRL projection; it disables the legacy embedder and selects the Go dense lane only when the projection binding is available. The standalone TRACE MCP `search.hybrid` lacks that authority/context and currently uses the older `/api/embed` plus Qdrant path. A direct MCP-to-Go shortcut would bypass SearchRuntime/ACE and was rejected; no such caller wiring is retained.
- **VALIDATION:** `npx vitest run src/lib/server/grpc/retrieval-client.transport.spec.ts` -> **3 passed, 0 failed** after reverting the unsafe direct-MCP shortcut. The earlier Go source contract test also passed; neither test identifies the deployed binary.
- **BLOCKED:** the live `:8100` probe returned `semantic_768` for an explicit EG2 request and the EG2 Qdrant targets are absent. The active workspace/task grant and source revision bindings required by SearchRuntime remain unproven. No deployment, GPU inference, datastore write, or projection was attempted.
- **CHANGED FILES:** `sveltekit-frontend/src/lib/server/grpc/retrieval-client.ts`, `sveltekit-frontend/src/lib/server/grpc/retrieval-client.transport.spec.ts`, this ledger, and `.tmp/review/agentic-dense-search-live-audit-20261129.json`.
- **SearchRuntime evidence:** focused `npx vitest run src/lib/server/retrieval/search-runtime.spec.ts -t 'receipt adapter and binds its diagnostics|enforces validated actor-grant scope'` -> **2 passed, 27 skipped**. This validates the existing EG2 grant/projection-binding contract in fixtures only; it does not supply a live authenticated grant or projection.

### Dense search step 1 findings and corpus gap report (appended 2026-11-29 about 23:55 by Claude Code; read-only)

**Step 1 additions (DS-01 stays PARTIAL)**
- Four direct SQL queries in `BEGIN READ ONLY`, `hnsw.ef_search=100`, query text embedded raw with Ollama `embeddinggemma:latest`: all used `idx_codebase_chunk_content_embedding_768_hnsw`; 351-791 ms after embedding. App path bypassed. Not a relevance or latency measurement. Script: `.tmp/review/dense-search-step1/pgvector_smoke.py`.
- Expected paths: UTF-16 helper query hit at rank 4. For the other three, no chunk path matched `workspace-source-grants`, `eg2-write-authority` or `packet-dense`, although matching files exist on disk. Those misses are indexing gaps, not ranking results. `max(updated_at)` is 2026-11-02 (row timestamp only).
- PostgreSQL vector queries also exist in `retrieval/unified-orchestrator.ts` (3 module importers) and `features/rag/codebase-context.ts::searchCodebasePgVector` (7 module importers; module also has log calls). Called functions and side effects not traced.

**Gap report** (`.tmp/review/dense-search-gap-20261129/`: `gap_report.py`, `gap-summary.json` SHA-256 `b6de07750314eca8afd8dd1865da9fde08b528c9b1c0de2ac5a0baa5e5b1ba9a`, `gap-files.csv`, `indexed-paths-not-on-disk.txt`)
- Scope (first pass, not operator-approved): code and Markdown under the main source, script, package, Python, service, native, test, migration, docs and OpenSpec folders; excludes installed packages, build output, reports, archives, JSON/YAML, git-ignored files and nested repositories. Snapshot of a moving worktree.

| In scope: 26,718 files | Code (19,683) | Markdown (7,035) | Total |
|---|---|---|---|
| Disk hash equals a stored file hash | 10,433 | 5,239 | 15,672 |
| Not indexed (no path match) | 6,749 | 1,744 | 8,493 |
| Changed or transformed (some stored chunk text not found) | 2,357 | 35 | 2,392 |
| Hash differs or absent, all stored chunks found | 144 | 17 | 161 |

- 2 of the hash matches also carry other stored hashes (older rows). In-scope indexed files with a row missing a 768 vector: 0. Index paths with no file on disk: 384 (369 under scope rules). 2,811 disk files map to more than one index path (path aliases; possible duplicate results; not analysed further).
- Text check calibration: of 15,670 single-hash matches, all stored chunks were found in 14,977 (95.6%); the rest show the text check can flag unchanged files. "Changed or transformed" is therefore not a proven change count. "Not indexed" may include files the indexer skips on purpose (not checked).
- [ ] DS-07a Operator confirms scope folders, file types, and nested-repository handling.
- [ ] DS-07b Explain the not-indexed set (indexer exclusions vs missing) and the 2,811 aliases.
- [ ] DS-07c Classify the 2,392 changed-or-transformed files.
- [ ] DS-07d Draft a refresh plan with counts. Refresh is a database write: separate approval; the Phase 20 `source_revision` restriction applies; the 100-chunk exception does not cover it.

### Dense retrieval live recheck — 2026-11-29

- **LIVE READ-ONLY:** `GET http://127.0.0.1:8100/health` returned `READY_FULL`; Postgres, Qdrant, embedding service, and Redis dependency checks were connected.
- **LIVE READ-ONLY:** Qdrant still reports `codebase_chunks_768` 328,468 points, `codebase_chunks_768_turbo16` 76,000, `codebase_chunks_768_turbo8` 5,000, and historical `codebase_chunks_eg2_768_q8` 1,271. The intended EG2 code collections `codebase_chunks_768_eg2` and `atlas_codebase_eg2_mrl_v1` are absent.
- **LIVE READ-ONLY:** `POST /search/codebase` with explicit `representation_id=embeddinggemma2-trt-rtx-code-retrieval-doc-v1` returned `representation_used=semantic_768` and trace collection `codebase_chunks_768` (`rrf_used=true`, `qdrant_bm25_branch_active=false`). This is a live representation mismatch; the client-side guard correctly rejects it. The response had no explicit fallback reason, so absence of that field is not evidence of an EG2 search.
- **AUTHORITY GAP:** The authenticated HyperRAG route resolves a workspace source grant but does not bind an EG2 task, source revision, model pins, or EG2 MRL projection. The grant provider also reads only workspace/source authority, not the task and `operation_scope` columns. Do not expose client-selected task/grant fields as authorization, and do not route MCP directly to Go or Qdrant around SearchRuntime and ACE.
- **STATUS:** EG2 dense retrieval remains `BLOCKED` pending a server-owned task-scoped retrieval authorization/context resolver, an admitted EG2 projection binding, and a live Go binary that honors and reports the exact requested representation. No service, GPU, database, Qdrant, or Valkey writes/actions were performed.

### EG2 authenticated search request boundary — 2026-11-30

- **IMPLEMENTED / FIXTURE_PROVEN:** `/api/retrieval/search-unified` now validates an optional requested representation. An explicit EG2 request is refused before workflow execution unless server-local `eg2RetrievalContext` supplies a task, matching representation/workspace pins, and an actor grant matching the authenticated user. A body-supplied task ID is never used. When that server context is present, the route passes it to `runSemanticSearchWorkflow`; the workflow rejects an EG2 request without an exactly matching server retrieval scope. This is fail-closed request plumbing, not an authority producer.
- **VALIDATION:** `npx vitest run src/routes/api/retrieval/search-unified/server.route.spec.ts src/lib/server/retrieval/semantic-search-workflow.spec.ts` -> **11 passed, 0 failed**. `git diff --check` passed. The broad Svelte/TypeScript checks did not yield a captured completion result and are not claimed as passing.
- **NOT LIVE WIRED:** no current hook or route producer populates `locals.eg2RetrievalContext`; MCP `search.hybrid` still uses its separate legacy path. The live Go endpoint still returned `semantic_768`, and no EG2 projection binding/collection was found. Do not call this end-to-end EG2 search.
- **NEXT:** implement the server-owned context resolver from a current authenticated principal, real task, task-scoped permission and current source/model/projection receipts; then wire the existing MCP caller through the authenticated workflow and ACE ContextManifest. Recheck deployed Go identity and exact representation before any live EG2 retrieval claim.

### MCP to canonical ACE path trace — 2026-11-30

- **CODE-READ PROVEN:** TRACE `search.hybrid` still performs its own PostgreSQL FTS + `getOrComputeEmbedding(..., 'unprompted_legacy')` + Qdrant merge and returns raw ranked hits. It is not the EG2/SearchRuntime path.
- **ACE GATE:** `buildLiveAtlasContext` calls that same hybrid tool, then emits `proofUsable=false`, `canonicalAuthority=false`, and an empty `promptPacket` for live unadmitted candidates. The workflow's `contextManifestShadow` also explicitly has `canonicalAuthority=false`; `searchResultToHyperRagResult` is only a compatibility hit adapter. These are not canonical LLM context injection.
- **EXISTING OWNER:** `createAtlasSearchAdapter.searchWithAceManifest` composes SearchRuntime with the existing QAS/ContextManifest admission helpers when revision-qualified feature sources are supplied, but marks its output read-only/non-canonical and is not called by the active semantic workflow or MCP tool. Do not make the shadow or compatibility packet an LLM input.
- **BLOCKED:** an EG2 MCP route cannot be enabled safely until the trusted EG2 retrieval context and projection exist and the existing canonical ACE packet/injection owner can consume the admitted manifest. No MCP source changes or cache writes were made in this pass.

### Status roll-up and next order — 2026-11-30 about 00:40 (Claude Code; append-only)

**Checked by Claude Code now (read-only):** `semantic_768_eg2_trt_rtx_v1` rows 15,304. Text search: the write guard names `c63620c4` only; the lineage audit names neither revision; the preflight audit names `e24bb971`; the batch helper names neither. Behaviour not re-tested.

**Reported by Codex in the three sections above, not re-verified:** an explicit EG2 request to `:8100` returned `representation_used=semantic_768` from `codebase_chunks_768`; the search-unified route now refuses EG2 without server-owned context (11 tests), with no producer of that context; TRACE `search.hybrid` runs its own PostgreSQL FTS + Qdrant merge with an `unprompted_legacy` query embedding and returns raw hits; EG2 collections `codebase_chunks_768_eg2` and `atlas_codebase_eg2_mrl_v1` are absent.

**Bearing on DS tasks (all remain open)**
- DS-01: two agent search paths are now described by code reading: `atlas.packet_dense_search` (PostgreSQL prefilter, then Qdrant) and `search.hybrid` (reported above). Confirm which one agents call; no end-to-end agent test yet.
- DS-02: must not add a third path. Pick the owner among SearchRuntime / `unified-orchestrator.ts` / existing MCP tools first.
- DS-03: `search.hybrid` query recipe (`unprompted_legacy`) must be compared with the stored corpus recipes.
- DS-07a-d: open. `scripts/atlas/lib/whole-codebase-source-exclusions.mjs` exists; not reviewed. Check it for DS-07b before writing any new exclusion rules.

**Order**
1. [ ] One editing agent; finish current edits.
2. [ ] DS-07a scope, DS-07b/c classify the 8,493 not-indexed and 2,392 changed-or-transformed files and the 2,811 aliases (read-only).
3. [ ] DS-01 and DS-03 on the agent's real call path (read-only; check log and cache writes before executing).
4. [ ] DS-02 owner decision, then DS-04 to DS-06.
5. [ ] DS-07d refresh plan; refresh only with separate approval under the Phase 20 restriction.
6. [ ] EG2 lane, separate: EG2-X1 exclude both revisions (still not implemented), EG2-X2 approved-list hash, EG2-X3 new 100-list, EG2-X4 live-check timing, then snapshot, approval, bindings, pin, grant, GPU, canary.

**Not authorized by this entry:** database, Qdrant or Valkey writes, index refresh, admission, grants, service or GPU actions, EG2 apply.

### Gap classification and indexer preview — 2026-11-30 about 00:50 (Claude Code; read-only, append-only)

**Classification of the 8,493 not-indexed files** (indexer roots, extensions, skip rules, 5 MB, empty; `not-indexed-reasons.csv`): outside default roots 893; skip rule 594; extension 350; empty 19; allowed but first added to Git after 2026-10-20 or untracked 2,791; allowed, older or age unknown 3,846. `whole-codebase-source-exclusions.mjs`: no import by `index-full-repo-for-search.mjs` found. Of 2,392 changed-or-transformed, 1,075 have a Git change since 2026-10-21 or were uncommitted; 1,317 unexplained. Indexer caps files at 50 chunks.
**Aliases:** 2,819 files are indexed under short and full paths; all 35,301 short-path rows on them are `card` rows; 340 have text identical to a full-path row (corrected query; an earlier 0 came from a prefix bug). Do not delete as duplicates.

**Indexer preview** (`node scripts/atlas/index-full-repo-for-search.mjs --verbose --no-redis`, no `--apply`; `PGOPTIONS` read-only, a probe session reported read-only on; exit 0, 91.5 s, 0 errors; log `.tmp/review/dense-search-gap-20261129/index-preview.log` SHA-256 `a5fb6e151a69d74368a3c389d38f1ab5caab663b4c926049a20f5966a6664a12`): 25,809 files processed, 228,656 chunks would be indexed, 0 files skipped as already indexed, 8 oversized skipped.

| First failing reuse reason | Chunks |
|---|---|
| STORED_ROW_MISSING | 70,490 |
| PROJECTION_ID_MISLABELED_AS_PACKET_KEY | 119,302 |
| CHUNK_CONTENT_HASH_MISMATCH | 33,402 |
| SOURCE_FILE_HASH_MISMATCH | 3,981 |
| SOURCE_REVISION_MISMATCH | 1,466 |
| SOURCE_SPAN_METADATA_MISMATCH | 15 |

- 158,166 chunks are not missing rows. The preview selects 15,615 of 15,670 single-hash-match files (113,359 chunks).
- Selected: all 2,791 newer and 3,788 of 3,846 older not-indexed files, 63,652 chunks. Why they were missed earlier is not established.
- Code reading: apply upserts Qdrant and PostgreSQL (`ON CONFLICT (qdrant_id) DO UPDATE`) including `source_revision`. Possible effect on EG2 vectors' content-hash checks is an inference, not tested.
- [ ] DS-07e **Do not run a full `--apply`.**
- [ ] DS-07f Design a missing-files-only refresh; prove per chunk it cannot update an existing row; resolve the Phase 20 `source_revision` restriction; separate approval.
- [ ] DS-07g Handle the packet-key mislabel (119,302 first-reason chunks) as a separate reviewed task.
- [ ] GIT-01 Review commit `05f155985be` (2026-11-30 00:07, operator's Git identity, not made by Claude Code; 154 files, +310,619 lines, mostly two generated reports; 332-line message not inspected; local remote-tracking ref at same commit). Narrow secret patterns found no match in added lines; message not scanned.

**Not authorized by this entry:** index refresh, database, Qdrant or Valkey writes, history rewrite or force-push, grants, services, GPU, EG2 apply.

### Next steps — 2026-11-30 about 01:00 (Claude Code; append-only; supersedes the order in the earlier roll-up)

**Hold**
- [ ] NS-00 No indexing or index refresh until the operator releases a separate pre-indexing review (kept outside the repository).

**Missing-files-only refresh (designed, not built, not run)**
- Design, candidate list and read-only checks are under `.tmp/review/missing-files-refresh-design/` (`DESIGN.md`). Of 6,579 candidates, 6,578 files (63,651 preview chunks) had no PostgreSQL path, ID or short-alias match and no `codebase_chunks_768` point at any of 50 candidate IDs each; 1 file excluded. Other Qdrant collections not checked. Provisional 100-file list `pilot-100-files.csv`, SHA-256 `6cf84052dcdb5c116540b7498f86666516bc7046432d69618dc4cd3ea8df91e0` (762 preview chunks; must be rechecked).
- The current indexer is not insert-only (`ON CONFLICT DO UPDATE`, Qdrant written first) and sets `source_revision` on new rows.
- [ ] NS-01 Operator decides: Phase 20 exception for new-row `source_revision` in a 100-file trial (separate from the EG2 exception; NOT yet approved), whether to include Qdrant, and trial size.
- [ ] NS-02 One editing agent: insert-only mode bound to a list hash; per-file collision and file-hash checks; PostgreSQL first with `DO NOTHING` and exact inserted count; Qdrant after commit; receipt; tests proving existing rows are unchanged. No other indexer during a run.
- [ ] NS-03 Rerun collision checks and the file screen, then a no-write run; separate approval for the trial; readback and search test before any larger batch.

**Dense search**
- [ ] NS-04 Confirm search scope (DS-07a); explain the 3,846 older not-indexed and 1,317 unexplained changed files.
- [ ] NS-05 Confirm which search path agents call (DS-01), check query/corpus recipe match (DS-03), then choose one owner (DS-02) before DS-04 to DS-06.
- [ ] NS-06 Plan the packet-key mislabel repair separately (DS-07g). Never run a full `--apply` (DS-07e).

**EG2 (separate lane; no `--apply` until all pass)**
- [ ] NS-07 Exclude both chunk labels in guard and audits with tests (EG2-X1).
- [ ] NS-08 Bind writes to the approved 100-entry list hash (EG2-X2); build and check a new list (EG2-X3).
- [ ] NS-09 Time the live workspace check on stable files (EG2-X4); review the `@ts-expect-error` import.
- [ ] NS-10 Finish edits, rerun tests and `npm run check`, capture and preflight once; operator approves that revision; then bindings, pin, task-scoped grant, GPU checks, no-write run, canary, each with its own approval.

**Repository**
- [ ] NS-11 Review commit `05f155985be` (GIT-01) and any uncommitted ledger text before merging or committing.

**Not authorized by this entry:** database, Qdrant or Valkey writes, indexing, admission, grants, service, GPU or repository actions.

### EG2 diagnostic similarity → source-bound preparation follow-up (2026-11-30)

- **Prior work correction:** an EG2 diagnostic-similarity experiment already exists at `.tmp/review/eg2-ts-diagnostic-similarity-readonly-20261129.json` (SHA-256 `5A084C0467D641F1F08C82686913E575022D9297F6CB4B7A39385BB7947FC007`). It embedded 580 diagnostic occurrences into 217 exact families using `onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx`; worker health identified `CPUExecutionProvider`, while individual responses omitted provider identity. This remains `EXPERIMENTAL_CPU_ONLY_NO_PRODUCTION_INDEX`; do not repeat that embedding pass as if no EG2 diagnostic vectors had been generated.
- **CREATED / UNIT_PROVEN:** `sveltekit-frontend/src/lib/server/pipeline/eg2-diagnostic-preparation-v1.ts` prepares a deterministic document from exact source bytes and a byte span. It uses the shared EG2 document recipe and local tokenizer, validates whole-source SHA-256 and UTF-8 span boundaries, binds family and occurrence digests, and enforces a 512-token limit. Preparation is explicitly `PREPARED_NOT_ADMITTED`: canonical authority, source binding, task authority, model artifact execution, and index eligibility are false/unverified. The task ID is metadata, not permission.
- **REUSED / LIGHTWEIGHT CONTRACT:** moved the existing text document/query recipes into `sveltekit-frontend/src/lib/server/evidence/embeddinggemma2-text-recipe-v1.ts`; the multimodal ONNX adapter re-exports the same symbols, preserving callers while allowing preparation to import the recipe without initializing ONNX, image, or audio runtime dependencies.
- **TESTED:** focused preparation and tokenizer tests: **10 passed, 0 failed**. Existing EG2 ONNX single-load and adapter tests: **11 passed, 0 failed**, CPU provider; text, image, audio, and concurrent one-time runtime loading cases. `npm run check`: **0 errors, 7 existing CSS warnings in one file**. The script type-check was not rerun; the latest earlier audit recorded 550 diagnostics, including four TS2305 missing-export diagnostics.
- **NOT WIRED / NOT ADMITTED:** no compiler-diagnostic parser-to-preparation caller, diagnostic SearchRuntime lane, or ACE ContextManifest route was added. No source-binding or task-grant authorization was inferred. No database, Qdrant, Valkey, queue, GPU, checkpoint, or production index writes occurred; no GPU lease or service lifecycle action occurred.
- **NEXT:** bind new diagnostics to exact source snapshot/log receipts, then route only admitted candidates through existing SearchRuntime and canonical ACE. Keep diagnostic vectors in a separate representation and establish row/run provenance before requesting any durable write approval. The legacy `error-brain` Qdrant writer is not an EG2 destination.
- **Receipt:** `.tmp/review/eg2-diagnostic-preparation-v1-20261130.json` (SHA-256 `B11AF90C4699E847B597C5DD1A36D349BBC1C8271774405129A02D8648B7A329`) records prior CPU-only similarity evidence, current implementation state, test outcomes, zero-write boundaries, and remaining gates.

### Diagnostic SearchRuntime → ACE connection audit (2026-11-30)

- **BLOCKED / FAIL-CLOSED:** the live `atlas-tools.build_agentic_rag_context` probe returned 7 candidates but `proofUsable=false`, `admissionStatus=UNADMITTED_RETRIEVAL_CANDIDATES`, and rejection reasons `NON_CANONICAL`, `MISSING_WORKSPACE_REVISION`, `MISSING_SOURCE_REVISION`, `NO_CANONICAL_PACKET`. It is discovery only; no hit was routed to a model or ACE.
- **Existing owner finding:** `error_logs` has diagnostic text/path/line and optional packet/source refs, but its Drizzle owner has no source/workspace revision, task authority, EG2 representation, or row-level vector provenance. The only located provenance DDL (`drizzle/manual/20261013_error_logs_diagnostic_provenance_DRAFT.sql`) is explicitly draft/not applied. `pipeline/error-embedding-pipeline.ts` targets generic `error_embeddings` with the legacy embedding client, so it is not an EG2 store. Existing SearchRuntime requires canonical packet/source identity; existing ACE manifest construction consumes an already-assembled ACEContext. The diagnostic `analyze-this` bridge remains noncanonical and does not establish admitted retrieval.
- **Decision:** do not add an EG2 Retriever/ACE shortcut or reuse legacy rows. There is no admitted canonical diagnostic source to query yet. The safe implementation order is canonical diagnostic owner and source/task/model lineage first; then read-only SearchRuntime adapter; then canonical ACE ContextManifest mapping.
- **Adversarial probe:** live candidates with missing provenance remained unusable, as required. Result scope is `PARTIAL` for the blocked live retrieval probe, not proof of a connected diagnostic path.
- **No side effects:** zero PG/Qdrant/Valkey/queue writes, grants, migrations, GPU runs, or model calls.
- **Receipt:** `.tmp/review/eg2-diagnostic-retrieval-wiring-audit-20261130.json` (SHA-256 `D6EF8FFD85F7F13F981E8D221124FB42016929CF50B1188773DB6C0A9B0117AF`) records current HEAD, probe output, owner findings, status, and blockers. No application code was added for this stage because doing so would bypass the missing canonical data/authority owner.

### Live error-log owner reconciliation (2026-11-30; supersedes the schema-only finding above)

- **OWNER PRESENT:** a read-only PG18 inspection found `public.error_logs` is already the canonical diagnostic/event row owner and already has 31 live columns, including `diagnostic_run_id`, log SHA/line, code/fingerprint, generated `message_tsv`, `source_revision`, `message_embedding vector(768)`, model label, and embedding timestamp. Its cosine HNSW index is present. The earlier statement that this table lacked source revision/vector columns was based on the stale Drizzle declaration and is superseded.
- **LIVE PROVEN / NOT QUALIFIED:** the table has **1,783 rows**; **361** have diagnostic run/log/code/fingerprint fields, 294 have `source_ref`, 69 have `workspace_id`, **0** have `source_revision`, **0** have `message_embedding`, and **0** have a model label. `workspace_revision` and `task_id` columns are absent. Legacy `raw_error_embeddings`, `ace_error_embeddings`, and Phase 89 embedding tables are empty; `error_fingerprints` and `error_cluster_groups` each have 3 rows but no foreign keys to the inspected error tables.
- **MIGRATION CORRECTION:** the DRAFT-named `20261013_error_logs_diagnostic_provenance_DRAFT.sql` is listed as `applied` in `sveltekit-frontend/drizzle/sidecar-migrations.json`; live PG confirms its provenance columns, generated search vector, and indexes. Do not replay it. Its historical registry validation saying 19 columns predates the current 31-column table.
- **CODE CHANGE / TESTED:** synchronized `sveltekit-frontend/src/lib/server/db/schema-postgres.ts` to the 31 live columns and the representable indexes only; no DDL was applied. Drizzle introspection reported 31 columns and all 12 diagnostic/vector fields present. `npm run check` -> **0 errors, 7 existing CSS warnings**. `git diff --check` passed for the touched files (only existing line-ending warnings).
- **STILL BLOCKED:** despite an existing canonical owner and vector column, there are no EG2 vectors to search and no source revisions on current rows. The missing workspace/task dimensions and row-to-run proof must come from the existing source-binding and execution-receipt owners or a narrowly reviewed additive schema change. No task grant, source binding, vector, retrieval candidate, or ACE packet was created.
- **Receipt:** `.tmp/review/eg2-diagnostic-owner-readback-20261130.json` (SHA-256 `2213DA1BFEF322E120733612A65A4A54758FC4B4CFC20BD3BD04D50A0E24BF27`) records the exact aggregate readback, owner/status classification, schema synchronization, checks, and boundaries.

### EG2 diagnostic receipt-owner reconciliation (2026-11-30)

- **EXISTING RECEIPT OWNER FOUND:** `atlas_algorithm_execution_receipts` already stores a checksummed JSONB manifest and revision fields. `topk-execution-receipt-v1.ts` defines and validates `atlas.eg2-batch-row-provenance.v1`; the existing EG2 codebase builder writes one row-addressable receipt for rows actually inserted, in the same PG transaction as the embeddings. Its manifest binds run/batch/worker/profile, model and tokenizer artifact digests, admitted workspace revision, representation/model revision, actor/task, exact source/chunk/input digests, FP32 output digest, and persisted halfvec digest.
- **SCOPE LIMIT:** that receipt is for codebase chunks and does not bind `error_logs.id`; the current error-log vector column has no values, and no diagnostic embedding writer or SearchRuntime/ACE caller was found. Do not duplicate the generic receipt table or treat codebase batch receipts as diagnostic-row provenance.
- **DIAGNOSTIC GAP:** the live `error_logs` rows still have zero non-null source revisions and vectors, and the table has no workspace-revision or task-id columns. The applied sidecar migration already supplies the existing diagnostic/source/vector columns; do not replay it. Before a diagnostic vector becomes searchable, its exact `error_logs.id`, source ref/revision and byte-span digest, input digest, task and admitted workspace revision must be bound to an accepted EG2 run/profile receipt. The update to `message_embedding` and insertion of its typed row-level receipt must be atomic and authorized; retrieval must revalidate current source/task scope and reject missing or mismatched receipt links.
- **STATUS:** diagnostic preparation is `CREATED / UNIT_PROVEN`; codebase EG2 row provenance is `WIRED` for its own builder; diagnostic embedding persistence is `NOT CREATED`, diagnostic SearchRuntime is `NOT WIRED`, ACE ContextManifest routing is `NOT WIRED`, and end-to-end diagnostic search is `NOT DONE`. No DDL, database/vector/cache/queue writes, GPU inference, or grants were performed in this reconciliation.
- **NEXT IMPLEMENTATION SLICE:** add a diagnostic-specific typed manifest and verifier using the existing execution-receipt table/insert contract, then a read-only diagnostic dense retriever that can return only rows whose exact row ID, input, source/span, task, workspace, representation and accepted execution receipt all verify. Keep it empty/fail-closed until an authorized diagnostic embedding writer populates the existing `error_logs.message_embedding` owner. Only then connect admitted candidates to SearchRuntime and the canonical ACE ContextManifest builder.
- **Receipt:** `.tmp/review/eg2-diagnostic-receipt-owner-audit-20261130.json` (SHA-256 `A9C53494FDD98C0B9C401BD52FBC6DD9D2EF3CE6F1383BB2DD00A0019B21163F`) consolidates live owner counts, existing receipt capabilities, the rejected candidate probe, corrected statuses, and zero-write boundaries.

### Script typecheck repairs: why each change was made (2026-11-30)

| Change | Why |
|---|---|
| `ioredis` default imports to `{ Redis }` | Under NodeNext the default import typed as a namespace (TS2709/TS2351). Node returns the same object for both. One test mock gained a `Redis` key. |
| Zod `SafeParseReturnType` to `ZodSafeParseResult` | The old type is not exported by Zod v4. |
| `fetch` `timeout:` to `AbortSignal.timeout()` (phase4, phase6) | `fetch` ignores `timeout`. **Behavior change:** the limits now apply. Those two scripts were not run. |
| `LooseDb.transaction` typed | It was `any`, so `tx` had no type. |
| `search-runtime.ts` guards | Missing candidate data now throws `TOPK_ITEM_MISSING_DATA` instead of a `TypeError`. |
| `process-packets.ts`, `graph-snapshot-materializer.ts` | Parameter type now requires the arrays it reads; undefined node is skipped explicitly. |
| `kanban-turbovec-consolidation.mts` types | External JSON rows and built records now typed. Annotations only; transpiles; script not run. |
| Phase 1 identity gate | v1 archived (`docs/archive/2026-11-30/`, manifest entry); v2 is read-only and currently FAILS: 53,641 missing `directory_path`, 59 missing `tree_node_id`, 1 missing `source_ref`. |

- Script check: 550 to **325 errors in 95 files** (still failing; some fixes in this period may be from a concurrent editor). `npm run check` was 0 errors at the last run, before the latest concurrent edits.
- Pre-existing: 2 tests in `tests/redis-disposable.spec.ts` failed before and after the import change (at that time).

### PLAN: agentic dense-to-semantic search with AST metadata (2026-11-30, PROPOSED, nothing built)

Extends DS-01..DS-07 and NS-04..NS-10 above. PostgreSQL stays canonical; SearchRuntime stays the only fusion owner; Qdrant is a rebuildable mirror.

**Measured read-only today**
| Item | Value |
|---|---|
| Server | PG 18.4; `vector` 0.8.3 and `pg_search` 0.25.1 installed; `vchord` / `vectorscale` not available |
| Chunks / `content_embedding_768` / `content_embedding` / with `source_revision` | 274,465 / 274,428 / 57,243 / 180,081 |
| Dense index | `idx_codebase_chunk_content_embedding_768_hnsw` (m=16, ef_construction=64, 983 MB). No HNSW on `content_embedding` exists: `CLAUDE.md` naming `codebase_chunk_index_content_hnsw` is stale |
| EG2 table `codebase_chunk_eg2_embeddings` | 16,304 rows, 15,592 sources; `semantic_768_eg2_trt_rtx_v1` 15,304 + `embeddinggemma2-q8-challenger` 1,000; 35 truncated; **one HNSW index covers both representations**; no source_revision column |
| Qdrant 1.20.2 `codebase_chunks_eg2_768_q8` | 1,271 points, 0 HNSW-indexed, no payload indexes, unnamed vector, historical |
| `atlas_ast_nodes` | 523,271 rows, 512,096 with source_revision, 11,067 paths |
| AST to chunk join | exact path 2,481 of 28,207; with `sveltekit-frontend/` prefix variants 3,817; whole-file hash match 41,759 of 270,766 chunks. Chunks have line spans only, no byte spans |
| Chunk AST columns | non-empty `ast_symbols` 47,125; imports 3,379; exports 3,259 |

**EmbeddingGemma 2 update**
- Verified in the shipped `models/embeddinggemma2/onnx-q8/config_sentence_transformers.json`: `CodeRetrieval` query = `task: code retrieval | query: `; `Retrieval-query` = `task: search result | query: `; document = `title: none | text: `.
- Repo recipe (`embeddinggemma2-text-recipe-v1.ts`) uses the general search query prefix, also for code.
- Model card (fetched via a redirect from ai.google.dev to gemma.ai, host not independently verified): code documents as `title: {filename} | text: {code}`; 8,192 text tokens; MRL 512/256/128 with L2 renormalize; use bfloat16/float32, not float16; no statement of comparability with EmbeddingGemma 1, so never mix the two.
- A query-prefix change can be A/B tested against existing document vectors. A document-title change needs new vectors under a new representation ID.

**Index choices**
| Option | Position |
|---|---|
| pgvector HNSW | Keep as the executor. Test iterative scan (`relaxed_order` is already a pool option) for selective AST filters |
| pgvector IVFFlat | Challenger only. Upstream changelog lists an IVFFlat build buffer-overflow fix in 0.8.7; do not build one on 0.8.3 |
| RaBitQ | Not in pgvector. VectorChord offers it (AGPL/ELv2), not installed. cuVS documents IVF-RaBitQ; presence in the installed 26.06 is unverified. No source found showing Qdrant offers RaBitQ. No install without a proven capability gap |
| Qdrant TurboQuant / int8 | Existing mirror challengers; compare only on identical point sets |
| "ivqt" (as typed) | Read here as IVF plus quantization; operator to confirm |

**Phases (each needs its own approval where it writes)**
- [ ] SP-0 Judged query set (code, symbol, diagnostic, docs), frozen candidate list, exact-cosine baseline, tie-aware recall@10, p50/p95.
- [ ] SP-1 Read-only prompt A/B: `CodeRetrieval` vs search-result query prefix over the 15,304-row EG2 set, filtered to one representation_id. Confirm document recipe and dtype provenance of those rows first.
- [ ] SP-2 AST join contract: require whole-file hash equality plus span containment; reconcile path namespaces; no fuzzy paths. Report coverage and typed rejects. Tags (kind, qualified symbol, parent, imports, exports) are filters and metadata, not a retrieval vote.
- [ ] SP-3 Filtered-search benchmark on pgvector HNSW at several filter selectivities (iterative scan on/off, ef_search sweep) with EXPLAIN receipts.
- [ ] SP-4 Per-representation partial HNSW for the EG2 table (SQL file, ROLLBACK rehearsal, approval).
- [ ] SP-5 Qdrant projection from admitted PG rows only: new collection, payload indexes (`representation_id`, `source_ref`, `source_revision`, `language`, `kind`, `symbol`, AST tags) created before bulk HNSW build, deterministic point IDs, count and checksum readback, alias cutover separate.
- [ ] SP-6 Agent flow in the existing owners: query intent -> typed bounded filter -> SearchRuntime -> PG readback -> ACE ContextManifest. Any model-planned filter is a proposal checked against an allowlist.
- [ ] SP-7 Optional challengers (IVFFlat after upgrade, RaBitQ executor, DSPy filter planner) only against SP-0.

**Blockers:** EG2 admission gates NS-07..NS-10; low AST join coverage; no judged labels. Not authorized by this entry: any database, Qdrant, Valkey, index, install, or embedding action.

### Live BitFrost / Valkey verification (2026-11-30)

- **CREATED:** `sveltekit-frontend/scripts/atlas/verify-bitfrost-valkey-live-v1.mts` adds three explicit modes: bounded read-only live inspection, a short-TTL smoke through the existing BitFrost ACE packet writer/reader, and an isolated LRU test that requires `VALKEY_LRU_TEST_URL` on an empty loopback instance at a non-default port. It never applies eviction pressure to the shared Valkey and does not change server configuration.
- **LIVE_PROVEN (fixture scope only):** against the configured live Valkey, the existing owner produced MISS → write → checksum-verified HIT and reported a 60-second TTL. Before the smoke, bounded scans completed with zero `atlas:bitfrost:v1:ace_packet:*` and zero `bitfrost:heat:*` keys. The smoke adds one synthetic test key; its TTL is assigned for automatic expiry. This does not prove production bucket warming or a production cache hit.
- **LIVE CONFIG:** active policy is `noeviction`, maxmemory 2 GiB; observed used memory was about 19.9 MB and DB size 16,267 before the fixture write. Therefore proper LRU eviction is **not configured or proven** on the shared instance.
- **LRU TEST:** refused with `VALKEY_LRU_TEST_URL_REQUIRED; refuse shared-cache eviction pressure`; no pressure was applied to shared Valkey. An isolated, disposable LRU-configured test instance is still required to prove eviction and hot-key survival.
- **TESTS:** focused Redis-disposable, ontology-linked-tuple-cache, and ACE context-assembler tests: 24/24 passed. `npm run check:fast` previously completed with 0 errors and 7 warnings. `npm run check:scripts:stable` still exits 2 with 325 broad repository diagnostics; none reference the new verifier. `git diff --check` passed for the scoped files (Git may report existing LF-to-CRLF warnings).
- **RECEIPT:** `.tmp/review/bitfrost-valkey-live-check-20261130.json`.
- **Scope:** no Valkey configuration change, container/service restart, production queue warming, database/Qdrant/Neo4j write, GPU action, or embedding/index checkpoint change.

### EG2 per-representation HNSW + precision/dimension measurements (2026-11-30)

- **APPLY_PROVEN (index only):** `drizzle/manual/20261130_eg2_per_representation_hnsw_v1.sql` created `codebase_chunk_eg2_trt_rtx_v1_hnsw` (30 MB) and `codebase_chunk_eg2_q8_challenger_hnsw` (2 MB). Recall@10 vs exact 0.998 each (100 in-corpus queries, ef_search 100; the recall query's own plan was not captured). Combined index kept. This covers SP-4; it admits no vectors.
- **RTX vs Q8:** 712 shared sources with the same content_hash average cosine 0.90121. Q8 rows have no input_sha256, so recipe, input and model differences cannot be separated. Do not mix them.
- **Exact neighbor agreement, tie-aware recall@10, 200 queries (agreement with the 768 reference, not relevance):**

| Reference (cohort) | fp16 768 | MRL 512 | MRL 256 | MRL 128 | latent_256 |
|---|---|---|---|---|---|
| EG2 TRT-RTX stored halfvec (15,304) | n/a | 0.898 | 0.778 | 0.597 | n/a (none for EG2) |
| EG1 `content_embedding` (15,000) | not run | 0.882 | 0.7745 | n/a | 0.8435 |
| EG1 `content_embedding_768` fp32 (15,000) | 0.9995 | 0.8505 | 0.7245 | n/a | 0.5375 |

- latent_256 comes from one checkpoint (`d6e9395e...`, the legacy v3 model) and its source column is inferred, not proven; cohorts may include training rows. fp16 result covers storage only, not fp16 inference (the model card says not to run inference in float16).
- **Operator note:** work toward latent_256 / MRL 512; no further build on latent_128, latent_64 or the bytea latent column. Nothing dropped.
- **Not done:** no Qdrant Turbo8 collection and no GraphRAG build. EG2 rows have no source_revision, NS-07..NS-10 are open, and the AST-to-chunk join (SP-2) is unresolved.

### EG2 RTX recipe/window verified + tri-encoder Colab notebook (2026-11-30)

- **VERIFIED, read-only (corrects the plan above):** all 15,304 `semantic_768_eg2_trt_rtx_v1` `input_sha256` values equal `title: {relative_path} | text: {content.strip()}` (0 match `title: none`). With the local tokenizer, tokens: median 281, p99 439, max 664; 35 exceed 512, and `tokens > 512` equals `input_truncated` on 15,304 of 15,304 rows. So this set already uses path titles with a 512 window. The shared recipe file's `title: none` document prefix is not what built it. Run dtype is still unconfirmed.
- **Window owners differ:** stored RTX 512; repo ONNX adapter default 2048 (env up to 8192, revision suffix `.tN`); older tree/PPR notebook 2048; model card 8192 shared across modalities.
- **Audio conflict, unresolved:** local `processor_config.json` `audio_seq_length` 280 at 40 ms (about 11 s); repo adapter cap 480,000 samples (30 s at 16 kHz); pinned Google Hugging Face model README says 25 tokens/s, about 327 s. The official model card now confirms the 8,192-token budget is shared across interleaved modalities, not 8,192 tokens per encoder.
- **CREATED, NOT RUN:** `python/atlas_okf_learning_colab/Parent_Atlas_EG2_TriEncoder_NLP_Colab_v1.ipynb` (text/vision/audio, window and encoder profiles, prompt-contract assert, tail-change probes for text and audio, combined-input probe, query-prompt x MRL evaluation, run-scoped receipt, no DB/Qdrant access). Checked: nbformat valid, 11 code cells compile, formatting/MRL/eval/export cells run against a stub model. The model, image, audio and combined cells have not run; their sentence-transformers input shapes are unverified.
- **UPDATED, PINNED, STATICALLY CHECKED, NOT EXECUTED:** the tri-encoder notebook pins `google/embeddinggemma-2` to official commit `914f7f89142e33e77833254d9c9b90c3cef7303b`, resolves and downloads that immutable Hub snapshot, and loads from the snapshot directory after checking its commit identity. It requires CUDA, records pre-load and post-load/after-probe VRAM plus host RAM, and applies per-profile free-VRAM floors (6 GiB text-only, 16 GiB text+vision/audio, 24 GiB all-three). The text-only floor is inherited from an existing notebook and was not measured here; multimodal floors are provisional gates, not fit guarantees. Receipt includes commit verification, selected representation, dtype, package versions and memory measurements. Notebook JSON parsed and 10 ordinary Python code cells passed AST parsing; the one pip-magic cell was skipped. No model/GPU execution, Colab upload, database/Qdrant write, or runtime compatibility proof.

### EG2 admission and first-cohort provenance recheck (2026-11-30)

- **PROVEN, read-only scope:** current admission receipt is `WORKSPACE_REVISION_TOURNAMENT_ADMITTED` for workspace `sha256:3ca2dcc19ff5a7feb342cebb561d81153259dc6fd4e02fe96ea854f271f2fd6f`, snapshot `sha256:fc2769de60a3d47eae5b03ab8dc5ff9516cce51d15fc1bc1e3eef5ba8c95323c`, 32,820 selected sources. The current shell lacks `ATLAS_ADMITTED_WORKSPACE_REVISION`.
- **PROVEN, manifest/checkpoint identity:** the 76,395,182-byte frozen manifest has 201,528 entries and SHA-256 `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`, matching the saved checkpoint's manifest hash, representation, model revision, and last ID `137042fb-3f53-479e-8ea0-12cb7f0e3cba`. No checkpoint change.
- **BLOCKED, current source authority:** `node --import tsx scripts/atlas/audit-current-source-authority-v1.mts --stdout-only` returned `CURRENT_SOURCE_AUTHORITY_BLOCKED`: zero unique completed Graphify owner executions; exact membership and source-selection checksum proof false; 0/32,820 qualified by that Graphify-membership path. Snapshot/admission membership checksums reproduce, but that does not repair the missing owner execution.
- **PROVEN, bounded binding-derived diagnostic (not write authority):** `audit-eg2-binding-derived-provenance-readonly-v1.mjs` checked the first 5,000 frozen manifest entries against PG18 bindings and exact live file/chunk/input bytes at the admitted revision: 3,060 exact proofs, 1,940 refused, zero duplicate binding rows. Refusal reason counts overlap. Receipt: `.tmp/review/eg2-binding-derived-provenance-live-3ca2dcc-o0-l5000.json`. The audit explicitly reports `authorityGranted=false` and `admissionUsedAsAuthority=false`; the 3,060 are not yet builder-authorized rows or proof that those vectors are missing.
- **PROVEN, expanded read-only diagnostic:** five consecutive 5,000-entry manifest slices (offsets 0, 5,000, 10,000, 15,000, 20,000) yielded **15,395 exact binding-derived proofs / 25,000 checked (61.58%)**, 9,605 refused, zero duplicate binding rows. Each receipt says `authorityGranted=false` and `writesPerformed=false`; this is lineage evidence only, not an EG2 apply permit or row-level GPU provenance. Receipts: `eg2-binding-derived-provenance-live-3ca2dcc-o0-l5000.json` (`c56c1c7b…`), `o5000` (`abc1981c…`), `o10000` (`1237c8f9…`), `o15000` (`c4664f66…`), `o20000` (`acc24eed…`) under `.tmp/review/`.
- **PROVEN, read-only EG2/AST crosswalk diagnostic:** all 15,304 RTX rows joined to their chunk identity and stored chunk hash; 2,708 also matched the admitted binding's current file digest, 541 matched an AST row's workspace/source revision/file digest, and 66 had an AST node line span contained within the chunk line span. This is a candidate join only: chunk line spans do not prove exact byte containment or chunk-text derivation. No vector provenance or write authority is established. Receipt: `.tmp/review/eg2-ast-chunk-lineage-readonly-20261130.json`, SHA-256 `196af24b641400a396e8ccbf3705b0df4b836d90a4d38ca81590f36672142840`.
- **PROVEN, PG18 read-only:** 20,726 distinct source bindings exist at the admitted revision, with zero null source revisions. Representation census remains 15,304 `semantic_768_eg2_trt_rtx_v1` rows and 1,000 separate GGUF challenger rows. The only grant read back is `operator-james` for the older `sha256:09e1d408…` revision, with `task_id=NULL`, `operation_scope=NULL`, and wildcard source permission; it does not authorize EG2 writes at the current revision.
- **PROVEN, adversarial builder refusal tests:** repaired `build-eg2-index-batch-v1.apply-gate.test.mjs` to supply a valid isolated 100-entry manifest fixture, so the real builder now reaches the intended refusal gates. Five cases cover missing confirmation, tournament-only scope, missing task ID, missing operator pin, and missing GPU lease owner. Full targeted suites: **65/65 passed**; each real-builder case asserted no DB connection, no worker start, and no writes. Fixture blocked receipts are cleaned up.
- **BLOCKED, GPU admission:** latest read-only manager status has `:8090` running idle, zero busy slots, no lease, 1,623 MiB free versus 2,000 MiB required; `:18094` is stopped. Do not launch the EG2 worker or resume the 5,000-row batch.
- **Overall:** preserve the checkpoint. Resolve current source membership proof, issue a persistent EG2 task and exact-source task-scoped grant for the current revision, set the operator pin through the existing owner, and satisfy GPU lease/VRAM admission before any authorized canary. No bulk chunk-revision rewrite is indicated by this diagnostic; 3,060/5,000 exact binding-derived proofs show a useful path, while 1,940 still require reconciliation.
- **Receipt:** `.tmp/review/eg2-live-admission-reconciliation-20261130.json`. No DB, Qdrant, Valkey, Neo4j, embedding, GPU, service, or checkpoint writes/actions occurred.

### v1 tournament leakage + RTX PRO 6000 Colab v2 (2026-11-30)

- **v1 tree/PPR/GraphSAGE notebook, found by code review:** all 43 cohort edges are `SAME_FILE_NEXT` (891 of 975 nodes isolated; 0 Neo4j edges mapped) and same-file is relevance 1.0. This reaches the 13D rankers through the GraphSAGE similarity feature; the 145D fusion input also contains a same-file flag. Query text contains file name and domain. Its ranking scores are not evidence. Not changed.
- **CREATED, NOT RUN ON GPU:** `python/atlas_okf_learning_colab/Parent_Atlas_RTXPRO6000_QLoRA_Autoresearch_Colab_v2.ipynb` and `scripts/atlas/build-colab-okf-bundle-v1.py` (git-tracked `.okf`, two LoRA pair files, `atlas_oak_kernel.py`; per-file SHA-256; secret screen for 8 env values of 12+ chars plus credential patterns; zip under gitignored `.tmp/`; no upload).
- **Checked locally:** 14 code cells compile, nbformat valid; bundle loader verified 757 files and rejected a wrong digest, a changed file and a path escape; data gate blocks both existing pair files and six fixture defects. CUDA, QLoRA, autoresearch, DSPy and OaK cells have not run.
- **Blocker for training:** no reviewed examples. Existing pairs (45; contrastive 135) lack reviewer/split/group, targets contain `Reward:`, contrastive has contradictory targets. `.okf` is reference text, not training data.
### EG2 corpus adaptation path added (2026-11-30)

- **CREATED, NOT RUN:** Colab notebook sections accept a reviewed JSONL set of query-to-source pairs for repository queries, keywords, key-value facts, and ontology concepts. Each pair requires exact source/chunk/workspace revisions, hashes, extraction revision, actual task ID, approved review status, reviewer, and train/dev/test split. The notebook rejects duplicate pairs and source/group leakage across splits; it does not auto-label keyword/OBO/key-value matches as positives.
- **CREATED:** python/atlas_okf_learning_colab/eg2-reviewed-pairs.schema.json defines the pair record. The notebook reports only counts, token statistics, and the input manifest digest; no report contains corpus text.
- **CREATED, OPT-IN, NOT EXECUTED:** Optional text-only contrastive fine-tuning uses MultipleNegativesRankingLoss, a measured VRAM-based starting batch, gradient accumulation, Trainer batch-size backoff, and the smallest token cap covering all accepted pairs (up to EG2's shared 8192-token limit). Training requires an explicit confirmation string and a staging minimum of 32 approved train pairs plus non-empty dev/test splits.
- The output is a separate experimental model artifact and receipt. No database, Qdrant, production model, stored vector, checkpoint, or original multimodal model is changed. Fine-tuning may alter shared weights in its isolated copy; vision/audio alignment, MRL prefixes, retrieval quality, and production compatibility are not established by this code.
- Static validation: notebook JSON and schema JSON parsed; ordinary Python code cells passed syntax compilation. No Colab execution, dataset upload, model download, GPU training, or corpus access. Sentence Transformers trainer/loss contract follows the official docs: https://www.sbert.net/docs/sentence_transformer/training_overview.html and https://www.sbert.net/docs/package_reference/sentence_transformer/losses.html

### EG2 corpus, AST/OBO, classifier and retrieval continuation (2026-11-30)

- **Why the notebook split changed:** the tri-encoder is the text/vision/audio inference and window probe. Retrieval adaptation changes text-model weights and therefore needs its own isolated challenger artifact, reviewed pair manifest, and evaluation boundary. The tri-encoder was restored to probe-only; `Parent_Atlas_EG2_Retrieval_Finetune_Colab_v1.ipynb` is the separate text-only training candidate. Its install cell now pins the Sentence Transformers training extra at `>=6.1.0`, matching the trainer APIs used in the notebook. This is a package/API compatibility correction, not evidence that Colab or training ran.
- **CREATED, STATICALLY REVIEWING:** `python/atlas_okf_learning_colab/eg2-reviewed-pairs.schema.json` and the separate EG2 retrieval fine-tune notebook. They require approved, revision-bound pairs and keep training opt-in. No corpus pairs were created or uploaded; no model was downloaded, trained, or promoted.
- **Current implementation owners found:** `python/atlas_graph_runtime/step1_ast_obo_nibble_rpc_v1.py` combines AST-grep/Tree-sitter observations, OBO candidates, nibble features, bitmaps and ARPC/Arrow output, but marks output `PROPOSAL_ONLY` and assigns a cohort-local dictionary. It is not a durable cross-cohort symbol/concept registry or a runnable queue producer. `python/atlas_graph_runtime/obo_taxonomy_topk_helpers_v1.py` maps terms/keywords to OBO proposals; it is not canonical ontology admission. `graphrag_oak_matrix_compiler_v1.py` is a derived KAG/OaK candidate compiler, not EG2 training authority.
- **Token and tensor owners:** `sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/token-normalization-v1.ts` owns deterministic token normalization/splitting; `embedding/feature-token-binding-v1.ts` defines a checksummed token-index binding contract. This review found definitions but no proven production caller edge into the EG2 corpus builder. `tensors/tensor-handle-4x4x6-v1.ts` is a 4x4x6 spatial tile codec/residency handle (96 feature values), not a domain-classifier feature matrix. Do not use its tile shape as a classifier schema.
- **Domain classifier and FastAPI status:** deterministic rules live in `atlas/domain-taxonomy.ts`; `domain-taxonomy-ml-bridge.ts` adds a learned proposal through the sidecar and falls back to deterministic output. The v2 FastAPI source contains `/classify` and `/domain/candidate/bind`; the classifier adapter documents eight app callers, but this pass did not exercise them live or prove model/corpus identity. The offline trainer `python/train_domain_classifier.py` currently fetches embeddings from Ollama with mutable default `embeddinggemma:latest` and records `embeddingModelRevision: null`; it is not an EG2-frozen-corpus trainer and must not be reused as-is for the EG2 corpus. Its existing KMeans → distance features → NB/LR flow can be retained only after it consumes the exact admitted EG2 vector revision (or an independently re-embedded, versioned EG2 dataset) and reviewed labels. The ledger's 432-row label queue has zero gold labels; 329 rows have both source and workspace revisions. The six-class classifier gate remains at least 200 blind-reviewed rows and 30 per class, grouped train/dev/test by source with no leakage. Classifier retraining is BLOCKED on current-corpus lineage and review; old reported accuracy is not promotion evidence.
- **Dense + AST search baseline remains bounded:** the existing EG2 table has 15,304 RTX-labelled and 1,000 separate historical challenger rows; historical audit found zero exact row-to-accepted-run links. The AST/chunk crosswalk found 541 revision/file-digest candidates and 66 line-contained candidates, but line spans do not prove exact byte-span derivation. The 201,528-entry manifest/checkpoint is an old frozen artifact, not proof of current admission. Keep the checkpoint order and source revision labels unchanged.
- **Required end-to-end order:** (1) capture/read back a current admitted corpus and reconcile the exact manifest/checkpoint; (2) complete exact source bytes, chunk hash/span and input-recipe qualification; (3) establish accepted EG2 run and per-row provenance before reusing vectors; (4) join AST/symbol observations only by immutable source revision/hash plus exact byte-span containment; (5) freeze OBO/domain/language/symbol dictionaries and version token normalization before emitting cross-cohort feature ordinals; (6) blind-review classifier labels and create source/concept-grouped train/dev/test splits; (7) optionally fine-tune EG2 text on reviewed retrieval pairs and evaluate a separate representation; (8) expose only revision-qualified PG18 candidates through the existing dense/lexical/AST lanes and SearchRuntime; (9) canonicalize through ACE ContextManifest before any model; (10) project/cache only after the existing write/admission gates and independently read back identity, revision, checksum, TTL and invalidation.
- **Retrieval plan status:** existing plan `SP-0..SP-7` remains PROPOSED. This pass did not add collections/tables, write queues, populate Valkey, call FastAPI, run Graphify, issue a GPU lease, or start indexing. Live MCP discovery was unadmitted because candidates lacked source/workspace revisions and canonical identity; it is discovery only, not retrieval proof.
- **Type repair in this continuation:** `scripts/atlas/lib/classifier-contracts.ts` now calls Zod v4 `z.record(keySchema, valueSchema)` for three string-keyed maps. Why: installed Zod is v4.4.3 and the one-argument form produced TS2554 errors; the explicit string key schema preserves the existing record contract. Targeted/full script check is still required before calling the typecheck fixed.
- **Validation update:** both notebooks and the pair schema parse; 10 tri-encoder and 4 training-notebook Python cells compile (the notebook `%pip` cells are excluded). `git diff --check` reports no whitespace errors in the scoped files (only Git's LF/CRLF conversion notices). Fresh `npm run check:scripts:stable` still exits 1 with **301 diagnostics across 94 files**; the three Zod record-call errors in `classifier-contracts.ts` are gone. Full log: `.tmp/review/script-typecheck-eg2-refresh-20261130.log`. This is a scoped repair, not a clean typecheck.
- **Training contract reference:** Google documents EG2 fine-tuning as a separate workflow; this notebook remains an isolated challenger, not a production writer. References: https://ai.google.dev/gemma/docs/embeddinggemma/fine-tuning-embeddinggemma-with-sentence-transformers and https://sbert.net/docs/package_reference/sentence_transformer/losses.html. No Colab execution, package install, model download, GPU run, upload, datastore write, or promotion occurred.
- **Next gates:** resolve current source/task authority and corpus/model revisions; connect actual EG2/AST/token/classifier producer-caller edges; human-review labels and retrieval pairs; then run a held-out, source-grouped baseline before any training. No checkbox above is marked complete based only on source presence.

### Context-assembler fixes + human review set (2026-11-30)

- `features/ai/ace/context-assembler.ts`: (1) `didYouMeanClusters` received `queryBmu.row/col` (nonexistent; now `bmuRow/bmuCol`); (2) Wikipedia ingest read `url/title/summary` from the response wrapper (now maps `.results`; **behavior change: one record per article is queued**); (3) restored `MultihopPacket` type on `_p`. Script check 325 to 304, no new errors; 32 left in that file. Unfixed: `reusedChunkCount`, `promptTokensSavedEstimate`, `timeSavedMsEstimate`, `packId` are not in `AceContextPlannerMeta` and no producer was found.
- Existing tool-routing LoRA pairs are **not labelable**: inputs hold cluster/cache/latency/reward only and the query is a hash.
- **CREATED:** `scripts/atlas/human-review-set-v1.py` (`build`, `export`). Current sheet `.tmp/review/eg2-human-review-set-20261130-v2/review.csv`, 240 files, one chunk each, file bytes matched `source_revision` and `file_content_hash`, one workspace revision, split fixed before labeling (train 178, dev 36, test 26), secret screen, no pre-filled labels. The first folder without `-v2` is skewed to `.mjs` (sampler bug) and superseded. Export tested on scratch fixtures: valid rows pass the JSON schema; five defect types rejected. `--task-id` must be a real operator-supplied ID.
- This feeds EG2 reviewed pairs and one-positive retrieval evaluation. It does **not** satisfy the RTX v2 tool-routing gate (different format and labels) and is not full relevance judging for graph tests.
- **Update (operator: detect all file types, not a hardcoded list):** the sampler now takes types from `git ls-files` (excluding path parts node_modules/archive/backup/build/dist/reports/vendor and `.env*`; chunk length 300-1600 kept) and writes `coverage.json`. Current sheet is `-v3` (supersedes `-v2`): 19,139 eligible files, 240 sampled across 21 of 138 detected types. **Indexer gap:** 0 indexed of 118 `.proto`, 344 `.html`, 335 `.ps1`, 26 `.cu`, 19 `.wgsl`, 5 `.obo`; `.cpp` 10 of 41. Adding them needs indexing with source revisions (database and embedding writes; not authorized).
### EG2 retrieval fine-tuning Colab v2 runtime profile (2026-11-30)

- **CREATED, NOT EXECUTED:** `python/atlas_okf_learning_colab/Parent_Atlas_EG2_Retrieval_Finetune_Colab_v2.ipynb` keeps the reviewed-pair text challenger and adds selectable `CPU_ONNX` and `RTX_ONNX` inference preflights. The RTX path registers the NVIDIA TensorRT-RTX EP ABI plugin, enumerates devices, checks an exact ONNX graph SHA-256, and opens one graph only when an explicit model path is supplied. No inference, profile finalization, CPU/RTX parity, or EP event proof has been run. The Linux Colab EPContext/engine must be separately compiled and accepted; the workstation's compiled context is not assumed portable.
- **Training/runtime separation:** TensorRT-RTX is an inference path; fine-tuning remains PyTorch/CUDA on the pinned EG2 source model. This v2 omits unused vision/audio modules for the text-only training challenger, measures GPU/RAM/CPU/cache at runtime, caps CPU prep workers by available RAM and cores, caps ORT intra-op threads, and chooses a conservative initial training batch scaled by sequence length and half of currently free VRAM. These are starting bounds, not capacity guarantees; the receipt records observed resources and the trainer may reduce the batch.
- **SvelteKit requirement:** a fresh local read-only check found `127.0.0.1:5173` listening. Colab runs on a different host, so the workstation's `localhost:5173` is not available to it and the app is not required for pair-based training or ONNX preflight. A local API task would require SvelteKit running and a separately configured authenticated endpoint; no tunnel is created. On this workstation, the same check reported i7-11700F, 8 physical/16 logical cores, 4 MiB L2, 16 MiB L3, 31.88 GiB RAM total and 3.35 GiB free. The app and CPU preparation consume host RAM/CPU; cache sizes are diagnostic, not direct model capacity.
- **Static verification:** v2 JSON valid; 5 ordinary Python cells compile; `git diff --check` is required before handoff. The notebook has not been installed or executed in Colab, and no GPU or model download was used.
- **References:** NVIDIA documents TensorRT-RTX EP plugin wheels for Linux and Windows, plugin registration through ONNX Runtime, and inference use; Google EG2 fine-tuning uses Sentence Transformers/PyTorch. These establish API/platform direction only, not our installed Colab compatibility or execution proof.

### EG2 domain classifier diagnosis + UNKNOWN label fix (2026-11-30)

- **Saved EG2 NB/LR run is below chance:** `docs/reports/eg2-onnx-domain-classifier-train-v1.json` valNb = valLr = 0.1579 over 6 classes. Both use only 4 cluster-distance features; with about one chunk per document, only the distance varies.
- **Read-only comparison (CPU, no model saved):** 15,304 stored TRT-RTX vectors, 10 classes, 3 splits grouped by file; 4 features rebuilt with parity to `cluster_distance_features`. Accuracy / macro-F1: majority 0.257/0.041; folder lookup 0.411/0.267; 4f+MultinomialNB 0.257/0.041; 4f+LR 0.283/0.080; 768+GaussianNB 0.537/0.493; 768+LR 0.733/0.649. **Not an accuracy claim:** the `domain` column's provenance is unverified (copied from `codebase_chunk_index.domain`), and embedded documents include the path.
- **Changed:** `python/miniforge_nlp_sidecar.py` `label` is now the consensus label (null when UNKNOWN); per-head labels kept. Takes effect only after a sidecar restart (not done).
- **Open:** a 768-d trainer challenger needs reviewed category labels and a validation-chosen abstain threshold. The existing trainer overwrites its report and checkpoint. LSP converter still has no production caller.
- **Phase 4 guard:** `sveltekit-frontend/scripts/atlas/phase4-unknown-resolution-pipeline.mts` hardcodes Stage B/C/D predictions as `infrastructure` and could persist them in full non-dry-run mode; persistence now throws `MOCK_CLASSIFIER_PREDICTIONS_PERSIST_BLOCKED`. Replacing the mocks is open.

### EG2 classifier abstention + LSP diagnostic byte mapping update (2026-11-30)

- **Changed, UNIT_PROVEN:** `python/miniforge_nlp_sidecar.py` now selects `eg2-onnx-q8-mrl-768` by default. If its EG2 checkpoint is absent, the pass returns `EG2_CHECKPOINT_UNAVAILABLE`; legacy Ollama embeddings require an explicit legacy profile, preventing silent cross-representation fallback.
- **Changed, UNIT_PROVEN:** NB/LR labels remain per-head shadow proposals. Agreement is exposed as `consensus_label`, but `label` and `accepted_label` are null and `classification_bin` remains `UNKNOWN` until reviewed labels, held-out calibration, and a promotion receipt exist. This closes the case where one or even both uncalibrated heads could be mistaken for an accepted taxonomy label.
- **CREATED, UNIT_PROVEN, CALLER_NOT_ESTABLISHED:** `prepareEg2DiagnosticDocumentFromLspV1` uses the shared `@deeds/parent-atlas/core/lsp-semantic-observation` UTF-16/UTF-8/UTF-32 codec, checks the complete source SHA-256, strictly decodes UTF-8, converts the range, then applies existing source-span and EG2 input checks. It remains `PREPARED_NOT_ADMITTED`; no production diagnostic parser caller, persistence, or retrieval lane is proven yet.
- **Verification:** focused frontend diagnostic tests passed 10/10; focused Python classifier/runtime tests passed 9/9. Both EG2 and legacy checkpoint files exist locally; read-only TCP checks found `:8094` and SvelteKit `:5173` reachable. No live classifier request was made, no sidecar was restarted, and these checks do not prove the running deployment loaded this worktree's code.
- **Important limitation:** the current EG2 domain checkpoint's saved six-class validation accuracy is 0.1579 (15.8%) on 38 rows. The recorded comparison against `domain` values is explicitly weak-label diagnostic only because those labels are not human-reviewed. Do not train/promote or treat proposals as gold until review and held-out evaluation gates pass.
- **Receipt:** `.tmp/review/eg2-domain-classifier-lsp-integration-20261130.json` (SHA-256 `DD91069C09BED7A323EBEA38EEDD1459F4619D2A90B174259C0AA24A21E0979D`) records scope, exact test results, current runtime/profile boundaries, and no-write status.

## COMPACTION HANDOFF (2026-11-30, latest; supersedes earlier next-step lists in this file)

**Repo state:** branch `session/2026-11-08-verified-context-live-shadow`, HEAD `05f155985be`. Nothing from this session is committed. Another editor is changing the same worktree (EG2 evidence/diagnostic files, `schema-postgres.ts`, a guard in `db/client.ts`, a fine-tune notebook, pair schema): do not stage everything.

**Last measured:** `check:scripts:stable` 301 errors / 94 files (started 550). `npm run check` last 0 errors / 7 warnings, run before the sidecar label and Phase 4 edits. `context-assembler.ts` (features/ai/ace) 32 script errors; `LooseDb` `any` members still cause many implicit-any errors. Three TS2305 remain (Colab importer, Phase 110: do not export-rename).

**Sampler v4 (`scripts/atlas/human-review-set-v1.py`, extraction revision `.v2`)** — sheet `.tmp/review/eg2-human-review-set-20261130-v4/review.csv` (v1-v3 superseded; do not label them).
- Verified on v4: 240 rows, source kind only, 0 generated/build path hits, 0 duplicate content, 240/240 byte spans reproduce the chunk, 0 split groups crossing splits, 0 prefilled review fields; export fixtures pass (valid accepted, 5 defects rejected).
- v3 had 28 generated/build paths, 3 duplicate groups, 0 symbols. `--include-kinds` opts other artifact kinds back in; classification is path/header heuristic.
- **Not fixed (indexer, needs approval to write):** 211/240 chunks are mid-line fragments; 0/240 have a symbol (only 6,763 of 274,465 chunks have one); 0 indexed of 118 `.proto`, 335 `.ps1`, 344 `.html`, `.cu`/`.wgsl`/`.obo`. No Tree-sitter symbol IDs or representation_id on rows. LSP converter not needed here (byte spans come from file bytes).
- Export needs a real operator `--task-id`. This set does not satisfy the RTX v2 tool-routing gate and is one-positive, not full relevance judging.

**Category review:** `.tmp/review/domain-review-20261130/domain-review-sheet-20261130.html` (48 current rows of 142; 78 untracked excluded, 12 generated/archived, 4 changed). Floor 200 and 30/class unmet. Taxonomies conflict (6 old classifier / 10 stored EG2 `domain` / 13 ontology): **operator must pick one** before more labeling.

**Other open:** replace Phase 4 mock predictions (persist now blocked); restart `:8095` to load null-on-UNKNOWN label; 768-d LR challenger on reviewed labels with val-chosen abstain (diagnostic only so far: 0.733 vs 0.283 on unverified labels); wire diagnostic parser -> LSP converter -> EG2 preparation; leakage-free graph/ranker eval (v1 tournament scores unusable); EG2 CodeRetrieval vs SearchQuery A/B; tri-encoder notebook needs pinned commit `914f7f89...` (from Poincare notebook, unverified on Hub); RTX v2 notebook and bundle unrun.

**External review items not verified here:** `feature-matrix.sql` summary+source_ref leakage; `ast-error-vectorizer.cc` zero-vector fallback.

**Open decisions:** taxonomy; whether missing `directory_path` fails Phase 1 gate v2 (53,641 rows); source scope/path format before any backfill; meaning of "ivqt"; approval to index missing file types or re-chunk (DB and embedding writes).

### Handoff addendum: structural split preview (2026-11-30, read-only)

- `:8095 /ast/chunk` on up to 8 files per mapped type from the v4 sample (84 files, 14 types; script copy `.tmp/review/split-preview-20261130/split_preview.py`, gitignored; no writes). 84/84 returned chunks: 1,928 chunks; named 1,125 (58%); valid byte spans 1,928; passed the preview line-boundary check 903 (47%); over 1,600 bytes 65 (3%).
- Line check passed for all Svelte and Rust chunks and 296/297 Bash; Go and Python mostly passed; JS/TS often failed (cause not examined; the start rule accepts only whitespace before a chunk). Names are rare for Bash (4/297) and limited for SQL. The one `.hpp` file had no language mapping; unindexed types (`.proto`, `.ps1`) were not in the sample.
- Valid spans do not prove complete, non-overlapping or token-bounded chunks. Not comparable one-to-one with v4's 0/240 symbols (different chunk populations).
- [ ] SPLIT-01 (read-only, next): inspect failed JS/TS boundaries; test whole-line expansion (e.g. leading `export`); detect overlaps and choose parent or child; split oversized chunks and check EG2 token limits; map missing extensions.
- [ ] SPLIT-02: after SPLIT-01 passes, build a new review sheet from parser chunks through `human-review-set-v1.py` (extend it, no second sampler). Parser chunks have no `chunk_id` in `codebase_chunk_index`, which the pair schema requires: decide that identity rule first; do not invent IDs.
- Hold full labeling of v4 (about 10 trial rows only). Indexing or re-chunking writes remain unapproved.

### EG2 classifier-to-application shadow bridge continuation (2026-11-30)

- **Changed, focused UNIT_PROVEN:** `sveltekit-frontend/src/lib/server/atlas/domain-taxonomy-ml-bridge.ts` exports `classifyDomainTaxonomyShadowV1` and `parseDomainClassifierShadowProposalV1`. The path resolves the existing admitted source binding, calls the existing 8095 analysis client with `passes: ['classify']`, checks source/workspace lineage plus the EG2 Q8 MRL-768 shadow contract, and returns NB/LR proposals separately from the deterministic taxonomy result. It always sets `acceptedLabel: null`, `canonicalAuthority: false`, and `writesPerformed: false`; it does not modify `DomainClassification.labels`, persist, or invoke SearchRuntime/ACE. The old `classifyDomainTaxonomyWithLearned` API is now deterministic-only because no calibrated classifier promotion owner/receipt exists; this closes stale-sidecar label leakage.
- **Verification:** `npm --prefix sveltekit-frontend test -- --run src/lib/server/atlas/domain-taxonomy-ml-bridge.spec.ts` passed 6/6, covering valid shadow proposal, source-revision mismatch, stale accepted-label refusal, invalid probability rejection, legacy deterministic-only behavior, and missing admitted scope. This is a unit contract proof, not a production caller or live sidecar proof.
- **Workstation typecheck:** `npm --prefix sveltekit-frontend run check` was started but manually interrupted after about five minutes with no diagnostics; the active Node process reached about 5.5 GB resident memory. Result is `INCOMPLETE`, not pass/fail. Do not repeat the unrestricted check until its file scope/memory behavior is understood.
- **No caller/live proof:** repository search still found no production caller of `classifyDomainTaxonomyWithLearned` or the new shadow entry point; the LSP-to-EG2 diagnostic helper also has no production LSP parser caller. Thus this closes a typed bridge seam only, not diagnostic → vector → retrieval → ACE end-to-end.
- **Training evidence remains insufficient:** the pasted historical inventory reports 274,465 chunks, 15,304 RTX-labeled vectors, 432 pending category candidates, 329 revision-qualified candidates before current admission, 240 separate search-relevance examples, and 0 verified gold domain labels. The 38 validation rows are a historical split (150 total, 112 train + 38 validation), not 38 verified labels. The earlier 15.79% result is 6/38 correct on six classes and below the 16.67% uniform baseline; the 73.3% full-vector comparison used unverified `domain` values and is not gold accuracy.
- **Still blocked:** choose one domain taxonomy before category review; obtain reviewed labels and grouped held-out evaluation; reconnect a real LSP diagnostic producer with current source bytes and admitted binding; use an authorized EG2 query/vector path and existing SearchRuntime; preserve UNKNOWN until calibration and promotion. Do not train/promote against the current weak labels, remove the Phase 4 mock-persistence refusal, or claim 100% statistical accuracy.
- **Verification boundary:** this continuation did not run tests/typecheck, call 8095, restart services, execute GPU inference, train, or write PostgreSQL/Qdrant/Valkey/ACE. The running 8095 process has not been shown to load the current worktree's Python changes.

### EG2 MRL/statistical/SIMD retrieval owner audit (2026-11-30)

- **MRL owner present; projection not admitted:** `services/go-retrieval-service/eg2_mrl_query.go::MRLPrefix` accepts only 768D input and dimensions 128/256/512/768, rejects non-finite and zero-norm vectors, and normalizes each selected prefix. The existing Qdrant point/query builders currently materialize/query named `eg2_256` and `eg2_768` plus optional `bm25_code`; they do not establish 128D/512D collections or live projection. Existing canonical lineage filters include workspace, source, embedding and representation revisions. The prior `atlas_codebase_eg2_mrl_v1` 404 and absent admission receipts remain blockers; no collection or point was written.
- **Adversarial MRL probe, exact scope:** command `go test . -run '^TestMRLPrefixValidationAndNorm$' -count=1` in `services/go-retrieval-service` returned `ok github.com/deeds-web-app/services/go-retrieval-service 0.240s`. The test covers supported 128/256/512/768 prefixes and unit norms, input immutability, unsupported 64D, a 384D input, zero norm, and NaN refusal. This proves the helper contract only, not query execution or retrieval quality.
- **Statistical classifier remains unqualified:** current sidecar classifier still predicts from four KMeans distance features. The prior 768D LR comparison (0.733 agreement vs 0.283 for four-feature LR) used unreviewed `domain` values and path-bearing text; it is weak-label diagnostic evidence only. Multinomial NB remains appropriate for nonnegative lexical/AST counts, while Gaussian NB or logistic regression may consume signed EG2 vectors. There are zero verified gold category labels, so training, probability calibration, or a model tournament cannot yet establish classifier quality. 38 validation examples mean the old 15.79% result was 6/38; it is not a 38-row gold set.
- **PageRank owner present, conditional:** SearchRuntime requests authority scores only when candidate workspace/source identity and one graph revision align, then supplies those scores to its existing candidate scorer. PPR/PageRank stays a derived reranking feature and cannot create identity or a retrieval vote. No fresh, admitted graph/source snapshot or end-to-end EG2+PPR relevance receipt was produced here.
- **SIMD owner not verified for vector scoring:** `simd-bridge/cpp/binding.cc::DotProductWrapper` forwards to `bridge_dot_product`; the tracked `lstm_bridge.cc` forwards to `run_dot_product`, but a tracked implementation of `run_dot_product` and the referenced `simd_executors.hpp` were not found. Existing AVX feature probes and other SIMD kernels do not prove this dot-product path uses AVX2/AVX-512. Do not route EG2 scoring through it until the linked implementation is identified and scalar/AVX parity plus throughput are measured.
- **Hilbert owner is locality-only:** existing Hilbert encoders and locality-key contracts exist, but no production EG2 search caller was found. Hilbert ordering may be evaluated for centroid/partition/ordinal locality after a frozen candidate map exists; it does not improve semantic recall by itself and must not affect identity or ranking authority.
- **MCP discovery is not proof:** the live Atlas context lookup returned seven cards, but the context reported `UNADMITTED_RETRIEVAL_CANDIDATES`, `MISSING_SOURCE_REVISION`, and `MISSING_WORKSPACE_REVISION`; it is not used as source authority or a retrieval-quality result.
- **Next measurable gates:** freeze one reviewed query/candidate set; qualify exact 768D vectors and model/recipe revisions; compare independently trained 128/256/512/768 logistic models with log loss, calibration and grouped held-out metrics; compare dense and lexical baselines separately; add PageRank only with admitted typed edges; then benchmark scalar versus verified native AVX kernels on identical bounded candidate matrices. Keep Hilbert optional until a cache-miss/latency experiment shows benefit. No clustering, MLP or GraphSAGE promotion is needed to begin those gates.
- **Writes and execution:** no source, PostgreSQL, Qdrant, Valkey, Neo4j, GPU, or service lifecycle writes/actions in this audit. Only this OpenSpec ledger was edited; the MRL helper test above is the sole executed validation. The previous shadow-classifier bridge remains source-level and not caller/live proven.

### SPLIT-01 live structural audit (2026-11-30, Claude, read-only)

- **Script:** `scripts/atlas/split_01_audit.py`, copied unchanged from the operator's Downloads (SHA-256 `d9b37cfa7393dca28becc3369dfaf24b19afe5cb39dcff89ca1491f4cbd379ff`), read before running. Self-test 5/5. Talks only to loopback `:8095`; no source text in receipts.
- **Tokenizer:** `models/embeddinggemma2/onnx-trt-rtx/tokenizer.json`, SHA-256 `4d777ef5...28be4`, equal to its `manifests/model-manifest.json` entry; recipe `title: {path} | text: {content}`, no truncation, cap 512.
- **Receipts (gitignored):** `.tmp/review/split-01-audit-v1/receipt-full240.json` (SHA-256 `bdb28ec51429bb4f42183574535e1a0889907fc4636ba9e7d49e5851a45928f7`, use this one). `receipt.json` (`96f3f00b...355`, `--max-files 120`) is partial: the cap silently dropped later types, including all `.svelte` and `.wgsl`.
- **Result:** 137 files: 78 AUDITED, 37 INCOMPLETE_OR_INVALID, 22 UNMAPPED (`.html` 8, `.wgsl` 8, `.obo` 5, `.h` 1). 2,742 chunks, 2,742 valid UTF-8 source slices, 1,656 named. Overlaps: 2,100 nested, 57 exact duplicates, 0 crossing. 82 coordinate mismatches, all end-column only (`.sh` 43, `.proto` 25, `.sql` 13, `.mjs` 1; cause not examined). Start-of-chunk prefix: 317 other code; the first partial run also showed many declaration-modifier prefixes.
- **Token budget:** 112 chunks exceed 512 tokens (max 16,432). Bytes are not a substitute: 16 over-token chunks are <=1,600 bytes and 7 chunks over 1,600 bytes fit. Over-cap: 74 have fitting child spans and all 74 leave non-whitespace gaps; 38 have no fitting child. No complete partition is proven.
- **Incomplete causes (follow-up re-request of the 37):** 14 source parse errors only; 5 parse errors plus dropped spans; **17 parsed with no error but the sidecar dropped spans** (`CONSILIENCY_BYTE_SPAN_INVALID`, seen on `.proto` and C++ examples); 1 other. `scan_completeness=COMPLETE` was reported on 33 of the 37, so `assertCompleteAstScan` alone does not prove all chunks were kept: also require `syntax_status=CLEAN`.
- **JS/TS boundary cause (small live probe):** the parser returns nested wrapper and declaration chunks; `export_statement` is line-aligned but unnamed, its inner declaration is named but starts after `export `; a `const` arrow function appears three times.
- **Fallback parser:** `.proto` (8/8), plus some `.sh`, `.ps1`, `.py`, use `tree-sitter-language-pack`; `.proto` chunks have no names.
- **Vector guard (changed, UNIT_PROVEN):** `isValidEmbeddingVectorV1` accepted all-zero vectors and is the check at `build-eg2-index-batch-v1.mts` line 771; it now rejects them (also affects `enrich-packets-titles-summaries.mjs`). `node --test` passed. Stored vectors were not re-checked and no embedding was run.
- **Created but not wired:** `scripts/atlas/lib/structural-chunk-units-v1.mjs` + test (7/7 on fixtures only): collapses wrappers, expands to lines, picks parent or children, uses the shared LSP UTF-8 converter. Not run on repository files and no runner exists. Operator then supplied the audit script; keep or archive these is undecided.
- **Not done:** old-versus-new comparison against v4 snippets, delta manifest, parent-symbol records, generated-artifact parity with the sampler's `artifact_kind` (the audit script has its own path rules), v5 review set.
- **Checkpoint:** `.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json` SHA-256 `63934005...9244` before and after. No database, embedding, graph, cache or checkpoint writes; no database query was made in this step.
- [x] SPLIT-01 live receipt produced. This is measurement, not qualification.
- [ ] SPLIT-01A: fix or account for sidecar span drops (`CONSILIENCY_BYTE_SPAN_INVALID`) before any chunk population is called complete (sidecar change needs a restart to take effect).
- [ ] SPLIT-01B: parent/child selection with gap handling, then re-measure token budget and coverage; compare with v4 and write the delta manifest.
- [ ] SPLIT-02 stays blocked on 01A/01B. `canonical_chunk_id` stays null until the persistence owner assigns it.

### EG2 review artifact readback correction (2026-11-30)

- The latest `rg`-driven artifact refresh already produced the review candidates; do not create a duplicate set. Read-only inspection found `.tmp/review/domain-review-20261130/domain-draft-current-20261130.jsonl` has 48 candidates, all `UNREVIEWED`; 43 have `BINDING_EXACT` source/workspace lineage and 5 are `UNRESOLVED`. `proposedOntologyGroup` is advisory and `reviewedGroup`, reviewer, and review time are empty. These are category-review candidates, not gold labels.
- The separate `.tmp/review/eg2-human-review-set-20261130-v4/review.csv` has 240 retrieval-review examples. `decision`, `anchor_prompt`, `reviewer_id`, and `reviewed_at` are blank on all 240 rows. It is not the domain-classifier label set and cannot be counted as reviewed search judgments yet.
- **Next:** use these existing artifacts. First settle the canonical domain taxonomy, then blind-review the 43 lineage-qualified category rows; keep the 5 unresolved rows excluded. Separately complete the v4 retrieval judgments. Do not train on either set until human review is present and source-grouped evaluation can be built. No rows, examples, labels, databases, or services were changed in this readback.

### EG2 domain taxonomy reconciliation (2026-11-30)

- **Canonical owner identified:** `sveltekit-frontend/src/lib/server/atlas/domain-taxonomy.ts` defines the application's nine-domain v1 taxonomy (`auth`, `ui`, `retrieval`, `network`, `database`, `cache`, `agent`, `graph`, `ml`); the NES registry repeats the same nine IDs. Use this as the application routing vocabulary. The six-class evaluation script is a separate legacy experiment schema, not an interchangeable authority. The 10 stored EG2 `domain` values and 13 ontology groups also remain distinct.
- **Read-only mapping preview of 48 current candidates:** existing canonical names/aliases map 37 suggestions without inventing new labels: `frontend→ui` (9), `api→network` (7), `auth` (4), `cache` (7), `database` (5), `graph` (3), `retrieval` (2). Eleven suggestions have no exact canonical mapping: `gpu` (6), `test` (3), `devops` (2); keep these as abstentions pending an explicit reviewed taxonomy extension or human-approved mapping. All mappings are suggestions only; do not fill `reviewedGroup` automatically.
- **Next:** adapt the evaluation schema to the canonical nine-label vocabulary before collecting classifier gold labels; keep `UNKNOWN` for unmappable or ambiguous examples. Then blind-review existing binding-qualified candidates, expand the candidate pool to meet per-class floors, and run source-grouped held-out evaluation. No source, candidate, label, model, database, or service was changed by this reconciliation.

### EG2 detector-term alignment and classifier abstention (2026-11-30)

- **Changed, UNIT_PROVEN:** `domain-taxonomy.ts` now recognizes legacy classifier/evaluation names only where they map semantically to the existing canonical detector vocabulary: `retrieval_search→retrieval`, `graph_ontology→graph`, `ui_frontend→ui`, `storage_schema→database`, and `ml_inference→ml`. No new canonical class was added.
- **Changed, UNIT_PROVEN:** `domain-taxonomy-ml-bridge.ts` keeps model/profile identity strings separate from taxonomy normalization, verifies the sidecar's raw NB/LR consensus, and exposes only normalized canonical labels as shadow proposals. An agreed but unmappable class (for example `gpu`, `test`, or `documentation`) returns `UNKNOWN` with `CLASSIFIER_LABEL_OUTSIDE_CANONICAL_TAXONOMY`; `acceptedLabel` remains null and the deterministic detector result is unchanged.
- **Verification:** focused taxonomy and bridge suites passed **13/13** (`domain-taxonomy.spec.ts`, `domain-taxonomy-ml-bridge.spec.ts`). No live sidecar request, training, GPU inference, or durable write was performed.
- **Learning/ranking boundary:** existing logistic regression training uses scikit-learn's iterative solver; this change does not add a separate gradient-descent trainer. KMeans cluster features remain candidate/routing signals, not labels. Top-K semantic/lexical retrieval supplies candidates; PageRank may rerank only through the existing admitted-graph SearchRuntime path. This scoped audit did not establish a trained linear-regression relevance ranker or reviewed reward labels. Do not force `UNKNOWN` into a class, use weak detector labels as gold, or promote NB/LR consensus without reviewed labels and held-out calibration.
- **Next:** update the evaluation vocabulary and reviewer form to the canonical taxonomy without pre-filling proposed labels; separately qualify the EG2 top-K → exact AST/symbol → admitted graph expansion path. Train/evaluate NB/LR only on reviewed, source-grouped rows, and train a continuous linear scorer only from reviewed query/candidate relevance judgments. Keep PPR, KMeans, and concept candidates as derived reranking/features, never identity or authorization.

### EG2 -> AST -> import path probe + doc duplicate inventory (2026-11-30, Claude, read-only)

- **CREATED:** `scripts/atlas/probe-eg2-ast-path-readonly-v1.mts` (exact PG search, CPU q8 query vector from `:8094` against RTX document vectors, exact file bytes, stored AST else live `:8095` parse of the same bytes, symbol registry, relative/`$lib` import hop). Test script only: **not wired into SearchRuntime or any route**. No retrieval-quality claim.
- **Run** (5 queries x 5, all 15,304 TRT rows; `.tmp/review/eg2-ast-path-probe-20261130/all-rows-live-parse.json`, sha256 `5fde9db4b7acf554...`): 21/25 exact bytes, 4 files changed since indexing. 14 code hits: 9 yielded a symbol by byte range, 3 of those also a resolved file import, 2 hits matched the symbol registry at the same revision; no hit completed all of symbol + registry + resolved hop. Hypergraph not reached.
- **Stored code AST is stale:** 0 of 9,516 TRT code rows match an `atlas_ast_nodes` path directly (AST code paths are frontend-relative); 884 rows match with the `sveltekit-frontend/` prefix, only 4 rows (3 files) also with identical file hash. Of 507 `.ts`/`.svelte` files with prefix path matches, 504 match no tested hash variant; those AST rows are almost all 2026-07. The 887 same-bytes joins are only `.md` (509) and `.json` (378). This corrects the earlier suggestion to start from the 887.
- **Hypergraph:** `atlas_hyperedges` types returned were only `CONCEPT_PART_OF` 57,751 and `CONCEPT_BROADER_THAN` 5,051, no `packet_key`; ontology tuples and dynamic candidates 0 rows. No code relationships seen there.
- **App wiring gaps:** SearchRuntime selects EG2 only for IDs starting `embeddinggemma2`; stored ID is `semantic_768_eg2_trt_rtx_v1`; no EG2 registry/mapping rows found; `query-eg2-index-v1.mts` filters `embeddinggemma2-q8-code-retrieval-doc-v2`, which has 0 rows.
- **Doc inventory** (`.tmp/review/doc-duplicate-inventory-20261130/inventory.json`, sha256 `3c1bd7bb571fdf51...`): 10,055 tracked md/mdx/txt scanned (90.4 MB; archive/backup paths excluded). Exact duplicates 82 groups / 100 extra copies; whitespace-only 103 / 124. Identical content does not show a file is unused. Near-duplicate and superseded detection not run. Nothing merged, moved or archived.
- **Throughput record:** `eg2-index-batch-apply-1795931498598.json` (5,000 inserted): elapsed 4,396 s, `gpuEmbed` 246 s, `gpuGuards` 3,818 s. May predate later guard changes; re-measure before optimizing or buying GPU time.
- **Worker note:** the `:18094` worker seen at 15:43 reported max_batch 32 and no padded-token cap (not the launcher's 8 / 4,096).
- Checkpoint `63934005...` unchanged; no datastore, cache, GPU or service writes by these runs. Query vectors computed on CPU `:8094`.
- [ ] PATH-01 refresh code AST for current bytes (writes; needs approval) or keep query-time live parsing; define the explicit frontend/repo path namespace.
- [ ] PATH-02 finalize a query-executable EG2 representation/recipe and PG-first selection; the stored RTX ID is now recognized and fails closed, but query/document recipe compatibility and accepted row provenance remain unproven.
- [ ] PATH-03 persist revision-bound code relations (imports first) before any hypergraph expansion over code.
- [ ] DOC-DEDUP-01 reference-check the duplicate groups, then propose an archive manifest for review (archive, never delete).

### EG2 query-to-graph retrieval continuation (2026-11-30)

- **Changed, focused fail-closed routing:** SearchRuntime now recognizes the stored `semantic_768_eg2_trt_rtx_v1` identity as explicit EG2 for actor-grant enforcement. Go Retrieval recognizes the same ID but marks it non-query-executable; gRPC and HTTP requests for it return an EG2 representation-unavailable result rather than silently falling back to `semantic_768`. The stored RTX row recipe/provenance is not yet qualified for query-time pairing.
- **Verification:** `go test ./... -run 'TestResolveRepresentationEG2|TestHTTPCodebaseSearch'` passed; `npm test -- --run src/lib/server/retrieval/search-runtime.spec.ts` passed **29/29**. These are focused contract tests, not live retrieval proof.
- **Pipeline ownership/order:** Neo4j GDS remains the first durable graph-generation owner (community detection and global graph analytics) after current snapshot, exact source/AST relations, and graph admission. Per-query NetworkX PPR and reverse-graph CheiRank operate only on a bounded, revision-matched candidate subgraph; OBO tuple expansion/domain classifier and KMeans/SOM are candidate/routing hints only. Existing deterministic Top-K pagination owns bounded result pages. Query-conditioned 20x20 clustering is ephemeral unless a separately versioned corpus-level artifact is trained and admitted; it must not mint stable Qdrant tags by itself.
- **Projection boundary:** Qdrant Turbo8 point/tag upserts and TurboVec gRPC integration remain blocked until EG2 query/document recipe identity, source/workspace revisions, row-to-run provenance, stable point IDs, and exact PG18 readback reconcile. SearchRuntime remains the only fusion owner; PG18 remains canonical; Qdrant/Neo4j/Valkey/TurboVec are derived.
- **Live blocker readback:** Graphify status was `BLOCKED` / `NOT_SAFE_TO_PROJECT`; latest execution was stale and the graph admission report lacked current identity/revision/symbol/ordinal evidence. The current code AST to chunk probe found no complete symbol+registry+resolved-import path and the hyperedge store had ontology taxonomy edges only, with no code packet relations. No GDS run, graph write, queue/cache write, Qdrant upsert, or TurboVec mutation was performed.
- [ ] EG2-GRAPH-01 refresh or query-parse exact current source AST and persist/reconcile code relations through the existing admitted owner.
- [ ] EG2-GRAPH-02 execute admitted Neo4j GDS community/PageRank analytics and read back graph revision/checksums.
- [ ] EG2-GRAPH-03 run query-seeded NetworkX PPR/CheiRank on only the bounded, revision-qualified candidate subgraph; compare against no-graph baseline.
- [ ] EG2-GRAPH-04 connect OBO tuples, detector domain vocabulary, and unsupervised candidate cluster hints without promoting labels or relations.
- [ ] EG2-GRAPH-05 validate stable top-k forward/backward pagination and candidate identity parity.
- [ ] EG2-PROJ-01 prepare a no-write Turbo8/Qdrant projection receipt and align it with the actual TurboVec gRPC contract before any approved upsert.

### EG2 source-to-AST live-readiness probe (2026-11-30 16:29 PST, read-only)

- **MCP discovery:** `find_feature` returned `UNRESOLVED` with no evidence refs; `find_dependencies` returned `SOURCE_NOT_INDEXED` for `src/lib/server/retrieval/search-runtime.ts`; `build_agentic_rag_context` returned `LIVE_RETRIEVAL_UNAVAILABLE`, zero cards, and no fallback. These are discovery failures, not source-of-truth findings.
- **Embedding worker health:** `GET http://127.0.0.1:8094/health` returned model `onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx`, provider `CPUExecutionProvider`, 768D, 512-token limit, ownership `EXPERIMENT`. `GET http://127.0.0.1:18094/health` returned the TRT-RTX model, `mixed_provider_session=true`, `gpu_execution_proven=false`, `execution_proof_status=PROFILE_REQUIRED`, and `cutover_eligible=false`. No inference request was sent.
- **App probe:** `GET http://127.0.0.1:5173/health` timed out; this does not establish whether another SvelteKit route or the port itself is available.
- **Decision:** do not connect the CPU-Q8 query vector to RTX-labelled document vectors as a production SearchRuntime lane. First reconcile query/document recipe identity and row provenance; then use an admitted, profile-proven query encoder. The read-only AST probe remains the only observed source-to-symbol/import path, and it is not a production caller.
- No database, graph, Qdrant, Valkey, GPU inference, cache, or service lifecycle action occurred in this probe.

### EG2 retrieval gate refresh (2026-11-30 16:35 PST, read-only)

- **Exact command:** `node scripts/atlas/graphify-daily-discovery-v1.mjs status`. **Observed:** `status=BLOCKED`, `stale=true`, snapshot `sha256:891a8d9c8a8f656bb4bc553ae77b188f043263b1b8323bbc43f1784010e9c258`, 30,327 sources, workspace `sha256:c63620c45fca8a3f2b3f17a45876925b7c978d4330bff273821de0d51d29a55c`; audit verdict `NOT_SAFE_TO_PROJECT` (10/11 predicates below PASS). `recommendationReady=false`. Scope: read-only status.
- **Exact health probes:** `GET :8094/health` returned EG2 Q8 / `CPUExecutionProvider`, 768D, 512 tokens, `ownership=EXPERIMENT`; `GET :18094/health` returned EG2 TRT-RTX with providers RTX+CPU, `gpu_execution_proven=false`, `execution_proof_status=PROFILE_REQUIRED`, `cutover_eligible=false`. Scope: health reads only; no inference request.
- **App availability:** TCP port `:5173` accepted a connection, but `GET http://127.0.0.1:5173/` timed out. This does not establish why the app did not answer. No service was started or restarted.
- **Retrieval contract:** SearchRuntime currently requires `resolveEg2MrlProjectionBinding` before its EG2 Go dense lane; direct PG EG2 query exists only as a CLI probe using the CPU Q8 query encoder, which is not proven compatible with RTX-labelled stored rows. Therefore do not enable this lane or route its scores into canonical fusion yet.
- **Next acceptance path:** verify one identical query recipe/model against stored document recipe; qualify a small set of rows to exact current source file and unique chunk byte span; wire a read-only PG retriever through SearchRuntime for only that qualified representation; then attach exact-byte AST, symbol, and one verified relation before ACE ContextManifest. GDS/Neo4j refresh, Qdrant Turbo8 and TurboVec projection remain later derived stages.
- **No-write boundary:** no Graphify execution, GDS computation, PG/Qdrant/Neo4j/Valkey write, embedding inference, GPU lease, or lifecycle action occurred.

### SSL-01 / SSL-02 offline corpus + frozen baseline (2026-11-30, Claude)

- **CREATED:** `scripts/atlas/build-okf-self-supervised-examples-v1.py` (self-test 6/6), `python/atlas_okf_learning_colab/okf-self-supervised-example.schema.json` (separate from the reviewed-pair schema), `scripts/atlas/eval-okf-ssl-baseline-v1.py`. Reuses `resolveOkfDevPublishedCorpusV1`, the review sampler's secret screen and the pinned EG2 tokenizer.
- **Inventory:** 1,003 md/html/txt under `.okf/docs` and `docs/.okf` (33 whitespace-duplicate groups, 38 extra copies). Used: 88 published dev pages (88/88 byte hashes match) and 30 pinned pages (852/852 section hashes match). DSPy snapshots excluded: flat text with navigation, no section structure (`current` and `3.4.0` are separate corpora; any future use must share a split group).
- **Dataset** (use `-v2`; v1 had link-icon glyphs in anchors): `.tmp/review/okf-ssl-20261130-v2/examples.jsonl`, 632 rows, sha256 prefix `4162f8ac93c6c4f9facb06fe`, identical on replay; all rows schema-valid; 4/4 tampered rows rejected. Split 564/41/27 over 55/7/5 groups, 0 groups crossing. One group (NVIDIA cuBLAS) held 159 rows in v1. Rejections: short 348, navigation 286, ambiguous anchor 212, anchor leak 201, over 512 tokens 154, long 106, generic heading 63, no sections 21, duplicate 9, no heading 9, secret screen 3.
- **All rows:** `UNREVIEWED`, `license:null` (capture owners record none), `upload_allowed:false`, `reward:null`, not gold. Only heading->section pairs: API-contract, masked-fact and verified-relationship pairs are NOT implemented. No hard negatives.
- **Frozen baseline** (CPU q8 `:8094`, not the RTX recipe; test split not read; pool = 605 train+validation; one assumed positive; receipt `baseline.json` sha256 `3545694469ecad47...`). R@1 / R@10 / MRR, all 605: BM25 .250/.678/.396; SearchResult prompt 768 .514/.921/.664, 512 .501/.917/.657, 256 .484/.904/.639, 128 .398/.860/.563, 256 top-20 then 768 .514/.922/.662; CodeRetrieval 768 .468/.921/.629. Validation only (41 queries, 1 query = 2.4 points, noisy): BM25 .244/.610/.372; SearchResult 768 .317/.854/.488; CodeRetrieval 768 .195/.829/.397.
- **Reading:** for this documentation pool the SearchResult prompt ranked the paired section first more often than CodeRetrieval; 512 was close to 768; 128 was clearly lower. Not a relevance-quality or code-search result; no model was trained, so train rows are only extra diagnostic queries.
- **RL readiness:** `outcome_ledger` has 7 rows, 0 with `metadata.learningOutcome`, so 0 derived rewards. Bandit/DSPy policy learning is blocked on verified episodes.
- **Not started:** KMeans, SOM, LR, Gaussian/multinomial NB, ridge, bandit, DSPy, PageRank ablation, Colab training. No GPU, database writes (one read-only count), uploads, service changes or checkpoint change (`63934005...`).
- [x] SSL-01 (these two corpora) and SSL-02 (heading->section only).
- [ ] SSL-02b: record licenses per source; add other pair types and hard negatives; cap per-group share.
- [ ] SSL-03: freeze grouped dataset after 02b; keep test unread.
- [ ] RL-01: emit validator-backed `LearningOutcomeV1` rows from real task runs (writes; needs approval).

### MOCK-01 scan, fail-open vector paths and lane measurements (2026-11-30, Claude)

- **Scanner:** the operator-referenced download was not present on disk, so `scripts/atlas/scan-incomplete-code-stubs-v2.mjs` (+ test, 5/5) was written beside v1 (v1 and its spec unchanged). Exact byte spans/hashes on raw bytes, unique output under `.tmp/`, no confidence values, truncation/unreadable/excluded counts, literal-import reachability from SvelteKit entry files.
- **Receipt (use v2c):** `.tmp/atlas/stub-scan-production-review-v2c.json` sha256 `a1500e92806f1277...`. 24,784 unverified line matches (20,648 test paths; 650 import-reachable; 490 app source not reached; 2,970 unverified; 26 generated), not truncated. `v2` (and the identical `v2b`) are superseded: case-sensitive matching missed `// Mock` and `query_mock_ontology`. Inventory: 1 unreadable, 4 large/binary, 594 excluded paths.
- **Reachability:** 3,973 of 5,932 app source files reached; 1,959 not reached. **Not a delete or archive list** (computed imports, workers, tools and scripts are not followed).
- **Confirmed by code reading, not run:**
  - `routes/api/admin/batch-embeddings/embed/+server.ts` (admin): when `embedText` throws, a hash-derived 768-d vector is cached at `bifrost:packet:{key}` for 1 h and returned in the same response shape as a real one; later cache hits return it unmarked. Canonical persistence is closed there.
  - `lib/server/ace/tag-sync.ts:43` + `auto-tagger.ts`: a missing label embedding becomes a 768-d zero vector passed to pgvector/Qdrant/CouchDB mirrors; the pgvector upsert sets `embedding = EXCLUDED.embedding`, so it can replace a good vector. `auto-tagger` is imported by evidence upload and POI photo routes (and agent/MCP code).
  - `routes/api/recommendations/[userId]`: with no query, searches with a zero vector.
- **Dormant:** `graph-query-runtime.ts` labels `sidecars/ontology/oak_graph_helper.py` mock tuples `source: oaklib`, `asserted: true`; not import-reached (only its spec imports it). The other `fallback embedding` matches in evidence contract/producer/upload are rejection guards or comments.
- **SIMD correction to the MRL/statistical owner audit:** `run_dot_product` is implemented in `simd-bridge/cpp/lstm_gpu.cu` (CUDA, definitions at lines 127 and 212), not an AVX path. AVX2 source exists for MRL prefix renorm and NES LUT filter. This host reports AVX2, AVX512F, FMA3. No SIMD parity or throughput run here.
- **GPU:** `:18094` listening, 3,088 MiB free; newest `--check-worker` receipt is from 11-29. Checkpoint `63934005...` unchanged. No GPU inference, Firecrawl calls, datastore writes, archive moves or service changes.
- [x] MOCK-01 inventory (text-match level only). [ ] MOCK-02..10 not started.
- [ ] HARDEN-01 fail closed in the batch-embeddings route (no pseudo vector, no cache) and in tag-sync (skip the mirror when no embedding), with tests.
- [ ] HARDEN-02 check stores for already-written zero/pseudo tag vectors (read-only first).
- [ ] HARDEN-03 define the no-query behavior for recommendations; remove or fail the mock ontology path.

### SPLIT-01A — CRLF exact-span false rejection fix (2026-11-30)

- **Cause found:** `_span_matches_original` always normalized CRLF before comparing when the fallback flag was enabled. This rejected exact original CRLF content during the second validation pass, producing `CONSILIENCY_BYTE_SPAN_INVALID` for otherwise valid C++ include spans.
- **Change:** `python/miniforge_nlp_sidecar_v2.py` now compares exact bytes first and only tries CRLF-to-LF normalization after an exact mismatch. No source-span acceptance rule was relaxed: the normalized candidate still must match the original bytes under that explicit normalization.
- **Regression coverage:** added exact-CRLF acceptance, normalized chunker-content acceptance, and mismatching-content rejection in `python/tests/test_nlp_sidecar_v2_spans.py`.
- **Local verification:** `py -3.13 -m pytest python/tests/test_nlp_sidecar_v2_spans.py -q` → **13 passed, 0 failed, 3 warnings**. Direct local replay of `simd-bridge/cpp/cuvs_bridge.cc` at source SHA-256 `381e345813b5bf52e9b93c706486cdfae7095fd308fd0132625d938d2aa66110` produced 5 chunks, `syntax_status=CLEAN`, `scan_completeness=COMPLETE`, and no `CONSILIENCY_BYTE_SPAN_INVALID` diagnostics. `git diff --check` passed.
- **Live status:** the earlier live `:8095` parser reproduced the issue. It was not restarted; its post-fix behavior is unverified and remains a human-managed lifecycle action. Keep SPLIT-01A open until a permitted live refresh and read-only replay confirm the deployed parser.
- **No durable data writes:** no database, graph, Qdrant, cache, GPU, embedding, or checkpoint writes occurred.
- **Receipt:** `.tmp/review/ast-span-crlf-fix-20261130.json`.

### P0 — Historical EG2 batch bottleneck and preservation recheck (2026-11-30)

- **Profile result (PARTIAL, historical):** the retained 5,000-row APPLY receipt reports 4,396,233 ms elapsed (73.27 min); `gpuGuards` 3,818,483 ms (63.64 min; 86.86%); `gpuEmbed` 246,109 ms (4.10 min; 5.60%); `sourceValidation` 26,336 ms (26.34 s; 0.60%); `pgRead` 8.96 s; 625 embed requests, 79 VRAM checks, 5 parity checks, and zero busy pauses. The receipt remained `PENDING_GPU_VERIFICATION` and its run record also remained pending, so this is throughput telemetry, not accepted GPU provenance.
- **Interpretation correction:** source validation was not the 64-minute bottleneck. The slow bucket is the pre-batch `beforeBatch` guard path (slot admission probe plus periodic VRAM probe). The historical run does not retain nested probe timings, so it does not prove that PowerShell, `/slots`, or a specific probe caused the delay. Current helper code has nested timing counters; keep them in any future authorized canary report.
- **Preservation recheck (PROVEN for these local artifacts):** the frozen 201,528-entry manifest still hashes to `62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`; checkpoint hash remains `63934005b78d9e25df14754bce146241e6b0736970f12c6fbe628d4a69d69244`, with the same manifest, representation `semantic_768_eg2_trt_rtx_v1`, model revision `eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd`, and `lastId=137042fb-3f53-479e-8ea0-12cb7f0e3cba`.
- **Admission remains BLOCKED:** current read-only Graphify status is stale (`snapshotRevision=sha256:891a8d9c…`, 30,327 sources) and `NOT_SAFE_TO_PROJECT` (10/11 predicates below PASS). This does not invalidate the preserved manifest/checkpoint, but it prevents graph projection/admission.
- **Next:** do not optimize or weaken admission from aggregate data. At the next separately admitted canary, retain nested guard timings and compare them against all existing stage counters. Continue with AST-to-symbol exact revision identity and EG2 registry-to-SearchRuntime wiring before clustering/training.
- **No actions:** no database/cache/graph/Qdrant writes, embedding inference, GPU lease, checkpoint update, or service lifecycle action occurred.
- **Receipt:** `.tmp/review/eg2-historical-batch-bottleneck-audit-20261130.json`.
- **Adversarial checkpoint probe:** the current manifest/representation/model identity was accepted; an in-memory checkpoint copy with a substituted manifest SHA was refused as `EG2_CHECKPOINT_IDENTITY_MISMATCH`. No checkpoint file was modified.

### HARDEN-01 fail-closed fixes + HARDEN-02 read-only check (2026-11-30, Claude)

- **Changed, UNIT_PROVEN, not run live:** `routes/api/admin/batch-embeddings/embed/+server.ts` no longer builds a substitute vector (`generateFallbackEmbedding` removed). New and cached values must pass the existing `requireDocumentEmbeddingV1` (768, finite, non-zero); otherwise a cached value is ignored, and an unusable new one returns 503 `EMBEDDING_UNAVAILABLE` with nothing cached (error text not leaked on this path; the outer 500 path is unchanged).
- `lib/server/ace/tag-sync.ts::mirrorTags`: no zero fallback; a missing or unusable embedding writes to no store (CouchDB included) and counts as `failed`. Consequence: during an embedding outage those tags are not saved at all.
- **Verification:** 4 spec files 25/25 (new `tag-sync.fail-closed.spec.ts`; route spec extended); `check:fast` 2,194 files, 0 errors, 7 warnings. No live request.
- **HARDEN-02:** `public.document_tags` does not exist in `legal_ai_db`; Qdrant `document_tags` has 0 points. So no bad tag vector is stored in either, and the earlier "can overwrite a good vector" statement described the SQL only: in this database that insert cannot succeed. Why the table is missing, and whether another environment has it, is not checked. Redis `bifrost:packet:*` entries not inspected (route TTL 1 h). A non-zero substitute vector would still pass the validator.
- **Deferred to last (operator):** glyph diffusion. `glyph-diffusion-service.ts` uses `generateMockEmbedding` labelled `text-encoder-v1`; searches of app source, tests and scripts showed only the `/api/glyph/generate` route and a mocked route spec referencing it. Not removed.
- [x] HARDEN-01. [x] HARDEN-02 (PostgreSQL + Qdrant tags). [ ] HARDEN-03 recommendations no-query behavior and mock ontology path. [ ] PATH-02. [ ] GLYPH-01 (last): keep, make fail closed, or archive.

### EG2 lease freshness and worker binding hardening (2026-11-30 local)

- **IMPLEMENTED, UNIT_PROVEN; not live-proven:** tightened the existing GPU lease validator and wired lease identity through the existing manager, governed launcher, RTX Python worker, and EG2 batch builder. A usable lease now requires an owner match, unique lease ID, positive generation, GPU UUID, worker instance ID, timezone-aware grant/expiry timestamps, a maximum 120-minute duration, and a non-expired grant. The batch builder rechecks lease identity before each inference batch and checks GPU UUID and worker response identity. The server refuses RTX session loading without its bound current lease and checks again on health/tokenize/embed requests. Legacy grants without expiration or identity remain blocking; no silent renewal or takeover was added.
- **Launcher reconciliation:** local governed launcher already uses the required `GEMMA2_MAX_TOKENS=512`, `GEMMA2_MAX_BATCH=8`, `GEMMA2_MAX_PADDED_TOKENS=4096`, strict TensorRT-RTX mode, no CPU fallback, one ORT worker, and repository-root `PYTHONPATH` for the DuckDB ARPC helper. No competing launcher was introduced.
- **Current read-only status:** `.tmp/atlas/gpu-vram-lease.json` says `GPU_LEASE_GRANTED` for `eg2-trt-rtx-18094`, but `expiresAt`, `generation`, `leaseId`, `gpuIdentity`, and `workerInstanceId` are absent/null. Its stored `grantedAt` is `2026-11-30T23:43:03.1912106Z`; at observation it was not future-dated, correcting an earlier timezone misread. `:18094` still has a listener; the observed health reported `gpu_execution_proven=false` and `PROFILE_REQUIRED`. `:8090/slots` did not answer within the read-only probe timeout. The current lease therefore cannot authorize the existing worker or a new run. No worker was stopped or restarted.
- **Verification:** `node --test scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs scripts/atlas/build-eg2-index-batch-v1.apply-gate.test.mjs` -> **27/27 passed**; `py -3.13 -m pytest python/tests/test_eg2_multimodal_bridge_contract_v1.py -q` -> **8 passed, 1 skipped**; `Invoke-Pester -Script ./scripts/test-manage-llama-8090-vram-guards.ps1 -PassThru` -> **10/10 passed**; PowerShell parser checks passed for the manager, guards, and governed launcher; `py -3.13 -m py_compile scripts/atlas/gemma2-onnx-embed-server-v1.py` and scoped `git diff --check` passed.
- **Status boundary:** this proves code and isolated refusal/contract behavior only. It does not prove a fresh lease can be issued on the current live stack, that the running worker is bound to it, TensorRT-RTX node placement, CPU/GPU parity, an 8-input canary, a finalized profile, or production admission. Do not invoke `admit-gpu`, `release-lease`, the launcher, worker, or builder until the existing worker lifecycle is reconciled and separate GPU/task/source authorization gates pass. Preserve the manifest, checkpoint, historical vectors, and running services.
- **Receipt:** `.tmp/review/eg2-lease-contract-hardening-20261130.json`.
- **Fresh read-only recheck (2026-11-30 local, manager timestamp `2026-12-01T01:39:53.7566354Z`):** `:8090` is `VERIFIED_STOPPED` with 3,804/8,192 MiB free, but admission is `admissible=false` / `EXISTING_LEASE_ACTIVE:eg2-trt-rtx-18094`; the lease still lacks expiry and binding fields. Separately, `:18094` is listening as PID 37964. Its live health remains `status=ok`, EG2 TRT-RTX / ORT 1.32.0, `gpu_execution_proven=false`, `PROFILE_REQUIRED`; the running process returns null for lease validity, lease ID, generation, GPU identity, and worker binding. The manager reports graceful `:8090` release unsupported (`INFERENCE_DRAIN_AND_GRACEFUL_SHUTDOWN_NOT_IMPLEMENTED`); it cannot be used to safely reconcile the active EG2 listener. No lifecycle command was run.
- **Next operator gate:** keep both processes and the lease file unchanged. The operator must reconcile the already-running `:18094` process using an approved graceful lifecycle path before replacing the legacy lease. This checkout currently has no supported drain-and-shutdown flow; do not release or overwrite the lease, and do not run the launcher, worker, `--check-worker`, or `--apply` until that owner is available and current task/source authorization is independently satisfied.

### EG2 next 5,000-row cohort preparation (2026-11-30 local)

- **DRY_RUN, source check passed:** reran the existing `build-eg2-index-batch-v1.mts` against the frozen manifest `sha256:62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741`, existing representation/model revision, compile receipt, and saved checkpoint. The next **5,000** manifest entries all matched their current source bytes; 0 were already present in this representation. Timing: PG read 8.27 s, source validation 8.70 s, total 16.99 s. Batch size remains 8 for eventual inference.
- **Preservation:** existing checkpoint `.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json` remains SHA-256 `63934005b78d9e25df14754bce146241e6b0736970f12c6fbe628d4a69d69244`, last ID `137042fb-3f53-479e-8ea0-12cb7f0e3cba`. The dry-run receipt reports `writesPerformed=false`, `inserted=0`; it used no embedding request. Receipt `.tmp/review/eg2-index-batch-dryrun-1796089593447.json`, SHA-256 `217eee5567f00d05b6b6a932e9adcc3caf4b8324284f93667c947b8a0d83a594`.
- **Still blocked from inference/apply:** `:18094` PID 37964 is the unbound legacy worker, GPU execution remains `PROFILE_REQUIRED`, and the old active lease prevents issuing a new one. This dry-run establishes source readiness for the next 5,000 manifest entries only; it does not establish current workspace admission, task-scoped write authority, accepted GPU execution, or permission to persist vectors. Preserve the existing manifest/checkpoint and do not start a parallel worker.
- **Receipt:** `.tmp/review/eg2-index-batch-preflight-20261201.json`.

### Recommendation flow trace + four fixes (2026-11-30, Claude)

- **Screen flow:** `RecommendationWidget` -> `POST /api/recommendations` -> job in Valkey -> background: query embedding, Qdrant `legal_documents`, graph/`evidence_items` (case only), PG tag lane -> ranker -> `rec:result` -> polling. No language-model prompt found in either flow. `/api/recommendations/[userId]` has no app screen caller found; it requires a UUID while `users.id` is integer, and its Qdrant query omits the `content` vector name (matching read-only probe: HTTP 400; named: 200). Not fixed.
- **Changed, UNIT_PROVEN, no signed-in live run:** (1) job results only for the creator, other users get the missing-job 404; (2) a case is required: without one nothing is enqueued or searched and the widget shows "Choose a case to see recommendations."; the document search also refuses to run without a case filter (`case_id` is applied as a Qdrant `must` match); (3) tag lane replaced the nonexistent `legal_documents.case_id` read with fail-closed `metadata->>'case_id'` + array `metadata->'tags'` (query valid read-only on live PG18); save methods now rethrow and send only UUID or null to uuid columns, raw ids kept in metadata; (4) new `ml/recommendation-keywords.ts` (exact query slices: quoted, statute, case citation, date, identifier, negation, term; cap 20), merged with supplied tags in the route. Full query still embedded. DSPy/RL off. No schema change.
- **Verification:** 6 spec files, 28 passed, 9 todo; `check:fast` 2,194 files, 0 errors, 7 warnings.
- **Data limits:** the 3 `legal_documents` rows have empty `metadata` and no app writer for the table was found, so the tag lane returns nothing until rows carry `case_id` and `tags`. 4 of 8 Qdrant `legal_documents` points have `case_id`; points without it are no longer returned. No case-name or legal-phrase list yet. Keyword effect on relevance not measured.
- **Open:** ranker reads `users.practice_area`/`jurisdiction` (absent); `[userId]` route repair or removal; signed-in end-to-end run; `track` route case-ownership not reviewed; who should write document-to-case links (schema decision).

### SPLIT-01 local structural-unit replay (2026-11-30, read-only)

- **Added helpers:** `scripts/atlas/split_01_units_driver_v1.mjs` connects the existing `structural-chunk-units-v1.mjs` owner to a local reparse runner; `scripts/atlas/run-split-01-units-readonly-v1.py` invokes the checked-out `miniforge_nlp_sidecar_v2.ast_chunk` directly, verifies source bytes against the full SPLIT-01 audit receipt, and token-counts with the pinned EG2 tokenizer. The receipt contains metadata/spans/counts only, has no canonical chunk IDs, and records no datastore or GPU writes. It is not a live `:8095` replay or a comparison to PG18 v4 snippets.
- **Current local measurement:** 115 same-revision files reparsed; 22 source files changed since the base audit and were skipped. The 115 files produced 1,954 selected units: 196 complete-declaration candidates, 75 structural subchunks, 1,643 fallback units, and 40 units still above the 512-token cap. Selected spans had 0 invalid byte spans and 0 overlaps. The sidecar emitted 0 `CONSILIENCY_BYTE_SPAN_INVALID` diagnostics and 963 LF-to-original-byte remap diagnostics. Twenty files have recovered parser errors; 3 scans are partial. The CRLF fix is locally exercised, but the live service remains unverified.
- **Unresolved chunk integrity:** all 71 oversized-parent splits leave non-whitespace gaps; summed gap length is 113,277 bytes across parent records (nested parent gaps can overlap). The selected spans cover 470,312 / 779,400 non-whitespace source bytes (60.34%) in this sample. The 2,742 comparison spans come from the earlier parser audit receipt, not persisted v4 chunks. These results do not qualify a review sheet or any indexing input.
- **Verification:** helper tests **8/8**; `python/tests/test_nlp_sidecar_v2_spans.py` **13 passed**; Python compile and Node syntax checks passed. Full replay receipt `.tmp/review/split-01-units-local-20261130b/receipt.json`, SHA-256 `f9454efa3f15fda8512bc6be2513aac73dba7edbd307c07b0fc25da3063bc5fb`, bound to source-audit SHA-256 `bdb28ec51429bb4f42183574535e1a0889907fc4636ba9e7d49e5851a45928f7` and tokenizer SHA-256 `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4`.
- **8K planning cap update:** the read-only runner now defaults to 8,192 tokens and documents in code that this is the EG2 context ceiling for coverage planning, not an activated GPU limit. The current governed RTX v1 profile remains 512 tokens; any 8K inference must use a distinct representation/checkpoint identity and an adaptive batch/padded-token budget requalified on the GPU. On the same 115 unchanged files, the 8K proposal produced 1,593 units, with 2 still over cap (11,284 and 16,433 tokens), 1 split parent with a non-whitespace gap (3,751 summed gap bytes), 0 invalid spans/overlaps, and 69.42% non-whitespace byte coverage (541,090/779,400). Twenty files still have parser errors and 3 scans are partial. The 2,742 baseline spans are still parser-audit spans, not persisted v4 snippets.
- **Indexing and analysis order:** first qualify a refreshed, source-bound manifest for the entire admitted code/document corpus while preserving the existing 201,528-entry manifest and checkpoint; do not broaden this to `node_modules`, environments, `.tmp`, or generated artifacts without source admission. Persist accepted EG2 vectors in the existing PG18 table, read them back by exact source/revision/representation, and prove agentic dense retrieval through the existing SearchRuntime/ACE path. Then run the existing adaptive FSM and statistical/MLP tournament as a read-only candidate-analysis stage on accepted vectors; keep KMeans/SOM/PageRank as derived candidate features. Qdrant/TurboVec and Neo4j/GraphRAG remain downstream projections, not prerequisites for the first PG18 embedding cohort.
- **8K receipt:** `.tmp/review/split-01-units-local-8k-20261130/receipt.json`, SHA-256 `09814eef29a0efc4d7a94d9913241e65dd00c2f57c9e715a35ff2fc0c5fb14bf`, source audit SHA-256 `bdb28ec51429bb4f42183574535e1a0889907fc4636ba9e7d49e5851a45928f7`.
- **Status:** helper is created and fixture-tested; local reparse is measured, not `LIVE_PROVEN`, `INDEX_ELIGIBLE`, or production-admitted. Keep SPLIT-01A open until the deployed sidecar is independently refreshed and read back; keep SPLIT-01B and SPLIT-02 blocked until every proposed unit fits the cap, gap coverage is resolved, parser failures are handled, and the persisted-chunk comparison is run. No database, GPU, cache, graph, Qdrant, service, or checkpoint action occurred.

### Signed-in live recommendation run + build checklist (2026-11-30, Claude; operator approved)

- **Run:** dev bypass user 1, case `b8fbe1be-dad0-4986-b51d-b28338acd71a`, query "breach of contract damages not covered". No case: `CASE_REQUIRED`, no job. With case: job `2f150968-6214-4cdb-a271-23f63bcd7407`; the creator poll returned **404** after 12.1 s. Unknown job: 404 `not_found`.
- **Cause (regression from the ownership fix):** the complete and both failed writes of `rec:job:*` dropped `userId`. **Fixed**, with specs that read the records the route writes (completion, embedding failure, ranking failure). 6 files, 30 passed, 9 todo; `check:fast` 0 errors / 7 warnings. **Live re-run not done.**
- **Stored result (read-only GET):** 2 candidates (rag 0, graph 2, tags 0): ready `eac3b5a6-...` 0.470, potential `7ee7422b-...` 0.320; both are `evidence_items` points whose `case_id` is the test case. Why the 3 case-matching `legal_documents` points returned nothing was not examined.
- **Saved data:** `user_interaction_history` for user 1 went 316 -> 317 (one `view` row, this case, first result). The earlier "no rows in estimates" came from `n_live_tup` and was wrong. Server logs were not read; queued overflow persistence was not read back.
- **Checklist (14 core items; live-proven 3/14):** live: case required; case access allowed for owner; case evidence/graph search. Partial: ranking ran (profile columns missing); saving (`view` only). Unit only: input checks; job creator-only (re-run pending); keyword rules. Missing/not working: EG2 query embedding; EG2 vectors for `legal_documents`/`evidence_items`; document search (0 results); tag data; widget browser display; reviewed relevance evaluation. Later by operator decision: MLP/FSM alignment; DSPy and RL off.
- **EG2 rule:** query and document vectors must come from the same EG2 representation. Do not change only the query model. Needs separate EG2 vectors (writes, approval).
- [ ] REC-01 re-run live test. [ ] REC-02 explain document-search zero. [ ] REC-03 EG2 representation for the two legal collections (side by side). [ ] REC-04 browser widget test. [ ] REC-05 tag/case link writer. [ ] REC-06 reviewed query set, EG2 vs current. [ ] REC-07 profile columns.

### REC-03 scaffold: EG2 case search, wired behind a profile flag (2026-11-30, Claude)

- **CREATED + WIRED (off by default):** `ml/recommendation-eg2-lane.ts` (+4 tests): SearchResult query prompt, collections `legal_documents_eg2_768_v1` / `evidence_items_eg2_768_v1`, required `case_id` filter, rechecks case, representation `legal_semantic_768_eg2_q8_doc_v1` and model revision, no fallback to other-model vectors. `POST /api/recommendations` uses it for the document lane only when `RECOMMENDATIONS_SEMANTIC_PROFILE=eg2`. The graph/evidence and tag lanes are unchanged, and the job still computes the current query embedding for them and for ranking: this is not an all-EG2 flow.
- **CREATED:** `scripts/atlas/build-legal-eg2-projection-v1.mts` (PLAN default; `--embed` no writes; `--apply` needs `LEGAL_EG2_APPLY_AUTHORIZED=1`, new collections only, readback). PLAN: legal_documents 8 -> 4 eligible (4 lack case_id; 3 of the 4 use preview text); evidence_items 394 -> 5 eligible (389 have no preview/full text), all preview.
- **Verification:** 7 spec files, 34 passed, 9 todo; `check:fast` 0 errors / 7 warnings; apply without permission refused; target collections do not exist (404).
- **BLOCKED:** `--embed` fails `EMBEDDINGGEMMA2_ONNX_8094_IDENTITY_MISMATCH`: live `:8094` health returns no `artifacts`/`instance_id`; the container env has no `GEMMA2_REPORT_ARTIFACT_HASHES=1`. Whether setting it (and loading the current server script, modified 11-30 17:31) is enough is unverified. Restart/recreate is Docker = operator only. Guard not weakened.
- [x] REC-03a scaffold + wiring (unit). [ ] REC-03b identity-reporting :8094. [ ] REC-03c embed-only pass, then approved apply. [ ] REC-01 live rerun (still pending approval). [ ] REC-02 document-search zero.

### EG2 adaptive token batching + video lane status (2026-11-30)

- **Why adaptive batching:** EG2 is available on-device, but larger token limits change truncation behavior and the embedding recipe, while padding drives inference cost by the longest sequence in each batch. The existing ordered 5,000-row cohort and checkpoint must remain stable. The builder now plans bounded consecutive microbatches from actual tokenizer counts, preserving row order and binding each request's vectors to its own request ID and execution receipt. It is a token/padding-budget scheduler; it does not estimate VRAM dynamically, recover from CUDA OOM, or qualify a new engine shape by itself.
- **CREATED + WIRED:** `planAdaptiveTokenBatchesV1` in `scripts/atlas/lib/eg2-reembed-batch-v1.mjs`; `--max-tokens` handling and per-request planning/provenance in `scripts/atlas/build-eg2-index-batch-v1.mts`; matching worker profile limits in `scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1` and `scripts/atlas/gemma2-onnx-embed-server-v1.py`. Limits enforced are tokenizer context ceiling, worker max batch, and worker padded-token budget. The default remains the existing 512-token / batch-8 / 4,096 padded-token profile.
- **Recipe isolation:** any non-512 profile requires a representation ID suffix matching `_ctx<N>`; for example, an 8,192-token profile must use a distinct `_ctx8192` representation and independent checkpoint. Its worker must advertise the same context and limits, and the CPU parity reference must match the profile. The launcher also requires `MaxChars >= 4 * ContextTokens`; an 8,192 profile therefore needs at least 32,768 characters. Do not treat the audit's 8K planning ceiling as an indexing authorization or proven RTX capacity.
- **UNIT_PROVEN / static checks:** EG2 builder, write/admission guards and adaptive scheduler tests: 66 passed, 0 failed. Python bridge/serving contract tests: 13 passed, 1 skipped. Python compile, PowerShell parse and TypeScript transpile passed. A no-side-effect probe using the existing 512 representation with `--max-tokens=8192` refused before manifest/worker access with `EG2_CONTEXT_PROFILE_REQUIRES_VERSIONED_REPRESENTATION_ID`. Targeted `git diff --check` passed; repository-wide diff check still reports trailing whitespace in unrelated generated `simd-bridge/cpp/build-x64-cuda/CMakeFiles/CMakeConfigureLog.yaml`.
- **Not EXECUTION_PROVEN:** no embedding request or inference batch ran. The last live status reported the :18094 worker without a valid bound lease and `gpu_execution_proven=false`. Do not claim adaptive VRAM fit, TensorRT operator placement, parity, or a completed cohort. Existing checkpoint and stored vectors remain untouched in this validation.
- **Video embeddings (separate existing owner):** `sveltekit-frontend/src/lib/server/features/evidence/video/durable-video-analysis-v1.ts` routes sampled frames to `embedEvidenceImageViaEg2WorkerV1`, audio segments to `embedEvidenceAudioViaEg2WorkerV1`, transcript text to `embedEvidenceTextViaEg2WorkerV1`, and persists through `persistEvidenceMultimodalVectorV1`. This is the evidence-media lane, not the codebase cohort table or a native temporal video-window encoder. Existing code proves wiring only; this turn did not run video inference or verify live persistence/retrieval.
- **Next gates:** qualify source-bound chunks (the 8K audit still has parser errors, partial scans, over-cap units and incomplete byte coverage); reconcile worker lease/identity through its existing owner; establish a separately admitted 8K profile and measure peak VRAM before larger-context inference; then run the small accepted canary, verify finalized ORT GPU profiles and same-input CPU parity, and only afterward resume the saved cohort under row-level receipts. Keep PostgreSQL canonical; run the existing SearchRuntime/ACE path before Qdrant, TurboVec, KMeans/SOM, graph or GAN projections.

### Vision and video semantic-search integration plan (2026-11-30, PROPOSED)

- **Existing owners to reuse:** `sveltekit-frontend/src/lib/server/features/evidence/video/durable-video-analysis-v1.ts` already validates evidence/case/source revision, probes and samples video, stores derived frame artifacts with hashes and timestamps, runs frame detection/OCR, and routes sampled frame, audio-segment, and transcript embeddings through the existing EG2 adapters into `evidence-multimodal-vector-persistence-v1.ts`. Existing SAM2 mask and Depth Anything producers remain their own derived-artifact owners. Do not add another media store, embedding table, or competing video queue.
- **CREATED/WIRED status boundary:** Current source establishes the above wiring, not a complete production upload-to-cross-modal-search run. The persistence modality union includes `video_window`, but the durable video path inspected here does not emit a native video-window embedding. Keep frame/image, audio, transcript, and any future joint video-window representations distinct in provenance and receipts.
- **Recommended staged pipeline:** (1) keep original video immutable in SeaweedFS and bind evidence ID, case ID, SHA-256 source revision and analysis job; (2) reuse PTS-preserving bounded frame/audio extraction; (3) run current EG2 frame/audio/transcript embeddings through the existing multimodal worker and persistence contract; (4) run YOLOX on the bounded sampled frames and persist detections as proposals; (5) schedule SAM2 only for admitted/query-relevant frames using YOLOX boxes where suitable, saving masks through the existing SAM2 writer; (6) run Depth Anything on selected frames only and bind depth artifacts to the same frame/source/model revisions; (7) build editable scene/graph projections only from those revision-bound artifacts, preserving their derived/non-factual status.
- **GPU scheduling on an 8 GiB card:** Enforce one admitted heavy GPU stage at a time through the existing shared GPU lease/admission owner. Each pass must verify lease generation, GPU identity, worker identity, expiry and bounded memory; write a stage receipt; release gracefully; then read back release before admitting the next stage. Avoid loading EG2, SAM2 and Depth Anything concurrently. If a lease/lifecycle owner cannot release cleanly, do not force-evict or start the next process. This proposal does not establish current lease availability or fit any model in VRAM.
- **Clip windows and context:** 30–45 second windows with 5-second stride are candidate sampling parameters, not qualified defaults. Google documents one shared 8,192-token context for interleaved modalities: default video frames cost 140 tokens/frame and audio 25 tokens/second; therefore a nominal 45-frame plus 45-second audio window uses about 7,425 tokens before text and protocol overhead. The official processor documentation also describes frame sampling/capping controls; size each actual request from the pinned processor's returned/observed token counts, leave headroom, and reduce frames/audio duration adaptively. The current local ONNX/TensorRT worker path has not been proven to encode a joint video window, so first preserve the existing separate frame and audio vectors. A future joint-vector representation needs an explicit new preprocessing/representation revision and cross-modal evaluation.
- **MRL policy:** Keep qualified 768D vectors as the exact reference. A separate 512D/256D MRL challenger may use the model's trained prefix and renormalization, but it needs its own representation ID, vector set, same-query/document recipe and Parent Atlas Recall@K/MRR evaluation. The model-card benchmark score at 256D is not a guarantee of 95% retrieval quality on legal video evidence. Do not mix dimensions or model builds in a collection/lane without explicit representation filtering.
- **Artifacts and ACP/A2A:** Reuse source-bound object keys and stage receipts. Bind each output to `task_id`, evidence/case IDs, source SHA/revision, analysis revision, frame index and original PTS or clip start/end PTS, model/checkpoint hash, preprocessing revision, output artifact/vector hash and execution provider. ACP/A2A messages should carry bounded task/action descriptors and immutable artifact references, never raw video, tensors, or hidden model state. Recheck case/task authorization at execution and retrieval; a task ID is correlation, not source authority.
- **SVD remains an evaluated proposal:** SVD/residuals over frame embeddings or depth maps may nominate candidate frames for review, but cannot automatically suppress SAM2/depth work until it beats uniform/motion baselines on a reviewed set. Camera motion, scene cuts, occlusion and depth flicker can dominate low-rank residuals. Keep original sampled observations and PTS; do not treat a low-rank approximation as semantic truth.
- **Vision evaluation gates:** use reviewed video queries with temporal ground truth. Measure cross-modal Recall@10, MRR and nDCG for text→video/frame, image→video/frame and audio→video/frame; temporal localization error (PTS delta), frame/window precision and recall, detection AP/recall, mask IoU on reviewed masks, depth relative-order/error on suitable reviewed scenes, artifact/vector revision mismatch count, replay/idempotency, p50/p95 latency and peak VRAM/RAM. Require zero cross-case/authorization leakage and exact original-source/hash/PTS resolution. The pasted legal-search metrics also apply: preserve negation, citations and exact spans where transcript/OCR text is retrieved.
- **Next order:** VISION-01 map existing durable queue/task and GPU admission owners; VISION-02 run a read-only one-fixture stage-lineage audit; VISION-03 qualify sequential lease-bound EG2/YOLOX/SAM2/depth passes on the same short fixture and measure peak VRAM/release; VISION-04 test current frame/audio retrieval against reviewed temporal labels; VISION-05 evaluate native joint video-window encoding and MRL separately; VISION-06 only then connect admitted outputs to SearchRuntime/ACE and rebuildable Qdrant/graph projections. No model load, inference, database/Qdrant/Valkey write, task enqueue, or service change occurred while recording this plan.

### REC-03b: why :8094 fails the identity check (2026-11-30, Claude)

- **Cause (corrects the REC-03 note):** the running container holds the old 150-line server (sha256 ea75c0a2...), built into the image 2026-11-16. The repo server is 946 lines and reports `artifacts`/`instance_id`. A restart or env change cannot fix this; the image must be rebuilt.
- **Second blocker:** `Dockerfile.dockerignore` excluded two files the Dockerfile copies (`eg2_serving_contract_v1.py`, `duckdb_bytea_rpc_packet_v1.py`), so a build would fail. FIXED (two allow lines). Not built.
- **Compose:** `ORT_WORKERS` 4 -> 1, matching the running service. 4-worker memory is unmeasured (offline test skipped: 1.2 GiB host RAM free).
- **Offline preflight (repo script in-process, host ORT 1.27.0, compose env, no port):** 7/7 identity checks match the executor pins; cosine vs running service 1.0 on 15- and 20-token inputs; 609-token input 0.995685 at limit 1024 and 1.0 at limit 512 (old server truncates at 512). 36 related pytest tests passed; `compose config` valid.
- **Open:** inputs over 512 tokens will embed differently after the rebuild, and `modelRevision` does not encode the token limit. Baked-in server script is uncommitted work (sha256 5fea2113...). `msgpack` is not in the image: binary (ARPC) responses would return 503; the index builder asks for them only with `--binary-embed-response`, which requires the GPU worker.
- [ ] REC-03b rebuild + recreate (Docker = operator or explicit permission). Real image build and live identity are NOT proven.

### VISION-01 read-only owner and scheduling audit (2026-11-30)

- **Queue owner:** `video-ingest-service.ts` stores the original evidence and calls existing `analysis-jobs.enqueueJob` with `jobType: upload_pipeline`, evidence ID, case ID and a JSON result containing object key/bucket, source SHA, filename/content type and uploader. `analysis-jobs.ts` persists/claims jobs in PostgreSQL; `analysis/worker.ts` configures `upload_pipeline` concurrency 1; `queue-worker.ts` dispatches video work to `processCanonicalVideoAnalysisV1`.
- **Task identity gap:** the video request and consumer pass `analysisJobId`, evidence ID, case ID, uploader and source revision. No `taskId`/`task_id` was found in the video enqueue payload or `CanonicalVideoAnalysisV1Input`. An analysis job UUID is not a Kanban task ID. The existing durable queue is the right queue owner, but the task binding, authorization recheck and stage-level task receipt are not wired. Do not create a parallel queue. Add a Kanban task reference only through a validated existing task/authorization contract; task ID is correlation and cannot grant evidence access.
- **What the concurrency setting proves:** `upload_pipeline` concurrency 1 and PostgreSQL `claimBatch` provide a bounded job slot for that configured worker. They do not coordinate other services/processes or prove exclusive GPU ownership. This is not the cross-process GPU lease.
- **Device correction:** repository `python/atlas_yolox_nano_v1.py` explicitly runs YOLOX-Nano with ONNX Runtime CPU. The EG2 image/audio/text adapter creates CPU sessions by default in the application process; its optional RTX selection is a separate explicit provider path and is not proven for video here. `atlas_sam2_silhouette_runner_v1.py` supports a selected device, and `atlas_depth_anything_worker_v1.py` can load to CUDA when configured, but I found no shared lease acquisition/verification in the inspected video queue/producer callers. Therefore the proposal should schedule only the actual CUDA stages under the shared GPU owner; CPU YOLOX/EG2 can run outside that exclusive GPU lease subject to RAM/CPU limits.
- **Status by stage:** source/evidence queue = existing owner and wired; task_id propagation = missing; CPU YOLOX detection = existing implementation and video caller, GPU use not claimed; EG2 frame/audio/text = existing application adapters and video caller, default CPU; SAM2/depth = separate executable producers, not proven as query-triggered video stages under a shared lease; native joint video-window vector = contract modality exists, producer/encoder path unproven; cross-modal retrieval = not proven.
- **GPU lifecycle finding:** an 8 GiB workflow should not load CUDA SAM2 and CUDA depth together without measured co-residency proof. Conversely, there is no need to hold an RTX-exclusive lease for the CPU YOLOX path. Before any CUDA stage, its caller needs a valid shared lease bound to the exact worker/process, GPU, generation and expiry; after the stage, record graceful release and memory readback before admitting the next CUDA stage. The current video path does not establish this.
- **Evidence inspected:** `sveltekit-frontend/src/lib/server/features/evidence/video/video-ingest-service.ts`; `sveltekit-frontend/src/lib/server/analysis/analysis-jobs.ts`; `sveltekit-frontend/src/lib/server/analysis/worker.ts`; `sveltekit-frontend/src/lib/server/queue/queue-worker.ts`; `sveltekit-frontend/src/lib/server/features/evidence/video/durable-video-analysis-v1.ts`; `sveltekit-frontend/src/lib/server/evidence/embeddinggemma2-onnx-image-v1.ts`; `python/atlas_yolox_nano_v1.py`; `python/atlas_sam2_silhouette_runner_v1.py`; `python/atlas_depth_anything_worker_v1.py`; shared GPU lease owner `scripts/manage-llama-8090-vram.ps1`. Atlas packet lookup returned `TRACE_TOOL_ERROR`; findings above are local-source inspection, not graph evidence.
- **Execution status:** CREATED/WIRED findings only; no queue item, task, lease or GPU process was changed. No video fixture was run. VISION-01 is partially complete; VISION-02 should perform a no-write lineage replay for one existing authorized video fixture, then separately design the task reference and GPU lease handoff before code wiring.
- **Fixture availability:** read-only file discovery found `sveltekit-frontend/tests/fixtures/evidence-viewer-2s.webm` plus temporary browser/diagnostic media. I did not find evidence that any is admitted to a legal case or bound to an authorized `evidenceId`/case/task, so none was processed or used as an end-to-end proof fixture.
- **Reusable-contract check:** `atlas/tensors/gpu-memory-admission-v1.ts` is a memory-fit decision helper; its own contract says it is not promotion authorization and assumes a separate residency owner performs any eviction. The workflow outbox has a required UUID `taskId`, but `enqueueTaskInTransaction` generates that UUID when absent and it denotes a workflow task, not an existing Kanban task. Its finite command registry has no video/vision stage type. Neither owner is a drop-in Kanban/GPU lease binding for video. Keep `analysis_jobs` as the existing media job queue; do not overload workflow task IDs or the memory planner as GPU lease authority.
- **Safe wiring boundary:** when an existing authenticated caller supplies an actual Kanban task, the video ingest/job contract can carry that reference in its existing JSON payload, but the API and worker must both resolve the task and recheck evidence/case scope and current task state before any GPU stage. Until that validation owner is selected and tested, leave task binding absent and keep GPU-only stages disabled/unadmitted.
- **Temporal-window owner found:** `sveltekit-frontend/src/lib/server/evidence/video/longform-video-speaker-ledger-v1.ts` already provides a read-only long-form media partition/window planner (15-minute partitions; default 30-second audio windows with 2-second decode overlap). The durable EG2 audio embedding path separately uses `pcm16-16khz-nonoverlap-even-windows-max-8x30s-v1` and a resume ledger. Do not add a second generic clip-window planner or silently replace this sampling policy with 45-second/5-second-stride windows; first define whether the new unit is a transcript/audio window, sampled video frame set, or a joint EG2 video input, then extend the matching existing owner under a new sampling revision.

### Recommendation DSPy runner: local smoke and preflight (2026-11-30)

- **CREATED:** copied the reviewed download to `scripts/atlas/atlas_recommendation_e2e.py` and its demo JSONL to `.tmp/review/atlas-recommendation-demo-keywords.jsonl`. Corrected the preflight PostgreSQL port from the package's stale `5432` to this workstation's PG18 `5434`, with an inline comment. Runner SHA-256 `191d9370d8462bdcee7e1fd012580e1502279cee6e681e63f774fe49a6b15d5b`; demo dataset SHA-256 `b4490e2f77487576e5a6a9813f060334c24a9afb8005ae894093d461ef25a56c`.
- **UNIT_PROVEN:** `py -3.13 scripts/atlas/atlas_recommendation_e2e.py self-test` -> 11 passed, 0 failed. The live-mode test uses a mocked HTTP function; this is unit coverage, not authenticated API proof.
- **PREFLIGHT (read-only reachability):** SvelteKit `5173` open; PG18 `5434` open; EG2 CPU `8094` `/health` 200, status `ok`, model `onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx`; NLP/AST `8095` open; Go `8100` `/health` 200, status `healthy`; Qdrant `6333`, Valkey `6379`, Neo4j `7687`, TurboVec `8791` open. LLM `8090`, RTX EG2 `18094`, and DSPy worker `8122` were unreachable during this check. This is endpoint reachability only; it does not prove recommendation correctness, GPU execution, or qualified retrieval.
- **DEMO_ONLY baseline:** `py -3.13 scripts/atlas/atlas_recommendation_e2e.py baseline --dataset .tmp/review/atlas-recommendation-demo-keywords.jsonl --out .tmp/review/atlas-rec-demo-baseline-20261130-v1.json` -> 5 supplied examples (2 train, 2 validation, 1 test); validation precision 1.000, recall 0.5833, F1 0.7333, valid spans 1.000; 0 reviewed rows; test partition not evaluated. These are metrics for supplied synthetic `rule_keywords`, not outputs from `recommendation-keywords.ts` and not production quality.
- **Receipts:** preflight `.tmp/review/atlas-rec-preflight-20261130-v1.json`, SHA-256 `4cb326823b714f4f171fae68a27ceb55c1cb1d138cfb295711f04fa8b5e60224`; demo baseline `.tmp/review/atlas-rec-demo-baseline-20261130-v1.json`, SHA-256 `747db1b847ed0e30f8632ea299f9c43a88dea78ab19b028a9a376c179d04b878`.
- **Not run:** DSPy/GEPA, LLM inference, plan mode, authenticated live API, contextual-bandit replay, GPU work, database/cache writes, service start/stop or production promotion. Live mode can create Valkey jobs/results, history, metrics and suggestions, so its explicit approval and two real distinct sessions remain required.
- **Next:** capture actual keyword outputs from the existing TypeScript `recommendation-keywords.ts` owner on a reviewed dataset, then have a reviewer supply gold phrases and valid splits. Only after that evaluate DSPy/GEPA against the deterministic baseline. Keep the existing legal EG2 feature flag off until identity, authorization, vector eligibility and relevance gates pass.

### Deterministic keyword owner capture: demo-only (2026-11-30)

- **CREATED:** `scripts/atlas/capture-recommendation-keyword-baseline-v1.mts` imports the existing `recommendation-keywords.ts` owner, validates each emitted UTF-16 span against the original query, and writes a separate derived NDJSON plus checksum receipt under `.tmp/review`. It does not call a model, API, database, cache, or service. Script SHA-256 `6aec8ebbf691c1c769e2d43d25e2249198f354e622797f6c5d86f4df097c981b`.
- **SMOKE on DEMO_ONLY rows:** the capture processed 5 synthetic examples; 5 had at least one keyword and all emitted spans validated. The resulting 2-row validation baseline scored precision `0.2500`, recall `0.3333`, F1 `0.2857`, valid spans `1.0000`; the test split was not evaluated. There are 0 reviewed examples. This is a wiring/smoke result, not evidence of production keyword quality or legal relevance.
- **Artifacts:** app-output dataset `.tmp/review/atlas-rec-demo-keywords-from-app-v1.jsonl`, SHA-256 `0385032438c81ae1f45aa384ede9eb31e0534201614fd30ef93755f7d095bf61`; capture receipt `.tmp/review/atlas-rec-demo-keyword-capture-20261130-v1.json`, SHA-256 `bfcf10ddb3e44c2fbe185d701597f065c5af082b3f0fd0e0aedb853dffeaaeda`; baseline receipt `.tmp/review/atlas-rec-app-demo-baseline-20261130-v1.json`, SHA-256 `9e8cafd756bc0fc581158e2ae415b561236eac98e7f3fc1aebbb7208679436b5`.
- **Next gate:** obtain a human-reviewed dataset with grouped train/validation/held-out examples, then capture the real app extractor outputs through this helper. Do not interpret the two-demo-example score as a tuning target. Run DSPy/GEPA only after review, group leakage checks and local-model admission; keep the existing production route and EG2 feature flag unchanged.

### PINS + PIPELINE-ALIGN-01 (2026-11-30, Claude; source search, not an end-to-end run)

- **Pins:** `constraints.lock` for :8094 (28) and :8095 (233) used by both Dockerfiles; :8094 base pinned by digest (same Python 3.13.18, system layers differ from the running image). `scripts/atlas/sidecar_pin_check_v1.py` + `pin-baseline.json`; both running containers match. No download hashes; apt packages and spaCy model hash not pinned. **Neither image built.**
- **:8095 helpers (isolated imports):** 36/69 load; all 33 `atlas_compute` fail (no `torch`). :8098 has cugraph 26.8/cuvs/cupy and serves `/v1/graph/pagerank` (listed, not called); its `atlas_compute` import also fails (torch). Neural decoder has torch 2.13+cu132 but ships 2 `atlas_compute` files. LangGraph: neither.
- **Crawler FIXED:** `extractWebDocument` called `/extract` with only a URL; the app's native handler returns success with empty text. Tier removed; empty parser text now falls back. 5 tests pass.
- **Evidence modal FIXED:** case id was not passed to the recommendation panel (broken by the require-a-case change). check:fast 0 errors / 7 warnings; no browser test.
- **Open gaps:** crawl writes `library_documents`/`legal_chunks` + Qdrant `documents` (no case id); recommendations read `legal_documents`/`evidence_items`, so crawled pages do not reach them. Recommendation route does not use SearchRuntime. Searched MCP names show no tool calling `/api/recommendations` (`build_recommendation` builds repair advice from RAG cards). `/api/recommendations/[userId]` IS used by `RetroRecommendationModal`, on two demo pages (corrects earlier note). `acquisition-worker` references found only in routing + a smoke script.
- **Models:** :8095 has the real model id `gemma4-legal-iq4xs-direct.gguf`; :8090 returned nothing. DPO/GRPO/PPO trainers found only in notebooks; verified learning outcomes remain 0.

### CRAWL-8095-CHECK-01 (2026-11-30, Claude; read-only probes, no 8095 code change)

- [ ] `/extract/web` takes a free-form dict (no Pydantic model; empty body returns 400). `/evidence/web` is Pydantic-typed, BeautifulSoup by default, Firecrawl opt-in (needs key; not exercised), returns source_revision + chunks; probed OK on example.com. Only `ldr/web-search-client` imports its client; `/api/library/crawl` uses `/extract/web` and gets no revision.
- [ ] Library crawl runs no classification/taxonomy step and hardcodes `source_type='upload'`, `is_official=true` for every crawled page.
- [ ] `/classify` (requires sourceRef + sourceRevision): two made-up legal sentences both returned domain `documentation`, confidence 0.25, ontology status `ADMITTED`. Do not wire into crawl labelling until a confidence floor abstains and a reviewed legal set exists. (2 samples, not an accuracy measurement.)
- [ ] No tesseract in :8095. App has tesseract.js and `server/ocr` used by evidence upload/ingestion; the library crawl does no OCR. Not run.
- [ ] Confirmed: `/api/agents/chat` `rag_search` calls `qdrant.hybridSearch` directly.

### CRAWL-FIX-01 (2026-11-30, Claude; approved crawl steps 1-3, unit tests only)

- [x] `/api/library/crawl` writes `is_official=false` (source_type stays `upload`: the enum has no web value).
- [x] Crawl now uses 8095 `/evidence/web` (40 x 20,000 chars, overlap 0), stores `source_revision` in `version_label`, and fails the URL when the page is truncated or the service is unavailable. No unversioned fallback. Client now returns `truncated`.
- [x] No labelling added to the crawler. [ ] Classifier floor unchanged: `domain_mapping.py` default `minimumConfidence = 0.0` admits any confidence (python change + restart + chosen floor needed).
- 8 tests pass (3 crawl route, 3 parser order, 2 existing); check:fast 0 errors / 7 warnings. No live crawl, no data written.
- [ ] 3 existing `web_docs` rows remain `is_official=true` (data change needs approval). Dedup hash input changed, so a previously crawled page may be stored again. `/evidence/web` redirect targets are not re-validated by the app.

### CRAWL-SEC-01 + classifier floor (2026-11-30, Claude; code + tests; NOT active in the running :8095)

- New `python/atlas_public_url_guard_v1.py` (public addresses only; every redirect checked) used by `fetch_beautifulsoup` (`/evidence/web`) and legacy `_fetch_html` (`/extract/web`). 19 tests; fresh process inside :8095 fetches example.com and blocks loopback, host.docker.internal and 169.254.169.254.
- [ ] **The running :8095 still fetches internal addresses** (`/extract/web` returned 200 for its own loopback). Needs a restart (operator/explicit permission). DNS-rebinding between check and connect is not covered. The app-side plain fetch fallback (`crawlFallback`) and `python/langextract_service.py` are not covered.
- Classifier: `admit_domain_classification(..., floor=)`; only the NLP helper passes 0.7, so the no-rule-match default (0.25) is now BELOW_CONFIDENCE. Mapping revision and other callers unchanged. The value is not calibrated; the `domain` field still reads `documentation`.
- PyTorch present: Windows py3.13 2.8.0+cu128, .venv 2.13.0+cpu, .venv-cu130 2.13.0+cu130, WSL atlas-rapids-cu13 2.13.0+cu130, WSL atlas-cutile-cu132 2.14.0+cu132, atlas-neural-decoder 2.13.0+cu132. Absent: :8095, :8098, langgraph, :8094. Nothing installed.

### PRE-RESTART-ALIGN-01 (2026-11-30, Claude)

- [x] App backup fetch uses new `security/public-fetch.ts` (resolves the host, public addresses only, every redirect re-checked; DNS change between lookups not covered). 26 tests with crawler specs; check:fast 0 errors / 7 warnings.
- [x] `/extract/web` has `ExtractWebRequestV1`; blocked address returns 400 (my guard would otherwise have produced 500). Missing/empty url now 422. Fresh-process check in :8095; 48 pytest passed. Active only after restart.
- **Do NOT route legal recommendations through `SearchRuntime` yet:** `SearchQuerySchema.caseId` and the constructor's `caseId` exist, but in `search-runtime.ts` I found no filter that uses them (stored only); its declared dense collection is `codebase_chunks_768`. Wiring now could drop case scoping. Lanes in other files not audited.
- [ ] SR-CASE-01: case-scoped legal candidate source (server-resolved scope, case filter applied and re-checked, cross-case rejection test) before recommendations or `/api/agents/chat` use SearchRuntime. Crawled public pages need an explicit shared-corpus scope, not an invented case id.
- Not done: `atlas_compute/__init__.py` eager imports unchanged; no GPU, graph, SVD or candidate-packet work.

### CRAWL-STORAGE-CHECK-01 (2026-11-30, Claude; read-only)

- [ ] `/api/library/crawl` builds `web-crawl/<host>/<sha256>.txt` into `minio_key`/`minio_key_normalized` but makes **no upload call**. The 3 `web_docs` keys return 404 under `legal-evidence` and at filer root; no bucket's top-level listing has `web-crawl/`. A sampled `pubinfo_bulk` key (`official/leginfo/pubinfo/CIV`) also 404s at both.
- [ ] Qdrant collection `documents` (the crawl upsert target) does not exist. The 3 web docs each have 1 chunk with a Postgres embedding, status `complete`; web `legal_nodes` have no tags or citation labels.
- Corpus: library_documents 8, legal_chunks 60,432 (60,431 with an embedding; model/recipe not checked). Ontology/taxonomy tables hold rows (planner estimates), but no link to library documents was found by column name. No ranking, OBO classification, fanout or HMM stage found on the crawl path; HMM table contents not checked.
- Filer is published on :8888 (CLAUDE.md says 8382: stale).

### CRAWL-STORE-01 (2026-11-30, Claude; steps 1-2 approved; mocked tests only)

- [x] `/api/library/crawl` uploads the captured UTF-8 text to `legal-library` (same bucket as other library uploads) and verifies SHA-256 readback before any DB write; mime_type `text/plain`. Original HTML is not stored.
- [x] Root cause of false `complete`: `qdrant.batchUpsert` logs failed batches and returns `{ totalUpserted }` without throwing. The route now fails the document unless every point is accepted (`wait:false`: accepted, not read back). Other batchUpsert callers not audited.
- [x] No chunks -> failed. Duplicate skip now matches only `complete` documents, so a failed attempt can be retried (failed rows remain).
- Built on another editor's changes to the same route (classification proposal, embedding checks, failed status), made minutes earlier.
- 55 tests passed, 1 failed (`ldr-orchestrator` stream error format, "fetch failed"; component not edited, baseline not checked), 2 skipped; check:fast 0 errors / 7 warnings. No live crawl, upload or data write.
- [ ] Until the search target exists, expect every live crawl to end `failed` (`documents` collection absent). Existing 3 web docs and their missing objects unchanged.

### CORRECTION to CRAWL-STORAGE-CHECK-01 and CRAWL-STORE-01 (2026-11-30, Claude)

- **WRONG earlier:** "`documents` collection absent, so crawled pages are not searchable and live crawls will end failed." `vector-config.ts` maps alias `documents` -> `legal_documents`, and `QdrantManager.batchUpsert` resolves it (`this.collections = VECTOR_CONFIG.COLLECTIONS`). A live crawl would write into `legal_documents`, the collection recommendation document search reads. I had queried the literal name over REST.
- Effect: crawled points carry no `case_id`; the case-filtered recommendation lane excludes them. Readers without a case filter were not audited. Postgres tables still differ. Whether the 3 existing web chunks are among the 8 points was not checked (5 points have `source_url`, 4 lack `case_id`).
- [ ] **Do not run a live crawl** until the target is decided. Proposed: dedicated versioned shared-web collection (no invented case_id), created with payload indexes before the code points at it; creation needs approval. A write to a missing collection returns 0 accepted, so the route marks the document failed.
- Re-verified: route order upload (161) -> readback (164-166) -> first INSERT (176) -> upsert (257) -> accepted-count check (284) -> complete (301); 8/8 crawl tests; no conflict markers; the other editor's changes remain uncommitted alongside mine.

### WEB-COLLECTION-PREP-01 + OKF-DSPY-CORPUS-CHECK-01 (2026-11-30, Claude)

- Crawler now targets `web_documents_768_v1` with `access_scope: shared_public`, no case_id (not `documents`, which aliases `legal_documents`). `scripts/atlas/prepare-web-documents-collection-v1.mjs`: plan default; apply/rollback need separate flags; rollback only when empty. 5/5 fake-Qdrant tests, 8/8 crawl tests, check:fast 0 errors / 7 warnings; apply refused; collection still 404.
- [ ] Not enforced: whether a URL is really public (tokens, gated pages). Embedding model/recipe is not recorded on the points. Creation needs approval.
- Existing corpus: `.okf/docs/dspy/snapshots/20260928T205007Z-9bd30a9471d9`, 165 pages (HTML + MD), URL discovery `firecrawl-map-v2`, `LOCAL_UNADMITTED`. All 165 raw-HTML and normalized-text hashes match after CRLF->LF; none match as checked out (core.autocrlf=true, files tracked). Read bytes from the Git blob, or add a `-text` attribute before byte-exact verification. Older snapshot not verified.
- PG: atlas_external_doc_pages 31, chunks 864; 0 of the 31 URLs are in this snapshot. Qdrant/embedding state for the snapshot not checked. Reuse the external-doc ingestion owner; do not re-crawl these through the app route.

### TWO-DOMAIN-01: separate Parent Atlas (coding) from Legal-AI storage; 50-state corpus (2026-11-30, PROPOSED; read-only check)

- Existing buckets: atlas-artifacts (~112 MB), atlas-lake-dev, atlas-web-sources, atlas-archive, codebase-index | legal-evidence, legal-library, legal-corpus | langfuse (~5.5 GB), poi-photos.
- [ ] Crawl route sends BOTH corpusType 'docs' (coding) and legal pages to bucket `legal-library` and collection `web_documents_768_v1`: not separated. `uploadFile` creates a missing bucket, so decide names before changing the code.
- PG legal corpus: California only (4 official docs, 50,800 chunks) + 4 uploads; jurisdictions has 2 rows.
- Existing tools: `scripts/ingest/extract-ca-codes-pubinfo.py` + `ingest-ca-codes.mjs`; `scripts/fetch_state_constitutions.py` (constitutions, per its header; not statutes, not run here); `scripts/fetch_court_datasets.py` (opinions).
- [ ] DuckDB legal quantization processor: not identified in the files searched (the broad content search returned nothing and may have timed out). Operator to give the path.
- Capacity (rough upper bound, 50 x CA): ~2.5M chunks; 768-d float32 ~7.3 GiB raw vectors, int8 ~1.8 GiB, before text, indexes and copies. C: has 27 GB free.

### CA-QUALIFY-01: California statute chunks (2026-11-30, Claude; read-only)

- `scripts/atlas/qualify-ca-legal-chunks-v1.py` (new, read-only). 29,357 sections / 50,800 chunks, 4 law codes; 0 blank, 0 sections without chunks, 1 duplicate-text pair, no repeated (law_code, section_num); effective_date missing on 8,590 sections; citation present on all.
- EG2 tokenizer with `title: none | text: `: 10,576,283 tokens; p50 224, p99 388, max 1,233; 50 over 512, 2 over 1,024, 0 over 8,192.
- **Stored `legal_chunks.embedding` is NOT EmbeddingGemma 2:** 6-chunk sample matches Ollama `embeddinggemma:latest` raw text (median cosine 0.99999, min 0.99998); EG2 q8 :8094 under 4 recipes is about -0.02. The column records no model.
- No domain/taxonomy key in node tags; `law_code`/division/chapter are source structure, not classifier output. No EG2 California output found (repo search timed out; 3 Downloads notebooks and Desktop/beasoup_pdf had no match).
- `tags_json.sha256` digests the source XML, so stored text has no recorded digest. (A first run compared it to full_text and reported 100% mismatch: my check was wrong, corrected.)
- [ ] CA-EG2-01: side-by-side EG2 table + representation id (never overwrite EG1 vectors), per-row input_sha256, model revision, reject over-limit input; dry run on a fixed sample before any write (approval). [ ] CA-TEXT-01 stored-text digest. [ ] CA-DATE-01 meaning of missing effective_date.

### TWO-DOMAIN-02: crawl split, DuckDB search, DSPy import preview (2026-11-30, Claude; code + read-only)

- [x] Names taken as confirmed: `parent-atlas-corpus` (coding), `legal-corpus` (public law), `legal-evidence` (private, never written by the crawler). corpusType `docs` -> bucket `parent-atlas-corpus` + collection `parent_atlas_web_documents_768_v1`; other types -> `legal-corpus` + `legal_web_documents_768_v1` (replaces `web_documents_768_v1`). Duplicate skip is per source_kind. Missing bucket -> fail, never auto-created (`uploadFile`/`putObject` do auto-create; the route no longer uses them). 11/11 crawl tests, 6/6 script tests, check:fast 0 errors / 7 warnings. Nothing created; `parent-atlas-corpus` still absent.
- [ ] PostgreSQL is NOT separated: both domains still insert into `library_documents`/`legal_nodes`/`legal_chunks` (schema decision needed).
- DuckDB: scoped search found no script doing legal-corpus ingestion + quantization. Closest by function: `build-turbovec-512-4bit.mts` (4-bit quantization, 2026-08-01, no legal terms by name search), `duckdb-batch-extract-proof-v1.mjs` (Parquet proof). `atlas_corpus_lib` and `quantized_code_pack_v1` have no legal terms. Only drive seen: C: (27 GB free).
- [x] `scripts/atlas/preview-okf-dspy-import-v1.py`: from Git blobs, manifest matches receipt, 165 pages / 330 files all SHA-256 verified, 22.6 MB, 330 objects planned under `parent-atlas-corpus/docs/dspy/<snapshot>/`. No upload; licence/reuse not reviewed.
- [ ] `pages.jsonl` for this snapshot is git-ignored (`*.jsonl`): it exists only on disk; the committed manifest carries the same page list.
- Not implemented: pasted Zod stage-receipt schema and WEB-01..WEB-09.

### BUCKET-CREATE-01 (2026-11-30, Claude; operator: "create the missing buckets")

- Created SeaweedFS bucket `parent-atlas-corpus` (`weed shell s3.bucket.create`). `legal-corpus` and `legal-evidence` already existed. Bucket count 10 -> 11, none removed; new bucket empty; unauthenticated S3 request returns 403. No objects uploaded, no Qdrant collections created.
- Rollback (only while empty): `weed shell` -> `s3.bucket.delete -name parent-atlas-corpus`.

### DEV-BYPASS-01 (2026-11-30, Claude; local-only restriction)

- Found: bypass gave admin `1` to any request without a valid session, no caller check. Dev server binds 127.0.0.1, but Caddy publishes 0.0.0.0:5178 and forwards to it; a request from this PC's LAN address through Caddy returned admin. Reach from another device (firewall) not tested.
- [x] `security/dev-bypass-guard.ts`: bypass only for loopback socket + local host name, no proxy headers, no cross-site Origin/Sec-Fetch-Site. Wired into `hooks.server.ts`. Live after: direct 127.0.0.1/localhost = admin; Caddy (LAN and local), foreign Origin and a protected API via Caddy = 401.
- [x] `/api/auth/demo-login` (GET/POST; was gated only by `dev`; upserts a caller-chosen email/role, signs in, returns the demo password) now uses the same guard. Via Caddy = 403. No valid login was sent. Prior abuse not investigated.
- 13 tests; check:fast 0 errors / 7 warnings. Effect: using the app through Caddy :5178 now needs a real sign-in.
- [ ] Caddy still publishes on all interfaces (bind 127.0.0.1 = compose change + recreate, operator). [ ] Rate limiting still off whenever the bypass flag is on. [ ] `gemma4-agent.ts` gates a file-write tool on truthiness of `process.env.DEV_BYPASS_AUTH` ("false" would pass). [ ] Bypass does NOT separate Parent Atlas from Legal-AI: one admin identity reaches both; needs a scope design.

### S3-READER-01 + PKG-INVENTORY-01 (2026-11-30, Claude)

- [x] `python/atlas_s3_corpus_reader_v1.py`: read-only PyArrow reader; only `parent-atlas-corpus` and `legal-corpus` (legal-evidence refused); no write/delete ops; size and listing bounds; optional SHA-256 check. 13 tests (local filesystem). Live from Windows host py3.13: parent-atlas-corpus 0 objects, legal-corpus 3 objects / 29,865 bytes, one object read. Not wired into :8095/:8098 (needs read-only credentials in their env + restart); uses the app's existing storage credentials, so read-only is enforced by code only, not by S3 policy.
- Package inventory (tracked files / files importing by package name, excluding self): parent-atlas 493/94, parent-atlas-core 13/9, atlas-core 88/5; atlas-duckdb, parent-atlas-ingest, parent-atlas-retrieval, semantic-contracts 1 each. No by-name importer found for: atlas (contracts), atlas-native-core, atlas-orchestrator, atlas-svelte-grammar, atlas-video-wasm, parent-atlas-client, -opencode, -runtime, -workstation-integration-kit. NOT proof they are unused (relative paths, tsconfig aliases, package.json deps, builds not checked).
- [ ] PKG-CONSOLIDATE-01: not performed. Proposed target `packages/parent-atlas`, one package per change, import redirect + tests, archive (never delete), per the main-repo-canonical rule in CLAUDE.md.

## HANDOFF (2026-11-30, Claude): read this first; supersedes older status lines above where they differ

Branch `session/2026-11-08-verified-context-live-shadow` at `05f155985be`. **Nothing from this session is committed**; 158 changed/untracked paths include other editors' work (never `git add -A`). An open security item is in the untracked notes under `.tmp/review/`; read it before pushing anything.

### Live state (checked at handoff)
- **:8095 was restarted** (started 2026-12-01T03:55:44Z, same image; operator action, not mine). Checked: health 200, 26 routes, `/extract/web` typed; public fetch 200 on both web routes; internal address refused (`/extract/web` 400, `/evidence/web` 502); made-up legal sentence -> BELOW_CONFIDENCE. This SUPERSEDES "not active until restart" in CRAWL-SEC-01 and PRE-RESTART-ALIGN-01. Pin drift check not rerun after restart. DNS rebinding still not covered.
- :8094 unchanged (old 150-line server, started 11-30T18:28Z). Rebuild still pending (REC-03b): tag old image first; decide token limit (compose 1024, running 512); run `sidecar_pin_check_v1.py check 8094` before and after.
- Bucket `parent-atlas-corpus` created (empty). `legal-corpus`, `legal-evidence` exist. Qdrant collections still absent (404): `parent_atlas_web_documents_768_v1`, `legal_web_documents_768_v1`, `legal_documents_eg2_768_v1`. `web_documents_768_v1` is retired by the domain split. A live crawl would store data then fail at indexing.
- Dev bypass: direct local only (DEV-BYPASS-01). Through Caddy :5178 a real sign-in is needed.

### Corrections that still matter
- Qdrant alias `documents` -> `legal_documents` (not a missing collection).
- California `legal_chunks.embedding` matches Ollama `embeddinggemma:latest` raw text on a 6-row sample, not EmbeddingGemma 2. No domain labels on those nodes.
- `/api/recommendations/[userId]` is used by `RetroRecommendationModal` on two demo pages.
- `turbo8`/`turbo16` compression is the vector datatype, not `quantization_config`.

### Open work, suggested order
1. Operator: security item in the untracked notes; review the 6 admin accounts (DEV-BYPASS-01).
2. `gemma4-agent.ts` file-write gate uses truthiness of `DEV_BYPASS_AUTH`; reachability not checked.
3. Arrow bridge check (NOT run): PyArrow -> pylibcudf -> PyArrow in WSL `atlas-rapids-cu13` (pyarrow 24.0.0, pylibcudf 26.6.1) with strings, nulls, fixed-size list, sliced table; check GPU memory first. `nanoarrow` and `cython` are not installed there or in Windows py3.13 (pyarrow 21.0.0). The operator recalls earlier nanoarrow/Cython work that got stuck: not found by shallow/bounded searches (may have timed out); ask for a filename or error text before building anything.
4. DuckDB / UTF-16 / quantization processor: not identified. Closest: `scripts/atlas/ingester/prepare_duckdb_inputs.mjs` (UTF-16 -> CSV, no quantization). From code reading: no BOM check, null-count heuristic, no UTF-16BE, silently drops bad lines, missing input -> empty success. Fix only after operator confirms.
5. S3 reader (`python/atlas_s3_corpus_reader_v1.py`) -> read-only S3 identity, then wire into :8095/:8098.
6. SR-CASE-01 (case-scoped source before recommendations/agent chat use SearchRuntime); CA-EG2-01 (side-by-side EG2, never overwrite); crawl domain split in PostgreSQL (still shared tables).
7. PKG-CONSOLIDATE-01: check `packages/atlas-orchestrator` first, without moving it.
8. Classifier floor 0.7 is a refusal rule, not calibrated. 8098 cuGraph available, no graph resident, no recommendation connection found.
9. Still pending from earlier: REC-01 signed-in live rerun (needs fresh approval), REC-02 zero document results, REC-04..07; 3 old web docs have missing storage objects and `is_official=true` (data changes need approval).

### Verification last seen
Crawl route 11/11; web-collection script 6/6; dev-bypass + demo-login 13/13; S3 reader 13/13; `check:fast` 0 errors / 7 warnings (full `npm run check` not run). Pre-existing: 5 `test_atlas_doc_domain_classification` failures; 1 `ldr-orchestrator` stream test failed (baseline not checked). No Docker image was built. No new database rows, vectors or objects were written by this session's last block; the only infrastructure write was the bucket creation.

## SEC-SHELL-01 (2026-11-30, Claude): shell injection and tool grants (uncommitted)

Found by code reading; no exploit was run. Updates the handoff above: the `gemma4-agent.ts` write gate is already fixed by an earlier uncommitted change (`security/shadow-file-write-guard.ts`; development mode plus `DEV_BYPASS_AUTH=true`).

- [x] `/api/ai/agent`: caller `metadata.allowWriteTools` / `allowGatedTools` were honored. The route now strips both (native and A2A). No in-repo caller sets either to true.
- [x] `LinterService.verifySvelteFile` (`verify_fix`): model-chosen file name was inside a shell string. Command is now constant; filtering happens in code; timeout or launch failure is not success.
- [x] `/api/analytics/codebase-research`: request `query` was inside a shell string (any signed-in user). Now `execFile` with `-e`.
- [x] `/api/tools/execute` `scan_repo`: request `pattern`, `paths`, `excludes` were joined into a shell string (any signed-in user), and `paths` was unrestricted. Now `execFile` with `-e`; paths must stay inside the app directory with no dot-prefixed segment (new restriction).
- [x] Type-only fix in `shadow-file-write-guard.ts`.
- Proof: 6 spec files, 53/53 (process launchers faked); `check:fast` 0 errors, 7 warnings; one harmless real `rg` run without a shell. Full `npm run check` not run.
- [ ] SEC-SHELL-02: operator: confirm running and deployed servers load these fixes; review whether the holes were used (not assessed).
- [ ] SEC-SHELL-03: decide whether `/api/tools/execute` and `/api/analytics/codebase-research` should be admin only. Other `/api/tools/execute` handlers (crawl, embed, cluster, langextract, research) were not reviewed.
- [ ] SEC-SHELL-04: finish the sweep. The scan covered `src/` only and missed commands built by string concatenation; `scripts/` and Python were not scanned. Not changed: `rg-search-matrix.ts` and `feature-map-compiler.ts` build shell strings (no request caller found: none, and build scripts); `gpu-monitor.ts`, `gpu-arbiter-v1.ts`, `vlm-lifecycle.ts` command inputs were not traced.

## SEC-TOOLS-01 (2026-11-30, Claude): remaining `/api/tools/execute` handlers (uncommitted)

Code reading only; nothing was exploited or tested against live services. Closes the handler review part of SEC-SHELL-03.

- [x] `crawl_docs`, `langextract_batch` (`text_ref`): fetched any URL. Now `fetchPublicUrl` (public addresses, redirects re-checked; DNS rebinding still not covered). Internal URLs are no longer supported by these tools.
- [x] `kb_search`, `cluster_tag`, `chunk_embed`: caller collection name was interpolated into the Qdrant URL path, so `/` and `#` could redirect the request (for `kb_search`, which sends a filter, possibly to point deletion). Names are now restricted by `CollectionNameSchema`.
- Proof: 9 spec files, 123/123; `check:fast` 0 errors, 7 warnings. Full `npm run check` not run.
- [ ] SEC-TOOLS-02 (access decision): any signed-in user can still read any Qdrant collection (`kb_search`; `cluster_tag` reads vectors), write points into any collection (`chunk_embed`, including caller metadata), and start GPU/model/research work. No role or case check. Recommend admin only.
- [ ] SEC-TOOLS-03: not reviewed: the Qdrant name pattern in other routes; `research/fastcrawl.ts` used by research ingest and MCP (URL fetch); response size limits on crawl fetches.

## HANDOFF (2026-11-30 22:15, Claude, evening): read after the earlier Claude HANDOFF; supersedes its next-step list

Branch `session/2026-11-08-verified-context-live-shadow` at `05f155985be`; 172 changed or untracked paths (includes other editors' work); nothing committed or pushed. Do not use `git add -A`.

**Before any push:** this ledger is tracked and now describes the holes in SEC-SHELL-01 / SEC-TOOLS-01. Do not publish those sections without the matching code fixes. Also check the private notes named in the earlier handoff.

### Security (see SEC-SHELL-01, SEC-TOOLS-01 above)
- Fixed in the worktree only. Last run: 9 spec files, 123/123; `check:fast` 0 errors, 7 warnings; full `npm run check` not run. Running/deployed servers not checked.
- Open: SEC-SHELL-02 (operator: reload servers, assess use, rotate credentials if untrusted access was possible), SEC-TOOLS-02 (admin-only decision for `/api/tools/execute`; recommended, awaiting operator), SEC-SHELL-04, SEC-TOOLS-03.

### Downloads reviews (nothing copied into the repo)
- `atlas-directory-audit`: as shipped, fails 2/4 self-tests on this PC and lists no files (all 1,207 top-level entries `SKIPPED_LINK_OR_MOUNT`). Cause verified: Windows `DirEntry.stat()` returns `st_dev=0`. In a scratch copy, `st=os.lstat(entry.path)` gave 4/4 and 82,401 rows in about 20 s (`PARTIAL`). Also: `.venv-*` / `.venv_*` not pruned; pruning by folder name also hides tracked files. DuckDB SQL not run (not installed for py 3.13).
- Its note on the cuDF proof is partly stale: the current uncommitted `prove_cudf_pylibcudf_dlpack_msgpack_bitset_nibble_v1.py` (changed 21:39, another editor) no longer reruns the base proof, requires a new `--out` under `.tmp/review`, and blocks GPU runs. It still imports GPU libraries and queries the device in CPU mode.
- [x] RAPIDS-BASE-01 — no-overwrite CPU safety: `run_proof()` now writes receipt and Arrow artifacts only into a fresh `.tmp/review/oaklib-tuple-proof-*` directory, rejects existing or out-of-root output directories, and does not query or dispatch CUDA. The focused test was run on 2026-12-01: `py -3.13 -B python/tests/test_oaklib_ontology_tuple_to_pytorch_loading_v1.py` → 3 tests passed. Latest artifacts: `.tmp/review/oaklib-tuple-proof-ra97sklu/`. This closes only the local no-overwrite/CPU behavior; it is not a RAPIDS, DLPack, or GPU execution proof. Do not run the full Python suite until the other proof owners are reviewed.
- `atlas-mrl-parity`: static review only; the run was refused by the auto-mode permission check and not retried. Folder matches its ZIP; shipped receipt (25/25) is from Linux. Gaps: stored norms/scale are not compared with the vector; bad-input cases accept any `INVALID_*`; bytes outside the vector/metadata are unchecked; only Python encodes. Keep it unwired.
- Other Downloads folders (recommendation runner/accelerator, QLoRA seed) not reviewed.

### Git stash: files over 10,000,000 bytes (read-only; nothing popped, dropped or pruned)
- 35 entries (18 saved untracked files). **224 distinct files** over the limit: about 9.34 GB uncompressed, about 186 MB as stored. All JSON. 223 are not reachable from any local branch, tag or remote-tracking ref.
- `stash@{1}` and `stash@{2}` (both 2026-10-07 backups, "pre-merge backup of restored workspace" / "workspace backup before main alignment") share 221 of them (about 9.30 GB), mostly `docs/reports/openspec-evidence/pipeline-*/census-v1.json` (about 100 MB each) plus other `docs/reports` JSON. The other 3 are in `stash@{9}`..`{13}` (about 15 MB) and `stash@{31}` (about 11 MB). Indexes shift if stashes change.
- At their original paths: 216 are absent, 8 differ, 0 identical. Copies elsewhere were not searched, so treat the stashes as possibly the only copy.
- File names: no `.env`, key, database or model files among the large ones (two JSON backup/manifest names). Contents were not opened. Smaller stashed files were not reviewed. No stash commit is contained in a remote-tracking branch (not re-fetched).
- Repository: loose 5.20 GiB, packed 2.27 GiB; separately 224 leftover `tmp_obj_*`/`tmp_pack_*` files (638.5 MB, dated 2026-07-27 to 2026-10-27). Nothing cleaned.
- `docs/reports/openspec-evidence/**/census-v1.json` is now git-ignored.
- [ ] STASH-01 (operator): decide whether to archive the large files from `stash@{1}` outside Git with SHA-256 (archive rule). Until then do not run `git stash drop` / `clear` or prune.

### Suggested next order
1. SEC-SHELL-02 and the SEC-TOOLS-02 decision.
2. Fix the directory scanner before adopting it.
3. Earlier handoff items (Arrow bridge test, CA-EG2-01, S3 wiring, package consolidation) are unchanged.

## HANDOFF (2026-11-30 22:30, Claude): latest; adds to the 22:15 handoff

The operator asked to commit the whole worktree and push to `origin/main`. This supersedes "nothing committed or pushed" in the 22:15 section. The commit contains work from several editors, including unfinished work; being on `main` is not review, proof or promotion. Check `git log` for the result. Fixes being pushed does not update running or deployed servers (SEC-SHELL-02 stays open).

### EG2 row provenance: why there are no per-row receipts (read-only)
- The 7 builder runs (2026-11-29 UTC) record no `runId` or batch IDs. Row-receipt code first appears in commit `05f155985be` (2026-11-30 00:07 -0800); earlier committed versions lack it. Git cannot date uncommitted code. No failed attempt by the current writer was found.
- Rerunning cannot add receipts to existing rows (receipts are built only for newly inserted rows; conflicts are skipped). Do not construct them from timestamps.

### EG2 100-row source qualification (READ ONLY transaction, rolled back; no GPU, no writes)
- Approved revision from `docs/reports/workspace-revision-tournament-admission-v1.json` (`sha256:3ca2dcc1...`). Bindings at that revision: 20,726; receipt `sourceCount` 32,820 (difference not explained).
- Of 274,465 chunks: 139,534 have a binding path match; 137,749 also have `source_ref` equal to the path; 137,718 also match the file hash, with no revision conflict or incident label.
- `verifyEg2BindingDerivedChunkProvenanceV1` against current disk bytes: first 5,000 candidates by id: 4,524 pass (all already have an EG2 row). First 5,000 candidates without an EG2 row: 3,914 pass (3,123 files). Main refusal: chunk text not found in source. **The embedding-input digest was not checked** (placeholder on both sides).
- So source-span evidence is not what limits a 100-row cohort.
- Write grants: 1 unexpired, 0 matching both the EG2 write scope and this revision. The operator pin variable was not set in the checked shell or three `.env` files.
- Workspace trust also requires a fresh live capture identical to the sealed snapshot. A comparison of sealed entries with disk was started and had not finished when this was written; this worktree has changed since admission, so expect re-admission to be needed. Not proven either way.
- Existing labels: `semantic_768_eg2_trt_rtx_v1` 15,304; `embeddinggemma2-q8-challenger` 1,000. Primary key `(source_id, representation_id, model_revision)`. A new proven cohort needs a new label or model revision; confirm the writer and the audit (fixed to one label) accept it.
- [ ] EG2-PROV-02: operator decisions: re-admit the workspace, issue a scoped grant, set the pin; confirm no step needs deferred `source_revision` writes.

### Large files and ignore rules (nothing changed)
- 223 large stashed paths: 52 match ignore rules, 171 do not. 7 exist on disk. No untracked, non-ignored file over 10 MB. 92 tracked files over 10 MB (about 1.99 GB). STASH-01 still open.

### Not acted on
- Pasted external plans (DuckDB/Turbo8/nanoarrow tracker, binary-format notes) were treated as background; their commands were not run and their trackers not adopted.

### Operator-supplied summary: "finish the existing DuckDB -> EG2 -> TurboVec pipeline" (pasted external proposal)

Recorded at the operator's request. External claims (Qdrant 1.20 Turbo8/Turbo16, library behavior, size estimates) were **not verified** here; its gates are proposals, not accepted tasks or progress.

- **Position:** most processing parts exist; no new indexer, DuckDB package or Cython service. Missing link: a qualified EG2 vector population feeding the existing DuckDB, Arrow, GPU numerical and retrieval owners.
- **Flow:** PostgreSQL EG2 768D reference (identity, model revision, GPU provenance) -> DuckDB/Parquet immutable ordinal-mapped snapshot -> Qdrant Turbo8 (768D datatype), existing TurboVec 128D/64D 4-bit, EG2 MRL 128/256/512, experimental SVD/IsoQuant -> BM25 + dense + AST/OBO + PPR candidate union -> 768D rescore -> SearchRuntime -> ACE. 64D is not treated as a native EG2 MRL size and keeps its own representation ID.
- **Pass A (CPU/native/GPU):** fix `prepare_duckdb_inputs.mjs` UTF-16/UTF-8 decoding and record accounting; reuse the S3 reader; align `candidate-feature-columnar-v1`; synthetic cuDF/pylibcudf/DLPack proof under existing GPU admission (CPU fallback is not proof); nanoarrow only where the C++/N-API boundary needs it.
- **Pass B (provenance/retrieval):** 100-row EG2 canary, then 5,000 rows to Parquet; compare Turbo8, scalar, TurboVec, MRL, SVD against one exact 768D population; BM25, AST/OBO, qualified PageRank through SearchRuntime, MCP and ACE.
- **Lanes:** engineering (`parent-atlas-corpus`), public law (`legal-corpus`), private evidence (`legal-evidence`) share numerical code but not authorization scope, indexes or cached evidence. No nationwide ingestion; no overwriting legacy vectors.
- **Proposed gates (all open as proposals):** SEC-01, UTF-01, S3-01, ARROW-01, ARROW-02, GPU-01, PROV-01, EG2-01, EG2-02, DUCK-01, ANN-01, BM25-01, GRAPH-01, REC-01, CA-01, UI-01.
- **Checkout corrections:** SEC-01 file-edit gate is fixed in code (see SEC-SHELL-01; credential rotation still open). PROV-01 per-row receipt code already exists in the builder from `05f155985be`; what is missing is an authorized run that uses it (see EG2 provenance above), not a first implementation. Whether it works end to end is unproven.

### Result of the sealed-capture comparison and pre-commit checks (2026-11-30 22:27)
- Newest capture (matches the approved snapshot revision): 33,042 files; **213 changed on disk, 1 not readable at its path**. The live-readback requirement therefore cannot match; a new capture and admission are needed before any EG2 apply.
- Before commit: `check:fast` 0 errors, 7 warnings; 11 selected spec files, 137/137; changed `.py` (31) and `.mjs` (12) files parse. Full `npm run check` and the full test suites were not run. Other editors' unfinished work is included and was not reviewed; `prove_oaklib_ontology_tuple_to_pytorch_loading_v1.py` was being edited at 22:24 (adds `--out-dir`); its test was not run at that checkpoint.
- **Follow-up (2026-12-01):** RAPIDS-BASE-01 local no-overwrite/CPU-safety portion is now verified by the focused 3-test run recorded above. GPU/RAPIDS/DLPack execution remains unproven; the wider pipeline gates remain open.

## MASTER BOARD (2026-12-01, Claude): task_id index for the EG2 path; proposed items are not checkboxes

Source: `docs/reports/openspec-workboard-2026-12-01.json` (regenerated from `scripts/atlas/build-openspec-workboard-v1.mjs` to a dated path; the 2026-11-24 `openspec-workboard-v1.json` was not overwritten). Totals then: 15,171 tasks, 8,402 done, 6,769 open, 5,458 actionable, 1,181 waiting, 128 review-required. This change: 167/369 done, 202 open (179 actionable, 23 waiting); the older 121/148 figure is a different count. Workboard ranks are advisory only and carry no ETA.

Rank 1–5 promotion blockers (workboard): `parent-atlas-retrieval-lineage-dag-convergence` 865/1188 (PacketRevisionOwnerV1 unresolved); `parent-atlas-gate2-chunk-lineage-convergence` 7/20; `parent-atlas-graph-retrieval-proof` 165/293; `parent-atlas-prefill-routing-residency-convergence` 127/171; `parent-atlas-rpc-packet-registry-fabric` 30/41.

### Track A: authority and lineage (critical path)
- `parent-atlas-retrieval-lineage-dag-convergence:1636` PROMOTION-01: keep source lineage, graph identity and feature layout bound. OPEN.
- `parent-atlas-gate2-chunk-lineage-convergence:84` 3.1: re-run the canonical source inventory hygiene audit on a fresh snapshot. OPEN.
- `parent-atlas-graph-retrieval-proof:39` GS1-10-IDENTITY-CONTRACTS-01: separate contracts for parse_node_id, symbol_id, chunk_id, packet_key. OPEN.
- `parent-atlas-fusion-reachability:4054` EG2-PROV-02: operator decision (re-admit workspace, issue scoped grant, set pin). OPEN, operator-gated.
- `:3620`–`:3622` PATH-01..03: AST path namespace, query-executable EG2 recipe, revision-bound code relations. OPEN.

### Track B: first real EG2 result (in order)
- CA-EG2-01 (`:3923`): side-by-side EG2 table, per-row `input_sha256`, dry run on a fixed sample. Write needs approval.
- EG2-CANARY-01 (PROPOSED): 100-row CPU canary on :8094 with a new run label; read back source, revision, recipe, hash and run ID. Needs EG2-PROV-02.
- EG2-GPU-01 (PROPOSED): start the RTX worker (:18094) only through its lifecycle owner; compare against the canary. Operator-gated; needs GPU-HW-01.
- GPU-HW-01 (PROPOSED): confirm the installed card (RTX 3060 Ti sm_86 observed; no Blackwell found in repo). Add sm_120 targets only if confirmed.
- SR-CASE-01 (`:3874`): case-scoped retrieval before chat or recommendations use SearchRuntime. OPEN.
- REC-01 / REC-02 / REC-03 / REC-03b (`:3763`, `:3803`): live rerun, zero document results, EG2 for the legal collections. Docker rebuild is operator-only.
- EG2-PROJ-01 (`:3637`) and EG2-GRAPH-01..05 (`:3632`–`:3636`): Turbo8/Qdrant no-write receipt, graph analytics, pagination parity. After the canary only.
- ANN-03 (`parent-atlas-prefill-routing-residency-convergence:309`): same semantic_768 matrix across Qdrant and cuVS. After the canary only.

### Track C: security
- SEC-SHELL-02 (`:3993`): operator reloads servers and assesses use. OPEN.
- SEC-SHELL-03 (`:3994`), SEC-SHELL-04 (`:3995`): admin-only decision for tool routes; finish the sweep over `scripts/` and Python.
- SEC-TOOLS-02 (`:4004`), SEC-TOOLS-03 (`:4005`): access decision for Qdrant and tool routes; remaining fetch-path review.
- HARDEN-01..03 (`:3684`–`:3686`): fail closed on pseudo vectors; read-only check of stored zero vectors.
- DEV-BYPASS-01: review the 6 admin accounts. OPEN.
- SEC-CRED-01 (PROPOSED): rotate the DB password present in public git history. Operator action.

### Track D: archive and offload (archive, never delete)
- STASH-01 (`:4031`): archive ~9.3 GB of stash blobs outside git with a SHA-256 manifest. Do not drop stashes until archived.
- DOC-DEDUP-01 (`:3623`): reference-check duplicate groups, then propose an archive manifest.
- PKG-CONSOLIDATE-01 (`:3951`): not performed.
- DISK-01 (PROPOSED): offload venvs, node_modules and Qdrant snapshots off C: (30 GB free, 97% used); clear git temp leftovers only after `git fsck`; Docker prune and VHDX compaction need operator approval.

### Track E: deferred challengers (no work until Track B passes)
Batch GPU MLP (needs reviewed gold labels), cuVS/CAGRA/RAPIDS, TurboVec alignment (same qualified cohort), HypergraphRAG/hypersphere, QUIC.

### Verification
- Live smoke is mocked only: `npx vitest run src/lib/agent/tools/atlas-agentic-query.mcp.e2e.spec.ts src/routes/api/agent/agentic-query-rpc.e2e.spec.ts src/routes/api/agents/chat/agentic-query.integration.spec.ts`. It does not prove the live path.
- Next proof for Track B: EG2-CANARY-01 readback, then live search, then ACE citation.

## WORKBOARD VALIDATION AND GATE STOP (2026-12-01, Claude; read-only; no checkboxes changed)

Board: `docs/reports/openspec-workboard-2026-12-01.json` (not regenerated in this pass).
- Validation: 15,171 tasks; 0 duplicate `taskKey`; 0 null `taskIdentity`, `blockHash`, `stableKey`; 8,722 null `logicalTaskKey` (not used for identity here); all 15,171 `schedulerPermission = NOT_SELECTED`, so nothing is auto-dispatched.
- Source freshness: 126 files in `sourceFileHashes`; 125 match disk; the stale one is this ledger, edited after the board was built. Re-run the generator before citing any ranking.
- Lookup caveat: substring matching on task text returned the wrong task for `HARDEN-01`, `REC-01` and `PROMOTION-01`. Resolve by exact `taskKey` and line only.
- Mutation classes from the board (heuristic, verify before acting): SEC-SHELL-02/03/04 `CODE_ONLY`; SEC-TOOLS-02/03 `PROJECTION_WRITE`; EG2-PROV-02, CA-EG2-01, PATH-01, PATH-03 `DB_WRITE`; SR-CASE-01, PKG-CONSOLIDATE-01 `READ_ONLY`. SEC-SHELL-02 is an operator action labelled `CODE_ONLY`, so the class is not reliable for operator items.
- EG2 writer (`scripts/atlas/build-eg2-index-batch-v1.mts`, read only): inserts use `ON CONFLICT (source_id, representation_id, model_revision) DO NOTHING`, so historical rows are skipped, not overwritten; an existing row with a different `input_sha256`, `input_truncated` value or dimension fails closed; receipts are built only for rows actually inserted; apply runs are gated by write authority and a blocked-receipt preflight. No revision column is written, so the canary does not depend on the Phase 20 `source_revision` deferral.

Gate stops (not executed; each needs your authorization):
- Credential rotation (SEC-CRED-01): operator action outside the repo.
- Tool authorization (SEC-TOOLS-02/03): decision on admin-only routes, then code.
- Security reload verification (SEC-SHELL-02): operator reloads running servers.
- Disk safety (STASH-01, DISK-01): archive with SHA-256 first; no removal.
- Source admission and EG2-PROV-02: workspace re-capture and a scoped grant, then the pin.
- Steps 8–10 (100-row CPU/RTX canary, 5,000-row run, DuckDB/Arrow export, cross-store comparison, live citation): blocked on EG2-PROV-02 and GPU authorization. Not started.
- Step 11 (Graphify currentness): last completed Graphify run was reported as stale (~36 hours); not inspected in this pass.
- Step 12 (MLP, QLoRA, hypergraph, hypersphere, CUDA kernels, QUIC, learned ranking): downstream; no work.

## GRAPHIFY CURRENTNESS CHECK (2026-12-01, Claude; read-only; corrects an earlier estimate)

`node scripts/atlas/graphify-daily-discovery-v1.mjs status` → `status: BLOCKED`, `sourceWritesPerformed/datastoreWritesPerformed/promotionAuthorized: false`.
- Last completed snapshot: 2026-10-26T03:25:08Z, `ageMinutes` 52,725 (about 36 days). Earlier notes said about 36 hours; that was wrong.
- Snapshot revision `sha256:891a8d9c…` (30,327 sources); workspace revision `sha256:c63620c4…` (the approved one).
- Admission verdict `NOT_SAFE_TO_PROJECT` (`docs/reports/atlas-canonical-projection-fabric-audit-2026-11-28.json`): 10/11 predicates below PASS. IDENTITY_ALIGNED, REVISION_QUALIFIED, SYMBOLS_RESOLVED, ORDINAL_MAP_SEALED, PROJECTIONS_CHECKSUM_ALIGNED, BITFROST_KEYS_DERIVABLE and ACE_EVIDENCE_GROUNDED are NOT_PROVEN; three others are PARTIAL_PROVEN. Only ONTOLOGY_COHORT_NONEMPTY passes.
- Conclusion for step 11: a completed Graphify status alone is not evidence of currentness. Nothing should be projected from this snapshot. Step 11 stays open until a fresh admitted execution exists.

## OFFLINE BOARD STAGE AND DOWNLOADS REVIEW (2026-12-01, Claude; read-only except the stage directory; no checkboxes changed)

- Kit: `atlas_batch_kit.zip` (sha256 `fa0602a5…`). Extracted to a fresh scratch directory and read before running. `export_board.py` writes only to a new `--out` directory and refuses overwrites; `inspect_packets.py` is read-only.
- Stage: `deeds_labs/archive/2026-12-01-openspec-workboard/stage-20261201-v1/`, from the board whose SHA-256 matches the archive `SHA256SUMS.txt` (`397c1c1d…`). Output: 15,171 tasks, 6,769 open rows in 14 packets, `diagnostic_masks.u32le` (54,152 bytes), `manifest.json`, `PROMPT.md`. Verifier: `VERIFIED OFFLINE PROJECTION 6769 rows`. One stale source: this ledger. All rows `dispatchAuthorized=false`, `task_resolution=UNRESOLVED_TASK_ID`, no task text.
- Kit descriptions do not match its code: the prose bit names differ from the exporter's `open/actionable/gate_ready/controller_actionable/code_or_read_hint/source_current`. Trust the code.
- `atlas-recommendation-runner` and `atlas-recommendation-accelerator` (Nov 30 zips): static scan only. Stdlib; HTTP calls limited to allowlisted 127.0.0.1 ports; the runner POSTs `/api/recommendations` on the live app :5173, so it creates real jobs. Do not run without approval. Not executed.
- `atlas_qlora_seed.zip`: 80 synthetic candidates (not verified patches or admitted training rows); `source_revision` deliberately null. The author's `test-results.txt` says 5/5 OK; this was NOT re-run in this pass (a test run was blocked by the auto-mode permission check, and I did not work around it).
- Pending: record the QLoRA test re-run and the recommendation runner's live-target decision once the operator decides.

## COLAB FINISHING LEDGER (2026-12-01, Claude; focus: Colab G4; no checkboxes for external gates)

Scope: finish the Colab-side preparation. Everything below is local, gitignored staging under `.tmp/atlas/`. Nothing was uploaded, installed on Colab, trained, or run on a GPU.

### Verified in this session
- Parent Atlas G4 bundle: `.tmp/atlas/parent-atlas-g4-drive-bundle-2026-12-01/` (73 files, 44.6 MB), `BUNDLE-MANIFEST.json` with `exportApproved: false`. Secret-pattern scan clean; every file matches its recorded SHA-256.
- RAPIDS closure: `.tmp/atlas/colab-rapids-stack-2026-12-01/` (15 files), import closure resolved with no unresolved imports; 162 candidates listed, not copied.
- Notes extraction v1 and v2: `notes-review-v1/`, `notes-training-review-v2/` (4,116 documents, 27,730 checkboxes, 16,377 open observations). Exact-title crosswalk: `crosswalk-exact-title-v1.jsonl` (6,725 unique candidates, 44 ambiguous, 9,608 no match). Candidates only; not completion proof.
- Acceptance and regression tests: staging root 31/31; prompt-eval 25/25 (validator 18, preflight 8, plus one suite entry); notes kit synthetic 4/4.
- Prompt-eval: protocol corrected to 249 tasks (9 x 25 + 24), historical protocol preserved, `run_eval.py` reports 249 NOT_RUN (no responses exist; no results invented).
- Training gates: fail-closed data gate, stage flags off by default, MLP and GEPA wrappers wrap existing owners (`advisory_ranker.py`, `parent_atlas_dspy_repair.py`); execution refused in this pass.
- Existing trainers confirmed tracked: `scripts/train_lora_adapter.py` (no data gate; stale `/workspace` default), `advisory_ranker.py`, `train_tool_cross_encoder.py`, Unsloth/QLoRA notebooks under `python/atlas_okf_learning_colab/` and `scripts/unsloth-training/`.
- The v2 EG2 notebook (`colab_atlas_gpu_analysis/notebooks/parent_atlas_eg2_adaptive_graphrag_v2.ipynb`) is untracked and has no trainer, by design.
- `colab_atlas_gpu_analysis/requirements.txt` is excluded by `.gitignore` line 706 (`*.txt`), not merely untracked.

### Colab blockers (operator or approval)
| ID | Blocker | Owner |
|---|---|---|
| COLAB-G4-01 | No Colab G4 runtime confirmed; hardware first cell not run | operator |
| COLAB-G4-02 | TensorRT-RTX EG2 worker on :18094 not available; notebook refuses to run without it | operator / EG2 owner |
| COLAB-UP-01 | Upload to Google Drive / Colab requires explicit approval after review | operator |
| COLAB-SEC-01 | Literal fallback DB password in `prove_radix_simdjson_tricubic_rpc_alignment_v1.py` (excluded from bundle); rotation required | security owner |
| COLAB-REV-01 | 81 quarantined files in notes v2 need human review (names only in `skipped.jsonl`) | operator |
| COLAB-DATA-01 | No reviewed training examples; data gate fails by design | human reviewers |
| COLAB-MODEL-01 | Base model decision (Gemma 4 E4B as trainer has it, or Ornith 35B with pinned revision and licence check) | operator |
| COLAB-GRANT-01 | YOLOX weight grant draft unsigned (`licence/yolox-weight-grant-DRAFT.json`) | operator |

### Colab work that remains (no approval needed for local items)
- [ ] Dependency-complete bundle review for the six GPU helpers and EG2 worker (import tests on Linux; not yet executed).
- [ ] Linux-compatible requirements groups (`requirements/*.txt`) for numerical RAPIDS, EG2 TensorRT-RTX, orchestration and training; pin only after the allocated Colab runtime is inspected.
- [ ] First-cell environment receipt (GPU, SM 120, VRAM, disk, package versions) written as a schema-checked receipt.
- [ ] 100-record EG2 canary plan and schema (execution gated on COLAB-G4-02 and EG2-PROV-02).
- [ ] 25-task prompt-eval pilot (execution gated on live preflight approval).
- [ ] Re-run the bundle manifest after any file change; keep `exportApproved: false` until human review.

### Not in scope for Colab finishing
Production hardening (SEC-SHELL-02, SEC-TOOLS-02/03, HARDEN-02/03, DEV-BYPASS-01, STASH-01, DISK-01), keyframe/character reconstruction, and any canonical EG2 write. These stay in their own owners.

## HANDOFF CLOSEOUT (2026-12-01, Claude; proposals recorded, none executed; no checkboxes changed)

### Review of the two handoffs received after the Colab ledger
1. AST/CST symbol registry and historical reconciliation. Historical results cited there (937/937 Svelte components parsed, 31/31 extractor tests, 12 if-block extent disagreements, sgconfig.yml mapping .svelte to HTML with no rule directories) are NOT verified in this session. Recover them from the named reports before reuse. The current branch's sgconfig.yml status must be checked first.
   - Reconciliation counts conflict: 9,473 unmatched (extractor, substring-free) vs 9,608 unmatched (exact-title). Different procedures; reconcile before quoting either.
   - Exact-title unique matches (6,725) are candidates. Board state for each must be resolved before any completion claim.
   - Registry owners named in the handoff (`svelte-ast-extractor.mjs`, `promote-ast-symbols-to-registry.mjs`, the canary and repair planners) must be extended, not duplicated.
   - Proposed first action: build one consolidated table of requirement → OpenSpec task → source file → exact symbol → test → gap, from existing artifacts only.
2. Video keyframe pipeline. Proposed ownership: `durable-video-analysis-v1.ts` owns job lifecycle; FFmpeg/FFprobe owns decoding and motion samples; `atlas_keyframe_select_v1.py` owns adaptive selection via a validated adapter; PyAV provides frame access. Three frame kinds must stay distinct: codec keyframe, analysis keyframe, motion sample.
   - Timestamps: use integer PTS in a declared timebase. Do not derive time from frame number times an assumed FPS (WebM can be variable frame rate).
   - Shared observation fields are proposals and must extend the existing observation contracts, not add a second schema.
   - Blocking gaps per stage: durable worker integration, source-clock alignment, YOLOX preprocessing parity, SAM 2 part-mask evaluation, depth normalization, OCR source coordinates, Whisper-to-PTS alignment, tracking continuity, Colab vision runtime.

### Status at close
- Colab preparation: staged and tested locally (see COLAB FINISHING LEDGER above). Upload, G4 runtime, TRT-RTX worker, credential rotation, review of quarantined files, training data and base-model decision remain blocked on operator action.
- AST/CST registry reconciliation: NOT STARTED beyond the exact-title candidate count.
- Video keyframe orchestration: NOT STARTED. Ownership decision is a proposal awaiting approval.
- Character/reconstruction milestone: NOT STARTED.

### Next session, in order (each needs no approval unless marked)
1. Recover the historical Svelte and AST evidence named above; check sgconfig.yml on the current branch.
2. Build the consolidated requirement → task → source → symbol → test table from existing artifacts (read-only).
3. Resolve board state for the 6,725 unique candidates; list the 44 ambiguous matches for human choice.
4. Approval needed: video sampler ownership decision; any upload; any GPU run; any canonical write.

## NEXT-EXECUTION HANDOFF RECORD (2026-12-01, Claude; proposal only; no checkboxes changed)

Received: three-track handoff (Batch A historical corpus; Batch B numerical research; Batch C keyframe reconstruction; Batch D Colab and learning). Not executed in this session.

Review points carried forward:
- The unmatched counts (9,473 extractor vs 9,608 exact-title) use different procedures. Reconcile before quoting either.
- SOM and SVD are numerical tools in this repo, not learning methods. Present them as such.
- GPU batch sizes (for example 8,000 rows) are unmeasured. The vector-size figures are raw memory only.
- Graphify snapshot is about 36.7 days old (52,8xx min at last check). It is not current graph authority.
- Keep PostgreSQL 18 canonical. DuckDB for the temporary research corpus. CouchDB, nanoarrow and QUIC remain optional challengers pending demonstrated need.

Batch A first step (read-only, CPU, no approval required): join the 6,725 unique exact-title candidates (from `notes-training-review-v2/crosswalk-exact-title-v1.jsonl`) to their frozen board states in the 2026-12-01 workboard. Output: a state report (open, completed, stale, missing). The 44 ambiguous matches go to a human-review list. Nothing is written to the board or any canonical store.

Blocked for later: Colab GPU runs, Ornith 35B inference, DSPy pilot, MLP and GEPA executable adapters, keyframe end-to-end fixture (needs durable-worker ownership decision), production hardening items listed in the closeout section.

## HANDOFF 2026-12-01 (Claude; proposal and receipts only; no checkboxes changed)

Status is taken from receipts on disk, not from earlier narrative. Scratch paths are under `.tmp/atlas/`.

| Pass | Verified state | Receipt or path |
|---|---|---|
| Pass 1 board join | Verified: 16,377 observations; 6,725 unique (6,524 open on board, 201 stale source); 44 ambiguous, all resolved by exact source+line; 9,608 no identity | `pass1-board-join-2026-12-01/pass1-receipt.json` (checksums match) |
| Reconciliation methods | Snapshot-block 9,473 unmatched vs exact-title 9,608; difference 135 = 75 review + 60 ambiguous candidates | `pass1-receipt.json` |
| Notes extractor | Recovered from Downloads (`Parent_Atlas_Notes_Reconciliation_Kit (1)`, byte-identical to the other copy); staged to `tools/notes-reconciliation-v1/`; kit tests 4/4 and extended tests 5/5 pass under py3.13 -I | `marker-extension-receipt.json` |
| Marker extraction | TODO/FIXME/XXX, file refs, test refs, symbols with UTF-8 byte spans; 4,115 docs scanned, 1 rejected (this ledger, changed since snapshot); quarantined 81 excluded | `markers.jsonl`, `differential-markers.json` |
| Pass 2 OAK | Live `:8095` label search works; 7/323 canary terms match (coarse `ATLASDOM:*` labels only) | `keyword-oak-summary.json`, `oak-canary.jsonl` |
| Pass 2 OBO | Existing helper `obo_taxonomy_topk_helpers_v1.py` run in `miniforge-nlp-sidecar` on 6,524 candidates; 79 terms; `ATLASEXT:md` matches all rows (file-type, not content) | `pass2-obo-2026-12-01/obo-receipt.json` |
| Prefill/KAG/RAG pack | Exists (written by another session 12:42–12:44); checksums and counts verified; all PROPOSAL_ONLY | `.tmp/atlas/prefill-kag-rag-candidates-2026-12-01-v1/manifest.json` |
| Columnar corpus bundle | DuckDB counts and artifact hashes in the receipt are present; hashes re-verified. Could NOT reproduce here: no DuckDB/Polars/PyArrow in Windows Python, Node duckdb binding not built. Writer recorded as repo Node duckdb 1.4.4 | `prefill-kag-rag-colab-corpus-2026-12-01-v1/build-manifest.json`, `duckdb-verification.json` (has a `duckdb-tmp/` folder not yet reviewed) |

### Environments (checked read-only)
- Windows Python 3.13.5: no polars, duckdb, pyarrow, torch, numpy.
- `miniforge-nlp-sidecar` container: numpy, pyarrow, networkx; no duckdb, polars.
- `atlas-gpu-8098` container: polars, pyarrow, cudf, cugraph, cuvs, cupy; no duckdb.
- `atlas-neural-decoder` container: torch; `legal-ai-langgraph` container: langgraph.
- WSL2 Ubuntu (started 2026-12-01 for inspection; it was Stopped before): system Python 3.12.3. Envs (read-only):
  - `atlas-rapids-cu13` py3.14.6: pyarrow, torch, cuDF, cuGraph, cuVS, numpy; no duckdb, polars.
  - `atlas-cutile-cu132` py3.14.6: torch, cuda.tile; no duckdb, polars, pyarrow.
  - `atlas-dspy-exp` py3.13.13: DSPy only; no duckdb, polars, pyarrow, numpy, torch.
  - `parent-atlas-embeddinggemma2` py3.14.6: pyarrow, torch, cuDF, cuGraph, cuVS, numpy; no duckdb, polars.
- Nothing in WSL2 has DuckDB or Polars.

### Blockers and decisions
1. Pass 3C needs DuckDB and Polars. Proposed: new small CPU venv `atlas-columnar-cpu` in WSL2 (not the RAPIDS env; CLAUDE.md forbids a second RAPIDS env). Needs explicit approval.
2. Re-verify the columnar bundle's DuckDB counts and Parquet readback in an environment with the binding; record which environment ran it.
3. Review `prefill-kag-rag-colab-corpus-2026-12-01-v1/duckdb-tmp/` before any export.
4. TabFM: named by the operator; no code found in `python/` or `scripts/` (docs mention only). Needs definition before a pass uses it.
5. Pass 4 (EG2, cuVS, cuGraph, clustering, Polars-on-RTX) is Colab work; upload to Colab needs explicit approval. Not started.
6. Blocked by ontology qualification: concept IDs and feature IDs (OBO matches are coarse).
7. Unresolved: stable-key candidates to real task IDs and admitted workspace/source revisions. All `taskId` values remain null.
8. Security: `COUCHDB` runner `setup-couchdb-mapreduce.mjs` / `run-mapreduce-pipeline.mjs` falls back to a hardcoded default password; move to `.env.local`. Not changed.

### Next executable step (no install needed)
Re-run `atlas-columnar` checks only after decision 1. Until then, the offline work left is: review `duckdb-tmp/`, define TabFM (decision 4), and record the ontology-qualification gap (decision 6).

## PASS 3C VERIFICATION RECEIPT (2026-12-01, Claude; read-only; no checkboxes changed)

Scope: independent reopen of the existing columnar corpus. No regeneration, no canonical or projection writes, no upload.

| Check | Result |
|---|---|
| Environment | Existing WSL2 env `~/.venvs/atlas-dspy-exp` (py3.13.13). Installed `duckdb==1.4.4`, `polars==2.2.0`, `pyarrow==26.0.1`. No new venv created; the planned `atlas-columnar-cpu` was superseded by reuse |
| DuckDB counts (scratch copy, `read_only=True`) | Match receipt for all 7 tables: prefill_candidates 6,524; kag_relation_proposals 6,524; rag_evidence_pointers 16,169; reconciliation_review 9,853; keyword_frequency_proposals 500; observation_term_features 443,535; lexical_vocabulary 148,670 (+ build_metadata 1) |
| Artifact SHA-256 (build-manifest) | 11 of 11 match |
| Parquet row counts (polars scan) | Match manifest for all 7 Parquet tables |
| Lexical coverage | 16,169 pointers; 16,168 unigram obs; 16,099 bigram obs. Gap fully explained: 1 pointer with no tokens (`next_steps/production-ready-gitignore-drizzle-audit.md`, line 216); 69 single-token observations with unigrams but no bigrams. 16,168 − 69 = 16,099. No feature rows lack a pointer |
| `duckdb-tmp/` | Empty; nothing to exclude |

Not done here: Polars GPU engine (`cudf-polars`) is not present in `atlas-dspy-exp`; the RAPIDS env lacks Polars. Not done: OBO/source-location join (step 7), SVD/KMeans baseline (step 8), Arrow/ARPC parity (step 9), Colab bundle (step 10).

Standing correction: the earlier "atlas-rapids-cu13 has DuckDB" result was wrong; DuckDB is absent there.

## PASS 3 STEP 7 RECEIPT: OBO TO SOURCE-LOCATION JOIN (2026-12-01, Claude; read-only; no checkboxes changed)

Receipt: `.tmp/atlas/pass3-join-2026-12-01/pass3-obo-source-join-receipt.json` (scratch, not canonical).

| Check | Result |
|---|---|
| Join key | `observationId`, 6,524 of 6,524 joined; 0 unmatched either side |
| Location agreement | `file_path` = `evidenceLocator.repoPath` on 6,524; `line` = `evidenceLocator.line` on 6,524 |
| Semantic coverage (excluding `ATLASEXT:*`) | 3,058 of 6,524 (46.9%) have any non-extension term |
| Domain-only coverage (`ATLASDOM:*`) | 2,665 of 6,524 (40.9%) |
| Language tags (`ATLASLANG:*`) | Reported separately; treated as structural, not domain, pending review |

Not yet established: that the 79 OBO terms are the right ontology for these files (the mapper is coarse). Still open: step 8 (sparse SVD/KMeans baseline), step 9 (Arrow/ARPC parity), step 10 (Colab bundle). Nothing was written to canonical stores or the board.

## PASS 4 STEP 8 RECEIPT: SPARSE SVD + KMEANS BASELINE (2026-12-01, Claude; CPU only; no checkboxes changed)

Receipt: `.tmp/atlas/pass4-baseline-2026-12-01/pass4-svd-kmeans-baseline-receipt.json` (scratch). Runner: RAPIDS env python, CPU sklearn, `gpu_used: false`. The DuckDB-less `atlas-dspy-exp` env was not used for this step.

| Setting | Explained variance | Silhouette (sample 2000) | ARI vs OBO ATLASDOM (diagnostic only) |
|---|---|---|---|
| SVD 64, k=8 | 0.055 | 0.041 | 0.043 |
| SVD 64, k=16 | 0.055 | 0.062 | 0.013 |
| SVD 128, k=8 | 0.089 | 0.024 | 0.018 |
| SVD 128, k=16 | 0.089 | 0.036 | 0.027 |

Matrix: 6,524 candidate rows, 116,070 observed term columns, 246,258 nonzeros, no empty rows. Sparse TF-IDF (`termFrequency*idf`, L2-normalized); no dense vocabulary.

Reading: lexical structure at this population is weak. Silhouette is near zero and ARI against coarse OBO labels is near chance. Treat this as a floor, not a finding. OBO labels are not gold. Not established: any domain discovery from these features. The 128-dim SVD explains only 8.9% of variance, so the sparse features are not low-rank in a useful sense at this size.

Still open: step 9 (Arrow/ARPC parity), step 10 (Colab bundle), EG2 embeddings for a stronger dense baseline (step 11).

## PASS 5 STEP 9 RECEIPT: ARROW IPC ROUND-TRIP + ORDINAL CHECK (2026-12-01, Claude; read-only; no checkboxes changed)

Receipt: `.tmp/atlas/pass5-arrow-2026-12-01/pass5-arrow-ipc-roundtrip-receipt.json` (scratch). Env: `atlas-dspy-exp` (pyarrow 26.0.1). nanoarrow NOT added.

| Check | Result |
|---|---|
| Arrow IPC stream round-trip, 7 Parquet tables | 7 of 7: schema equal and values equal; row counts match source |
| Null counts and integer widths | Recorded per column in the receipt |
| Candidate ordinal | 6,524 unique, 0..6,523 |
| Feature ordinal | Separate local ordinal space (0..16,168). One ordinal per observation; 16,168 distinct; one gap = the observation with no lexical features |

Correction: an earlier cross-table ordinal comparison in this session reported 6,524 mismatches. That check compared two different ordinal spaces and is withdrawn. The feature manifest states `ordinalAuthority: proposal-only local ordinal; not CandidateOrdinalMapV1`.

Not done: ARPC/MessagePack transport parity, native C++ or SIMD parity, nanoarrow (gated on this passing; the round-trip passes, but the CandidateOrdinalMapV1 binding is still missing). Still open: step 10 (Colab bundle), step 11 (EG2 embeddings, needs GPU approval).

## PASS 6 STEP 10 RECEIPT: REVIEWED COLAB BUNDLE MANIFEST (2026-12-01, Claude; staged only; NOT uploaded; no checkboxes changed)

Receipt: `.tmp/atlas/colab-bundle-2026-12-01-v1/bundle-manifest.json` (scratch). Status `STAGED_NOT_UPLOADED`. No data was copied; the manifest lists 17 files with bytes and SHA-256.

| Check | Result |
|---|---|
| Included | Corpus (`corpus.duckdb`, 7 Parquet, build/verification/feature manifests), OBO mapping + receipt, pass 3/4/5 receipts |
| Build-manifest checksum match | 11 of 11 |
| Quarantine | 81 `POTENTIAL_SECRET_FILE_QUARANTINED` sources; 0 corpus rows reference them, by sha256 or path |
| Secret scan | Keyword scan over bundle text and DuckDB text columns: no credentials. Two vocabulary terms ("password", "secret") in lexical features reviewed as false positives. Values not printed |
| Excluded | `duckdb-tmp/` (empty); the CouchDB MapReduce runner with an embedded default password (must move to `.env.local` first); numerical helpers (EG2, CSR, CAGRA, SOM, Hilbert, PageRank) not yet reviewed for credentials or ownership; no notebook created |

Upload to Colab, any GPU run, and any canonical write each still need separate explicit approval. Still open: step 11 (real EG2 embeddings and GPU analysis, needs approval), step 12 (RLM, BitFrost, MLP integration).

## PASS 4 STEP 11 RECEIPT: EG2 768-D CPU EMBEDDINGS (2026-12-01, Claude; CPU only; challenger only; no checkboxes changed)

Receipt: `.tmp/atlas/pass6-eg2-cpu-2026-12-01/pass6-eg2-cpu-embedding-receipt.json`; vectors `eg2-768-document.npy` (6,524 x 768 float32, row order in `observation-ids.json`). Model `google/embeddinggemma-2`, float32, CPU (`CUDA_VISIBLE_DEVICES` empty), model `Document` prompt, max 256 tokens, L2-normalized.

| Check | Result |
|---|---|
| Rows / dim | 6,524 / 768 |
| Norms | all 1.0 (min and max) |
| Non-finite values | none |
| Encode time / peak RSS | 843 s / 4.8 GB |
| Role | `CHALLENGER_EMBEDDING_ONLY`; not canonical; no DB or index writes |

Not done: MRL truncation, clustering or similarity analysis on these vectors, and any GPU use. Still waiting on approval to create the `atlas-columnar-cpu` env (dry-run reported earlier).

## PASS 4 STEP 11 ACCEPTANCE + MRL + EXACT KNN (2026-12-02, Claude; CPU only; no new inference; no checkboxes changed)

Receipt: `.tmp/atlas/pass6-eg2-cpu-2026-12-01/pass6-eg2-acceptance-receipt.json`.

| Check | Result |
|---|---|
| Rows / dim / dtype | 6,524 / 768 / float32, all finite |
| Norms | 0.9999999 to 1.0000001 |
| Row alignment | matches `input.jsonl` observation order exactly |
| Snapshot | `google/embeddinggemma-2` @ `f9972ac22e696a105c482202646979e33e4b5a1e` |
| Tokenizer / weights SHA-256 | `tokenizer.json` 4d777ef5…; `tokenizer.model` e594c8a9…; `model.safetensors` 197a3296… (matches the HF blob name) |
| Prompt | `title: none | text: ` (Document) |
| Token lengths | median 36; max 1,361; 163 of 6,524 (2.5%) exceed the 256 cap and are truncated (explicit audit) |
| Receipt checksum | `.npy` matches the receipt |
| MRL prefixes 512 / 256 / 128 | derived and renormalized; no inference |
| Exact KNN (k=50, blocked cosine, self excluded) | `eg2-768-knn50-ids.npy` (uint32), `eg2-768-knn50-scores.npy`; mean top-1 score 0.842 |

Not done: text-only encoder configuration, Clustering/Classification prompt comparisons (each needs a new CPU inference run; not started), ordinal-space join through CandidateOrdinalMapV1, ARPC/MessagePack and native radix parity, Colab helper closure review, and ontology incidence arrays. Remaining GPU, upload and training steps still need separate approval.

## EG2 CLOSURE STATUS, READ-ONLY VERIFICATION (2026-12-02; no checkboxes changed; no writes)

| Item | Verified result |
|---|---|
| PG18 RTX rows (`semantic_768_eg2_trt_rtx_v1`) | 15,404 rows; all embedded; all with `input_sha256`; 35 `input_truncated` |
| PG18 Q8 challenger rows (`embeddinggemma2-q8-challenger`) | 1,000 rows; no `input_sha256`; outside the RTX lane |
| HNSW index | `codebase_chunk_eg2_trt_rtx_v1_hnsw` valid (`indisvalid`, `indisready`); planner uses it for kNN |
| Recall@10 vs exact (index scans disabled) | 100 deterministic queries: mean 0.9970, min 0.9000. Ties not separated |
| Bindings in `atlas_workspace_source_bindings` | `sha256:09f3bf51…` 20,645; `sha256:296da411…` 20,645 (both present; neither marked superseded) |
| Binding reconciliation | 32,027 − 8,301 not in graph − 3,078 content mismatch − 3 registry mismatch = 20,645 (exact) |
| Qdrant | No RTX collection. `codebase_chunks_eg2_768_q8`: 1,271 points, 0 indexed. `codebase_chunks_768_v2`: 52,816 points, 49,867 indexed |
| 5,000-row manifest `eg2-cohort-approved-dirs-5000-v1.ndjson` | sha256 `d80ce2bd…`; 5,000 rows; 3,452 distinct `relativePath`; 2 truncated at 512. The earlier `1e9a46e6…` version is superseded |
| Provenance audit on current manifest (scratch copy, read-only) | 5,000 exact binding-derived proofs; 0 refused; `writesPerformed: false` |
| Grant draft `eg2-cohort-approved-dirs-5000-grant-request-v1.json` | 3,452 paths; matches manifest exactly; no wildcard. Not approved; not inserted |
| Graphify daily status (read-only) | BLOCKED: `GRAPHIFY_SNAPSHOT_STALE_OR_UNREADABLE` (last run 53,4xx min old); `ADMISSION_NOT_SAFE_TO_PROJECT` (10 of 11 predicates below PASS). Host free RAM 0.66 GiB |
| GPU lease | Released, generation 16 (`157c3906…`). `:18094` not listening |

**Open approvals (not granted):**
1. Insert the 3,452-path grant and the 5,000-row PG18 EG2 write.
2. Lift the `--apply` 100-row cap, or run 50 bounded 100-row batches.
3. Mirror the RTX rows to Qdrant (projection write; no RTX collection exists).
4. Graph refresh to bind the 11,382 excluded sources (canonical write).

**Next read-only steps:** reconcile `sha256:296da411…` vs `sha256:09f3bf51…` bindings; identify the 9 Q8 rows that lack correspondence; recall test on exact ties.

## EG2 CANARY PROJECTIONS, READ-ONLY CHECK (2026-12-02; no checkboxes changed; no writes)

Verified directly against Qdrant `:6333` (GET only):

| Collection | Verified | Status |
|---|---|---|
| `codebase_chunks_eg2_trt_rtx_canary_100` | 100 points; 100 indexed; green | Isolated canary (f32 HNSW, unquantized) |
| `codebase_chunks_eg2_trt_rtx_canary_100_turbo8` | 100 points; 100 indexed; green; `scalar` int8, quantile 0.99, `always_ram: true` | Isolated quantized canary |
| `codebase_chunks_768_turbo8` (live) | 5,000 points; 0 indexed; no quantization | Still an unquantized exact scan. Not a quantized HNSW |

Reported, not verified here (source: pasted session reports, not re-run):
- 20-query parity vs PG18 exact scan: f32 HNSW recall@10 1.0 (p95 49.29 ms); int8 rescore 1.0 (p95 10.7 ms); int8 no-rescore 0.965 mean, 0.90 min. Receipt `.tmp/review/eg2-canary-turbo8-parity-v1.json`.
- TurboVec sidecar contract: 6/7 pass. Failing check: gRPC search returns `[]` while HTTP returns 100 IDs. Report `docs/reports/turbovec-sidecar-contract.json`.

Still open (unchanged approvals):
1. 5,000-row grant (3,452 paths, draft matches manifest `d80ce2bd…`) and PG18 write.
2. Lift the 100-row `--apply` cap, or run 50 bounded batches.
3. Mirror RTX rows to Qdrant (no RTX collection; the 100-row canary is isolated, not the production mirror).
4. Graph refresh to bind the 11,382 excluded sources (canonical write; Graphify status BLOCKED).

Open read-only gaps:
- Diagnose TurboVec gRPC search returning `[]` (rerun the contract test to confirm).
- Map the 1,271 points in `codebase_chunks_eg2_768_q8` to PG18's 1,000 Q8 rows.
- Reconcile the `296da411…` and `09f3bf51…` binding sets (both 20,645; neither marked superseded).
- Step 4: build the ACE sealing adapter (code only).

## HANDOFF FOR 2026-12-03 (read-only verification of pasted session reports; no checkboxes changed; no writes)

Verified on disk this session:

| Claim | Evidence | Result |
|---|---|---|
| 5,000-row manifest, 0 refused | `.tmp/review/eg2-binding-derived-provenance-1796191084090.json` | checked 5,000; exact 5,000; duplicates 0; refused 0; `writesPerformed: false`; manifest `sha256:d80ce2bd…` |
| 100-row turbo8 canary parity | `.tmp/review/eg2-canary-turbo8-parity-v1.json` | `writesToPg18: 0`; green; 100 points; int8 quantile 0.99; 20 queries (see report for recall and p95 values) |
| TurboVec contract, 6 of 7 | `docs/reports/turbovec-sidecar-contract.json` | `search: false`; the other six checks pass |
| Grant draft | `.tmp/review/eg2-cohort-approved-dirs-5000-grant-request-v1.json` | matches manifest (3,452 paths); not approved; not inserted |

Note: the provenance report's manifest path refers to the 5,000 manifest version with sha256 `d80ce2bd…`. The older `1e9a46e6…` version is superseded and must not be used.

### Tomorrow, in order

1. **TurboVec gRPC search (`search: false`).** Rerun `node scripts/atlas/test-turbovec-sidecar-contract.mjs` to confirm, then diagnose why gRPC returns `[]` while HTTP returns 100 IDs. Read-only.
2. **Step 4: ACE sealing adapter (code only).** Build the adapter that constructs a `ParameterAssemblyPlanV1` and enforces `validatePacketAssemblyPlanV1(plan, { sealing: true, resolvedBuffer, expectedRevisions, requiredRepresentations })`. Add tests. No canonical writes.
3. **Read-only reconciliations.** Map the 1,271 points in `codebase_chunks_eg2_768_q8` to PG18's 1,000 Q8 rows. Decide which of the two binding sets (`sha256:296da411…` or `sha256:09f3bf51…`) is canonical, and mark the other superseded only after approval.

### Blocked on explicit approval (do not start without it)

- 5,000-row grant insert and PG18 EG2 write (3,452 paths).
- Lifting the 100-row `--apply` cap, or running 50 bounded 100-row batches.
- Qdrant mirror of the RTX rows (projection write; none exists for the RTX representation).
- Graph refresh to bind the 11,382 excluded sources (canonical write; Graphify status BLOCKED).

### Not evaluated in this handoff

The browser/3D, Plato's Key, Kafka/Debezium, and Gemma 4 research claims in the pasted reports are unverified and out of scope for EG2 closure.

## REVIEW OF PASTED LOCAL-LLM / BROWSER / 3D NOTES (2026-12-02; read-only; no checkboxes changed; no writes)

Scope decision: none of these items is on the EG2 closure path. Recorded as proposals only.

| Pasted claim | Check | Disposition |
|---|---|---|
| llama.cpp `--no-mmap`/`--mlock` removed; use `-lm mlock` (b10145+) | Installed `C:\Users\james\Desktop\llama-server-cuda\llama-server.exe` still lists `--mlock`, `--mmap/--no-mmap`, `LLAMA_ARG_MLOCK`, `LLAMA_ARG_MMAP`; no `-lm`/`--load-mode` | Not true for our binary. Version-dependent. Do not change launcher flags until a binary upgrade is verified |
| Launcher flag exposure | `scripts/launch-turboquant.ps1:944` and `scripts/launch-turboquant.fixed.ps1:943` pass `--no-mmap` in the MTP draft-model dry-load probe | Works with the installed binary. Re-check if the binary is upgraded; if the flag is removed, the arch-error probe would misreport |
| Small-model candidates (Qwen3.5-0.8B Q8_0; Qwen3-1.7B Q4_K_M) | Not verified; not in our stack | Proposal only |
| `--fit off` to stop silent context shrinking | Not verified against our binary | Proposal only; test before use |
| Browser wllama / WebGPU tok/s, buffer limits, Firefox dispatch overhead | Third-party, unverified | Proposal only; outside EG2 scope |
| Cross-origin isolation headers in `hooks.server.ts` for SharedArrayBuffer | Not checked in this pass | Proposal only |
| ComfyUI Plato's Key swap, TRELLIS.2 / Kimodo / ARDY 3D stack | Out of scope for this repo's EG2 work | Not tracked here |
| EG2 production sequence (ORT/TRT-RTX pin, PG18 io_uring benchmark, outbox to Qdrant/Neo4j) | Overlaps the handoff; outbox preferred over dual writes | Already covered by the 2026-12-03 handoff. PG18 io_uring vs sync benchmark is a new read-only candidate |

Tomorrow's handoff items (unchanged): TurboVec gRPC search diagnosis; ACE sealing adapter (code only); Q8 point-to-row mapping; binding-set canonical decision. Approvals still required: 5,000-row write, 100-row cap, Qdrant RTX mirror, graph refresh.

## REVIEW: CRIME-SCENE RECONSTRUCTION CLAIMS (2026-12-02; read-only; no checkboxes changed; no runtime tests run)

Source of claims: `CLAUDE.md` ("Reconstruction 3-Track Architecture") and memory note `reconstruction-3-tracks.md`. Checked against files on disk.

| Claim (notes) | Evidence on disk | Status |
|---|---|---|
| Missing: SceneIntent schema | `sveltekit-frontend/src/routes/api/reconstruction/scene-intent/+server.ts` exists, with a storybook route spec | Notes out of date. Schema route exists; schema contents not reviewed |
| Missing: deterministic compiler | `sveltekit-frontend/src/routes/api/reconstruction/compile/+server.ts` exists | Notes out of date. Determinism not tested |
| Missing: TRELLIS pipeline | `TRELLIS` appears in `courtroom/runtime/actor-runtime.ts`, `courtroom/models` route and `packages/parent-atlas/INTEGRATION-GUIDE.md` | Partially present. No end-to-end pipeline found |
| Missing: Mixamo registry | `mixamo` appears in `lib/character-animation/glb-clip-sampler-v1.ts` and `courtroom` code | Partially present. Registry not located as a single owner |
| `/demos/crime-reconstruction` route | Not present under `sveltekit-frontend/src/routes/demos/` | Missing, as CLAUDE.md implies |
| ~70% of renderer exists (`src/lib/courtroom/`) | `courtroom/` contains animation clip bank, clip registry, target admission, atlas legal motions and related specs | Consistent with notes. Not rendered or run here |
| Chain of custody, SHA-256, `evidence_3d_assets` | Not checked in this pass | Open |
| Export ZIP, queues | Not checked in this pass | Open |

Gaps before any claim of completeness:
1. Add the missing demo route or retire the reference in CLAUDE.md.
2. Run the reconstruction specs (`storybook.route.spec.ts` and courtroom animation specs) before treating them as working.
3. Verify chain-of-custody hashing and the export path. Both are required by the design rules.
4. Keep the "demonstrative reconstruction, not original footage" label on every output.

Scope: this is separate from EG2 closure. No canonical writes, GPU use or uploads were involved.

## REVIEW: KAFKA / PLATO'S KEY / TENSORRT-RTX / PG18 IO / 3D-MOTION PASTE (2026-12-02; read-only; no checkboxes changed; no writes)

Verified on disk:
- `.venv-eg2-gpu`: `onnxruntime-ep-nv-tensorrt-rtx-cu13` **0.5.0**, `onnxruntime` **1.32.0**.
- The paste states the TRT-RTX EP v0.5.0 targets ORT 1.25.0–1.30.0 (base 1.30.0) and that 1.31 changed the plugin EP API. The installed ORT 1.32.0 is outside that range.
- `scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1:68` reads versions at runtime; it does not pin them, so it accepts 1.32.0 silently.

Risk: the 100-row canary reportedly ran and was accepted on this combination (pasted report, not re-run). Acceptance of the canary does not prove the combination is supported for the 5,000-row cohort.

Action (needs your approval before changing the venv):
1. Confirm the EP and ORT pairing against the NVIDIA EP release notes, or pin ORT to 1.30.0 in `.venv-eg2-gpu`.
2. Add a version assertion to the launcher (refuse if ORT is outside the pinned range).
3. Re-run the 100-row `--verify-gpu-run` after any pin change, with PG18 readback. No canonical write without approval.

Classified as proposal or out of scope (no action now):
- Kafka/Debezium and Transactional Outbox: prefer the outbox if sync to Qdrant/Neo4j is approved later. Not started.
- Plato's Key cross-model mapping: P2/P3 research only. The search found no release under that name; claims unverified.
- PG18 io_method benchmark and `hnsw.iterative_scan` (P2/P3). The pgvector issue number cited (#906) was not checked.
- 3D / motion / TRELLIS.2 / Kimodo / ARDY / MotionBricks stack: not in this repo's EG2 path.
- Browser-LLM, llm.asm and Qwen RAM-residency items: see the earlier local-LLM review.

Still pending approvals: 5,000-row write, 100-row cap, Qdrant RTX mirror, graph refresh.

## HANDOFF ADDENDUM, 2026-12-02 (review of repeated session paste; no checkboxes changed; no writes)

Already recorded above: EG2 closure status, Graphify BLOCKED (0.66 GiB free RAM), grant draft (3,452 paths), 1,271-point Q8 collection, GPU lease released.

New from this paste:
- **Lane D (NB/LR and DSPy/GEPA) status: BLOCKED.** NB/LR needs held-out reviewed labels (none exist). DSPy/GEPA needs a live LM endpoint; `:8090` is stopped and the GPU is shared with `:18094`. Both are CPU or offline-only until those gates clear. Offline DSPy optimizer test (`DummyLM`) is not run.
- **Task-58695 (100-row `--apply`, pasted as IN_FLIGHT):** the exit code is not verified here. PG18 shows the 100 canary rows present (15,404 RTX rows total). Treat the run as complete only after its exit receipt is read.
- **Lease gen 13 vs gen 16:** the paste cites gen 13 as active; the current marker shows gen 16 released. Use the current marker as authority.

Tomorrow's first step is unchanged: TurboVec gRPC search diagnosis, then the ACE sealing adapter (code only). Four approvals remain open: 5,000-row grant and write, 100-row cap, Qdrant RTX mirror, graph refresh.

## ONNX/WEBGPU EG2 PARITY, NES LOD TEXTURE STREAMING GLYPH ALIGNMENT & LITERT.JS (2026-12-02; added per operator request; no existing checkboxes changed)

- [ ] **ONNX / WebGPU / EG2 Tokenizer & Tile Parity Cohort (`scripts/atlas/`):**
  - `scripts/atlas/gemma2-onnx-embed-server-v1.py`
  - `scripts/atlas/probe-onnx-cpu-webgpu-parity-v1.mjs`
  - `scripts/atlas/probe-onnx-webgpu-semantic-768-v1.mjs`
  - `scripts/atlas/prove-embedding-tokenizer-candidate-tiles-v1.py`
  - `scripts/atlas/prove-embedding-tokenizer-parity-v1.py`
  - `scripts/atlas/prove-embeddinggemma-full-pipeline-parity-v1.py`
  - `scripts/atlas/prove-embeddinggemma-onnx-failure-isolation-v1.mjs`
  - `scripts/atlas/prove-ollama-webgpu-semantic-768-parity-v1.mjs`
  - `scripts/atlas/prove-onnx-webgpu-embedding-tiles-v1.mjs`
  - `scripts/atlas/prove-onnx-webgpu-embedding-token-slices-v1.mjs`
  - `scripts/atlas/sem768-onnx-probe-child.mjs`
  - Gate: keep canonical `semantic_768` (`EmbeddingGemma`) in PG18; treat WebGPU/WASM tile/slice probes as non-canonical challengers until parity and `bytes/checksum` receipts pass.
- [ ] **NES LOD Texture Streaming & Glyph Alignment:**
  - Wire and verify `sveltekit-frontend/src/lib/webgpu/texture-streaming.ts` (`VER-02`, `scripts/atlas/prove-ver01-ver02-ver04-visual-rendering-v1.mjs`), `nes_chrom_packets`, and `assertPixelFilingAlignmentV1` (`256B` texture pitch / `16B` uniform alignment) for glyph atlas / LOD streaming without exceeding browser memory budgets.
- [ ] **LiteRT.js / `@litert-lm/core` (`0.19.0`) Browser Challenger:**
  - Review and benchmark `litertlm-js-webgpu` (`sveltekit-frontend/src/lib/ai/edge/phase23-litert-adapter.ts`, `atlas-browser-comparison-e2e-v1.ts`, `scripts/atlas/prove-gemma4-browser-paired-eval-preflight-v1.mjs`, `scripts/atlas/audit-gemma4-browser-artifacts-v1.mjs`) alongside `transformersjs-webgpu` and `onnxruntime-web` (`1.29.0`).
  - Keep browser MTP speculative decoding marked `UNVERIFIED` until measured against a pinned `.litertlm` artifact revision.

## TOMORROW HANDOFF PROMPT & ACE PACKET HELPER (2026-12-02; verified offline/read-only; no existing checkboxes changed)

### Verified Today (do not re-run unless editing those files)

- **Gate I runtime sealing:** `validatePacketAssemblyPlanV1(..., { sealing: true, resolvedBuffer, expectedRevisions })` wired into `executeSearchRuntimeWithComputeBridgeV1` (`sveltekit-frontend/src/lib/server/atlas/execution/search-runtime-compute-bridge-v1.ts`); **17/17** Vitest passed (`search-runtime-topk-caller-v1.spec.ts` + `packet-validator-v1.spec.ts`).
- **Offline DSPy `dspy.SIMBA` tournament:** `doc14_simba_metric_v1` + `run_simba_frozen_corpus_tournament_v1` (`python/atlas_graph_runtime/gepa_frozen_corpus_adapter_v1.py`); **20/20** pytest passed (`test_gepa_frozen_corpus_adapter_v1.py`, `test_dspy_predict_ace_recommender_v1.py`, `test_doc14_bounded_rlm_recommender_v1.py`).
- **Offline CouchDB / DuckDB / HyperRAG MessagePack / BYTEA Bitset / OpenAI Facade ACP:** **15/15** `node --test` (`hyperrag-packet-encoder-v1.test.mjs`, `couchdb-duckdb-kanban-rollup-v1.test.mjs`, `couchdb-offline-batch-v1.test.mjs`), **23/23** Vitest (`aligned-bitset-blob-v1.spec.ts`, `bitset-slice-descriptor-v1.spec.ts`), **7/7** pytest (`test_openai_facade_materializer_v1.py`) + `.tmp/review/openai-facade-offline-acp-v1.json` (`2,851` B).
- **Browser Small-LLM & LiteRT.js (`@litert-lm/core` `0.19.0`):** **2/2** Vitest (`src/lib/ai/e2b/session.browser-gate.spec.ts`), **7/7** `node --test` (`prove-gemma4-browser-paired-eval-preflight-v1.test.mjs`, `gemma4-browser-artifact-inventory-v1.test.mjs`).

### ACE Packet Helper (Offline / 0 Canonical Writes)

```powershell
# 1. Pure MessagePack ACE/HyperRAG packet emission + readback verification (0 DB writes)
node scripts/atlas/hyperrag-packet-materializer.mjs --emit-packets --limit 10 --out-dir .tmp/atlas/hyperrag-research-packets-v1

# 2. Offline OpenAI Facade + C-ABI Crockford ULID + ACP/A2A envelope materialization
py -3.13 scripts/atlas/openai_facade_materializer_v1.py --top-k 5 --acp > .tmp/review/openai-facade-offline-acp-v1.json

# 3. Runtime Gate I sealing + BYTEA bitset contract check
cd sveltekit-frontend && npx vitest run src/lib/server/atlas/execution/search-runtime-topk-caller-v1.spec.ts src/lib/server/atlas/packet-validator-v1.spec.ts src/lib/server/atlas/tensors/aligned-bitset-blob-v1.spec.ts src/lib/server/atlas/tensors/bitset-slice-descriptor-v1.spec.ts
```

### Tomorrow Handoff Prompt (Copy-Paste Ready)

```text
Continue Parent Atlas offline/read-only execution from openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md (do NOT repeat verified 100-row EG2 canary, 15,404 PG18 RTX rows, Gate I runtime wiring, or SIMBA DummyLM tests; do NOT write canonical PG18/Qdrant/Graphify without explicit approval).

Next priorities:
1. Diagnose and fix TurboVec :8791 gRPC `search` returning `[]` vs 100 HTTP IDs (`node scripts/atlas/test-turbovec-sidecar-contract.mjs`, currently 6/7 pass in `docs/reports/turbovec-sidecar-contract.json`).
2. Build candidate `atlas-toolhop` evaluation dataset (`review_status: "CANDIDATE_UNREVIEWED"`, `training_eligible: false`) from `.okf`, OpenSpec tasks, PG18 symbol registry, and 6,524x79 OBO incidence (`0` DB writes), plus offline held-out `semantic_768` / `turbo8` dense eval to address the `0/15` gate in `scripts/atlas/audit-agentic-error-fixing-readiness-v1.mjs`.
3. Keep pending operator approvals untouched until explicitly granted: (a) 3,452-path grant + 5,000-row PG18 EG2 write (`sha256:d80ce2bd...`), (b) 100-row `--apply` cap choice, (c) Qdrant RTX mirror, (d) Graphify refresh.
```

## REVIEW: WEBMCP AND LITERT.JS (2026-12-02; web search; no checkboxes changed; no code or writes)

| Item | What it is (sources) | Fit for this repo | Disposition |
|---|---|---|---|
| WebMCP | Proposed browser-side tool-exposure API, separate from the server-side MCP protocol. Chrome preview; status dates disagree across sources | Our MCP surface is server-side (TRACE `:8788`). WebMCP would only expose app tools to in-browser agents | Proposal only. Not on EG2 path. Revisit if browser agents are a goal |
| LiteRT.js | Google's WebGPU/WASM runtime for LiteRT (.tflite) models; LLM support announced May 2026; vendor benchmarks only | We run ONNX Runtime Web and Transformers.js in the browser. A second browser runtime would be a second owner | Proposal only. Do not add without a parity and need case. Vendor numbers unverified |

Sources: developers.chrome.com WebMCP docs and the WebMCP spec (webmachinelearning.github.io/webmcp); developers.googleblog.com LiteRT.js announcement.

Standing rule: one canonical runtime owner per capability (browser inference owner = onnxruntime-web / Transformers.js, per `package.json`). Any new browser runtime needs an explicit classification decision first.

Tomorrow's items and the four pending approvals are unchanged.

## IMPLEMENTATION PLAN FOR 2026-12-03 (0 to 100%; gated; no checkboxes changed)

Definition of 100%: every row below reaches its exit gate with a receipt. Rows marked APPROVAL do not start without your explicit approval. No row writes canonical state without approval.

| # | Task | Owner (existing) | Type | Exit gate (receipt) | Gate |
|---|---|---|---|---|---|
| 1 | Diagnose TurboVec gRPC search returning `[]` | TurboVec sidecar contract (`scripts/atlas/test-turbovec-sidecar-contract.mjs`) | Read-only + code | Contract 7/7 pass; `docs/reports/turbovec-sidecar-contract.json` updated | None |
| 2 | Confirm ORT / TRT-RTX pairing (ORT 1.32.0 installed) | `scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1` | Read-only | Written decision: keep 1.32.0 (vendor-supported) or pin 1.30.0 | APPROVAL before any pin change |
| 3 | Add ORT version assertion to launcher | Same launcher | Code | Launcher refuses out-of-range ORT; test added | None (code only) |
| 4 | Map 1,271 Q8 Qdrant points to 1,000 PG18 Q8 rows | Qdrant read + PG18 read | Read-only | Mapping receipt; mismatch list | None |
| 5 | Decide canonical binding set (`296da411…` vs `09f3bf51…`) | Workspace admission owner | Read-only analysis | Decision memo; supersession NOT applied | APPROVAL to mark superseded |
| 6 | Build ACE sealing adapter (`ParameterAssemblyPlanV1` from SearchRuntime + `hyperrag-packet-encoder-v1.mjs`, 4,096-token budget) | `validatePacketAssemblyPlanV1({ sealing: true })` | Code + tests | Adapter tests pass; fail-closed on stale revision, missing representation, bad checksum | None (code only) |
| 7 | Wire adapter into a runtime caller | SearchRuntime / ACE assembler | Code | One caller invokes sealing; test proves refusal path | None |
| 8 | Replace 29 refused rows in 5,000 manifest (or use current 3,452-path manifest) | Provenance audit (scratch copy) | Read-only + local file | Full refused list; replacement manifest audit 5,000/5,000 refused 0 | None (local file) |
| 9 | Regenerate grant draft from final manifest | Grant draft structure | Local file | Draft paths = manifest paths; checksum recorded | None (not inserted) |
| 10 | 5,000-row PG18 EG2 write | `build-eg2-index-batch-v1.mts --apply` | Canonical write | Grant inserted; 5,000 rows readback; `--verify-gpu-run` ACCEPTED | APPROVAL (grant + write) |
| 11 | Lift 100-row cap or run 50 batches of 100 | `eg2-reembed-batch-v1.mjs` (`assert100RowApplyCohortV1`) | Code change / batching | Either cap change approved and tested, or 50-batch runner with per-batch receipts | APPROVAL |
| 12 | Qdrant RTX mirror (100 rows first, then cohort) | Qdrant projection | Projection write | Points = PG18 rows; indexed = points; Go Retrieval readback | APPROVAL |
| 13 | Graphify refresh (bind 11,382 excluded sources) | Graphify daily owner | Canonical write | Status not BLOCKED; admission SAFE_TO_PROJECT | APPROVAL; needs RAM (0.66 GiB free now) |
| 14 | Lane D: NB/LR on held-out labels (CPU) | Sklearn challengers | Offline | Requires reviewed labels (none exist) | Labels: APPROVAL + human review |
| 15 | DSPy / GEPA offline run with `DummyLM` | DSPy in `atlas-dspy-exp` | Offline test | Optimizer loop completes; no quality claim | None |
| 16 | DSPy with live LM | llama-server `:8090` | Service start | Requires lease and `:8090` start | APPROVAL |
| 17 | Symbol registry revision reconciliation to current workspace | Symbol registry owner | Canonical write | Symbols on current revision; readback | APPROVAL |
| 18 | Kafka / outbox sync to Qdrant + Neo4j | Outbox (preferred over Debezium) | Architecture | Design receipt only tomorrow | Not started without approval |

Order of work tomorrow: 1, 4, 5 (analysis), 6–7 (code), 8–9 (local), 15 (offline). Stop before any APPROVAL row.

Honest status: rows 1, 4, 6–9, and 15 can complete without approval. Rows 10–14, 16–18 depend on your decisions, so 100% is achievable only after those approvals. Each receipt goes to `.tmp/review/` and is cited here.

## EG2 cuTile/SIMT exact-Top-K adapter (2026-12-02; proposal-only; no GPU execution)

- Connected the existing 6,524 × 768 FP32 EG2 challenger matrix to a new cuTile exact-cosine/Top-K adapter. The kernel computes dense scores; the portable NumPy finalizer orders by descending score then candidate ordinal. It supports the existing MRL widths 128/256/512/768 and excludes the query's own candidate when query ordinals are supplied.
- Extended the existing shared residency executor vocabulary with `cutile` in the TypeScript budget contract and the Python 8098 Pydantic lease contract. This is a type/serialization alignment only; it does not issue, refresh, or prove an active lease.
- Added a read-only artifact preflight that validates the matrix shape/dtype/hash, observation order, row-aligned experimental ordinal crosswalk, and the saved 256-query × 50 CPU reference. Result: `INPUTS_VERIFIED_GPU_LEASE_REQUIRED`; matrix SHA-256 `94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311`; crosswalk SHA-256 `2ca11a74565d985c90c64a250d2feeaa233248457db1f51459250d2d709ba52f`; estimated explicit GPU buffers 27,508,736 bytes.
- **Not production identity:** the crosswalk ordinal is proposal-only and does not resolve canonical packet/source identities or revisions. No results can enter SearchRuntime, Qdrant, Neo4j, or ACE from this adapter.
- **Execution remains blocked:** the current shared descriptor checks budget fields but does not establish a lease issuer, active ownership/expiry, or GPU identity. The previous GPU status showed no active numerical lease. The WSL cuTile module import succeeded, but no CUDA kernel was launched, no GPU profile was produced, and no database, projection, cache, or service was changed.
- Focused checks: Python adapter and Python sidecar lease-contract tests **6/6**; TypeScript GPU residency budget tests **7/7**; WSL CUDA 13.0/cuTile Python 1.4 environment import check passed; scoped `git diff --check` passed. The strict Python sidecar model now accepts the complete TypeScript lease descriptor (`reason` included) and `executor=cutile`. Tests cover stable ordinal ties, rejection of invalid inputs and non-tied Top-K changes, and lease mismatch/budget refusal. A first assertion used exact equality on float32 display values and failed at a 1.2e-8 representation delta; it was corrected to a 1e-7 absolute tolerance, then the focused Python file passed.
- Next: make the existing lifecycle owner issue a fresh, active executor=`cutile` lease with expiry and device binding, then run the 256-query/Top-50 comparison and require CPU score/Top-K parity plus a finalized GPU execution receipt. Keep the candidate output proposal-only until canonical source revision binding is resolved.
- Artifacts: `.tmp/atlas/pass8-cutile-preflight-2026-12-02/receipt.json`; code: `python/atlas_eg2_cutile_topk_v1.py`, `scripts/atlas/preflight-eg2-cutile-topk-v1.py`, `python/tests/test_atlas_eg2_cutile_topk_v1.py`.

## GOAL CLOSURE VERIFICATION & REMAINING BLOCKERS (2026-12-02; no existing checkboxes changed; 0 canonical writes)

### Verified End-to-End Offline / Read-Only Additions

1. **Gate I Runtime Sealing + Step 4 Evidence Brief Wiring (`sveltekit-frontend/src/lib/server/atlas/execution/search-runtime-compute-bridge-v1.ts`):**
   - `executeSearchRuntimeWithComputeBridgeV1` seals `MessagePackEnvelope` `payloadBytes` via `validatePacketAssemblyPlanV1(..., { sealing: true })` (fails closed with `BLOCKED_PACKET_VALIDATION`).
   - `buildComputeBridgeEvidenceBriefV1` connects `DESCRIPTOR_VALIDATED` compute descriptors to `buildTaskScopedEvidenceBriefV1` (`sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.ts`) behind `AuthenticatedTaskScopeV1` (Unicode UTF-8 byte spans, SHA-256 verification, MMR diversity, zero-vs-missing score distinction, overlap/stale/mixed-task rejection).
2. **Video CV Observation Sealer (`sveltekit-frontend/src/lib/server/evidence/video/video-cv-packet-sealer-v1.ts`):**
   - `sealVideoCvObservationPacketV1` seals dHash keyframes + detections + SAM2 + Depth spans through `validatePacketAssemblyPlanV1(..., { sealing: true })` and rejects forbidden reasoning keys.
3. **Explicit EG2 Lineage (`sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts`):**
   - Added `buildEmbeddingGemma2TaskRepresentationLineageV1` (`google/embeddinggemma-2`, `eg2_...`) without altering legacy `google/embeddinggemma-300m` callers.
4. **Offline DSPy `dspy.SIMBA` Tournament + EG2/OBO-Aware QLoRA Packets:**
   - Added `doc14_simba_metric_v1` (`python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py`) and `run_simba_frozen_corpus_tournament_v1` (`python/atlas_graph_runtime/gepa_frozen_corpus_adapter_v1.py`).
   - Extended `build_task_prefill_ace_qlora_packet_v1` (`python/parent_atlas_learning/task_prefill_ace_qlora_packet_v1.py`) with `eg2ModelId`, `eg2PromptRevision`, `eg2RepresentationId`, `eg2FileDocumentKey`, `oboConceptIds`, and `oboOntologyRevision`.
5. **Read-Only Benchmarks & Starter Dataset (`0` DB/Qdrant writes):**
   - `.tmp/review/eg2-pg18-vs-turbo8-dense-eval-v1.json`: `turbo8` `rescore: true` `1.0` Recall@10 vs `768`, `MRL 512` `0.895`, `MRL 256` `0.795`, `MRL 128` `0.64`.
   - `.tmp/review/pass6-gate-ab-offline-proof-v1.json`: `6,524 × 768` MRL parity + `10/10` `ARPC` roundtrip.
   - `.tmp/review/atlas-toolhop-candidate-unreviewed-v1.json`: `6` `CANDIDATE_UNREVIEWED` (`training_eligible: false`) examples.

### Remaining Operator-Gated / External Blockers

1. **Canonical PG18 / Qdrant / Graphify Writes (need explicit approval):** `3,452`-path grant + `5,000`-row PG18 EG2 write (`sha256:d80ce2bd...`), `100`-row `--apply` cap choice, Qdrant RTX mirror, and Graphify refresh (`11,382` excluded files; `task-to-ace-vertical-slice-v1.spec.ts` live probe hits `BLOCKED_TASK_NOT_CURRENT`).
2. **TurboVec `:8791` / `:50062`:** ports currently stopped after system restart; start with `TURBOVEC_IDENTITY_JOIN=1` for read-only `graphify_files` `workspaceRevision` hydration.
3. **Reviewed Labels & Live LM:** `0` reviewed repair/relevance labels (`execution_reviews: 4`, `atlas_feature_label_audit: 1`, `qlora_examples: 0`); `:8090` stopped; `peft`/`bitsandbytes` absent locally.

## Integration review follow-up (2026-12-02)

- **Packet sealing hardening:** sealing now requires full packet-key revision coverage, nonempty unique safe-integer expected/actual ordinal maps, and a nonempty required-representation list in addition to the resolved byte buffer and checksums. The SearchRuntime compute bridge supplies its selected-ordinal comparison and required descriptor-envelope sections; custom assembly plans that omit required names fail closed. Focused packet validator, compute bridge caller, and task-evidence brief suites passed **21/21**. No full application type check was run.
- **Keyframe seam:** the durable video worker calls the PyAV selector only when configured; it binds the selector receipt to the source hash/size, matches selected PTS to unique FFmpeg samples within a bounded tolerance, and records uniform-sample fallback as failed/partial when the selector errors. Focused tests passed **27/27**; no real video fixture or live worker run was performed.
- **Offline note/candidate artifacts:** verified all **664/664** note-manifest hashes, **11/11** columnar bundle artifact hashes, and **6/6** candidate-pack artifact hashes. The current-source exact-title subset has 6,524 unique matches, 43 ambiguous, 9,602 unmatched, plus 208 stale/missing rows; the separate exact-title-only crosswalk has 6,725 unique, 44 ambiguous, 9,608 unmatched. These reconcile across different scopes and are not interchangeable. Candidates, KAG relations, taxonomy terms, and evidence pointers remain proposals; task IDs and canonical revisions are unresolved, and there is no production route from this pack to SearchRuntime/ACE.
- **GPU lease:** live manager readback shows `:8090` running idle, 2,954 MiB free, and the lease marker `LEASE_RELEASED` at generation 16. A subsequent `admit-gpu -Owner atlas-eg2-cutile-topk -DryRun` passed with `RUNNING_IDLE`, 3,058 MiB at grant, and a proposed generation 17; because it was a dry run, the generated lease ID/worker ID were not persisted. The cuTile adapter contract still differs from the PowerShell lease contract and neither establishes a process-bound cuTile worker. No lease was issued and no GPU kernel ran.
- **cuTile MCP capacity preflight (2026-12-02):** added `atlas.cutile_capacity_preflight` to the existing native acceleration MCP tools. It reads the existing native CUDA free/total memory query and always reports `executionAllowed=false`, `lease=NOT_CHECKED_BY_THIS_TOOL`, and no kernel/store writes. Missing or invalid native readings fail closed. The `:8788` MCP tool has not been called against the live addon, and this is not a lease issuer or execution proof. The `/api/agent/rpc` POST contract now requires `jsonrpc: "2.0"` and returns Invalid Request for a missing/wrong version. Scoped `git diff --check` passed; no tests/type-check were run.
- **Writes/exports:** no PG18, Qdrant, Valkey, Neo4j, object-store, Colab, or task-queue writes occurred in this review.

## Evidence brief lane boundary (2026-12-02, documentation only)

- **Two complementary lanes, not duplicates.** Do not archive or merge either module.
  - `sveltekit-frontend/src/lib/server/atlas/agentic/task-scoped-evidence-brief-v1.ts` (+ `.node-test.ts`, 21 tests): source verification lane. Checks identity, revisions, ordinal-map checksums and exact UTF-8 span bytes through an injected readback port. Preserves upstream order. No consumers yet.
  - `sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.ts` (+ spec, 2 tests): brief construction lane. Sentence selection and MMR diversification over already-verified items. Live consumers: `execution/search-runtime-compute-bridge-v1.ts` and `agentic/agentic-workboard-runner-v1.ts`.
- **Rule:** MMR is brief selection only. Its output must never replace SearchRuntime ordering.
- **Open:** `context/` trusts caller-supplied `resolvedBytes` and does not check the full-file digest against `sourceRevision`. Its input must come from the verified readback path before any production caller treats its output as authorized. Not yet implemented.
- **Open:** authenticated readback composition (trusted workspace authority, actor grant, admitted source revision, exact source reader) is not wired. No database writes, Graphify refresh, GPU runs or lease changes were made for this note.

## HMM / GAN completion-gate hardening (2026-12-02)

- Added deterministic blocker recommendations to the existing agentic workboard runner; HMM remains an unevaluated advisory lane and is not claimed as integrated.
- Tightened GAN output semantics: alignment/radix checks can report `WIRED` or `BLOCKED`, never `PROVEN`; the runner no longer accepts a caller boolean as live proof. `TaskAttemptReceiptV1` is reported as advisory bookkeeping, and caller-supplied Vitest events cannot promote completion. Current flow is `DESCRIPTOR_VALIDATED` at best and `completionAllowed` is always false until independent execution/source-readback ownership is wired.
- Require a nonempty buffer (all-zero bytes are valid) and KMeans/SOM assignment provenance matching the candidate snapshot, ordinal-map checksum, workspace and feature revisions plus a SHA-256 artifact digest. The batch route has no such artifact, so it fails closed with a deterministic recommendation.
- Hardened the admin batch route with `requireAdmin`; removed placeholder graph/representation/tree/symbol identities and zero-as-missing score defaults. Evidence bytes now come from a read-only PG chunk read matched exactly once against local source bytes whose full SHA-256 equals the admitted source revision. Missing or ambiguous matches block. No caller path string is used as evidence.
- Updated the existing hook output to say census-only rather than `PASS`, and clarified the Svelte-side guidance. No new completion hook or HMM owner was added.
- Focused Vitest: `agentic-workboard-runner-v1.spec.ts` and `gan-validation-hooks-v1.spec.ts` passed **14/14**. `node --check` passed for both GAN hook scripts; scoped `git diff --check` passed. `npm run check` was interrupted after the Node process reached approximately **4.3 GiB RSS** without emitting diagnostics; this is not a type-check result.
- Still open: current graph snapshot admission, real revision-qualified KMeans/SOM artifact, independently trusted isolated-worktree execution receipt, caller-independent source-readback proof contract, independent review record, live authenticated route test, and evaluated HMM recommendations. No database, cache, GPU, Graphify, task, or canonical-store writes occurred.

## Completion-gate follow-up (2026-12-02)

- Removed fabricated dense/lexical/path signals from the batch runner's HMM route. Results now explicitly return `hmmPolicyStatus=NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS` and no policy decision until measured, revision-bound observations exist. Deterministic blocker recommendations remain the only current guidance.
- A nonempty GAN buffer now requires a matching SHA-256 and descriptors for byte length, candidate snapshot, ordinal-map checksum, workspace revision, and representation revision. This is a consistency gate only; caller-provided descriptors are not independent artifact readback and do not advance proof beyond `DESCRIPTOR_VALIDATED`.
- The admin batch-error-fix route no longer fabricates candidate feature rows, SOM assignments, representation bytes, or artifact manifests. If the task/graph slice is admitted, it still blocks because actor/workspace/repository/source grant identity is not resolved by the route. The current graph gate remains earlier and unchanged.
- `LiveSourceFetchPortV1` now supports a positive bounded read ceiling (default 5 MiB), checks the canonical file size before reading and rechecks actual bytes. Its configured-root mode is exercised with one root in focused tests; production grant composition is still not wired.
- Updated the existing GAN hook and `CLAUDE.md`: a checked task is not proof, hook receipts/references are advisory, and missing independent evidence is reported without promoting tasks.
- Focused Vitest: agentic runner + source-fetch port **22/22 passed**. The combined attempt including the admin route test was interrupted after it remained waiting for live dependencies; route test result is **NOT RUN / UNVERIFIED**. Hook syntax checks and scoped `git diff --check` passed.
- Remaining blockers: `BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT`; no server-resolved actor/workspace/source grant on this route; no independently read-back GAN buffer or revision-qualified KMeans/SOM artifact; no trusted execution-receipt verifier; no evaluated HMM model. No database, Graphify, GPU, cache, Qdrant, or task writes occurred.

## Independent execution verifier, byte-range binding & grant-scope verification (2026-12-02)

- **Grant-scope isolation verified**: `postgres-actor-workspace-grant-provider-v1.ts` enforces `AND task_id IS NULL AND operation_scope IS NULL` on all four general lookup paths (`getGrant`, `getGrantsForWorkspaceRevision`, `getLatestGrantRevision`, `isRevoked`). Read-only PG18 `information_schema.columns` check confirmed `operation_scope` (`text`, nullable) and `task_id` (`text`, nullable) already exist on `public.atlas_actor_workspace_source_grants_v1` (no DDL needed).
- **Independent execution verification & byte-range/buffer provenance wired**: `agentic-workboard-runner-v1.ts` now exposes `verifyIndependentExecutionOutcomeV1` (`VerifierResultReadbackPortV1` bound to `resolveVerifiedEvidenceRefsFromVerifierResults` / `atlas_receipt_verifier_results_v1`), `verifyCanonicalChunkByteRangesV1` (exact registered `spanStartByte`/`spanEndByte`/SHA-256 binding), and optional `dtype`/`shape`/`producerRevision` validation on `ganBufferProvenance`. `TaskAttemptReceiptV1` remains advisory only, `hmmPolicyStatus` remains `NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS`, and `completionAllowed` remains `false`.
- **Verified checks (CPU-only, 0 canonical writes)**:
  - `cd sveltekit-frontend && npm run check:native`: `COMPLETED 2195 FILES 0 ERRORS 0 WARNINGS 0 FILES_WITH_PROBLEMS` (`exit 0`).
  - Focused Vitest (`4 passed (4)`, `36 passed (36)`, `exit 0`): `postgres-actor-workspace-grant-provider-v1.scope.spec.ts` (`9/9`), `batch-error-fix.spec.ts` (`5/5`), `agentic-workboard-runner-v1.execution-verification.spec.ts` (`8/8`), `agentic-workboard-runner-v1.spec.ts` (`14/14`).
- **Remaining blockers (operator-gated / external)**: `OWNER_EXECUTION_NOT_UNIQUE:0` → `BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT` (`0` `graphify_execution_authority` rows and `0` `VALIDATED` `atlas_graph_snapshots_v2` rows for `workspaceRevision: sha256:09f3bf51009bc961d4c8e31cec7fdc45fc06707bdbd8257137b1feca15bea096`); task-scoped evidence-read `operation_scope` string decision; live independent repair episode & outcome review (`:8090` stopped; no DB rehearsal, Graphify promotion, GPU lease, EG2 bulk write, or Qdrant write performed).

- Follow-up validation update: added the proposal-only `numerical-ordinal-assignment-adapter-v1.ts` around the existing Python SOM/KMeans assignment output. It checks exact artifact-byte SHA-256, workspace and representation revisions, matrix checksum, ordinal-set coverage, per-row packet/source/source-revision/vector digest bindings, and allows verified cluster/BMU zero values. It returns `canonicalAuthority=false` and `promotionEligible=false`; no production assignment artifact was available to consume.
- Re-ran focused Vitest after the adapter and route test isolation: **31/31 passed across 4 files** (agentic runner, bounded source fetch, assignment adapter, batch-error-fix route). The route tests now use mocks and verify both `BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT` propagation and the unresolved grant-scope blocker; no live PG dependency was used.
- `npm run check:native -- --tsgo-diagnostics` was attempted but stopped after `tsgo` reached about **5.5 GiB RSS** with no diagnostics. It is incomplete, not a pass. Earlier silent route-test attempt was replaced by the mocked route suite above.
- Focused `git diff --check` and both GAN hook `node --check` validations passed. Existing unrelated worktree changes remain untouched.

## Codex GAN stop audit and blocker recheck (2026-12-02)

- Added the project Codex `Stop` hook in `.codex/hooks.json`, backed by `.codex/hooks/gan-validation-stop.mjs`. On completion wording it runs the existing read-only OpenSpec census and surfaces an advisory; it never blocks a turn, changes a task checkbox, or grants write authority. The existing Codex prompt hook now states this boundary.
- **Verified:** `.codex/hooks/gan-validation-stop.test.mjs` passed 4/4; the existing focused Vitest set passed 55/55 across 7 files, including route refusal, grant-scope isolation, bounded source readback, numerical assignment identity, independent execution verification, and GAN hook tests. Hook syntax and JSON configuration checks passed.
- The current GAN census reported 750 tasks (196 checked, 109 partial, 445 open), with 157 checked lines lacking a same-line evidence reference. This is an advisory heuristic, not proof that those task claims are false.
- **OpenSpec blocker remains intentionally open:** `parent-atlas-graph-validation-fabric/tasks.md` says graph manifest/ordinal sealing stays blocked until a current admitted execution supplies the graph snapshot. The route still returns `BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT`; after that gate, it fails closed without a server-resolved task/workspace/source grant. The grant API names the task read scope `ATLAS_TASK_EVIDENCE_READ`, but no task-scoped readback composition or live grant/readback was performed. No current graph snapshot, independent KMeans/SOM artifact, live repair receipt, or accepted outcome review was available. No checkbox was promoted; no database, Graphify, GPU, cache, Qdrant, or canonical writes occurred.

## Scratch Graphify source-selection recheck (2026-12-02)

- The old source-selection plan failed closed because the sealed snapshot `sha256:b463c075…` matched only `33,068 / 33,107` paths; 39 working-tree files had changed. The old target revision `sha256:09f3bf51…` remains historical and was not edited or re-used as the current workspace identity.
- A fresh scratch-only capture at `.tmp/atlas/workspace-snapshot-scratch-v1/scratch-snapshot-20261202T203409Z/` proved exact readback for `33,129 / 33,129` source rows, with `0` violations. Its snapshot digest is `sha256:10c1c13a8c5111182c1b552767ea9a52cdf133abaf8423fc268fd2f1128da333`.
- The existing derivation owner produced candidate revision `sha256:b7251c75bd62f6f4431f31b705e04ffc0e1e2b2c36cdb98b0b32393266b29942`; the source hygiene audit passed (`33,129` candidate paths, `32,907` canonical sources, `0` known-junk matches, recurrence prevention proven). The selection planner returned `SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED`, with `32,907` selected canonical sources and matching inventory/selection checksums.
- The read-only source-authority preflight still returns `CANDIDATE_ADMISSION_PREFLIGHT_BLOCKED` at `canonicalWorkspaceSnapshotBinding`: `SNAPSHOT_MANIFEST_NOT_IN_CANONICAL_ADMISSION_STORE`. The candidate remains `authority=false`, `workspaceRevision=null`, and `writesPerformed=false`. No revision admission or Graphify execution was opened.
- The read-only daily status still points at the prior canonical snapshot `sha256:891a8d9c…` / workspace revision `sha256:c63620c4…`, age `54,317` minutes, and reports `GRAPHIFY_SNAPSHOT_STALE_OR_UNREADABLE` plus `ADMISSION_NOT_SAFE_TO_PROJECT` (`10/11` predicates below PASS). It reported 3,321 MiB free VRAM but no lease, and Valkey was `NOT_CHECKED`; neither figure changes admission. The scratch capture does not update this canonical status.
- Distinction: approximate freshness is sufficient for a non-authoritative daily discovery/status view. A graph relation, dedupe decision, source citation, or canonical promotion still needs exact source/revision binding. AVX2/AVX-512 hashing, Redis/Valkey cache IDs, UUID/ULID run IDs, WASM registries, and dynamic bitsets do not repair this authority gate; revisit them only behind an admitted ordinal/revision contract and measured profiling. Do not change PostgreSQL range semantics or the old snapshot digest to make the plan pass.
- Current reports: `.tmp/atlas/workspace-snapshot-scratch-v1/scratch-snapshot-20261202T203409Z/graphify-source-selection-plan.json` and `source-authority-preflight.json`. This is a new scratch candidate, not an indexed or admitted workspace.

## End-to-end agentic error-fixing wiring & CPU-only replay proof (2026-12-02)

- **Task-scoped evidence-read authorization (`ATLAS_TASK_EVIDENCE_READ`)**:
  - Extended `workspace-source-grants/+server.ts` to accept `ATLAS_TASK_EVIDENCE_READ` alongside `EG2_CANONICAL_EMBEDDING_WRITE`, added `PostgresActorWorkspaceGrantProviderV1.getTaskScopedEvidenceReadGrant(...)`, and wired it into `POST /api/admin/atlas/batch-error-fix` (still failing closed at `BLOCKED_NUMERICAL_ARTIFACT` until persisted representation/SOM artifacts exist).
  - Drafted operator-gated DDL migration `drizzle/manual/20261202_actor_workspace_grants_evidence_read_scope.sql` (not executed) after live PG18 `BEGIN READ ONLY` audit confirmed `atlas_actor_workspace_source_grants_task_scope_pair_v1` currently hardcodes `EG2_CANONICAL_EMBEDDING_WRITE` and `atlas_actor_workspace_source_grants_v1_live_scope_uq` omits `(operation_scope, task_id)`.
- **Granular lifecycle states, PFADD telemetry, & full CPU-only replay chain**:
  - Added `BatchCompletionLifecycleStateV1` / `deriveBatchCompletionLifecycleStateV1` to `agentic-workboard-runner-v1.ts` (never emitting `COMPLETION_ACCEPTED`; `completionAllowed` remains `false`).
  - Separated `pfaddAttemptedCount`, `pfaddConfirmedCount`, `pfaddChangedRegisterCount`, and `pfaddFailedCount` in `gan-validation-hooks-v1.ts`.
  - Proved the end-to-end CPU-only replay chain (`LiveSourceFetchPortV1` single-root `readBytes` → `verifyCanonicalChunkByteRangesV1` → `buildCheckReceiptV1` / `verifyCheckReceiptV1` → `buildPatchOutcomesV1` → `verifyIndependentExecutionOutcomeV1` → `deriveBatchCompletionLifecycleStateV1`) including `FABRICATED` replay rejection.
- **Fresh workspace snapshot & Graphify source-selection readiness (`.tmp/review/`, 0 PG18 writes)**:
  - Captured `docs/reports/workspace-source-snapshots/10c1c13a8c5111182c1b552767ea9a52cdf133abaf8423fc268fd2f1128da333.json` (`33,129` sources, `0` violations; delta vs `sha256:b463c075...`: `22` added, `41` changed, `0` deleted, `33,066` unchanged).
  - Reached `SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED` in `.tmp/review/source-selection-10c1c13a.json` (`32,907` canonical sources, `SNAPSHOT_BYTES_READBACK_PROVEN`, new `workspaceRevisionCandidate: sha256:b7251c75bd62f6f4431f31b705e04ffc0e1e2b2c36cdb98b0b32393266b29942`).
- **Verified checks (0 canonical writes)**:
  - `cd sveltekit-frontend && npm run check:native`: `COMPLETED 2195 FILES 0 ERRORS 0 WARNINGS 0 FILES_WITH_PROBLEMS` (`exit 0`).
  - Consolidated 8-suite Vitest run (`8 passed (8)`, `68 passed (68)`, `exit 0`): `gan-validation-hooks-v1.spec.ts` (`4/4`), `postgres-actor-workspace-grant-provider-v1.scope.spec.ts` (`12/12`), `actor-workspace-grant-v1.spec.ts` (`11/11`), `verified-context-postgres-authorizer-v1.spec.ts` (`3/3`), `batch-error-fix.spec.ts` (`5/5`), `live-source-fetch-port-v1.spec.ts` (`9/9`), `agentic-workboard-runner-v1.execution-verification.spec.ts` (`10/10`), `agentic-workboard-runner-v1.spec.ts` (`14/14`).
- **Remaining operator-gated blockers**: (1) approve DDL `drizzle/manual/20261202_actor_workspace_grants_evidence_read_scope.sql`; (2) approve admitting `workspaceRevisionCandidate: sha256:b7251c75...` + opening its snapshot-native Graphify execution & `atlas_graph_snapshots_v2` validation; (3) start `:8090` llama-server & review held-out repair labels for live patch tournament / adaptive learning.

## Compression-aware indexing, binary PFB1, & lossless taxonomy closure (2026-12-02)

- **G3 (Sparse + dense dirty bitset)**: Added `buildGraphifyDirtyBitsetV1` and `isSourceOrdinalDirtyV1` to `sveltekit-frontend/src/lib/server/atlas/workspace/graphify-delta-v1.ts` (sparse `Uint32Array` + dense LSB0 `Uint8Array` with zeroed tail bits, `sha256` checksum, distinct from PG18 ranges and candidate/feature ordinals).
- **G4 (Lossless 17-domain taxonomy)**: Added `pack_taxonomy_domain_uint8` in `scripts/atlas/prove_cudf_pylibcudf_dlpack_msgpack_bitset_nibble_v1.py` so `.okf` domains `1..17` are stored losslessly in `uint8` instead of clamping `15..17` into 4-bit nibbles; reserved `pack_nibble_byte` strictly for bounded `0..15` fields.
- **G6 (Optional binary PFB1 transport)**: Added `POST /step1/pack-pfb1-binary` (`application/octet-stream`, `X-PFB1-Sha256`, `X-Feature-Map-Digest`, `X-Workspace-Revision`, halving wire size vs `pfb1_hex`) in `python/atlas_step1_pfb1_router_v1.py` while keeping `/step1/pack-pfb1` JSON intact.
- **G8 (Compression-aware context selection)**: Added `selectCompressionAwareContextItemsV1` ($U_i = (R_i + \lambda G_i + \mu E_i) / (1 + T_i)$) to `sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.ts` with a pluggable `countTokens` tokenizer callback, mandatory evidence preservation, and upstream `SearchRuntime` rank restoration.
- **Verified checks (0 committed DB writes)**:
  - `cd sveltekit-frontend && npm run check:native`: `COMPLETED 2195 FILES 0 ERRORS 0 WARNINGS 0 FILES_WITH_PROBLEMS` (`exit 0`).
  - Vitest (`7 passed (7)`, `55 passed (55)`, `exit 0`): `graphify-delta-v1.spec.ts` (`5/5`), `task-evidence-brief-v1.spec.ts` (`3/3`), `gan-validation-hooks-v1.spec.ts` (`4/4`), `postgres-actor-workspace-grant-provider-v1.scope.spec.ts` (`12/12`), `batch-error-fix.spec.ts` (`7/7`), `agentic-workboard-runner-v1.execution-verification.spec.ts` (`10/10`), `agentic-workboard-runner-v1.spec.ts` (`14/14`).
  - Pytest (`8 passed in 11.07s`, `exit 0`): `test_atlas_step1_pfb1_router_v1.py` + `test_cudf_pylibcudf_dlpack_msgpack_bitset_nibble_v1.py`.
  - Grant DDL rehearsal (`drizzle/manual/20261202_actor_workspace_grants_evidence_read_scope.sql` inside `BEGIN; ... ROLLBACK;`): `DDL_REHEARSAL_PASSED_ROLLED_BACK` (`writesCommitted: false`).
- **Remaining operator-gated steps**: (1) commit today's verified changes; (2) capture final clean snapshot → hygiene + `source-selection:plan` + `workspace-revision:derive` + `workspace-revision:admit` → snapshot-native Graphify execution & `atlas_graph_snapshots_v2` validation; (3) apply `drizzle/manual/20261202_actor_workspace_grants_evidence_read_scope.sql` when ready to issue live `ATLAS_TASK_EVIDENCE_READ` grants.

## Incremental Graphify admission and bounded ORF readback (2026-12-02)

- **G1 preflight, not admission**: The canonical capture `docs/reports/workspace-source-snapshots/7f2b8a6f00d8afe33f3334ea652cc01ee19ee38ac76a65694a2a8cbe9fc55b79.json` recorded 33,006 paths across six repositories with zero capture violations. Derivation produced candidate `sha256:23ca8787ebc252968eb0aa220a1eab656f6170be66aadcd4766b247a5847b37d`; hygiene passed with 32,784 canonical sources and zero known junk; exact source selection is `SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED`. The live authority preflight then found 33,005/33,006 exact bytes and blocked on `python/atlas_graph_runtime/oak_hypergraph_blocker_audit_v1.py` changing after capture. Candidate authority and workspace revision remain unset. See `.tmp/atlas/workspace-snapshot-scratch-v1/scratch-snapshot-20261202T233537Z/canonical-authority-preflight.json`.
- **Source policy repair**: Tracked `simd-bridge/cpp/build-x64-cuda/CMakeFiles/CMakeConfigureLog.yaml` had previously caused snapshot drift despite being generated build output. The capture, hygiene and writer exclusion owners now exclude `build-x64-cuda`/`CMakeFiles` consistently. An adversarial tracked-CMake-log mutation kept the source snapshot stable; 26 focused source-policy tests passed. The old 63-dirty-source estimate belongs to the earlier policy and must be recomputed before G2 extraction or artifact reuse.
- **G2 read-only delta, not an extraction cohort**: Comparing canonical `10c1c13a...` to `7f2b8a6f...` produced 3 added, 25 changed, 126 deleted and 32,978 unchanged. All 126 apparent deletions are paths newly excluded as generated build output (`build-x64-cuda` or `CMakeFiles`); do not emit source-deletion events for them. The 28 added/changed records are only a provisional dirty list because live readback failed and dependency/recipe invalidation has not been computed. See `.tmp/atlas/workspace-snapshot-scratch-v1/scratch-snapshot-20261202T233537Z/delta-from-10c1.json`.
- **G5 read-only loader boundary**: `prove-ace-fso-03-live-v1.mts` now validates the pinned CandidateOrdinalMap before opening PG18, queries only its packet keys in a bounded read-only transaction, and rejects oversized revision history rather than truncating it. The exact ORF reader retains source/workspace/feature/representation rejection reasons. Its focused suite passed 11/11. No qualified ORF map or live PG18 proof was supplied in this pass, and the SOM radix bridge remains unconnected to production candidate routing.
- **Next gate**: Re-capture after active source edits settle, independently read back exact bytes, rerun derivation/hygiene/selection/authority preflight, then use the existing admission owner for the resulting candidate. G2 delta extraction, graph snapshot publication, ACE materialization, actual tokenizer accounting and agentic recommendations remain open. No Graphify, PG18, Qdrant, Valkey, GPU or model writes occurred here.

## 8098 Arrow RPC and CouchDB MapReduce boundary (2026-12-02; contract defined, not implemented)

- **Existing 8098 request**: `ExactScanRequest` currently contains `artifactPath`, a 768-float query, `limit` (1..128), and optional `residencyLease`. The Arrow artifact requires `candidate_ordinal`, `tile_index`, `vector_dimensions`, and `vector_f32`. Exact CUDA and cuVS endpoints return proposal-only scores/ordinals and artifact checksum. They do not return packet identity or admit candidates. The endpoint reads a server-local artifact path; it is not a network Arrow upload contract.
- **RPC execution envelope proposal, reusing the Arrow tile and current lease owner**: `{schema: "atlas.gpu.tile-execution-request.v1", requestId, taskId, taskRevision, workspaceRevision, candidateSnapshotRevision, ordinalMapChecksum, sourceSetChecksum, representationId, representationRevision, dimensions: 768, metric: "cosine", backend: "pytorch_cuda"|"cuvs", topK: 1..128, excludeOrdinals: uint32[], arrowArtifact: {uri, sha256, rowCount, schemaRevision}, query: {dtype:"float32", values:[768]}, residencyLeaseRef, deadline}`. Reject non-SHA256 digests, unknown keys, duplicate/out-of-range ordinals, incompatible representation, query nonfinite/zero norm, artifact row count/schema/hash mismatch, expired lease, or task/workspace/revision mismatch. The lease issuer remains authoritative; the envelope cannot mint or widen a lease. Keep Arrow bytes out of JSON/MCP; pass a bounded artifact reference and checksum.
- **8098 response proposal**: `{schema:"atlas.gpu.tile-execution-receipt.v1", requestId, taskId, taskRevision, workspaceRevision, candidateSnapshotRevision, ordinalMapChecksum, representationId, representationRevision, artifactSha256, backend, metric, topK, rows:[{candidateOrdinal, tileIndex, score}], tieBreak:"score_desc_then_candidate_ordinal_asc", executionReceiptRef, residencyReceiptRef, writesPerformed:false, canonicalAuthority:false}`. Validate ordinal membership and receipt hashes, then map ordinals through the pinned CandidateOrdinalMap in the caller. Only SearchRuntime owns fusion; 8098 is one dense executor lane and cannot publish directly to ACE.
- **CouchDB MapReduce input/output parameters proposal**: use existing offline runner and deterministic document IDs; each input row is a compact derived record `{taskId, taskRevision, workspaceRevision, sourceSetChecksum, candidateSnapshotRevision, ordinalMapChecksum, representationId, featureRevision, graphRevision, proposalKind, proposalStatus, scoreBucket, evidenceRefDigest}`. Map key `[workspaceRevision, taskId, proposalKind]`; emit only bounded numeric counters/scores or proposal IDs. Reduce is limited to `_count`/`_sum` for aggregate dashboards. Preserve per-task rows for drilldown. Do not emit source text, vectors/tensors, hidden reasoning, credentials, or authorization decisions. Record input manifest hash, view/map revision, reduce revision, source/target DB names, row counts, and independent readback checksum. CouchDB remains a rebuildable mirror; it cannot set OpenSpec task status or produce completion authority.
- **Integration sequence**: current admitted task/workspace and candidate-map pins → exact source/ACE admission → Arrow artifact built from the same candidate order → active worker-bound lease verified by 8098 → bounded exact scan → receipt validation and ordinal-to-identity resolution → SearchRuntime fusion → optional CouchDB aggregate mirror → ACE ContextManifest → independently verified task-attempt receipt → OpenSpec completion owner. Stop at the first missing gate. Current gaps: no real candidate-bound Arrow artifact from the 6,524-row EG2 matrix, no process-bound `cutile` lease contract, no production caller connecting 8098 output into SearchRuntime/ACE, and no demonstrated CouchDB MapReduce readback tied to this envelope.
- This is a contract proposal recorded for implementation planning, not a deployed RPC schema. No service, database, lease, CouchDB view, or task status changed in this pass.

## Numerical rank and document-search follow-up (2026-12-02; proposal-only)

- **Live :8098 finding and correction:** The initial CPU-only adversarial call found that the earlier process accepted unpinned requests. The service subsequently became current during this work; I did not restart or redeploy it. `/v1/runtime/source-attestation` now reports startup hashes matching all six local runtime modules, and the read-only release plan confirms `/app` disk hashes and required routes match. Package inventory is 178 locked plus the allowed base `pip` package (179 installed total), with no package drift. Current release plan `.tmp/atlas/gpu-8098-release-plan-20261203T190131579182Z.json`, SHA-256 `174f2028ac59a50aa37551132cc37a40de95a8420cfdc1d94d59af33c7b98afd`, status `CURRENT_RUNTIME_ATTESTED`; verified application ZIP `.tmp/atlas/gpu-8098-application-bundle-20261203T190131579182Z.zip`, SHA-256 `cf3281440396e6631c1b098371a3308b8994c416598512541e071d7eb0f231cd`. The live valid-bound CPU smoke returned `NUMERICAL_RANK_PROPOSAL_ONLY`, `NUMPY_CPU_ORACLE`, zero attention bytes, stable ordinals, no authority/writes; missing-lineage returned HTTP 422; `preferGpu=true` returned `PROCESS_BOUND_GPU_LEASE_REQUIRED` before CUDA. A separate CPU-only structural PageRank fixture returned one retained edge, one excluded similarity edge, `graphAddedRetrievalVote:false`, `canonicalAuthority:false`, `writesPerformed:false`; stale graph revision returned HTTP 422. None of these proves a current admitted graph or GPU execution.
- **Existing-owner repair, locally and live CPU tested:** `services/atlas-gpu-8098/sparse_causal_cosine_v1.py` and its SvelteKit client now require an exact SHA-256 workspace revision, representation revision, FP32 matrix digest and shape, candidate ordinals, a separately supplied map checksum, an independently recomputed ordinal-sequence digest, normalized-query policy and a binary validity mask. Eligibility cosine no longer allocates a quadratic attention matrix. Causal sequence attention remains a distinct mode. Stable score/ordinal ordering and a deterministic proposal-only receipt are returned. The map checksum is echoed, not independently resolved by :8098; SearchRuntime/ACE must do that join. The HTTP route refuses all GPU requests until an active process-bound lease verifier exists; the live request failed closed before CUDA. Focused WSL Python tests 8/8, Svelte client tests 3/3, native Svelte check 2,195 files / 0 errors / 0 warnings.
- **Admin docs search:** the existing `atlas_external_doc_chunks` PG18 FTS route already defaults to top 10. The route now calls the existing external-doc citation readback owner for canonical hits and returns a compact preview of verified canonical-row chunk IDs, revisions, byte coordinates and checksums without source text; failure reports `BLOCKED`. The admin panel displays PG18 match highlights, the verified chunk span when available, and a repo-relative capture path for local reference hits; canonical external hits continue to show the original URL. This verifies stored chunk identity, not independent original-web-page bytes, and does not turn local captures into admitted citations or create an ACE packet. Focused frontend/docs tests 38/38 before citation wiring, then 18/18 focused route/panel/client tests after wiring.
- **WSL CPU numerical generation:** `.tmp/atlas/cpu-numerical-tournament-20261203T051456611375Z.json` is a new immutable-by-name synthetic benchmark receipt (`sha256:3dfff522917a8cea564954cc31385c99454bccd2512b0a8ee70abca9a7316605`). The old `.tmp/atlas/cpu-numerical-tournament-v1.json` was preserved. Across N=1,024/8,192/32,768 and B=1/8/32, NumPy FP32 exact GEMM had the lowest p95 among measured variants with Recall@10 at least 0.99. For N=32,768/B=32 it measured 111.88 ms p95 and 100,663,296 vector bytes; INT8 prefilter plus required FP32 rescore measured 576.11 ms and 125,960,192 bytes with Recall@10 1.0; binary Hamming measured 645.77 ms, 103,809,024 bytes and Recall@10 0.36. These are synthetic matrix results, not a qualified EG2 or AVX/TurboVec tournament. `peakRamBytes` in this script is Python tracemalloc only, not whole-process RSS.
- **Frozen EG2 CPU representation comparison (2026-12-03):** `scripts/atlas/bench-eg2-cpu-representation-tournament-v1.py` reads only the pinned Pass 6 6,524×768 FP32 matrix and its ordinal crosswalk, then writes a new timestamped `.tmp/atlas/eg2-cpu-representation-tournament-*` generation. Latest run `20261203T191903482579Z` verified the matrix (`94179fbb…`), observation IDs (`a17062ae…`), and crosswalk (`2ca11a74…`); all 256 query rows matched saved FP32 Top-50 scores and sets. On WSL2 Python 3.12.16 / NumPy 2.5.5 / 4 OpenBLAS threads / i7-11700F, FP32 exact p50/p95 was 0.982/1.773 ms. FP16 storage prefilter Top-200 + exact FP32 rescore had combined warm p50/p95 1.661/2.306 ms and 100% reference Top-10/Top-50 prefilter coverage; compressed vector bytes 10,020,864, while the 20,041,728-byte exact buffer remained resident. Rowwise INT8 + exact rescore had combined 1.507/2.184 ms, 100% reference Top-10/Top-50 coverage, 5,036,528 payload bytes including scales, and the same exact buffer. Sign-bit Hamming used 626,304 payload bytes but only 0.975 Top-10 and 0.8475 Top-50 prefilter coverage, with combined p95 4.844 ms; do not use it as the only candidate gate. Process peak RSS was 152,834,048 bytes. Receipt `.tmp/atlas/eg2-cpu-representation-tournament-20261203T191903482579Z/receipt.json` has SHA-256 `e86c286425a8b9e468944650a7f138f9f3142e8a8007fcd7c2fb3b0ff0039a9a`. These are proposal-only representation-agreement measurements, not judged relevance, canonical source qualification, native INT8/FP16 instruction performance, TurboVec/Turbo8, AVX, or GPU proof. The earlier run `20261203T190800408363Z` remains preserved as a separate generation. Next: adapt the measured CPU contract to the attested 8098 Arrow request/response owner and prove ordinal-map resolution in SearchRuntime; retain GPU/cuTile behind the process-bound lease gate.
- **EG2-to-8098 adapter and remaining admission blocker:** extended the existing `atlas-gpu-sparse-causal-cosine-client-v1.ts` with sequential 1,024-row chunking, per-chunk matrix/ordinal digests, deterministic global score/ordinal Top-K merge, and strict Zod validation for the aggregate receipt. Causal sequence mode is refused because chunking would change attention semantics. Aggregate receipts bind the full matrix/query/ordinal-sequence digests and child receipt hashes while staying `PROPOSAL_ONLY`. The focused client suite passed 5/5; native Svelte check passed 2,195 files / 0 errors / 0 warnings. The rank endpoint's 1,024-row limit is now handled by this client, but no real EG2 request was sent: the frozen experiment has observation hashes and experimental ordinals, not an admitted workspace revision or canonical `CandidateOrdinalMapV1`. The :8098 validator checks revision-shaped values and echoes the map checksum; it cannot establish authority itself. Do not send the matrix with invented workspace or map revisions. SearchRuntime must resolve the complete sealed map before this adapter becomes a live integration.
- **Source and graph gate:** full-byte scratch capture `sha256:0f18abcf6b97f3a3a064a3bc75c8bd2c3f105165eb28a41c0e8c1b1181f45255` recorded 33,038 sources and passed read-only preflight versus the earlier 33,025-source capture (13 added, 18 modified, 0 deleted, 33,007 unchanged). It conferred no authority, and later source edits may stale it. Read-only PG checks found zero source bindings and zero Graphify executions for the reported `sha256:01bbf52d...` workspace, so task `parent-atlas-retrieval-fusion-reachability:1601` remains open without current graph-backed completion proof. Go Retrieval `:8100/health` reported `READY_FULL`, but no task-bound search was executed. No grant, DDL, canonical write, GPU lease, container restart or task completion occurred.

## 8098 live route reconciliation and ordinal-map adapter (2026-12-03)

- **Live route inventory:** read-only `:8098/health` returned `ok`, `executionOnly=true`, CUDA available, RTX 3060 Ti, `torchAvailable=false`, and datastore writes disabled. Its OpenAPI includes `POST /v1/sparse-causal-cosine/rank` and tile-artifact routes, but not `/v1/knn/exact`. `:8100/health` returned `READY_FULL`; this proves service health only, not a task-bound search or a Go Retrieval → 8098 call.
- **Legacy client correction:** `atlas-rapids-semantic768-client.ts` targets `/v1/knn/exact` implemented by the separate `python/atlas_rapids_sidecar.py`. Its former comment incorrectly implied that this route was the currently deployed 8098 runtime. Updated the comment and fixture title to state the legacy-only boundary. Do not redirect this packet/source-revision request to `/v1/sparse-causal-cosine/rank`: that route consumes a caller-supplied float32 matrix, mask, sealed ordinal map checksum, and sequence digest, so it is not wire-compatible with the legacy exact-KNN request.
- **Ordinal resolution adapter:** added `atlas-8098-dense-hit-adapter-v1.ts` and its spec. It validates the returned proposal receipt against the caller-provided sealed `CandidateOrdinalMapV1`, exact workspace/candidate/representation revisions, complete ordinal sequence, matrix/query digests, semantic_768 bindings, and response row mapping before passing scores to the existing dense-hit normalizer. Adapter output remains `PROPOSAL_ONLY`, `logicalLaneVote=NONE`, and no writes. The adapter is tested but has no production caller because the current 6,524-row artifact lacks an admitted workspace revision and canonical ordinal map.
- **Checks and boundary:** focused tests passed 12/12 across the new adapter, 8098 client, and dense-hit normalizer; `npm run check:native` passed 2,195 files with 0 errors/warnings. No real EG2 ranking POST, GPU kernel, lease, datastore write, container change, or task completion occurred. Task 1601 remains blocked on current admitted source/graph identity and authorized evidence; direct Go Retrieval-to-8098 integration is not evidenced.
- **Live CPU HTTP smoke (synthetic only):** posted a one-row, 768D unit-vector fixture with `preferGpu=false` to the current `/v1/sparse-causal-cosine/rank`. Response was `atlas.sparse-causal-cosine-rank.v1`, backend `NUMPY_CPU_ORACLE`, ordinal `0`, cosine score `1.0`, `canonicalAuthority=false`, `logicalLaneVote=NONE`, and all three datastore writes false. This proves the deployed CPU HTTP route for that fixture; it does not prove a canonical EG2 candidate-map call, GPU execution, Go Retrieval wiring, or task completion.
- **Current graph gate and Go Retrieval caller audit (2026-12-03T19:40Z):** `node scripts/atlas/graphify-daily-discovery-v1.mjs status` returned `BLOCKED`, stale snapshot `sha256:891a8d9c...` / workspace `sha256:c63620c4...`, age 55,695 minutes, `NOT_SAFE_TO_PROJECT`, and recommendation blockers `GRAPHIFY_SNAPSHOT_STALE_OR_UNREADABLE` + `ADMISSION_NOT_SAFE_TO_PROJECT`. Identity alignment, revision qualification, ordinal sealing, projection checksums, and ACE evidence grounding remain unproven. Read-only `rg` found no 8098/cuVS/RAPIDS reference in `services/go-retrieval-service`; no Go-to-8098 caller is present in that service. Status reported 7,144 MiB free VRAM, but no GPU action was taken.
- **TRACE legacy-route failure handling:** `executeTraceSemanticV1` now catches semantic executor failures and returns `BLOCKED`; a missing `/v1/knn/exact` route maps to `CUVS_FALLBACK_EXECUTOR_ROUTE_UNAVAILABLE`, and other invocation failures map to `CUVS_FALLBACK_EXECUTOR_FAILED`. Added a regression for the currently observed route mismatch. Focused tests passed 20/20 across TRACE executor, legacy client, and 8098 ordinal adapter; `npm run check:native` passed 2,195 files / 0 errors / 0 warnings. This contains the mismatch; it does not wire TRACE to the new 8098 contract.
- **8098 call-to-map boundary:** added `rankAtlas8098AndNormalizeDenseHitsV1` to invoke the existing batched :8098 client and immediately validate/resolve its proposal receipt through `CandidateOrdinalMapV1` and the existing dense normalizer. It checks workspace, map checksum, per-candidate representation revision, and available semantic_768 binding before HTTP; it validates matrix/query digests, exact ordinal sequence and receipt mapping on return. The mocked end-to-end fixture and stale-binding-before-send regression passed in the 14-test retrieval suite (3 suites); native check passed 2,195 files / 0 errors / 0 warnings. This is a callable adapter, not yet wired into TRACE or SearchRuntime because their current cohort loader supplies no sealed map; no real EG2 HTTP request was sent by this wrapper.
- **8098 batch-input and response-order hardening:** the client rejects float64 values that overflow during the service's float32 conversion, zero-norm queries, malformed validity masks, malformed backend shape/ranks, duplicate result identities, and score/tie ordering violations. Whole-batch numeric and mask validation happens before any chunk is sent, preventing partial remote work when invalid data appears late in a batch. Focused TypeScript client/adapter tests passed 12/12; existing Python numerical owner tests passed 8/8 (two dependency warnings); `npm run check:native` passed 2,195 files / 0 errors / 0 warnings; `git diff --check` passed. Empty eligibility masks remain valid and return an empty proposal result; they do not fabricate candidates. No GPU request, lease, canonical write, or task dispatch occurred.
- **Negative-path owner regression pass (2026-12-03):** ran 12 existing owner suites spanning semantic snapshot identity, :8098 client/ordinal adapter, domain/query classifier abstention, task evidence/tokenizer contracts, ACE admission, centroid artifact integrity, agentic lifecycle/independent replay, and task-to-ACE graph gating. Result: 96/96 passed. The two task-to-ACE live read-only probes observed `BLOCKED_NO_ADMITTED_SOURCE_CHUNKS` and `BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT`; its snapshot inventory had two `SUPERSEDED` rows and zero workspace matches for `sha256:09f3bf51...`. A fresh daily status read returned `BLOCKED`, snapshot `sha256:891a8d9c...` bound to older workspace `sha256:c63620c4...`, `NOT_SAFE_TO_PROJECT`, with 10/11 admission predicates not passing. This confirms the upstream admission blocker remains; tests do not authorize a refresh, promotion, or task completion.
- **Live executor and lease refresh (2026-12-03T20:07Z):** :8098 health is `ok`, `executionOnly=true`, CUDA is available, and writes to PG/Qdrant/Valkey are disabled. OpenAPI confirms `/v1/sparse-causal-cosine/rank` and `/v1/graph/structural-pagerank`. Runtime source attestation hashes match all six local loaded-module sources exactly; attestation still correctly reports `gpuExecutionProof=false`, `canonicalAuthority=false`, and `writesPerformed=false`. Go Retrieval `:8100` health is `READY_FULL`; this does not prove a caller to :8098. `nvidia-smi` reported 5,421 MiB free, but the existing VRAM lifecycle owner reports an unexpired `eg2-trt-rtx-18094` lease, `/slots` unreachable, and `admissible=false`; no GPU operation or lease change was made.
- **Frozen EG2 CPU representation tournament (2026-12-03, WSL2):** Re-ran the existing CPU owner against the same 6,524x768 experimental matrix, observation IDs, and ordinal crosswalk (matrix SHA-256 `94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311`; crosswalk SHA-256 `2ca11a74565d985c90c64a250d2feeaa233248457db1f51459250d2d709ba52f`). Both single-thread and four-thread stored-reference checks matched all 256 queries. On the 11th Gen Intel i7-11700F, NumPy FP32 exact Top-50 p50/p95 was 2.5024/3.4152 ms at one BLAS thread and 0.8958/1.7733 ms at four threads. FP16-storage and rowwise-INT8 prefilters plus FP32 rescore had Recall@10 and Top-50 set overlap 1.0 for this sample; they still retained the original FP32 exact-rescore buffer (20,041,728 bytes), so their total resident bytes were 50,104,320 and 45,119,984 respectively. Sign-bit Hamming retained 626,304 payload bytes but reached Recall@10 0.975, Top-50 overlap 0.8475, and was slower (four-thread combined p50/p95 3.3207/6.3667 ms); it is not a winner. Receipts: `.tmp/atlas/eg2-cpu-representation-tournament-20261203T201631495801Z/receipt.json` SHA-256 `bab870204ce600b07f28d4b275aed31731f55109e3728d5765b6fdd2a6674e94`; `.tmp/atlas/eg2-cpu-representation-tournament-20261203T201638383712Z/receipt.json` SHA-256 `41cf01ccfed5deb3eaf5b56fa6871fa91cbbe055acaafff4aba89d700bf315fe`. These are CPU results on an experimental proposal-only cohort, not judged relevance, canonical identity, AVX/TurboVec/CUDA/cuTile measurements, or production acceptance.
- **Focused failure-path verification (2026-12-03):** Ran seven existing owner suites covering the :8098 numerical client and ordinal adapter, source digest binding, policy action masks, ACE manifest admission, independent repair verification, and task-to-ACE admission. Result: 7 files / 54 tests passed. The live read-only task-to-ACE probes again returned `BLOCKED_NO_ADMITTED_SOURCE_CHUNKS` and `BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT`; the inspected workspace revision still had two `SUPERSEDED` snapshots and zero matches. `npm run check:native` completed 2,195 files with 0 errors, 0 warnings, exit 0. The requested all-actions-masked case is not separately represented in `policy-router.spec.ts`; existing states have a non-empty static advisory mask. This remains a targeted regression gap if the FSM later supplies a dynamic eligibility mask. No GPU/lease action, canonical write, task dispatch, or completion was performed.
- **FSM all-moves-masked refusal (2026-12-03):** Extended the existing `routePolicy` with an optional FSM-provided eligible-action set. The router intersects it with the existing per-state policy mask before ranking; an empty intersection returns `status: BLOCKED`, `reason: NO_FSM_ELIGIBLE_ACTIONS`, no chosen action/model/budget, zero parallel calls, and no ranked moves. Existing callers without an FSM mask retain the prior return contract. Added regressions for an empty set and a state-incompatible action. `policy-router.spec.ts`: 7/7 passed; `npm run check:native`: 2,195 files, 0 errors/warnings. The live SearchRuntime caller still does not supply a dynamic FSM eligibility mask, so this is available and fixture-proven but not yet wired to an authenticated action owner.
- **TRACE-to-8098 lineage gate (2026-12-03):** Reviewed the existing TRACE cohort loader. It reads `codebase_chunk_index.content_embedding_768` with source/workspace bindings and a representation revision, but does not load or verify per-row EmbeddingGemma model/tokenizer revision, normalized status, non-unqualified input digest, or vector checksum required by `SemanticRepresentationV2Schema`. Do not label this generic vector cohort as EG2 or send it through the sealed 8098 semantic_768 adapter until the existing lineage owner supplies those fields and the vector checksum is independently matched. The legacy `/v1/knn/exact` fallback is also absent from live 8098 OpenAPI. No fallback caller change or production ranking change was made.
- **Read-only blockers refresh (2026-12-03T20:27Z):** Daily Graphify remains `BLOCKED`; snapshot `sha256:891a8d9c...` is stale and bound to workspace `sha256:c63620c4...`, with `NOT_SAFE_TO_PROJECT` and 10/11 admission predicates not at PASS. GPU status now reports `:8090` slots unreachable, no identifiable listener/model process, lease generation 18 `LEASE_RELEASED`, and admission `VERIFIED_STOPPED` / `admissible=true` with 6,098 MiB free. This is capacity status only; no GPU allocation was requested or made. Valkey was not checked.
- **FSM/policy caller alignment audit (2026-12-03):** The deterministic atlas-fsm-policy.ts returns Atlas states and tool names (atlas.retrieve, atlas.embedding_neighbors, atlas.graph_traversal, etc.); the advisory policy router consumes a different HMM state enum and PolicyAction vocabulary. SearchRuntime currently calls routePolicy(policyState) with no FSM result. No automatic tool-to-policy translation was added because several mappings are ambiguous and could misstate eligibility. The new optional mask remains an internal proposal filter, not an execution authorization or live FSM connection. An eight-thread WSL run also completed on the same frozen cohort: exact NumPy FP32 p50/p95 was 4.4218/11.3053 ms, slower than the four-thread run (0.8958/1.7733 ms), so eight threads are not selected. Receipt .tmp/atlas/eg2-cpu-representation-tournament-20261203T202912476791Z/receipt.json, SHA-256 cc83b72f08b551933ad3280fa42d96097e2dd5907f62e683b66c1e153b895f52. The four-thread result remains the best observed CPU configuration in these runs, not a stable production tuning decision.
- **Go Retrieval baseline (2026-12-03):** Ran go test ./... from services/go-retrieval-service; package passed, proto packages have no tests. This validates existing Go owner tests only; repository search still finds no 8098/cuVS/RAPIDS caller in Go Retrieval, and the current qdrant result path does not carry candidate vectors needed for the existing 8098 matrix request. No Go source changes were made.
- **Persisted embedding and Go candidate-source audit (2026-12-03):** The frozen atlas_packet_chunk_lineage DDL binds packet/chunk/source/revision only; it has no model revision, tokenizer revision, input digest, normalization flag, or vector checksum. The older atlas_packets.embedding_manifest constraint requires only model_id/model_revision/dim/norm and does not bind the codebase_chunk_index vector row or its source chunk. The semantic corpus manifest owner is an in-memory/artifact contract in the inspected path, with no discovered PG reader for this TRACE cohort. Go Retrieval qdrantChunk carries identity/revision metadata but no candidate vector or sealed CandidateOrdinalMap. Therefore no safe production data join into the 8098 matrix adapter was found; adding a Go call now would require inventing vectors or identity. No DDL or source changes made.
- **8098 dense-hit normalization hardening (2026-12-03):** Added the proposal-only `atlas-8098-dense-hit-adapter-v1` bridge over the existing batched cosine client and CandidateOrdinal normalizer. It now recomputes the batch receipt SHA-256, checks chunk receipt counts and Top-K bounds, verifies score/ordinal stable ordering, and preserves `canonicalAuthority:false` plus `logicalLaneVote:NONE`. Focused Vitest passed 3 files / 18 tests; Go Retrieval `go test ./...` passed. These are fixture/CPU package results only: no source-qualified EG2 matrix loader or independent vector-to-ordinal artifact readback is connected, no live 8098 request was run, and no GPU/lease/task-1601 completion was established. Keep this bridge proposal-only and task 1601 open.
- **Semantic snapshot-to-8098 caller (2026-12-03):** Added `rankSemanticCandidateSnapshotOn8098V1`, which verifies the existing `SemanticCandidateSnapshotV1` against `CandidateOrdinalMapV1`, binds workspace/map checksum/semantic_768 revision, derives the float32 matrix and ordinal sequence from snapshot rows, applies a bounded eligibility mask/Top-K, and calls the existing batched 8098 client in CPU mode. Tampered snapshot bytes are rejected before HTTP. Focused owner suites passed 4 files / 26 tests. Snapshot lineage remains explicitly noncanonical and this is not independent PG/file readback; do not use as production evidence or mark task 1601 complete. No live service, GPU, lease, or store writes.
- **V2 representation readback to semantic matrix bridge (2026-12-03):** Extended the existing semantic candidate snapshot owner with `buildSemanticCandidateSnapshotFromV2ReadbackV1`. It requires complete `REVISION_QUALIFIED` V2 rows, exact canonical/packet/source/workspace/representation identity alignment with the sealed map, consistent model/tokenizer revisions, normalized 768D FP32 vectors, and matching little-endian vector SHA-256 before building a proposal-only snapshot. Negative tests cover missing tokenizer lineage, identity mismatch, and changed vector bytes. Combined 8098/snapshot/ordinal suites: 4 files / 28 passed. This bridge validates supplied row data but does not establish the source or isolation of the PG18 read transaction; no actual PG18 loader, live 8098 request, GPU lease, or production task completion is wired. Task 1601 remains open.
- **PG18 semantic-column and currentness recheck (2026-12-03):** Corrected `scripts/atlas/audit-current-semantic-corpus-v1.mts` to read canonical `codebase_chunk_index.content_embedding_768` for vector text/dimension checks and identify that same column in evidence refs; it previously selected legacy `content_embedding` while emitting a `semantic_768` corpus manifest. The existing read-only `audit-lineage-semantic-768-cohort-v1.mjs` completed against its 15-row map: 15 vectors and exact chunk/source hashes were present, but candidate identity binding=0, workspace binding matches=0, representation revisions present=0, qualified rows=0; receipt `.tmp/atlas/lineage-semantic-768-cohort-20261203T213248052Z.json`. The 100,000-row current-chunk map is from 2026-10-18 and workspace `sha256:e24bb971...`; it is stale for the current workspace. Focused semantic V2/corpus/snapshot/8098 suites passed 4 files / 23 tests; native Svelte check passed 2,195 files with 0 errors/warnings. No canonical writes, GPU, or live 8098 calls. Next: produce a current admitted ordinal map and resolve per-row model/tokenizer/input provenance before connecting the PG18 reader to the V2 bridge; task 1601 remains open.
- **Fresh Graphify daily-status read (2026-12-03):** `node scripts/atlas/graphify-daily-discovery-v1.mjs status` reports `BLOCKED`, canonical authority=false, no writes; latest snapshot-native execution is from 2026-10-26 (`sha256:891a8d9c...`, 30,327 sources, workspace `sha256:c63620c4...`) and is stale. The Nov-28 projection audit remains `NOT_SAFE_TO_PROJECT` (10/11 predicates below PASS: identity/revision/symbol/ordinal/projection/BitFrost/ACE lineage not proven). Recommendation blockers are `GRAPHIFY_SNAPSHOT_STALE_OR_UNREADABLE` and `ADMISSION_NOT_SAFE_TO_PROJECT`. This is current read-only status evidence; no Graphify execution or admission was opened.
- **ANN-03 exporter lineage guard correction (2026-12-03):** Updated `scripts/atlas/export-current-semantic-candidate-snapshot-v1.mts` to check/read `content_embedding_768`, require a per-row `representation_revision`, match that revision to the pinned candidate map, and refuse mixed representation revisions. Removed the hard-coded `semantic_768:v1` claim. This export remains proposal-only V1; it does not supply tokenizer/model-artifact/input-digest provenance required by the stricter V2 bridge. Do not run it with the stale October map or treat exported V1 data as admitted EG2.
- **Root PG18 script type-check repair (2026-12-03):** A direct TypeScript check of the existing audit/export scripts exposed an invalid `modelProvenanceStatus` argument at the audit caller; the existing semantic corpus manifest builder owns and hard-codes `UNRESOLVED`. Removed the redundant caller argument. Both PG18 scripts now pass the direct TypeScript check with `--noEmit`. This does not qualify row provenance or change the blocked corpus status.
- **Current admitted revision → packet cohort dry-run (2026-12-03):** Verified `WORKSPACE_REVISION_TOURNAMENT_ADMITTED` for workspace `sha256:4c0a2ce6...` and snapshot `sha256:25573e3b...`; the admitted manifest SHA-256 matched its receipt. Ran the existing ordinal materializer with `--dry-run` and local `.tmp` output. It found 0 packet rows for that workspace revision and 0 current-root lineage-qualified rows; census reports 15,465 admitted sources without any packet and 14,931 source bindings only at another workspace revision. The generated empty map is proposal-only (`rowCount=0`, `canonicalAuthority=false`) and must not be consumed. Hardened the owner to use `connection-config.mjs`, force a PG read-only session, and refuse to write any empty ordinal map with `BLOCKED_NO_QUALIFIED_CANDIDATES`. No PG writes or Graphify run.
- **Empty-cohort guard and Graphify owner readback (2026-12-03):** Re-ran the materializer after the guard change; it returned `BLOCKED_NO_QUALIFIED_CANDIDATES`, `candidateMapWritten=false`, and did not create the requested output directory. The first pre-guard dry-run artifact remains preserved in `.tmp/atlas/candidate-ordinal-corpus-v2/current-20261203-4c0a2ce6/` with `rowCount=0`; it is explicitly unusable. Existing `audit-current-graphify-snapshot-authority-v1.mts` read-only audit reports `NO_TERMINAL_EXECUTION_FOR_CURRENT_WORKSPACE` for the admitted revision; `audit-current-graphify-run-owner-v1.mjs` reports `GRAPHIFY_RUN_OWNER_BLOCKED`, runCount=0, completedOwnerCount=0, workspaceRowCount=0. Their receipts are under `.tmp/atlas/graphify-authority-20261203/` and `.tmp/atlas/graphify-run-owner-20261203.json`. No Graphify execution or promotion was started.
- **Exact-content source-binding dry-run (2026-12-03):** Ran the existing `apply-admitted-workspace-source-bindings-content-reconciled-v1.mjs` in default read-only mode for admitted workspace `sha256:4c0a2ce6...`, comparing against the prior Graphify owner revision `sha256:e0dc2711...`. Result `DRY_RUN_PLANNED`, `apply=false`, `committed=false`, 0 inserted/readback rows. It proposes 20,526 exact-content source bindings (`candidateBindingSetSha256=sha256:bdd2c3f0...`), with 8,361 snapshot sources not in that Graphify cohort, 3,080 content mismatches, and 3 registry-content mismatches. Receipt `.tmp/atlas/source-bindings-dryrun-4c0a2ce6.json`. This is a candidate plan only; applying requires the existing write guard and explicit candidate-set authorization. It does not create packet rows, chunk lineage, or a current Graphify execution.
- **FourHead feature missingness correction (2026-12-04):** `assemble_13d_candidate_features_v1` no longer silently substitutes zero for absent named features. Added `atlas.rank-feature-availability.v1` as a 13-bit sidecar while preserving the trained FourHead 13-float input ABI. A measured zero remains present; candidates with any unavailable feature are returned with `FEATURES_UNAVAILABLE` and null predictions and are never scored by the model. The shadow API accepts an optional strict boolean mask. Focused ranker and GraphSAGE fusion tests passed 15/15; this does not qualify the model, its labels, or production ranking.
- Updated the frozen EG2 cohort feature producer to preserve nullable AST line anchors instead of `COALESCE(..., 0)`. Missing/nonpositive `line_start` now clears the `ast_depth_norm` bit, and incomplete rows are excluded from train/validation/test matrices with per-split exclusion counts. The script was syntax-checked only; it was not run, because it trains/exports and uses heuristic labels that still need replacement by reviewed, revision-bound judgments.
- **Ranker replay safety gate (2026-12-04):** Disabled `scripts/atlas/run-frozen-eg2-contextual-ranker-replay-v1.py` before database/model/GPU work. Its current same-domain/self labels are synthetic, while the existing golden-review validators state that declared reviewer metadata does not prove reviewer authentication and their packet-key judgments are not joined to this producer's source/chunk revisions. The entrypoint now fails with `RANKER_REPLAY_BLOCKED_NO_AUTHENTICATED_SOURCE_ALIGNED_JUDGMENTS`; no env flag or caller-supplied boolean bypasses it. To reopen, wire the existing authenticated review owner to exact source/chunk revisions and independently read back its judgment receipt. No training, database access, or artifact export was run.
- **Batch error-fix route fixture replay (2026-12-04):** `npx vitest run src/routes/api/admin/atlas/batch-error-fix/batch-error-fix.spec.ts` passed 15/15. This proves the route fixture branches, including progression to `BLOCKED_NUMERICAL_ARTIFACT` with scoped grant fixtures; it is not live task/source/graph/ACE proof. SearchRuntime dense remains degraded unless its numeric representation revision is independently pinned, and the route remains proposal-only with completion and dispatch false.

## OpenSpec task proposal grouper hardening (2026-12-04)

- The offline DAG/KAG grouping script no longer invents `changeId:L<line>` identities. It joins each checklist row to the existing generated workboard using exact source-file SHA-256, path, line, stable key, and task revision. Rows with a matching stable workboard key can receive proposals, but a missing `logicalTaskKey` or ambiguous declared ID remains noncanonical and cannot dispatch. Unmatched or duplicate workboard keys go to review. Source spans are local locators, not independently authorized evidence.
- Outputs are `atlas.openspec-dag-kag-proposal-bundle.v1`, not ACE ContextManifest packets. Hashed-text KMeans is identified as a grouping feature, not EG2 semantics, relevance, or authority. Four worker threads assign clusters deterministically; worker-count and stable tie behavior are tested.
- Bounded local run: 20 proposal rows from 126 task files, 4 assignment workers, 4 clusters. Independent readback matched all 20 workboard keys, stable keys, task revisions, open states, and source file hashes; 5 focused tests passed. The full parsed cohort census has 2,886 rows without logical task keys and 106 ambiguous declared identities; proposals remain available only under existing stable workboard keys.
- Current admission and sealed-snapshot reports disagree, so `workspaceRevision` is withheld (`BLOCKED_ADMISSION_SNAPSHOT_MISMATCH`). The output bundle binds the generated workboard SHA-256. No ACE ContextManifest, LLM call, datastore write, GPU operation, dispatch, or task completion occurred.

- **RF6 unified-orchestrator rank metadata check (2026-12-03):** `combineRRFLanes` already delegates cross-lane RRF arithmetic to `FusionCoreV1`; its input still lacks a revision-qualified canonical identity envelope. Restored the existing `RankedCandidate.ranks` Qdrant/TurboVec diagnostic fields from their original executor result lists while preserving the single semantic-lane vote. This does not use lane names, source paths, or projection IDs to infer canonical identity and does not close the cross-lane identity gap. The focused unified/RF6/FusionCore suites pass 5 files / 16 tests. No live replay, PG18/Qdrant/cache access, or writes occurred; RF6 identity admission remains open.
- **RF6 legacy TurboVec provenance update (2026-12-04):** `unified-orchestrator.ts` now calls the existing `turbovecSearch` owner instead of maintaining a second direct HTTP client, preserving optional sidecar identity as explicitly `PROPOSAL_ONLY` / `UNQUALIFIED` diagnostic provenance. The lane builder still does not convert that metadata into a fusion envelope. `qdrantPointId` is now null for TurboVec and lexical-only results rather than copying an executor-local ID into the Qdrant field. Focused fusion tests pass 13/13; `npm run check:native` passes 2,196 files with 0 errors and 0 warnings. Cross-lane identity admission and live replay remain open; no live services, canonical stores, GPU, or dispatch were used.
- **RF6 TurboVec response validation follow-up (2026-12-04):** The existing `turbovecSearch` HTTP response now passes Zod validation for the envelope, candidate IDs, finite scores, cluster values, and optional identity metadata; malformed candidate rows are dropped and unknown fields are stripped. The orchestrator continues to label TurboVec metadata `PROPOSAL_ONLY` / `UNQUALIFIED`, so validation does not qualify executor-local IDs as canonical identity. Focused retrieval tests pass 4 files / 14 tests; `npm run check:native` passes 2,196 files with 0 errors and 0 warnings; scoped `git diff --check` passes. The existing Qdrant-to-TurboVec producers still omit a complete canonical identity/revision envelope, so RF6 remains open. No live service, datastore, GPU, or dispatch was used.

### EG2-RE-03 resumable parent/child controller update (2026-12-05; code and tests only)
- Extended the existing batch writer and `build-eg2-parent-batch-plan-v1.mts` with immutable 100-row child manifests under a maximum 5,000-row parent. The exact 100-row first canary guard remains unchanged; a reduced 4,994-row parent is represented as 49 full children plus a final 94-row child.
- Each parent child is fully re-read from PG18 on resume even when its checkpoint claims progress. Compatible committed rows reconcile without duplicate insertion; stale input or representation identity conflicts fail closed. Child checkpoints are atomically persisted after transaction commit, and the task grant is checked against every source in the full parent before writing and again in the transaction.
- Added a final-partial-child limit contract and parent-resume selection regressions. `node --test scripts/atlas/build-eg2-index-batch-v1.apply-gate.test.mjs scripts/atlas/lib/eg2-reembed-batch-v1.test.mjs`: 35/35 passed. `npm run check:native`: 2,196 files, 0 errors/warnings. This is code/test proof only; no current parent cohort, task grant, GPU lease, worker run, or PG18 write was created. The saved 5,000-row provenance audit still belongs to an older workspace revision, so the next gate is a fresh admitted revision and matching provenance audit.
- **Legacy EG2 embedding route removal (2026-12-05; code only):** Removed mutable legacy query embedding and direct generic-Qdrant dense lookup from ACE preflight; the older ACE query router now abstains on dense retrieval until it delegates through SearchRuntime with a revision-qualified EG2 query representation. Recovery continues to target only its pinned `:18094` TensorRT-RTX representation and now resolves PG18 credentials through `connection-config.mjs`; the AST-to-EG2 audit uses the same protected resolver. The existing `:8094` executor is `ONNX_8094_EMBEDDINGGEMMA2_Q8`, an independently revisioned challenger; no compatibility with the TRT-RTX corpus is inferred. `EG2-RE-03`/E7 and task-to-ACE acceptance remain open; no embedding writes, GPU jobs, PG18 writes, or grants were created. The existing executor spec includes live Ollama challenger tests; the first broad invocation made two read-only Ollama embedding requests, then the isolated `:8094` selection passed 2 tests with 10 skipped. A final full workspace check remains pending.
- **Canonical EG2 reader, retrieval-before-ACE, and Gemma 4 synthesis wiring (2026-12-05; code/test proof only):** Added a read-only PG18 adapter over `codebase_chunk_eg2_embeddings` plus the existing `atlas_algorithm_execution_receipts` owner. It validates each batch manifest, row/source/workspace/input identities, and the persisted `halfvec_send` digest before exposing normalized 768D readback bytes. The admin task-to-ACE route resolves the registered executable EG2 query tuple, calls SearchRuntime before feature/ContextManifest admission, and admits only canonical IDs returned with a qualified EG2 lane. SearchRuntime Go Retrieval carries exact per-source revisions for multi-document scopes. After successful task-scoped ACE admission, the route can invoke the existing Gemma4 llama-server owner using only freshly re-read, hash-matched byte-span excerpts from the selected canonical chunks; the invocation is bounded, proposal-only, and never receives raw retrieval hits. Current graph snapshots are superseded, so the live route still blocks before readback/SearchRuntime/Gemma4. Focused route/reader tests pass 17/17, broader vertical-slice tests pass 11/11, Go Retrieval `go test ./...` passes, and `npm run check:native` reports 2,196 files with 0 errors and 0 warnings. No model inference, GPU request, PG18 write, or grant creation occurred. Do not mark EG2-RE-03/E7 or ACE recovery complete from these code and fixture results.


### Live cross-language ARPC, PFB1 triple-parity, B4 adapter & indexer revision-reset update (2026-12-20; zero DB writes, no checkbox flipped)
- **Go ↔ Python `ARPC` readback (MASTER-TODO G2 / #16):** Installed `msgpack==1.2.4` and `lz4==4.4.5` in `C:\Python313\python.exe` (note: bare `py.exe` selects a different default Python; `.venv` and `:8095`/`:8122` untouched). `go test -v -run TestARPC .` with `ATLAS_ARPC_TEST_PYTHON=C:\Python313\python.exe` passed **6/6 (1.378s)**, including live `TestARPCGoToPythonReadback` (`none`, `zlib`, `lz4`).
- **`PFB1` triple-parity & binary ACE synthesis pipeline:** Added `sveltekit-frontend/src/lib/server/atlas/synthesis/{dary-topk-heap-v1.ts,pg18-range-overlap-query-v1.ts,end-to-end-binary-ace-pipeline-v1.ts}` (zero DDL PG18 `int4range`/`int8range`, `d=4` D-ary heap, real `atlas_native_core.node` radix+Hamming128, AVX2 NES-LUT, NES-LUT-sanitized `buildAceContextPacketV1`). Live smoke `scripts/atlas/verify-binary-ace-pipeline-live-v1.mts` (`.tmp/review/binary-ace-pipeline-live-receipt-20261220.json`, `sha256:dfc0bf66f88ff299c1275ad999989e0b129592f3589ad9228c3ed3a10ceae149`) confirmed **`108/108` byte SHA-256 identical** across TS, Python, and live Docker `:8095/step1/pack-pfb1` (`2e09e73d2ec41cb2f28cc2381be8b464fd89389e36676938c1c7169182af45b2`, `featureCount=2`).
- **25-col ↔ 13D ABI cross-language parity:** Added Python (`python/atlas_graph_runtime/contextual_25_to_rank_13_v1.py`, pytest 3/3) and TS (`sveltekit-frontend/src/lib/server/atlas/features/contextual-25-to-rank-13-v1.ts`, Vitest 3/3) matching JS `audit-embedding-contextual-mlp-aten-v1.mjs` (4/4); column 2 is `exact_symbol_match`, `3 DIRECT / 3 PROXY_ONLY / 7 MISSING`, zero silent aliasing.
- **All 6 B4 code adapters + readiness audit:** Completed & composed `pretokenized-llama-counter-v1.ts`, `resolve-feature-snapshot-port-v1.ts`, and fixed `retrieve-topk-input-port-v1.ts` (`sha256` `representationRevision` + all 5 `queryRepresentationBinding` fields); `verified-eg2-b4-composition-v1.spec.ts` **2/2 passed**; `scripts/atlas/audit-b4-live-replay-readiness-v1.mjs` (`.tmp/review/b4-live-replay-readiness-20261220.json`) confirmed 6/6 backends HTTP 200, workspace head matches admission receipt, and **26/26 `GRANTED` rows expired/revoked** (`0` active).
- **Still open (operator-gated):** active grant row, `code_relations_v1` admission (dry-run `218` locally resolved `:8095` `CALLS` staged in `.tmp/review/code-relations-proposal-8095-20261220.json`), `:5173` env-gated B4 live replay, Langfuse `:3030` (`langfuse-{server,worker,clickhouse}` exited `137`), GPU parity window, and reviewed training labels.
