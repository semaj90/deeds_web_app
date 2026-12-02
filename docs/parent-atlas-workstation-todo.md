# Parent Atlas workstation status and deferred integration queue

Updated: 2026-10-15 (phase evidence audit, LUT readback, and evidence-fabric census)

## Phase implementation audit (2026-10-15)

This audit separates implementation presence from evidence-backed completion.
There is no single authoritative phase ledger with shared acceptance criteria
for Phases 1–24. The phase-by-phase diagnostic receipt is
`docs/reports/parent-atlas-phases-01-24-evidence-review-v1.json`; unknown and
stale phases are not counted as complete. Do not derive a portfolio percentage.
Important: the 1–24 table below is a legacy summary ordinal list, not the
canonical workstation phase namespace. Use stable IDs
`workstation-p11`–`workstation-p25` from the dated canonical index and the
crosswalk in `docs/reports/parent-atlas-phase-roadmap-reconciliation-v1.json`.
There is no verified ordinal crosswalk between that index and the legacy rows;
in particular, canonical P22 is learned-policy research, P23 is transport
validation, and P24 is GPU/vector residency. Do not transfer status by number.

The LUT validation-receipt sidecar was applied to PostgreSQL 18.4 on
2026-10-15 after rollback rehearsal: `atlas_packet_class_lut_validation_receipts`
has revision/outcome B-tree and repository-analysis FTS/JSONB GIN indexes,
append-only triggers, and zero seeded rows. No receipt writer or search
consumer is wired. A read-only `GET /v1/models` at `:8090` returned
`ornith-1.5-9b`; Ornith is the synthesis/tool-use runtime, separate from the
EmbeddingGemma `semantic_768` contract. PostgreSQL/pgvector remains canonical
only when the specific owning row and revision lineage are proven.

| Legacy row (not a stable phase ID) | Current implementation evidence | Audit status / remaining proof |
|---|---|---|
| 1–10 | No phase-specific authoritative acceptance ledger and current proof receipts were located in this scoped review. | `NOT_VERIFIED`; locate each owning phase change and required receipts before scoring. |
| 11 | Older workstation projection records partial capability. | `PARTIAL / STALE PROJECTION`; revalidate against its owning OpenSpec before claiming closure. |
| 12 | Older projection records blocked identity authority. | `BLOCKED_IDENTITY_AUTHORITY`; current source/repository namespace authority remains unresolved. |
| 13 | Older projection records partial capability. | `PARTIAL / STALE PROJECTION`; implementation presence does not establish current-cohort proof. |
| 14 | Older projection records bounded implementation. | `IMPLEMENTED_BOUNDED`; full current-workspace lineage and promotion remain open. |
| 15 | Older projection records current-cohort blockage. | `BLOCKED_CURRENT_COHORT`; no promotion from the old phase table. |
| 16 | Older projection records graph-binding blockage. | `BLOCKED_CURRENT_GRAPH_BINDING`; current graph snapshot and endpoint identity are not proven by fixture parity. |
| 17 | Feature extraction and LibTorch/CUDA surfaces exist; latest `phase17-21-workstation-audit.json` has one artifact row. | `SCAFFOLD_ONLY`; reported 35% is not receipt-backed (`mapped_receipts=0`, `passing_receipts=0`). Need revision-qualified feature rows and a meaningful frozen cohort. |
| 18 | XGBoost reranker/training scripts exist; latest audit has one compatibility row. | `SCAFFOLD_ONLY`; reported 40% is not receipt-backed. Need reviewed labels, grouped held-out evaluation and measured improvement over the deterministic baseline. |
| 19 | Append-only retrieval-loop artifact has 443 rows; mirror lanes exist. | `OPERATIONAL / OUTCOME PROOF OPEN`; reported 90% is not receipt-backed. Bind events to replay, canonical packet/source identity and verified outcomes; pseudo-cosine events are not labels. |
| 20 | Packet validation, Rust SIMD parser, MapReduce/NDJSON and DuckDB artifacts are present. | `OPERATIONAL / HARDENING OPEN`; reported 95% is not receipt-backed. Preserve streaming, parser snapshots and current canonical identity/revision readback; do not deserialize the 805 MB artifact wholesale. |
| 21 | Replay, cache namespace and degradation proof artifacts exist; policy/PPO scripts are research surfaces. | `EVAL_GATED`; reported 75% is not receipt-backed. Require adversarial/tensor evaluation data and baseline-vs-candidate evidence before adapter/PPO work. |
| 22 | No definition exists for legacy summary row 22. | `UNSPECIFIED`; canonical workstation P22 is a separate learned-policy research lane, with no crosswalk to this row. |
| 23 | No definition exists for legacy summary row 23. | `UNSPECIFIED`; canonical workstation P23 is a separate transport-validation lane, with no crosswalk to this row. |
| 24 | One live `getErrorClustering` Function Registry candidate resolves to exact PostgreSQL packet/chunk lineage and survives read-only SearchRuntime hydration, reranking, post-processing and final Top-K in the existing AST lane. The bounded 16-row profile readback still has no row-level `feature_revision`. | `PARTIAL / TEST LOCKED` for this local retrieval-LOD workstream only: ContextManifest admission is still blocked because no revision-qualified live feature-source provider supplies row-level feature revision and admitted semantic/graph supplements. Historical “dropped before Top-K” note is superseded by the 2026-10-15 live replay. Reviewed labels/trained recommender and lineage-qualified PCA retrieval evaluation remain open. Existing N64 texture paging, shader cache and low-rank code are precedents only; LOD-RESOURCE-BRIDGE-01 waits for admitted frozen candidates. This is not canonical workstation P24 (GPU/vector residency). Keep symbol-editor/document-edit integration test blocked. |

The Phase 17–21 source report was generated at `2026-10-15T07:04:06Z` and
reports overall 67%, but every row has `receipt_backed_pct=null`,
`mapped_receipts=0`, and `passing_receipts=0`; treat its percentages as
planning indicators only. Phase 11–17 values above are copied from the older
2026-09-05 projection and are explicitly stale until rechecked. The later P24
live snapshot supersedes the old “missing 8095 signature/ancestry” blocker for
one seed only. A newer read-only replay resolves exact packet/chunk lineage
and proves the same candidate survives SearchRuntime through final Top-K
(`qualifiedFinalCandidateCount=1`); it supersedes older candidate-drop
receipts for that seed. `contextManifestAdmitted=false` remains current: the
feature-source provider lacks row-level `feature_revision` and admitted
semantic/graph supplements. The live ORF feature table also has zero rows for
this seed and lacks `source_revision`/`registry_revision` required by the
declared Drizzle and reader contracts; treat this as schema/producer drift,
not evidence to synthesize a profile or apply a migration. The P24 v2 PCA/SVD run uses 2,000
database rows but marks source lineage unverified, so it does not close the
low-rank gate. See `openspec/changes/parent-atlas-retrieval-lod-algorithm-taxonomy/tasks.md`
and `openspec/changes/parent-atlas-pca-svd-representation-baseline/tasks.md` for
the evidence and exact remaining gates.

## Proof-based phase closure loop

Close phases by stable roadmap ID, not by matching ordinal alone. For each
phase, keep its owner `tasks.md` as the acceptance ledger and attach an
independently reproducible receipt containing the exact command/exit code,
input and source/workspace revisions, relevant checksums, row/candidate counts,
readback result, write accounting, and explicit exclusions. Track gates as
`CREATED`, `WIRED`, `PROVEN`, `BLOCKED`, `NOT_VERIFIED`, or `DONE`; `DONE`
requires wired behavior, current proof, and accepted criteria. A fixture test,
file-presence check, stale receipt, or task checkbox alone is not proof.

Recommended order is dependency-driven: first close packet/source/chunk
lineage (workstation P12), then feature identity/classification (P13),
semantic retrieval/fusion (P15), graph/ontology expansion (P16), and only then
context residency (P14) and learned ranking (P18). Keep function-editor,
low-rank/Tang, transport, and GPU-residency experiments in their own ledgers;
do not use them to bypass the live source-to-ContextManifest gate. Unknown
legacy rows 1–10 and 22–23 remain `UNSPECIFIED` until an owner and denominator
are established. Publish completion totals only for a named scope whose gates
have all been reviewed; otherwise report statuses and blockers, not a single
portfolio percentage.

**Revision-work sequencing (operator decision, 2026-10-15):** Defer all
implementation that creates, persists, propagates, changes writer policy for,
invalidates from, or backfills `source_revision`, `workspace_revision`, or
related `*_revision` fields—including legacy Phases 1–2/10—until the workstation
gates through P20 are complete and the GPU-sidecar patch tournament is closed.
This defers implementation sequencing, not safety: retain current
source/workspace/revision checks, fail closed on missing or mismatched
evidence, and continue bounded read-only audits needed to prove individual
retrieval requests. Any earlier phase result that lacks revisions remains
diagnostic-only and cannot be promoted or used for ContextManifest admission.

### Fresh portfolio evidence census (2026-10-15)

The full census `npx --no-install tsx scripts/atlas/audit-openspec-evidence-fabric-v1.mjs`
completed with exit code 0, run `20261015193714990-cd8858b116da`, workspace
revision `sha256:cd8858b116dacb444a49dffff2d263a642ff1fb9c79e8e46d26d24d3646318bf`.
It found 13,106 task boxes across 130 changes (120 active, 10 archived), 7,910
checked and 5,196 unchecked; zero checked tasks bind to qualifying task evidence.
Among 1,250 receipt candidates, 256 matched, 946 were orphan/missing-task,
1,156 lacked revisions, and 404 task identities were ambiguous; 51 stale
evidence candidates and 327 missing referenced tests were also reported. Status
is `DIAGNOSTIC_ONLY_NOT_PROMOTABLE`, not a phase-completion percentage and not
proof that implementation is absent. The generated census is
`docs/reports/openspec-evidence/20261015193714990-cd8858b116da/census-v1.json`
(SHA-256 `781F9F255965E0A786DEC3CA5FFA513C33B3649E121E046931C623AA54EA345C`).
Its recorded workspace revision predates this documentation update.

Execution method: first reconcile stable phase IDs to their owning OpenSpec
changes and acceptance gates; then run the narrowest prerequisite proof in the
documented dependency order. For each gate, inspect the command's side effects,
run it against one bounded revision-qualified seed, capture actual output and
checksum, and independently read back the result. Update only the owning
`tasks.md` when its criteria pass; otherwise record the first failed boundary
and keep downstream work blocked. Reconcile legacy rows 1–10 with their owner
before assigning them canonical phase IDs. The current P24 replay is a
concrete example: source and chunk hydration pass, but source-diversity
post-processing removes the candidate, so ContextManifest admission remains
unproven and must not be bypassed.

### Phase-to-OpenSpec crosswalk audit (2026-10-15)

The root `parent-atlas-workstation-todo.md` has the canonical P11–P25 owner
index and the post-P20 sequence; the reconciliation report corroborates its
stable IDs and selected evidence. Workstation P1–P10 remain unmapped. The
initial search found no canonical phase IDs in OpenSpec `tasks.md`; the
subsequent crosswalk now has five explicit task links covering P11, P12, P20,
and P21. Other task membership remains unresolved. The workboard snapshot
`docs/reports/parent-atlas-workstation-openspec-workboard-v2.json` contains
1,075 task records but no per-task `workstationPhaseId` or `roadmapId` field.
Therefore the root index supplies the human-curated phase-to-owner crosswalk,
but the generated task board cannot join phases mechanically. Resolve each
owner to exact `tasks.md` task IDs and acceptance receipts; leave absent links
`PHASE_MAPPING_UNRESOLVED`. Local labels such as `P24-LINEAGE-*` are not
canonical workstation P24. Do not infer links from matching numbers, filenames,
or task-text keywords. “Trilinear mapping” is only mentioned as an unverified
research topic in `docs/master_feature_todo_1011.md`, not a phase crosswalk.
The workboard is a dated planning projection, not current completion evidence.
See the procedure in
`.codex/skills/parent-atlas-openspec-progress/SKILL.md`.
The phase 1–20 execution checklist, including the Prime/RLM/DSPy/GEPA handoff,
is summarized in `docs/parent-atlas-workstation-phase-01-20-master-todo.md`.

The read-only phase/task crosswalk (`node
scripts/atlas/build-parent-atlas-phase-task-crosswalk-v1.mjs --summary`,
2026-10-15) censused 16 canonical index rows and reports 20 explicit task
links across P11–P21. Links include Prime/RLM route ownership and handoff, deferred P12 writer
gates, P13–P19 owner gates, DSPy P20, and GEPA P21; they are navigation links,
not phase-completion evidence. P23 and grouped P27–P30 lack declared owner
slugs. Do not allocate every task in a shared owner ledger to every phase.
The v2 workboard snapshot is timestamped 2026-10-15T00:25:54.667Z and its
1,075 selected records cover only a subset of owner changes. Revision-producing
work remains deferred until after P20 and the required GPU-sidecar tournament
closure.

### P12 current join recheck (2026-10-15)

The read-only full-scope join audit completed with `CURRENT_PACKET_CHUNK_JOIN_PARTIAL`
(exit 0): 24,456 source bindings, 14,564 exact packet/chunk lineage sources,
and 0 workspace/source/content mismatches across the binding rows. The
remaining gap is exact proven packet/chunk lineage coverage, not a demonstrated
revision mismatch. The report's `packet_full_identity_matches=0` compares the
legacy packet content hash to a whole-source digest and is not an acceptance
criterion; chunk hashes and whole-source hashes have different grains. Do not
use that metric to invent or repair identities. Receipt
`.tmp/atlas/phase-closure-p12-strict-packet-chunk-refresh-20261015.json`,
SHA-256 `59c2a715fc4aac85d9288aa6fd52c0df5b38432a94ea481318b85405ad90c399`;
all listed store writes were false. The next proof should classify the
unbridged sources by missing physical chunk versus missing proven lineage, then
close only via the existing source/chunk evidence owners.

A deterministic first-100-source diagnostic sample (same execution/revision)
classified 85 as `NO_PACKET_REFERENCE`, 14 as `CANONICAL_PACKET_IDENTITY_ONLY`,
and 1 as `PACKET_PRESENT_NO_CHUNK_BINDING`; it found no exact lineage or exact
`source_ref` chunk match. The refreshed auditor also checked the same sorted
cohort against the live chunk table's `relative_path`, whole-source digest,
source/workspace revisions, lineage envelope, and proven packet/chunk rows:
all six counts were 0 for all 100 rows. The required chunk revision and
lineage-envelope columns were confirmed present via read-only catalog query;
the old “column unavailable” assumption was stale. The separate
`pathCoverage=78` count came from an unordered selection and does not describe
this cohort. This sample is not representative of the population. Refreshed
receipt `.tmp/atlas/phase-closure-p12-crosswalk-sample-100-v2-20261015.json`,
classification checksum `sha256:5a2f8a94fca8fa36ff10f7aa12bad44757b8c02581058cb7b5e48c7c4dcc6fd6`,
receipt SHA-256 `c1092e0410bdef2ec5a855af41769810663408e63357ba45d2d8ce66227f3d79`.
Use exact recorded revisions, digest, binding checksum, producer revision,
and proven lineage to diagnose the missing rows; do not infer lineage from
basename or path similarity.

The 2026-10-15 19:52Z bounded join refresh uses the same admitted workspace
revision and execution, with a different owner/query cohort. It again returns
100 exact Graphify members but zero packet/chunk exact joins; 85 have no packet
reference, 14 have packet identity without chunk binding, and 1 has a packet
but no chunk binding. The receipt is `.tmp/atlas/p12-phase-proof-refresh-20261015.json`
(SHA-256 `5d7b1e91b4563218e6fda5bed92ed873b5041180944754d5cf22227d09ec0c08`).
This is a bounded sorted sample and must not be generalized: the separate full
bridge audit found 5,503 root sources with exact-ref physical chunks but no
proven lineage. P12 remains `PARTIAL`; next use a stratified read-only audit
across the existing source classes, then repair only through the canonical
source/chunk producer after explicit approval.

The follow-up audit now emits deterministic SHA-256-ranked samples per failure
class instead of only the first lexicographic rows. The refreshed full
read-only census still finds 14,628/25,542 exact packet/chunk bridges; the
remaining classes are 5,503 physical-chunk-present but lineage-missing,
4,324 without exact-ref chunks, 1 revision-only mismatch, and 1,086 repository
namespace gaps. Receipt `.tmp/atlas/p12-stratified-lineage-refresh-20261015.json`
(SHA-256 `7da53f4633ba5a6c7a5734b7ee69f8b79edeb5f277c5598b06f1935832e45222`)
contains 31 bounded sample rows. This improves diagnosis only; no row was
qualified or promoted. Stratifier tests pass 2/2. P12 remains `PARTIAL` pending
the existing lineage/source producer and repository namespace-owner gates.

One deterministic sample from the physical-chunk-present stratum was checked
through the existing single-source verifier:
`node scripts/atlas/prove-current-packet-chunk-seed-v1.mjs --execution-id 74d50c86-8194-45ea-8c3d-61aab737ef83 --workspace-revision sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc --source-ref sveltekit-frontend/src/lib/server/atlas/tensors/ace-lod-promoter.ts --report-path .tmp/atlas/p12-stratified-seed-ace-lod-promoter-20261015.json`
exited 1 with expected `P12_SINGLE_SOURCE_REJECTED`. Execution, membership,
source binding, and exact source-byte digest matched; packet key, packet
provenance, and proven packet/chunk rows were missing. Receipt SHA-256
`bbe4531707c7976a2bd6a2b6019385300391bcbce44d715bf21ffab72c942261`;
transaction read-only, writes false. This identifies one actual owner boundary
for a sampled file but does not imply the same cause for the whole stratum.

Four unique samples from that stratum were checked. All four failed closed:
three lacked unique packet identity; one had a packet key but its repository
file digest did not match the admitted source binding. The mismatching file is
not locally modified (`workflow-loop.ts`, current SHA-256
`F377F95DA2F620001FAA0742051BBFBA4BA29B7EDA7A8D7CB25B75D496D2934C`), so
the discrepancy must be treated as revision/currentness evidence—not attributed
to local uncommitted edits. All four had no proven packet/chunk lineage, with
read-only transactions and no writes. Per-sample receipts and hashes are in
`docs/reports/parent-atlas-phase-roadmap-reconciliation-v1.json` under
`p12SeedSampleDisposition`. Four rejects are diagnostic, not a population
estimate. Next reconcile current file/source-binding revisions and identify the
existing packet producer for each failure class.

**Source-byte storage boundary recheck (2026-10-15; schema/source audit only):**
The declared `codebase_chunk_index` shape stores `line_start`, `line_end`,
`content`, and hashes, but no original byte offsets or raw whole-file payload.
`atlas_source_refs` stores span hashes, byte coordinates, and fragment metadata;
that is not by itself a whole-file immutable byte source. The acquired-document
`atlas_source_revisions.storage_uri` owner is not evidence that a code
`source_ref` resolves there. Therefore line-based chunk concatenation or
fragment metadata cannot be promoted as exact historical source readback
without a byte-preserving owner and a digest-verified fetch. This explains why
the stale `workflow-loop.ts` source binding cannot be repaired from the current
chunk schema alone; it does not prove that no external source artifact exists.
No live store was queried and no data was changed in this schema inspection.
P12 remains `PARTIAL`; next inspect existing source-artifact resolvers and
binding semantics for the sampled source classes, then stop if no exact-byte
owner is found rather than synthesizing bytes or lineage.

**P12 artifact-registry readback (2026-10-15; PostgreSQL `REPEATABLE READ READ ONLY`):**
A bounded metadata-only query across the same four source refs and the one
known packet key returned one `atlas_artifacts` row. It belongs to
`workflow-loop.ts`, has `artifact_type=feature_labels`,
`storage_backend=postgres_jsonb`, and `storage_location IS NULL`; its artifact
`content_hash` is not proof of the source-file digest. The other three refs had
no artifact row. Result: 1 row / 4 refs, `writesPerformed=false`,
`canonicalAuthority=false`, command exit 0. Thus the existing artifact-registry
rows for this bounded sample do not expose a retrievable whole-source object;
this does not rule out a separate owner or other source classes. Do not pass the
feature-label JSONB artifact to the Seaweed byte reader or treat `storage_uri`
from acquired web-document revisions as a code-source binding. P12 remains
`PARTIAL`; the next eligible action is to inventory a source-specific immutable
artifact owner and prove its key/digest join, or leave this failure class
blocked and continue with independent phase gates.

A second read-only lookup queried `atlas_source_revisions` by the four exact
whole-file SHA-256 digests from the sample receipts: 4 requested, 0 matched,
exit 0, `REPEATABLE READ READ ONLY`, no writes. Therefore the acquired-document
revision table also has no digest-addressed object pointer for this bounded
sample; it does not establish absence of a separate source store.

### Canonical P23 transport health refresh (2026-10-15)

The bounded gRPC Health-only recheck is recorded in
`docs/reports/workstation-p23-health-recheck-20261015.json`:
`retrieval` on `127.0.0.1:50053` is healthy (exit 0), `embedding` on
`127.0.0.1:50051` is healthy (exit 0, reports CPU), and `search` on
`127.0.0.1:50055` is unavailable (`ECONNREFUSED`, exit 1). All probes were
read-only with zero writes. This is service-health evidence only; gRPC business
method parity, QUIC/HTTP3 negotiation, production caller wiring, and the
agent-to-DAG workflow remain unproven. The same receipt records the isolated
ACP gRPC/QUIC contract suite: 2 files / 6 tests passed, exit 0; this verifies
channel-pool and advertisement guards, not a live transport. Canonical P23
remains `PARTIAL`.

### P24 fixture-proof refresh (2026-10-15)

Re-ran the hydration and Function Registry retrieval-proof specs after the
strict final-Top-K identity matcher/fixture correction:

```text
cd sveltekit-frontend
npx vitest run src/lib/server/retrieval/hydrate-candidates.spec.ts src/lib/server/retrieval/function-registry-retrieval-proof-v1.spec.ts --pool=threads --maxWorkers=1 --minWorkers=1 --reporter=verbose
exit 0; 2 files / 8 tests passed
```

This validates fixture behavior only. A packet-key-only result cannot satisfy
the function identity proof; the full symbol-version, native tree-node,
source/workspace revision, and source-ref tuple is required. No live replay,
ContextManifest admission, service/database/cache/GPU writes, or source
mutation occurred in this run. P24 stays `PARTIAL`; the latest live receipt
still records zero qualified final candidates and no ContextManifest. See the
owning ledger `openspec/changes/parent-atlas-retrieval-lod-algorithm-taxonomy/tasks.md`.

### P12 current-source drift refresh (2026-10-15)

The read-only source-authority repair planner found current divergence from the
sealed Graphify cohort: 25,542 membership rows; 22,532 exact current bindings;
1,909 content/source-revision mismatches; 1,086 nested-repository exclusions;
15 unavailable sources. Of the mismatches, 1,511 files are tracked-clean and
398 tracked-dirty. This is not a newly admitted source set: candidate workspace
revision `sha256:a99c44e3ff5ea03393c2bff88be3c3da1a88d3f18c5a2745f38871fa097e108c`
is explicitly non-authoritative and the planner requires authorization.
PostgreSQL queries were SELECT-only; only a new `.tmp/atlas` diagnostic was
written. Receipt: `.tmp/atlas/current-source-authority-live-recheck-20261015.json`
(SHA-256 `A80D61B15A76C4E1EC94D1C76F85C565E19E6CBD9A5824DEBD30DEAD4E15E3D8`).
P12 remains `PARTIAL / SOURCE SET NOT PROMOTED`; do not backfill or run Graphify
from this planner output. Details and ownership remain in
`openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md`.

## Status projection (2026-10-11)

Projection only. The OpenSpec ledger `openspec/changes/parent-atlas-prefill-routing-residency-convergence/tasks.md` is the authority for these items.

| Gate | Status | Evidence / next step |
|---|---|---|
| HIST-ATTR-REVIEW-01 / DECIDE-01 | Done | V2 receipt `.tmp/atlas/historical-chunk-attribution-v2.json`; 220 unmatched |
| HIST-ATTR-TRACKED-17 | Done (review) | Register `.tmp/atlas/unresolved-chunk-register-v1.json`: 11 JSON unchanged since index (transformed text); 2 TypeScript rows stale |
| HIST-ATTR-IGNORED-203 | Labelled | `GITIGNORED_SOURCE_NOT_GIT_ATTRIBUTABLE`; artifact status needs producer confirmation |
| WORKSPACE-REVISION-OWNER-01 | Backfill blocked | Latest COMPLETED Graphify run (`01a8d8fc`, workspace `e24bb97…`) has zero `graphify_files` rows. Current diagnostic workspace candidate `sha256:679ef520…` (27,749 source files; 85 skipped) has 0 exact `atlas_workspace_source_bindings` rows. A fresh daily run would use the current candidate, not recreate `e24bb97…`; requires a reviewed binding producer/admission path before Graphify writes. Read-only receipt/details: `openspec/changes/parent-atlas-prefill-routing-residency-convergence/tasks.md`. |
| PGVECTOR-PLAN-01 | Done | HNSW index used by scalar-subquery shape; earlier slow query was a join shape (Seq Scan + Sort) |
| TRACE-DENSE-ERROR-01 | Implemented, not live | `DENSE_SEARCH_STAGE_FAILED:<stage>:cause=<code>` in `sveltekit-frontend/src/mcp/trace-mcp-server.ts`. Needs TRACE restart and a live call |
| CHUNK-REFRESH-PLAN-01 | Not started | Needs a decision on the 2 stale TypeScript rows (writes) |
| SEARCH-AST-DAG-BRIDGE-01 | Not started | Shadow-only; needs scope approval |
| GRAPH-CSR-LIVE-01 | Blocked | `graphify_edges` has zero rows in total |

## Current OpenSpec reconciliation (2026-09-05)

### Document role and authority

This document is the **Parent Atlas Workstation integration projection and
dependency spine**. It does not own implementation tasks, supersede OpenSpec
task status, authorize writes, or establish identity/representation authority.

Authority hierarchy:

- OpenSpec `spec.md` and `tasks.md`: behavior and implementation proof gates.
- `docs/reports/openspec-portfolio-v1.json`: portfolio ownership authority.
- `docs/OPENSPEC-WORKBOARD.md`: mechanical global progress projection.
- This document: Workstation-specific cross-change dependency projection.
- `docs/reports/parent-atlas-workstation-openspec-workboard-v2.json`: classified
  Workstation reconciliation view.

If this projection disagrees with an owning OpenSpec change, the OpenSpec owner
wins. No checkbox here closes an OpenSpec task.

### Current P0 gate

`CURRENT-SOURCE-OWNER-RECONCILIATION-01` is the active gate.

- **Open:** stable source identity owner and repository/source namespace authority.
- **Proven bounded:** source-to-chunk materialization binding for the recorded
  50-source / 434-chunk physical cohort.
- **Not authorized:** chunk `source_ref` mutation, semantic promotion, graph
  projection, or GPU residency expansion.

The bounded physical chunk proof must not be read as proof of stable namespace
authority. Any write remains behind its owning proposal, human authorization,
exact preimage validation, transaction, and readback receipt.

### Implementation plan and current gate ranking (2026-09-15)

The ranked implementation plan is recorded in
`docs/reports/parent-atlas-workstation-implementation-plan-v1.json`. Its
percentages are derived planning estimates, not completion authority. The
workstation remains `authoritative=false` and `writesAllowed=false`.

The blocking sequence is explicit:

`stable snapshot readback → one Graphify execution owner → canonical packet
digest → source/packet/chunk closure → symbol and graph ordinal identity →
semantic_768 admission → domain/topic/entity observations → feature matrix /
ACE → governed durable event readback → XGBoost corpus → GPU parity`.

Current P0 facts are: the admitted workspace snapshot is proven; two equivalent
Graphify executions remain unresolved as canonical owner; packet digest matches
are zero; only 627 packet-lineage matches exist for 24,456 current bindings;
current revision-qualified graph edges are zero; and the semantic corpus has
5,730 duplicate canonical IDs with 109,746 missing source revisions. These are
separate gates and must not be collapsed into one completion percentage.

Domain, topic, entity, POS, concept, and ontology outputs remain evidence
observations until they carry packet identity, source/workspace revisions,
producer revision, and an evidence checksum. `.okf`, Pydantic, DuckDB/pandas,
NetworkX, PyTorch, cuVS/cuTile, ACE, BitFrost, and model sidecars remain
enrichment or execution layers; none can promote identity or authorize
mutation.

### Tournament / temporal supersession reconciliation (2026-09-09)

The repository has tournament and supersession machinery, but not one live
canonical supersession loop for neural-prefill, NLP, classifier, tensor, and
agent-action observations. Keep the distinction explicit:

| Surface | Current truth | Still missing |
| --- | --- | --- |
| Patch Tournament | `BOUNDED_SEAM_PROVEN` — one real compile error, three isolated worktrees, deterministic ranking, ACE packet, manual approval | `TOUR9`, `TOUR10`, `TOUR13`–`TOUR15`, `TOUR17`–`TOUR20`; auto-apply and training remain disabled |
| Temporal Action Ledger | Event envelope, delta planner, action-candidate adapter, and fixture replay exist | Current source-bound producer and live durable readback; the agentic-error pipeline does not yet populate `atlas_agent_action_events` |
| Recommendation supersession | Recommendation-level transaction and guards exist | Does not supersede feature, classifier, tensor, or NLP observations |
| Document governance | Explicit `supersedes`/`supersededBy` links and receipt-only policy exist | Governs documents/instructions, not model outputs or feature rows |
| Phase 17 / 18 | Feature extraction is diagnostic; Phase 18 is a partial XGBoost evaluation surface | Revision-qualified `FeatureRowV1`, temporal labels, held-out evaluation, and promotion receipt |
| Neural prefill / latent family | Nested `semantic_768 → latent_256 → latent_128 → latent_64` contracts exist | Current representation lineage, artifact ledger, and replay-qualified producer |
| Agentic error fixing | Redis cluster snapshot exists | Append-only `workflow_id` history, explicit supersession mapping, and repeated failure/recovery replay |

