## 1. Discovery/audit (already done, cross-referenced)

- [x] 1.1 Confirm OAKLIB and the described `:8095` sidecar do not exist (repo-wide grep, zero
      hits) — see `parent-atlas-retrieval-lineage-dag-convergence/tasks.md`, "Ontology / OAKLIB
      audit" section, 2026-09-15.
- [x] 1.2 Confirm `OntologyLinkedTupleV1`/`ontology-fanout-authority-v1.ts` exist and are
      well-built but dormant (0 rows in `atlas_ontology_linked_tuples`) — same audit.
- [x] 1.3 Confirm the live path is `feature_ontology_tuples` (539,124 rows), sample real rows,
      confirm extractor-invented concept labels with no resolution — same audit.
- [x] 1.4 Confirm `ontology_edges` is packet-similarity, not concept relations — same audit.
- [x] 1.5 Confirm `atlas_domain_ontology` (7 rows) is the only real, live `is_a` seed — same
      audit.
- [x] 1.6 Enumerate the six empty ontology-shaped tables as consolidation/archival candidates —
      same audit.

## 2. Phase 1 — Ontology resolution boundary (OAKLIB-equivalent)

- [x] 2.1 **Decision: TypeScript-native resolver, not a real `oaklib` Python package /
      FastAPI sidecar.** Rationale: (a) real `oaklib` targets OBO-family biomedical/scientific
      ontologies (GO, ENVO, MONDO, etc.) via `.obo`/OWL files — this repo's vocabulary is
      software/architecture concepts rooted in `atlas_domain_ontology`, a plain Postgres
      `is_a` table, not an OBO graph; adopting `oaklib` would mean either fabricating a fake
      OBO file to satisfy its loader or using none of its actual value. (b) Per
      `DEPENDENCY-CAPABILITY-GUARD-01` (CLAUDE.md), a new Python service/dependency requires a
      proven capability gap — none exists here: label→concept lookup, alias matching, and
      parent-chain walking are plain string/graph operations with zero need for OBO-specific
      tooling. (c) **Audited existing code before writing anything new, per Duplication
      Prevention — found a real, already-built, already-tested match**:
      `sveltekit-frontend/src/lib/server/atlas/taxonomy/entity-concept-taxonomy-v1.ts`
      exports `recognizeConceptV1()`, a pure function doing exactly this proposal's
      "resolve a label to zero-or-one concept ID via exact-id/canonical-label/alias match,
      never invent on failure" requirement — plus `ConceptV1`/`createConceptV1` (concept
      shape) and `createConceptBroaderThanV1` (parent/child hyperedge). Confirmed via
      `grep -rl "recognizeConceptV1"` (excluding its own spec file): **zero live callers** —
      dormant, same "well-built, unwired" pattern as `OntologyLinkedTupleV1` itself. The
      Phase 1 resolver therefore **reuses `recognizeConceptV1`/`createConceptV1` rather than
      writing a second label-matcher**, adding only: (i) a Postgres loader from
      `atlas_domain_ontology` into `ConceptV1[]`, (ii) an ancestor-chain walker over
      `parent_group_id` (simpler than `createConceptBroaderThanV1`'s full hyperedge — a plain
      chain read, no graph-write apparatus needed for a lookup), and (iii) the
      `RESOLUTION_UNAVAILABLE` wrapper this spec requires that `recognizeConceptV1` itself
      (a pure function, no I/O) has no reason to know about.
- [x] 2.2 Defined the request/response contract:
      `sveltekit-frontend/src/lib/server/atlas/contracts/ontology-resolution-boundary-v1.ts`
      (pure Zod schemas, no I/O) — `OntologyResolutionRequestV1`/`ResultV1`
      (label-to-concept) and `OntologyAncestorRequestV1`/`ResultV1` (ancestor walk), both with
      `resolutionState` including `RESOLUTION_UNAVAILABLE`, and a passthrough-only
      `callerContext.packetKey`/`sourceRef` (never validated/minted — matches spec.md's
      "Never mints Parent Atlas lineage identity" requirement).
- [x] 2.3 Seed-grew `atlas_domain_ontology` via a new script,
      `sveltekit-frontend/scripts/atlas/seed-atlas-domain-ontology-oaklib-phase1-v1.mjs`
      (`--dry-run` default, `--apply` flag, `ON CONFLICT (group_id) DO NOTHING`). 10 new rows
      grounded in real, frequently-observed `feature_ontology_tuples` labels sampled during
      this change's own audit (`frontend`/`frontend.sveltekit`, `database`/`database.postgresql`,
      `graph`, `gpu`, `machine-learning`, `cache`, `compiler`, `test`) — deliberately excluding
      noisy extractor artifacts also observed in that sample (`concept:2026`, `concept:src`,
      `concept:lib`, `concept:python311`: path/env noise, not real concepts; seeding those would
      just relocate the anti-pattern into the vocabulary). Dry-run reviewed first, then applied.
      **Verified live**: `atlas_domain_ontology` now has 17 rows (7 original + 10 new); the
      original 7 (`api`/`auth`/`devops`/`devops.env-config`/`devops.process-mgmt`/
      `error-handling`/`retrieval`) are byte-for-byte unmodified (re-selected and diffed against
      the pre-seed sample).
