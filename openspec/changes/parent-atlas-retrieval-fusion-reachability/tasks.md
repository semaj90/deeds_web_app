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
- [ ] EG2-RE-01 manifest (read-only): exact path only. Per row: chunk id, chunk `content_hash`, sha256 of formatted input, character count, truncation flag; fallback matches listed separately, excluded. Checksummed manifest under `.tmp/review/`. Confirm `encodeRetrievalDocument` output equals the timed recipe.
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
- [x] E2E-LIVE-01 (2026-11-28): `scripts/atlas/e2e-live-services-fixture-receipt-v1.mjs` updated to execute real operations (`:8095/step1/query-intent`, isolated `:8094/embed`, `POST :8100/search/codebase`, active-scoped `atlas_actor_workspace_source_grants_v1` check, Neo4j `:7474/db/neo4j/tx/commit`, `:8090` citation verification), list `headroom_8787_unavailable` in `degraded`, and write unique timestamped receipts. Latest run: `.tmp/review/e2e-live-services-fixture-receipt-2026-11-28T09-59-17-299Z.json` (`verified: false`, `activeGrants: 0`, `hydratedCount: 5`, `citedSourceRefs: ["scripts/atlas/classify-rrf-callers-v1.mjs"]`, `degraded: ["go_retrieval_zero_chunks", "headroom_8787_unavailable"]`).
- [ ] EG2-READINESS-GATE (2026-11-28): Step 0 loader guards (`verifyGpuRunV1`, `fallback_to_cpu=false`, ONNX/weights/tokenizer/engine SHA-256 checks, `:8090` busy pause, VRAM floor, periodic parity) + zero-work resume (`verifyZeroWorkResumeV1`, `EMPTY_MANIFEST_VERIFIED`/`ZERO_WORK_VERIFIED`) verified (`eg2-reembed-batch-v1.test.mjs`: `15/15 passed`; Python EG2/domain suites: `20/20 passed`). Step 1 `bench-turbovec-vs-pg18-e2e-v1.mjs` updated to `:8791/search` (`.tmp/review/turbovec-vs-pg18-e2e-2026-11-28T100313730Z.json`). Step 3 scratch-schema DDL up/down rehearsal passed (`upPk: PRIMARY KEY (source_id, representation_id, model_revision)`, `badShaRejected: true`, `downPk: PRIMARY KEY (source_id)`, `rolledBack: true`).
- [x] SIMD-BRIDGE-AVX2-01 (2026-11-28): Preserved baseline `/O2` + per-file `/arch:AVX2` (`nes_lut_avx2.cc`), fixed fallback Node-API constants (`napi_generic_failure = 9`, `napi_string = 4`), added CPUID/XGETBV-guarded AVX2 `batch_cosine_dot_norm_avx2_tu` for `batchCosineTopKMasked` (`cpu_masked_bitset_avx2` `0.2907 ms` vs native C++ scalar `1.5619 ms` = `5.37x`, `maxScoreDiff: 0`) + `nes_lut_runtime_supports_avx512f`, fixed `slerpEmbeddings` near-antipodal second-vector tangent & antipodal fallback in `manifold_interpolate.cc` (matching `hypersphere_isoquant4_helpers_v1.py`), added forward+inverse `rotate4dQuaternions`, `hilbert4dEncode`, `hammingRangeFilter` + Python 6-state Session-105 HMM repair & pairwise ranking MLP (`adaptive_hmm_quaternion_hilbert_v1.py`), and `hilbert-4d-hamming128-bridge-v1.ts` reusing `hilbertIndexND`. Rebuilt `tensorrt_bridge.node` into `.tmp/build/simd-bridge-avx2-audit/Release/tensorrt_bridge.node` (`.tmp/review/tensorrt-bridge-avx2-audit-receipt.json`).
- [ ] AQFB-GO-DIAG-01 (2026-11-28): `qfb_aten_view.h` (`AlignedQuantizedPacketV1`, 64B, `dims` `128/256/512`) and `services/go-retrieval-service/main.go` (`buildCodebaseStageTrace` initializes `PGReconciledCount: 0` because `SearchRuntime` owns PG18 reconciliation) audited; do not switch `QDRANT_COLLECTION` from `codebase_chunks_768` (`328,468`) to `codebase_chunks_768_turbo8` (`5,000`) or change AQFB interpretation without explicit operator approval and Python/C++ byte-parity tests.
- Code-only follow-up (2026-11-28): Go Retrieval HTTP adapter now carries request/task/run/workspace/source/representation/model identity and deadline/cancellation, reports structured lane outcomes, and rejects server model-revision mismatch before searching. SearchRuntime passes this only with a validated grant and trusted model identity. Go unit suite passed; focused Vitest passed 34/34. This is contract proof only: no service was called/restarted, current Go container still needs an EG2-configured query embedder and aligned EG2 collection, and live grant/source authority are absent. E2E-LIVE-01 remains open.
- Not done: loader changes, live runner changes, writer provenance and 384 `ROUTING_PRODUCTION` caller audit, feature-matrix contract, numeric/DAG tournaments, trainer early stopping/regularization.

### EG2 loader re-review (2026-11-28 ~01:38-01:41; 10 files unchanged during checks, checksums compared)
- Tests: 18 pytest + 5 loader helper pass. Frozen 1,000-cohort preview: 1,000/1,000 source-matched, 0 writes (62 s). Table still 1,000 rows, PK `(source_id)`.
- Now present: manifest + digest checks, exact-path disk text check at load and again inside the write transaction, tokenizer-verified truncation, batch 8, per-batch transaction with readback, checkpoint after commit, PK query fixed. Write path never executed.
- Still open before the 1,000 trial: (1) `--gpu-profile` is any caller-supplied file: the earlier timing-run profile and a hand-written one-event JSON both pass `validateExecutionProfileV1`; it is not bound to the running worker, session or model (ORT writes the profile only at worker shutdown, so verify after the run and gate acceptance on it). (2) `fallback_to_cpu=false` from `/health` not required. (3) no ONNX/weights/tokenizer/engine hash check; model revision is free text, worker id is a self-reported string. Before full run: no `:8090` busy pause, VRAM floor or parity check.

### EG2 loader: gates and run safeguards (2026-11-28 ~01:42-01:56; no database writes, migration not applied)
- WIRED, fixture-tested: (1) GPU run record + `--verify-gpu-run` (one profile under the worker's own prefix, newer than run start, TensorRT-RTX-only node events >= embed requests); resume from a checkpoint requires the previous run accepted. (2) `/health` must report `fallback_to_cpu=false`. (3) worker-reported model/tokenizer/engine sha256 must match the checksum-pinned compile receipt; source graph and weights hashed locally; model revision derived. Worker adds `instance_id` and opt-in hashes (`GEMMA2_REPORT_ARTIFACT_HASHES=1`).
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

**Labels (operator task):** `py -3.13 scripts/eval/review_domain_labels.py` (default queue `.tmp/review/domain-label-queue-20261128-current-v2.jsonl`, 432 rows). No labels saved yet. Floor 200 distinct, 30 per class, 6 classes; does not satisfy the 13-group evaluation. Do not rerun the exporter over existing queues.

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