The missing state transition is:

`OBSERVE → PROPOSE → VERIFY → SUPERSEDE/RETAIN → PROMOTE`

`SUPERSEDE` is allowed only after an exact replacement receipt proves same
subject identity, newer compatible revision, source/content evidence, and
successful validation. Timestamps, classifier scores, embedding similarity,
or a newer tensor checkpoint alone must not supersede anything.

#### Consolidated next gates

1. `TOURNAMENT-DAG-STATE-TRANSITIONS-01` — exercise the existing tournament
   state machine in an isolated fixture; no auto-apply.
2. `TOURNAMENT-DURABLE-RECEIPTS-01` — bind it to the existing
   `WorkflowActionEventV1` / Temporal Action Ledger owner.
3. `TEMPORAL-OBSERVATION-SUPERSESSION-01` — define subject identity,
   predecessor/replacement links, revision ordering, retain/reject reasons,
   and tombstone behavior for NLP/classifier/tensor observations.
4. `AGENTIC-ERROR-TIMELINE-READBACK-01` — prove repeated failure → proposal
   → validation outcome events with a `workflow_id`; keep Redis/Valkey derived.
5. `PHASE17-FEATURE-ROW-ADMISSION-01` — produce revision-qualified
   `FeatureRowV1` values plus availability masks from a frozen cohort.
6. `PHASE18-RERANKER-EVALUATION-01` — compare Phase 18 against the frozen
   baseline; never use its fallback scorer as promotion evidence.
7. `PREFILL-REPRESENTATION-REPLAY-01` — replay semantic/latent artifacts with
   producer, checkpoint, input, output, and representation revisions.
8. `TOURNAMENT-TRAINING-DATA-ELIGIBILITY-01` — export tuples only from
   verified winners and reviewed outcomes; no training before this gate.

Full-workspace promotion depends on current source/workspace authority.
Isolated tournament, temporal state-machine and supersession fixtures can
proceed with explicit frozen fixture inputs while workspaceRevision remains
unbound for canonical admission. A tournament consumes source snapshots;
it does not establish source authority. These tracks reuse existing owners:
`parent-atlas-gpu-sidecar-patch-tournament`,
`parent-atlas-neural-prefill-encoder`, `parent-atlas-agentic-run-receipt-binding`,
`atlas-feature-intelligence`, and `parent-atlas-candidate-feature-execution-fabric`.

Current conclusion: `MACHINERY_PRESENT / SUPERSESSION_AUTHORITY_NOT_PROVEN`.
Do not label classifier, latent, tensor, or agent-action rows canonical or
`SUPERSEDED` until temporal identity and replacement-receipt gates pass.

Read-only audit evidence for this reconciliation: OpenSpec supersession scan
reported `activeChangeCount=76`, `completeChangeCount=6`, and
`explicitSupersessionCount=0`; the Phase 17–21 workstation audit reported
`PARTIAL`, `completion_pct=67`, `phase17_rows=1`, `phase18_rows=1`, and
`phase19_rows=443`. These counts demonstrate that the machinery and task
descriptions exist, but do not establish live supersession or training
authority. Reports: `docs/reports/openspec-supersession-audit-v1.json` and
`docs/reports/phase17-21-workstation-audit.json`.

### Phase projection correction (2026-09-05)

The historical Phase 11–17 table is retained in `reports/` and is not rewritten.
For current planning, Phase 11 is `PARTIAL`, Phase 12 is
`BLOCKED_IDENTITY_AUTHORITY`, Phase 13 is `PARTIAL`, Phase 14 is
`IMPLEMENTED_BOUNDED`, Phase 15 is `BLOCKED_CURRENT_COHORT`, Phase 16 is
`BLOCKED_CURRENT_GRAPH_BINDING`, and Phase 17 is
`DOWNSTREAM_OF_SEMANTIC_ADMISSION`. These labels describe capability evidence,
not promotion authorization.

The authoritative Workstation projection is now the replay-proven v2 board:
`docs/reports/parent-atlas-workstation-openspec-workboard-v2.md` and
  `docs/reports/parent-atlas-workstation-openspec-workboard-v2.json`, generated by
`scripts/atlas/build-parent-atlas-workstation-openspec-workboard-v2.mjs` and
verified by `scripts/atlas/prove-parent-atlas-workstation-workboard-v2.mjs`.
It selects 59 relevant unchecked tasks and classifies them without treating every
checkbox as executable work. The current full-workspace authority blocker remains:
no completed Graphify execution matches the current workspace revision. Separately,
the bounded 08A receipt now proves 50 source namespaces and 434 chunk preimages,
  but stable source-registry/repository-namespace authority remains unresolved and
  the packet-membership preflight still finds `0` qualified packet candidates.
Therefore no packet-membership, semantic, graph, GPU, cache, or package promotion
is authorized.

`GRAPHIFY-DAILY-COORDINATOR-01` is closed locally in the authority ledger by the
committed bounded canary; the older checklist below is retained for historical
context and dependency explanation. Use the v2 board plus the owning OpenSpec
ledger for current status. Do not create a separate structural-GPU-residency
OpenSpec while its existing candidate-feature, GPU-substrate, tensor-residency,
topology, and lineage owners remain active.

### Current Workstation readiness matrix (2026-09-05)

| Dependency | Projected state | Authority / next dependency |
| --- | --- | --- |
| Graphify daily coordinator | `CLOSED_CURRENT_EVIDENCE` | Retrieval-lineage OpenSpec; bounded committed canary proven |
| Tree-sitter / AST-grep structural observations | `PROVEN_BOUNDED` | Candidate-feature owner; full current promotion remains gated |
| Current workspace source authority | `BLOCKED_NO_CURRENT_COMPLETED_BOUND_SOURCE_OWNER` (sealed 2026-09-09) | Retrieval-lineage owner; sealed `CurrentSourceAuthorityV1` artifact: `admission=NO_CURRENT_SOURCE_SET`, `docs/reports/current-source-authority-v1.json`. **Root cause now identified precisely**: live workspace has `dirty=true` (uncommitted working-tree changes) — the source-manifest digest incorporates working-tree state, so no historical completed Graphify run can structurally match "current" while the tree stays dirty, by design. Not a bug; requires either committing pending changes then a fresh bound run, or accepting this gate stays open indefinitely during active development. `CURRENT-GRAPHIFY-RUN-OWNER-01` also checked: `running=0` live runs, so `NOT_AUTHORITATIVE` — per operator instruction this does NOT authorize starting a new Graphify run |
| Packet/chunk lineage | `BOUNDED_SOURCE_CHUNK_PROVEN / PACKET_WRITER_BLOCKED` | `PKT-LINEAGE-08A`; 50 namespaces and 434 chunk preimages proven, packet preflight has 0 qualified candidates |
| GraphOrdinalMapV1 | `PROVEN_FIXTURE` | Candidate-feature owner; current graph binding open |
| NetworkX / cuGraph parity | `PARTIAL` | Candidate-feature/GPU substrate owners; same current graph snapshot required |
| `semantic_768` | `OWNER_ESTABLISHED / CURRENT_COHORT_BLOCKED` | Existing canonical representation owner; EmbeddingGemma is a runtime detail only when bound by its receipt; current source authority and packet cohort admission remain blocked |
| `latent_256 → latent_128 → latent_64` | `DOWNSTREAM_BLOCKED` | Topology/tensor-residency owners; requires admitted semantic cohort |
| Centroid artifacts | `CONTRACT_PRESENT_POPULATION_BLOCKED` | Tensor-residency owner; derived IDs only |
| BitFrost invalidation | `PRIMITIVE_PROVEN` | ACE/BitFrost owner; live adoption not required by current runtime |
| BitFrost residency warming | `PROVEN_BOUNDED_FIXTURE / LIVE_GET_PROVEN` | ACE/BitFrost owner; live GET is proven, while live warming/adoption remains deferred to a separate residency gate |
| CandidateFeatureMatrix | `DOWNSTREAM_BLOCKED` | Candidate-feature owner; shared ordinal/revision set required |
| DAG parameter materialization | `OPEN` | Adaptive-DAG owner; per-operator artifacts/checksums required |
| ContextManifest / PromptPlan | `DOWNSTREAM` | ACE/DAG owners; requires admitted candidates and parameters |
| Canonical `atlas_packets` writer ownership | `PROVEN` (2026-09-08) | Retrieval-lineage owner; exactly one live identity-creating writer (`semantic-packet-writer.ts::persistCanonicalSemanticPacketEmbedding`), 5 live disjoint metadata mutators, 8 confirmed-dormant writers. No competing identity derivation among live writers. See `parent-atlas-retrieval-lineage-dag-convergence/tasks.md`'s cross-reference entry and `parent-atlas-ace-rlm-bitfrost-integration/tasks.md`'s `PACKET-REGISTRY-WRITER-OWNERSHIP-01*`/`01B` entries for the full 3-round self-corrected evidence trail |
| `atlas_packets.source_revision` column | `MIGRATED / UNPOPULATED` (2026-09-09) | Retrieval-lineage owner; operator decision resolved the migrate-vs-redefine fork in favor of migrating. Column now exists live (nullable text, partial index), verified via a fresh `information_schema.columns` query, all 61,718 existing rows correctly `NULL` — no synthetic backfill performed. Still blocks packet promotion until (a) `semantic-packet-writer.ts` is updated to write real values on new INSERTs and (b) `CURRENT-SOURCE-OWNER-RECONCILIATION-01` resolves what those values should be for backfilling existing rows. Migration: `sveltekit-frontend/drizzle/manual/20260909_atlas_packets_source_revision.sql` |

### Live capability proof (2026-09-05)

`scripts/atlas/prove-workstation-live-capability-v1.mjs` passed with
`LIVE_CAPABILITY_PROVEN`. The proof used an explicit ioredis connection followed
by one GET and immediate disconnect; Valkey returned a natural miss, so the
result is `LIVE_GET_PROVEN`, not a fabricated cache hit. No SET, DEL, ZADD, or
SCAN was issued. The same bounded proof streamed `/v1/chat/completions` from
the observed `ornith-1.5-9b` model at `http://127.0.0.1:8090`, required HTTP
200, buffered SSE records, observed `[DONE]`, and received non-empty content.

Receipt: `docs/reports/workstation-live-capability-proof-v1.json`.
This proves runtime capability only. `canonicalAuthority=false`, production
plan path is false, canonical Postgres/Qdrant/Neo4j writes are zero, cache
writes are false, and proof-artifact filesystem output is explicitly counted.
It does not close source/chunk lineage, current-workspace coverage, semantic
cohort admission, or Workstation production readiness.
| Outcome ledger | `SCHEMA_OPEN` | MCP receipt owner; fresh-install and writer convergence remain separate |
| LSP stable-symbol canonicalization | `OPEN` | Language-resolution owner; observations remain read-only |

### Structural GPU residency ownership

No new cross-cutting OpenSpec owner is created. Ownership remains distributed:

- Structural facts: `parent-atlas-candidate-feature-execution-fabric`
- GPU graph/vector execution: `parent-atlas-gpu-graph-vector-substrate`
- Representation admission: `parent-atlas-topology-representation-admission`
- Centroid/tensor residency: `parent-atlas-tensor-residency-integration`
- ACE/BitFrost residency policy: `parent-atlas-ace-rlm-bitfrost-integration`
- Current source/revision authority: `parent-atlas-retrieval-lineage-dag-convergence`

Workstation milestone: the structural GPU spine is ready only when current
identity is qualified, `GraphOrdinalMapV1` is bound to the current graph,
`semantic_768` cohort admission is proven, CPU/GPU parity shares one graph
revision, centroid artifacts are revision-bound, and residency consumes derived
IDs without creating identity or retrieval votes.

Latest source-authority recheck (2026-09-05): the registry contains 22,604 rows
and 111 workspace bindings, but no selected authoritative source set. The
current 52-row hydration plan has 52 exact revision matches but only 9 content-
hydrated rows, 0 authoritative namespaces, and 0 evidence-span-ready rows.
The current Graphify batch plan remains blocked: 0 exact candidates and 52
revision/content mismatches. This is an upstream source-selection/authority
gap, not permission to manufacture revisions or run broad Graphify.

Owner recheck (2026-09-05): `audit-graphify-run-file-binding-v1.mjs` finds one
`COMPLETED_BOUND` owner, five `COMPLETED_UNBOUND` runs, three
`RUNNING_UNBOUND` runs, and two `RUNNING_BOUND_NOT_TERMINAL` runs.
`audit-current-graphify-source-revision-v1.mjs` still resolves a running run
with zero rows and returns `SOURCE_AUTHORITY_UNAVAILABLE`. The next repair is
therefore selector ownership: choose a completed bound execution explicitly and
prove its coverage against the intended current source set. Do not infer
authority from the running run or rewrite historical Graphify rows.

Selector correction (2026-09-05): `scripts/atlas/audit-current-graphify-source-revision-v1.mjs`
now selects the completed bound owner by an explicit read-only rule when no run is
provided (`COMPLETED_BOUND_OWNER_BY_FILE_COUNT`) and rejects non-terminal runs.
The selected owner is `369e4270-7689-4536-8816-4ec4a5517b3e` with 25,258 rows;
24,885 content hashes match, 370 mismatch, and 3 sources are unavailable.
Result remains `SOURCE_BYTES_NOT_PROVEN`; this improves diagnosis but does not
authorize lineage promotion or repair historical rows.

## Historical checkpoint and deferred-lanes appendix (2026-08-20)

The supplied Phase 6/85 note describes a newer Query Routing V2/PyTorch
EmbeddingGemma classifier tranche, but that tranche is not present in this
checkout. No `query-routing-v2`, `classification_mrl_128`, PyTorch query-router
trainer, or matching OpenSpec was found. The actual local owner remains the
`query-routing-features-v1` neural-routing contract and its existing feature
adapters. Focused validation passed 10/10 across the V1 query-routing,
neural-routing, and RAPIDS capability-probe tests. This proves the existing
feature contract only; it does not prove a PyTorch classifier, MRL classifier
dataset, executor-policy training, or MiniLM retirement. No model training,
Qdrant index creation, Postgres write, Valkey mutation, or retrieval-policy
change occurred.

The existing V1 owner now has a pure revision-qualified classification export
contract. It emits `FEATURES_ONLY` rows until a real normalized 128-d
`classification_mrl_128` vector is supplied, then marks rows
`TRAINING_READY`. The dedicated exporter tests pass 4/4; the earlier combined
exporter/query tranche passed 5/5. No live producer,
training run, or MiniLM replacement is claimed.
Verified tool-training examples can now enter this export only through an
explicit-label adapter; domain, operation, retrieval-needs, and revision
metadata are caller-supplied. Labels are not inferred from tool names or query
text, and the live producer remains unproven.
The fixture harness produced one revision-qualified `FEATURES_ONLY` row and
zero `TRAINING_READY` rows; report:
`docs/reports/query-routing-classification-export-proof.json`.

The existing workflow-loop receipt is now supported by a pure classification
adapter. It accepts only explicit labels/revisions and requires a successful
receipt with schema, provenance, identity, and replay verification before a
row can be marked verified. The workflow loop remains an execution-receipt
owner, not a classifier or EmbeddingGemma inference owner; no live producer is
wired and no training-ready row is claimed.
The live error-agent route was audited separately; its current request contract
does not carry classifier feature/model/prompt/label revisions or an
EmbeddingGemma `classification_mrl_128` vector. Evidence is recorded in
`docs/reports/query-routing-live-producer-audit.json`.

This section is retained as a historical checkpoint. Its percentages and
August 20 claims are not the current promotion status.

## Historical proof-gated status (2026-09-03; superseded by the matrix above)

| Lane | Current state | Next gate |
| --- | --- | --- |
| Replay admission | `PROVEN` — 10,135/10,135 | Preserve scope/checksum |
| Frozen DAG | `PROVEN / FROZEN` — reference checksum retained | Frozen artifact is not the end of topology work; representation admission is separate |
| Graphify source-byte integrity | `PROVEN_BOUND_OWNER / LIFECYCLE_SPLIT` | Additive execution ledger, coordinator, and A/B/C canary |
| Packet/chunk integrity | `PROVEN_PARTIAL` — 15-row canary exact; broader rows remain ambiguous/revision-unproven | Keep unresolved rows excluded; no synthetic lineage |
| Source lineage coverage | `STAGING_ALLOWED / CANONICAL_ADMISSION_BLOCKED` — incomplete enrichment may be stored with honest nulls; fresh packet preflight has 0 qualified promotion candidates | Store observations, run bounded NLP passes, then resolve source-selection/namespace/revision authority before canonical apply |
| Staged observation ranking | `ALLOWED / NON-CANONICAL` | Rank only within a checksum- and producer-qualified scope; mark older records `SUPERSEDED` only with an exact replacement receipt |
| NLP observation receipts | `EXISTING OWNER` — `analysis_pass_results`; legacy importer remains staged | Reuse append-only analysis receipts; update the Gemma4 importer before current Ornith outputs can be ranked or supersede anything |
| Incomplete NLP metadata | `STAGEABLE` — `source_ref`, `source_revision`, and `workspace_revision` may remain `null`; `packet_key` remains required | Run NLP receipts first; defer canonical integration events until source identity is proven |
| Analysis-pass staging contract | `PROVEN_FIXTURE` — 4/4 focused identity tests | Run a bounded NLP batch only after selecting an explicit staged input scope |
| Source/chunk CandidateOrdinal | `PROVEN_CANARY` — 15 rows | Expand exact identity cohort to 128, then 768; do not reuse these ordinals for tasks |
| TaskCard CandidateOrdinal | `BOUNDED_SCRATCH_READBACK_PROVEN / PERSISTENCE_NOT_AUTHORIZED` — fresh 10,660-card corpus; deterministic first-128 map serialized/read back; 94 source task files rehashed with 0 mismatches; 26/26 focused tests and project type-check pass; `canonicalAuthority=false` | Keep packet ordinal consumers unchanged. Task semantic indexing remains gated on model receipt, task/evidence join, and EvidenceCard owner proof; no vector or canonical-store writes were performed |
| CandidateFeatureMatrix | `PROVEN_CANARY` — 15 rows / 25 features; graph A/B replay | Scale only with the same ordinal checksum; global promotion remains blocked |
| Representation DAG | `OPEN` — `semantic_768 → latent_256 → latent_128 → latent_64` | Bind parent representation revision and derived-view checksums |
| Hot / warm / cold residency | `DESIGN_ALIGNED / READBACK_OPEN` | Prove representation-ledger readback before default promotion |
| Workboard cold-artifact canary | `BLOCKED_NO_REVIEWED_SUPERSESSION / HISTORICAL_COPY_ONLY` — fresh isolated rebuild has 0 confirmed supersessions and 0 archive candidates. The 2026-10-03 receipt records a successful copy/readback of the Playwright report at 3,775 bytes and SHA-256 `f0408c3e…`; the current source is 4,051 bytes with SHA-256 `4b25e644…`, so that receipt is not proof for the current revision. The receipt says `archiveEligible=false`, `mutationAuthorized=false`, and `writesPerformed=true`; do not repeat its write path or treat it as authorization. | Keep 2.3 open. Require an exact reviewed successor and current-source-bound manifest before any new canary; separately review the old receipt’s mutation/authorization discrepancy. Never move/delete local sources in this gate |
| Playwright role selection | `PARTIAL / ISOLATED_PROBE_BLOCKED` — the screen-reader probe exposed and fixed a type-only runtime import defect, then could not proceed because `127.0.0.1:5173` did not respond. The test failed before browser navigation; no app behavior is proven. | Rerun only the screen-reader case against an already-running controlled app, with output redirected; do not launch the general config or mutating accessibility scenarios |
| Supersession receipt validation | `CONTRACT_TESTED / CURRENT_REPLACEMENT_EVIDENCE_ABSENT` — focused triage suite passes 8/8, including stale/tampered/missing-evidence/multiple-successor/cycle rejection. Workstation text-only keyword matches now remain `SUPERSESSION_REVIEW_REQUIRED`, with no generic evidence refs; pure classifier tests pass 3/3. No current reviewed successor receipt or lifecycle readback is available. | Freeze the validator; obtain exact reviewed predecessor/successor evidence before any suppression or cold archive work; do not regenerate the shared Workboard report until an isolated output path is available |
| Cold-manifest write accounting | `FIXED_IN_BUILDER / HISTORICAL_RECEIPT_UNRESOLVED` — the pure manifest builder now reports `verifiedColdCopies` separately and always reports `archiveWrites=false` / `writesPerformed=false`; 10 focused tests pass. The 2026-10-03 receipt predates this correction and is not rewritten. | Keep the old write/authorization discrepancy under review; this fix does not authorize or prove a new SeaweedFS operation |
| DAG parameter materialization | `OPEN` — generic bound arguments remain | Per-operator `ParameterArtifactV1` and checksum proof |
| Ranking | Diagnostic only | Held-out Recall/MRR/NDCG |
| Valkey prefill | Infrastructure exists | Deterministic MISS → HIT proof |
| Live repair DAG | Not promotion-proven | One bounded real execution |
| Neural DAG | `CHALLENGER_NOT_PROMOTED` | Validated inputs → parity → held-out evaluation |
| Package promotion | Deferred correctly | Complete `scripts/atlas` proof gates first |

## Historical canary checkpoint (2026-08-28; superseded by the 2026-09-03 table above)

The 15-row Workstation V1 canary was proven end-to-end at that checkpoint. This closes the
canary only; it does not close the full Parent Atlas phases or promote the
global corpus.

| Gate | Status | Evidence / remaining work |
| --- | --- | --- |
| Exact packet → chunk bridge | `PROVEN_PARTIAL` | 15 exact; 74 source-only ambiguous; 243 revision-unproven |
| Lineage-qualified CandidateOrdinal canary | `PROVEN` | 15 candidates; checksum `86fee5d38619...`; no synthetic revisions |
| Semantic 768 canary | `PROVEN` | 15/15 current vectors bound and read back |
| Golden retrieval | `PROVEN` | 15 hits; exact replay identical |
| ContextManifest V1 | `PROVEN_CANARY` | Stable checksum `b6e19968ad9d...`; scale proof remains |
| Frozen DAG validator | `PROVEN_FIXTURE` | Live execution and execution receipts remain open |
| Workstation V1 | `PROVEN_CANARY` | Read-only canary; not full-corpus promotion |
| Full source namespace parity | `BLOCKED` | Exact/approved-alias parity across Postgres, Graphify, and Qdrant remains open |
| Current relationship corpus | `EMPTY/BLOCKED` | Do not manufacture `relationshipGraphRevision` |
| CandidateOrdinal at 128/768 scale | `NOT_PROVEN` | Expand only exact lineage-qualified rows |
| LSP/compiler semantic graph | `READ_ONLY_PROVEN` | Stable-symbol canonicalization and snapshot remain open |
| Domain classification | `WIRED/POPULATED` | `primary_domain`/membership authority still unresolved |
| FTS / lexical lane | `WIRED_PARTIAL` | Identity coverage and signal-density gates remain open |
| Qdrant packet fan-out | `IDENTITY_UNPROVEN` | 4,351 fan-out groups; revision-qualified promotion is blocked |
| Valkey/BitFrost | `OPTIONAL_PARTIAL` | V1 can bypass cache; MISS/HIT/invalidation replay remains open |
| GPU/8098 | `PARALLEL_NOT_PROMOTED` | Environment and same-corpus parity remain open |
| Neural ranking / DAG decoder | `CHALLENGER_NOT_PROMOTED` | Requires held-out corpus and live validated inputs |

### Historical active TODO (superseded by OpenSpec authority)

- [ ] **GRAPHIFY-EXECUTION-LEDGER-SCHEMA-02** — validate the canonical additive
  `graphify_executions` / `graphify_execution_files` / `graphify_execution_stages` draft in an
  isolated database. Keep `workspaceRevision` as exact source-manifest identity and use a fresh
  `executionId` for every attempt. Do not apply to the live database yet.
- [ ] **GRAPHIFY-DAILY-COORDINATOR-01** — after schema proof, add the dedicated session-lock
  coordinator, fresh source selection, immutable execution membership, heartbeat, terminal status,
  and independent readback. Do not route through `graphify_runs` as attempt identity.
- [ ] **GRAPHIFY-DAILY-CANARY-02** — prove A/B identical-byte executions share the workspace
  revision but have distinct execution IDs, then C changes one source and produces a new revision.
- [ ] **SOURCE-EVIDENCE-AUTHORITY-01** — resolve the 52 exact Graphify source-revision matches:
  only 9 are content-hydrated, 0 have authoritative namespaces, and 0 are evidence-span/classifier
  ready. Reuse existing owners; do not create a second chunk store or promote content without
  explicit source-revision and namespace binding. Evidence:
  `docs/reports/current-source-evidence-hydration-v1.json`.
- [ ] **SOURCE-REGISTRY-OWNER-JOIN-01** — reconcile the existing 22,604-row
  `atlas_source_refs` registry with the 111 workspace bindings; the current source plan selects
  0 rows and proves 0 exact registry/binding key matches. Add no registry or copy revisions until
  the owner join and namespace authority are explicit. Evidence:
  `docs/reports/current-source-registry-contract-v1.json`.
- [ ] **SOURCE-LINEAGE-OWNER-READBACK-01** — reuse `public.graphify_files` as the existing
  schema-level owner for `source_ref`, `source_revision`, `content_hash`, and `workspace_revision`
  (25,317 rows present), then prove the active selection and namespace join. Schema presence alone
  does not authorize packet materialization. Evidence:
  `docs/reports/live-source-lineage-table-audit.json`.
- [ ] **CURRENT-GRAPHIFY-BATCH-PLAN-REVIEW-01** — the existing planner selects 52 bound sources,
  but exact readback is 0/52 and all 52 are revision/content mismatches. Its status now correctly
  remains `CURRENT_GRAPHIFY_BATCH_PLAN_BLOCKED_REVIEW`; no apply path was invoked. Evidence:
  `docs/reports/current-source-graphify-batch-plan-v1.json`.
- [x] Prove exact packet → chunk bridge for the current 15-row canary.
- [x] Produce a real 15-row `CandidateOrdinalMapV1` through the canonical owner.
- [x] Prove semantic_768 exact retrieval and deterministic ContextManifest replay.
- [ ] Extend the exact lineage cohort to 128, then 768; never fill with aliases,
  basename matches, synthetic revisions, or Qdrant-only identity.
- [ ] Implement `SourceRefNamespaceReconciliationV1` across the admitted
  manifest, PostgreSQL chunks, Graphify, and Qdrant payloads.
- [ ] Resolve the 74 ambiguous chunk mappings and 243 revision-unproven rows
  through explicit source/content evidence or keep them excluded.
- [ ] Complete current semantic_768 coverage for the expanded exact cohort and
  prove model, representation, and vector revisions.
- [ ] Prove `CandidateFeatureMatrixManifestV1` identity parity before graph,
  centroid, GPU, or neural features are admitted.
- [ ] Keep graph features absent in V1 when the current relationship corpus is
  empty; implement current relationship production as a separate V1.1 gate.
- [ ] Complete compiler-semantic/LSP stable-symbol canonicalization and derive
  `CompilerSemanticGraphRevisionV1`.
- [ ] Finish lexical field coverage and canonical identity binding; do not add a
  second inverse-BM25 owner.
- [ ] Reconcile Qdrant packet fan-out by exact packet/chunk identity and
  revision-qualified payloads; no bulk fan-out promotion yet.
- [ ] Repair the latent producer before topology admission: the current
  `scripts/atlas/backfill-latent-vectors.mjs` computes `768 → 128 → 64` and
  writes FP32 `latent_64`, but can update by Qdrant point ID, packet key, or
  source ref and uses a numeric epoch as the representation revision. Existing
  latent rows remain diagnostic until exact chunk identity, current
  `semantic_768` input, model/parameter digest, workspace/source revisions,
  candidate snapshot, and ordinal checksum are persisted and read back.
- [x] Add a read-only latent producer contract audit; current result is
  `PRODUCER_CONTRACT_INCOMPLETE` with promotion disabled. Report:
  `docs/reports/latent-producer-contract-v1.json`.
- [x] Add typed `RepresentationArtifactV1` admission schema and focused tests;
  the latent backfill still needs adaptation to emit and read back this
  contract before topology promotion.
- [x] Align the nested latent family: `latent_256` is the physical learned
  representation and existing indexed storage owner; `latent_128` and
  `latent_64` are derived views, not separate learned/table authorities.
  Registry admission draft:
  `sveltekit-frontend/drizzle/manual/20260903_nested_latent_representation_registry_v1.sql`.
- [x] Run the read-only latent identity audit and bounded derivation check.
  The 8-row CUDA derivation sample matched (`maxAbsoluteError` about
  `5.18e-7`), but the broader representation ledger is absent, sampled Qdrant
  payloads lack source/workspace revisions, and legacy latent rows remain
  diagnostic-only. Receipt: `docs/reports/latent-representation-identity-audit-2026-09-03.json`.