- [x] 2.4 Implemented the resolver:
      `sveltekit-frontend/src/lib/server/atlas/ontology-resolution-boundary-postgres.ts` —
      `resolveOntologyLabelV1()` (loads `atlas_domain_ontology` rows, builds `ConceptV1[]`
      with `conceptId = concept:<group_id>`, delegates matching to `recognizeConceptV1()`)
      and `resolveOntologyAncestorsV1()` (walks `parent_group_id`, cycle-guarded, truncates
      rather than fabricates on a dangling link). Unit-tested (`.spec.ts`, mocked `pool.query`
      per this repo's existing `ontology-linked-tuple-postgres.spec.ts` convention) — **6/6
      passing**: known-label alias resolution, unknown-label non-fabrication (asserts no
      INSERT side effect), ancestor walk (`concept:devops.env-config` → `[concept:devops]`,
      the exact spec.md example), passthrough-only `packetKey` (asserts no query references
      `packet_key`), `RESOLUTION_UNAVAILABLE` on a rejected query, and `AMBIGUOUS` on a
      duplicate-alias fixture (not silently picking one).
- [x] 2.5 `RESOLUTION_UNAVAILABLE` is the `catch` branch of both resolver functions above —
      covered by the "returns RESOLUTION_UNAVAILABLE... when the boundary is unreachable"
      test (2.4). No fallback guessing: on error, `conceptId`/`ancestorConceptIds` are always
      empty/null, never a best-effort guess.
- [x] 2.6 Extended `docs/.okf/schema.yaml` with an `ontology` block (right after
      `fabric_registry`, same convention: `canonical_authority: false`, references existing
      owners rather than duplicating them) — `required_fields: [resolved_concept_id,
      ontology_revision]`, `resolution_states` enum, and an explicit `never_mints` list
      matching spec.md's lineage-identity prohibition. Verified valid YAML via
      `js-yaml.load()` after editing (parses cleanly, `ontology` block present alongside the
      pre-existing `fabric_registry`, `root_schema`, etc.).

## 3. Phase 2 — Bridge `feature_ontology_tuples` (forward-only cutover, per design.md D2)

- [x] 3.1 Drafted the migration:
      `sveltekit-frontend/drizzle/manual/20260915_feature_ontology_tuples_resolution_columns.sql`
      — nullable `resolved_concept_id text`, `resolution_state text NOT NULL DEFAULT
      'UNRESOLVED'` (chose NOT NULL with a default over a nullable third state, since the spec's
      own `resolutionState` enum has no meaningful "null" case), a guarded CHECK constraint
      matching `OntologyResolutionStateV1Schema`'s 4 values, and a partial index on
      `resolved_concept_id`. Matches the exact precedent style of
      `20260915_codebase_chunk_index_whole_file_hash.sql`. Added matching Drizzle declarations
      to `schema-postgres.ts`'s `featureOntologyTuples` table (2 new fields + index).
      **Real finding recorded in the migration's own header comment, not glossed over**: a live
      audit before drafting found `feature_ontology_tuples` has **no currently-running writer**
      — all 539,124 rows came from exactly 3 historical bulk-batch runs (2026-08-11: 150,
      2026-08-12: 90,450, 2026-09-13: 448,524 — zero rows on any other day, zero triggers). The
      one script in this repo matching an `INSERT INTO feature_ontology_tuples` literal
      (`scripts/atlas/generate-ontology-tuples.mjs`) is confirmed dead: last touched 2026-07-21,
      zero callers, and its column list (`domain_class`/`domain_confidence`/`decision`) doesn't
      match this table's live schema at all. `scripts/atlas/plan-feature-ontology-regeneration-
      v1.mjs` (a real, already-existing read-only planning script) independently corroborates
      this — it already labels the historical producer `historicalProducer:
      'atlas-packets-ontology-v1'` and names `'atlas-current-source-ontology-v2'` as the
      not-yet-built replacement. This reframes task 3.4 below (see its note).
- [x] 3.2 Dry-ran the `ALTER TABLE`/CHECK-constraint statements in a transaction against the
      live DB, rolled back (verified via `docker exec ... psql <<'SQL' ... ROLLBACK`) —
      **`CREATE INDEX CONCURRENTLY` cannot run inside a transaction block at all** (confirmed by
      first attempt failing with exactly that Postgres error), so it was excluded from the
      transactional dry-run and instead trusted against the already-proven-working
      `CREATE INDEX CONCURRENTLY` pattern from the whole-file-hash migration (same repo, same
      day, applied successfully). Result: `total=539124, resolved_populated=0,
      unresolved_count=539124` — confirms every existing row would default correctly to
      `UNRESOLVED`/`NULL`, zero unintended impact, then rolled back (nothing persisted).
- [x] 3.3 **APPLIED 2026-09-15** (explicit human authorization given, confirmed "yes continue
      migrate"). Ran `sveltekit-frontend/scripts/atlas/apply-feature-ontology-tuples-resolution-columns-v1.mjs`
      (same `apply-codebase-chunk-index-whole-file-hash-columns-v1.mjs` pattern — separate
      `pool.query()` calls, required for `CREATE INDEX CONCURRENTLY`). **Live readback confirms**:
      both columns exist (`resolution_state text NOT NULL DEFAULT 'UNRESOLVED'`,
      `resolved_concept_id text` nullable), the
      `feature_ontology_tuples_resolution_state_check` constraint exists, the
      `idx_feature_ontology_tuples_resolved_concept_id` partial index exists. **Zero unintended
      impact, exactly as dry-run predicted**: `539,124` total rows, `0` with
      `resolved_concept_id` populated, `539,124` with `resolution_state = 'UNRESOLVED'`. (Note:
      an earlier same-day attempt to run this script was denied by the session's own auto-mode
      permission classifier as a "Modify Shared Resources" action — re-authorized and re-run
      successfully this turn, not bypassed.)
- [x] 3.4 **Read-only annotation bridge implemented (2026-09-23).** The existing
      `ontology-resolution-boundary-postgres.ts` owner now exports
      `annotateFeatureOntologyTupleWithResolutionV1()`: it chooses an existing tuple label or
      `objectId`, calls the Phase 1 resolver, and returns `resolvedConceptId` plus the bounded
      `resolutionState`/ontology revision/match method for a future caller-owned INSERT. Blank,
      ambiguous, unresolved, and unavailable results never receive a concept ID. Packet/source
      fields are passthrough-only; this helper performs no INSERT, update, promotion, or identity
      minting. The existing resolver spec now covers these adapter cases; focused Vitest is 9/9,
      and targeted SvelteKit check reports 0 errors/2 warnings. No live extractor producer is
      wired yet; that is not claimed here.
- [ ] 3.5 Record a receipt (counts: total rows, newly-resolved rows, resolution-attempt failure
      rate) after the first live batch of new writes — read-only verification, not a promotion
      claim. Blocked on 3.3/3.4; no new writes exist yet to measure.

## 4. Phase 3 — PG18 AIO-friendly bitmap fanout storage

- [x] 4.1 Verified live against this host's actual running PG18.4 instance (not assumed from
      docs): `server_version = "18.4 (Debian 18.4-1.pgdg12+1)"`, `io_method = worker` (PG18's
      cross-platform AIO default — this is a Debian container, so `io_uring` isn't in play; the
      worker-process model is), `io_combine_limit = 128kB`, `io_max_combine_limit = 128kB`,
      `effective_io_concurrency = 16`, `maintenance_io_concurrency = 16`. AIO is genuinely active
      on this instance (not the pre-18 synchronous-only behavior) — confirms design.md's premise
      is real, not aspirational, on this host.
- [x] 4.2 Drafted the materialized view:
      `sveltekit-frontend/drizzle/manual/20260915_feature_ontology_tuples_fanout_v1.sql` —
      `feature_ontology_tuples` filtered to `resolution_state = 'RESOLVED' AND
      resolved_concept_id IS NOT NULL`, built `WITH NO DATA` (deliberate — zero real resolved
      rows exist yet). **Real finding recorded in the file's own header, not silently worked
      around**: confirmed via `grep` that `evaluateOntologyFanoutAuthorityV1()` (the admission
      gate spec.md requires this view to filter through) has **zero production callers anywhere**
      — no table persists an admission decision at all, so this view can only filter on
      `resolution_state = 'RESOLVED'`, which is necessary but not sufficient for spec.md's
      admission-gate requirement. Recorded as a new Risk in design.md rather than faking a join
      that doesn't correspond to real data.
- [x] 4.3 Drafted 4 supporting indexes in the same file: a unique index on `tuple_id` (required
      for any future `REFRESH ... CONCURRENTLY`), plus btree indexes on `resolved_concept_id`,
      `subject_id`, `packet_key`.
- [x] 4.4 Dry-ran the full file in a rolled-back transaction (`CREATE MATERIALIZED VIEW` + 4
      indexes + a non-concurrent `REFRESH`, since `CONCURRENTLY` can't run in a transaction
      either, same as `CREATE INDEX CONCURRENTLY`) — all statements succeeded, `EXPLAIN` on the
      empty view correctly picked an `Index Scan` on `resolved_concept_id`. Real bitmap-scan
      proof used a proxy (documented precisely as a proxy, not the real filtered view, since that
      has 0 rows today): `EXPLAIN (ANALYZE, BUFFERS)` on the base table filtered by a real
      high-fanout label (`object_id = 'concept:sveltekit'`, 14,171/539,124 rows) shows a native
      `Bitmap Index Scan -> Bitmap Heap Scan` via `feature_ontology_tuples_object_idx` —
      **295ms cold-cache, 29.5ms warm-cache** — confirming the bitmap-scan mechanism this design
      relies on already works correctly on this table's real data/index shape at real scale.
      **This measurement also directly answered the operator's "would a LUT be faster?"
      question** — see design.md's new "Resolved consideration" section: decision is not to
      build a separate lookup table now (native bitmap scan + warm cache already performs well;
      no real fanout data yet to size a LUT against; would repeat this repo's own
      build-ahead-of-need mistake).
- [x] 4.5 Refresh cadence: **on-demand only, for this phase.** Confirmed live —
      `SELECT * FROM pg_available_extensions WHERE name = 'pg_cron'` returns 0 rows on this
      instance; `pg_cron` isn't even installable without a separate image/extension change, which
      itself would need its own `DEPENDENCY-CAPABILITY-GUARD-01` justification. No consumer is
      wired to this view yet (matches spec.md's "refresh cadence documented before first caller"
      gate — satisfied by recording it here, before any caller exists).
- [ ] 4.6 **NOT YET APPLIED — explicit human authorization required before running this for
      real**, same discipline as task 3.3. Drafted + dry-run-proven only.

## 5. Cleanup (Duplication Prevention)

- [x] 5.1 Draft an archival plan (per this repo's archive-not-delete convention, with a
      manifest entry) for the six empty ontology-shaped tables identified in task 1.6 — archive
      only, never delete, and only after confirming zero live callers via the same
      caller-check discipline used elsewhere in this repo's audits. **Draft only — no archive
      manifest entry written, no table touched.** Re-ran the caller check per-table (grep across
      `sveltekit-frontend/src`, `sveltekit-frontend/scripts`, `scripts`, `python`, plus live row
      counts) rather than reusing the original six-table list unchanged, and it changed the
      outcome for 3 of the 6:
      - **EXCLUDE, confirmed live callers (do not archive)**: `atlas_ontology_concepts`,
        `atlas_ontology_relations` — read by the live, healthy `miniforge-nlp-sidecar` OAK
        kernel's `AtlasPostgresOntologyAdapter` (task 7.1 finding, `curl :8095/oak/health`
        confirmed live). `concept_records` — has a genuine production writer,
        `src/lib/server/telemetry/retrieval-recorder.ts` (`UPDATE concept_records ...`), plus a
        real Drizzle schema (`src/lib/server/db/schema/concept-records.ts`); still 0 rows live
        (verified via `docker exec legal-ai-postgres psql ... count(*)`), meaning the writer
        exists and is wired but its call path apparently never fires in current traffic — that
        is a live-code question for whoever owns `retrieval-recorder.ts`, not an archival
        candidate.
      - **ARCHIVE-CANDIDATE, best confidence**: `atlas_ontology_tuples` — every repo-wide match
        is a code comment/docstring reference (`atlas-knowledge-envelope.ts`,
        `ontology-fanout-authority-v1.ts`), zero real SQL read/write against it found; 0 rows
        live.
      - **UNCLEAR, needs a deeper per-table pass before archiving (not resolved here)**:
        `atlas_concepts` — has a real writer (`scripts/atlas/phase-8a-concept-extraction.mts`,
        creates the table + `INSERT`s) and a verifier (`verify-used-concept-edges.mjs`), neither
        referenced by any `npm run` script in either `package.json` — likely dormant but not
        confirmed dead by this pass. `registry_ontology_tuples` — has a real writer
        (`scripts/atlas/materialize-registry-ontology-tuples.mts`), same unresolved
        wired-elsewhere-or-dead question. Both 0 rows live.
      **Conclusion**: the archival plan this task asked for narrows to exactly ONE confident
      candidate (`atlas_ontology_tuples`) plus two that need one more verification pass before
      a plan could safely include them. Writing a manifest entry now would have been premature
      for 5 of the 6 original candidates — recording the corrected classification here instead
      of drafting a plan against the stale six-table list.

## 6. Verification

- [ ] 6.1 Re-run this change's own capability scenarios (specs/ontology-resolution-boundary,
      specs/ontology-fanout-storage) as real tests, not just design-time checklist items.
      **Partial, honestly split — not both sides are provable yet.**
      `ontology-resolution-boundary`: real, proven. `sveltekit-frontend/src/lib/server/atlas/
      ontology-resolution-boundary-postgres.spec.ts` re-run on 2026-09-24 → 9/9 tests pass,
      including the tuple-annotation adapter. The DB client is mocked; no live DB writes.
      `ontology-fanout-storage`: **cannot be run as a real test yet, not
      attempted here** — every one of its 4 scenarios (unresolved-row exclusion, bitmap-scan
      plan, refresh cadence, admission-gate bypass) requires either resolved rows (0 exist,
      per 3.3/3.4/3.5 above) or the `OntologyFanoutAuthorityV1` admission table (confirmed by
      task 4.2 to have zero production callers / no persisted admission decisions at all). A
      test written against this state would either trivially pass on empty data (proving
      nothing) or need to fabricate rows/admission state that doesn't exist in production —
      neither is real coverage. Blocked on 4.6 (human-authorized apply) and Phase 2 (3.4/3.5)
      producing real resolved+admitted rows first.
- [x] 6.2 Confirm no existing consumer of `feature_ontology_tuples` broke (additive-only schema
      change, so this should be a no-op check, but verify rather than assume). Verified rather
      than assumed: grepped all real consumers repo-wide. Only one Drizzle-typed consumer exists
      (`sveltekit-frontend/src/lib/server/agents/regen/loaders/features.ts`) and it uses an
      explicit named-column `.select({...})` — unaffected by the two additive nullable/defaulted
      columns. The one route consumer written against the new columns
      (`src/routes/api/admin/atlas/ontology-resolution/+server.ts`) gates on
      `resolutionColumnsExist()` and was live-tested: `curl http://127.0.0.1:5173/api/admin/atlas/ontology-resolution`
      returns `200` with `"migrationApplied":true` and real `resolutionStats`/`totalTuples` data
      against the live 539,124-row table. Broader census (34 files total, app + `scripts/atlas/`
      + `sveltekit-frontend/scripts/atlas/`) confirmed via `grep -l "SELECT \*.*feature_ontology_tuples"`:
      zero matches — no script or route references this table with a positional/`SELECT
      *`-and-array-index-destructure pattern that a new trailing column could break; the rest are
      read-only auditors or use explicit named columns.
- [x] 6.3 Update `parent-atlas-retrieval-lineage-dag-convergence/tasks.md`'s ontology audit
      section with a pointer to this change once Phase 1 is live, so the two records stay
      linked. Added a pointer note under that file's 8-gate reframing item (5) (KAG/hyperedges/
      ontology→Neo4j), clarifying `feature_ontology_tuples`'s new resolution columns are a
      separate table from the `atlas_ontology_tuples`/hyperedges gap that item already tracks.

