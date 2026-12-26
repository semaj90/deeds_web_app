# Tasks: parent-atlas-code-intel-e2e

All five gates below are **NOT_PROVEN** — none has been started. Each requires its own read-first
audit (grep for existing owners per this repo's Duplication Prevention rule) before any code is
written. Do not implement out of order; each depends on the one before it per the brief's own
dependency chain (source → symbol → AST/LSP → graph → retrieval → ContextManifest → MCP).

- [ ] **SOURCE-SYMBOL-AUTHORITY-01** — Close current-source → symbol-version ownership. Foundation
      gate; every other gate below depends on this resolving cleanly. Before implementing: audit
      `atlas_source_refs`, `atlas_symbol_versions`, and whatever currently claims "current source
      revision" authority — this repo's own workboard already flags this join as incomplete.

      **Audit portion DONE (2026-09-27), consolidation/repair portion still open — gate stays
      unchecked.** Ran two existing, real, read-only audit scripts live
      (`scripts/atlas/audit-symbol-producer-ownership-v1.mjs`,
      `scripts/atlas/audit-symbol-revision-producer-census-v1.mts` — both already existed in this
      repo before this session, neither was written for this pass) and verified their output
      against a fresh direct Postgres query (no drift found). Full, hard-evidenced picture:

      - **The canonical writer contract is real and sound**: `packages/parent-atlas/src/core/
        symbol-registry-repository.ts`'s `promoteNomination()` requires explicit `allow_create`,
        derives `stableSymbolId`/`symbolVersionId` deterministically from
        `(language, kind, symbol_key)` / `(stableSymbolId, source_revision, upstream_node_id,
        declaration_hash)`, and writes `source_ref`/`source_revision`/`workspace_revision`
        straight from the caller's nomination object — no `latest`/`HEAD`/path-only/fuzzy
        fallback found in the file.
      - **One legitimate caller reaches it**: `scripts/atlas/symbol-reconciliation-writer-v1.mts`
        imports it via the compiled `packages/parent-atlas/dist/core/symbol-registry-repository.js`
        output — this is the intended call path, not a rival writer. This caller's rows (194,
        `producer_revision = symbol-reconciliation-writer-v1`) are 100% sha256-qualified on both
        `source_revision` and `workspace_revision`.
      - **3 legacy scripts still bypass the canonical owner with direct SQL** and remain
        runnable: `scripts/atlas/promote-ast-symbols-to-registry.mjs` (writes
        `atlas_symbol_registry` rows with the literal placeholder `workspace:0`, no validation, no
        fabrication of its own — it passes through unqualified upstream input verbatim);
        `scripts/atlas/materialize-ast-symbol-versions.mjs` (writes `atlas_symbol_versions`; when
        fed today's qualified nominations input it produces good sha256-qualified rows — 208 of
        them — but it ALSO previously wrote 77 rows still carrying `workspace:0` from an older,
        now-defunct input artifact, and has no mechanism to repair those after the fact);
        `scripts/atlas/apply-current-tree-bound-symbol-registry-canary-v1.mjs` (wrote 90
        `atlas_symbol_registry` rows keyed on a Git **commit** oid — confirmed via
        `git cat-file -t <oid>` → `commit` — a repo-level revision, not a per-file content
        revision, and not convertible to a real sha256 content revision after the fact).
      - **Current live totals** (re-verified directly against Postgres 2026-09-27, matches the
        2026-09-22 repair receipt `docs/reports/symbol-revision-repair-apply-v1.json` exactly, no
        drift): `atlas_symbol_versions` — 479 total, 402 qualified (84%), 77 still `workspace:0`
        placeholder (left unrepaired on purpose — no valid re-derivable source existed for them),
        **0 rows have `upstream_file_id` populated** (100% null, even after the 2026-09-22 repair
        — this column is a second, separate, still-fully-open gap). `atlas_symbol_registry` —
        10,504 total, only 194 qualified (1.8%), 10,220 carry the `workspace:0` placeholder
        (10,170 `active` + 50 `retired`), 90 carry a Git commit oid — **registry repair has not
        been attempted at all** (the 2026-09-22 repair only touched `atlas_symbol_versions`,
        explicitly confirmed unchanged via its own `registryFence` before/after checksum match).
      - **A separate real identity-granularity mismatch, found independently this session**:
        `atlas_source_refs.source_ref_key` uses path+fragment-anchored keys (e.g.
        `src/lib/server/db/schema-postgres.ts#case_note_evidence_refs`, 46,945 rows, richly
        populated), while `atlas_symbol_versions.source_ref` uses bare filenames with no fragment
        (e.g. `ACE-BITFROST-WORKER-INTEGRATION.md`) — only 60/69 (87%) of `atlas_symbol_versions`'
        distinct `source_ref` values even string-match an `atlas_source_refs.source_ref_key` at
        all. These two tables use genuinely different key granularities for "source ref," not
        just different formatting of the same concept — a real, separate join gap beyond the
        revision-qualification problem above.
      - **Fixed a real bug found while auditing, not by design**: the existing regression guard
        `sveltekit-frontend/src/lib/server/atlas/indexing/symbol-canonical-writer-owner-v1.spec.ts`
        was itself broken 3 ways (search scope missing repo-root `scripts/atlas/` — the exact
        directory the bypass writers live in; its "one writer" regex missed schema-qualified
        `INSERT INTO public.atlas_symbol_registry`; its `.spec.ts`-only exclusion let a
        `.test.mjs` fixture's own string-literal search target get misclassified as a second
        writer). This is the same too-narrow-search-scope failure mode already documented
        elsewhere in root `CLAUDE.md` (`LIBTORCH-DEPENDENCY-CENSUS-01`'s correction) recurring in
        a different guard. Fixed all 3 bugs and updated the test's assertion from a false
        "exactly one writer" to an accurate "canonical owner + the 7 known legacy/direct-SQL
        files" census (naming all 7, including 3 repair-tooling scripts that also match the
        SQL-writer regex but don't fabricate placeholder data themselves). Verified:
        `npx vitest run src/lib/server/atlas/indexing/symbol-canonical-writer-owner-v1.spec.ts` —
        **3/3 pass** (was 2/3 failing before the fix).

      **What remains open, why the gate stays unchecked**: (1) registry repair — 10,310
      unqualified/legacy `atlas_symbol_registry` rows (98%) need a real repair path, none exists
      yet; (2) the 77 unrepairable `atlas_symbol_versions` placeholder rows need a decision
      (re-derive from current source, or explicitly quarantine); (3) `upstream_file_id` is 100%
      null across all 479 `atlas_symbol_versions` rows — no backfill exists; (4) the 3 legacy
      bypass writers are still runnable and could add more unqualified rows on their next
      invocation — no retirement/deprecation has happened; (5) the `atlas_source_refs` vs.
      `atlas_symbol_versions` source-ref key-granularity mismatch (path+fragment vs. bare
      filename) has no resolution plan yet. No writes were made to any of these tables this
      session — only the test file was edited (test-only, zero runtime/data impact).

      **Historical status correction (2026-09-28):** the preceding “What remains open” list is
      the state at the time of that original audit, not the current state. The registry revision
      repair and all 77 symbol-version placeholder repairs were subsequently applied and
      independently verified; see `SYMBOL-VERSION-QUARANTINE-01` below. The remaining blockers
      are the separately gated stable-file identity population/binding and source-ref grain
      convergence. Do not treat the old “unstarted” wording above as current status.

      **Frozen audit-vs-consolidation split** (per an operator-reviewed correction that clarified
      the reconciliation writer is a legitimate caller through the canonical owner, not a rival
      authority):
      ```
      AUDIT          canonical owner identified DONE / legitimate caller identified DONE /
                     bypass writers identified DONE / live contamination quantified DONE /
                     regression guard corrected DONE / strict OpenSpec validation PASS
      CONSOLIDATION  retire bypass writers DONE (see LEGACY-SYMBOL-WRITER-RETIREMENT-01 below) /
                     repair registry rows OPEN / decide 77 irrecoverable version rows OPEN /
                     populate upstream_file_id OPEN / reconcile source_ref granularity OPEN
      GATE STATUS    remains OPEN
      ```

      **`LEGACY-SYMBOL-WRITER-RETIREMENT-01` — DONE (2026-09-27), reversible, non-destructive.**
      Checked reachability first (npm scripts + cross-script callers) before touching anything:
      `materialize-ast-symbol-versions.mjs` is wired into `sveltekit-frontend/package.json`
      (`atlas:features:ast-symbol-versions:apply`) — real, documented reachability;
      `promote-ast-symbols-to-registry.mjs` has no npm-script or cross-script caller (ad-hoc
      invocation only); `apply-current-tree-bound-symbol-registry-canary-v1.mjs` was found
      already self-gated (`ATLAS_AUTHORIZE_SYMBOL_REGISTRY_CANARY=1` required, accepts only a
      fixed 5-row reviewed canary input) — left unchanged, no redundant guard added. Added a
      fail-closed guard to the other two (matching the canonical owner's own
      `SYMBOL_PROMOTION_REQUIRES_EXPLICIT_ALLOW_CREATE` pattern): `--apply` now throws/exits 1
      unless `ALLOW_LEGACY_SYMBOL_VERSION_BYPASS_WRITE=1` /
      `ALLOW_LEGACY_SYMBOL_REGISTRY_BYPASS_WRITE=1` is explicitly set, with a message naming the
      finding and pointing to the canonical owner + its intended caller. Not a deletion or
      archive — fully reversible, dry-run/read-only behavior on both scripts is completely
      unaffected (verified live: both scripts' no-`--apply` output unchanged). Verified live:
      `--apply` without the override now fails closed with the intended message on both scripts;
      the `SYMBOL-WRITER-OWNER-01` guard test still passes 3/3 unchanged (the guard matches on
      static SQL text, not on whether the script can execute, so this was expected). No repair,
      no registry changes, no data touched — this closes only the "no NEW contamination" half of
      consolidation, not the "existing contamination" half.

      **`SYMBOL-REGISTRY-REPAIR-PLAN-01` — classification DONE (2026-09-27), read-only, zero
      writes. Repair itself NOT applied — this is the plan, not the fix.** Classified all 10,310
      unqualified `atlas_symbol_registry` rows (10,220 `workspace:0` + 90 Git-commit-oid) using
      direct, ground-truth checks rather than a proxy join — this mattered: a first attempt
      joined against `atlas_source_refs.relative_path` and found 469+90=559 rows "unmatched,"
      which would have been a real, wrong overclaim of irrecoverability. Two real reasons the
      proxy join was misleading, found and corrected before recording anything:
      1. **Case-sensitivity bug**: `atlas_source_refs.relative_path` is lowercased
         (`evidencecustodymachine.ts`) while `atlas_symbol_registry.created_from_source_ref`
         preserves real case (`evidenceCustodyMachine.ts`) — exact-string join silently drops
         every mixed-case filename. A case-insensitive join recovered all 10,220 `workspace:0`
         rows immediately (1,179 distinct files, all present in `atlas_source_refs` once case is
         ignored).
      2. **A `content_hash`-ambiguity check on the remaining rows was itself methodologically
         wrong on the first pass** and was caught before being recorded: grouping
         `atlas_source_refs` by `lower(relative_path)` found 3,315 files with multiple distinct
         `content_hash` values, which looked like a real repair-blocking ambiguity — but
         `atlas_source_refs` is fragment-scoped (one row per symbol/fragment within a file, per
         its own `source_ref_key` format), so `content_hash` is very likely per-fragment, not
         per-file. Verified directly: restricting to `symbol_kind = 'file'` (the genuine
         whole-file rows) dropped the ambiguous-file count from 3,315 to **1** out of 844. Also
         found none of the 1,185 actual repair-target files even have a `symbol_kind='file'` row
         at all — meaning `atlas_source_refs` cannot supply a trustworthy whole-file hash for any
         of these targets regardless, so the correct repair mechanism is to **sha256 the file's
         current on-disk bytes directly**, never copy an existing `atlas_source_refs` fragment
         hash.
      Final result, verified via direct filesystem + git history checks (ground truth, not a
      database proxy): **1,180 of 1,185 distinct target files exist on disk at their exact
      recorded path right now.** The remaining 5 were traced through git history (`git log -1
      --diff-filter=D`) to a single bulk-restructure commit (`d06bc93f08`, "Session 56... archive
      dead code") that moved `src/lib/services/*` → `src/lib/server/services/*` — all 5 confirmed
      to have a live equivalent at the `server/`-prefixed path. **Bottom line: 0 rows are
      genuinely irrecoverable.** All 10,310 rows are re-derivable — 10,220 directly at their
      recorded (case-corrected) path, 90 directly at their recorded path, and the ~5-file subset
      needing a one-time path-rename correction before hashing. No `quarantine`/`retire`/
      `irrecoverable` bucket has any members. This does **not** mean repair is trivial or done —
      it means the repair script (not built in this pass) has a clean, unambiguous source of
      truth (current file bytes) to hash for every row, with no invented/inferred/latest-commit
      revision needed anywhere. **Nothing was written to any table** — every check above was a
      `SELECT`, a filesystem `stat`, or a read-only `git log`.

      **`SYMBOL-REGISTRY-REPAIR-APPLY-01` — DONE (2026-09-27), applied and independently
      verified.** Built two real, auditable scripts matching this repo's existing
      preview→checksum-locked-manifest→transactional-apply rigor
      (`apply-symbol-revision-repair-v1.mjs`'s pattern from the 2026-09-22 version repair):
      - `scripts/atlas/preview-symbol-registry-revision-repair-v1.mjs` — read-only. Resolves
        every target row's current file (applying the 5 known renames), hashes each of the 1,185
        distinct files' exact current bytes **in parallel across a bounded `worker_threads` pool**
        (`scripts/atlas/lib/hash-file-worker.mjs`, one worker per CPU core — ran with 16 workers
        live), and writes a checksummed manifest
        (`docs/reports/symbol-registry-revision-repair-manifest-v1.json`). Refuses to proceed if
        any target file can't be resolved (none could not be resolved — matches the plan's
        finding of 0 irrecoverable rows).
      - `scripts/atlas/apply-symbol-registry-revision-repair-v1.mjs` — requires an exact apply
        token as argv, re-verifies the manifest checksum, **re-hashes every target file's current
        bytes again at apply time** (defends against drift between preview and apply), then
        applies in bounded batches (250 rows/transaction here) — each batch locks its rows
        `FOR UPDATE`, revalidates the exact precondition (`stable_symbol_id` + old revision) per
        row, updates by primary key (`atlas_symbol_registry_pkey` — always indexed, no table scan
        needed for the WHERE clause), and rolls back the whole batch on any anomaly. Fences the
        total registry row count before/after (must be unchanged — this is a revision repair,
        never a row insert/delete).
      - **Live result**: `status: "REPAIR_APPLIED"`, `updatedRows: 10310/10310`,
        `registryFence: {before: 10504, after: 10504}` (unchanged, as required). **Independently
        re-verified directly against Postgres (not just the script's own self-report)**:
        `atlas_symbol_registry` now has **10,504/10,504 (100%) rows with a real
        sha256-qualified `created_from_source_revision`** — up from 194/10,504 (1.8%) before this
        session. Receipt: `docs/reports/symbol-registry-revision-repair-apply-v1.json`.
      - This closes the registry-repair half of consolidation cleanly. The revision now stored
        for each row is the literal sha256 of that file's current on-disk bytes — not copied from
        any `atlas_source_refs` fragment hash, not inferred, not a repo commit oid.

      **Still open, unstarted**: `SYMBOL-VERSION-QUARANTINE-01` (decide fate of the 77
      `workspace:0` version rows in `atlas_symbol_versions`, same never-synthesize rule — not yet
      classified the way the registry rows just were, though the same direct-file-hash technique
      built above should generalize directly); `UPSTREAM-FILE-ID-BINDING-01` (populate only where
      exact source ownership is proven); `SOURCE-REF-KEY-CONVERGENCE-01` (resolve the
      path+fragment vs. bare-filename mismatch — likely needs an adapter distinguishing file
      identity / sub-file span / symbol identity as three separate concerns, not forcing one
      column's shape onto the other). `SOURCE-SYMBOL-AUTHORITY-01` itself closes only after all of
      the above prove exact
      ownership, per this file's own dependency order.

**Live checkpoint 2026-12-16:** `SOURCE-SYMBOL-AUTHORITY-01` remains unchecked. Read-only symbol audit reports `SYMBOL_IDENTITY_BLOCKED`: 22 tree nodes are shared across stable symbols and 32,897 versions lack stable-file membership. The sealed workspace authority is `5fbcf543…`; the current candidate is `ff0108cf…` with 215 snapshot byte mismatches. The bounded AST runner therefore blocks on `ADMITTED_SNAPSHOT_SELECTION_CONTRACT_MISMATCH`. The live replay receipt is `.tmp/review/colab-v3-real-graph-artifacts-20261216/searchruntime_live_replay_v3.json`: `BLOCKED`, `authorizedRequestExecuted=false`, no candidate/context readback, no writes.

- [ ] **AST-LIVE-JOIN-01** — Produce one real, current ast-grep/Tree-sitter observation that
      resolves against the admitted same-revision AST snapshot. Depends on
      SOURCE-SYMBOL-AUTHORITY-01. Before implementing: check whether a live AST observation path
      already exists and where it currently fails to join (this repo has prior findings on exactly
      this gap — search `AST-AUTH-01`, `AST-LIVE-JOIN` style task IDs across other changes first).

- [ ] **CLANG-SEMANTIC-CHALLENGER-01** — Add libclang/clangd evidence for a small, bounded C/C++
      canary set. Do NOT persist anything initially — challenger/comparison only, per
      `DEPENDENCY-CAPABILITY-GUARD-01` (root CLAUDE.md): no new dependency without a proven
      capability gap. Compare Tree-sitter vs. Clang for definition/reference/type resolution on the
      canary set only. Clang is a semantic-evidence lane, never a second canonical identity
      authority (parser/LSP observation ≠ canonical identity, per the Parent Atlas Frozen Identity
      Contract). Depends on AST-LIVE-JOIN-01 existing as a comparison baseline.

- [ ] **CODE-IMPACT-01** — For one bounded symbol, return: definition, references, callers, <!-- wfu: depends=SOURCE-SYMBOL-AUTHORITY-01,AST-LIVE-JOIN-01 -->
      callees, imports/includes, semantic neighbors — each with exact evidence refs (source_ref +
      source_revision + byte_start/byte_end, not inferred). Depends on SOURCE-SYMBOL-AUTHORITY-01
      and AST-LIVE-JOIN-01. Before implementing: check `parent-atlas-graph-retrieval-proof` and
      `parent-atlas-unified-symbol-ranking` (already closed) for reusable pieces — do not rebuild a
      call/reference graph traversal that already exists.

- [ ] **MCP-CODE-INTEL-01** — Expose `CODE-IMPACT-01`'s result through one existing MCP tool owner <!-- wfu: depends=CODE-IMPACT-01 -->
      (do not add a new MCP server — this repo already has 108+ registered TRACE MCP tools; extend
      one, per this file's own Duplication Prevention rule #5: "new agent-facing capabilities
      register in ACP, not just HTTP"). Depends on CODE-IMPACT-01.

## External code-intelligence challenger evaluation

These are optional comparison candidates, not a deployment bundle. The current
authorities remain Graphify/8095 for structural observations, PostgreSQL for
canonical identity and lineage, SearchRuntime for lane fusion, ACE for
ContextManifest admission, existing TRACE/`atlas-tools` for MCP ownership, and
BitFrost for admitted cache residency. Candidate output is diagnostic until it
resolves to those owners. Do not count vendor benchmarks as Parent Atlas proof.

- [ ] **CODE-TOOL-EVAL-01** — Freeze the candidate inventory and identify each
      project by exact upstream repository/package and pinned commit/version:
      TrailHQ Graft (`trailhq/Graft`, `@nanonets/graft`) for structural
      working-tree context; GraftMap (`amaar-mc/graft`, `graftmap`) for
      file-dependency PageRank/PPR; Understand Anything with canonical upstream
      and evaluated fork recorded separately (`jaccas/understand-anything` is
      currently reported as a fork of `Egonex-AI/Understand-Anything`; reconcile
      historical `razor-ai/understand-anything` and `Lum1104/Understand-Anything`
      references to exact ancestry/commit before treating them as identical),
      SocratiCode
      (`giancarloerra/SocratiCode`), and CodeGraph (`andysom25/codegraph`).
      Record license, telemetry/network behavior, model/API calls, generated
      paths, supported languages, Windows/WSL2 behavior, MCP transport, and
      whether indexing starts automatically. For Understand Anything, record
      the exact upstream revision and separately inventory advertised commands,
      OpenCode skill files, and skills actually discoverable in the installed
      OpenCode runtime (including `understand domain` and `understand knowledge`
      when present); do not infer runtime wiring from README capability claims.
      Explicitly distinguish both Graft repositories and their different
      capabilities; do not attribute GraftMap's PageRank to TrailHQ Graft.
- [ ] **CODE-TOOL-EVAL-02** — Install only candidates selected for evaluation
      into a disposable worktree/container with no production credentials or
      service endpoints. Start with deterministic structural-only modes; no
      LLM/deep-summary calls, shared `.mcp.json`/OpenCode edits, production
      Graphify indexing, PostgreSQL/Qdrant/Neo4j/Valkey writes, or tracked
      generated indexes. Capture install/build outputs and verify the working
      tree is unchanged outside the isolated evaluation area.
- [ ] **CODE-TOOL-EVAL-03** — Compare each runnable candidate with the existing
      Graphify/8095 + Parent Atlas baseline on one frozen, revision-qualified
      query/impact fixture. Score source/symbol identity resolution, calls and
      dependency precision/recall, current-working-tree freshness, diff blast
      radius, exact source citations, latency, peak memory, tool calls, and
      tokenizer-measured input/output tokens. Keep candidate rank/scores
      challenger-only; no extra SearchRuntime/RRF vote.
- [ ] **CODE-TOOL-EVAL-03A** — Compare GraftMap personalized PageRank against
      the existing NetworkX CPU oracle and cuGraph executor using one frozen
      file-dependency graph. First align file-path node set, directed edge set
      and orientation, seed vector, alpha, dangling-node policy, tolerance, and
      iteration/convergence rule; otherwise report algorithm/graph mismatch,
      not parity. Measure top-K overlap, rank displacement/correlation, seed
      locality, dangling/disconnected behavior, latency, memory, and rendered
      token budget. GraftMap's file-level unweighted PPR is a challenger only;
      reject fallback-to-uniform when requested seed paths fail identity
      resolution. The dense `pageRankGPU` N-API path is not an equivalent PPR
      baseline until its dangling redistribution, convergence, and revision-bound
      receipt behavior are tested; do not call it RTX/cuGraph parity.
      Diagnostic reproduced 2026-10-02 before the local correction via the
      TypeScript API: the two-node edge `0 -> 1` with node `1` dangling,
      damping `0.85`, and 20 iterations selected CPU and returned score sum
      `0.2137500`. The C++ LibTorch path, TypeScript CPU fallback, and worker
      CPU emulation now redistribute dangling mass; focused tests confirm unit
      mass and the all-dangling uniform case. The native build compiled through
      the PageRank source but linking was blocked because the output `.node`
      file was in use. Runtime selection still chose CPU for the test, so RTX
      execution and NetworkX/cuGraph parity remain unproven.
- [ ] **CODE-TOOL-EVAL-03B** — After `CODE-TOOL-EVAL-03A` produces a frozen
      parity/quality receipt, decide whether GraftMap merits a bounded adapter.
      If admitted for evaluation, map only exact resolved file paths onto the
      existing revision-qualified GraphOrdinalMap/CandidateOrdinal inputs,
      record GraftMap package/version and graph/seed/parameter checksums, then
      return its scores as challenger diagnostics for the existing exact
      promotion path. Do not add a new persistent graph, canonical PageRank
      owner, MCP server, SearchRuntime/RRF vote, or production dependency;
      leave GraftMap unintegrated if it provides no measured benefit over the
      existing NetworkX/cuGraph PPR executors.
- [ ] **CODE-TOOL-EVAL-04** — Evaluate Understand Anything's Karpathy-style
      knowledge-base mode against an existing small `.okf`/docs fixture. Require
      each proposed link/claim to retain exact source references and checksums;
      generated wiki/graph summaries remain documentation projections and
      `PROPOSAL_ONLY`, never `.okf`, OpenSpec, or document-governance authority.
      Capture the generated graph JSON checksum and isolated output location;
      compare node/edge referential integrity, exact source-span coverage,
      canonical node/edge bind rates, changed-revision staleness, domain/tour
      signal novelty, context-token lift, index-build tokens/latency, incremental
      update cost, and derived-state bytes against the frozen Graphify/Atlas
      baseline. Unresolved or changed-revision nodes remain diagnostic.
- [ ] **CODE-TOOL-EVAL-04A** — Verify Understand Anything's version-specific
      capability set in an isolated config. Compare, as separate inventories,
      (1) capabilities advertised by the pinned upstream README/release,
      (2) capabilities wired by the pinned OpenCode installation instructions,
      and (3) commands/skills actually discovered by the installed OpenCode
      runtime. Record exact names and versions for graph generation, dashboard,
      diff analysis, search, onboarding, domain analysis, and knowledge analysis;
      explicitly check whether `understand domain` and `understand knowledge`
      are discoverable rather than inferring that from README claims. Record the
      generated graph's format, default path, and whether the dashboard consumes
      that same artifact. Treat absent or version-mismatched features as
      unsupported, not implicitly wired. Distinguish OpenCode CLI use from
      GitHub Copilot Chat integration: launching OpenCode in a VS Code terminal
      does not require installing or exposing Copilot skills; evaluate Copilot
      discovery only as a separately selected client. Do not modify shared
      OpenCode, Copilot, or MCP config.
- [ ] **CODE-TOOL-EVAL-04B** — If the skill trial is useful, run one bounded
      OpenCode session with the Understand Anything skill as a diagnostic
      consumer and the already-registered Parent Atlas MCP tools as the sole
      canonical source/retrieval path. Resolve the actual TRACE/`atlas-tools`
      endpoint and verify handshake/health before use; never assume an example
      URL or add another MCP server. Exercise exact code search, symbol lookup,
      graph neighbors, source read, and ContextManifest build where those tools
      are actually registered. Record source-revision bindings and receipts;
      UA graph IDs, summaries, and links remain local challenger output and do
      not write PostgreSQL, Qdrant, Neo4j, or BitFrost.
- [ ] **CODE-TOOL-EVAL-05** — For the best single candidate only, prototype a
      read-only adapter behind the existing code-intelligence/TRACE or
      `atlas-tools` MCP owner. Handshake, health, bounded query, identity
      resolution, source-revision check, and receipt/readback are required.
      Do not add a second MCP server, graph database, vector owner, RRF owner,
      or ContextManifest compiler. Audit the existing SocratiCode entry in
      `.mcp.json` for path portability and actual handshake separately; config
      registration is not runtime proof.
- [ ] **CODE-TOOL-EVAL-06** — Resolve framework boundaries before any wiring:
      inspect the existing Mastra runtime/workflow owner and report live
      availability; Mastra may orchestrate bounded workflows but does not own
      HMM state/action policy. Reuse the existing HMM/policy owner for
      recommendations, the existing executor/capability authorization path
      for actions, and the existing outcome receipt owner for results. If the
      Mastra runtime is unavailable, keep the integration `NOT_PROVEN`
      rather than adding a parallel agent loop.
- [ ] **CODE-TOOL-EVAL-07** — Measure ACE/BitFrost token and cache effects only
      from admitted, revision/checksum-addressed ContextManifest artifacts.
      Compare cold retrieval with bounded push/pull context, report tokenizer,
      input/output tokens, cache hit/miss, latency, and answer/evidence parity.
      Do not write BitFrost entries or persist model hidden state during this
      evaluation; cache admission remains governed by the existing ACE/BitFrost
      owner.
- [ ] **CODE-TOOL-EVAL-08** — Publish a compact comparison receipt with pinned
      tool revisions, fixture/workspace checksum, commands, metrics, license and
      data-handling findings, generated-file audit, MCP health/handshake status,
      and a decision of `REJECT`, `CHALLENGER_ONLY`, or
      `READY_FOR_SEPARATE_ADMISSION_REVIEW`. No task, source identity, evidence
      state, or production projection is promoted by this receipt.

## Exit condition

Once all five gates above pass with live evidence (not fixture-only), Parent Atlas has one MCP
operation directly comparable to SocratiCode's core value proposition
("what calls this function and what breaks if I change it"), fully revision-qualified. That is the
`PA-CODE-INTEL-E2E-01` user story from the proposal.

## Explicitly out of scope for this change

- Installing candidates into the application/runtime environment, enabling
  production indexing, or adding dependencies/configuration outside the
  bounded, disposable evaluation in `CODE-TOOL-EVAL-02`.
- Deploying all challenger tools together or promoting any candidate as a
  canonical graph, symbol, identity, vector, fusion, evidence, or cache owner.
- Installing Clang toolchains beyond the bounded canary in
  `CLANG-SEMANTIC-CHALLENGER-01`.
- The `pageRankGPU` graph-construction decision for `gemma4-semantic-embedding-cache.mts` (separate,
  smaller, already-flagged-to-operator decision from the same session — see proposal.md's Session
  state section).
- Reopening `parent-atlas-unified-symbol-ranking` (closed, has its own retrospective).

## Portfolio-wide readiness roadmap received, recorded not verified (2026-09-27)

An operator-pasted whole-Parent-Atlas readiness assessment (per-area 0-100% estimates + a P0-P10
priority sequence) argued the system is architecturally ~66-70% built but only ~45-50%
end-to-end-proven, because the gap is concentrated in **7 authority joins**, not missing
components. **Recorded for cross-reference, not independently verified — same discipline as the
SESSION-207 checklist in `parent-atlas-nlp-sidecar-feature-compiler/tasks.md`.**

**The 7 claimed root blockers** (most load-bearing first): (1) current-source authority
(`workspaceRevision -> sourceRef -> sourceRevision -> byte interval -> symbolVersionId/treeNodeId`
as one required chain — this repo's own `SOURCE-SYMBOL-AUTHORITY-01` above is exactly this);
(2) Graphify structural producer -> persisted-row proof (this repo's own `AST-LIVE-JOIN-01` above
is exactly this — the brief's proposed name `TREE-NODE-PERSISTENCE-LINEAGE-01` is a duplicate
gate name for the same thing, do not create it separately); (3) semantic representation binding
(already tracked as `SEMANTIC-REPRESENTATION-BINDING-01` in
`parent-atlas-repair-candidate-feature-matrix/tasks.md`, with real prior-art cross-reference to
`SummaryEmbeddingReceiptV1` already recorded there); (4) production feature-source owner /
per-ordinal lane-mask proof (already the explicit reason `ACE-FSO-02-NULLABILITY-AND-PRESENCE-01`
stays open in that same file, even after this session's own `CFM-PRESENCE-NULLABILITY-01` closed
its string-blankness half); (5) embedding runtime authority (`EMBED_RUNTIME_AVAILABLE` vs.
`TOKENIZER_REVISION_QUALIFIED` as two independent booleans, never conflated — already recorded in
`parent-atlas-repair-candidate-feature-matrix/tasks.md`'s `EMB-SERVICE-V2-DEPLOY-01`); (6) one
clean E2E spine (proposed `PA-E2E-SPINE-01` / `E2E-SPINE-PROOF-01` — this is exactly this change's
own `PA-CODE-INTEL-E2E-01` exit condition above, already the master gate); (7) runtime registry
convergence (proposed minimum vocabulary `{capabilityId, owner, runtime, revision, status,
evidenceRef, canonicalAuthority}` per registry — overlaps with the still-unverified
`FEATURE-REGISTRY-OWNER-CONVERGENCE-01` proposal recorded in
`parent-atlas-nlp-sidecar-feature-compiler/tasks.md`'s SESSION-207 note).

**Per-area readiness table** (claimed, unverified, engineering-judgment estimates only):

| Area | Claimed readiness | What's claimed missing |
|---|---|---|
| Canonical identity/revisions | 58% | current-source authority, exact producer->row lineage |
| AST/Tree-sitter/ast-grep | 82% | producer->persisted `tree_node_id` proof |
| LSP/language registry | 70% | exact revision binding, one owner |
| `semantic_768` | 48% | model/tokenizer/input/representation binding to current chunk |
| Qdrant projection | 58% | revision/uniqueness/content agreement insufficient |
| CandidateFeatureMatrix | 78% | production feature-source owner + per-ordinal lane-mask proof |
| Retrieval lanes/RRF | 82% | live lineage-qualified inputs, registry/router binding |
| Graphify/graph intelligence | 72% | current graph-revision provenance, producer-row proof |
| NetworkX/cuGraph parity | 82% | remaining shared-fixture parity, owner consolidation |
| cuVS/CAGRA | 80% | qualified-corpus promotion/eval, not capability |
| KMeans/SOM | 80% | promoted revision-qualified pipeline (algorithms already work) |
| Hypergraph/GraphRAG | 65% | one admitted current-revision graph/retrieval spine |
| ACE residency/LOD | 85% | live qualified inputs, production admission |
| BitFrost | 68% | production qualified warming/readback |
| ContextManifest/Prefill | 75% | one real lineage-clean E2E context build |
| Ornith 1.5 / :8090 | 85% runtime | evidence/model revision propagation through surrounding lanes |
| LangExtract :8095 | 60% | `/analyze/grounded` execution + current revision propagation |
| Embedding runtime :8081 | 35% currently | service unavailable + tokenizer-revision qualification |
| Agentic repair/tournament | 65% | current-evidence packet -> edits -> validation -> recommendation E2E |
| OpenSpec governance | 75% | many items exist as parts, lack closure receipts |
| Full product E2E proof | 45% | one revision through source->symbol->AST->graph->retrieval->ContextManifest->tool |

**P0-P10 proposed sequence** (claimed, unstarted except where cross-referenced above):
P0 `QDRANT-PAYLOAD-IDENTITY-CENSUS-01` / P1 `QDRANT-PAYLOAD-CANONICAL-CROSSWALK-01` — **a
concurrent agent session is actively running exactly this against
`parent-atlas-candidate-feature-execution-fabric` as of this same session (live 100-point sample
already reported: 99/100 Qdrant `chunk_id`s resolved a Postgres row, 94 unique chunk identities,
10 content-hash agreements, 0 with all three required revisions) — do not duplicate, check that
change's tasks.md for its result before starting P0/P1 independently.** P2
`REPRESENTATION-BINDING-OWNER-REUSE-01` / P3 `SEMANTIC-REPRESENTATION-BINDING-01` — tracked above.
P4 `TREE-NODE-PERSISTENCE-LINEAGE-01` — duplicate name for this change's own `AST-LIVE-JOIN-01`,
which itself depends on `SOURCE-SYMBOL-AUTHORITY-01` (still `[ ]` unstarted) per this file's own
dependency order — do not start P4 before that foundation gate. P5
`PRODUCTION-FEATURE-SOURCE-01` — overlaps `ACE-FSO-02-NULLABILITY-AND-PRESENCE-01`'s open half. P6
`LIVE-CANDIDATE-FEATURE-MATRIX-01` / P7 `CONTEXT-MANIFEST-E2E-01` / P8
`ORNITH-RECOMMENDATION-E2E-01` / P9 `AGENTIC-EDIT-TOURNAMENT-01` / P10 `E2E-SPINE-PROOF-01` — none
started, no existing cross-reference found for P6-P9 specifically.

**Per-technology triage** (claimed, unverified, recorded for completeness): NetworkX stays
CPU/reference oracle only; cuGraph/RAPIDS is GPU execution, not a second identity owner; PyTorch/
ATen is tensor-op execution only; cuVS exact/CAGRA/Qdrant-HNSW/TurboVec are **one semantic lane**,
never independent RRF votes; cuDF/cuML are batch/offline only, not critical-path; KMeans/SOM
algorithms already work, only provenance (input representation revision, cohort checksum,
params, seed, output revision) is missing before `cluster_id` can enter the feature matrix; UMAP/
4D-manifold/tricubic stays `EXPERIMENTAL_NONCANONICAL` (a prior PF14 correction already noted
Manhattan-radius + cubic-scalar-weighting is not true tricubic interpolation — do not let a
`--tricube` flag name imply math it doesn't perform); XGBoost and RL are explicitly **post-
lineage** optimization, not blockers, and must not be trained on unstable/contaminated
provenance; hypergraph-RAG should derive hyperedges from existing canonical IDs, never mint a
second identity system; file-editing for agentic repair needs a deterministic
`EditProposalV1 -> validator -> isolated worktree -> format/typecheck/tests -> diff -> receipt`
layer — the model recommends, it never directly mutates files; TensorRT-RTX/CUDA 13.4 stays an
isolated Windows-native challenger lane (matches this repo's own already-recorded policy in root
CLAUDE.md); cuTile/SIMT only after a built-in CUDA implementation is measured insufficient.

**Not done in this pass**: no row/claim above independently checked, no code changed, no gate
opened or closed on the strength of this roadmap alone, no live-data-touching work started (this
change's own `AST-LIVE-JOIN-01`/`SOURCE-SYMBOL-AUTHORITY-01` remain `[ ]`). The one concrete
action taken was cross-referencing this roadmap's proposed gate names against gates this repo
already has, to prevent duplicate gate creation — consistent with this file's own Duplication
Prevention discipline.

## SYMBOL-VERSION-QUARANTINE-01 — DONE (2026-09-27), applied, independently verified

No quarantine bucket needed: all 77 remaining `atlas_symbol_versions` placeholder rows (both
`source_revision` AND `workspace_revision` carried `workspace:0`) resolved to 9 real, currently
existing files. Built a small self-contained repair (`scripts/atlas/repair-symbol-version-workspace-placeholder-v1.mjs`,
same technique as `SYMBOL-REGISTRY-REPAIR-APPLY-01`: hash current on-disk bytes directly, no
worker pool needed at this size) — syntax-checked (`node --check`), dry-run verified all 9 files
resolved with zero missing before any write, then applied under the same rigor (exact apply
token, row-locked transaction, per-row precondition revalidation, primary-key update via
`symbol_version_id`, before/after row-count fence).

**Live result, independently re-verified against Postgres**: `status: "REPAIR_APPLIED"`,
`updatedRows: 77/77`, table row count unchanged (479→479). `atlas_symbol_versions` is now
**479/479 (100%) qualified on both `source_revision` and `workspace_revision`** — up from 402/479
(84%) at the start of this session. Receipt:
`docs/reports/symbol-version-workspace-placeholder-repair-apply-v1.json`.

**`SOURCE-SYMBOL-AUTHORITY-01` consolidation status now**: registry repair DONE, version repair
DONE, `upstream_file_id` backfill still OPEN (100% null, unaffected by this repair — a separate
column, separate task, `UPSTREAM-FILE-ID-BINDING-01`), `SOURCE-REF-KEY-CONVERGENCE-01` (path+fragment
vs. bare-filename mismatch) still OPEN. The gate itself stays unchecked until both close.

**Current-source symbol reconciliation follow-up (2026-10-08; read-only):** five current LangExtract
source packets have exact admitted workspace bindings and 118 Graphify symbols whose file source
revisions match those bindings. A direct crosswalk found zero existing `atlas_symbol_versions`
rows by either exact upstream symbol/node ID, and the existing canonical resolver returned 118
unresolved nominations with no active alias/key candidates. The reconciliation writer had also
substituted the workspace digest for each nomination's source revision; it now selects both
revisions from the exact workspace-source binding. A further fail-closed kind check excludes
unsupported Graphify kinds instead of coercing them to `function`: 86 of 118 rows qualify under
the canonical structural-kind vocabulary; 27 imports, 4 type aliases, and 1 export are excluded.
All 86 remain unresolved. Bounded no-apply receipt:
`.tmp/atlas/symbol-reconciliation-writer-lineage-dry-run-20261008-v5.json`; independent live
crosswalk receipt `.tmp/atlas/live-approved-langextract-symbol-version-crosswalk-20261008.json`.
This narrows, but does not close, the gate: stable-file/source-ref convergence remains open, and
canonical identity creation remains disabled pending review. No registry/version writes occurred.

**Dependency correction (2026-09-28; read-only cross-board trace):** `upstream_file_id` is a text
observation in the current Drizzle symbol-version schema, not yet a canonical stable-file ID. The
canonical stable-file population is a separate, frozen but unapplied S01-08K gate; its ledger
requires the exact operator token `apply S01-08K stable file population` before any writes. The
retrieval-lineage board then places the `atlas_symbol_versions.upstream_file_id` FK at S01-08M,
after S01-08K population and S01-08L lifecycle proof. Therefore `UPSTREAM-FILE-ID-BINDING-01`
must not fill values from paths, Graphify/Qdrant IDs, or the text currently in this column; it is
blocked on the canonical stable-file identity sequence and its explicit authorization. Keep
`SOURCE-REF-KEY-CONVERGENCE-01` separate: resolving file identity versus fragment/symbol locators
does not itself authorize or mint stable-file IDs.

- [x] Hardened the S01-09 pure identity audit so a non-empty `upstream_file_id` no longer proves a
  stable-file link. The audit now requires exact membership in `atlas_stable_file_identity`,
  reports membership as unverified when that evidence is absent, and the read-only DB adapter loads
  IDs only when the canonical table exists. Focused tests cover unverified, matching, and mismatched
  IDs (7/7 pass); targeted TypeScript checking and strict OpenSpec validation pass. GAN status:
  audit contract CREATED, WIRED to the read-only CLI, and unit-PROVEN; no live readback was run
  because the script updates its fixed report pointer. The source-authority gate remains open.

- [x] Added `--no-pointer` to `scripts/atlas/audit-symbol-identity-v1.mts` and ran a fresh
  repeatable-read, read-only identity audit without replacing `docs/reports/symbol-identity-v1.json`.
  Receipt: `docs/reports/symbol-identity-v1.e1ea9c686c0b.json`. Current readback: all 10,504
  registry revisions and all 479 version source/workspace revisions are SHA-256-qualified; all
  479 versions still lack `upstream_file_id`, so stable-file membership is blocked. The audit also
  reports 22 shared `upstream_node_id` values, no observed multi-revision symbols or move/rename
  aliases, and no proof that active symbol-key hashes are path-independent. This is a refreshed
  blocker receipt, not gate closure; no DB writes or fixed-pointer update occurred.

**Stable-file identity owner refresh (2026-10-27, read-only):** the fresh PostgreSQL readback
confirms the repository root row exists (1), but `atlas_stable_file_identity`,
`atlas_stable_file_revision_binding`, and `atlas_stable_file_alias` each have 0 rows; the admitted
`c636…` workspace still has 24,253 workspace-source bindings. No `atlas_packets` row matches the
exact `sveltekit-frontend/src/lib/server/atlas/domain-taxonomy.ts` source path or has a
`workspace_revision_key` matching the admitted revision. The 3,294 packet-alias rows do not supply
this missing stable-file identity. Receipt `.tmp/atlas/packet-identity-owner-live-readonly-20261027-v2.json`;
the transaction was `READ ONLY` and rolled back, with `writesPerformed:false`. This confirms the
S01-08K/S01-08L prerequisite remains open; it does not authorize the frozen population gate. The
packet admission rehearsal is not a pure read: source inspection shows its default executes
`INSERT`s before rollback and writes a report, so it was deliberately not invoked.

**Historical packet-apply reconciliation (2026-10-27, read-only):** the old apply receipt claims
7,259 inserts/readbacks committed for workspace `e24bb…`, but its exact manifest-derived packet
keys have 0 matches in the current `atlas_packets` table. A separate source-ref join found 6 paths
under different packet keys; all 6 have source revisions different from the manifest, and the
other 7,253 refs have no matching source row.
The table still has 16,151 rows tagged with that workspace key, so this is cohort-specific
receipt/current-state divergence, not proof that the entire revision cohort is absent. The current
producer target maps `127.0.0.1:5434/legal_ai_db` to `legal-ai-postgres`, but the old receipt has no
target metadata; its receipt and manifest were added together in repository commit
`88ae5c7d56c59d724962d5654eea7dcc775ace62`, which does not identify the database used. Whether its
run used this target or rows were subsequently removed is unknown.
Do not replay or repair from that receipt. Diagnostic receipt
`.tmp/atlas/admit-packets-apply-cohort-live-readback-20261027.json`; no writes occurred.

## Legal-AI analysis Playwright end-to-end lane (2026-10-16; PLANNING ONLY, nothing implemented, all items NOT_PROVEN)

Scope: UI-level verification of the same chain this change already gates (source -> symbol -> graph -> retrieval -> ContextManifest -> MCP), for the legal-AI analysis journey on SvelteKit `:5173`. No legal-specific e2e OpenSpec owner existed; `wire-agentic-workflows-e2e-test` is a REFERENCE_ONLY historical ledger and is not extended.

Verified starting facts (read-only, today):
- Playwright 1.55, one `chromium` project, specs under `sveltekit-frontend/tests` (38 in `tests/e2e`), `playwright.config.ts` targets the already-running `:5173` (no `webServer` block). Chromium launches with `--disable-gpu`, so WebGPU is never exercised.
- `global-setup`/`global-teardown` WRITE to the live database: they seed three `[PW-TEST]` cases through `/api/cases` and delete them afterward (post-run count of `[PW-TEST]` rows was 0).
- Evidence so far: `homepage-screenshot.spec.ts` 4/4 pass. A RAM/health-guarded route sweep covered the 12 routes that previously failed with `ERR_BLOCKED_BY_RESPONSE` for `admin-chat.worker.ts` (`/dashboard /cases /chat /active-cases /evidence /evidence-library /global-search /rag-search /analysis-center /persons-of-interest /reports /knowledge`): 0 blocked workers, 0 console errors, 0 page errors, 0 responses >= 400, server stayed healthy. Not yet loaded: `/code-intel`, `/cache-monitor`, `/couchdb-analytics`, `/error-brain`, `/recommendations` (the first, unguarded sweep reset the server at `/code-intel`).
- "NES LUT": NO definition found in the repo (the only text match was a false positive in a path). `neschrom97` card registry and the nes-arch memory bank exist; do not build against "NES LUT" until it is defined.
- `.okf` assets present: `docs/okf/` (`OaK2026`, `parent-atlas/`), `.okf/`, `sveltekit-frontend/.okf/`, `docs/okf-v1-source.okf`, `docs/contracts/*.okf.json`, `docs/deep-research-task-schema.okf.yaml`. Per AGENTS.md they must pass schema validation, semantic validation, canonical serialization and checksum before use; they are never executable authority.
- TRACE MCP read-only lookups available for the ACE context step: `context_build_ace_packet`, `trace_validate_ace_hit`, `atlas_compact_context`, `ace_compact_search`, `atlas_packet_dense_search`, `kb_hybrid_search`, `domain_classify`, `research_playbook_lookup_by_language`. The `ops.*` token gate is not authentication; the e2e must call read-only tools only.
- Dependency: `PARENT-ATLAS-LINEAGE-VERTICAL-SLICE-01` currently ends `REJECTED_AT_NATIVE_AST_SPAN`, so an answer with revision-qualified citations cannot be PROVEN today. The e2e must assert the typed rejection path as the expected current result, not a pass.

- [x] LEGAL-E2E-01 Define 3 golden legal-analysis journeys (case -> evidence upload -> analysis -> cited answer) over existing routes (`/cases`, `/evidence`, `/analysis-center`, evidence-analyze API) with synthetic fixtures only; no real client data.
  - GAN-validated 2026-12-25 (`CREATED + PROVEN`, zero DB writes): created `sveltekit-frontend/tests/e2e/helpers/legal-e2e-journeys-v1.ts` (3 synthetic journeys `J1`/`J2`/`J3`, `containsRealClientData: false`, isolated `*_synthetic` namespaces, explicit `TYPED_REJECTION_AT_NATIVE_AST_SPAN` / `DIAGNOSTIC_ONLY_CITED_ANSWER` expectations) + `legal-e2e-journeys-v1.test.ts` verifying every route file exists on disk. `npx --no-install tsx --test sveltekit-frontend/tests/e2e/helpers/legal-e2e-journeys-v1.test.ts` passed **1/1** (`28.18ms`).
- [x] LEGAL-E2E-02 Isolation: a dedicated test namespace, teardown verified by a zero-row count, and a recorded decision on running against a disposable database instead of the live one; forbid writes to canonical `atlas_*` tables from any spec.
  - GAN-validated 2026-12-25 (`CREATED + PROVEN`, zero DB writes): created `sveltekit-frontend/tests/e2e/helpers/legal-e2e-isolation-v1.ts` recording policy (`DISPOSABLE_DATABASE_OR_SYNTHETIC_NAMESPACE`, `liveDbRequiresExplicitOperatorApproval=true`), enforcing `^e2e_legal_[a-z0-9_]+_synthetic$`, forbidding writes to any `atlas_*` table (`assertNonCanonicalWriteTargetV1`, `assertSqlForbidsCanonicalAtlasWritesV1`), and asserting zero-row teardown (`verifyNamespaceTeardownZeroRowsV1`). Combined `tsx --test` across `legal-e2e-isolation-v1`, `legal-e2e-forensic-v1`, and `legal-e2e-journeys-v1` passed **3/3** (`521ms`).
- [x] LEGAL-E2E-03 Shared forensic helper: capture console, pageerror, request, response >= 400 and requestfailed per journey (CLAUDE.md UI-bug template), plus the RAM/health guard used in the sweep; one failing step is recorded as an explicit null with a reason.
  - GAN-validated 2026-12-25 (`CREATED + PROVEN`, zero DB writes): created `sveltekit-frontend/tests/e2e/helpers/legal-e2e-forensic-v1.ts` (`attachForensicCaptureV1`, `checkRamGuardV1`, `checkServerHealthGuardV1`, recording failed steps as `{ ok: false, value: null, reason }`) + `legal-e2e-forensic-v1.test.ts`. `npx --no-install tsx --test sveltekit-frontend/tests/e2e/helpers/legal-e2e-forensic-v1.test.ts` passed **1/1** (`3.84ms`).
- [x] LEGAL-E2E-04 Define "NES LUT" (what table, owner, schema, store) or drop the term; no implementation without a source definition.
  - GAN-validated 2026-12-25 (`PROVEN` source definition, zero DB writes): **Store/table**: PostgreSQL 18 `atlas_nes_lut_v1` (`canonical = false CHECK (canonical = false)`, derived routing metadata only, never packet identity or a retrieval vote). **Schema/DDL**: `sveltekit-frontend/drizzle/manual/20261018_atlas_nes_lut_v1.sql` (`PRIMARY KEY (lut_revision, domain_key)`, `UNIQUE (lut_revision, lut_byte)`, separating `lut_byte` dispatch index from `nes_hex` palette byte, `match_method IN ('NORMALIZED_EXACT','UNRESOLVED')`). **Palette-values owner**: `scripts/atlas/lib/domain-taxonomy-nes-lut-batch-gemm-v1.mjs` (`NES_LUT_DOMAIN_PALETTE`, 10 domains `0..9`). **Runtime companions**: `sveltekit-frontend/src/lib/atlas/chr-glyph-atlas-v1.ts` (16B 2bpp CHR tile + 8B `NESCHROM97` descriptor) and `python/atlas_compute/nes_lut_palette.py`.
- [x] LEGAL-E2E-05 `.okf` contract for the ACE JSON context/prompt envelope: choose the schema file(s), add valid and negative fixtures (missing `sourceRef`, `ConceptID` or `ConfidenceScore`; hidden-thought or KV-cache fields), and verify checksum stability.
  - GAN-validated 2026-12-25 (`CREATED + PROVEN`, zero DB writes): created `.okf/schemas/ace-context-envelope-v1.schema.json` (Draft 2020-12, `additionalProperties: false`, required `sourceRef`/`ConceptID`/`ConfidenceScore`/`ContextBlob`/`checksum`/`canonicalAuthority=false`, explicit `not.anyOf` rejecting `hiddenThoughts`, `chainOfThought`, `kv_cache`, `tensor`). Pytest `python/tests/test_legal_e2e_05_ace_envelope_okf_v1.py` passed **9/9** (`1.19s`), verifying canonical SHA-256 checksum stability across key reordering and rejection of all negative fixtures.
- [x] LEGAL-E2E-06 MCP lookup step: the journey builds its ACE context through the read-only TRACE tools above, records tool-call ids and results, and treats a tool or schema failure as a typed rejection (no silent fallback to raw search results).
  - GAN-validated 2026-12-25 (`CREATED + PROVEN`, zero DB writes): `python/atlas_compute/legal_e2e_06_mcp_lookup_v1.py` enforces an allowlist of read-only TRACE tools (`build_agentic_rag_context`, `find_source_refs`, `find_feature`, `find_dependencies`, `lookup_task_packets`), records every `toolCallId` + `resultSha256`, validates envelopes against `.okf/schemas/ace-context-envelope-v1.schema.json`, and returns typed rejections (`TOOL_CALL_FAILED`, `SCHEMA_VALIDATION_FAILED`, `FORBIDDEN_WRITE_OR_UNKNOWN_TOOL`) with `fallbackToRawSearchUsed=false`. Pytest `python/tests/test_legal_e2e_06_mcp_lookup_v1.py` passed **2/2** (`2.00s`).
- [x] LEGAL-E2E-07 Contextual-prompt assertions: only ContextManifest-admitted evidence reaches the model; every citation resolves to an admitted evidence id with matching revision and verified span; raw model output and rejected citations are preserved; unsealed runs are labelled DIAGNOSTIC_ONLY; nothing like `hiddenThoughts`, `chainOfThought`, `kv_cache` or `tensor` is persisted.
  - GAN-validated 2026-12-25 (`CREATED + PROVEN`, zero DB writes): `python/atlas_compute/legal_e2e_07_prompt_assertions_v1.py` verifies prompt evidence admission against `ContextManifest`, validates citation `evidenceId`/`sourceRevision`/`spanVerified`, preserves `rawModelOutput` + `rawModelOutputSha256` + `rejectedCitations`, labels unsealed runs `DIAGNOSTIC_ONLY`, and recursively rejects `hiddenThoughts`, `chainOfThought`, `kv_cache`, and `tensor`. Combined pytest (`test_legal_e2e_05`, `06`, `07`) passed **16/16** (`1.48s`).
- [ ] LEGAL-E2E-08 Separate headed-Chrome project with the GPU enabled to test WebGPU -> WASM fallback while llama-server holds VRAM; keep the default project as is.
- [ ] LEGAL-E2E-09 (PARTIAL 2026-10-16, guarded sweep) Of the five previously unloaded routes: `/code-intel` 200 (15.8 s), `/cache-monitor` 200 (8.0 s) and `/error-brain` 200 (4.9 s) are clean (0 blocked workers, 0 console/page errors, 0 responses >= 400); `/couchdb-analytics` returned 504 Gateway Timeout after 31.6 s (one console error) while `legal-ai-couchdb` was healthy, cause not investigated; `/recommendations` was SKIPPED by the RAM guard (514 MB free) and remains untested. The server stayed healthy (200) afterward.
  - Root-cause fix 2026-12-25 (stays OPEN pending live browser re-sweep): `/couchdb-analytics/+page.svelte` hardcoded `http://localhost:8001/api/analytics/stats` (optional Phase 66 backend not running) with no timeout. Removed hardcoded `localhost:8001` fallback and added `AbortSignal.timeout(5_000)` + clean unconfigured state. Also verified `/recommendations/+page.server.ts` is a minimal auth redirect (`12` lines, zero blocking I/O).