- [x] Verify live dimension coverage: `latent_256` has `55,169` populated rows
  and HNSW/checkpoint indexes; `latent_128` has no independent column. The
  representation registry is not live because its migration remains unapplied.
- [x] Audit registry migration duplication: the nested draft matches the
  original `0152_atlas_representations_registry.sql`; the separately named
  revised candidate has an incompatible column contract and transaction-invalid
  `CREATE INDEX CONCURRENTLY` statements. Neither is journaled or applied.
  Receipt: `docs/reports/latent-dimension-coverage-audit-2026-09-03.json`.
- [x] Add the read-only latent canary plan for the 15-row CandidateOrdinal
  cohort; it remains `BLOCKED_LEGACY_LATENT_PROVENANCE` until the producer is
  repaired.
- [x] Guard the legacy latent backfill so ordinary `--apply` is blocked;
  diagnostic persistence requires an explicit `--legacy-unsafe-apply` flag.
- [ ] Run one bounded read-only `TypedRepairDagV1` execution and link its
  `ExecutionReceiptV1` to validation, evidence, and ContextManifest checksums.
- [ ] Run Valkey bypass first; later prove deterministic MISS → COMPUTE → HIT,
  invalidation, expiry, eviction, and canonical reconstruction.
- [ ] Keep 8095 as CPU structural evidence and 8098 as optional accelerator;
  prove GPU environment and same-corpus parity independently.
- [ ] Train/promote neural ranking or DAG decoding only after the qualified
  corpus and held-out evaluation gates pass.
- [ ] Promote packages only after the full replay receipt, not after the canary.

### V1 completion boundary

```text
15 exact lineage rows
  → CandidateOrdinalMapV1
  → semantic_768 exact retrieval
  → deterministic ContextManifestV1
  → frozen validator
  → bounded read-only DAG execution
  → one linked ExecutionReceiptV1
  → WORKSTATION_V1_PROVEN
```

The global 61k-source corpus, current relationship graph, Qdrant fan-out,
LSP graph, GPU parity, Valkey replay, learned ranking, and package promotion
remain later gates. They must not be silently represented as complete because
the 15-row canary is green.

### Full-lane review reconciliation (2026-08-28)

The before-fan-out checklist is not complete. Current evidence is:

- Latent representation audit: schema/vector checks pass, but source-version
  join and representation ledger remain `NOT_PROVEN`; legacy transport encoding
  remains only `PARTIAL_PROVEN`.
- SOM join audit: 2,665/32,310 assignments match canonical PostgreSQL identity
  (`8.25%`); unmatched assignments remain historical/unresolved.
- Qdrant fan-out: 109,129 points and 9,317 packet keys, but zero
  `VALID_REVISIONED_CHUNK_FANOUT` groups; chunk ordinal coverage is `0` and
  conflicts/revision-unproven rows remain excluded.
- Representation check: 3/3 selected rows have 768 vectors, but all packet
  `representation_revision` values are `0`; this is legacy packet metadata and
  is not the semantic authority. The lineage-aware semantic cohort audit
  separately proves the 15-row canary 15/15 through exact chunk rows and
  producer metadata.
- Latent canary audit: 15/15 packet rows found, but 15/15 are
  `LEGACY_LATENT_IDENTITY_UNPROVEN`; no current latent producer/representation
  ledger is admitted for routing.
- BitFrost: focused policy tests pass, but live TTL, invalidation, stream,
  cleanup, and `atlas_context` readback are not proven.
- Grounded extraction: transport/alignment is partial; three-run deterministic
  exact grounding remains unproven.
- Higher-hop audit: retired-table failure is fixed; current read-only coverage
  is partial, with glyph records absent and Neo4j coverage incomplete.

Therefore the next full-lane order remains:

```text
semantic_768 representation revision
  → exact CandidateOrdinal cohort
  → latent/SOM identity parity
  → PostgreSQL eligibility bitmap
  → Qdrant/cuVS filter parity
  → bounded topology fan-out
```

Do not run broad topology/Qdrant fan-out or promote latent/SOM routing until
the representation and CandidateOrdinal revisions are bound.

### Fan-out and ACE convergence gap (2026-08-28)

The repository already contains ACE packet assembly, lexical/domain evidence,
bounded KNN multihop synthesis, prefill artifact identity, recommendation
lanes, and daily Graphify board wiring. The missing piece is their shared,
revision-qualified admission envelope before DAG prefill:

```text
CandidateOrdinalMapV1
  + source/packet/chunk identity
  + semantic_768 binding
  + structural AST/CST observations
  + compiler/LSP resolutions when available
  + approved relationship/ontology evidence
  + lexical keyword/FTS evidence
  + bounded multihop edges
  + optional latent/SOM/topology features
        ↓
FanoutEvidenceBundleV1
        ↓
deterministic summary/concatenation + token budget
        ↓
ContextManifestV1 / PrefillArtifactV1
        ↓
KernelDagCandidateV1
```

Remaining gates before broad fan-out:

- exact source/chunk/packet identity parity across PostgreSQL, Graphify,
  Qdrant, and the 8095 structural observations;
- per-field metadata/keyword extraction with source spans, extractor revision,
  and content digest; current ACE assembly still consumes optional JSONB fields
  and does not itself prove freshness;
- deterministic multihop admission: bounded depth, edge-policy revision,
  visited-set checksum, stable ordering, and source/revision validation;
- one lexical owner: PostgreSQL FTS is the current baseline; inverse-BM25 or
  Qdrant sparse BM25 remains a challenger until its index, IDF revision, and
  parity receipt exist;
- Ewin-Tang/low-rank recommendations must remain derived scores with a
  producer/feature revision, never a second retrieval or fusion authority;
- deterministic summary concatenation: ordered evidence, deduplication,
  token budget, truncation policy, tokenizer revision, and final checksum;
- ACE/BitFrost readback: uncached and cached manifests must match, with
  revision-qualified keys and canonical reconstruction on miss/expiry/eviction;
- daily Graphify control-plane proof: completed run, executor receipt, and
  projection readback before treating the full tracked corpus as indexed.

The 15-row semantic retrieval canary does not prove these full-lane gates. It
proves only exact semantic retrieval, CandidateOrdinal binding, and stable
ContextManifest replay for that bounded cohort.

The typed `FanoutEvidenceBundleV1` envelope is now implemented and focused
tested. It remains a derived, non-authoritative assembly artifact; it does not
promote evidence, create relationships, or authorize DAG execution.

The pure `FanoutContextCompilerV1` adapter is also implemented and tested. It
enforces ordered evidence references, explicit tokenizer revision, and the
bundle token budget before producing a manifest-compatible context payload.

The ACE adapter is now implemented and tested as a pure normalization step. It
maps existing lexical and `used_concepts` fields into revision-bound evidence,
but it does not infer source spans or promote ontology claims. Span-grounded
LangExtract/structural evidence must still be supplied by their own lanes.

The grounded-evidence adapter is now implemented and tested. It admits
Tree-sitter/compiler/LangExtract-style evidence only when the declared byte
range reproduces the declared extraction text exactly.

Current critical path:

```text
source coverage / lineage
  → LineageQualifiedCandidateOrdinalMapV1
  → CandidateFeatureMatrix
  → held-out ranking
  → deterministic Valkey replay
  → ContextManifest
  → bounded frozen-DAG execution
  → neural decoder evaluation
  → packages/atlas* promotion
```

### Independent graph revision domains

Keep these revisions independent. Tree-sitter/chunker changes affect only
`astGraphRevision`; compiler configuration or LSP resolution changes affect
`compilerSemanticGraphRevision`; ontology and Feature Intelligence changes
affect `relationshipGraphRevision`.

```text
AstStructuralGraphSnapshot
  astGraphRevision
        +
CompilerSemanticGraphSnapshot
  compilerSemanticGraphRevision
        +
RelationshipGraphSnapshot
  relationshipGraphRevision
        +
LineageQualifiedCandidateOrdinalMap
        ↓
CompositeGraphProjectionV1
```

The LSP contract is now `PROVEN_FIXTURE_AND_LIVE_READ_ONLY`: TypeScript and
Svelte language servers answered bounded hover/definition requests without
writes. Its results remain evidence until stable-symbol canonicalization and a
compiler-semantic graph snapshot are independently proven.

### CandidateOrdinal feature/GPU ABI

Before cuVS, cuGraph, centroid routing, or neural feature tensors consume a
candidate, prove one identity bundle:

```text
CandidateOrdinal
  ↔ packet_key
  ↔ tree_node_id
  ↔ symbol_version_id
  ↔ stable_symbol_id
  ↔ sourceRef/sourceRevision
  ↔ workspaceRevision
  ↔ observation feature row
  ↔ eligible AnalysisPassResult set
```

The matrix values remain derived. The identity manifest carries
`candidateSnapshotRevision`, `ordinalMapChecksum`, `astGraphRevision`,
`compilerSemanticGraphRevision`, `relationshipGraphRevision`,
`semanticRevision`, and `featureRevision`. GPU/internal row IDs and Qdrant
point IDs must resolve back through this manifest before they can affect
ranking or ACE.

## Historical completion estimates (2026-08-20)

The percentages below are historical planning estimates. They are not
substitutes for the explicit `PROVEN`, `PASS`, `DEGRADED`, or `NOT_PROVEN`
gates above.

## Current completion view

| Lane | Estimate | Current evidence | Next gate |
| --- | ---: | --- | --- |
| Runtime startup and service ownership | 90% | TurboQuant `:8090`, Valkey, Qdrant, Postgres, Ollama, Bifrost, and TRACE MCP are healthy; Topology Search and TurboVec remain soft dependencies | Keep soft dependencies explicit; avoid duplicate owners |
| Chat generation | 85% | llama-server `hforf.gguf` on `:8090` is the chat authority and session model is discoverable | Complete bounded OpenCode/Ornith sequential replay proof |
| Embeddings | 90% | Ollama is the current embedding owner; chat does not use Ollama | Keep embedding and chat URLs separate; add ONNX only as a later measured option |
| Valkey/Redis hot state | 90% | Valkey auth, hot-vector index, and OpenCode rule seed are proven | Continue receipt/readback coverage where a live caller needs it |

### Concept Fabric inventory (2026-09-04)

The read-only owner inventory is recorded in
`docs/reports/parent-atlas-concept-fabric-audit-v1.json` and is generated by
`scripts/atlas/audit-parent-atlas-concept-fabric-v1.mjs`. It confirms that the
repository already has the `.okf`/Zod schema layer, domain/concept contracts,
source/chunk and AST/LangExtract observers, retrieval/graph projections,
ACE/prefill, BitFrost/Valkey, DAG/synthesis, and language-resolution helpers.
The remaining work is bridge proof: incremental directory indexing, revision-sealed
external evidence, per-operator DAG parameters, strict ACE source ownership,
cache readback, and cross-engine language parity. No database, projection, cache,
external crawl, or LLM writes are implied by this inventory.
| Process packets | 100% | Dense `content` 768 Qdrant write/readback and ContextManifest receipt are proven | Performance follow-up only; no correctness blocker |
| Graph Phase 3–5 | 100% | DB/tool/endpoint/cache projections are proven against current extraction artifacts | Preserve dynamic extraction-count invariants |
| Graph Phase 6 | 85% | Bounded dry-run and local trace simulation proven | Keep live multi-store write mode separately gated |
| AST sidecar GPH-07–16 | 82% | `GraphifyStructuralMaterializer → AstProvider → 8095` is contract-tested and `PROVEN_WITH_LIVE_8095`; native provenance, identity-path gating, failure isolation, and bounded incremental/tombstone proofs are complete | Wire the owner into live `graphify:daily` and emit the production Graphify receipt |
| Compiler-semantic/LSP lane | `PROVEN_FIXTURE_AND_LIVE_READ_ONLY` | TypeScript and Svelte language servers answered bounded read-only hover/definition requests; LSP observations remain revision-checked and non-canonical | Prove stable-symbol canonicalization and derive a production compiler-semantic graph snapshot |
| Canonical identity RF4 | 70% | Resolver contract and degraded backend-ID fallback exist | Complete one live candidate acceptance proof |
| RF5 within-lane dedup | 40% | Design is defined; full live fusion proof is not complete | One canonical entity, one logical lane, one vote |
| Retrieval → ContextManifest | 65% | Process membership and manifest contracts exist; full grounded runtime loop is not proven | Runtime process retrieval and manifest round trip |
| Grounded execution / receipts | 45% | Worker router and Kanban v1 are wired; end-to-end receipt feedback is not proven | Claim/runId → worker → ExecutionReceipt → validation |
| GPU/RAPIDS sidecar | 58% | 8098 is the separate accelerator owner; CPU NumPy ↔ cuVS cosine parity is proven on a deterministic 64×768 fixture (`docs/reports/cuvs-cosine-768-proof-v1.json`), but same-corpus identity parity remains open | GPU environment receipt, Qdrant oracle comparison, and CandidateOrdinal ABI; CAGRA remains quarantined |
| TensorRT/LibTorch native lane | 40% | CUDA/TensorRT/LibTorch sources and OpenSpecs remain present | Build, backend identity, and runtime execution proofs |
| Performance lane | 25% | simdjson and multi-threading are candidates, not active architecture | Benchmark current bottleneck before promotion |

**Historical heuristic estimate: 68%.** This is retained for context only.

## Explicitly not deleted

The following remain in the repository or their dedicated runtime definitions:

- PyTorch and LibTorch integration sources
- `python/atlas_rapids_sidecar.py`
- `docker/cuvs-grpc/`
- RAPIDS/cuVS/cuGraph/CAGRA capability detection
- CUDA/TensorRT Dockerfiles and launch scripts
- simdjson bridge sources
- Redis/Valkey integration and hot-vector provisioning

The lightweight `miniforge-nlp-sidecar` intentionally does not install PyTorch, cuVS, cuGraph, CAGRA, or CuPy. Its current capability result is `false` for those optional packages and `true` for NetworkX and treesitter-chunker. That is deferred capability, not deletion.

## Parallel accelerator track

The 8098 environment can be proven in parallel with the identity/revision
spine. Environment proof grants no canonical, ranking, or graph authority and
must not block AST correctness or the workstation control plane.

1. GPU-05/06/08: freeze a reproducible WSL2/Linux 8098 environment and emit
   `GpuPythonEnvironmentReceiptV1` with Python, NumPy 2.x, CuPy 14.0.1+,
   PyTorch, RAPIDS, CUDA, device, image digest, tensor smoke, and tiny cuVS
   exact-KNN smoke. Python 3.14 normal builds are a current experiment;
   free-threaded Python remains quarantined as a challenger.
2. Multi-threaded extraction determinism for the upstream treesitter-chunker
   capability; preserve canonical ordering and receipts. This is an Atlas
   determinism gate, not GPU ownership.
3. simdjson/Sonic benchmark against the current parser before any promotion.
4. TensorRT/LibTorch backend build and live execution proof, including
   engine/context/stream ownership, memory limits, sticky-error policy, and
   process isolation.
5. Dedicated RAPIDS/cuVS sidecar health, exact-KNN oracle, and identity parity proof — exact live fixture now proven; same-corpus comparison remains open.
6. CAGRA benchmark only after the recorded architecture decision is explicitly revised; it remains quarantined.
7. Redis/Valkey cache warming and TTL policy expansion after current packet usage and rebuild-cost telemetry exists.
8. ONNX embedding lane only as an explicit alternative to the current Ollama embedding owner; never mix it with llama-server chat ownership.

### Structural and accelerator sidecar ownership

`8095` and `8098` are separate runtimes:

- `8095`: Python structural analysis sidecar; treesitter-chunker, AST spans,
  hierarchy, symbols, calls/imports/exports, incremental extraction, and
  structural evidence receipts. It does not own canonical IDs, revisions,
  Qdrant, ranking, CUDA, cuGraph, or CAGRA.
- `8098`: reproducible RAPIDS accelerator sidecar; PyTorch, cuVS, cuGraph,
  CuPy/RMM, and later TensorRT experiments. It consumes revision-qualified
  inputs and returns derived results keyed back through CandidateOrdinal. It
  does not own AST identity, Postgres truth, Qdrant truth, or RRF.

The next accelerator environment gate is `GpuPythonEnvironmentReceiptV1`:
Python, NumPy, CuPy, PyTorch, CUDA, cuVS, cuGraph, cuDF, device identity,
compute capability, image/environment digest, tensor smoke, and tiny cuVS
exact-KNN smoke. RAPIDS 26.08 platform support for Python 3.14 does not
authorize moving the full extension stack; the complete extension matrix must
be proven first, and free-threaded Python remains quarantined.

The latest read-only readiness audit separates the live lanes: WSL2 RAPIDS is
reachable with cuGraph/cuVS/nx-cugraph `26.06.00`, while the Windows `.venv`
PyTorch build reports `cudaAvailable: false`; the native TensorRT bridge and
TensorRT environments are absent. Therefore RAPIDS topology capability is
`PROVEN`, but the unified GPU pipeline remains `NOT_READY` until the intended
8098 environment records CUDA tensor and cuVS smoke results.

### Current GPU-EXP-12 workstation alignment (2026-09-01)

The intended numerical proving environment is the WSL2 conda environment,
not the Windows application `.venv` and not the ignored temporary
`.tmp/langextract-1.6-probe` environment:

- Python: `/home/james/miniforge3/envs/atlas-rapids-cu13/bin/python`
- PyTorch: `2.13.0+cu130`; CUDA available on the RTX 3060 Ti
- Pydantic: `2.13.4` in the same environment for typed receipts/adapters
- LDR: `ldr-mcp` health passed with four tools; research remains bounded,
  read-only context and is not an identity or GPU authority
- GPU-EXP-12: **PARTIAL / bounded proven** via
  `docs/reports/candidate-feature-gpu-residency-proof-v4.json`

The proof establishes pinned staging, one H2D transfer, two resident reuses,
ordinal/feature parity, explicit release, and blocked post-release access. It
does not establish measured VRAM-pressure eviction. PostgreSQL remains the
canonical identity store; WSL2/PyTorch is the numerical executor; LDR/Pydantic
are typed orchestration/evidence helpers. None of these lanes may promote
identity, alter canonical data, or bypass the CandidateOrdinal checksums.

Upstream treesitter-chunker parallel APIs make extraction concurrency an
existing capability, not an Atlas proof. Before `GPU-16`, compare workers
1/2/4/8 for identical sorted chunks, boundaries, metadata, edges, and
evidence checksum.

Deferred lane policy:

- NetworkX remains the CPU oracle/compiler for the frozen execution DAG;
  cuGraph/nx-cugraph is a derived large-graph analytics executor where its
  supported operations apply. Do not reopen DAG topology work for GPU parity.
- The sparse lane is a challenger evaluation among PostgreSQL lexical,
  Qdrant BM25, experimental BM42, SPLADE, and miniCOIL. The legacy
  `lexical_v1` log-TF codec is not BM25 or BM42, and no sparse promotion is
  authorized without labeled ranking and identity-parity evidence.
- DSpark and speculative decoding are serving-performance experiments only;
  benchmark target compatibility, tool/reasoning parity, latency, and VRAM
  after lineage, ranking, cache, and bounded execution gates.

## Safe execution order

```text
GPH-13 AST parity corpus
  → GPH-14 determinism and line-shift proof
  → GPH-15 parse-failure isolation
  → LSP-01 server/project/capability receipt
  → LSP-02 negotiated position-encoding byte proof
  → LSP-03 read-only definition/reference synthesis
  → CompilerSemanticGraphRevisionV1
  → Graphify replacement integration
  → RF4 live identity acceptance
  → RF5 canonical within-lane dedup
  → process-aware retrieval and ContextManifest runtime proof
  → worker claim/runId and ExecutionReceipt
  → validation outcome feedback
  → SymbolFeatureAlignmentV1
  → LineageQualifiedCandidateOrdinalMapV1
  → CandidateFeatureMatrixManifestV1
  → CompositeGraphProjectionV1
  → GpuPythonEnvironmentReceiptV1  [parallel P0-B]
  → cuVS exact and graph-revision parity
  → filter/metric parity and GPU ordinal ABI
  → benchmark-gated GPU/performance promotion
```

Do not mark `ast-extractor.ts` `SUPERSEDED` until the replacement owner, parity, Graphify reachability, and canonical identity gates are all proven.

## Graphify and ANN ownership boundary

GPU graph parity is split by revision domain; there is no single universal
`graphRevision`:

- `GPU-12A`: AST parity under `astGraphRevision`.
- `GPU-12B`: compiler-semantic parity under `compilerSemanticGraphRevision`.
- `GPU-12C`: KAG/Feature Intelligence parity under
  `relationshipGraphRevision`.
- `GPU-12D`: composite projection parity over all three graph revisions plus
  `candidateSnapshotRevision` and `ordinalMapChecksum`.

The accelerator track is intentionally separate from candidate identity:

```text
P0-A  canonical source/revision spine
      → CandidateOrdinalMapV1
      → feature and graph manifests

P0-B  WSL2/Linux 8098 environment
      → GpuPythonEnvironmentReceiptV1
      → exact cuVS smoke

P1    same-corpus proof
      CandidateOrdinalMapV1 + GpuPythonEnvironmentReceiptV1
      → GPU-09 exact semantic_768 comparison
```

`CandidateOrdinalMapV1` owns only candidate identity coordinates:
`workspaceRevision`, `candidateSnapshotRevision`, `ordinalMapChecksum`, and
candidate rows. Graph feature revisions belong to
`CandidateFeatureMatrixManifestV1` and `CompositeGraphProjectionV1`, not to the
ordinal map itself.

Multithreaded extraction is gated by incremental reparse, changed-range,
included-range, and copy-per-thread parity proofs before `GPU-16` benchmarking.

### Three-plane model

```text
TRUTH              Postgres + canonical graph + grounded observations
RETRIEVAL          Qdrant + cuVS/CAGRA + lexical retrieval + graph expansion
MEMORY/ROUTING     Valkey/BitFrost + KMeans/SOM + ACE/context cache
```

KMeans is coarse routing, KNN/CAGRA is nearest-neighbor retrieval, graph and
hypergraph expansion are bounded evidence expansion, and SOM is optional
topology-aware routing. They are not separate truth or fusion owners.

Runtime temperature controls retrieval breadth only:

```text
HOT   Valkey packets, ACE cards, centroid hints, cached candidate lists
WARM  Qdrant dense, approved lexical executor, bounded graph expansion
COLD  Postgres/source reconstruction, Arrow/mmap snapshots, broad evidence
```

Nested latent residency is dimension-specific and remains derived from one
`latent_256` parent artifact:

| Tier | Preferred representation | Purpose | Admission requirement |
| --- | --- | --- | --- |
| COLD | `semantic_768` FP32 / canonical source | reconstruction, exact retrieval, re-derivation | authoritative source and representation revisions |
| WARM | `latent_256` `halfvec(256)` | bounded diversity/reranking and GPU candidate work | exact `RepresentationArtifactV1` and checkpoint checksum |
| HOT | derived `latent_128` or `latent_64` | compact routing/residency hints | parent `latent_256` revision plus derived checksum |

This is a residency choice, not a new retrieval vote. `latent_128` and
`latent_64` may be materialized in an approved hot buffer or cache, but their
identity must derive from the same `latent_256` artifact. Valkey stores only
revision-qualified references or bounded payloads; PostgreSQL remains the
durable representation and provenance owner.

The current Qdrant collection is dense-only. The WARM sparse branch remains
deferred until a sparse BM42 schema and identity round trip are proven.
The latest read-only sparse source audit found 52,417 source rows and 52,380
rows with text and dense embeddings, but no proven SPLADE/miniCOIL/BM42 runtime
owner or sparse projection. Its status remains `RUNTIME_PROOF_PENDING`; this
source census does not authorize a sparse collection or index write.
The corrected sparse discovery scan found 823 keyword-bearing files, existing
`lexical_v1`/BM42/Qdrant contract surfaces, and only reference-level
miniCOIL/SPLADE mentions. The earlier zero-hit result was a scanner defect, not
evidence that the repository was empty. Sparse owner consolidation must precede
any new encoder or collection work.
The duplicate Qdrant BM42 adapter was also corrected to identify its actual
legacy hashed FNV-1a/log-TF codec. It now emits sparse-lane metadata with
`is_true_qdrant_bm42: false`; the historical physical field name remains only
for compatibility. No collection or retrieval policy changed.
The sparse package commands were also corrected to point at their actual local
stage owners. A read-only 500-row vocabulary sample now runs and produces
4,369 `lexical_v1` tokens, but remains `RUNTIME_PROOF_PENDING`; it did not write
the vocabulary table or any vector projection.
The bounded sample also corrected a misleading `bm25_v1` weighting label: its
actual implementation is hashed log-TF without IDF, now reported as
`legacy_code_aware_logtf_v1`. It is not a BM25/BM42/SPLADE/miniCOIL proof.
The bounded shadow collection plan also passes in dry-run mode for the
allowlisted `codebase_chunks_sparse_test_v1` target with dense `content` 768
and sparse `lexical_v1`; `apply=false`, so no Qdrant collection was created.
The readback verifier was corrected to target the shadow collection and inspect
bounded point vectors rather than the canonical dense collection. The existing
shadow returned 10/10 dense and 10/10 `lexical_v1` sparse samples. This proves
projection shape only; the sparse algorithm remains legacy log-TF, not proven
BM42/SPLADE/miniCOIL.
The self-query also returned 10 points, but this is execution evidence only;
the corrected receipt records `QUERY_EXECUTED_QUALITY_NOT_PROVEN` because no
ground-truth recall or MRR set was supplied.
The RRF ablation command currently emits a pending evaluation ledger only;
dense-only, sparse-only, RRF, recall, and NDCG values remain unmeasured. It does
not change the canonical fusion owner or retrieval policy.
The promotion command was hardened to fail closed while those metrics are
pending. It now returns `BLOCKED_RRF_EVALUATION_PENDING` and does not mutate the
supersession registry.
The RRF scaffold now discovers the workspace-level 15-query keyword dataset;
it still reports `RUNTIME_PROOF_PENDING` because those labels are not yet mapped
to packet-level relevance and no dense/sparse/RRF comparison has run.
The evaluation-input audit confirms stable query IDs and text but no packet-key,
source-ref, or graded relevance judgments. It returns
`MISSING_PACKET_LEVEL_GROUND_TRUTH` and writes only a local report, so quality
metrics and sparse promotion remain blocked.
The annotation-template command now exports 15 review rows with the existing
keyword hints and empty packet/source judgments. Rows remain
`NEEDS_HUMAN_REVIEW`; no relevance labels are invented and no runtime store is
changed.
The annotation validator now fail-closes until all 15 rows have reviewed
packet/source judgments with no duplicate identities. Current status is
`BLOCKED_REVIEW_PENDING`.
The read-only proposal pass produced 271 keyword-based candidate suggestions
from canonical source rows. They remain `PROPOSED_NOT_GROUND_TRUTH` and require
review; they do not change packets, Qdrant, or retrieval policy.
The proposal audit found 161 unique packet/source identities and 110 repeated
identities across queries. This is acceptable for per-query review but is not a
relevance judgment; sparse promotion remains blocked.
The legacy-artifact supersession command is protected by the same gate and now
returns `BLOCKED_RRF_EVALUATION_PENDING` without changing the registry.

Embedding runtime correction (2026-08-20): FastEmbed is optional ONNX
inference tooling, not a replacement for Ollama/EmbeddingGemma, TurboVec,
Qdrant HNSW, or pgvector. The current official FastEmbed Python model table
does not list EmbeddingGemma. Jina Embeddings v2 base-en and base-code can
produce 768-dimensional vectors, but they are separate representation spaces
and require their own parity/evaluation receipt before use. EmbeddingGemma
MRL targets are 768/512/256/128; 384 remains legacy-only. The nested learned
family is `semantic_768 -> latent_256 -> latent_128 -> latent_64`; these are
not EmbeddingGemma MRL aliases. `latent_256` is the physical parent and the
smaller views are derived for warm/hot routing.

TurboVec LOD clarification: the approximately 32 GB → 4 GB target is a
quantization benchmark hypothesis, not a current workstation fact. Rust
`simd-json` accelerates metadata parsing; Arrow/mmap avoids eager full-vector
copies; TurboVec 2/4-bit compression reduces the warm search representation.
The canonical FP32 `semantic_768` snapshot remains the cold backing store, and
TurboVec/CAGRA results must map through the revisioned ordinal table.

The memory target has two independent gates: `LOD-MEMORY-COMPRESSION-PROVEN`
(raw FP32 bytes versus compressed bytes and ratio) and
`LOD-PROCESS-WORKING-SET-PROVEN` (steady RSS, no hidden FP32 duplicate,
mmap-resident bound, reload, and fallback). A compressed 4 GB index alone is
not evidence that the process uses 4 GB.

BitFrost/Valkey should control orthogonal residency and representation changes,
for example `WARM/TURBO_4BIT → HOT/FP16` and
`WARM/TURBO_4BIT → COLD/FP32_MMAP`. Promotion receipts belong in the durable
Postgres/Drizzle receipt path; Valkey stores only revision-qualified hot state
and compact references. Receipts distinguish vector-payload bytes from actual
resident working-set bytes, not merely the cache key/value envelope.

