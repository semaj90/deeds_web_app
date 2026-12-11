# Parent Atlas OpenSpec Index

This directory is the canonical behavioral specification surface for Parent Atlas feature intelligence.

## Source-of-truth rule

OpenSpec requirements define **what must remain true**. Spec Kit and GSD-style planning artifacts may derive plans and execution slices from these requirements, but they must not become competing semantic authorities.

## Table of contents

### Existing runtime contract

- `openspec/specs/openspec/specs/parent-atlas-agentic-runtime/spec.md` — canonical authority, evidence-grounded repair, retrieval, DAG/KAG boundaries, replay and Kanban evidence.

### Feature intelligence contracts

1. `openspec/specs/atlas-feature-registry/spec.md`
   - stable `feature_id` / `feature_key`
   - feature labels and aliases
   - revision identity
   - canonical ownership

2. `openspec/specs/atlas-feature-evidence-graph/spec.md`
   - Feature → Requirement / Artifact / Route / Table / Symbol / PackageCapability / Test / RuntimeEvidence
   - n-ary evidence relations and hyperedges
   - evidence lineage and confidence

3. `openspec/specs/atlas-feature-state/spec.md`
   - completion and confidence are evidence-derived
   - PageRank/fanout/blocking/user-criticality are priority signals, not completion signals
   - revisioned feature state receipts

4. `openspec/specs/atlas-repository-evidence-ingestion/spec.md`
   - parse OpenSpec, Spec Kit, markdown tables/checklists, package manifests, schema metadata, source/AST, tests and runtime receipts
   - infer feature candidates without silently asserting implementation

5. `openspec/specs/atlas-retrieval-reconciliation/spec.md`
   - lexical/BM25, dense/Qdrant, graph/Neo4j, structural/AST and low-rank/SVD candidate lanes
   - one logical lane = one vote
   - exact identity promotion before fusion

6. `openspec/specs/atlas-kanban-materializer/spec.md`
   - dynamically rebuild current board from canonical evidence
   - states: EVIDENCE_NEEDED, MISSING, SPECIFIED, IMPLEMENTING, VERIFY, VERIFIED
   - 0–100 completion with explicit confidence and blockers

### Planning adapters

- `docs/atlas/spec-kit-adapter.md` — map OpenSpec requirements into Spec Kit-style Specify → Plan → Tasks → Implement artifacts.
- `docs/atlas/gsd-adapter.md` — map canonical feature state into small execution slices with receipts and verification.

## Feature intelligence flow

```text
REPOSITORY + DATABASE + DOCS + RUNTIME
                │
                ▼
        EvidenceCandidateV1[]
                │
                ▼
         FeatureCandidateV1[]
                │
                ▼
            FeatureV1
                │
                ▼
       FeatureEvidenceGraphV1
                │
       ┌────────┼─────────┐
       ▼        ▼         ▼
   retrieval  graph    low-rank
   evidence   impact   association
       └────────┼─────────┘
                ▼
          FeatureStateV1
                │
                ▼
        KanbanProjectionV1
```

## Important invariant

`phase completion != feature completion != application readiness`.

A feature may be highly central in PageRank, highly similar in Qdrant, or strongly associated in an SVD factor while still being unverified. Completion must be determined from acceptance evidence, not topology or similarity alone.

## Change areas: Parent Atlas vs legal product (2026-12-10)

Three OpenSpec roots exist: `openspec/changes/` (root, Parent Atlas + shared platform), `sveltekit-frontend/openspec/changes/` (marked `sf:` below), and `legal/openspec/changes/` (legal product, created 2026-12-10). Both product areas still share one database (`legal_ai_db` on container `legal-ai-postgres`, host :5434). Splitting the database is deferred until after the EG2 cutover.

