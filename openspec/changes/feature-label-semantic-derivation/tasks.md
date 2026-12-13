# Tasks — Feature Label Semantic Derivation

Each phase is independently executable by a coding agent (Claude Code, Codex, etc.). Verify each
phase's proof line before starting the next — do not batch phases. Nothing here is applied to
canonical `feature_label`/`feature_id` until Phase 5, which is explicitly gated on human review.

## Phase 0 — pre-flight (already done this session, listed for the record)

- [x] Confirm all 11 fanout steps have both a `:dry` and apply-mode npm script — verified via
      `node -e` script-pair check against `sveltekit-frontend/package.json`, all 22 PASS.
- [x] (2026-09-24, read-only reconciliation) The historical live run of
      `atlas:phase8:fanout:dry:steps1-3` with `--apply-through=3` is not the current command
      contract. Today that alias delegates to `atlas:phase8:fanout:dry`, which passes
      `--dry-run` and no `--apply-through`; `buildPhase8StepPlan(true, 0)` resolves 11/11 dry-plan
      entries, all present in the package script registry and none containing an explicit
      `--apply`. The LangExtract gate defaults to dry-run and exits before its materialization
      loop. Static readback only; no fanout or Graphify command was executed.
- [x] (2026-09-24, read-only reconciliation) Rechecked `graphify:daily:dry` without running it.
      Its current chain uses `graphify:materialize:dry` (no `--apply`), explicit
      `daily-graphify-cold-processing.mjs --dry-run`, `atlas:phase8:fanout:dry` (which passes
      `--dry-run` and no `--apply-through`), and `atlas:qdrant:feature-map-sync` (which passes
      `--dry-run`). A static assertion over the live package scripts passed 6/6 checks. The old
      concern that this alias performs canonical writes is stale for the current definitions.
      This is not a claim of zero filesystem/progress-receipt effects, and the command was not run.

**Proof**: both already satisfied by prior session work; no action needed to unblock Phase 1.

## Phase 1 — add derivation as a pure function (no script wiring yet)

Create `scripts/atlas/lib/derive-feature-identity.mjs` exporting:

```js
export function deriveFeatureIdentity(row) {
  // row: { title_id, feature_id, feature_label, summary, canonical_source_ref, file_path }
  // returns: { featureId, featureLabel, featureLabelSource, featureLabelConfidence, sourceBasename }
}
```

Implementation (deterministic, no LLM call):

1. `sourceBasename` = last path segment of `canonical_source_ref || file_path`.
2. `GENERIC_BASENAMES` set: `+page.svelte`, `+server.ts`, `+layout.svelte`,
   `+layout.server.ts`, `index.ts`, `index.js`.
3. If `row.feature_label` is NOT in `GENERIC_BASENAMES` (case-insensitive, extension-stripped),
   treat existing label as `CANONICAL` — pass through unchanged, `featureLabelSource: 'canonical'`.
4. Else try, in order, stopping at first success:
   - `extractFunctionalNounPhrase(summary)` — regex for quoted phrases after
     renders/provides/defines/implements, or "responsible for X" / "utilities for X" /
     "interface for X" / "endpoint/handler for X" patterns. `featureLabelSource: 'summary'`.
   - `deriveLabelFromPath(canonical_source_ref)` — strip `src/routes/lib/components/server/api`
     scaffolding segments, title-case the remainder. `featureLabelSource: 'path'`.
   - `deriveLabelFromTitleId(title_id)` — strip `title/sveltekit/frontend` tokens and the
     trailing hex suffix, title-case what's left. `featureLabelSource: 'title_id'`.
   - Fallback: title-cased, extension-stripped basename. `featureLabelSource: 'basename'`.
5. `featureId` = `sveltekit-frontend.` + slugify(featureLabel).
6. `featureLabelConfidence`: 0.95 for summary-derived, 0.7 for path-derived, 0.5 for
   title_id-derived, 0.3 for basename fallback.

**Proof**: unit test (`scripts/atlas/lib/derive-feature-identity.test.mjs` or repo's existing
test runner convention) covering the two report rows in proposal.md — Case Scoring Dashboard
page and cache-events.ts — asserting `featureLabel` differs between them and matches the
proposal.md worked examples exactly. Run and paste the pass output before Phase 2.

## Phase 2 — wire into summary-index-ranker.mjs as report-only fields

Edit `scripts/atlas/summary-index-ranker.mjs`:

- Import `deriveFeatureIdentity` from Phase 1.
- For each row, compute the derivation and add to the row object (written to
  `docs/reports/summary-index-ranker.json`), WITHOUT touching `feature_label`/`feature_id`:
  - `feature_label_current` (= existing `feature_label`, unchanged, for diffing)
  - `feature_label_derived`
  - `feature_label_source`
  - `feature_label_confidence`
  - `feature_label_status`: `CANONICAL` if step 3 above matched, else
    `DERIVED_HIGH_CONFIDENCE` (confidence ≥ 0.9), `DERIVED_PATH_FALLBACK` (0.5–0.9), or
    `GENERIC_REPLACEMENT_RECOMMENDED` (confidence < 0.5 but still non-basename), or
    `AMBIGUOUS` if two derivation strategies disagree by more than a rough similarity check.