Neo4j GDS boundary: Neo4j remains the structural graph projection, while the
Python `graphdatascience` client is only an algorithm executor for PageRank,
centrality, communities, and bounded graph analytics. Its outputs are derived
features keyed by canonical Atlas identity and graph revision; they do not own
packet identity, canonical truth, or final retrieval fusion.

The daily recommendation/Kanban flow consumes Graphify receipts; it does not own
AST parsing or vector indexing. The intended order is:

```text
workspace revision
  → file inventory and chunk index
  → AST evidence materialization
  → canonical identity and graph facts
  → semantic_768 embedding and Qdrant projection
  → optional dense executor selection inside the same semantic lane
  → centroid/routing assignment
  → Graphify receipt
  → recommendation/Kanban task
  → agent execution and validation feedback
```

The current owner trace shows that `graphify:daily` does not yet invoke either
the existing AST facts materializer or the 8095 replacement. This is an owner
selection blocker, not permission to create a parallel pipeline.

The selected integration shape is now explicit:

```text
graphify:daily
  → GraphifyStructuralMaterializer
  → AstProvider
  → 8095 treesitter-chunker
  → structural normalizer
  → canonical identity/persistence owner
```

The materializer currently fails closed when 8095 is unavailable. A legacy
fallback is not enabled until its retry/degradation policy is separately
approved and receipt-covered.

Valkey/Redis remains a cache and hot-routing layer for revision-qualified
centroid metadata, routing hints, manifests, and invalidation. It is not the
canonical vector store.

DiskANN/Vamana, cuVS/CAGRA, and TurboVec are optional dense executors behind
the same SearchRuntime logical dense lane. They must consume the canonical
semantic snapshot and preserve filter, revision, and identity parity. They do
not add RRF votes, replace Qdrant truth, or promote Valkey into an ANN owner.

Review correction (2026-08-14): the exact cuVS oracle is only comparable after
the metric contract is frozen (`semantic_768`, float32, cosine, normalization,
score direction, and deterministic tie-breaking). The current CAGRA result is
tiny-fixture runtime evidence only; it does not establish production recall or
latency. The live Qdrant collection is dense-only, so BM42 remains
`DEGRADED/NOT_RUN` rather than a required hybrid-search gate.

LOD implementation checkpoint (2026-08-14): a pure `LodPromotionDecisionV1`
contract now validates revision-qualified identity, explicit COLD/WARM/HOT
transitions, utility bounds, and byte accounting. Focused validation passed
(2 files, 7 tests). This is `CREATED` and focused-test `PROVEN`, but not yet
`WIRED` or `DONE`: Valkey promotion/readback, Postgres receipt persistence,
TurboVec owner selection, memory census, compression ratio, and process
working-set proofs remain open. The approximately 32 GB → 4 GB target remains
a hypothesis until both `LOD-MEMORY-COMPRESSION-PROVEN` and
`LOD-PROCESS-WORKING-SET-PROVEN` have measured receipts.

The first read-only census run is recorded at
`docs/reports/lod-memory-census.json`. It measured only the census process RSS
and confirmed the `turbovec` source tree (1,433 files / 560,505,533 bytes); no frozen semantic snapshot,
compressed index, TurboVec owner RSS, mmap resident pages, Qdrant/Valkey
memory, or GPU VRAM was available to measure. This is useful inventory
evidence, not a compression or working-set proof.

TurboVec artifact audit: the supplied tree has Rust source/build outputs and
upstream benchmark JSON under `turbovec/benchmarks/results`, but no
Parent-Atlas `SemanticSnapshotV1`, ordinal map, or workload-specific index.
Those benchmark files are reference evidence only; they do not prove
EmbeddingGemma `semantic_768` recall, residency, or process working set.

The merged read-only null-hash audit was executed against the real local
Postgres/Qdrant owners with a 20-row sample. All 20 rows classified as
`METADATA_REPAIR_CANDIDATE`: source content, finite 768-dim Postgres vectors,
Qdrant points, matching source refs, and vector cosine agreement were present.
This is sample evidence only; no metadata repair or re-embedding is authorized.

Windows runtime readiness is currently strong: TurboVec `:8791`, Qdrant,
the native bridge, cuVS compression capability, and the dense collection all
passed the existing read-only audit at 100/100. WSL2 Ubuntu is installed on
version 2 but stopped, and its Python environment lacks `cuvs`, `cugraph`,
`cupy`, and `torch`; the native Windows/sidecar path remains the active owner.

An existing candidate input was validated read-only at
`.tmp/atlas-vector-snapshots/vector-snapshot-5k-turbovec-input.ndjson`:
100/100 rows passed the `semantic_768`/768-finite-float and identity checks,
with no duplicate packet keys or source refs. It is not yet a frozen
`SemanticSnapshotV1`: lineage revisions, ordinal-map revision, and immutable
Arrow/mmap artifact checksum are still missing.

The existing 5K 768 snapshot producer was then verified read-only. It produced
5,000 exact 768-dimensional positive-norm rows and 5,000 unique packet keys,
but only 4,999 unique source refs. The producer also had a path/registry bug:
it wrote under `scripts/.tmp` and embedded legacy 384 registry metadata. Both
are corrected; the old misplaced artifact remains untouched. The source-ref
collision still blocks full snapshot promotion.

OKF schema gap backlog: the remaining cross-domain contract work is tracked in
`openspec/changes/parent-atlas-okf-knowledge-layers/tasks.md` as OKF-06.1
through OKF-06.9. It covers domain classifications, ontology-linked tuples,
the derived 4×6 feature mapping, document/file derivations, runtime ownership
for LangChain/Deep Agents/OpenWiki/PyTorch/PostgreSQL AIO/pgvector, and
evidence-linked Kanban recommendations. These are governance and proof tasks;
they do not create a second truth store or authorize live migrations.

Embedding lane update (2026-08-20): `EMB0` is now `PROVEN` by the read-only
`docs/reports/emb0-embeddinggemma-writer-proof.{json,md}` receipt. The live
Ollama EmbeddingGemma owner returned finite normalized 768-dimensional vectors
for both document and query prompts, with `semantic_768`,
`embeddinggemma-native-768-v1`, workspace/source revisions, and source-card
identity. `EMB1` and `EMB2` are now proven on bounded read-only fixtures;
`EMB3A` remains degraded by missing live lineage, not by vector shape. No
canonical or projection data was modified.

`EMB1` is now `PROVEN` as a bounded live sidecar corpus: seven deterministic
semantic cards cover FILE, MODULE, CLASS, INTERFACE, FUNCTION, METHOD, and
TYPE units. The corpus preserves exact spans, structural relationships, scope
context, revisions, and upstream chunk provenance without creating embeddings
or changing canonical/projection stores. `EMB2` is proven below and `EMB3A`
Qdrant projection verification remains unstarted.

`EMB2` is now `PROVEN` on the bounded EMB1 corpus: 7/7 structural cards were
embedded by the live canonical EmbeddingGemma owner and passed 768-dimensional
finite/normalized checks with lineage preserved. The vectors remain a
disposable JSONL artifact; Qdrant projection work (`EMB3A`) is read-only and
blocked only on upstream revision ownership.

`EMB3A` inspection is now `PARTIAL_PROVEN`: the live
`codebase_chunks_768` collection is reachable and confirmed 768/COSINE with
identity payloads in the bounded sample. Revision payload coverage is absent
in that sample and the EMB2 fixture is not indexed, so revision-filter and
same-fixture round-trip proof remain blocked. No Qdrant points or collections
were modified.

The follow-up writer-lineage audit is also read-only and identified the live
SvelteKit owner at `qdrant-sync-worker.ts` → `qdrant-sync-payload.ts` →
`qdrant-payload-enricher.ts`. Its complete revision-lineage payload contract is
present, but Qdrant population and non-zero upstream revision values remain
unproven. Do not backfill or promote EMB3A until bounded readback proves those
fields.

Bounded EMB3A lineage readback (2026-08-20) sampled 50 PostgreSQL packet rows
and 50 Qdrant points read-only. The packet sample had zero non-zero workspace,
source, or representation revisions; the Qdrant sample had zero corresponding
fields and no join. Status: `LINEAGE_POPULATION_NOT_PROVEN`. The next task is
to establish the upstream revision source or document the migration prerequisite;
no payload backfill has been applied.

EMB3A v2 read-only proof update (2026-08-20): the live target is
`codebase_chunks_768_v2` with physical dense vector `content` (768/COSINE),
while the logical representation remains `semantic_768`. The proof now checks
identity/revision coverage, functional filters versus payload-index presence,
an explicit `_atlas_system_record=true` exclusion query, and the mutation
guard. Current result: dense schema, sentinel exclusion, and mutation guard
pass; identity/revision lineage, revision filters, and EMB2 fixture round-trip
remain unproven. No projection writes occurred.

Writer hardening now rejects missing/invalid revision lineage before a Qdrant
sync payload is built; it no longer silently converts missing revisions to
zero/null. Focused Vitest and full TypeScript validation were attempted but
did not complete with diagnostics, so this hardening is not marked test-proven
yet.

OKF cross-domain status (2026-08-14): `DomainClassificationV1`, the derived
4×6 mapping envelope, tuple lifecycle/source-span extensions, and
`OkfRecommendationV1` are now CREATED and focused-test PROVEN. The existing
`FeatureMatrix5`/`FeatureMatrixRowV1` remains the production feature owner.
The contracts are not yet WIRED to durable work-item evidence persistence or a
live agent execution loop. Deep Agents remains MISSING; LangChain/LangGraph
are WIRED_CANDIDATE only; OpenWiki is IMPORTED_UNPROVEN. PostgreSQL AIO,
pgvector/bitmap parity, PyTorch runtime ownership, and recommendation
promotion receipts remain open. The read-only runtime ownership inventory now
exists at `docs/reports/okf-runtime-ownership.json` and `.md`; it classifies
canonical, derived, executor, projection, cache, recommendation, and optional
orchestration surfaces, but does not prove live reachability. No runtime
services or canonical data changed.

Frontend dependency/render review (2026-08-20): Svelte 5.53.3, SvelteKit
2.59.1, `drizzle-orm` 0.45.2, and `drizzle-kit` 0.31.10 are now declared and
installed in `sveltekit-frontend`; `drizzle-kit check` passed. The local
`/admin` page rendered with HTTP 200, `System Overview`, and zero browser
console errors. Full `svelte-check` remains a separate pre-existing blocker
(87 errors, 291 warnings) and is not represented as fixed by this smoke gate.
Evidence: `docs/reports/okf-sveltekit-admin-smoke.json` and `.md`.

DAG-4 / Query Adaptive Synthesis status (2026-08-14): the bounded sampler is
`CREATED` and focused-test `PROVEN_FIXTURE`. It is wired as a non-blocking,
non-mutating receipt step after the existing daily Graphify chain. It currently
has no live revision-qualified candidate feature-matrix input, so daily mode
remains `DEFERRED_NO_FEATURE_MATRIX` until exact promotion/recall and identity
parity are proven. Tang-style sampling is treated as routing inspiration, not
an online theorem implementation. GEPA, GRPO, LoRA stitching, WebGPU/Dawn,
and GPU residency mutation remain deferred.
ML optimization gates ENG-ML-OPT-11..23 are now defined in the owning OpenSpec
ledger. They keep FastAPI/NLP, WSL2 RAPIDS, optional PyTorch/ATen, Gymnasium/PPO,
and DSPy/GEPA/RLM isolated until owner, pin, data-split, evaluation, parity, and
promotion gates pass. No sidecar image or Conda environment was changed; no
training, GPU job, model/prompt deployment, or persistent indexing was run.
The next missing artifact is a validated
`docs/reports/atlas-qas-candidate-features.jsonl` input. Existing Graphify
task-candidate JSONL has task metadata but not the complete revisioned QAS
feature vector, so it is not promoted or padded automatically.
The supplied `parent-atlas-qas-bundle` was reviewed as reference; its shadow
runner remains `NOT_WIRED`, so the application keeps one QAS owner under the
existing retrieval boundary.
QAS-00 owner audit is now `OWNER_AUDIT_PARTIAL`: Graphify and the sampler are
wired; SOM, exact promotion, ContextManifest adoption, Kanban linkage, and
BitFrost policy remain existing-owner proof gates.
DAG-5 status: feature-row compiler, SearchRuntime-to-QAS adapter seam,
exact-promotion states, evaluator, daily receipt hook, and read-only export
harness are `CREATED / FOCUSED_PROVEN / WIRED`. The adapter requires an existing feature
owner to supply the complete revision-qualified feature context and rejects
missing canonical identity rather than falling back to packet keys. Live
candidate export and the revision-qualified SearchRuntime exact baseline
remain missing, so live recall, overlap, MRR, candidate reduction, and Kanban
promotion are not proven.
The repository-native 25-column query feature owner now has a direct QAS
adapter, including process affinity, prior execution success, and reuse
probability. Canonical symbol identity, graph revision, and task lineage remain
explicit inputs to that adapter and are not inferred from `packetKey`. The live
producer export still needs to bind those inputs before rows can be generated.
Repository reachability review found the existing matrix owner and an opt-in
read-only `createAtlasSearchAdapter().searchWithQas()` caller. The caller
composition is now wired and focused-tested, but no live invocation has yet
emitted `CandidateFeatureMatrixRowV1` rows. This remains the next runtime gate,
not a reason to create a second QAS feature store.
The bounded producer function now calls the existing matrix builder and rejects
incomplete presence-mask rows before QAS adaptation. A live SearchRuntime call
site is still required; the producer function alone is not production proof.
The existing Atlas SearchRuntime adapter now exposes both a read-only projection
helper and an opt-in `searchWithQas()` caller; it still requires an external
feature projection and identity/revision resolver.
The projection result now includes accepted rows, categorized rejections, and
the same-request exact baseline. Artifact emission remains in the existing
QAS harness; the runtime adapter does not write files.
The production path is identified as `semantic-search-workflow.ts` through
`createAtlasSearchAdapter().search()` into `SearchRuntime.search()`. It still
lacks a complete feature projection and graph/task revision resolver, so live
QAS observation remains blocked without fabricating fields.
The harness now accepts that projection result and can emit accepted raw JSONL
and the same-request exact baseline with counts. The current dry run remains
`MISSING_INPUT`, so `LIVE_INPUT_PRODUCED` is not claimed.
The standard project Vitest now proves the adapter projection path and
same-request exact baseline with a read-only fixture. This is integration
contract proof, not live service or corpus proof.
QAS scope is explicitly a read-only analytical join: SearchRuntime candidates
plus existing Graphify and feature-owner evidence produce revision-qualified
JSONL audit rows. DuckDB is a later join backend, Arrow IPC a later compute
artifact, and simdjson/GPU sampling/BitFrost residency/Kanban/ACE remain
deferred until the CPU exact baseline is proven.

The read-only EMB3A upstream revision-owner audit (2026-08-20) now returns
`REVISION_OWNER_NOT_PROVEN`. `atlas_packets` exposes workspace and representation
revision columns, but workspace values are all zero and only one representation
value is non-zero; source revision and representation ID are absent.
`atlas_ast_nodes.source_revision` exists but has zero populated values, and no
representation-record owner was found. These columns are not treated as lineage
authority until a real populated revision source is proven. No canonical or
projection data was modified.

Live packet lineage dry-run (2026-08-20):
`npm run atlas:embedding:emb3a:packet-live-dry-run` reached the live PostgreSQL
packet table and inspected 25 rows. None contained explicit source content;
all 25 were blocked with `SOURCE_CONTENT_NOT_STORED_IN_PACKET_ROW`, producing
`LIVE_INPUT_BLOCKED_SOURCE_CONTENT_UNAVAILABLE`. The dry-run adapter and live
database binding are proven, but authoritative source-byte resolution remains
open. Do not derive a code revision from summaries, paths, hashes, or Qdrant
payloads. The next safe implementation is a read-only source snapshot/file
content resolver keyed by `source_ref`, followed by the same dry-run receipt.
No canonical, Qdrant, or Valkey writes occurred.

The follow-up live resolver also checks `graphify_files` plus its
`graphify_runs.repository_revision` owner and verifies current workspace bytes
against `content_hash` before deriving a source revision. The current database
does not expose `public.graphify_files` (`graphifySourceTableAvailable=false`),
so the result remains `LIVE_INPUT_BLOCKED_SOURCE_CONTENT_UNAVAILABLE` with
`graphifySourceRows=0`, `sourceContentRows=0`, `readyRows=0`, and
`blockedRows=25`. No path, summary, hash-only value, or Qdrant payload was
promoted to source content.

The read-only source-lineage inventory
(`npm run atlas:embedding:emb3a:source-lineage-audit`) returns
`SOURCE_LINEAGE_OWNER_NOT_FOUND`: `public.graphify_files` is absent from the
live database. `atlas_source_revisions` is present but remains an unrelated
acquisition owner with no proven code-packet binding. Applying a migration is
outside this proof gate; the next decision is to deploy or identify the
existing canonical source-inventory owner, then rerun the dry-run.

Migration reconciliation confirms `drizzle/001_graphify_lineage.sql` exists in
the repository, but no `001_graphify_lineage` entry is present in either local
Drizzle journal and `public.graphify_files` is absent from the live database.
This is an unapplied-migration decision point. Do not use `drizzle-kit push`,
direct SQL, or packet backfill to close EMB3A; schema deployment and its
post-deployment source/hash readback require a separate authorized gate.

The read-only schema checks add a separate repository gate: Drizzle migration
consistency passes, but live drift comparison is `EXPECTED_SNAPSHOT_MISSING`
because `_journal.json` points to `0040_snapshot.json` while `drizzle/meta`
currently ends at `0039_snapshot.json`. The comparator now records this as a
structured failure instead of throwing. Do not synthesize the snapshot or run
a migration as part of the lineage proof.

The 2026-08-20 candidate census adds bounded counts for likely source owners.
The live database has no `atlas_packets`, `atlas_ast_nodes`, `graphify_files`,
`analysis_pass_results`, or `codebase_chunk_index` tables in the active schema.
`atlas_source_refs` has 22,487 content hashes but no source references or
revisions; `atlas_source_revisions` has 2 content digests but no source
references or revision columns; `file_index`, `storage_files`, and
`uploaded_files` are empty or expose no usable lineage fields. The status
remains `SOURCE_LINEAGE_OWNER_NOT_FOUND`; no table was promoted and no
schema/data write occurred.

GPH-17 local execution (2026-08-20): `graphify:daily` was run through the
real startup wrapper with native structural-only mode, `APPLY=0`, symbol
creation disabled, limit 5, and the indexing prefix. It completed
`REACHABILITY_PROVEN_DRY_RUN`; 5 files were processed, 0 evidence rows were
written, and 0 symbols were created/versioned. This closes wrapper reachability
only. A non-fatal invalid canonical DB URL warning was emitted. The local
checkout does not contain the separately claimed GPH-14R source-revision
authority fields or GPH-18 persistence readback collector, so those gates
remain open.

GPH-14R hardening is now present locally: structural materialization exposes a
nullable canonical `sourceRevision`, a SHA-256 `sourceVersionAnchor`, and
explicit `sourceRevisionAuthority`; parser revision tokens remain opaque
correlation metadata. Native parser provenance no longer authorizes promotion
without proven revision authority. Focused materializer, batch, and adapter
tests pass 11/11. The live Graphify dry-run remains nonpromotable with
`CONTENT_ANCHOR_ONLY` and performed no writes.

GPH-18 now has a read-only persistence-owner collector at
`scripts/atlas/prove-graphify-structural-persistence-readback.mjs`. It
identifies `PARENT_ATLAS_ATLAS_EVIDENCE_LEDGER` as the intended
`atlas_evidence` owner but the live table is absent, so the receipt is
`PERSISTENCE_OWNER_NOT_READY`. No canary row or other database mutation was
attempted. Schema deployment and source-revision authority remain separate
blocked gates.

Retrieval collection contract freeze (2026-08-20): `codebase_chunks_768_v2`
is modeled as dense-only `semantic_768`/EmbeddingGemma with physical vector
`content`; sparse BM42/SPLADE/miniCOIL is not implied. `tree_node_id` and
`symbol_version_id` remain payload identity/provenance, while domain tags,
4D topology, KMeans/SOM/community labels, and PageRank remain filter/routing
metadata. A pure blocked plan exists for future revision indexes, but no
Qdrant index or payload migration is authorized while upstream revision
lineage is unpopulated. KMeans and HNSW are rebuildable retrieval artifacts;
Postgres remains canonical truth and Valkey remains hot routing/cache state.

Graphify→Qdrant fanout alignment update (2026-08-20): the existing read-only
fanout proof now applies the pure alignment gate to each Qdrant neighbor. The
live run reached Postgres, Neo4j, and Qdrant; bounded fanout and canonical
identity passed. The sampled Qdrant payload lacks workspace/graph revision and
uses `embeddinggemma_768_native_v1`/`dense_768` rather than the frozen
`semantic_768`/`content` contract, so lineage alignment is `DEGRADED`. No
Qdrant, Postgres, Neo4j, or Valkey writes occurred.

Qdrant payload propagation hardening (2026-08-20): the existing sync payload
builder now accepts the database row's explicit representation aliases,
requires canonical `semantic_768`, carries optional graph/identity lineage,
and fails closed when `source_revision` is missing. This repairs the builder
boundary only; it does not invent source revisions or authorize a backfill.

The companion writer audit found 9 payload writers, with only the live
SvelteKit payload path classified as a complete-lineage candidate; legacy and
backfill scripts omit revision fields and remain blocked for alignment use.

The upstream audit also found `atlas_source_revisions` with two populated
content-digest rows. That table belongs to acquisition/web-source revisions;
no proven binding exists to `atlas_packets` code identities, so it remains an
adjacent owner rather than the code ingestion source-revision authority. The
single apparent digest overlap is rejected as an untrusted empty-SHA collision
on a generated Turbovec lock-file packet matched to `https://example.com`.

`CodeSourceRevisionV1` now defines a pure UTF-8/SHA-256 code-content revision
contract. It is tested but not persisted or wired into packet materialization;
that ownership decision remains open.

The packet lineage dry-run adapter and proof command are now implemented. The
fixture receipt is `DRY_RUN_CONTRACT_PROVEN_INPUT_BINDING_OPEN`; it compares
content digests and fails closed without canonical writes. Live packet input
binding remains open.

The existing `semantic-packet-writer.ts` is recorded as a representation
writer candidate, while `qdrant-sync-worker.ts` remains the Qdrant projection
writer. Neither currently proves populated workspace/source revision authority;
do not make the projection worker infer revisions from mutable latest state.

GPH bounded execution update (2026-08-20): focused Graphify structural
materializer/adapter tests passed 7/7. Live 8095 failure isolation passed 4/4
with valid files completing alongside malformed `ERROR` and missing-delimiter
recovery cases. The bounded incremental proof returned `BOUNDED_PROVEN` for
unchanged skip, changed-file re-extraction, and explicit deletion tombstone
input. This proves executor contracts, not production `graphify:daily`
reachability, persistence, projection readback, or fallback policy. Native
Tree-sitter incremental reuse remains a separate optimization; no daily owner
switch or legacy supersession is authorized.

GPH production dry-run tranche (2026-08-20): the new
`GraphifyStructuralBatchV1` wrapper and focused tests are present. Contract
tests pass 3/3 and the live 8095 dry-run is `DRY_RUN_PROVEN`: 3 proven files,
1 recovered malformed file, 1 unchanged skip, 1 changed re-extraction, and 1
deletion tombstone. Persistence/readback and `graphify:daily` reachability are
explicitly false; the native apply flag remains disabled and no canonical or
projection stores were modified.

GPH-17C reachability proof (2026-08-20): the existing startup wrapper now has
an explicit proof-only mode, `GRAPHIFY_NATIVE_STRUCTURAL_ONLY=1`, which invokes
the native materializer with `APPLY=0` while skipping the write-capable daily
chain. A missing public export boundary in `@deeds/parent-atlas` was fixed for
the existing evidence/symbol repositories. The limit-2 run returned
`REACHABILITY_PROVEN_DRY_RUN` with zero writes. Both sampled files were
`COMPATIBILITY_ONLY`, so reachability is proven but native provenance quality,
persistence, and canonical owner acceptance remain open.

GPH-17 verifier hardening (2026-08-20): the new read-only verifier checks the
reachability receipt schema, dry-run-only flags, child completion, native
receipt checksum, zero write counters, and skipped daily-chain state. The
bounded rerun returned `GPH17_LIVE_REACHABILITY_PROVEN`. The native proof
runner now uses a validated local `pg` pool instead of importing the full app
DB client, removing the unrelated invalid-URL startup warning. No apply,
symbol creation, persistence, or projection write was enabled.

Node Tree-sitter challenger update (2026-08-20): added a separate
`createNodeTreeSitterAstProvider()` behind the existing `AstProvider` seam.
The locked Node parser/TypeScript grammar emits the existing structural
evidence shape, preserves byte spans, and cannot persist or promote canonical
identity. Focused challenger validation passed 1/1 and SvelteKit TypeScript
validation passed. The 8095 sidecar remains the current migration executor;
no provider switch or apply path was made.

## Session 2026-08-21: native-structural-materializer Zod schema bug (fixed)

Ran `scripts/atlas/native-structural-materializer.mts` (read-only dry-run, no
canonical writes) against a 5-file sample and hit **100% failure** at the
`compileStructuralExtractionFabric` step, downstream of a fully successful
native structural parse (`proven_native_files: 5/5`). Root cause: two Zod
schema bugs in `packages/parent-atlas/src/core/structural-symbol.ts` /
`treesitter-chunker-evidence-adapter.ts`, both matching the same class of
mistake — the schema was stricter than the real, legitimate data shape the
upstream extractor produces:

1. `upstream_symbol_id: id.optional()` (3 occurrences in
   `structural-symbol.ts`, 1 in `treesitter-chunker-evidence-adapter.ts`)
   rejected `null`, but a file/module-level chunk with no enclosing symbol
   legitimately has `upstream_symbol_id: null` — and downstream code already
   null-coalesces this field (`chunk.upstream_symbol_id ?? null` in
   `atlas-ast-evidence-normalizer.ts:169`), confirming `null` was always the
   intended value. Sibling fields in the same file
   (`container_qualified_name`, `signature_normalized`, `export_name`,
   `stable_symbol_id`) already correctly used `.nullable().optional()` for
   the identical semantic — this was an isolated oversight, not a design
   choice. Fixed all 4 occurrences to `.nullable().optional()`.
2. `parent_context: z.string().min(1).optional()` rejected `""` (empty
   string), but the real extractor represents "no parent context" as an
   empty string rather than omitting the field or using `null`. Fixed with
   `z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional())`
   — preserves "if present, must be non-empty" for genuine values while
   treating the extractor's empty-string convention as absent.