**Move of 2026-12-10.** The 14 Area A changes were moved with `git mv` from `openspec/changes/<name>/` to `legal/openspec/changes/<name>/`. Live docs and code were rewritten to the new path. **Generated receipts were not rewritten** (`docs/reports/**`, archives, `*.json`, `*.ndjson`, `*.html`), so a historical receipt citing `openspec/changes/<name>` for a name in the Area A table now resolves to `legal/openspec/changes/<name>`. Portfolio-wide scanners that read several roots now include `legal/`: `build-openspec-workboard-v1.mjs`, `audit-openspec-evidence-fabric-v1.mjs`, `audit-openspec-ledger-classification-v1.mjs`, `audit-openspec-tasks-md-v1.mts`, `reconcile-openspec-portfolio-v2.mjs`, `run-openspec-evidence-fabric-v1.mjs`. Single-root Parent Atlas scanners intentionally read `openspec/changes/` only. Run the OpenSpec CLI from `legal/` for legal changes.

A `parent-atlas-` prefix does not decide the area. Some legal-product changes carry it (marked *misnamed*; names kept so references stay stable).

### Area A: Legal product (cases, evidence, courtroom, statutes) — `legal/openspec/changes/`

| Change | Note |
|---|---|
| `case-investigation-layer` | |
| `case-detail-hud-dossier-polish` | |
| `evidence-board-dossier-routing` | |
| `evidence-relief-source-bound-annotations` | 3D pins, scene markers |
| `evidence-analysis-bdd-pipeline` | |
| `parent-atlas-evidence-agent-proposals` | *misnamed*: EvidenceClaimV1 for case evidence |
| `courtroom-upload-story-pipeline` | parent of the courtroom split |
| `courtroom-simulation-runtime` | |
| `courtroom-text-analysis-ml` | |
| `crime-scene-reconstruction` | |
| `jester-accessory-demo` | |
| `parent-atlas-spz-detective-renderer` | *misnamed*: splat scene renderer |
| `visual-element-rendering` | rendering lanes. New 3D/WebGL2/texture-streaming ideas go here, not in Area B |
| `legal-corpus-california-codes` | legal corpus, kept separate from the code corpus |

### Area B: Parent Atlas (code intelligence)

All other `parent-atlas-*` changes in both trees, plus `atlas-*`, `agentic-code-index-*`, `ace-hyperrag-chr97-graphify-audit`, `feature-label-semantic-derivation`, `agent-branch-review-fanout-ace-centroid-aug22`, `codereview-semantic-dimension-regression-aug22`, `local-llm-offload-ownership`, and `sf:` `add-gemma4-retrieval-loop-hook-harness`, `add-packet-ontology-registry`, `phase1-rrf-semantic-fusion`, `phase-2f1-real-evaluation-corpus`, `phase-109b-repository-provenance-workflow`, `wire-agentic-workflows-e2e-test`, `session-96-event-sourcing-gpu-complete`.

Current Area B priority (2026-12-10): identity chain and EG2 gates. See `parent-atlas-workstation-todo.md` → "Next steps — 2026-12-10" and `parent-atlas-eg2-mrl-symbol-reranker-pipeline`.

### Area C: Shared platform (both areas depend on it)

`docker-compose-duplication-remediation`, `route-import-infra-isolation`, `manual-migration-reconciliation`, `svelte-a11y-warning-remediation`, `frontend-component-palette-analyzer`, `sveltekit2-docs-corpus-analysis`, `deep-audit-code-gates-aug22`, `codereview-inference-wiring-followup-aug22`, `inference-wiring-deep-audit-aug22`, `e2e-error-intelligence-kanban`, `phase79-canonical-workflow-action-wiring`, `sf:parent-atlas-contextual-assistant-hardening` (admin assistant auth/Zod hardening).

### Loose files in `openspec/changes/` (not changes)

`agentic-code-index-design.md`, `agentic-code-index-tasks.md`, `phase-110-consolidated-integration-plan.md`, `session-159-followup-tasks.md`, and five `gpu-startup-failure-*.txt` logs. Archive them under the archival rule if they are not needed. Do not delete them.
