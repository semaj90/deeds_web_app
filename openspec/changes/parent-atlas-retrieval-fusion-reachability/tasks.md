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

- [x] RF6-EXECUTOR-LANE-TRACE-01 record the above current call sites and retain
  SearchRuntime as the production spine; do not elevate combineViaRRF.
- [x] RF6-EXECUTOR-LANE-OWNER-01 extend the existing owner matrix with explicit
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
- [x] RF6-SEMANTIC-VOTE-01 after that decision, implement one semantic vote per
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
- [x] RF6-SEMANTIC-REPLAY-01 run a bounded read-only production-spine replay with
  both semantic executors; no promotion, exposure, ledger, cache, or model writes.
  **PROVEN 2026-09-06** by the direct-owner replay
  `scripts/atlas/prove-rf6-semantic-live-readonly-v1.mjs`, which deliberately
  bypasses `/api/search/rrf` because that route writes `rrf:query_counts` and
  `rrf:query:{hash}` analytics. The real
  `rrf-integration.ts::multiLaneRetrievalWithRRF` path returned Qdrant=1 and
  TurboVec=7 live candidates. Three returned candidates carried semantic support;
  all reconstructed to exactly one logical semantic RRF contribution, with zero
  vote violations. Read-only mode suppresses embedding-cache writeback and skips
  the optional Gemma/Bifrost concept-enrichment branch. PostgreSQL tuple-write
  stats were unchanged; relevant Valkey key/type/value fingerprints were
  unchanged; Qdrant, Neo4j, and model writes were not performed. Receipt:
  `docs/reports/rf6-semantic-live-readonly-replay-v1.json`. Focused regressions
  (`rrf-canonical-identity.test.ts`, `rf6-live-replay-01.test.ts`) also pass 17/17.

  **Current rerun note 2026-09-06:** the intended SvelteKit/`tsx` launcher reached
  the live path, but this attempt returned Qdrant=1 and TurboVec=0 because the
  configured TurboVec gRPC lane was unavailable. The receipt therefore remains
  `RF6_SEMANTIC_REPLAY_NOT_PROVEN` for this attempt; the earlier successful
  read-only receipt above is retained as historical evidence. A seeded Qdrant
  timeout was also corrected to fall through to the unfiltered canonical
  `semantic_768` query instead of suppressing the entire dense lane.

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

- [x] Current-source precondition audit completed by
  `scripts/atlas/prove-rf6-semantic-vote-preconditions-v1.mjs`.
  The proof now records the additive HTTP and canonical split-gRPC source path.
  The proof remains a source-contract precondition, not a live promotion claim;
  complete cross-executor qualification still requires the live gRPC replay.
  Report:
  `docs/reports/rf6-semantic-vote-preconditions-v1.json`.
- [x] `TURBOVEC-CANONICAL-ENVELOPE-HTTP-01` — additive HTTP propagation implemented:
  `scripts/atlas/prove-turbovec-ann-grpc.mjs` carries Qdrant identity/revision payload
  fields into `/build`, the live owner `sveltekit-frontend/scripts/turbovec-sidecar.py`
  retains them by stable index position and returns them as optional `identity`, and
  the TypeScript adapter passes
  them through to RRF metadata. Backend-local IDs remain provenance only. Python and
  Node syntax checks plus the focused SearchRuntime fusion regression passed; the
  canonical `turbovec.proto` now carries the optional `CandidateIdentity` envelope,
  while `turbovec_cuda.proto` remains compatibility-only.
- [x] `TURBOVEC-CANONICAL-ENVELOPE-GRPC-01` — implementation wiring completed but
  live-proven status remains open: `TurboVecService` now owns ANN health/search,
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
- [x] `laneEvidence` retention — **PROVEN 2026-09-05** as part of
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
- [ ] Apply the equivalent fix to `unified-orchestrator.ts`'s `combineRRFLanes` — NOT started (RF6).
      **Pending contract/owner work:** its current `rrf-combiner-utils.ts` input is a plain
      `Map<string, hits>` with caller-provided IDs and lane names, without the revision-qualified
      canonical identity envelope required to distinguish executor aliases from distinct entities.
      Existing compatibility coverage still passes `7/7` (`unified-orchestrator.spec.ts` and
      `rrf-split.test.ts`) on 2026-09-06; that is not evidence to apply a lane-name heuristic here.
      **2026-09-09 re-check**: confirmed retirement is not the right call for this owner either
      (real production breadth — see the duplicate finding under RF6-IDENTITY-AUDIT-01 below). Not
      started still applies; path forward is the same `FusionCoreV1`-delegation-after-live-replay
      sequence as `rrf-fuse.ts`.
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