One follow-on type error surfaced by the schema widening:
`deriveUpstreamSymbolNominationKey()`'s parameter type was `string |
undefined`, now needed `string | null | undefined` to match (its logic
already null-safe via truthy check, `if (input.upstream_symbol_id) ...`).

**Verification**: `packages/parent-atlas` typechecks clean
(`tsc --noEmit`, 0 errors). Existing focused tests pass 7/7
(`test:structural-extraction` 4/4, `test:structural-vertical` +
`test:sidecar-provenance-compat` 3/3 combined). Live re-run on the same
5-file sample: `0 failed_files`, `status: DRY_RUN_COMPLETE` (was 5/5
failed before the fix). Scaled to a 300-file whole-repo sample:
`284/299 proven_native_files`, `5,643 symbol_nominations`, **zero** Zod
validation failures of this class. 15 files still report `failed_files`
with an empty `failures` array (a different, pre-existing provenance-status
path unrelated to this fix — not investigated this session). No canonical
writes occurred (dry-run throughout; `APPLY` was never set).

This directly unblocks the "GPH-17 owner-selection" gap this doc records
above (`graphify:daily` does not yet invoke the materializer) — the
downstream compile step that previously failed 100% of the time on real
repository files now succeeds, which was a prerequisite before any owner-
wiring decision could be usefully tested end-to-end. Owner selection itself
(wiring `graphify:daily` to call this path) remains a separate, not-yet-made
decision.

**Follow-up (same session): the remaining 15 `failed_files` were investigated
and were never real failures.** Traced `evaluateProvenanceReadiness()` in
`graphify-structural-materializer.ts`: a file with zero extractable symbols
(a pure re-export barrel, type-only file, constants file, etc.) returns
`status: NO_EVIDENCE`, but the underlying 8095 sidecar call still succeeded
(`structural.evidence` stays truthy) — there is nothing wrong with the file.
The run script's status tally had no bucket for this case and fell through
to `report.failed_files += 1`, mislabeling a benign, expected outcome as a
failure. Fixed `native-structural-materializer.mts`: added a distinct
`no_symbols_files` counter (with `no_symbols_refs` source-ref list for
inspectability) so `failed_files` is reserved for genuine exceptions only.
Separately, 5 of the original 15 turned out to be vendored CPython stdlib
files under `.python311/` (a bundled interpreter directory — `bin/`,
`include/`, `lib/`, `share/`, 1,453 `.py` files) — not real repository code.
Added `.python311` to `EXCLUDED_DIRS` alongside the existing `.venv`/`venv`
entries. **Live re-run on the same 300-file sample after both fixes:
`status: DRY_RUN_COMPLETE`, `failed_files: 0`, `proven_native_files: 289`,
`symbol_nominations: 2837`, `no_symbols_files: 10`** (the remaining 10 are
genuinely symbol-free files — `.eslintrc.cjs` and several vendored
`.tmp/atomicbot-src/` gguf/llama.cpp Python scripts with no top-level
functions/classes — correctly categorized, not chased further as they are
not repository-native code). No canonical writes occurred.

**Second follow-up (same session): scaled the dry-run to 2,000 files and
found two more real issues, both fixed.** First, `EXCLUDED_DIRS` used exact
string matching and missed vendored virtualenv variants
(`.venv-cu130`, `.venv-gemma4` — CUDA/model-specific Python environments
alongside the already-excluded `.venv`), which flooded the sample with
`numpy`/`PIL`/`pip`/`pika` site-packages. Hardened to a prefix-matching
`isExcludedDir()` (`.venv*`, `.python3*`) so any current or future vendored
interpreter tree is skipped. Also excluded `claude-mem/` (its own
`package.json` describes it as "Runtime dependencies for claude-mem bundled
hooks" — 44,250 files of vendored bundled dependencies, not first-party
code). Second, found the sidecar client
(`miniforge-nlp-sidecar.ts::astChunk`) was discarding the real FastAPI error
body on non-2xx responses, reporting only `422 Unprocessable Content` with
no detail — had to manually probe the 8095 endpoint directly to learn the
real cause was `source` exceeding the sidecar's `max_length=200000`
Pydantic constraint on genuinely huge minified/bundled files. Fixed to
surface the already-parsed response body (truncated to 500 chars) in the
thrown error, since debugging this class of issue should not require a
manual out-of-band probe next time. Existing `miniforge-nlp-sidecar.spec.ts`
still passes 3/3.

**Final state after all fixes, 2,000-file live sample**:
`status: DRY_RUN_COMPLETE`, `failed_files: 0`, `proven_native_files: 1840`,
`recovered_files: 97`, `symbol_nominations: 16777`, `no_symbols_files: 57`,
`diagnostics: 4` (all four are honest, correctly-categorized size-limit
skips on genuinely huge vendored/generated files — a Drizzle introspection
dump, a vendored llama.cpp fork's converter script and bundled JS, and an
Obsidian plugin bundle — not failures, and not chased further). No
canonical writes occurred at any point in this investigation.

## Session 2026-08-20: branch merge consolidation, duplicate-owner cleanup, G11 localhost hardening

**Branch merge audit.** 17 new `agent/*`/`atlas/*`/`feature/*`/`codex/*`/`parent-atlas-*`
remote branches surveyed. Only 3 actually landed on `main` via PR (#6
`agent/parent-atlas-aug16-integration`, #7 `agent/atlas-feature-intelligence-specs`,
#8 `feature/parent-atlas-spectral-multihop`) — the remaining 14, including
`agent/parent-atlas-integration-reconciliation-aug18`, are NOT merged and were
never audited as if they were. `aug16` and `aug18` are divergent siblings (neither
is an ancestor of the other), not sequential despite the naming; `aug16`'s content
reached `main` only via `atlas-feature-intelligence-specs`. Local `main` was
772 commits behind `origin/main` at session start and was fast-forwarded
(local uncommitted WIP stashed first, restored after, one real merge conflict
in `code-evidence-projection-worker.ts` resolved — duplicate type-import block,
kept the upstream side).

**Merkle-identity-pack import** (`parent-atlas-event-merkle-identity-pack/`,
a stray doubled-directory scaffold drop at repo root, dated 2026-08-12, never
wired into any workspace). Compared file-by-file against the live codebase
before importing anything, per this doc's own duplication-prevention
discipline: `contracts/events.ts` was `ALREADY_EXISTS` (`event-fabric.ts`
already owns the same 6 envelope classes as Zod schemas) except `WorkCommandV1`,
deliberately not ported (the pack's own `NEXT_AGENT_PROMPT.md` says command
queues are not integration-event queues). `contracts/merkle.ts`'s envelope
types were also not ported — `event-fabric.ts`'s `CheckpointCommitPayloadV1`
already owns that shape; only the genuinely new RFC-9162 Merkle tree hashing
primitives were ported, adapted to emit the existing payload type instead of
a second one. Genuine gaps ported as-is: `graph-identity.ts` (branded
`symbolId`/`symbolVersionId`/`treeNodeId`/`graphNodeKey` identity types,
sitting beneath the existing `packet_key`/`source_ref` lineage contract, not
duplicating it), `identity-audit.ts`, `kanban-contracts.ts` (a priority-scoring
formula, not a competing task-board owner), `parent-atlas-daily-compiler.ts`.
Landed at `sveltekit-frontend/src/lib/server/atlas/{merkle,identity,graph,daily}/`.
`npx tsgo --noEmit` clean on all ported files. **Not applied**: the 3 SQL
migration templates — the pack's own README says they need schema
reconciliation first; per this repo's Drizzle Safety Rule they stay
unreviewed/unapplied, archived alongside the rest of the pack (see
`docs/archive-manifest.json`, 2026-08-20 entries).

**Test coverage + live wiring proof added same session (2026-08-20).** Wrote
the 4 spec files this port had zero coverage for; all 5 pass, 19/19 tests.
Then wired `buildAnalyticsCheckpoint()` to a real caller — deliberately not
the gated `graphify:daily` chain (GPH-17 `OWNER_SELECTION_BLOCKED`) and not
`runParentAtlasDailyCompiler` (its GPU-feature/recommendation ports have no
real backing anywhere in the repo yet). Investigation found
`event-fabric-analytics-projection.ts`'s `projectCheckpointCommit()` was
already wired to a real durable sink (`analytics-sink.ts` — Postgres
`analytics_events` insert + Redis Streams `XADD`) with zero producers.
New standalone proof script `sveltekit-frontend/scripts/atlas/merkle-checkpoint-demo.mts`
(manually-invoked only, same class as `pagerank-authority-demo.mts`) pulls
real `analytics_events` rows, builds a real checkpoint, emits it through
that path, and reads the result back. Live run independently re-verified via
direct `psql`: row `703eec9c-d659-4d93-b921-20cc68afb347`,
`merkleRoot=51f5dddcb7c531254aa89afa7110b9be5418fd52693fd76aac0f325531d97ce0`
confirmed landed. One bug fixed along the way: the script hung on exit
(open `pg.Pool`/`ioredis` handles from imported singletons) — fixed with an
explicit `process.exit()` in `.finally()`. Leaf-manifest persistence remains
demo-scope only (no durable leaf-manifest table exists yet) — the checkpoint
root and its real-infrastructure landing are proven; the per-leaf audit
trail is not.

**Top-level `src/` duplication cleanup.** A second, unregistered SvelteKit-shaped
`src/` tree (196 files) at repo root, predating this merge wave by ~3 months
(introduced commit `93c23afbf0`, mid-May), collides on 54 filenames with the
real `sveltekit-frontend/src/`. Root-level `tests/`, `cypress/`, `__tests__/`
that reference it are confirmed not wired into any CI or test runner (no root
`package.json` test script, no `.github/workflows`, no `cypress.config.*`
anywhere). Of the 54: 16 were confirmed as pure stubs relative to
sveltekit-frontend (placeholder/no-op vs. sveltekit-frontend's real, tested
implementation — e.g. `graph-retriever.ts` root was a 15-line stub returning
`[]` vs. sveltekit-frontend's 130-line real retriever; `pagerank-promotion-gate.ts`
root was additionally stale, still calling the PG18-removed `isfinite()`
float overload) and were initially archived to
`deeds_labs/archive/2026-08-20/root-src-stubs/` and removed from the working
tree. **This was a mistaken archival, corrected same session.** The
pre-archival check only verified zero *cross-tree* importers (root `src/` vs
`sveltekit-frontend/src/`) and never checked whether other root-only files —
with no sveltekit-frontend counterpart — depend on the archived files
internally. Root `src/` turned out to be an internally-coherent mini-package
(its own `contracts/index.ts`, `retrieval/index.ts`, `ranking/index.ts`,
`context/index.ts` barrel files, enrichers, retrievers, rankers
cross-importing each other), not scattered stray duplicates. Concretely,
`scripts/atlas/pagerank-authority-demo.mts` (a legitimate manually-runnable
demo script, not CI-wired but not dead) imports the archived
`pagerank-authority-contract.ts`, which sits beside `pagerank-authority-builder.ts`
(root-only, no sveltekit-frontend duplicate, never touched) — that file
internally imports the one that got archived. A broader re-check found 11 of
the 16 had real internal dependents within root `src/` itself. All 16
restored to their original locations same session; manifest entries in
`docs/archive-manifest.json` updated with `restored` timestamps and the
corrected root-cause note, following this repo's own prior
`phase101-parent-atlas-packetizer.js` incident precedent. **Whether root
`src/` as a whole is scaffold-for-future-integration or dead weight remains
an open, undecided question** — archival of any of it should not be
attempted again without first mapping the tree's full internal dependency
graph, not just its filename collisions with sveltekit-frontend.
**~12 collisions are `COMPETING_REAL`** — both sides
are genuine, differing implementations, left in place pending manual
reconciliation, NOT archived: `ace-materializer.ts`, `centroid-compression.ts`,
`ace-packet-reader.ts`, `ace-packet-validator.ts`, `ace-packet-writer.ts`
(root does inline Postgres+Redis, sveltekit-frontend delegates to
`ace-packet-store.ts` — check that file before deciding), `feature-tracking-layer.ts`
(root uses raw `pg` Pool, sveltekit-frontend uses Drizzle — sveltekit-frontend
matches convention), `cross_store_identity_verifier.ts`, `runtime-lease-manager.ts`,
`domain-classifier.ts` (classifier/, not the archived indexing/ re-export),
and a **live DB schema divergence** — `synthesis-logs.ts` schema + paired
`synthesis-logger.ts` — root uses integer PK, sveltekit-frontend uses uuid PK
with a materially different shape; do not touch either without an explicit
schema-migration review. **1 `ROOT_ONLY_VALUE`** not yet ported:
`topology-ontology.ts` root has 2 `TOPOLOGY_CLASSES` entries
(`storage_boundary`, `inference_boundary`) and 2 `DOMAIN_CLUSTERS` entries
(`documents-atlas`, `observability`) sveltekit-frontend's copy lacks — worth
porting just those array entries. **15 collisions sized but not read**
(same stub-pattern size skew as the confirmed 16, unverified): `cross-ranker.ts`,
`embedding-cache.ts`, `embedding-contract-768.ts`, `embedding-service.ts`,
`gpu-compute-pipeline.ts`, `ingest-packet-schema.ts`, `learning-loop.ts`
(flagged — root is *bigger* than sveltekit-frontend's copy here, a possible
reversal of the usual pattern, check this one first), `normalize-labels.ts`,
`openai-facade.ts`, `redis-cache-aggressive.ts`, `search-lanes.ts`,
`search-runtime.ts`, `shared-cache-api.ts`, `unified-orchestrator.ts`,
`validation-result-v1.ts`.

**G11 localhost-hardcoding hardening** (from a `/deep-audit` pass against the
existing `codebase-graph.json` index, code tier gates G1-G26). Of 61 files the
index flagged, 30 were false positives already using the correct
`ENV.X ?? 'http://127.0.0.1:PORT'` fallback pattern (or, for `api-endpoints.ts`/
`ollama-endpoint.ts`/`phase101-parent-atlas-packetizer.{js,mjs}`, ARE
themselves the canonical resolver whose final-fallback literal is correct by
design). The other 31 had at least one real unguarded hardcode; 19 files
across 21 call sites were fixed — server-side via the existing `ENV` object
in `env.server.ts` where a key existed, local `process.env.X ?? fallback`
matching established repo style where it didn't (`POLICY_RERANKER_*`,
`CRAWL4AI_URL`, `FEATURE_EXTRACTOR_URL`, `TURBOVEC_HEALTH_URL`,
`POSTGRES_HEALTH_URL`, `REDIS_HEALTH_URL`), and `$env/dynamic/public` +
`PUBLIC_*` vars for the 3 client-side `.svelte` call sites (browser code
can't read server env). One real bug caught and fixed before it shipped:
the first edit to `mcp/server.ts`'s TRACE MCP proxy would have dropped the
required `/mcp` path suffix whenever `TRACE_MCP_URL` is actually set,
breaking the request — caught by checking that env var's canonical usage
elsewhere in the same file before assuming the fix was correct. `npx tsgo
--noEmit` clean on all 19 touched files.

**Still open, not started this session**:
- G4 (44 API routes without `locals.user` auth check, 6 legitimately public
  — auth/login/logout/register/reset-password/session, health — 38 real
  gaps, 4 of them `api/admin/*` and highest-risk)
- G5 (44 mutating routes without Zod body validation)
- G20 (16 cyclic import pairs, not yet itemized)
- The ~12 `COMPETING_REAL` src/ collisions above (needs manual reconciliation,
  not mechanical)
- `topology-ontology.ts` 4-entry port
- The 15 unread src/ collisions (start with `learning-loop.ts`, the size-reversal flag)

## Neural decoder gate checkpoint (2026-08-27)

The neural decoder remains deliberately outside `packages/parent-atlas` until
the script-level proof lanes are complete. `scripts/atlas` is the current
proving ground; the decoder and DAG contracts are not yet wired to package
execution.

Current evidence:

- `atlas:graphify:neural-prefill:preflight`: `PASS`, read-only, readiness `70%`.
- `atlas:neural:prefill:shortlist:dry`: `EXECUTED_UNPROVEN`; 512 inputs,
  96 shortlist, exact semantic 768 rerank, Recall@24 `0.333`, no labeled
  NDCG proof.
- `audit-ranker-envelope-readiness.mjs`: `WARN`; active ranker and ontology
  readiness remain unresolved.
- `audit-replay-semantic-admission-v1.mts`: `PROVEN` for the comparable corpus;
  10,135 manifest rows and 10,135 scanner rows agree with zero replay-only or
  indexer-only eligible paths.
- `audit-bitfrost-semantic-cache.mjs`: `PASS` audit, but zero BitFrost,
  centroid, or SOM keys were observed.
- `audit-cache-namespace-proof.mjs`: `FAIL`; only 2 of 5 required namespaces
  were ready.
- Canonical packet/source content-hash lineage and a lineage-qualified
  CandidateOrdinal snapshot remain unproven.
- The packet-lineage census now classifies the gap: 1 packet is
  `IDENTITY_UNRESOLVED`, 60,998 are `MISSING_GRAPHIFY_SOURCE`, and 4,148
  packet/chunk joins are ambiguous; no source-level canonical packet lineage
  is currently promotable.
- The new source-reference samples show a grain/scope mismatch, not a safe
  hash-only repair: packet references include historical `.txt`/basename
  artifacts and `$lib` aliases, while Graphify-only references are current
  workspace paths such as `.claude/...`. Build an explicit canonical source
  resolver or bounded source bridge before attempting any backfill; do not
  fuzzy-join or stamp revisions.
- The representative Git/scanner/manifest oracle is recorded in
  `docs/reports/source-admission-parity-v1.json`: 3 paths are `EXACT` and 3
  are intentionally `CANONICAL_SCOPE_EXCLUDES_GIT_VISIBLE` (Git-visible
  archives or reference data excluded from the canonical code corpus). Git
  tracking is therefore an input, not the canonical admission authority.
- The corrected multi-domain census now separates packet/chunk integrity from
  source integrity: 332 packet/chunk hashes are exact, 4,148 are ambiguous,
  and all 768 Graphify rows match the workspace-observed source-byte digest.
  Graphify source-revision binding is now proven for the 768 observed rows via
  `code_source_revision`; `source_revision` remains separately recorded as
  Git/base-commit provenance.
- The packet-targeted batches have now selected and committed 640 deterministic
  missing source refs with the first-batch checksum
  `e7c1d6b32faeef6971969efc0dc13986386c0a1715a929a1f14111f6cdbf69f6`.
  Independent readback proved all three bounded batches; the initial broad
  readback failure was an accounting defect caused by a reused run identifier,
  not a source mismatch. The latest batch receipt records selection checksum
  `9946353cdf321cd79ea5558f6bd784d14fc4d3686bd8803dd6cc49b581c61ae4`,
  `latest_batch_applied=true`, and `latest_batch_readback_count=128`. The
  fourth batch used selection checksum
  `42f00214e3f7d2af6751ced04148d15c93a23dded5e5e5fc1ce6b7c15556739a`.
  The fifth batch used selection checksum
  `6bd9f922c178b04b29cca6765f6d8ce35c7b7b4eaa0aba760d191430799d859c`.
  The 44,451 value is the batch planner's observation-scope gap; the current
  packet census separately reports 60,998 packet refs without an exact
  `graphify_files.source_ref` join.
- The read-only source-reference resolver now quantifies the bridge needed
  before lineage promotion: 405 raw exact matches, 621 basename-only
  candidates, 2,665 ambiguous basename matches, and 57,968 unresolved refs.
  Basename matches remain diagnostic-only until packet/chunk content or an
  explicit canonical bridge proves identity; no fuzzy resolver is authorized.
- The next lineage implementation gate is therefore a read-only canonical
  source-ref bridge design, not another Graphify batch. It must classify each
  proposed mapping as exact, content-proven, explicit-bridge, ambiguous, or
  unresolved and preserve the source-level versus packet/chunk hash domains.
- The read-only source-reference resolver audit is recorded in
  `docs/reports/graphify-source-ref-resolution-v1.json`: 405 raw exact refs,
  621 basename-only candidates, 2,665 ambiguous basename candidates, and
  57,968 unresolved refs. A separate exact packet-hash → chunk-hash →
  Graphify-source bridge is available for 39 packet identities. Basename and
  normalized matches remain diagnostic only; only exact refs or this
  independently verified bridge can enter the promotion path. The next
  implementation gate is a canonical resolver for historical aliases, not
  fuzzy backfill.
- Decoder training and Parent Atlas package integration remain blocked.
- The new packet-source coverage classifier records 17,208 packet refs that
  match the current workspace observation exactly, of which 405 are already
  present in Graphify and 16,803 are eligible missing sources for a future
  bounded batch. It also records 2,854 normalized aliases, 5,230 ambiguous
  candidates, 970 historical-artifact refs, 2,862 non-canonical-scope refs,
  and 32,535 unresolved refs. The eligible missing-source count is now 16,675;
  the refreshed selection checksum is
  `cf23888c4970b2f4514dc2bdf1467eb0efa4292c34c81865e9393807c589af90`.
- The existing `audit-candidate-corpus-lineage-v1.mjs` remains diagnostic-only:
  it reports 4,951 candidates but assigns the prohibited fallback
  `workspace-active-v1` and derives `graph-tree:<tree_node_id>` as a graph
  revision. That receipt must not seed CandidateOrdinal promotion. A new
  cohort producer must join exact packet/source refs to `graphify_files` and
  carry the measured workspace/source revisions without fallbacks.
- The new exact-join cohort audit finds 661 packet rows joined to Graphify,
  128 with the repaired `graphify_files.workspace_revision`, and 11 with
  exact source-plus-packet/chunk identity. The writer now persists and reads
  back workspace revision; the remaining cohort blocker is explicit graph
  revision ownership. No synthetic workspace revision or tree-node graph
  revision may fill that gap.
- An existing structural graph receipt is not compatible with this cohort:
  it uses `workspaceRevision=ws:0084288f26` and
  `graphRevision=graph:ws:0084288f26`, while the current source manifest is
  SHA-256 revision `sha256:b19b04...`. Reuse is therefore rejected until a
  graph snapshot is rebuilt and independently bound to the current workspace
  revision.
- The current-revision structural graph proof was run with the SHA-256
  workspace revision and produced a deterministic empty, non-authoritative
  artifact: 62,802 hyperedges and 603 feature relationships were read, but
  all 63,405 kernels were excluded for workspace-revision mismatch. This
  proves the graph projector path, not graph evidence for the current cohort;
  relationship revision ownership must be repaired before PPR or graph
  features can enter CandidateOrdinal.
- `GraphRevisionV1` is now fixture-proven in
  `scripts/atlas/prove-graph-revision-v1.mjs`: relationship order is invariant,
  relationship addition and workspace changes alter the digest, and mixed
  workspace or missing-checksum kernels are rejected. The production snapshot
  builder now requires explicit workspace/candidate/ordinal inputs, rejects a
  caller-supplied graph revision, and derives `graphRevision` from the included
  relationship kernel set. The current live rebuild derived an empty,
  deterministic graph revision because all 63,405 available kernels remain
  historical.
- The read-only `SourceRefBindingCandidateV1` audit now confirms that the
  existing `atlas_source_refs` registry has 22,487 rows, but it is not yet an
  approved alias/binding authority. It classifies packet refs as 17,208
  `EXACT`, 855 `NORMALIZED_EXACT` review candidates, 2,548 `AMBIGUOUS`, and
  41,048 `UNRESOLVED`. Only exact current-workspace bindings are promotable;
  normalized matches remain review-only until an explicit durable alias
  relation is approved. Report: `docs/reports/source-ref-binding-v1.json`.
- The binding audit does not write `atlas_source_refs`, `atlas_packets`, or
  Graphify rows. It establishes the missing relational boundary: packet ref →
  canonical source → observed `sourceRevision` and `workspaceRevision`.
  `atlas_packets.source_revision` is not required when that revision is
  derived through the proven source binding.
- The graph-revision owner audit identifies the current stale producer values:
  all 62,802 `atlas_hyperedges` rows carry `workspace_revision=git:0084288f26`
  and `graph_revision=taxonomy-edges-v1-2026-05-08`, while the current source
  observation is `sha256:b19b04...`. The 24 `graph_analysis_runs` rows use
  `workspace:parent-atlas`, also not the current observation. This is an owner
  and materializer alignment problem, not evidence that the relationship rows
  are current. Report: `docs/reports/graph-revision-owner-v1.json`.
- The four-layer source-lineage audit confirms that `atlas_source_refs` is a
  stable-identity layer with 22,487 rows and Graphify is a proven source-version
  observation layer with 768 rows. The durable alias relation and the
  workspace-scoped source-binding relation are both absent. A read-only current
  projection joins 661 packet rows to Graphify, but only 128 currently carry
  the active workspace revision. Report: `docs/reports/source-lineage-model-v1.json`.
- The same audit found `0/768` Graphify source refs currently overlap the
  `atlas_source_refs.source_ref_key` registry. The proposed foreign keys are
  structurally valid, but applying the migration before reconciling these
  identity namespaces would create no usable binding rows. Identity
  reconciliation is therefore required before migration application.
- The authorized Graphify source batch applied 128 packet-targeted rows to
  non-production workspace `625743d2-092b-4fa8-abe0-9dc094920c80` under the
  current source-manifest revision, with independent readback proven. This
  repaired workspace lineage on existing Graphify sources; it did not expand
  the exact packet/source join, which remains 661. Report:
  `docs/reports/graphify-source-inventory-batch-readback-v1.json`.
- The source-reference audit now includes `feature_ontology_tuples` as a
  separate population: 27,863 distinct tuple source refs, 322 raw-exact
  Graphify matches, 416 basename-only diagnostic matches, 37 ambiguous
  matches, and 27,088 unresolved. This confirms ontology tuples cannot inherit
  packet-corpus coverage and require their own reviewed source-binding cohort.
  Report: `docs/reports/graphify-source-ref-resolution-v1.json`.
- The PostgreSQL FTS receipt is operational but not aligned: the
  `compute_codebase_chunk_search_vector` producer is detected, the
  `search_vector` GIN index is present, but the document producer is `MIXED`
  while the query lane uses `english` (`configurationAligned=false`). This is
  an independent lexical-lane gate and does not weaken or redefine the
  canonical `semantic_768` representation. Report:
  `docs/reports/postgres-fts-configurations-v1.json`.
- The `MIXED` FTS result is explained by the producer definition: natural
  language fields use `english`, while AST identifiers/imports/exports use
  `simple`. Preserve this dual-tokenization for now; do not replace the whole
  vector with one dictionary. A future identifier lane may justify a second
  vector, but that requires a focused benchmark and separate index ownership.
- Feature-ontology relationship preview is now fail-closed on lineage. It no
  longer substitutes the historical `git:0084288f26` workspace revision; the
  materializer derives `workspace_revision` only through a unique exact
  `feature_ontology_tuples.source_ref` → `graphify_files.source_ref` join and
  accepts only source-manifest `sha256:` revisions. The 603-row dry run
  prepared 0 relationships and rejected all 603 because the current tuples
  have no exact Graphify workspace binding. No relationship apply is allowed
  until that source-binding cohort exists. Report:
  `docs/reports/feature-ontology-relationship-materialization-v1.json`.
- Domain/ontology separation is now fixture-proven in
  `scripts/atlas/prove-domain-ontology-taxonomy-v1.mjs`: domain classification,
  ontology concept membership, and topology membership use distinct predicates
  with evidence references. The production domain list remains flat with
  aliases and scoring; `taxonomy_nodes`/`taxonomy_edges` remain the hierarchical
  topology; `OntologyLinkedTupleV1` is the evidence-bearing bridge and reviewed
  promotion still owns canonical `ENTITY_CLASSIFIED_AS`. Report:
  `docs/reports/domain-ontology-taxonomy-proof-v1.json`.
- AST structural revision is now independently fixture-proven in
  `scripts/atlas/prove-ast-structural-revision-v1.mjs`. Its revision is bound
  to source revisions/content digests, parser version, AST materializer, and
  edge extractor; it is deterministic under input reordering and rejects
  incomplete source bindings. This is separate from the KAG/FI relationship
  graph revision. Report: `docs/reports/ast-structural-revision-v1.json`.
- `graph-prod-01-build-production-structural-snapshot-v1.mts` is now explicitly
  labeled as a `RelationshipGraphSnapshotV1` producer for the KAG/FI incidence
  domain. It records `astGraphRevision: null`; AST structure must enter later
  through a separate composite projection rather than being inferred from
  hyperedges or ontology relationships.

Required order before package promotion:

1. Approve the source-binding authority and explicit aliases; do not promote
   normalized, basename, suffix, or fuzzy matches.
2. Repair or identify the relationship graph-revision owner, then rebuild a
   current-workspace graph snapshot; do not derive graph revision from a
   tree-node ID.
3. Prove packet-to-Graphify source and content-hash lineage; do not mass-stamp
   workspace revisions.
4. Produce a revision-qualified CandidateOrdinal snapshot and complete feature
   matrix input.
5. Run labeled held-out ranking evaluation; the current synthetic exact-rerank
   receipt is diagnostic only.
6. Prove Valkey prefill MISS/HIT replay and required namespace readiness.
7. Replay deterministic DAG templates through the script-level validator.
8. Only then wire the proven pure contracts into `packages/parent-atlas`.
9. Train or benchmark a neural decoder challenger last, behind explicit
   approval and promotion gates.

The pure DAG authority boundary is now fixture-proven in
`scripts/atlas/prove-kernel-dag-validator-v1.mjs`. `KernelDagCandidateV1`
is non-authoritative and non-executable; the validator binds it to frozen
kernel, lineage, runtime-capability, permission, and budget inputs before
`TypedRepairDagV1` can be constructed. The fixture covers acceptance plus
cycle, unknown function, forbidden relation, stale candidate/graph ordinals,
revision mismatches, missing evidence, argument-schema failure,
unauthorized mutation, missing validator, unavailable runtime capability, and
budget overflow. Report: `docs/reports/kernel-dag-validator-v1.json`.

This remains `PROVEN_FIXTURE_ONLY`: live lineage-qualified CandidateOrdinal,
live runtime capability evidence, live tool execution, and a trained neural
decoder are not proven. AST identifier tokenization remains separate from
English FTS tokenization, and `semantic_768` remains unchanged.

The ReAct role is bounded exception replanning only. OaK remains the frozen
typed kernel, and the neural decoder remains a proposal generator rather than
an execution authority.

### DAG incubation evidence

`node scripts/atlas/prove-frozen-dag-v1.mjs` is now `PROVEN` for the isolated
read-only fixture. It proves deterministic node/edge ordering, reversed-input
checksum invariance, acyclicity, topological generations, ready-set
derivation, execution-state replay, and the orthogonal mutation transitions
through `ROLLED_BACK`. Generation semantics are explicitly
`longest_dependency_distance_from_source`. The current DAG checksum is
`2a74d304f27f0f98cc4e84548f645658bdf89d337faa6a5c2cf17a442d520584`. This does not yet
prove the append-only PostgreSQL event projection, live bounded replay, or
neural DAG quality. Those remain promotion gates.

The existing Parent Atlas temporal ledger, runtime, and PostgreSQL repository
fixture suites also passed 16/16 tests. This proves the fixture-level event
and projection substrate; it does not prove live database readback or neural
decoder promotion.

Replay admission is now `PROVEN` for the full comparable code corpus:
`admittedByBoth=10135`, `replayOnlyEligible=0`, and
`indexerOnlyEligible=0`. The receipt is read-only and remains limited to the
scanner-comparable extensions; it does not prove packet lineage, ranking
quality, Valkey MISS/HIT behavior, or decoder readiness.

### REL-01A current-workspace ontology cohort census

`scripts/atlas/audit-feature-ontology-current-cohort-v1.mjs` now provides a read-only exact-source census against the observed workspace revision
`sha256:b19b04b6b19a1fe0cfd48d2fa9507f9e7055f9f3dfed277d2e3d5dea3303f4dc`.
The live result examined 90,600 tuples across 27,863 distinct source refs and
found 144 unique current Graphify sources with 447 current-workspace tuples.
Those tuples are exclusively `BELONGS_TO_DOMAIN`, `CLASSIFIED_AS`, and
`IMPLEMENTS_FEATURE` (149 each); `eligibleUsesConceptTuples=0`, so no current
relationship cohort exists for the existing `USES_CONCEPT` preview lane.
The result is `CURRENT_RELATIONSHIP_COHORT_EMPTY`, not a promotion failure:
exact joins are proven for the bounded source cohort, while 549 exact-bound
tuples still lack a workspace revision and 89,604 examined tuples have no
exact Graphify source. No database writes occurred.
Report: `docs/reports/feature-ontology-current-cohort-v1.json`.

REL-01B remains blocked until a current `USES_CONCEPT` cohort is produced or
the relationship-kernel owner explicitly defines a reviewed mapping for the
current taxonomy predicates. Do not reinterpret taxonomy predicates as
`USES_CONCEPT`, stamp historical graph revisions, or add GPU to the
Tree-sitter/chunker authority path. Keep 8095 CPU structural analysis and
8098 optional GPU acceleration separate.

The REL-01A integration bundle is now installed before package promotion:
`scripts/atlas/lib/feature-ontology-current-cohort-v1.mjs` contains the pure
fail-closed classifier and
`packages/parent-atlas/test/feature-ontology-current-cohort-v1.test.mjs`
passes 6/6. The live audit now limits its census to the intended
`USES_CONCEPT` predicate rather than counting taxonomy rows: 603 tuples, 7
exact source refs, 0 current Graphify bindings. The generated receipt remains
`CURRENT_RELATIONSHIP_COHORT_EMPTY`; `relationshipGraphRevision` is not
assigned. Bundle files were reviewed from
`C:\Users\james\Downloads\parent-atlas-rel-01a-current-ontology-cohort.zip`;
the ZIP's generated report and unrelated graph-revision scripts were not
copied.

The current `USES_CONCEPT` population is `603` rows from
`atlas-packets-ontology-v1` across seven source refs. None has an exact
Graphify row. Six are absent from the current workspace observation, while
`src/lib/server/valkey.ts` is observed but not yet Graphify-materialized.
This confirms the next gate is targeted source observation and Graphify
coverage for this seven-file cohort, not a predicate rename and not
taxonomy-to-`USES_CONCEPT` coercion.

REL-01A now records the existing root-prefix convention as a review-only
candidate: `sveltekit-frontend/` + frontend-relative ref. The refreshed
receipt finds 6 observed alias source refs covering 595 of the 603 tuples;
the seventh ref (`src/lib/server/valkey.ts`) has no observed alias because the
current checkout has no matching `src/lib/server/valkey.ts` file. These are
not eligible bindings yet. Approval must establish the alias contract and
then a targeted Graphify batch must provide exact source observations before
REL-01B can run.

The refreshed workspace observation explains the seven-ref mismatch: six
tracked files exist under repo-relative refs such as
`sveltekit-frontend/src/lib/server/ai/langgraph-client.ts`, while the legacy
ontology tuples use frontend-relative refs such as
`src/lib/server/ai/langgraph-client.ts`. REL-01A correctly rejects this as
non-exact rather than silently adding the `sveltekit-frontend/` prefix. The
next source-binding decision is therefore to approve and version that one
explicit root-prefix alias (or classify the tuples as historical), then rerun
the census. No basename, suffix, or fuzzy resolver is allowed.

REL-01A3 explicit alias review is now integrated and validated. Receipt:
`docs/reports/feature-ontology-explicit-alias-v1.json`. The resolver proposes
6 `ROOT_PREFIX_ALIAS` mappings covering 595 tuples, but keeps them
`promotable: false`; the seventh `src/lib/server/valkey.ts` row is correctly
classified `DUAL_NAMESPACE_COLLISION`. Selection checksum:
`349253cdef7ba59e0a90d7fde6bfdec8526b6f4e1dbc9fb17797c9bd6120b79a`.
`rel01bAllowed` remains false. No alias table, tuple, Graphify, or graph
revision write was performed.

SOURCE-REG-01 is now implemented as a literal-equality read-only audit at
`scripts/atlas/audit-feature-ontology-alias-target-registry-v1.mjs`. The live
receipt confirms the frozen checksum, but all six canonical
`sveltekit-frontend/src/...` targets are currently missing from
`atlas_source_refs` (`registeredUniqueTargets: 0`, `missingTargets: 6`).
This is a registry reconciliation blocker, not a reason to apply the alias
migration or run Graphify persistence. Registry `content_hash` remains
identity metadata only and is not treated as freshness proof.

The six-row source-registry insert is now `APPLIED_AND_READBACK_PROVEN` in
`docs/reports/feature-ontology-alias-target-registry-apply-v1.json`. The
Graphify batch runner was then updated to accept the approved alias receipt as
an explicit selection input. Its dry run selected exactly the six canonical
`sveltekit-frontend/src/...` refs with `canonicalWriteAttempted: false`.
Graphify persistence remains a separate authorization gate.

After the six-source Graphify apply/readback, the packet-lineage census
`scripts/atlas/audit-feature-ontology-packet-lineage-v1.mjs` examined all 603
`USES_CONCEPT` tuples. It records 595 `PACKET_CONTENT_LINEAGE_MISSING` rows
and 8 `ALIAS_NOT_APPROVED` collision rows. Packet/chunk identity remains a
separate hash domain from whole-source Graphify content. Fresh ontology
evidence is still zero; REL-01B and relationship graph revision derivation
remain blocked unless packet source revision can be proven or the ontology is
regenerated.

REL-01A4 evidence-freshness proof is now implemented as a separate read-only
census at `scripts/atlas/audit-feature-ontology-evidence-freshness-v1.mjs`.
Its first live result examines all 603 `USES_CONCEPT` tuples and finds 595
`ALIAS_NOT_VERIFIED` rows plus 8 `DUAL_NAMESPACE_COLLISION` rows, with
`eligibleFreshUsesConceptTuples: 0`. This is the correct fail-closed result:
the alias review does not prove that the historical ontology assertions were
extracted from the current source bytes. REL-01B and relationship graph
revision derivation remain blocked until alias verification, current Graphify
observations, and packet/source content lineage are all proven.

The read-only alias review receipt is now generated at
`docs/reports/feature-ontology-source-alias-review-v1.json`. It records 6
observed alias source refs covering 595 tuples, 1 unresolved source ref, and
0 promotable bindings. The `ACTIVE_APP_RELATIVE_V1` mapping remains
`EXPLICIT_ALIAS_REVIEW_ONLY`; no canonical authority, Graphify lineage, or
relationship graph revision changed. The next decision is explicit alias
approval/versioning or historical classification, followed by targeted source
observation for the approved six refs.

REL-01A5 fresh ontology extractor ownership is now audited by the read-only
`scripts/atlas/audit-feature-ontology-fresh-extractor-v1.mjs`. Receipt:
`docs/reports/feature-ontology-fresh-extractor-v1.json`. All six approved source
files exist, all six local SHA-256 digests match the workspace/Graphify source
observations, and the bounded Graphify batch is present. The audit found no
compatible current producer for revision-qualified `USES_CONCEPT` candidates:
the legacy generator consumes database feature lanes, the registry materializer
targets a different projection, and the Python code-enrichment lane emits
concepts rather than ontology tuples. Status is
`FRESH_ONTOLOGY_EXTRACTOR_OWNER_MISSING`; no Postgres, Qdrant, Neo4j, or Valkey
writes occurred. Do not run REL-01B or relationship `--apply` until a reviewed
fresh extractor owner is defined and its dry-run output is independently
validated.

AST-STRUCT-01 is now wired through the dedicated `:8095/ast/chunk` endpoint.
`scripts/atlas/lib/treesitter-structural-observation-v1.mjs` adapts the
`treesitter-chunker` response into revision-qualified
`StructuralObservationV1` rows with stable evidence keys, byte ranges, chunk
identity, and sorted structural edges. The read-only proof
`scripts/atlas/audit-treesitter-structural-observation-v1.mjs` processed all 6
approved current files: 555 chunks and 3,262 edges, 0 request failures. Receipt:
`docs/reports/treesitter-structural-observation-v1.json`.

This does not make Tree-sitter or the CPU sidecar an Atlas identity owner.
Unresolved syntax edges remain unresolved until the separate identity adapter
and LSP/compiler-semantic resolution gate proves them. `/extract` concept
results remain review-only NLP candidates and are not substituted for AST
structure or canonical ontology truth.

REL-01A7 fresh ontology extraction is now wired as a bounded read-only dry run
at `scripts/atlas/audit-feature-ontology-fresh-extraction-v1.mjs`. It calls the
existing `:8095/extract` CPU NLP/Tree-sitter endpoint for the six approved,
current Graphify sources and emits 300 `atlas.feature-ontology-fresh-candidate.v1`
rows. All candidates carry source/workspace revisions and evidence references,
but remain `REVIEW_REQUIRED` with `canonicalAuthority: false`. The live run
completed 6/6 sources with 0 failures and 0 Postgres/Qdrant/Neo4j/Valkey writes.
Receipt: `docs/reports/feature-ontology-fresh-extraction-v1.json`.

The owner audit now reports `FRESH_ONTOLOGY_EXTRACTOR_OWNER_WIRED_REVIEW_ONLY`.
This does not make the 300 candidates canonical and does not unlock REL-01B:
the next gate is review of the candidate set, taxonomy/domain semantics, and
evidence quality before any relationship preview or persistence.

REL-01A6 fresh candidate authority contract is now implemented at
`scripts/atlas/lib/feature-ontology-fresh-candidate-v1.mjs`. It validates only
reviewable candidates carrying exact `sourceRevision` and `workspaceRevision`
SHA-256 coordinates, source/evidence identity, `USES_CONCEPT`, and explicit
`status: REVIEW_REQUIRED` plus `canonicalAuthority: false`. Focused tests pass
3/3 at `packages/parent-atlas/test/feature-ontology-fresh-candidate-v1.test.mjs`.
This is a contract boundary, not an extractor: no path-only concept inference,
historical tuple rewrite, relationship materialization, or projection write is
permitted. The next implementation decision is to select and review the actual
fresh extractor producer before emitting candidate rows.

REL-01A8 independent source-span/revision validation is now implemented as a
read-only, filesystem-only check (no database/service dependency) at
`scripts/atlas/audit-feature-ontology-source-span-revision-v1.mjs` — the exact
gate `docs/reports/feature-ontology-fresh-extraction-multilane-v1.json` names
as its own `nextGate`. It independently re-hashes each of the 6 approved
source files as they exist on disk right now and compares against the
`sourceRevision` every candidate for that file claims; separately, it checks
every candidate for a grounded `sourceSpan` and would validate byte-range
bounds if one existed.

Live result: `SOURCE_REVISION_DRIFT_DETECTED`. Two of six sources have
changed since the 2026-08-28 extraction run —
`sveltekit-frontend/src/lib/server/ai/langgraph-research.ts` (48 candidates)
and `sveltekit-frontend/src/lib/server/retrieval/cross-encoder-reranker.ts`
(50 candidates) — 98 of 298 candidates total. The other four sources
(`langextract-reranker.ts`, `langgraph-dag.ts`, `langgraph-client.ts`,
`trace-reranker.ts`, 200 candidates) remain `SOURCE_REVISION_CURRENT`. All 298
candidates report `NO_SPAN_CLAIMED`, confirming the merge receipt's own
`groundedSources: 0` rather than assuming it. Receipt:
`docs/reports/feature-ontology-source-span-revision-v1.json` and `.md`.
`nextGate: RE_EXTRACT_STALE_SOURCES_BEFORE_HUMAN_REVIEW`.

This does not perform any re-extraction, does not filter or rewrite the
multilane candidate set, and does not advance `rel01bAllowed`. The concrete
next decision is whether to (a) re-run REL-01A7's multilane extraction for
just the 2 stale sources and re-validate, or (b) proceed to human review on
only the 200 revision-current candidates while explicitly excluding the 98
stale ones — both remain open, neither is authorized by this entry alone.

## REL-01A8 follow-up: re-extraction resolved 1 of 2 stale sources; the other traces to the
## already-known workspace-revision-drift blocker, not a re-extraction problem (2026-09-08)

Attempted option (a) above: re-ran the extraction chain
(`audit-feature-ontology-fresh-extraction-v1.mjs` → `...-multilane-v1.mjs` →
`...-candidate-validation-v1.mjs` → REL-01A8's own revision check) twice. First run: 304 fresh
candidates across all 6 sources (up from 298), 5 grounded sources (up from 0 — the sidecar
returned real grounded spans this time, not just semantic-inferred ones), and staleness dropped
from 2 sources to 1 (`langgraph-research.ts` and `cross-encoder-reranker.ts` → just
`cross-encoder-reranker.ts`). A genuine bug was found and fixed in the process: REL-01A8's own
span-bounds check read `sourceSpan.start`/`.end`, but the real grounded-span shape is
`startChar`/`endChar` (plus a `text` field) — this false-flagged all 9 grounded spans as
`SPAN_OUT_OF_BOUNDS` on the first re-run. Fixed in
`scripts/atlas/audit-feature-ontology-source-span-revision-v1.mjs` (also now cross-checks the
claimed span text against the live file slice, not just bounds); re-run confirmed all 9
`SPAN_IN_BOUNDS`.

Second full re-run: identical result — `cross-encoder-reranker.ts` stale again, unchanged
candidate/grounding counts. This is NOT a re-extraction flakiness bug. Traced the actual cause:
`audit-feature-ontology-fresh-extraction-v1.mjs` does not compute `sourceRevision` from the live
file — it reads it from a frozen snapshot,
`docs/reports/workspace-source-binding-observation.json` (`observation.bindings[].sourceRevision`,
line 144 of that script). Confirmed directly: that frozen file's recorded revision for
`cross-encoder-reranker.ts` is `sha256:dd7aef6f...`, while the live file's real SHA-256 right now
is `sha256:642aefad...` — genuinely different. No number of extraction re-runs can fix this,
because the extractor never re-reads the live file to compute the revision it stamps — it will
keep copying forward the same stale value from that frozen observation snapshot indefinitely.

This is the same root blocker already tracked at length in
`openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md` under
`NO_CURRENT_COMPLETED_BOUND_SOURCE_OWNER` / workspace-revision drift (that file documents the
identical frozen-observation-vs-live-Postgres mismatch pattern for a different audit). This
session does not re-trigger a fresh bound source-authority cycle to fix the frozen snapshot —
that remains the same deliberately-gated action it has been throughout this investigation.

**Current, honest state of the 304-candidate pool**: 253 candidates across 5 sources
(`langgraph-client.ts`, `langgraph-dag.ts`, `langgraph-research.ts`, `trace-reranker.ts`,
`langextract-reranker.ts`) are genuinely `SOURCE_REVISION_CURRENT`, span-checked, and ready for
option (b) — human review, excluding the stale source. The remaining 51 candidates (all from
`cross-encoder-reranker.ts`) stay `SOURCE_REVISION_STALE` and excluded from review until the
frozen workspace-source-binding observation is refreshed — not until this file happens to get
re-extracted again. Receipts: `docs/reports/feature-ontology-fresh-extraction-v1.json`,
`docs/reports/feature-ontology-fresh-extraction-multilane-v1.json`,
`docs/reports/feature-ontology-fresh-candidate-validation-v1.json`,
`docs/reports/feature-ontology-source-span-revision-v1.json`. Zero Postgres/Qdrant/Neo4j/Valkey
writes throughout.

## Review triage built for the 253-candidate pool (2026-09-08)

Confidence is uniformly `0.5` across every one of the 253 revision-current candidates — it
carries zero discriminating signal, confirmed by inspecting the actual distribution rather than
assumed. `objectValue` samples show heavy noise mixed with real signal: bare stopwords/prepositions
("into", "from", "via", "optional") sit alongside genuinely plausible code symbols (`const
MIN_JOIN_COVERAGE`, `interface BinaryVectorArtifactV1`, `type ResearchDomain`).

Built `scripts/atlas/build-feature-ontology-review-triage-v1.mjs` — a purely mechanical, defensible
lexical classifier (not a semantic quality score) that sorts the 253 candidates into four buckets
without changing `status`/`canonicalAuthority` on any row (every row stays `REVIEW_REQUIRED` /
`false`): `GROUNDED` (7 — real source-span evidence, review these first), `LIKELY_SYMBOL` (72 —
matches a real `const`/`function`/`type`/`interface`/`class` declaration pattern), `LIKELY_NOISE`
(26 — stopwords/short fragments), `UNCERTAIN` (148 — the bulk, genuinely needs a human look).
Receipts: `docs/reports/feature-ontology-review-triage-v1.json` and `.md`. This makes the human
review gate tractable; it does not perform the review itself, and grants no candidate canonical
authority.

## Human review decision recorded on the 253-candidate pool (2026-09-08)

Operator reviewed the triage summary directly and made the actual approve/reject call. Recorded
via `scripts/atlas/apply-feature-ontology-human-review-decision-v1.mjs` (explicit
(objectValue, sourceRef) allowlist, not a re-derived heuristic — durable record of what was
actually decided): **32 of 253 approved**, 221 rejected. Approved rows get
`status: 'APPROVED_FOR_REL01B_REVIEW'`; `canonicalAuthority` stays `false` on every row, no
Postgres/Qdrant/Neo4j/Valkey write occurred, and `rel01bAllowed` remains `false` — this is a
review decision, not REL-01B (relationship materialization), which stays a separate, further-gated
step.

Approved (deduped: `qdrant`/`Qdrant` and `StateGraph`/`StateGraph` GROUNDED repeats collapsed to
one row each; `Record` dropped as a non-domain TS utility type, not a real concept): 4 GROUNDED
concepts (`qdrant`, `PostgreSQL`, `Neo4j`, `StateGraph`) + 28 `LIKELY_SYMBOL` rows judged
domain-meaningful (real interfaces/types/constants/functions like `PacketIdentityV1`,
`ResearchDomain`, `CanonicalTraceRow`, `traceRerank`, `GRPORerankResult`, `AgentState`,
`hashContent`, etc.). Rejected: the remaining ~44 `LIKELY_SYMBOL` rows (generic locals — `const
result`, `const key`, `const value`, `const row`, etc.) and all 26 `LIKELY_NOISE` rows, plus the 2
duplicate GROUNDED rows and `Record`. Receipts: `docs/reports/feature-ontology-review-approved-v1.json`
and `.md`.

**Next gate (not started here)**: REL-01B itself — the actual `USES_CONCEPT` relationship
materialization into Neo4j/Postgres for these 32 approved candidates — remains open, gated behind
whatever REL-01B's own preconditions turn out to require (this session has not designed or
attempted that write).

## TypeScript error-fixing replacement gate (2026-09-14)

The legacy TypeScript/Svelte repair path is not a governed agentic repair owner. The read-only
owner census in `docs/reports/typescript-error-fixer-owner-audit-v1.json` found seven
mutation-capable legacy surfaces, including `scripts/batch-fix-ts-errors.mjs` and the numbered
batch fixers, plus one structured `svelte-check --output machine` reader in
`scripts/error-resolution/services/error-scanner.ts`. This audit did not run or assert an
80,000-error count. The next implementation gate is
`AGENTIC-TYPESCRIPT-ERROR-EVIDENCE-REPLACEMENT-01`: bounded machine-JSON capture, stable
fingerprints, explicit revision fields when proven, and evidence-only TaskCandidate output.
BeautifulSoup/web research, NLP enrichment, NetworkX, GPU/RTX, and BitFrost/ACE residency are
separate downstream adapters; none may authorize a TypeScript edit or turn stale/crawled data
into canonical error truth. Mutation remains behind `WorkflowActionEventV1`, exact preimage,
approval, bounded execution, and independent validation.

## LINEAGE-E2E-01 pipeline status (2026-10-05)

This is a workstation dependency projection only; the authoritative open gates
are recorded in
`openspec/changes/parent-atlas-ace-rlm-bitfrost-integration/tasks.md`.

| Stage | Current status | Remaining proof |
|---|---|---|
| Qualified packet/chunk seed | `PARTIAL_PROVEN` — one real row passed `qualifyEvidenceV1` as `CHUNK_REVISION_QUALIFIED` | Re-select and freeze from the current qualified cohort with all evidence refs |
| JSONL evidence | `CONTRACT_PRESENT / NOT_RUN` — current proof constructs a JSONL-shaped object directly | Run an existing parser/builder with real parser and producer revisions |
| POS tagging | `COMPONENT_RESPONSE_PRESENT` — 8095 returned token assertions | Preserve exact token identity, UTF-8 byte spans, and tagger revision into the typed output |
| Domain classification | `SAME_PACKET_CLASSIFIER_PASS_PROVEN / FEATURE_ROUTING_NOT_PROVEN` — the 2026-10-05 read-only E2E replay invoked `:8095 /analyze` on the frozen packet; exact packet/source/workspace identity and input hash matched; model revision and NB/LR outputs are in `docs/reports/lineage-e2e-01-derivation-slice-v1.json` | Evaluation remains `BLOCKED`: no independently labeled frozen holdout, exact checkpoint training-member manifest, or live full probability vectors. The local evaluator prints diagnostic metrics only; do not index model outputs or promote labels. |
| Feature setup | `SCAFFOLD_OUTPUT_ONLY` — builder output uses hard-coded revisions and a legacy representation label | Use actual producer revisions; do not synthesize missing `representationRevision` |
| Routing | `NOT_EXERCISED` | Invoke the existing routing owner from the same classified feature input |
| pgvector retrieval | `CANDIDATE_RETURNED / LINEAGE_PARTIAL` — selected chunk was rank 2; representation revision absent | Repeat read-only against the frozen seed/query and retain exact candidate evidence |
| ContextManifest | `NOT_ASSEMBLED` | Build a proposal only from the same identity-qualified candidate and prove readback shape |

The current receipt is `E2E_01_SLICE_PARTIAL`, `canonicalAuthority=false`, and
`proofUsable=false` at
`docs/reports/lineage-e2e-01-derivation-slice-v1.json`. Its
`semantic_768@v1` value is a legacy label, not a representation revision; the
report's “no stage differs” summary accepts absent fields and must not be
treated as identity-preservation proof. Keep the older checked semantic
retrieval/ContextManifest canary scoped to that prior test; it does not close
this vertical derivation path. No datastore writes, representation backfill,
cache population, or admission apply are authorized here.

## OpenSpec analysis pipeline and structural challenger status (2026-10-05)

The owning unchecked gates are in
`openspec/changes/parent-atlas-pass-fabric/tasks.md` under “Existing OpenSpec
analysis pipeline gate closure” and “Codebase-Memory structural challenger.”
This workstation section is only a dependency/status projection; it does not
create owners or authorize install, indexing, model execution, persistence, or
task-state changes.

| Workstream | Current status | Remaining proof / boundary |
|---|---|---|
| PostgreSQL health tri-state | `WIRED_FOCUSED_TESTS_PASS / LIVE_API_UNRESPONSIVE; DB_CONTAINER_HEALTHY` (2026-10-06: app root and database health GETs timed out without HTTP response; container reports healthy and in-container `pg_isready` accepts connections; focused suites 24/24) | Do not infer DB failure from the app timeout. Live API readback, `57P03`/recovery, and repair suppression remain unproven; do not restart or induce an outage. See `DB-READY-TRISTATE-01` in `openspec/changes/parent-atlas-pass-fabric/tasks.md`. |
| Model/embedding receipt | `ARTIFACT_PROVEN / RUNTIME_BINDING_PARTIAL` per supplied 2026-10-03 independent readback | Independent receipt verifier must bind artifact checksum, pooling, model/tokenizer/input-policy revisions, producer, and active runtime; `:8097` source fix was not deployed in that readback |
| EvidenceCard corpus owner | `OWNER_DRIFT_UNRESOLVED` | Reconcile generated `atlas.openspec-evidence-card.v1` against the legacy persisted census contract with current producer/readback |
| OpenSpec task ordinal map | `BLOCKED_OWNER_COMPATIBILITY` | Extend/reconcile existing discriminated ordinal owner; preserve packet consumers and prove per-task revision and independent readback |
| NLP grounding / ontology tuples / dependency candidates / hypergraph | `OPEN_DIAGNOSTIC_AND_ADMISSION_GATES` | Reuse `:8095` and existing tuple/hyperedge owners; exact grounded spans/revisions first; all durable writes stay gated |
| Packet incidence / HyperRAG multihop | `EDGE_COHORT_ABSENT / PACKET_BRIDGE_UNPROVEN` | Fresh PostgreSQL `READ ONLY` census: `graphify_edges` 0 and `atlas_packet_incidence` absent; no structural edge exists to resolve. A separate existing frozen execution now proves 24,456/24,456 exact `atlas_workspace_source_bindings` matches, but only 16,151 source/revision-qualified packet rows; 127,845 packet/chunk lineage rows have evidence refs while chunk-index revision mirrors and 116,743 vector representation revisions remain missing. The enrichment diagnostic now uses the binding owner and treats packet workspace fields as mirrors. It remains blocked until a real current structural edge cohort and admitted graph snapshot exist. No Graphify refresh or persistence. See `HYPERRAG-LINEAGE-02..09`. |
| Codebase-Memory MCP | `POLICY_ADMITTED / RUNTIME_INTEGRATION_OPEN` (2026-10-06 local; v0.11.0) | Narrow `WORKTREE_STRUCTURAL` challenger only. Diagnostic definition, outline, snippet, and bounded import-candidate adapters parse measured JSON shapes but remain unwired; Atlas identity and graph snapshot binding are unresolved. One shared-file query (`quantizeGemmaLegalOutput`) returned one bounded CBM file hit; the snippet matched current source exactly. Atlas FTS returned the exact-path candidate plus two relative-path `card:`/`qdrant:` rows with identical content MD5 but distinct stable keys; they lack proven canonical chunk/source/workspace revision identity and must not be merged by path/hash. The `code_retrieval_chunks` rows inspected expose no packet/source/workspace revision fields; `card:`/`qdrant:` content hashes have no qualified hash contract. Strict `resolveCanonicalIdentityV2` has no production caller in the searched server tree; V1 RRF use was not proven to own these FTS rows. No canonical candidate resolution is proven. CBM `raw_match_count=0` despite its one reported match remains unexplained. The two earlier probes remain absent from the FTS corpus. This is not full parity or index freshness. Import probe: one source-verified positive, one known-importer false negative; empty remains UNKNOWN. Bounded `search_code` remains text-only. Exact snapshot binding, identity binding, same-query parity, `detect_changes` symbol diagnosis, negative-result verification, token accounting, and rg fallback remain open |

**CBM measurement/admission addendum (2026-10-05 local):** the installed index is
`sveltekit-frontend/src` (74,735 nodes / 250,913 edges; indexed
2026-10-06T01:29:49Z) plus the existing workflow subtree; its branch metadata
does not independently bind it to current HEAD. `qn_pattern` route discovery
plus `HANDLES` returned the indexed GET/POST interaction handlers and matched
the current source exports. `/api/auth/login` returned five direct caller
files, matching the five exact source callsites. `DATABASE_URL` returned 18
candidate consumers; one (`getPgPool`) was source-verified, not the entire
set. The `users` Table node resolves to a historical migration and has no
observed `WRITES` edge; current Drizzle defines `users` separately. CBM
`WRITES` is a code-level variable/field/method relation, not database-table
ownership. A separately recorded `scope=impact` run matched the known changed-
file cohort (557 files) but returned zero seed/impact/module symbols:
`FILE_DIFF_ONLY_PROVEN / SYMBOL_IMPACT_NOT_PROVEN`. Full paging through indexed
`src/` files and the `scope=files` variant remain unverified. The operator
accepted a narrow `WORKTREE_STRUCTURAL` policy for definitions, outlines,
snippets, import candidates (verify independently), and bounded text only. The
runtime handler remains unbuilt. Cross-ledger measurements are recorded
evidence, not reruns in this pass; they do not prove same-query Atlas parity or
revision freshness. Freshness, canonical identity, empty-as-unknown, external
negative verification, token accounting, exact fallback, and import-candidate
verification remain gates. Blast radius, route-to-handler ownership,
SQL/table writes, CALLS-as-evidence, and negative connectivity claims are
excluded. No semantic snapshot, Graphify, or canonical datastore was changed.

Dependency ordering is a DAG: model receipt readback gates semantic
persistence; task-card parity and evidence/task joins gate a task-universe
ordinal map; grounded NLP feeds ontology tuples and dependency proposals;
those feed hypergraph projection; packet incidence is an independent
prerequisite to multihop. Codebase-Memory evaluation is optional and does not
block canonical Graphify/HyperRAG work. No service restart, Graphify refresh,
database/Qdrant/Neo4j/Valkey write, Codebase-Memory install/index, or model call
was performed by recording this status.

## Code intelligence indexing → agentic retrieval alignment (2026-10-05)

This section consolidates the requested AST/CST, symbol, metadata, embedding,
taxonomy, ranking, topology, graph, and accelerator work into the existing
owners. It is a workstation dependency projection, not a new index/schema
owner. OpenSpec task ledgers remain authoritative. Presence below means source
or contract found; it does not mean a current complete-corpus run, live caller,
or evidence-admissible output was proven.

| Stage / capability | Current alignment | Gap / next proof |
|---|---|---|
| Source inventory and chunking | `PARTIAL` — 8095 Tree-sitter/AST sidecar and tRPC `astSidecar.chunk` exist; a real diagnostic composition has returned chunks/edges | Prove a deterministic, incremental, multi-repository source→chunk inventory with exact source bytes, byte spans, parser revision, source/workspace authority, and independent readback; do not equate sidecar output with admitted index rows |
| CST/AST, functions/modules, symbols | `OWNERS_PRESENT / LINEAGE_PARTIAL` — AST operation, structural compiler, symbol/tree identity contracts, and code-index APIs exist | Carry exact `treeNodeId`/symbol version, file/module ownership, source span, source revision, and workspace revision through the actual index writer and retrieval response; raw names and Graphify nodes alone are not canonical identities |
| Structured metadata and relation tuples | `PARTIAL` — `codebase_chunk_index` exposes chunk metadata; separate structural facts, ontology tuple, and hyperedge owners exist | Freeze a typed metadata vocabulary and map subject–predicate–object relations through grounded evidence; do not flatten graph relations into arbitrary key/value tags or create a duplicate tuple/index owner |
| Canonical dense representation | `OWNER_PRESENT / CURRENT_LINEAGE_BLOCKED` — Atlas `semantic_768` uses `content_embedding_768`; Go Retrieval has a read-only retrieval role; Codebase-Memory's local Nomic/int8 vectors are a separate challenger | Independently bind producer/model artifact, tokenizer/input policy, pooling, normalization, recipe, input chunk identity, and representation revision; no vector import or cosine-score mixing based on dimension alone |
| Lexical/trigram and query taxonomy | `OWNERS_PRESENT / FULL-PATH_UNPROVEN` — PostgreSQL lexical/trigram, QueryAnalysis/RetrievalPlan, and domain-classifier code exist | Prove query→taxonomy/intent→bounded lane/parameter plan→candidate results with policy revision and evaluation; classification may route, never create identity or evidence |
| Go Retrieval and gRPC | `EXECUTOR_PRESENT / INDEX-WRITER_NOT_PROVEN` — Go Retrieval protobuf/gRPC returns candidate metadata and queries existing stores; Go CodeIntel has separate gRPC lookup/cluster-summary methods | Prove one caller chain from indexed AST artifact through identity normalization into Go Retrieval and the existing single fusion owner; keep Go Retrieval an executor, not a second index/fusion/canonical writer |
| Top-K and reranking | `IMPLEMENTATIONS_PRESENT / LIVE_EVALUATION_PARTIAL` — SearchRuntime/reranker, deterministic Top-K fixtures, and cross-encoder/GPU challenger code exist | Freeze candidate snapshot, query/representation revisions, parameter source, tie-breaking, and held-out relevance evaluation; no extra vote for executor/reranker variants |
| KMeans, SOM 20×20, centroids | `DERIVED_OWNERS_PRESENT / ADMISSION_BLOCKED` — scripts/workers/cache owners exist; existing SOM reconciliation is partial | Bind assignments to a sealed canonical ordinal map and source/representation revisions; prove CPU/GPU parity and bounded routing benefit before any cache or retrieval-policy use |
| SVD/UMAP, latent/autoencoder, MLP features | `SCAFFOLDS_AND_ARTIFACTS_PRESENT / CURRENT_COHORT_BLOCKED` — latent, SVD/manifold, autoencoder and feature code exist | Resolve canonical training/input cohort, artifact/checkpoint provenance, reproducibility, and held-out quality; derived coordinates/features remain non-authoritative and cannot replace `semantic_768` |
| Hidden state, KV, tensor residency | `POLICY_BOUNDARY_DEFINED / PERSISTENCE_FORBIDDEN` — residency/cache designs exist | Do not persist hidden thoughts, model KV cache, or raw hidden-state tensors. Any permitted derived feature needs a separately reviewed contract, privacy/retention policy, checksum, and noncanonical status |
| Quaternion/SO(4), Hilbert, YaRN, Titans/SSM | `MIXED / NOT_ONE_PIPELINE` — quaternion/manifold and Hilbert routing references exist; YaRN belongs to generation-runtime configuration | Keep routing geometry separate from identity and retrieval truth. Treat Titans/SSM as model-architecture research unless a concrete owner/caller is found; do not imply that YaRN, rotations, or a model name enriches the code index |
| PageRank/PPR and graph/hypergraph | `ALGORITHM_OWNERS_PRESENT / CURRENT_INCIDENCE_BLOCKED` — CPU/GPU parity and HyperGraphRAG/ontology owners exist | Use only a current revision-qualified graph and packet-bound incidence; taxonomy edges are not packet incidence. Keep ranking diagnostic until its nodes resolve to canonical evidence |
| DAG synthesis and agentic dense search | `CONTRACTS_AND_FACADES_PRESENT / VERTICAL_PATH_PARTIAL` — query analysis, retrieval planning, execution-spine, ACE/ContextManifest, and Go retrieval contracts exist | Prove the same query/candidate through bounded plan→retrieval→canonical resolution→ContextManifest with identity/revision/checksum parity; generated parameter changes remain proposals until validators pass |
| simdjson, queues, mmap/tensors, bit encoding, RTX/cuTile/SIMT | `OPTIMIZATION_CANDIDATES / NOT_END_TO_END_PROVEN` — parser bridge, queue/worker, memory-map, and GPU source artifacts exist | Benchmark only after the canonical CPU path is frozen. Require bounded concurrency, immutable input snapshot, explicit binary layout/encoding revisions, checksums, CPU-oracle parity, and resource approval; ordinals/packed bytes are never identity |

### Consolidated existing-owner task crosswalk

No new `CI-*` task IDs are created here. This projection maps the requested
work to the existing OpenSpec owners; checked fixture/contract tasks remain
checked only for their stated scope, and no open item is promoted by this
crosswalk.

| Workstation capability | Existing owner and task IDs | Consolidated completion state |
|---|---|---|
| Deterministic source inventory / chunking | `openspec/changes/parent-atlas-canonical-directory-ingestion-fabric/tasks.md`: `DIR-INDEX-00A..C`, `DIR-INDEX-01A..D`, `DIR-INDEX-02A..E`; retrieval-lineage ledger: `SOURCE-CHUNK-MATERIALIZATION-BINDING-01`, `INDEXED-PLACEHOLDER-ENRICHMENT-02B`, `CONTENT-HASH-FORMAT-HETEROGENEITY-01` | Ownership, fixture inventory, chunk contracts, and bounded replay are checked. Full live directory ingestion and exact current packet→chunk lineage remain open. No `CANONICAL-CHUNK-PRODUCER-OWNER-01` task exists in the ledger; do not treat that earlier crosswalk label as an OpenSpec task. The recorded blocker is structural: Graphify membership has whole-file SHA-256, while chunk `content_hash` is chunk-scoped and often legacy 16-hex; source-path matches do not prove chunk identity. Continue only through the existing `DIR-INDEX-05+` and exact-lineage gates. |
| Representation registry / lexical metadata | Same directory-ingestion ledger: `DIR-INDEX-03A..D` checked; `DIR-INDEX-04A` and `04D` checked; `04B` open; `04C` partial | Descriptor/registry contract and one GIN plan-shape proof exist. Weighted lexical producer alignment and a true optional `pg_trgm` identifier lane are not complete; do not call the current fallback trigram search. |
| AST/CST, functions/modules, symbol and source metadata | `openspec/changes/parent-atlas-canonical-directory-ingestion-fabric/tasks.md`: `DIR-INDEX-02B`; `openspec/changes/parent-atlas-pass-fabric/tasks.md`: `ANALYSIS-NLP-GROUNDING-01`; retrieval-lineage ledger: canonical identity/chunk producer gates | Parser/chunk and symbol owners exist; task-level AST/POS live diagnostic is separate from index admission. Exact byte-span + source/workspace revision propagation through the production index writer remains unproven. |
| Domain/concept/action/ontology facts and relation tuples | Pass-fabric `11.4..11.8` (`ANALYSIS-NLP-GROUNDING-01`, `ANALYSIS-ONTOLOGY-TUPLE-01`, `ANALYSIS-DEPENDENCY-CANDIDATE-01`, `ANALYSIS-HYPERGRAPH-01`, `HYPERRAG-INCIDENCE-OWNER-01`); `openspec/changes/atlas-feature-intelligence/tasks.md`: `FI-10`, `FI-11B` | All remain open. Reuse 8095 and existing tuple/hyperedge owners; exact grounded spans/revisions and admitted packet incidence are prerequisites, not implied by present schemas. |
| EmbeddingGemma `semantic_768` provenance | Pass-fabric `11.1` / `MODEL-RECEIPT-READBACK-01`, `EMBED-RUNTIME-READBACK-01`, and `PF4B-EMBED-*`; directory-ingestion `DIR-INDEX-03` registry | Strict query execution carries configured artifact/tokenizer/input-policy revisions and checksums, but `representationRevision` remains null/unqualified. Fresh 2026-10-06 recipe audit (`n=100` per stratum; `docs/reports/embedding-recipe-census-v1-20261006.json`): the 219,259-row `content_embedding_768_only` cohort sampled 100/100 raw; overlap sampled 100/100 UNKNOWN on that column; tagged-prefix sample had 2/100 UNKNOWN. Raw is supported only for the sampled 768-only cohort, not all rows or active query runtime. Same-day runtime readback (`docs/reports/embedding-runtime-readback-v1-20261006.json`): Ollama tags and `/api/ps` agree on model digest and resident model at 768-D, but live `:8097/health` returns a legacy sparse shape without model/artifact/dimension details; its `device=cpu` conflicts with positive `/api/ps size_vram`, so service build/device binding remain unresolved. Redis unified/legacy PG caches lack recipe/revision identity; `semantic_embedding_cache_v2` has no production callers found. ACE materializer recomputes `featureLabel + summary` via legacy `embedText()` despite selecting stored vector metadata, and can Qdrant-upsert without a qualified receipt; envelope omits representation revision. `embedText()` is shared across query, document, summary, image-caption, clustering, and analysis roles; `embedTextAs()` remains on its legacy chain. No datastore/cache/Qdrant writes or embedding requests. Full caller-role classification, service/runtime binding, corpus/query recipe parity, complete recipe census, pooling and per-row representation lineage remain open; isolate CBM Nomic/int8 vectors. |
| Embedding caller convergence (read-only source census, 2026-10-06) | Pass-fabric `PF4B-EMBED-01`, `11.1`; `scripts/atlas/audit-embedding-direct-endpoints-v1.mjs`; receipt `docs/reports/embedding-direct-endpoint-census-v1-20261006.json` | Existing guard scanned 5,104 files and classified 74 live direct callers, 9 wrappers, 10 route-reachable noncallers, 18 dormant paths, 6 transport owners and 4 diagnostics. `--check` passed with zero new bypasses and four resolved since baseline; because the baseline tolerates known direct callers, this is a no-new-debt ratchet, not convergence proof. The MCP manifest packet builder uses `requestEmbeddingV1` with explicit unprompted-legacy recipe. Separate MCP `server.ts` calls Ollama `/api/embed` for `knowledge_base` Qdrant; not proven to produce canonical codebase `semantic_768`. Go Retrieval uses :8097 first but can fall back to direct `/api/embeddings` when `EMBEDDING_REQUIRE_GPU=false` (default true is config, not live runtime proof). Go index-worker directly embeds batches it upserts to Qdrant without the strict receipt fields in the inspected point contract. Strict app adapter still returns `representationRevision=null`; shared `embedText()` serves query/document/summary/image/clustering/analysis roles. These roles cannot be blanket-migrated as if they share one corpus recipe. No production embedding calls or persistence occurred in this source census. Next: classify caller role, corpus recipe, and authority; converge only canonical codebase semantic production/query paths on a receipt-qualified owner, while segregating compatibility and projection lanes. |
| Canonical `semantic_768` row and writer readback (2026-10-06) | Pass-fabric `11.1` / `MODEL-RECEIPT-READBACK-01`; receipt `docs/reports/semantic-768-writer-ownership-v1-20261006.json`; live schema survey `docs/reports/atlas-indexing-surfaces-embedding-audit-v1-20261006.json` | Read-only Postgres census: `codebase_chunk_index.content_embedding_768` is populated on 219,998/274,465 rows. All 219,998 lack `source_revision`, `workspace_revision`, `representation_revision`, and `lineage_producer_revision`; all have content hash/model/dimension/normalization fields, but only 759 have `embedding_version` and 739 have `embedding_created_at`. The tag split (219,422 unprefixed, 576 task-prefix tagged) is not proof of exact input formatting. Writer census found 19 candidate scripts, with two mutation candidates targeting the 768 column, but no promoted general writer (`OWNER_NOT_PROVEN`); backfill is cohort-scoped. No DB writes. This makes row-level source/workspace/representation/producer lineage the first hard blocker, not the 768-D shape. |
| Semantic backfill apply safety (2026-10-06) | `sveltekit-frontend/scripts/atlas/backfill-codebase-chunk-embeddings.mjs`; `scripts/atlas/apply-lineage-qualified-semantic-768-backfill-v1.mjs`; their operator guides | Both writers fail closed before SELECT/embed/write: the full-corpus script checks authorization then rejects `--apply` before calling its backfill function; the 15-row script checks authorization then throws before reading the candidate map or creating its pool. Do not run apply as a diagnostic. Legacy runnable apply snippets were removed/deprecated in both operator guides. Guard ordering was established by source inspection, not an apply invocation; dry-run only. |
| Query embedding receipt propagation | `sveltekit-frontend/src/lib/server/embedding/canonical-embed.ts`; `sveltekit-frontend/src/lib/server/embedding/embedding-provider-v1.ts`; `sveltekit-frontend/src/lib/server/retrieval/semantic-768-shadow-receipt-v1.ts`; `embedding-service.ts`; `unified-orchestrator.ts` | Strict query evidence still carries `representationRevision=null` and remains diagnostic. Removed the generic receipt helper's `semantic_768:v1` default; shadow receipts now preserve null/unqualified status and verify input/vector checksums. Affected focused specs pass 11/11; `npx tsgo --noEmit --pretty false` passes. Corpus/runtime/producer qualification remains open; no embedding request or datastore/cache write. |
| Analysis AST/POS representation metadata | `analysis/code-feature-registry-enqueue.ts`; `analysis/worker.ts`; `analysis/source-pos-concept-packet.ts`; `atlas/pos-concept-tagging-lane.ts`; `atlas/contracts/feature-extraction-v1.ts`; `analysis/code-evidence-synthesizer.ts` | Removed the fallback that stamped `semantic_768@1` onto AST/POS feature metadata without a vector artifact. These diagnostic contracts now retain `null`; actual semantic tensor and candidate-retrieval contracts remain revision-required. Focused tests pass 11/11 and TypeScript check passes. Runtime embedding producer and corpus lineage remain unproven; no worker job, embedding request, cache, or datastore write. |
| Representation-lineage fail-closed guards (2026-10-06) | `embedding/semantic-lineage.ts`; `embedding/semantic-packet-writer.ts`; `analysis/nlp-feature-compiler.ts`; `ai/trace-semantic-executor-v1.ts`; `ai/trace-reranker.ts` | Removed the `0` representation-revision default from canonical semantic packet lineage; writers require an explicit revision. NLP tuple compilation rejects missing representation lineage instead of copying source revision. TRACE cuVS fallback now requires explicit query revision and exact non-null corpus-row revision parity. Focused lineage/writer/compiler/TRACE suites pass 30/30; `npx tsgo --noEmit --pretty false` and strict OpenSpec validations pass. This is code/fixture hardening only; it does not prove the active producer/runtime, model/pooling/input recipe, or persisted-row revisions. No embedding call or durable write. |
| Recipe audit execution scope | `docs/reports/embedding-recipe-census-v1-20261006.json`; `docs/reports/embedding-runtime-readback-v1-20261006.json` | The 2026-10-06 recipe census issued transient local Ollama `/api/embed` inference requests for cosine comparisons; no vectors or cache entries were persisted. `embeddingRequestPerformed=false` in the runtime-readback receipt is scoped only to that health/tag/process probe and means it did not invoke the app query-embedding path. |
| Embedding service deployment binding | Pass-fabric `11.1` / `MODEL-RECEIPT-READBACK-01`; `docs/reports/embedding-runtime-readback-v1-20261006.json` | Current source commit `b15fc659e5` contains `/api/ps`-backed exact-model health fields, and an isolated image built from it returns matching 768-D artifact/residency fields. The active `legal-ai-go-embedding` (`7788846bf731`) still returns the older four-field `/health` response; its image (`sha256:431ddc0acb6fb8252b003fb514727f2fee9dad6b81735a1cf485dc3d98617fd2`, created 2026-07-29) is absent locally. Live container healthcheck uses `/health` while current Compose specifies `/ready`. Source-build behavior is verified, but active service deployment binding remains open. Do not redeploy/restart the active service or infer hardware placement without the deployment gate; the old `device=cpu` and positive `/api/ps size_vram` fields conflict. |
| Isolated embedding-service smoke | `services/go-embedding-service/Dockerfile`; dated runtime receipt above | Built separate image `atlas-go-embedding-readback:20261006` from source commit `b15fc659e5`, ran only `/health` on loopback `:18097`, verified exact model digest/dimension and loaded status, then removed the temporary container. Redis was isolated/unreachable; no inference, cache, DB, Qdrant, or active service writes. `go test ./...` passed from the service directory (cached). Strict `/embed/v2` receipt and active deployment remain unproven. |
| Embedding model artifact identity | `docs/reports/embedding-runtime-readback-v1-20261006.json` | `ollama show ... --modelfile` bound `embeddinggemma:latest` to a local GGUF blob whose independent SHA-256 matches the content-addressed filename (`0800cbac...52fc515`, 621,867,104 bytes). This blob hash is distinct from the Ollama tag/residency manifest digest (`85462619...679f1`). Tokenizer revision, pooling, per-call recipe, and full representation revision remain open; the prior 2026-10-03 configured-file hash should not be reused as current artifact identity. |
| Active strict embedding route binding (read-only, 2026-10-06) | `sveltekit-frontend/.env`; `canonical-embed.ts`; active `legal-ai-go-embedding` service; `services/go-embedding-service/provenance_v2.go` | Strict mode is enabled but `127.0.0.1:8081` currently refuses TCP. Active `:8097/health` returns the legacy four-field shape and GET `:8097/embed/v2` is 404. The app calls llama-server `/tokenize` + `/v1/embeddings`; it is not wired to Go's receipt-producing `/embed/v2`. The source endpoint previously returned status `ADMITTED` with tokenizer/GGUF binding statuses explicitly unproven; successful responses now say `OBSERVATION_ONLY` and stay `canonicalAuthority=false`. `go test -count=1 ./...` passes for the source tree; this does not prove the active container serves it. No active service, inference, restart, cache, or datastore mutation. Resolve caller/runtime deployment ownership before further embedding requests. |
| Query taxonomy / bounded retrieval parameters | `openspec/changes/parent-atlas-ace-rlm-bitfrost-integration/tasks.md`: `PARAM-PLAN-01`, `CONTEXT-DAG-01`, `CTX-PREAGENT-01` | `PARAM-PLAN-01` and the read-only `CONTEXT-DAG-01` executor are dry-run proven only; the live caller, policy/evaluation proof, and end-to-end context path remain open under `CTX-PREAGENT-01`. |
| Go Retrieval, fusion, canonical candidate, ContextManifest | ACE/RLM ledger: `KERNEL-REAL-02`, `LINEAGE-E2E-01A..E`, `PIPE-E2E-01`, `CTX-MANIFEST-01`; directory-ingestion `DIR-INDEX-12A..D` | Go/gRPC executor and facade owners exist. The same indexed candidate has not yet been proven through revision-qualified resolution and proposal ContextManifest; keep these gates open and do not create another fusion or packet owner. |
| Top-K, reranking, learned rank features | `openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md`: `CANDIDATE-FEATURE-MATRIX-01`, `XGBOOST-RERANKER-EVAL-01`; `openspec/changes/atlas-feature-intelligence/tasks.md`: `FI-18`, `FI-21`, `FI-21B`, `FI-22F`; ACE/RLM `RANK-RADIX-01` | Implementations and deterministic fixtures exist; candidate-snapshot, held-out quality, and same-query end-to-end ranking remain open. Radix is only post-score ordering, not relevance. |
| KMeans, SOM 20×20, centroids, SVD/UMAP/AE | `openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md`: frozen ordinal/KNN→KMeans→SOM sequence; `openspec/changes/parent-atlas-topology-representation-admission/tasks.md`: `TOPO-02A`, `TOPO-03A`, `TOPO-05`; tensor-residency ledger; Feature Intelligence `FI-21/FI-22F` | Contracts, scripts, and some assignment audits exist, but canonical population/ordinal alignment and current artifact lineage are incomplete. SOM's partial match count is not an admission proof. Keep topology/latent features out of production routing until the owner gates close. |
| PageRank/PPR and HyperGraphRAG | Retrieval-lineage `GRAPH-PAGERANK-PARITY-01`; Feature Intelligence `FI-15`, `FI-16I`; pass-fabric `HYPERRAG-LINEAGE-02..09` and `11.7..11.8` | Admitted workspace snapshot readback is exact for 25,542 files; two completed Graphify executions match, one authority-selected. Live `graphify_edges` still has 0 rows, packet-incidence table is absent, and this audit supplies no graph revision. CPU/GPU fixtures do not qualify incidence; taxonomy edges cannot substitute. No refresh/write. |
| gRPC/protobuf, mmap/tensors, bit encoding, simdjson, RTX/cuTile/SIMT, queues | Directory-ingestion `DIR-INDEX-14A..E` and `DIR-INDEX-15A..E`; ACE/RLM `GPU-PROJ-01` stage 2; existing simdjson bridge/fixtures | Transport/parser and accelerator artifacts exist; no single qualified index→RPC→retrieval round trip or production performance promotion is proven. GPU artifact-owner selection, environment execution, queue bounds, and parity/readback remain gates. |
| Agentic synthesis / repair | ACE/RLM `CTX-PREAGENT-01`, `PIPE-E2E-01`, `CTX-MANIFEST-01`; `openspec/changes/parent-atlas-agentic-file-compiler/tasks.md`; existing repair-fabric validators | Existing DAG/compiler/validator owners should be composed. Keep generated parameter updates proposal-only until identity-qualified evidence, independent validation, and separate mutation authorization are proven. |

**Not a code-index stage:** YaRN is an Ornith/llama.cpp generation-context setting. Quaternion/SO(4), Hilbert, SVD/UMAP, and topology coordinates are derived routing/analysis features. Titans/SSM references are not, by themselves, a Parent Atlas indexing owner. Hidden thoughts, raw hidden-state tensors, and KV cache remain non-persistable under repository policy.

### Unified phase and data contract (2026-10-26)

These two phase namespaces are intentionally not interchangeable. The legacy
Adaptive Workstream phases P1-P10 belong only to
`parent-atlas-adaptive-backprop-hll-monitoring`: P1 change detection, P2
invalidation/reprocessing, P3 HLL telemetry, P4 adaptive backprop, P5
monitoring, P6 optional GPU rerank wiring, P7 Top-K/PageRank, P8 reviewed-label
QLoRA, P9 diagnostic recommendations, and P10 source-revision propagation
(deferred). They do not define workstation P1-P10. The canonical workstation
roadmap maps P11-P25: P11 experience/memory; P12 source/revision/chunk
authority; P13 feature registry/classification; P14 context/cache residency;
P15 semantic retrieval/fusion; P16 graph/ontology; P17 NLP/structural/numeric
features; P18 learned-reranking evaluation; P19 deterministic policy baseline;
P20 program/workflow contracts; P21 reflective optimization; P22 RL policy
experiments; P23 transport validation; P24 GPU/vector residency; P25
evaluation-only model-policy training. P1-P10 remain unmapped in the
workstation namespace. Phase 8 QLoRA and workstation P18 are related but
distinct gates; neither inherits the other's completion claim.

The ordered implementation contract is: (1) the sealed source inventory owns
canonical repository-relative `sourceRef` and source/workspace revisions; a
`file_path` compatibility field must resolve to that same normalized path;
(2) Tree-sitter chooses only a grammar supported by the pinned language map
(currently the structural adapter maps TS/TSX/JS, Python, Rust, Go, and Java
from the `sourceRef` extension); LSP adds symbol/type/reference evidence but
does not establish language or source identity; (3) CST/AST function chunks
preserve exact UTF-8 byte spans and parser revision, and the existing index
writer must explicitly join symbols/chunks to `feature_id` and a versioned,
descriptive `feature_label`. That production enrichment handoff is not yet
proven end-to-end; unresolved labels remain unknown/proposal-only, never
fabricated as identity; (4) validate and admit canonical packet/chunk identity
and metadata through the existing PostgreSQL owners before building vector or
graph projections; (5) store canonical `semantic_768` vectors before the
PostgreSQL HNSW index, then independently reconcile Qdrant/TurboVec projections
to packet keys and revisions. SearchRuntime remains the single fusion owner.

SVD/PCA, KMeans, the 20x20 SOM, PageRank, and graph features are derived from a
frozen canonical vector cohort and sealed ordinal map; they do not alter the
canonical vector, create identity, or add retrieval votes. The reported
342/400 SOM-cell occupancy is a historical diagnostic, not current
revision-qualified proof. TurboVec 4-bit/2-bit compression is an executor
projection and must be measured against an exact CPU reference on the same
candidate IDs. For persisted binary masks, use the existing versioned `bytea`
codec owner with logical bit length, bit order, checksum, and ordinal-map
digest; base64 is a transport encoding and base32 is for textual token needs,
not the canonical stored representation. PostgreSQL UUIDs are correlation/event
IDs where the owning schema calls for them; they do not replace `PacketKeyV2`,
source identity, or CandidateOrdinal.

Runtime/build boundary: keep CPU reference helpers and schemas in the existing
Parent Atlas package; use Python 8095 for bounded Tree-sitter/LangExtract and a
separately pinned Python environment for PyTorch-side analysis, with parity
against the shared contract. Do not assume the sidecar and GPU analysis share
an ABI or environment. Use the existing Rust/Node-API TurboVec owner for measured
in-process native operations; add C++/N-API only when the existing native owner
cannot provide a measured benefit. The pinned
`docker/atlas-cuda134-simt` lane compiles CUDA 13.4.1 / SM86 C++ and CUDA Tile
fixtures; it is not the PyTorch/CUDA 13.2 RAPIDS environment. Pin and report
Python, PyTorch, CUDA, compiler, Node-API and native-artifact versions per lane;
never assume their ABIs interoperate. The Windows `.venv-cu130` and WSL
`atlas-rapids-cu13` are separate environments, not a single install target.

For user-query routing, keep the existing `atlas.query-classification.v2`
contract as the intent/domain/operation/retrieval-budget owner and compose it
with the existing concept-extraction and ontology-lookup owners. A typed,
versioned query plan may carry domain, topic/concept IDs, grounded entity
mentions, confidence, taxonomy/ontology revision, and evidence refs; topic or
entity guesses without grounded evidence must remain proposals. The actual
topic/entity-to-evidence handoff is not yet proven end-to-end. Do not add a
second classifier, let an LLM choose arbitrary tables/tools, or turn taxonomy
labels into packet identity or an extra retrieval vote.

AWM-08 exit remains blocked on the owning ledger's 200 reviewer-authored,
query-grouped, revision-qualified judgments (at least 30 per grade 0-3),
including hard negatives and independent corpus validation. The October 26
read-only census found zero human judgments; the prior 49/200 count is not
reconciled. Do not train or promote a QLoRA/ranker from the stale review pool.

### Structural-index use in lineage, extraction, and context work

An external structural index such as Codebase-Memory may help locate the
existing producer, caller, parser, resolver, and cache owners for the gates
above. Treat its results as `STRUCTURAL_CHALLENGER` observations: they can
prioritize source inspection and nominate exact files/symbols, but cannot prove
packet lineage, source authority, extraction grounding, RPC execution, or ACE
eligibility. Resolve every nomination through the repository owner and exact
source/checksum/revision evidence before using it in a gate receipt.

| Area | Existing Atlas owner to reuse | What a structural index can contribute | Still required for gate closure |
|---|---|---|---|
| Source/chunk/packet lineage | `atlas_workspace_source_bindings` + `atlas_packet_chunk_lineage` + `codebase_chunk_index`; existing `SOURCE-CHUNK-MATERIALIZATION-BINDING-01` and open exact-lineage gates | Find writer/readers, callers, and likely missing bridge paths | Current exact packet/chunk membership, `PROVEN` status, source/workspace revisions, byte/checksum evidence, and independent readback; graph proximity or same-path hits are insufficient |
| Extractions and code metadata | 8095 Tree-sitter/POS/extraction owners; existing task-enrichment and `ANALYSIS-NLP-GROUNDING-01` gates | Find CST/AST, symbol, module, route, and extraction call paths; nominate files for bounded analysis | Run the real owner; preserve exact byte spans, input checksum, source/task revision, producer revision, and evidence refs; all outputs remain proposals/non-authoritative |
| RPC / retrieval | tRPC facade, Go Retrieval executor, SearchRuntime fusion owner | Map transport entry points and downstream callers | Capture a live request/response and canonical identity resolution; executor output or an indexed node ID is not lineage |
| ACE / ContextManifest | Existing ACE admission and ContextManifest owners; `CTX-MANIFEST-01` / `DAG-RUNTIME-*` gates | Locate assembly and admission paths | Same candidate snapshot and revisions through selection, admission, manifest checksum, and readback; no fallback evidence or synthetic revisions |
| Redis/Valkey and BitFrost | `ace-bitfrost-cache-identity-v1.ts`, `bitfrost-residency-warming-v1.ts`, centroid artifact owner | Find cache-key builders, warmers, and readers | Cache is disposable and never evidence; require revision/checksum-qualified identity and prove canonical hydration on hits. Diagnostic runs must not populate it |
| Centroid / bucket routing | `centroid-artifact-v1.ts` plus existing centroid/cache audit gates | Find grouping inputs and routing callers | Use only as a routing feature after a frozen semantic population; record member/representation checksums, keep one semantic-lane vote, and compare recall/candidate reduction against the full-corpus baseline |
| Model KV / token cache | No permission to persist model KV tensors under current policy | A structural index can locate runtime settings, but cannot authorize storage | Keep runtime KV ephemeral. Do not store hidden state/tensors in Redis/Valkey. Measure prompt/tool-result token counts separately; cache only approved context descriptors/manifests under their existing identity contract |

This alignment creates no new lineage, extraction, RPC, centroid, or cache
owner and adds no task completion claims. Use the structural index to reduce
owner-discovery work; only the existing Atlas evidence/readback gates can
close the corresponding task.

### Directory-scoped agentic code-intelligence sequence

Graphify-generated directory `LLMS.md` files are navigation/prefill aids, not
the indexed evidence stream and not equivalent to the public `llms.txt`
discovery convention. Codebase-Memory also maintains its own local structural
index/graph, but the tested installation currently lists only two SvelteKit
subtrees. Neither representation replaces the canonical directory/chunk and
lineage owners.

Use the existing dependency graph rather than one monolithic index job:

1. **Freeze input scope:** choose repository + directory roots and immutable
   source/workspace snapshot; exclude generated, ignored, and out-of-root files.
   Reuse `DIR-INDEX-01/02`; do not begin with the whole 179k-row historical
   cohort.
2. **Stream deterministic chunks:** process one bounded directory shard at a
   time; retain `sourceRef`, exact byte range, content checksum, parser/chunker
   revision, parent-file checksum, and chunk identity. Stream transport or
   simdjson may accelerate parsing but cannot supply identity.
3. **Fan out diagnostic enrichment:** CST/Tree-sitter, AST-grep, symbols/LSP,
   exact lexical terms, and metadata tuples are separate observations over the
   same frozen chunk. Keep key/value metadata distinct from subject-predicate-
   object relations. 8095 POS/NLP/classifier and LangExtract run only where
   their triggers apply; every extracted claim must point to exact source bytes
   and remain `canonicalAuthority=false` until its existing admission owner
   accepts it.
4. **Close canonical lineage before semantic work:** resolve source binding →
   packet → exact chunk membership and current source/workspace revisions.
   The existing hash-grain mismatch is a stop condition, not a reason to equate
   whole-file and chunk digests. Keep `DIR-INDEX-05` and
   `INDEXED-PLACEHOLDER-ENRICHMENT-02B` open until exact readback passes.
5. **Add semantic and retrieval lanes only after qualification:** use the
   existing EmbeddingGemma `semantic_768` recipe/producer receipt; compare
   PostgreSQL FTS/bitmap, optional real `pg_trgm`, semantic, structural, and
   graph candidates as separate lanes, with one fusion owner. Benchmark fixed
   queries before HNSW/Qdrant/GPU challengers; the existing PostgreSQL 18
   bitmap plan proof is a plan-shape result, not a latency claim.
6. **Build candidate and context plans:** reuse the frozen ordinal/candidate
   owners, OpenSpec task/evidence crosswalk, `ContextDagPlanV1`, ACE packet and
   ContextManifest owners. Prefill from a bounded, revision-qualified evidence
   set; generated task links, dependencies, and repair parameters remain
   proposals and cannot change OpenSpec checkbox state.
7. **Evaluate agentic repair in tournaments:** use existing OpenSpec challenger
   and patch/worktree tournament owners on frozen tasks and isolated worktrees;
   require independent validators and explicit mutation authorization. Keep
   Ornith on `:8090` as synthesis/tool-use runtime, not an index or evidence
   authority.
8. **Cache only after context identity is stable:** ACE/BitFrost and Valkey may
   reuse revision/checksum-qualified manifests, directory summaries, centroid
   routing artifacts, or approved context descriptors. A hit must hydrate
   canonical evidence; centroid routing is not another vote. Keep llama-server
   KV blocks, hidden state, and tensors ephemeral and outside Redis/Valkey.

The next concrete gates are existing ones: close exact directory/chunk lineage
(`DIR-INDEX-02`, `INDEXED-PLACEHOLDER-ENRICHMENT-02B`), establish current
EmbeddingGemma receipt/runtime (`MODEL-RECEIPT-READBACK-01`,
`EMBED-RUNTIME-READBACK-01`, `DIR-INDEX-05`), then frozen retrieval parity and
candidate population (`DIR-INDEX-10/11`), followed by the context/DAG/ACE
vertical proof (`DIR-INDEX-12`, `PIPE-E2E-01`, `CTX-MANIFEST-01`). Only after
those pass should centroid/cache or agent-repair tournament promotion be
considered. This is a proposed execution order, not a claim that those gates
passed.

The dependency order is: `DIR-INDEX-01/02` source and chunk proof → canonical writer/lineage bridge → `DIR-INDEX-03/04` representation and lexical closure → model/runtime receipt and grounded enrichment → frozen ordinal/candidate snapshot → retrieval/ranking → graph incidence and bounded expansion → ACE/ContextManifest/agent proof → optional acceleration. Existing OpenSpec task statuses govern each completion. This crosswalk did not run an indexer, training job, graph refresh, GPU workload, model call, or datastore write.

## 2026-10-06 — Digest cache and compact-address boundary

- `WSR-03b/03c`: persisted workspace digest cache now binds policy revision,
  explicit workspace ID, repository-root fingerprint, and cache checksum.
  Focused fault tests prove fail-open rehash, interrupted-temp preservation,
  atomic replacement, and uncached byte-oracle invalidation. Two-file fixture
  timing is recorded in the owning OpenSpec; it is not repository-scale speedup
  evidence.
- `FI-TITLE-ADDRESS-01` remains open: terminology conflates generated title
  identity with canonical packet identity, while binary-registry consumers use
  `title_id` as semantic grouping. Do not mint a
  taxonomy-derived title/ordinal/bucket address or BitFrost LUT until live
  schema/writer/join ownership is reconciled. Compact addresses must resolve
  through an explicit revisioned LUT to canonical `packet_key` and source
  lineage; they never replace identity.
- Read-only source audit (2026-10-06) narrows, but does not close, the conflict:
  `packages/atlas/lib/packet-registry.mjs` defines generated
  `semantic-title-v1` values and protects `packet_key` separately;
  `acp/packet-materializer-pipeline.ts` validates/regenerates title metadata
  from packet/feature data; the `atlas_packets.title_id` index is non-unique.
  `packet-binary-registry.ts` instead requires/indexes `title_id` as grouping,
  and its plan calls it a semantic grouping key. The packet assembler's short
  fallback is also subject to materializer replacement. Actual live consumers,
  joins, and fallback behavior still need reconciliation. This confirms that
  a new compact address must have a distinct name and revisioned LUT; it does
  not authorize one.
- HyperRAG structural-edge ownership and current revision-qualified incidence
  remain open under `HYPERRAG-LINEAGE-02..09`; the cache work does not close or
  authorize those graph gates.
- `PACKET-ROUTING-INDEX-01` is an unstarted dependent design/fixture gate in
  `openspec/changes/atlas-feature-intelligence/tasks.md`. It is downstream of
  `FI-TITLE-ADDRESS-01` and a frozen revision-qualified packet/ordinal
  snapshot. Proposed `DomainTitleRegistryV1` and `PacketRoutingIndexV1` are
  derived addressing/routing projections only: taxonomy and snapshot revisions
  plus checksums are required, and every compact address must resolve through
  a LUT to canonical `packet_key` and source/workspace lineage. Hashes, title
  IDs, ordinals, and bitfields are not identity. Keep MessagePack, mmap,
  Valkey/BitFrost, and GPU encodings deferred until deterministic round-trip,
  collision rejection, and independent readback are proven. No cache/index
  writes or embedding/Graphify work were performed for this gate.
  Proposed future layout is L0 taxonomy bucket→ordinal bitmap, L1 ordinal→
  packet header/revisioned LUT, L2 compact ACE serialization, L3 expanded
  evidence spans/neighborhood. JSON remains canonical/debug form; MessagePack
  and bitfields are versioned derived formats. No filename/hash-truncation
  addressing, durable registry, cache warming, mmap, or GPU layout before
  taxonomy/snapshot-bound round-trip and independent canonical packet readback.
  The Pokémon/title analogy is limited to address → LUT → canonical packet
  lookup; title IDs, hashes, ordinals, buckets, and bitfields never become
  identity. Existing workspace digest-cache work is a separate source-snapshot
  optimization and does not qualify routing addresses or packet lineage.

### Embedding service cache qualification (2026-10-06)

- `services/go-embedding-service/provenance_v2.go` now disables strict-path
  Redis cache reads and writes unless a valid GGUF artifact SHA-256 and both
  GGUF/tokenizer binding statuses are independently verified. Current resolver
  outputs remain unqualified, so the cache path is closed.
- Regression coverage rejects missing/invalid artifact digests and either
  unverified binding. A handler test with a counting/rejecting Redis dialer
  proves the unqualified path performs zero cache dials. `go test -count=1
  ./...` passes in the service module.
- This proves source behavior only; no live Redis call, service restart,
  inference, or active deployment proof was performed. Parent Atlas pass-fabric 11.1 and
  `MODEL-RECEIPT-READBACK-01` remain open.

### Go Retrieval embedding fallback removal (2026-10-06)

- `services/go-retrieval-service/main.go` now rejects blank/whitespace query
  text, uses only the configured embedding service, and returns its failures
  instead of falling back to direct Ollama. Removed the legacy `rembed:` query
  vector Redis cache because its key omitted recipe/runtime revision lineage.
- Three focused tests cover blank input, fail-closed behavior when the service
  is unavailable, and successful configured-service vector validation.
  `go test -count=1 ./...` passes in the service module.
- Remaining limitation: the configured call is still legacy `/embed`, not the
  receipt-bearing `/embed/v2` path. This is executor convergence hardening, not
  canonical representation proof. No live retrieval, Redis operation, or
  datastore write was performed.

### Domain-topic documentation supplement (2026-10-06)

- Reused the existing Firecrawl → BeautifulSoup/fallback acquisition owner and
  the noncanonical context-topic extractor; did not add a second crawler or
  use Neo4j/Qdrant.
- Added five official references: EmbeddingGemma, pgvector, cuML KMeans,
  OAKlib, and simdjson. The isolated run produced 386 diagnostic observations
  from 9 inputs; deterministic replay was byte-identical and independent
  character/UTF-8-byte checks passed 386/386.
- Outputs are local `.okf` reference artifacts only. They do not establish
  admitted documentation, `title_id` assignments, DomainTitleRegistry
  ownership, embeddings, or retrieval eligibility. Existing review and
  versioned-document admission gates remain open.
- Evidence: `docs/.okf/dev/context-engineering-docs-supplement-v1.json` and
  `docs/.okf/dev/context-engineering-docs-v1/run-20261006-v3/`.

### KMeans helper / receipt alignment (2026-10-06)

- Reused the existing `POST /v1/semantic512/kmeans` route mounted by the
  8098 RAPIDS sidecar. It consumes `latent_64` rows derived from `semantic_512`;
  it is not the canonical `semantic_768` clustering path. The legacy 8095
  Flask `/cluster` endpoint is not the selected owner.
- Added normalized float32 matrix and full input checksums to the existing
  KMeans receipt so parity results can bind identity, vector contents,
  autoencoder/representation recipe, and KMeans parameters. WSL checksum
  assertions pass without executing cuML.
- WSL package metadata shows cuML/cuVS 26.6.0, CuPy 14.1.1, NumPy 2.4.6, and
  FastAPI 0.141.1. The 8098 health probe timed out; 8090 `/slots` reported
  idle. No GPU work was run. Live cuML execution and CPU-oracle parity remain
  open pending the operator-approved GPU preparation workflow.
- Evidence: `python/atlas_semantic512_runtime.py` and
  `python/tests/test_atlas_semantic512_runtime.py`; current state is
  `ENDPOINT_PRESENT / EXECUTION_AND_PARITY_UNPROVEN`.
- Wiring correction: source route is implemented in
  `services/atlas-gpu-8098/app.py` as a thin adapter to that existing runtime,
  with a required shared `cuml` lease and explicit non-canonical/zero-write
  response. `docker/atlas-gpu-8098/Dockerfile` now copies the runtime module.
  The active 8098 container was a different app without this route (container
  cuML/cuVS 26.8.0 vs WSL 26.6.0); it was not rebuilt or restarted. The stubbed
  TestClient check passed before lazy-import changes, but the latest WSL rerun
  stalled before returning, so the final source state is `NOT_REVERIFIED`.
  No cuML/GPU work ran; GPU preparation still requires operator authorization.
- The compact packet-routing proposal remains separate from workspace digest
  caching. Existing `title_id` writers/consumers are not yet reconciled, so
  `FI-TITLE-ADDRESS-01` blocks any taxonomy-derived title/ordinal registry.
  `PACKET-ROUTING-INDEX-01` remains design/fixture-only: no durable address,
  BitFrost warming, MessagePack, mmap, or GPU encoding until the taxonomy and
  frozen packet/ordinal snapshot round-trip through a revisioned LUT to exact
  canonical packet/source/workspace identity. See
  `openspec/changes/atlas-feature-intelligence/tasks.md`.

### P13 classifier cohort recheck (2026-10-15)

The current-cohort planner was rerun against the already selected Graphify
execution `74d50c86-8194-45ea-8c3d-61aab737ef83` and its exact workspace
revision. It selected 13 rows: 6 had no canonical packet, 4 had source-content
digest mismatches, and 3 had ambiguous packet identity. `promotionEligible`
remains false. PostgreSQL was queried in a read-only transaction; only the
planner-owned local diagnostic report was refreshed. The focused domain
adapter, taxonomy and feature-manifest tests passed 15/15, which proves
contract behavior—not cohort lineage or production classifier readiness.
P13 remains `PARTIAL / TRAINING BLOCKED`; do not train or promote from this
cohort. The owning ledger is
`openspec/changes/parent-atlas-workstation-domain-classifier/tasks.md`.

### AST writer containment (2026-10-15)

The legacy chunk-to-AST materializer was found to write a placeholder UUID and
has no native Tree-sitter node ID, exact byte spans, or source/workspace
revision binding. The live chunk index has 274,465 rows and zero populated
source/workspace revisions. Its canonical `--apply` path now fails closed
before any writes; dry-run is diagnostic only. Focused retrieval/hydration
contracts pass 8/8, but this does not prove live Function Registry retrieval.
See `docs/reports/parent-atlas-ast-writer-guard-20261015.json` and the owning
ledger `openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md`.

### Retrieval-to-summary live proof refresh (2026-10-15)

The timestamped run `docs/reports/retrieval-summarization-flow-proof-2026-10-15T20-07-08-610Z.json`
and its companion Markdown report `FAIL / NOT_ALIGNED`; they are not an
end-to-end pass. EmbeddingGemma, Qdrant, PostgreSQL pgvector/HNSW, TurboVec
gRPC, Go Retrieval, PostgreSQL truth join, and the 8095 extraction endpoint
each report `LIVE_PASS`. These are per-lane observations, not proof of aligned
candidate identity. The recorded run took 57,995 ms; extraction took 8,347 ms
and Ornith synthesis took 48,109 ms.
- pgvector and Qdrant each returned 16 hits, but only 1 of 8 compared IDs and
  source references overlapped (12.5%): `PARTIAL_PARITY`.
- No `CandidateOrdinalMapV1` was sealed. ACE packet sealing, ContextManifest
  admission, and manifest-keyed BitFrost residency are blocked in the receipt.
- Ornith 1.5 (`ornith-1.5-9b`) returned 3,259 characters, failed JSON parsing,
  and supplied no citations; citation verification admitted 0/8. The generated
  summary is diagnostic, not grounded ACE evidence. Preserve the failed output.
- The default report is only `WARN`; timestamped `.tmp.*` artifacts remain
  preserved and do not supersede the timestamped `FAIL` receipt.

Do not derive or mint `title_id` from cross-lane fusion, extracted nouns,
`-ly` tokens, summaries, CST nodes, or candidate order. `title_id` remains a
semantic grouping field with unreconciled writers/consumers; canonical
identity remains with `packet_key` and `symbol_version_id`. CST/AST symbols and
lexical/semantic terms may feed revision-bound `feature_label` or search
features as advisory projections with evidence and producer revisions. They
must not change packet identity or bypass the existing title owner. Keep
`FI-TITLE-ADDRESS-01` open; this run closes neither title ownership nor
source-to-ContextManifest lineage.

### Function Registry live recheck (2026-10-15)

The exact `getErrorClustering` seed was reloaded through the current
PostgreSQL snapshot loader with the live 8095 AST provider. It returned
`QUALIFIED`; the source digest, symbol version, packet key, native Tree-sitter
node ID and byte span match the existing loader receipt checksum. The fresh
readback is preserved in
`docs/reports/parent-atlas-function-registry-live-recheck-20261015.json`.
This closes repeatability for one snapshot only. The separate read-only
hydration receipt still rejects the seed as `AMBIGUOUS_SOURCE_REF` (two chunk
rows without source revision or symbol-version identity); final Top-K and
ContextManifest remain false. The same pass also confirmed that a different
`validatePacket` symbol row has a stored span/node ID that does not match the
live parser observation, so it remains rejected rather than being repaired by
name or path. No database or projection writes occurred.

**ACE handoff contract audit:** the current candidate-feature admission is
chunk-cohort-specific (`sourceChunkCohortStatus=REVISION_QUALIFIED`) and also
requires explicit semantic and graph cohort statuses. The qualified function
span is not a chunk row and does not supply a feature revision, so it cannot
truthfully satisfy that gate. Next: either prove exact packet/chunk lineage
with a row-level feature revision, or implement a separately typed
read-only Function Registry source-span adapter at the existing ACE boundary.
Keep missing semantic/graph evidence explicit; do not synthesize ordinals,
chunks, scores, or `ADMITTED` statuses. Final Top-K/ContextManifest remain
unproven for this seed.

The existing chunk-index writer patch now supplies a concrete producer-side
path: `scripts/atlas/index-full-repo-for-search.mjs` computes the source digest
from exact file bytes and persists it on insert/conflict. Its one-file dry run
is recorded under `ATLAS-SOURCE-REVISION-01` in
`openspec/changes/parent-atlas-chunk-index-whole-file-hash/tasks.md`; apply and
readback remain blocked by the explicit authorization guard. Do not use that
patch to claim historical rows are repaired. Only after authorization and
bounded reindex/readback should the exact packet/chunk/feature join be retried.


## 2026-12-01 — corpus-to-agent integration closure (research handoff)

<!-- atlas-workstation-handoff:2026-12-01-rpc-closure-v1 -->

This section is a dependency projection, not a new OpenSpec task ledger or dispatch authorization. Preserve existing workstation-p11–p25 identifiers and the P20 revision-write deferral. Reconcile each item to its owning OpenSpec task before changing any checkbox. Repository inspection: `b5216470f832f46d856d5652e2ebffacae4a3832`. Workstation progress below is reported, not independently executed by this audit.

### Reuse completed work

- Pass 1: historical extraction and board reconciliation; 16,377 open observations, 43,850 markers across 4,115 verified documents; 81 quarantined sources excluded. Do not rerun.
- Pass 2: 6,524 OBO/source joins; 2,665 domain matches (40.9% coverage, not accuracy). Preserve proposals.
- Pass 3: seven Parquet tables and DuckDB readback; 11 checksums verified; 16,169 source-checked pointers, 443,535 lexical feature rows. One observation has no lexical tokens; 69 unigram-only observations have no bigrams.
- Pass 4: 6,524 × 116,070 sparse lexical baseline, 246,258 nonzeros; weak silhouette (0.02–0.06), ARI (0.01–0.04) against coarse labels. Do not repeat unless evaluating a changed recipe.
- Pass 5: seven Arrow IPC table roundtrips passed; candidate-local versus feature-local ordinal crosswalk and ARPC/native parity remain open.
- Pass 6: EG2 CPU Document FP32, 6,524 × 768, 256-token cap, finite unit norms reported. Independently read the artifact and receipt under `.tmp/atlas/pass6-eg2-cpu-2026-12-01/`. Latest transcript also mentions an RTX run and weak clustering prompts, but supplies no numerical receipt; reconcile before scheduling new inference.
- Colab: `.tmp/atlas/colab-bundle-2026-12-01-v1/bundle-manifest.json` inventories 17 files; no upload, numerical helpers excluded pending review. Preserve quarantines and credential exclusions.
- DuckDB was previously installed in `atlas-dspy-exp`; contradictory later inventories require an actual import with module path, outside repository root. Do not create another environment or repeat completed readback.

### Dependency-ordered closure queue

All gates below are OPEN for current-cohort integration unless a fresh exact receipt already proves the stated exit. These labels are planning references, not new task IDs.

| Gate | Existing owners / evidence | Exit condition | Depends on |
|---|---|---|---|
| A: identity | `python/atlas_corpus_lib/atlas_corpus_lib/arrow_tile_stream.py`; `sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.ts`; existing source binding and taskboard owners | Exact observationId join, input hashes, explicit unresolved task IDs; separate research ordinals where workspace/source revisions are unavailable | existing corpus |
| B: binary transport | `python/atlas_graph_runtime/duckdb_bytea_rpc_packet_v1.py`; `pg18_arrow_ipc_roundtrip_v1.py`; `step1_ast_obo_nibble_rpc_v1.py`; `candidate-feature-columnar-v1.ts` | Arrow/ARPC/MessagePack readback; byte order, LSB0, uint64, shape, missingness, bounded decompression; native parity | A |
| C: EG2 and ANN | Existing EG2 serving and parity owners; `radix_sort_cpp_helper_v1.py`; `domain_classifier_radix_rank_v1.py`; TurboVec and CAGRA | Verify current CPU/RTX receipts first; normalized MRL prefixes; same-population exact Top-K; actual GPU profile and recall/latency; no implicit representation substitution | A, B; GPU lease when needed |
| D: topology | `obo_taxonomy_topk_helpers_v1.py`; `adaptive_hmm_quaternion_hilbert_v1.py`; `eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py`; existing SOM | Sparse byte n-gram weighting, reviewed OBO/feature candidates, spherical KMeans, 20×20 SOM (challenger), revisioned 4D coordinates and Hilbert recall; graph relations remain evidence-qualified | A, C |
| E: graph | `scripts/atlas/compute-pagerank-neo4j-v2.mjs`; `python/atlas_graph_runtime/networkx_executor.py`; `python/parent_atlas_pagerank_reference.py`; `scripts/atlas/prove-pagerank-networkx-neo4j-parity.py`; `sveltekit-frontend/scripts/atlas/cugraph-pagerank.py` | Same frozen graph/revision/edges, direction/weights/dangling policy, PageRank and PPR parity; no stale Graphify promotion | A, D |
| F: retrieval | Existing SearchRuntime, Go retrieval, TurboVec, Qdrant, PG18 | Current qualified source rejoin; true BM25 versus lexical proxy explicit; stable cursor and single fusion owner; graded recall/MRR/nDCG; TurboVec last reported down, recheck only | A, C, E |
| G: gRPC | `proto/active/retrieval.proto`; `packages/parent-atlas-client/src/grpc/client.ts`; `services/go-retrieval-service/generate.sh`; `scripts/atlas/audit-retrieval-grpc-envelope-parity-v1.mjs` | Descriptor and generated-stub parity across all copies, live request and response capture, representation and scope forwarding, unavailable vs zero semantics | F |
| H: packet materialization | `scripts/atlas/materialize-addressable-packets.mjs`; `scripts/atlas/hyperrag-packet-materializer.mjs`; `scripts/atlas/packet-materializer-lib.mjs` | Real packet identities, bytes, offsets and checksum; independent readback; dry-run plans are not persisted packets | A, B, F |
| I: assembly and validation | `sveltekit-frontend/src/lib/server/retrieval/hyperrag-packet-rpc.ts`; `sveltekit-frontend/src/routes/api/atlas/hyperrag-packet-rpc/+server.ts`; `sveltekit-frontend/src/lib/server/ace/context-assembler.ts`; `sveltekit-frontend/src/lib/server/atlas/parameter-assembly-plan-v1.ts`; `packet-validator-v1.ts` | Authenticated task-bound candidate retrieval, actual resolved buffer, expected revisions, both ordinal maps, required representations; sealed ContextManifest and readback before model access | G, H |
| J: OKF G1–G5 | July 6 NES-CHROM OKF plan; existing `.okf` schemas, OAK/NLP FastAPI, SearXNG and LangGraph | Ten real qualified packets: schema, timestamps/domain, max three four-field citations, bounded NetworkX graph metrics, valid YAML and meaningful queries; no fake export payload | I |
| K: cache and prefill | Existing BitFrost, FSM, ACE, Kanban DAG and tokenizer owners | Exact admitted manifest and revision-keyed residency, actual tokenizer count, reject cycles/missing dependencies; cold/warm parity and cache-miss refusal | I |
| L: agentic repair | Existing MCP, ACP/A2A, LangGraph, DSPy RLM, patch tournament; KANBAN-RUNTIME-PROOF-01 / AGENT09/10 | One authorized real error → source → patch alternatives → isolated tests → independent outcome and rollback; then bounded 249-task cohort | I, K; LLM runtime for synthesis |
| M: learning / Colab | Existing adaptive GraphRAG v2 notebook, DSPy GEPA/MIPROv2, MLP and LoRA/QLoRA owners | Reviewed exports, exact GPU preflight, grouped holdout, verified labels/outcomes, adapter and evaluation hashes; separately approved upload/training | C–L as applicable |

### Specific source findings to close, not duplicate

1. `docs/reports/addressable-packet-materializer-ownership-v1.json` (Sep 9) selects the root materializer as artifact entrypoint. The frontend copy is not the entrypoint. `docs/reports/hyperrag-packet-materializer.json` (Sep 8) is a dry-run with one validated row, planned registry entry, zero MessagePack bytes and null checksum; it does not prove persisted materialization.
2. `docs/reports/retrieval-grpc-envelope-parity-v1.json` (Nov 22) records all 11 `CodebaseSearchRequest` fields forwarded by the TypeScript client, including `representation_id` (10) and `atlas_context` (11). This static audit does not prove Go server deserialization or current generated-stub compatibility. Preserve protobuf field numbers; compare full descriptors and actual requests/responses. The audit script writes a report: run in approved scratch or inspect without running if tracked output is prohibited.
3. `hyperrag-packet-rpc.ts` lines 946–1070: exact-match shortcut labels results as fusion, `rrf_hits` equals returned packet count and latency is zero; fallback SearchRuntime constructed with fixed `userId: 'hyperrag-packet-rpc'`; graph expansion hardcoded zero; `feature_label` and `ontology_label` assigned `domainClass`; missing scores default to zero. Audit call-chain authorization, real lane telemetry, source revisions, missingness, and separate taxonomy identities. Do not assume these fields prove fusion or graph execution. Endpoint authenticates a user but the propagation of request scope requires verification.
4. `ace/context-assembler.ts` lines 135–210: token estimate, `compressedTokens` capped at 4800 without proof of actual compression, authority_score set to zero, cache key uses only first ten embedding dimensions plus optional revisions. Verify actual prompt tokenization and admitted evidence, full recipe/snapshot/tenant identity in cache key, and refuse absent revision on strict path. Existing compatibility cache must not become admission proof.
5. `packet-validator-v1.ts` lines 38–132 explicitly skips byte checksum/UTF-8 checks without `resolvedBuffer`; revision and ordinal checks are optional. Preserve plan-only validation, but require all evidence for final packet sealing. Test absent proof, malformed/overlapping bounds, wrong digest, cross-source spans, stale revisions, duplicate identities and missing representations.
6. July 6 `sveltekit-frontend/next_steps/active/2026-07-06-nes-chrom-okf-acp-integration.md` remains a design, separate from July 23 Graphify RDF serializer. `src/routes/api/export/okf/+server.ts` returns `mockDocument` sample entities with HTTP 200; remediate reachable route or prove dormant, refuse missing real artifact. Historical Aug 29 golden replay receipt proves deterministic 15-candidate old EmbeddingGemma replay only. Use `scripts/atlas/prove-parent-atlas-golden-retrieval-v1.mjs` with qualified inputs; do not revive legacy placeholder replay or its credential fallback.

### Execute next, without another inventory

First verify Pass 6 artifacts and any reported RTX/prompt-comparison receipts, then implement A and B on existing frozen outputs. In parallel inspect G–I focused tests and scope propagation; use a ten-packet research fixture if canonical grants are missing. Run the existing validator and materializer ownership tests before any apply. Only then execute one qualified retrieval → RPC → assembly → OKF/ACE readback. Record exact commands, input/output digests, test results, graph/model/representation identity, elapsed times and authorization state. If a production gate is blocked, continue offline proposal-only work; do not forge revisions or dispatch permissions.

Do not add Airflow now: reuse PG18 jobs/outbox/RabbitMQ per November 26 scheduler policy. LangGraph deterministic nodes need no llama-server; checkpoint before local DSPy/Ornith calls. Preserve GPU lease and 5,000-row production checkpoint. QLoRA remains separately gated; cache hits, cluster labels and self-generated scores are not gold labels. No current completion percentage is justified.

<!-- end atlas-workstation-handoff:2026-12-01-rpc-closure-v1 -->
