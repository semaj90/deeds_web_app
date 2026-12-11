# EG2 legacy doc reconciliation (P1)
**Generator**: `scripts/atlas/eg2-legacy-doc-reconciliation-v1.mjs` | **Facts probed**: 2026-12-10 | **canonicalAuthority**: false

## TL;DR
184 items (open checklist lines and code references) from the 25 EG1-era docs, each mapped to an EG2 status. Unclassified: 0. Nothing here changes a gate; open EG2 work stays in the owning OpenSpec tasks.

## Totals
| Status | Items |
|---|---|
| HISTORICALLY_VERIFIED | 76 |
| EG2_IMPLEMENTED | 5 |
| EG2_FIXTURE_PROVEN | 0 |
| EG2_LIVE_VERIFIED | 8 |
| EG2_REVALIDATION_REQUIRED | 30 |
| SUPERSEDED | 56 |
| BLOCKED | 9 |

## Open EG2 work carried from these docs
| Doc | Item | Status | EG2 equivalent | Owner |
|---|---|---|---|---|
| `docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md` | All active representations validated via health checks | EG2_REVALIDATION_REQUIRED | EG1 rows are UNVERIFIED; EG2 rows are SAMPLE_VERIFIED only. Promotion needs the cutover gates. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md` | Qdrant audit completed (`audit-qdrant-representations.mjs` output reviewed) | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md` | Representation contract validator tests pass (100% pass rate) | EG2_REVALIDATION_REQUIRED | EG1 rows are UNVERIFIED; EG2 rows are SAMPLE_VERIFIED only. Promotion needs the cutover gates. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md` | Fallback chain proof gates pass (if fallbacks configured) | EG2_REVALIDATION_REQUIRED | EG1 rows are UNVERIFIED; EG2 rows are SAMPLE_VERIFIED only. Promotion needs the cutover gates. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md` | Post-indexing validation confirms all Qdrant collections match registry | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-MIGRATION-0152-REVISIONS-SUMMARY.md` | Trigger fires correctly (test by attempting to update PRODUCTION_VERIFIED representation) | EG2_REVALIDATION_REQUIRED | Registry constraint behaviour was never receipted; needs a rollback-rehearsed check before the EG2 row is promoted. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-MIGRATION-0152-REVISIONS-SUMMARY.md` | Foreign key cascade/restrict rules work as expected | EG2_REVALIDATION_REQUIRED | Registry constraint behaviour was never receipted; needs a rollback-rehearsed check before the EG2 row is promoted. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-MIGRATION-0152-REVISIONS-SUMMARY.md` | Unique constraints prevent duplicate selections | EG2_REVALIDATION_REQUIRED | Registry constraint behaviour was never receipted; needs a rollback-rehearsed check before the EG2 row is promoted. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | QDRANT_DIMENSION_AUDIT_RUN — `audit-qdrant-representations.mjs` executed, collection classification confirmed | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | QDRANT_PAYLOAD_AUDIT_RUN — Sampled collection points, verified payload structure and representation_id | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | RETRIEVAL_ABLATION_PLANNED — 384, 512, 768 eval collections staged, ready for evaluation run | EG2_REVALIDATION_REQUIRED | Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984. | `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | RETRIEVAL_ABLATION_RUN — Corpus retrieval evaluation complete: 384 vs 512 vs 768 quality metrics recorded | EG2_REVALIDATION_REQUIRED | Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984. | `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | POSTGRES_QDRANT_PARITY_SAMPLED — Post-migration verification: Postgres artifact ID matches Qdrant payload | EG2_REVALIDATION_REQUIRED | EG2 Postgres rows (135,287) and Qdrant atlas_codebase_eg2_mrl_v1 (135,287) match in count; no per-id parity receipt yet. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | PHASE110_PRODUCTION_READY — All gates pass, representation verified, new indexing can begin | BLOCKED | EG2 cutover gates not passed; source-binding admission and Graphify execution are operator-owned. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | QDRANT_DIMENSION_AUDIT_RUN — Collection classification complete | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | QDRANT_PAYLOAD_AUDIT_RUN — Sample points verified | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | RETRIEVAL_ABLATION_PLANNED — Eval collections staged | EG2_REVALIDATION_REQUIRED | Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984. | `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | RETRIEVAL_ABLATION_RUN — Quality metrics recorded (384 vs. 512 vs. 768) | EG2_REVALIDATION_REQUIRED | Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984. | `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | POSTGRES_QDRANT_PARITY_SAMPLED — Post-indexing spot check passes | EG2_REVALIDATION_REQUIRED | EG2 Postgres rows (135,287) and Qdrant atlas_codebase_eg2_mrl_v1 (135,287) match in count; no per-id parity receipt yet. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-106-STAGE-4-QUICK-START.md` | Qdrant synced from Postgres | EG2_REVALIDATION_REQUIRED | EG2 Postgres rows (135,287) and Qdrant atlas_codebase_eg2_mrl_v1 (135,287) match in count; no per-id parity receipt yet. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PHASE-106-STAGE-4-QUICK-START.md` | Search ranking operational | EG2_REVALIDATION_REQUIRED | Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984. | `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` |
| `docs/PGVECTOR-AUDIT-OPERATOR-RUNBOOK.md` | Collection alias resolver is implemented and tested | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/PGVECTOR-AUDIT-OPERATOR-RUNBOOK.md` | DDL gates are lifted (safe to proceed to Phase 1) | BLOCKED | EG2 cutover gates not passed; source-binding admission and Graphify execution are operator-owned. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | Step 2: Qdrant collections inventoried + documented | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | Postgres migration plan written | EG2_REVALIDATION_REQUIRED | Cutover gate 5: a reviewed migration or alias for the canonical column, EG1 column archived. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | Backfill SOP defined | EG2_REVALIDATION_REQUIRED | Cutover gate 5: a reviewed migration or alias for the canonical column, EG1 column archived. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | Drizzle migration file created (NOT applied) | EG2_REVALIDATION_REQUIRED | Cutover gate 5: a reviewed migration or alias for the canonical column, EG1 column archived. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | Qdrant cutover strategy defined (if needed) | EG2_REVALIDATION_REQUIRED | Cutover gate 5: a reviewed migration or alias for the canonical column, EG1 column archived. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | Collection resolver designed + implemented | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `sveltekit-frontend/docs/VECTOR-SCHEMA-768D-CANONICAL.md` | Go retrieval health check returns `dimension: 768, representation: semantic_768` | EG2_REVALIDATION_REQUIRED | :8100 reports READY_EG2 but production_ready:false; consumers must gate on capability (go-retrieval-health-capability-v1.mjs). | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `sveltekit-frontend/docs/VECTOR-SCHEMA-768D-CANONICAL.md` | One end-to-end semantic query executed (query → embed → validate → Qdrant search) | EG2_REVALIDATION_REQUIRED | Cutover gate 3: tie-aware recall@10 on the frozen 1,000-query set >= EG1 0.984. | `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` |
| `sveltekit-frontend/docs/VECTOR-SCHEMA-768D-CANONICAL.md` | Qdrant payload inspection confirms packet_key + model_revision on all points | EG2_REVALIDATION_REQUIRED | Re-run audit-qdrant-representations.mjs against atlas_codebase_eg2_mrl_v1 (135,287 points) before any cutover. | `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | Mobile/PWA offline mode becomes critical (iOS/Android native) | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | File size optimization is blocking deployment (CDN cost) | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | Server inference throughput becomes bottleneck (>1000 req/s) | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | MediaPipe Tasks ecosystem provides a direct win (audio/video multimodal) | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | Phase 106 completes ahead of schedule | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | Phase 107+ roadmap includes mobile support | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |
| `docs/next_steps/litert-conversion-pathway.md` | Vector quantization lane (Phase 107) needs smaller base models | BLOCKED | Decision triggers, not tasks. Carried as LITERT-01 (EG2 re-scoped); waits on a trigger firing. | `openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion/tasks.md` |

## Per-doc counts
| Doc | HISTORICALLY_VERIFIED | EG2_IMPLEMENTED | EG2_FIXTURE_PROVEN | EG2_LIVE_VERIFIED | EG2_REVALIDATION_REQUIRED | SUPERSEDED | BLOCKED |
|---|---|---|---|---|---|---|---|
| `docs/EMBEDDING-DIMENSION-CONSOLIDATION.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/EMBEDDING-MODEL-DIMENSION.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/EMBEDDINGGEMMA-VARIANTS-INVENTORY.md` | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/EMBEDDINGGEMMA-VERIFICATION-GUIDE.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/EMBEDDINGGEMMA-COMPLETE-REFERENCE.md` | 7 | 0 | 0 | 0 | 0 | 2 | 0 |
| `docs/EMBEDDINGGEMMA-DIMENSION-MATRIX.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/PHASE-110-INTEGRATION-PHASE-108D-DUAL-VECTORS.md` | 3 | 0 | 0 | 0 | 0 | 1 | 0 |
| `docs/PHASE-110-REPRESENTATION-SPECIFICATION-UPDATE.md` | 2 | 2 | 0 | 0 | 5 | 2 | 0 |
| `docs/PHASE-110-END-TO-END-IMPLEMENTATION.md` | 5 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/PHASE-110-MIGRATION-0152-REVISIONS-SUMMARY.md` | 9 | 0 | 0 | 0 | 3 | 0 | 0 |
| `docs/PHASE-110-REPRESENTATION-INFRASTRUCTURE-DEPLOYMENT.md` | 9 | 3 | 0 | 8 | 10 | 10 | 1 |
| `docs/PHASE-106-FINAL-READINESS.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/PHASE-106-STAGE-4-COMPLETION.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/PHASE-106-STAGE-4-EXECUTION-IN-PROGRESS.md` | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/PHASE-106-STAGE-4-QUICK-START.md` | 0 | 0 | 0 | 0 | 2 | 7 | 0 |
| `docs/PGVECTOR-AUDIT-NEXT-STEPS.md` | 1 | 0 | 0 | 0 | 0 | 3 | 0 |
| `docs/PGVECTOR-AUDIT-OPERATOR-RUNBOOK.md` | 4 | 0 | 0 | 0 | 1 | 11 | 1 |
| `docs/PHASE-0-DDL-GATE.md` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `docs/SESSION-138-FINAL-SUMMARY.md` | 1 | 0 | 0 | 0 | 0 | 5 | 0 |
| `docs/audit/PGVECTOR-DIMENSION-DRIFT-AUDIT.md` | 9 | 0 | 0 | 0 | 6 | 5 | 0 |
| `sveltekit-frontend/docs/VECTOR-SCHEMA-768D-CANONICAL.md` | 0 | 0 | 0 | 0 | 3 | 5 | 0 |
| `sveltekit-frontend/docs/REPRESENTATION-CONSOLIDATION-AUDIT-COMPLETE-STEPS-1-5.md` | 4 | 0 | 0 | 0 | 0 | 0 | 0 |
| `sveltekit-frontend/docs/REPRESENTATION-CONSOLIDATION-AUDIT-STEP2.md` | 17 | 0 | 0 | 0 | 0 | 1 | 0 |
| `docs/EMBEDDING-SERVICE-ONNX-INTEGRATION-PLAN.md` | 1 | 0 | 0 | 0 | 0 | 1 | 0 |
| `docs/next_steps/litert-conversion-pathway.md` | 1 | 0 | 0 | 0 | 0 | 3 | 7 |

## Live facts used
- `probedAt`: 2026-12-10
- `atlasRepresentationsRows`: 9
- `eg2RegistryRows`: semantic_768_eg2_trt_rtx_v1 + _mrl512: CANDIDATE / SAMPLE_VERIFIED; embeddinggemma2-q8-challenger has vectors but no registry row
- `eg1RegistryRows`: semantic_768/512/384: CANDIDATE / UNVERIFIED
- `eg2Vectors`: {"semantic_768_eg2_trt_rtx_v1":135287,"embeddinggemma2-q8-challenger":1000}
- `qdrant`: {"atlas_codebase_eg2_mrl_v1":135287,"codebase_chunks_768":338908,"codebase_chunks_384":0}
- `packetEmbeddings768TableExists`: false
- `eg2CpuRtxParity`: CLAUDE.md 2026-12-09: cosine mean >= 0.9999 at 768/512/256/128, 100 docs / 200 queries
- `eg2CutoverGates`: not passed (EG2 tasks.md gate list; source-binding admission blocked)