## 7. Correction: a real, LIVE OAK/oaklib FastAPI kernel already existed and was missed by
      task 2.1's original decision (2026-09-15, found while researching per operator request)

- [x] 7.1 **Real gap in the original Duplication Prevention audit, found and recorded
      honestly.** Task 2.1 decided "TypeScript-native resolver, not real `oaklib`/FastAPI" on
      the premise that no such sidecar existed. That premise was wrong. Live-verified this
      session: `python/atlas_oak_kernel.py` (402 lines) is a real FastAPI router
      (`prefix="/oak"`), mounted into `python/miniforge_nlp_sidecar_oak.py`, running in the
      **already-live** `miniforge-nlp-sidecar` Docker container (port 8095, confirmed via
      `docker ps` — "Up 2 hours (healthy)"). `curl :8095/oak/health` confirms **real `oaklib`
      0.7.4 is genuinely installed** (`available: true`), and an `adapterConfigured: true,
      adapterType: "atlas-postgres"` — it's currently wired to a `AtlasPostgresOntologyAdapter`
      (not a real OBO/OLS adapter) that reads/writes-nothing-but-reads two of the "6 empty
      ontology tables" task 1.6 flagged as archival candidates: `atlas_ontology_concepts`
      (concept_id/canonical_label/aliases, 11-value `concept_type` CHECK constraint including
      `domain`/`category`/`capability`) and `atlas_ontology_relations` (14-value `predicate`
      CHECK constraint: IS_A/INSTANCE_OF/ALIAS_OF/IMPLEMENTS/USES_SYSTEM/CALLS/FOLLOWS/
      IMPROVES/DEPENDS_ON/PART_OF/PRODUCES/CONSUMES/STORES_IN/READS_FROM). This schema is
      **richer and more deliberately designed than `atlas_domain_ontology`** (the flat, 17-row
      `is_a`-only table this change's Phase 1 grew and built a resolver against) — real FK
      constraints between the two tables, a GIN alias index, 11 concept types vs.
      `atlas_domain_ontology`'s implicit single kind. Both tables remain 0 rows in production
      (unchanged), so nothing was actually duplicated in data terms — but the CODE-level
      duplication (a second, independent, well-built resolution boundary) is real and should
      have been caught before task 2.1 committed to a decision.
- [x] 7.2 Traced ownership: `python/atlas_oak_kernel.py` and its `AtlasPostgresOntologyAdapter`
      belong to a SEPARATE, far larger, pre-existing OpenSpec change —
      `openspec/changes/parent-atlas-ontology-kernel/` (4,843-line tasks.md, proposal.md scoped
      to "OWL/SHACL profile-check admission... Preserve Postgres, Neo4j, oaklib, NetworkX,
      cuGraph, FastAPI, and MCP ownership boundaries"). That change's own stated scope is the
      profile-check/ConstraintV2/OWL-SHACL kernel mechanics, NOT label-to-concept resolution or
      the `feature_ontology_tuples` bridge this change (`parent-atlas-ontology-oaklib-fanout-
      bitmap`) covers — its "Modified Capabilities: None" and narrow Impact section confirm zero
      overlap with `feature_ontology_tuples`/`atlas_domain_ontology`/the fanout materialized
      view. Not fully read (4,843 lines exceeds this pass's bounded scope) — only cross-
      referenced for ownership boundaries, per Duplication Prevention rule 4 ("layered
      ownership, not competing owners") rather than treated as fully audited.
- [x] 7.3 **Resolution: layered ownership, not a rewrite.** `atlas_domain_ontology` (this
      change's Phase 1 vocabulary root) stays as the coarse DOMAIN-level bucket layer — already
      migrated, already matches `feature_ontology_tuples`' real `domain:X`-shaped labels sampled
      during the original audit, already has a working resolver + admin page. The live OAK
      kernel (`:8095/oak/*`, owned by `parent-atlas-ontology-kernel`) is a separate, deeper
      CONCEPT-level lexical/graph-traversal layer, real `oaklib` underneath, currently pointed at
      the still-empty richer schema. Neither replaces the other. Did NOT attempt to merge, move
      Phase 1's vocabulary root, or rewrite `parent-atlas-ontology-kernel`'s territory in this
      pass — that would be new, separately-scoped work requiring a real decision about which
      schema (`atlas_domain_ontology` vs. `atlas_ontology_concepts`) becomes canonical, out of
      bounds for a same-session correction.
- [x] 7.4 Confirmed via direct web search (INCATools/oaklib docs, berkeleybop.org) that real
      `oaklib`'s actual capability set is lexical/CURIE/synonym matching + graph traversal over
      pluggable backends (OLS/BioPortal/OBO/SPARQL) — it does NOT do dense/embedding-based
      retrieval or PyTorch-style classification. This matches `atlas_oak_kernel.py`'s own real
      endpoints (`lookup`/`search`/`ancestors`/`descendants`, all lexical/graph, zero embedding
      calls) — confirms this repo's existing separation is architecturally correct: OAK/oaklib
      owns lexical/CURIE resolution; `embeddinggemma` + Qdrant (768-dim) already owns dense
      semantic retrieval; `python/train_domain_classifier.py` (sklearn KMeans + MultinomialNB +
      LogisticRegression, NOT PyTorch — confirmed live: the sidecar's own `/health` reports
      `"torch": false`) owns offline weak-label classification. No new PyTorch classifier or
      dense-search sidecar is needed — all three layers already exist; nothing here should be
      duplicated a third time.
- [x] 7.5 Added a small, additive proxy so the admin page surfaces the live OAK kernel's health
      + lets an admin run a concept-level search against it, clearly labeled as a distinct
      system from the domain-level vocabulary above — see
      `sveltekit-frontend/src/routes/api/admin/atlas/ontology-resolution/+server.ts` (new
      `oakKernel` field on GET, new `POST .../oak-search` action) and the admin page's new "OAK
      kernel (concept-level, port 8095)" panel. Read-only proxy only; no write path added.

## 8. Blocked: agentic-error-fixing wiring found a deeper infrastructure gap, not attempted
      (2026-09-15, operator asked to wire the resolver into agentic error fixing)

- [x] 8.1 **`error_logs` — the table the entire P1 agentic-error-fixing pipeline reads from
      (`scripts/atlas/audit-error-fixes.mjs`, `plan-error-fixes.mjs`, `apply-error-fixes.mjs`,
      `npm run atlas:error:*`) — does not exist in this database.** Confirmed live:
      `SELECT EXISTS(...information_schema.tables WHERE table_name='error_logs')` returns
      `false`. `audit-error-fixes.mjs` already knows this and degrades gracefully (prints
      "P1 infrastructure is in setup phase," recommends creating the table first) — this is not
      a bug I introduced, it's a pre-existing, self-aware gap. **Wiring the ontology resolver
      into this pipeline is not meaningful right now — there is no live pipeline to wire into.**
- [x] 8.2 **Found a THIRD parallel domain-classification taxonomy, not two.** In addition to
      this change's `atlas_domain_ontology` (17 rows) and the OAK kernel's dormant
      `atlas_ontology_concepts`/`atlas_ontology_relations` (section 7), a completely separate,
      hardcoded, static JS object taxonomy exists in
      `scripts/atlas/agentic-error-domain-ontology.mjs`: `ERROR_DOMAIN_MAP` (14 `errorClass:
      domainClass` pairs, e.g. `TimeoutError:llm`) and `DOMAIN_CLASSES` (10 domains: auth/db/
      cache/search/grpc/sse/llm/gpu/neo4j/ui — genuinely different bucket names than this
      change's own `atlas_domain_ontology` seed, e.g. no `frontend`/`compiler`/`machine-learning`
      here, no `auth`/`error-handling` there). **This script is a standalone CLI diagnostic, not
      a live pipeline** — its `--export` mode claims to "export to Postgres" but only creates a
      session-scoped `CREATE TEMP TABLE` (discarded when the process exits) and otherwise just
      `console.log`s a report; nothing durable is written, nothing else in the repo reads its
      output. Confirmed zero other callers.
- [x] 8.3 **Decision: do not wire anything further into agentic error fixing this pass.**
      Building a 4th consumer of the ontology resolver on top of (a) a non-existent
      `error_logs` table and (b) three already-unreconciled domain taxonomies would compound
      exactly the failure mode Duplication Prevention exists to catch, not fix it. Recorded
      here per rule 6 ("record what you found, even when you don't fix it") rather than forcing
      a fourth taxonomy or a fake `error_logs` table into existence to make "wiring" possible.
      **Real next step, if/when prioritized**: (1) decide whether `error_logs` should exist at
      all (it may be superseded by a different live error-tracking surface not yet checked), and
      (2) reconcile the 3 domain taxonomies into one before adding a 4th caller — neither
      decision was authorized or made in this pass.
- [x] 8.4 **The rest of the same request, checked for existing owners before building anything
      new (Duplication Prevention), status recorded honestly:**
      - **BM25 / lexical retrieval**: already fully live — `multi-lane-retrieval.ts`,
        `canonical-rerank-executor.ts`, `retrieve-candidates.ts`, `unified-orchestrator.ts` all
        reference it; part of this repo's documented 6-signal blend. No new work needed.
      - **Go-retrieval search engine**: already live — `go-retrieval-grpc-client.ts` +
        `go-search-bridge.ts` (documented in CLAUDE.md's "SESSION 84" section, ports :8096/:8100).
        No new work needed.
      - **DAG synthesis**: already live — `kag-dag-runner.ts`, `search-unified/+server.ts`'s
        `workflowDag` field (documented in CLAUDE.md's API response shape). No new work needed.
      - **ACE JSON packet inserts**: already extensively documented/built per CLAUDE.md's ACE
        sections (context-assembler.ts, PacketGlyphV1, etc.) — not re-audited line-by-line this
        pass, but no evidence of a gap prompting new work.
      - **LUT (lookup tables)**: already answered last turn (design.md's "Resolved
        consideration" section) — native bitmap-scan index already performs well, no separate
        LUT justified without real fanout data.
      - **DSPy/GEPA**: explicitly named as **not a P0 dependency** in this workstation's own
        standing critical-path rules (established before this change existed). Not built —
        would need explicit reauthorization to bring into scope, not implied by this request.
      - **Ewin Tang recommendation algorithm** (quantum-inspired classical sampling-based
        low-rank recommendation): confirmed via `grep` — **does not exist anywhere in this
        repo**, and nothing currently calls for it (`recommendation-glyph.ts` is an unrelated
        byte-packing transport encoder, not a recommendation algorithm). Not built this pass —
        implementing a real Tang-style sampling algorithm from scratch is a disproportionately
        large research effort with no identified caller in this pipeline; flagged rather than
        attempted speculatively.

## Domain/keyword alignment recheck (2026-10-24)

- Existing authorities remain distinct: PostgreSQL `atlas_domain_ontology` (17 groups), the nine-domain code taxonomy, and packet/domain labels. The recorded PostgreSQL structure/readback has 17 rows in each taxonomy table; this is structural parity only. The crosswalk has 59 candidate rows but semantic classification/review is not complete. Keep `EXACT`, `BROADER`, `NARROWER`, `AMBIGUOUS`, and `UNMAPPED` as explicit outcomes; do not auto-approve mappings.
- The `.okf` acquisition is source/chunk evidence, not a populated keyword corpus. The latest read-only database census reported `public.keyword_corpus` absent. No PostgreSQL keyword DDL/DML or index creation is authorized by this audit.
- OAKLIB remains an optional external normalization/candidate adapter. `oaklib_external_adapter.py` and its fixture check exist; this does not establish a live OAKLIB service, canonical mapping authority, or approval of candidate synonyms.
- Missing integration boundary: no source-revision-qualified keyword/posting artifact joined to a sealed CandidateOrdinalMap and admitted feature snapshot. Do not create domain bitmaps or query filters from labels alone. The NES LUT byte is a derived encoding, not `domainId`, packet identity, or admission proof.

## 9. Planned (2026-12-11): tuple-to-recommendation packing, clustering, SOM, 4D topology, PG18 indexes

Planning only. Every box is open. No task here authorizes a database write, a SOM bucket key, or a promotion. Constraints that apply throughout: tuples are proposals until reviewed and revision-bound (OBSERVED / PROPOSED / REVIEWED / GRAPH_ADMITTED stay distinct); KMeans, SOM, and topology generate candidates and features only and never prove identity or an ontology relation; SOM 20x20 cell or `somRevision` is not a bucket key until a fresh versioned SOM run exists (`SOM_REVISION_PROVENANCE_01`); JSON carries only descriptors and key-value metadata, never bulk float arrays; bulk vectors use raw F32LE mmap, Arrow IPC, or `bytea` with `payload_hash` verification.

### 9.1 Tuple creation (OAKLIB → `feature_ontology_tuples`)
- [ ] 9.1.1 Define the tuple record as a typed key-value dict (`subject`, `predicate`, `object`, `ontologyId`, `mappingRevision`, `sourceRef`, `sourceRevision`, `evidenceSpan`, `extractorRevision`, `status`) and validate it with Zod before any insert. Reuse `RawOaklibTuple` / `OntologyLinkedTupleV1` shapes; do not add a second tuple type.
- [ ] 9.1.2 Dry-run tuple creation on a frozen fixture: row counts, unresolved-row count, and checksum of the emitted tuple set. Read-only.
- [ ] 9.1.3 Rehearse the tuple-write transaction in a scratch database with `ROLLBACK`, using `psql -v ON_ERROR_STOP=1`. Record a pre-image and a post-check.
- [ ] 9.1.4 Live tuple writes wait for explicit operator approval, a reviewed mapping revision, and independent readback.

### 9.2 Recommendation array packing (descriptor only)
- [ ] 9.2.1 Pack a recommendation as a descriptor: `candidateOrdinal`, `packetKey`, `sourceRef`, `score`, `availabilityMask`, `ontologyIds`. Use `null`, not zero, for missing scores; `availabilityMask = 0` marks them.
- [ ] 9.2.2 Keep the score vectors out of JSON. Store them as `PFB1` or raw F32LE, referenced by checksum and a candidate-ordinal range.
- [ ] 9.2.3 Round-trip test: encode, decode, and checksum-compare a packed recommendation array on a frozen fixture. Fail closed on checksum mismatch.

### 9.3 KMeans and SOM 20x20 (candidate generators)
- [ ] 9.3.1 KMeans on the frozen candidate feature matrix bound to a `CandidateOrdinalMapV1` and a pinned `feature_revision`. Output is cluster labels plus a receipt. Labels are not identity.
- [ ] 9.3.2 SOM 20x20 trained as a versioned run on the same frozen matrix. Record `somRevision` and training parameters. The cell is a routing feature until `SOM_REVISION_PROVENANCE_01` is satisfied.
- [ ] 9.3.3 Compare KMeans and SOM assignments on a held-out grouped split. Report agreement, but do not treat agreement as accuracy.

### 9.4 4D topology and manifold features
- [ ] 9.4.1 Define the four coordinates (for example: cosine, graph, SOM, authority) as bounded scalars with versioned normalization. Store the normalization revision with the coordinates.
- [ ] 9.4.2 Topology rows are derived projections. They reference `packet_key` and revision and carry no identity of their own.
- [ ] 9.4.3 Manifold claims need a receipt that names the embedding model, the projection method, and the held-out neighborhood recall. Without that receipt, the topology is diagnostic only.

### 9.5 PostgreSQL 18 schema and indexes
- [ ] 9.5.1 Draft `drizzle/manual/<date>_oaklib_tuple_indexes.sql` with a pre-image note and post-checks. Indexes to evaluate: multi-column B-tree on `(ontology_id, subject_id)` and `(source_ref, source_revision)`; partial B-tree on rows with `status = 'REVIEWED'`; GIN `jsonb_path_ops` on the key-value metadata column if it is queried by key.
- [ ] 9.5.2 Check each index with `EXPLAIN (ANALYZE, BUFFERS, SETTINGS)` on the scratch database before proposing it. Keep an index only if a real query plan uses it.
- [ ] 9.5.3 Rehearse the DDL in a transaction that ends in `ROLLBACK`. Apply only with explicit approval, then read back the index names and definitions.
- [ ] 9.5.4 `bytea` columns store packed payloads and are fetched by exact key (`WHERE packet_key = ANY(...)`) after `payload_hash` verification with `pgcrypto`. Do not put similarity search on `bytea`. Keep searchable vectors in `pgvector`.
- [ ] 9.5.5 Drizzle declaration matches the live catalog, confirmed with a scratch `drizzle-kit pull`. Do not change `schema-postgres.ts` until 9.5.3 is complete.

### 9.6 Gates
- [ ] 9.6.1 Run the existing resolver spec and the fanout checks after each section above. Record results here, not in a separate file.
- [ ] 9.6.2 No section 9 box is checked on the basis of a passing unit test alone. Each needs its receipt path and readback.


## 10. Live OAK kernel gaps (review 2026-12-12; planning, all open)

Evidence: `CLAUDE.md` section "OAKLIB / OBO helper review and live OAK kernel state (2026-12-12)". Live kernel on 8095 (Docker `miniforge-nlp-sidecar`) uses `ATLAS_OAK_ADAPTER_TYPE=atlas-postgres`. `atlas_ontology_concepts`, `atlas_ontology_relations`, and `atlas_ontology_tuples` have 0 rows. `/oak/lookup` and `/oak/search` return empty results, including for a term present in the mounted OBO file. No box below is checked. No write, restart, or source change is authorized by this section.

### 10.1 Source authority decision (operator)
- [ ] 10.1.1 Decide the canonical OAK source: (a) populate `atlas_ontology_concepts` from a reviewed source, or (b) point the kernel at the OBO-backed oaklib locator. Record the choice and its reviewer here. Do not start 10.2 or 10.3 before this is recorded.
- [ ] 10.1.2 Confirm that `atlas_domain_ontology` (17 rows) is not the OAK concept source. It holds the top-level groups only.

### 10.2 Read-only proof of the chosen source
- [ ] 10.2.1 Read-only census: row counts, distinct ids, and sample labels for the chosen source. Save the output under `.tmp/atlas/` with a checksum.
- [ ] 10.2.2 Read-only `POST /oak/lookup` and `POST /oak/search` for three known ids from the chosen source. Record `label`, `aliases`, and checksums. A null label on a known id fails the gate.
- [ ] 10.2.3 Confirm the 8095 container's ontology mount and `ATLAS_OAKLIB_ONTOLOGY_FILE` match the chosen source's revision. Record the sha256 of the file read.

### 10.3 Population (only after 10.1 and 10.2)
- [ ] 10.3.1 Dry-run population plan: row counts to insert, conflicts with existing ids, and a pre-image of the target tables. No writes.
- [ ] 10.3.2 Rehearse the population transaction in a scratch database, ending in `ROLLBACK`, with `psql -v ON_ERROR_STOP=1`.
- [ ] 10.3.3 Apply only with explicit operator approval. Then read back row counts and a sample lookup through the live kernel.

### 10.4 Container dependencies
- [ ] 10.4.1 `feature_label_linked_batch_fixer_v1` imports `torch`, which `miniforge-nlp-sidecar` does not have. Decide whether to add torch to the container or guard the import. Do not do both.
- [ ] 10.4.2 Run the OAKLIB bundle's tests from the repo root, not from `.tmp/atlas/obo-oaklib-helpers-bundle/`, and record failures verbatim.

### 10.5 Gates
- [ ] 10.5.1 `/oak/lookup` returns a non-null label for a known id, on the live 8095 kernel, with the receipt path recorded.
- [ ] 10.5.2 Nothing in this section counts as proof of a canonical ontology mapping. Mappings stay `PROPOSED` until reviewed.

### 10.6 OBO register and tuple dry-run driver (2026-12-12)
- [x] 10.6.1 Built `python/parent_atlas_ontology/obo_register_tuple_driver_v1.py` (stdlib only, untracked). It feeds an in-memory OBO adapter into the existing `build_oaklib_candidate_bundle_v1` in batches of 32 subjects (the builder's cap), so no second candidate owner exists. Dry run, `PROPOSAL_ONLY`, `writesPerformed:false`; the only write is the receipt, created exclusively. Receipt: `.tmp/atlas/obo-register-tuple-dryrun-v1-r2.json` (`-v1.json` is the earlier run without conflict fields). Result: 126 terms and 6 typedefs from 3 OBO files, 126 register keys, 128 alias keys, 0 alias collisions, 0 undefined referenced terms, 78 relation candidates, 78 `OntologyLinkedTupleV1` proposals with 0 errors (each survives a `to_dict`/`from_dict` round trip; every evidence span is a UTF-8 byte range that lands on its source OBO line).
- [x] 10.6.2 Operator decision (2026-12-12, answered 'yes' to: make the taxonomy file's labels win in the driver): the taxonomy file is upstream and wins on shared ids; the losing short label is kept as a RELATED synonym. Driver updated; receipt `.tmp/atlas/obo-register-tuple-dryrun-v1-r3.json` (126 register keys, 145 alias keys, 0 alias collisions, 78 tuples, 0 errors; `ATLASDOM:api` is now `API Design & Integration` with synonym `api`). Neither OBO file was edited, and the live `:8095` sidecar still serves the short labels because it reads only the domain-and-language file. Original finding: 17 `ATLASDOM:*` terms are defined in both `atlas-domain-and-language-terms-v1.obo` and `atlas-domain-taxonomy-v1.obo` with different labels (`ATLASDOM:api` is `api` in one and `API Design & Integration` in the other; relations agree). The driver keeps the first file and records the conflict. Choose the authoritative label source before any load.
- [ ] 10.6.3 The oaklib adapter protocol exposes only label, definition, relationships and basic search, so OBO `synonym:` lines never reach concept candidates (`parent_atlas_concept_input` hardcodes `aliases: []`). The driver carries synonyms in its own register; decide whether the adapter or the register owns aliases.
- [x] 10.6.4a (2026-12-12) Driver regression tests: `python/tests/test_obo_register_tuple_driver_v1.py`, 8 passed (`py -3.13 -m pytest`): parsing, typedefs, synonyms, UTF-8 byte spans, CRLF, taxonomy-wins duplicate resolution with RELATED synonym kept, alias collisions 0, tuple round trip, deterministic ids and revision, exclusive-create receipt. The CRLF test failed first and exposed a real defect: spans on CRLF files included the trailing CR. Fixed in the driver (span ends at the line text); a re-run still gives 126 terms, 78 tuples, 0 errors. DRY_RUN_PROVEN, no writes.
- [ ] 10.6.4 Still open: the `proposals/atlas-codebase-semantic-terms-v1.proposal.obo` copy is deliberately not read (hash recorded), and nothing loads `atlas_ontology_*` (still 0 rows). A load needs 10.1, 10.2 and 10.6.2 first, plus explicit write approval; a bare "yes" is not approval.
- [x] 10.6.10 (2026-12-12, FIXTURE_PROVEN, source only, no DB writes) Operator decision (pasted by the operator): `ATLASDOM:*` is the canonical domain vocabulary; classifier `atlas:*Domain` classIds stay legacy classifier observations. Added `python/parent_atlas_ontology/domain_atlasdom_crosswalk_v1.py` (additive; `domain_mapping.py` and its mapping revision unchanged) and `python/tests/test_domain_atlasdom_crosswalk_v1.py` (4 passed): exact map api/cache/database/gpu/graph/retrieval -> same-name `ATLASDOM` ids and `testing` -> `ATLASDOM:test`; `code`, `documentation`, `model`, `model_runtime`, `protocol`, `training`, `workflow` are `PROPOSAL_ONLY` (no invented ids); aliases such as `postgres` stay `UNMAPPED` pending separate review; every mapped id is verified to exist in `.okf/ontologies/atlas-domain-taxonomy-v1.obo`; results carry `canonicalAuthority:false`, `writesPerformed:false`. NOT yet wired into `/classify`, `domain.classify` or `domain_tuple_bridge.py`; that is the next step. Closes the vocabulary part of 10.6.8.
- [x] 10.6.11 (2026-12-12, plan only, nothing changed) Wire the ATLASDOM crosswalk (10.6.10) at its real call sites; `miniforge_nlp_sidecar*.py` does NOT call `admit_domain_classification`, so `/classify` is not the place. Call sites found by search: (a) `python/parent_atlas_ontology/domain_tuple_bridge.py` `admit_domain_classification_to_tuple` (lines ~117-135) appends `admission.classId` (a legacy `atlas:*Domain`) to the tuple's `ontologyIds`; (b) `python/atlas_doc_domain_classification.py` (~line 83) and (c) `python/atlas_ast_chunk_helpers_v1.py` (~line 242) use the same admission. Plan: keep the legacy classId as an observation and ADD the `ATLASDOM` id from `map_classifier_label` only when status is `MAPPED_EXACT`; leave `PROPOSAL_ONLY` and `UNMAPPED` labels without a canonical id; do not replace or reorder existing `ontologyIds`; add tests to the existing bridge test file for mapped, proposal-only and unmapped labels; check `test_domain_classification_signal_parity.py` (it already fails on a missing fixture file, unrelated) and any test pinning `ontologyIds` before editing. This changes tuple content, so it needs its own dry run and review before any tuple is persisted.
- [ ] 10.6.11a (2026-12-12, FIXTURE_PROVEN, partial) Call site (a) wired: `domain_tuple_bridge.admit_domain_classification_to_tuple` now adds the `ATLASDOM` id next to the legacy `atlas:*Domain` class only when the raw label is `MAPPED_EXACT` in `domain_atlasdom_crosswalk_v1`; aliases (e.g. `rag_retrieval`), `PROPOSAL_ONLY` and unmapped labels add none; tuple id unchanged. `python/test_domain_tuple_bridge.py` + crosswalk tests: 11 passed (run from `python/`; crosswalk test import fixed to the `parent_atlas_ontology` form). Still open: call sites (b) `atlas_doc_domain_classification.py` and (c) `atlas_ast_chunk_helpers_v1.py`; no tuple persisted.
- [x] 10.6.11b (2026-12-12, FIXTURE_PROVEN, source only) Call sites (b) and (c) wired additively with a new optional field defaulting to None: `AstChunkDomainRoutingProposalV1.atlasdomCandidate` (`atlas_ast_chunk_helpers_v1.py`) and `DomainClassificationV1.atlasdomCandidate` (`atlas_doc_domain_classification.py`), filled only for `MAPPED_EXACT` labels; legacy `mappedOntologyClassCandidate` and all existing fields are unchanged. Tests run from `python/`: `test_atlas_ast_chunk_helpers_v1.py` and `test_domain_tuple_bridge.py` pass (23 passed with the doc file). `test_atlas_doc_domain_classification.py` has 5 failures raised inside its own fixture builder (`atlas_external_docs.py:711`, `DOC_COORDINATE_CONTENT_HASH_MISMATCH`) before the new code runs, so they are not caused by this change; the new doc-side field therefore has NO passing test yet (NOT_PROVEN) and needs that fixture fixed first. Checksum impact: not measured; no persisted tuple or receipt was regenerated. 10.6.11 can be checked once the doc-side test exists.
- [x] 10.6.11c (2026-12-12, FIXTURE_PROVEN) Doc-side field now has a passing test that does not need the broken fixture builder: `test_atlasdom_candidate_only_for_exact_mapped_labels` (gpu, testing map; training and alias `cuda` give None) and a direct `DomainClassificationV1(... atlasdomCandidate=...)` serialisation check. Working tree verified intact after the stray `git stash`/`pop` (no new stash entry, no conflicts, modified and untracked files present). The 5 older failures in that test file are still open and unrelated (`DOC_COORDINATE_CONTENT_HASH_MISMATCH` in the fixture builder). 10.6.11 checked on that basis; persisted-checksum impact still unmeasured.
- [x] 10.6.11d (2026-12-12, FIXTURE_PROVEN) Fixed the pre-existing failure behind 5 tests in `python/test_atlas_doc_domain_classification.py`: the fixture passed a fake `content_hash="a"*64`, and `chunk_document` (`atlas_external_docs.py:711`) correctly requires the coordinate hash to equal the hash of the normalized text. The fixture now computes it (`_doc_hash`); production code unchanged. File: 17 passed, including the doc-side `atlasdomCandidate` test.
- [ ] 10.6.5 Open check: a bounded `POST :8095/ontology/oaklib/search` earlier returned a proposal with no external IDs (2026-12-01 observation). Probed read-only 2026-12-12: the sidecar's `ontologyRevision` `sha256:8e651ef5...cb14c` equals the SHA-256 of `atlas-domain-and-language-terms-v1.obo` (`ATLAS_OAKLIB_ONTOLOGY_FILE`), so it loads that file only; the other two OBO files are mounted but not read. `POST /ontology/oaklib/candidates` for `ATLASLANG:ndjson` returns label `NDJSON / JSON Lines` (lookup by ID works). `POST /ontology/oaklib/search` returns empty `externalIds` for `NDJSON` and `PostgreSQL` (labels that exist in that file; the terms `Valkey` and `pgvector` live in the unloaded codebase-semantic file, so empty is expected for them). Open: why label search finds nothing for terms that are loaded (search config or matching mode of the oaklib adapter); not yet investigated. Also: the 78-tuple driver output includes the codebase-semantic file, which the live sidecar does not serve.
- [x] 10.6.5a (2026-12-12) Root cause of empty `/ontology/oaklib/search`: `search_oaklib_label_candidates_v1` built `SearchConfiguration(limit=...)` without `is_partial=True`, so oaklib 0.7.4 matched the whole label exactly. Probe in `miniforge-nlp-sidecar` (read-only, one scratch script copied to the container `/tmp`): `NDJSON` returned `[]`, `NDJSON / JSON Lines` returned `ATLASLANG:ndjson`, `is_partial=True` with `NDJSON` returned `ATLASLANG:ndjson`; same on Pronto and SimpleOBO. Fixed in `oaklib_external_adapter.py` (adds `is_partial=True`) and `python/test_oaklib_candidate_route_v1.py` asserts it; 29 tests pass and `oaklib_external_adapter_check.py` exits 0. PostgreSQL/Valkey/pgvector still return nothing because they are only in the codebase-semantic file, which the sidecar does not load (still open under 10.6.5). The running sidecar process has not reloaded the fix: python is mounted read-only, so a human restart of `miniforge-nlp-sidecar` is needed before a live re-probe. DRY_RUN_PROVEN, no data writes.
- [ ] 10.6.6 Classifier probe, read-only (2026-12-12): `POST :8095/classify` (3 sample chunks, `sourceRef` `probe:readonly-classify`, `sourceRevision` `probe-unqualified`, nothing written). The live proposal comes from the keyword rule set `atlas-external-doc-domain-rules-v1`, not a trained model: a SQL `CREATE INDEX ... hnsw` chunk -> `retrieval` (plausible); a SvelteKit login-redirect chunk -> `documentation` (wrong); a CUDA `__global__` kernel chunk -> `documentation` (wrong). The wrong label was refused by ontology admission as `BELOW_CONFIDENCE` (0.25, `classId` null), so the admission guard worked. Three samples is a smoke probe, not an accuracy measurement.
- [ ] 10.6.7 Trained classifier is not served through `:8095` (root cause found): `modelChallenger` reports `/models/domain-classifier/checkpoint.joblib` `available:true`, `loaded:false`, `SHADOW_ONLY` (loading is deliberately deferred to the offline trainer). The `run_model_challenger` path returns `UNAVAILABLE` with `EG2_ONNX_EMBED_FAILED:Eg2OnnxError`. Reproduced inside `miniforge-nlp-sidecar`: `Eg2OnnxClientV1.embed` raises `EG2_INPUT_CHECKSUM_READBACK_MISMATCH` (expected a SHA-256, got `None`). The client requires the worker to echo `input_sha256`; the CPU worker on `:8094` does not (already recorded in CLAUDE.md: only the RTX `:18094` worker returns `input_sha256`/`token_counts`). `:8094` `/health` is healthy and reachable from the container (`host.docker.internal`), so this is a contract mismatch, not a network fault. Also: the container lacks `/workspace/models/embeddinggemma2/onnx-q8` (tokenizer falls back to simple chunking), and `/models/domain-classifier/` holds `checkpoint.joblib`, `eg2-onnx-checkpoint.joblib`, `eg2-obo-mlp-768d.onnx`, `eg2-onnx-mlp-512.onnx/.pt`. Decide: have the adapter accept a caller-computed checksum for the CPU lane, or leave the challenger down until the RTX worker has a GPU lease. No retraining: the reviewed-label floor (200 rows, 30 per class) is unmet.
- [x] 10.6.8 Checked (2026-12-12, repo code only: `python/parent_atlas_ontology/domain_mapping.py` run against the `-r3` register, no service call): classifier `classId` values are a different namespace and vocabulary from the OBO ids. They are `atlas:<Name>Domain` (14 labels: retrieval, database, code, graph, model, workflow, documentation, gpu, training, model_runtime, cache, protocol, testing, api), not `ATLASDOM:*`. At confidence 1.0 only 7 of the 17 `ATLASDOM:*` ids map to a class: api, cache, database, gpu, graph, retrieval, test (via the `testing` alias). Not mapped: auth, compiler, devops, error-handling, frontend, machine-learning and the 4 child ids (database.postgresql, devops.env-config, devops.process-mgmt, frontend.sveltekit). Mapping labels with no `ATLASDOM:*` counterpart: code, documentation, model, model_runtime, protocol, training, workflow. Consequence: a classifier admission cannot attach an `ATLASDOM:*` id to a tuple today; a reviewed crosswalk between the two vocabularies is needed first (exact matches only, no fuzzy mapping). Changing `_DEFAULT_MAPPINGS` changes `mapping_revision()`, so that is a versioned change, not an edit. Decision needed: which vocabulary is canonical for domain classes.
- [x] 10.6.9 Read-only comparison (2026-12-12), live `atlas_domain_ontology` (17 rows) against the driver's 17 `ATLASDOM:*` register entries (receipt `-r3`): the id sets are identical (the OBO id is `ATLASDOM:` plus the table's `group_id`; 0 only in either side), and all 17 labels are equal to the table's `group_label` once the taxonomy file wins. That confirms the 10.6.2 choice matches what PostgreSQL already holds. `atlas_domain_ontology` also carries the hierarchy (`parent_group_id`, `taxonomy_level`: 13 roots, 4 children: database.postgresql, devops.env-config, devops.process-mgmt, frontend.sveltekit), which is why the `is_a` edges in the OBO files are not new facts. Not checked: that the classifier's `classId` values (10.6.8) use the same ids.
- [x] 10.6.10 (2026-12-13) Enhanced the proposal receipt with `duplicateResolutionAudit`: 17 per-ID entries explicitly bind taxonomy canonical label/source, alternate label/source, `RELATED` synonym scope, both OBO source SHA-256 values, and the combined ontology revision. Each entry and the whole audit projection has its own SHA-256. The audit fails closed if the taxonomy label is not canonical or an alternate label is missing from related synonyms. The prior receipt independently verified 17/17; fresh receipt `.tmp/atlas/obo-register-tuple-audit-20261213.json` reports `VERIFIED`, 17/17, 78 tuple proposals, 0 tuple errors, 0 alias collisions, `PROPOSAL_ONLY`, `writesPerformed:false`; ontology revision `sha256:26acbde0014d620ad985bfe254734564ed679b865001406a98c2671769c8557f`, audit projection `sha256:509fc8eca1e7856abc68c09b7fe96c3105384f83312c32c4dac799ca27a9c7e7`. Focused tests: 11 passed. No OBO source files or canonical database rows changed. This is source/receipt proof only; it does not update the running `:8095` sidecar or promote ontology terms.