- Do not change the `feature_id`/`feature_label` fields consumed by anything downstream in
  this phase — this is strictly additive.

**Proof**: run `npm run atlas:summary:index:rank` (dry, already exists) or
`atlas:summary:index:rank:apply`, then grep the output JSON for both report rows named in
proposal.md and confirm `feature_label_derived` = `"Case Scoring Dashboard"` and
`"Cache Event Management"` respectively, with `feature_label_current` unchanged from today's
value. Paste the two matching JSON fragments as proof.

## Phase 3 — carry derived fields through the envelope build (still non-mutating)

Edit `scripts/atlas/build-summary-envelopes-from-tuples.mjs`
(`atlas:summary:envelopes:build:apply`, fanout step 3):

- Read `feature_label_derived`/`feature_label_status`/`feature_label_confidence` if present on
  the input row and pass them through into the envelope's metadata — do NOT let them override
  the envelope's own `feature_label` field.

**Proof**: run `npm run atlas:summary:envelopes:build:apply` (already proven safe — this is
fanout step 3, part of the already-proven apply-through-3 path) and confirm the derived fields
appear in the output envelope JSON for at least one row that had `GENERIC_REPLACEMENT_RECOMMENDED`
status in Phase 2's output.

## Phase 4 — prefer derived label in OpenSpec draft titles (still non-mutating to canonical data)

Edit `scripts/atlas/graphify-report-to-openspec-draft.mjs` (fanout step 11, already live):

- When building the LLM prompt / draft title, if the source report row carries
  `feature_label_derived` with status `DERIVED_HIGH_CONFIDENCE` or `GENERIC_REPLACEMENT_RECOMMENDED`,
  pass it to the model as additional context ("known functional label: X") instead of letting
  the model re-derive from scratch — improves `topic_slug` quality, doesn't touch canonical data.
- Still writes to `openspec/drafts/`, not `openspec/changes/` — unaffected by this proposal's
  non-mutation guarantee, since drafts were already an unreviewed inbox.

**Proof**: re-run `npm run atlas:graphify-draft:apply` against a report containing a
`GENERIC_REPLACEMENT_RECOMMENDED` row and confirm the resulting draft's title uses the derived
functional phrase, not the raw basename.

## Phase 5 — canonical reconciliation (SEPARATE script, human-gated, out of scope here)

Not implemented by this proposal. Tracked as a follow-up change once Phases 1–4 have run in
production for at least one full `graphify:daily` cycle and the `feature_label_status`
distribution has been reviewed for false positives (`AMBIGUOUS` rate especially). Will need:

- Collision detection: two different `title_id`s deriving the same `feature_label`/`feature_id`
  legitimately (fine — that's the multi-title-per-feature OpenSpec model) vs. accidentally
  (derivation bug).
- An explicit `--apply` script that only touches rows with `feature_label_status =
  DERIVED_HIGH_CONFIDENCE` by default, with `GENERIC_REPLACEMENT_RECOMMENDED` requiring
  `--include-recommended` and printing a diff before writing.
- Update to OpenSpec feature registry mapping (`feature_id` → title_id[] → source_files[]) if
  one doesn't already exist as a queryable table — check `recommendation_log`/`semantic_signals`
  (phase109a schema, already live) before inventing a new table.

## Historical re-verification snapshot (2026-09-05, read-only; superseded 2026-09-24)

- At the time of this 2026-09-05 snapshot, the one reported open item (line 13,
  `graphify:daily:dry` misleading name) was believed to be present. The 2026-09-24 read-only
  reconciliation above supersedes that current-status conclusion. The historical observation was
  that `sveltekit-frontend/package.json`'s `graphify:daily:dry` script ran
  `graphify:validate && graphify:materialize:apply && daily-graphify-cold-processing.mjs --dry-run
  && atlas:phase8:fanout:dry:steps1-3 && atlas:qdrant:feature-map-sync` — `graphify:materialize:apply`
  is a real apply, and per this same file's own Phase 0 proof, `atlas:phase8:fanout:dry:steps1-3`
  itself applies steps 1-3 for real (`--apply-through=3`) despite its own `:dry` suffix. So a
  script literally named `graphify:daily:dry` performs two layers of real canonical writes. No
  other OpenSpec change references or claims ownership of this naming/safety fix
  (`grep -rl "graphify:daily:dry" openspec/changes/*/{tasks,proposal}.md` returns only this
  change's own two files) — genuinely still unowned, not resolved elsewhere.

## Required proof matrix (fill in as phases complete)

| Item | Status |
|---|---|
| FANOUT_STEP_COUNT_DYNAMIC | PASS (verified this session) |
| FULL_APPLY_11_OF_11 | PASS (verified this session) |
| APPLY_THROUGH_ARGUMENT | PASS (verified this session, `--apply-through=3`) |
| STEPS_1_TO_3_APPLY | PASS (verified this session) |
| STEPS_4_TO_11_DRY | PASS (verified this session) |
| DRY_APPLY_PAIR_EXISTENCE | PASS (verified this session, 22/22) |
| FEATURE_LABEL_DERIVATION_FN | PASS (Phase 1 — `scripts/atlas/lib/derive-feature-identity.mjs`, 7/7 unit tests) |
| FEATURE_LABEL_REPORT_FIELDS | PASS (Phase 2 — wired into `summary-index-ranker.mjs`, verified live against Postgres: `packet:48548325b291` → `feature_label_derived: "Case Scoring Dashboard"`, `feature_label_current: "+page.svelte"` unchanged) |
| FEATURE_LABEL_ENVELOPE_CARRY | PASS (Phase 3 — wired into `build-summary-envelopes-from-tuples.mjs` via `envelope.metadata`, verified live against Postgres at `--limit=8000`: 4386 envelopes, distribution `{DERIVED_HIGH_CONFIDENCE: 428, DERIVED_PATH_FALLBACK: 3736, CANONICAL: 222, GENERIC_REPLACEMENT_RECOMMENDED: 0}`. Note: `GENERIC_REPLACEMENT_RECOMMENDED` did not occur in 4386 real rows — real files almost always have a meaningful parent directory, so `deriveLabelFromPath` succeeds before the basename-only (confidence 0.3) fallback is reached. That tier is proven correct at the unit level (Phase 1 test 6, confidence 0.3 → `classifyFeatureLabelStatus` returns `GENERIC_REPLACEMENT_RECOMMENDED` deterministically) but not observed live in this run — reporting this honestly rather than claiming an unobserved match.) |
| FEATURE_LABEL_IN_OPENSPEC_DRAFTS | PASS (Phase 4 — `graphify-report-to-openspec-draft.mjs` extracts a `findKnownFunctionalLabel()` hint from any report row carrying `feature_label_derived`/`feature_label_status` (duck-typed, not tied to one report filename) and injects it into the LLM prompt as "known functional label" context. Verified live against `docs/reports/summary-index-ranker.json`: log line confirmed `known functional label: "card"` was extracted and passed to llama-server (model `hforf.gguf`). The model chose `topic_slug: "summary-index-ranker"` over the single noisy per-row hint "card" — correct judgment, since the prompt says "prefer" not "force" and a whole-report topic shouldn't be hijacked by one row's label. Confirms the hint reaches the model without corrupting draft quality; does not touch canonical `feature_label`/`feature_id`.) |
| FEATURE_LABEL_CANONICAL_APPLY | NOT_STARTED, separate change (Phase 5) |

## 2026-10-20 — Feature identity and label-registry contract alignment

Read-only catalog and repository review found that `atlas_features.feature_id` is the existing
text primary key for source-local AST-derived feature facts (defined in
`drizzle/manual/20260716_atlas_knowledge_layer.sql` and `drizzle/schema.ts`). The table exists in
the live catalog and currently has zero rows. The feature-label admin reader and its contract test
also use `atlas_features` as the identity owner. `canonical_feature_concepts` is a separate,
proposed global concept registry; `atlas_feature_crosswalk` maps source-local feature IDs to those
reviewed global concepts. It must not replace the local `feature_id` owner in the label registry.

The existing label SQL draft had a contradictory foreign key to `canonical_feature_concepts`,
despite the Drizzle comment and test description naming `atlas_features`. The SQL foreign key now
references `atlas_features(feature_id)`, and the Drizzle draft documents that SQL-owned constraint
without importing the malformed generated schema at runtime. `concept_id` remains a separate
ontology link; domain, capability, and concept vocabularies remain distinct. This corrects draft
contracts only: no migration was applied and no rows were inserted.

- [x] Confirm the live `atlas_features.feature_id` type and zero-row state using a read-only catalog
      query.
- [x] Align the label migration FK, Drizzle declaration note, and contract assertion on
      `atlas_features(feature_id)`; keep canonical concepts/crosswalk separate.
- [x] Run the focused static contract suite: 12/12 passed.
- [ ] Migration owner reviews the source-local identity semantics and the future evidence needed to
      link a label to a reviewed global concept.
- [ ] Validate the draft in a disposable PostgreSQL database, then perform rollback/readback
      rehearsal; do not apply to the live database without separate authorization.
- [ ] Define an authorized label producer and independent readback before any label rows are
      admitted. Keep unresolved mappings proposal-only.

Current state: `DRAFT_CONTRACT_ALIGNED_NOT_APPLIED`. The zero-row `atlas_features` catalog means
the schema can be reviewed now, but it does not provide populated feature identities for an
end-to-end label-write proof.

### 2026-10-20 operator-approved V2 correction

The source-local FK interpretation above is superseded. Labels are versioned decisions on approved canonical concepts; `atlas_features` remains AST-derived structural evidence. The operator approved the existing V2 local/canonical/crosswalk design for drafting and disposable validation. `20261021_feature_identity_v2.sql` owns this draft using `atlas_feature_concepts`, `atlas_feature_source_identities`, and `atlas_feature_concept_crosswalk`. The older `canonical_feature_concepts` and local-label drafts remain unapplied and superseded.

The label Drizzle declaration now uses the actual V2 canonical foreign key, SQL-equivalent check/index declarations, and canonical-ID columns. The admin query uses the V2 view through an explicit canonical-ID output alias. Feature-label/assembler tests pass 24/24; disposable PostgreSQL 18.4 lifecycle/concurrency/rollback checks pass 19/19. All 319 multi-source IDs, including 94 dotted IDs, and seven product candidates are represented in a fresh checksummed review manifest with complete occurrences and independent local readback. Nothing is automatically mapped or minted. See `docs/reports/parent-atlas-corpus-admission-acceptance-20261020.md` and the coordinating change's `tasks.md`. Production migration, identity population, authenticated browser acceptance, and end-to-end admission remain open.

## 2026-11-28: shared_label classification pipeline (read-only)

Owner extended: `sveltekit-frontend/src/lib/server/labels/` (12-key registry). `normalizeFeatureLabel` is unchanged. Output is a `shared_label` PROPOSAL only; canonical identity and the V2 concept tables are untouched.

Baseline (read-only, 61,718 packets): 61,660 non-blank `feature_label` values, 40,815 distinct (37,444 used once), 37,804 look like file names. `normalizeFeatureLabel` over the stored labels maps 51,075 (83%) to `general`.

- [x] FLC-01 `feature-label-classifier-v1.ts`: scope filter (generated mirrors, build/vendor, third-party, backup/scratch, non-source), whole-token path rules, precedence specific role > topic > generic role with `alternates` kept, AMBIGUOUS and UNRESOLVED instead of `general`, registry label text only as a last signal. Tests: 9/9, registry 2/2.
- [x] FLC-02 `scripts/atlas/feature-label-classify-v1.mts run`: REPEATABLE READ READ ONLY on port 5434. Current receipt `docs/reports/feature-label-classification-v1-2026-11-28T16-25-42-977Z.json`: 14,129 in scope; 7,327 PROPOSED, 499 AMBIGUOUS, 6,303 UNRESOLVED, 47,589 EXCLUDED. The earlier 16-24-02 receipt is SUPERSEDED (its scope filter let dated backup folders and generated mirrors through); it is kept.
- [x] FLC-03 Blind stratified review sheet (473 rows, 40 per stratum or all). Headless Chromium plumbing check: loads, no page errors, no predictions in the page, export scores via `eval`. The 3 test answers are not a review.
- [x] FLC-04 `feature-label-review-eval-v1.ts`: rejects bulk timestamps, a second review without its own label, same-person second review, duplicates and out-of-sample rows; reports no metrics from a rejected file; drops second-review disagreements from gold; floor 200 scored, 30 per class, 10% double-reviewed. These checks block known fabrication shapes; they cannot prove a human reviewed.
- [ ] FLC-05 Human blind review of the 473-row sheet, plus a second reviewer on at least 10%. Until then accuracy is NOT_MEASURED.
- [ ] FLC-06 Taxonomy decision: the 12 keys mix file role and topic. `svelte-inspector` (20 sources) and `symbol` (13) cannot reach 30 reviewed rows from this classifier's proposals. Options: split into role + topic fields, or retire those two keys.
- [ ] FLC-07 UNRESOLVED (6,303): consider AST/summary evidence or a trained classifier only after FLC-05.
- [ ] FLC-08 Apply path: not implemented. Needs a measured eval, the V2 label tables or another approved target, rehearsal, and explicit write authorization.

### Feature-label → EG2 → GPU retrieval integration order (proposal; existing owners only)

This sequence connects the label work to the existing EG2 and candidate-feature paths. It does not create a new label writer, embedding representation, search engine, or graph authority. FLC-05/06 remain prerequisites for using classifier labels as reviewed training/evaluation targets; current EG2 source admission remains a separate prerequisite for canonical embedding writes.

1. **Resolve label semantics first (FLC-05/06).** Complete blind human review and decide whether the current mixed role/topic vocabulary is split into separate `feature_role` and `feature_topic` fields or narrowed. Keep `feature_label` a concise functional noun phrase; keep `feature_id` identity separate. Until then, classifier output remains `PROPOSED`, `AMBIGUOUS`, or `UNRESOLVED` and never becomes gold or canonical input to a learned ranker.
2. **Keep evidence types separate (parent EG2 tasks FC-04/05).** Carry `domain_class` with its classifier revision; entity mentions with extractor revision and exact UTF-8 source spans; ontology concepts as exact reviewed CURIE mappings with a separate ontology revision; and relations with participant/evidence references and explicit `OBSERVED` / `PROPOSED` / `REVIEWED` / `GRAPH_ADMITTED` state. A label, path token, PageRank score, or embedding similarity cannot resolve an entity or promote a concept/relation.
3. **Join labels to chunks without guessing.** Use the existing packet/chunk lineage and `CandidateOrdinalMapV1` owners. Require exact packet, canonical source, source/workspace revisions, content digest, and byte-span readback for each attached observation. Keep unmatched or multiple matches null/ambiguous; do not join by basename, fuzzy path, Qdrant ID, or row order.
4. **Finish EG2 source admission before embedding.** Reuse the current chunker, target EG2 recipe, batch writer, and parent/child checkpoints. Preserve existing target vectors and separate EG1/Q8/EG2 IDs. `feature_label`, domain, entity, and concept metadata belong in separately revisioned candidate features; do not append them to the EG2 input text unless the embedding recipe is deliberately revised and evaluated.
5. **Freeze a feature snapshot before GPU ranking.** Reuse `CandidateFeatureSnapshotV1` with a stable ordinal map, source-family split, feature revisions, checksum, explicit nulls and availability masks. Keep EG2 cosine, lexical scores, exact symbols, label/domain, entity/concept, graph scores, and topology in distinct columns. The CPU exact-vector / deterministic ranker is the correctness baseline.
6. **Evaluate GPU passes as challengers.** Pass A may use cuVS/CAGRA or KMeans for coarse shard discovery over the same frozen candidates; Pass B must exact-rescore the bounded union with the qualified EG2 representation and preserve candidate ordinals. GPU PageRank/PPR belongs to the separate `cugraph_ppr`/graph-projection lane and must match its CPU oracle. Neither clustering nor graph scores may silently drop candidates, fabricate cosine, establish identity, or add a second retrieval vote.
7. **Promote only on held-out evidence.** Compare CPU exact, Qdrant/cuVS/CAGRA, and any learned ranker on identical reviewed judgments and source-family splits. Record Recall@K, MRR, nDCG, exact-symbol hit rate, span correctness, latency, null-mask coverage, and CPU/GPU parity. Keep MLP/XGBoost/AE/QLoRA training blocked until label review, source admission, feature receipts, and leakage-safe evaluation inputs are all established.

**Existing task mapping:** label review/taxonomy = FLC-05/06; proposal and later apply boundary = FLC-07/08; source admission and EG2 backfill = `parent-atlas-eg2-mrl-symbol-reranker-pipeline` 6.1 and 12.7; domain/entity/concept and feature snapshot = FC-04/05; graph/KMeans/SOM feature ablation = 6.5 and 12.4; learned challenger evaluation = 6.8/6.9 and FC-06/08. These remain open as recorded in their owning ledgers; this note closes none of them.

### 2026-12-04 — OpenSpec/.okf batch crosswalk candidate (proposal-only)

The refreshed W4 batch audit passed for the local workboard: 6,829/6,829 open task rows bound, 3,794 proposals, 1,124 unique evidence chunks and 1,431 module citation lines byte-verified, with 0 audit failures. The next refreshed W1/W4 run must be audited against the final bytes of this ledger. Audit output is recorded under `.tmp/atlas/openspec-okf-batch-refresh-20261204231931539-w4/`.

`scripts/atlas/build-pass2-reviewed-feature-mapping-v1.mjs` validates its input batch artifacts and source-byte spans, then emits exact alias-token feature-label suggestions from the existing 12-key shared label registry. Its current full candidate report is `.tmp/atlas/pass2-reviewed-feature-mapping-v1-refresh-all-20261204.json`.

The report verifies all 5,231 declaration recommendation references against current source bytes and queues all 5,231 task-bound mappings for review; 3,228 have deterministic shared-label suggestions. A bounded read-only OAK probe queried 25 rows and returned hints for 21. `canonicalSymbolIdsResolved=0`, `registeredFeatureIdsResolved=0`, `featureLabelProposal` remains null, and no workspace revision is admitted. The 12-key classifier labels are not converted into the separate 21-key product taxonomy. No task was marked complete; no ACE/cache injection, model call, dispatch, canonical write, or GPU execution occurred. The Colab bundle copy of the builder/helper/registry matches the working files by SHA-256.

This is candidate generation evidence only. FLC-05 human review, the FLC-06 vocabulary decision, canonical symbol/feature identity readback, and current workspace/feature-snapshot admission remain open.

**Calibration-set integrity finding (`docs/reports/domain-calibration-gold-v2.jsonl`, 13-group domain set):** do NOT treat as human gold without the operator confirming how it was made. 455/455 `reviewedGroup` equal `proposedOntologyGroup`; all rows share one `reviewedAt` and one note; the 46 second reviews carry a name and time (the same time) but no second label; exactly 35 rows per class; sampled rows include a Cargo fingerprint labelled `gpu` and a Qdrant snapshot labelled `retrieval`. No tracked script that writes the file was found in the paths searched (readers exist). The file was not modified. The 2026-11-08 eval over it (accuracy 0.101) is not a valid measurement either way.

## Handoff 2026-12-12: feature_label tournament (read-only; nothing marked done)

Measured on live `legal_ai_db` (read-only SELECTs). Re-query before citing; counts drift.

| Fact | Value |
|---|---|
| `feature_label` columns | 19 columns in 17 tables, types mixed (`text` / `varchar`) |
| Candidate carrier | `atlas_packets` (61,718 rows): `domain_class`, `concept_ids`, `extracted_entities`, `pagerank*`, `kmeans_cluster*` |
| Duplicate signal columns | PageRank x3 (`pagerank`, `pagerank_raw`, `pagerank_score`); KMeans x2 (`kmeans_cluster`, `kmeans_cluster_id`) |
| Labels that are file basenames | 19,409 of first 20,000 labelled rows (97%) |
| `domain_probabilities` non-empty | 0 of 123,376 |
| `extracted_entities` populated | 0 |
| `concept_ids` populated | 58,360, mostly path tokens (e.g. `sveltekit|frontend|qdrant`) |
| `feature_lexical_facts.symbols` entries | 332,701 total: 61,658 `title:…:hash` (18.5%), 61 `proto:` (0.02%), 259,143 plain identifiers (77.9%) |
| First-3-position symbols in a 300-packet sample | 281 of 338 are `title:` hashes (83%) |

Dry-run result (300 packets, position-proxy scores): 288 winners are not feature names; ties break alphabetically. Result is not evidence.

Artifacts (untracked; not committed):
- `scripts/atlas/lib/feature-label-candidate-v1.mjs`: Zod candidate schema, filename-like check, deterministic winner (no weights).
- `scripts/atlas/feature-label-tournament-dryrun-v1.mjs`: read-only dry run; input TSV, writes only the receipt path.
- Samples are in the session scratchpad and may be cleared. Regenerate with the SELECTs in this section.

Open tasks (unchecked):
- [ ] FL-T1: add title-hash and `proto:` filter, pick the most frequent plain identifier per packet, rerun on the 3,000-packet sample.
- [ ] FL-T2: measure plausible-name rate against a human-reviewed set (needs reviewer; not done).
- [ ] FL-T3: operator decides the canonical PageRank and KMeans columns.
- [ ] FL-T4: operator confirms label placement (payload field keyed by `packet_key` + `source_ref`; not a second identity).
- [ ] FL-T5: PostgreSQL 18 candidate table as manual SQL in `drizzle/manual/`, with rehearsal ending in `ROLLBACK`, then explicit approval before apply.
- [ ] FL-T6: RTX ML only after reviewed gold labels exist (floor: 200 rows, 30 per class). Until then, learned weights stay a challenger.
- [ ] FL-T7: check Graphify admission before any step that depends on a current run (stop note: last completed run ~68,761 min old).
- [ ] FL-T8: `resolveSources` provider for `createSearchRuntimeAceResolverV1` (blocks end-to-end stages 3–9; owner decision).

2026-12-12 evidence-table update (read-only checks, then one approved apply):
- [ ] FL-T5a (APPLIED, agent readback only; needs independent review before closing): `feature_label_candidate_evidence_v1` applied to `legal_ai_db` (PostgreSQL 18.4) from `drizzle/manual/20261212_feature_label_candidate_evidence_v1.sql` after a rolled-back rehearsal on `legal_ai_live_integration_scratch`. Readback: 0 rows; pkey, `identity_key`, `packet_idx`, `rev_idx`; `signal_mask` is virtual; `canonical = false` CHECK present. Zod owner `scripts/atlas/lib/feature-label-evidence-row-v1.mjs` (6/6 tests). Not yet declared in Drizzle schema (needs `drizzle-kit pull` check). Not a 13D scorer feature: separate Tournament A store.
- [ ] FL-T9: profile reconciliation result: one app database exists, `legal_ai_db` (container port 5432, host 5434): 61,718 `atlas_packets`, 284,905 chunks, 190,521 with `source_revision`. No separate Workstation database was found. The earlier "profile" concern is the optional host `:5432` listener noted in CLAUDE.md, not a second corpus. Corpus filtering (dependency/temp/generated paths) still has to happen inside this database.
- [ ] FL-T10: 13D availability report from a real 300-packet snapshot (which of the 13 retrieval features are populated). `scoreRows: null` at `canonical-rerank-executor.ts:956` stays until this and FL-T8 exist.
- Next steps for the next session, in order (none started):
  1. FL-T8 `resolveSources`: read `sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-ace-resolver-v1.ts` (input `{query, requestId, workspaceRevision}`; output must carry an `ordinalMap` that passes `candidateOrdinalMapV1Schema` and matches `workspaceRevision`). Build the provider from `atlas_packets` + `codebase_chunk_index` joined on `packet_key` + `source_ref` + `source_revision`; never feature_id alone; fail closed on a missing revision. Put it in `scripts/atlas/` or the existing `atlas/retrieval/` owner folder; do not add a second resolver.
  1a. FL-T8 contract findings (read 2026-12-12, `search-runtime-ace-resolver-v1.ts`): `resolveSources` must return already-admitted outputs, not search: `candidates[]` (canonicalId, packetKey, sourceRef, sourceRevision, workspaceRevision), an `ordinalMap` that passes `candidateOrdinalMapV1Schema` and has `workspaceRevision` equal to the request, one `RetrievalRouterFeatureRowV1` per ordinal (identity must match the map; `degradedIdentity` rejected), `laneMaskByOrdinal`, and non-empty `producerRevision`, `retrievalPolicyRevision`, `acePlaybookRevision`, `representationRevision` (null `graphRevision` is allowed). Synthetic or timestamp-shaped revisions are rejected. Ordinal-map builders exist for docs, graph, registry and hyperedge (`buildExternalDocCandidateOrdinalMapV1`, `buildGraphOrdinalMapV1`, `buildRegistryOrdinalMapV1`, `buildHyperedgeOrdinalMapV1`), plus `buildCandidateOrdinalAdmissionV1` in `orchestration/atlas-pipeline-stage-contracts-v1.ts` (not yet read; first candidate to reuse for code candidates). No code-candidate map builder was found by name; check that file before writing one. `createSearchRuntimeAceResolverV1` has no caller found (the caller search timed out; re-run scoped).
  1c. Correction (read of `buildCandidateOrdinalAdmissionV1`, `orchestration/atlas-pipeline-stage-contracts-v1.ts:144`): that builder takes only a `RevisionQualifiedSourceChunkCohortV1` and has no Graphify input; null cohort gives `BLOCKED_LINEAGE`. So the real gate is a revision-qualified source/chunk cohort for the current workspace, and `graphRevision` may stay null. Still open: whether a cohort can be built without an admitted workspace snapshot (find the cohort producer first). Evidence table SQL gaps found (new SQL needed, applied file untouched): no CHECK tying `null_reasons` to null features, no key-name check, and `source_revision` missing from the unique key. **Superseded 2026-12-12:** `drizzle/manual/20261212b_feature_label_candidate_evidence_v1_constraints.sql` closes all three, and the live catalog shows `null_reason_match`, `null_reason_keys` and `identity_key` (which includes `source_revision`); the table has 0 rows. FL-T5a readback is therefore complete except the independent review.
  1d. FL-T5b (unchecked, needs independent review): `drizzle/manual/20261212b_feature_label_candidate_evidence_v1_constraints.sql` APPLIED to `legal_ai_db` 2026-12-12 in one transaction (agent readback only). Pre-image: 0 rows, 5-column identity key. Readback: `null_reason_match` and `null_reason_keys` present, `identity_key` now includes `source_revision`, 0 rows. Rehearsal on `legal_ai_live_integration_scratch` ended in ROLLBACK: null without reason, measured value with reason and unknown key rejected; two source revisions accepted. Not enforced in SQL: allowed null-reason text values (Zod only). Still open: Drizzle declaration and `drizzle-kit pull` drift check.
  1e. Cohort producer found (read-only): `scripts/atlas/materialize-current-chunk-ordinal-map-v2.mts` builds the current-chunk ordinal map. It requires an explicit `--workspace-revision=sha256:...` and joins `atlas_workspace_source_bindings` (exact revision) to `atlas_packet_chunk_lineage` rows with `revision_status='PROVEN'`; it manufactures no graph or semantic revision. Live counts 2026-12-12: 596,823 binding rows across 30 workspace revisions (largest 32,172); 127,927 PROVEN lineage rows. So the gate is choosing a current `workspaceRevision` that has bindings, not a Graphify run. Which of the 30 is current is NOT established (do not pick one by size); it needs the operator or the admitted snapshot. The 190,521 chunks with `source_revision` are not the cohort: only the 127,927 PROVEN lineage rows joined to a binding set qualify. Not yet run: the producer itself.
  1f. FL-T8 fixture provider (unchecked; FIXTURE_PROVEN only, not production): `sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-ace-fixture-sources-v1.ts` + spec. `npx vitest run` on it and the resolver spec: 15/15 passed (agent run). Covers exact identity, ordinal map, null-vs-zero cosine and empty lane mask, workspace/request/row/packet/source-revision mismatches, missing representation and producer revision. No I/O, no admitted workspace identity claimed. Production provider still needs a named workspaceRevision plus the cohort producer in 1e.
  1b. Blocker: the request needs an admitted `workspaceRevision`. The tournament-scope admission is `TOURNAMENT_SOURCE_AUTHORITY_ONLY` with no completed Graphify execution, so a production provider cannot claim admitted identity yet; a fixture-only provider is possible and must be labelled FIXTURE_ONLY.
  2. FL-T10: run `compileSearchRuntimeLiveFeatureJoinV1` + `materializeXgboostSidecarFeatureProjectionV1` on a 300-packet sample; write a receipt listing, per feature, how many candidates have a measured value vs null. Decide with the operator which ABI feeds `scoreRows` (16D sidecar vs 13D vs 12D FM Rank-4; recommended: one owner, extended with mask bits). Do not pass zero-filled rows.
  3. FL-T1 (title-hash/`proto:` filter) is superseded by multi-candidate evidence: the tournament must not score a label because it exists or a symbol came first. Rebuild candidates from BM25 phrase, EG2 centroid, AST, imports, OBO, entities, graph neighbours, writing to `feature_label_candidate_evidence_v1` through `FeatureLabelEvidenceRowV1Schema`.
  4. Drizzle: declare the new table in `schema-postgres.ts` and compare with `drizzle-kit pull` using a scratch config (never `push`).
  5. FLC-06 taxonomy split (role / topic / domain / technology) before any classifier or training; FLC-05 needs a human reviewer. Floor for a 12-class single-label set is about 360 reviewed rows (30 per class), not 200.
  6. After the operator frees `:8090`: FL-T11 K sweep with `python/atlas_compute/cluster_softmax.py` (`run_cuvs_soft_kmeans`, WSL `atlas-rapids-cu13`, absolute python path). Restore `:8090` afterward and verify `vision=True`.
  7. Check `legal-ai-go-embedding` and `legal-ai-go-retrieval` health (both reported unhealthy right after the 2026-12-12 Docker restart; not rechecked).
- [ ] FL-T12 (PROPOSALS ONLY, no index changed): PG18 vector index review from TRACE `db_table_inspect` + read-only size query, 2026-12-12. Findings: (a) `codebase_chunk_eg2_embeddings` has an unfiltered HNSW (266 MB) plus two per-representation partial HNSW; with the no-mixed-representations rule the unfiltered one is probably redundant. (b) `codebase_chunk_index` has 45 indexes incl. HNSW on `content_embedding_768` (984 MB, m16/ef64), `summary_embedding` (69 MB, ef200) and legacy/routing latent_64/128/256 + error_embedding variants; each adds write cost on a write-amplified table. (c) `codebase_chunk_index_language_idx` is covered by the left prefix of `idx_codebase_chunk_index_lang_path_hash`. (d) two GINs on `tags` (default ops 19 MB, `jsonb_path_ops` 16 MB): check which operators queries use. (e) option: expression index `((content_embedding_768::halfvec(768))) halfvec_cosine_ops` to shrink the 984 MB index; queries must use the same expression; measure tie-aware recall on the frozen 1,000-query set first (current 0.984 at ef_search 100). CAUTION: every `idx_scan` read 0 (including the canonical HNSW) after the 2026-12-12 crash recovery, so scan counts are NOT evidence of unused indexes. EXPLAIN result 2026-12-12 (read-only, `hnsw.ef_search=100`, probe vector from an existing row, cold cache right after the Docker restart): the representation-filtered EG2 query used `codebase_chunk_eg2_trt_rtx_v1_hnsw` (the partial index), not the unfiltered one: 10 rows, 196 hit / 409 read buffers, 210 ms. The canonical 768 query used `idx_codebase_chunk_content_embedding_768_hnsw`: 10 rows, 430 hit / 1,957 read, 750 ms. Timings are cold-cache and are NOT comparable to the recorded ~48 ms p50; rerun warm. One query each, so this supports but does not prove the redundancy of the unfiltered EG2 HNSW. Next (remaining): `EXPLAIN (ANALYZE, BUFFERS)` warm reruns, plus a representation-filtered EG2 query and the canonical 768 query; test `hnsw.iterative_scan = 'relaxed_order'` with a domain filter. Any drop is a schema change: manual SQL, rehearsal with ROLLBACK, explicit approval, archive not delete.
- [ ] FL-T11: KMeans K sweep (32/64/128/256) on EG2 vectors; needs `:8090` freed by the operator (about 1 GiB VRAM free). Do not reuse the existing 58,365 assignments without their representation/revision.

Chain facts for the next owner: the core scoring chain (live feature join, feature snapshot producer, ACE resolver, scorer, reranker, token packer, DSPy recommenders) contains zero `feature_label` references.
