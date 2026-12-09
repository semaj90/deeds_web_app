# EG2 Directory Coverage & Chunk/Embed Census (2026-12-08)

Generated: `2026-12-08`  
Admitted Workspace Revision: `sha256:5d9e6bc6741e5ce2b4bd73f8487557e7e7a7a8fd9382f291fa1170240e57f7f3` (snapshot `sha256:b4c7f9d5...`, `33,252` files)  
EG2 Representation: `semantic_768_eg2_trt_rtx_v1` (**135,287** PG18 rows = **135,287** Qdrant MRL points = **135,287** Turbo8 512D & 768D points)  
Total `codebase_chunk_index` rows: **274,465** (**135,287** EG2-embedded, **139,178** unembedded/refused/stale)

## 1. Directories WITH Chunks & EG2 Embeddings (162 directory buckets)

| Directory | Snapshot Files | Chunked Files | EG2 Files | Total Chunks | EG2 Embedded | Missing EG2 | Coverage |
|---|---:|---:|---:|---:|---:|---:|---:|
| `scripts` | 5724 | 6271 | 3945 | 56083 | 31337 | 24746 | 55.9% |
| `sveltekit-frontend/src` | 8603 | 6035 | 5098 | 52920 | 32702 | 20218 | 61.8% |
| `sveltekit-frontend/memory` | 887 | 2098 | 1187 | 49684 | 12473 | 37211 | 25.1% |
| `src` | 196 | 3201 | 1 | 39118 | 4 | 39114 | 0.0% |
| `sveltekit-frontend/scripts` | 2439 | 2148 | 2039 | 25042 | 21448 | 3594 | 85.6% |
| `sveltekit-frontend/docs` | 4586 | 4394 | 4321 | 14628 | 12201 | 2427 | 83.4% |
| `sveltekit-frontend/tests` | 1498 | 1403 | 1367 | 10183 | 8422 | 1761 | 82.7% |
| `docs` | 1840 | 500 | 448 | 6473 | 5135 | 1338 | 79.3% |
| `packages` | 808 | 501 | 337 | 4525 | 2285 | 2240 | 50.5% |
| `sveltekit-frontend/drizzle` | 680 | 492 | 451 | 3697 | 3172 | 525 | 85.8% |
| `sveltekit-frontend/docs_readme` | 30 | 137 | 82 | 2007 | 645 | 1362 | 32.1% |
| `sveltekit-frontend/next_steps` | 97 | 97 | 96 | 1552 | 1524 | 28 | 98.2% |
| `simd-bridge` | 71 | 72 | 57 | 1403 | 186 | 1217 | 13.3% |
| `sveltekit-frontend/static` | 105 | 76 | 56 | 1118 | 904 | 214 | 80.9% |
| `sveltekit-frontend/openspec` | 168 | 124 | 120 | 1060 | 950 | 110 | 89.6% |
| `sveltekit-frontend/reports` | 0 | 63 | 19 | 862 | 59 | 803 | 6.8% |
| `sveltekit-frontend/scratch` | 0 | 258 | 43 | 610 | 49 | 561 | 8.0% |
| `services` | 50 | 33 | 21 | 329 | 78 | 251 | 23.7% |
| `sveltekit-frontend/tmp` | 0 | 19 | 4 | 249 | 14 | 235 | 5.6% |
| `sveltekit-frontend/python` | 43 | 40 | 40 | 161 | 161 | 0 | 100.0% |
| `sveltekit-frontend/artifacts` | 0 | 7 | 3 | 149 | 8 | 141 | 5.4% |
| `sveltekit-frontend/data` | 14 | 12 | 11 | 112 | 53 | 59 | 47.3% |
| `sveltekit-frontend/phase110_ground_truth` | 3 | 3 | 2 | 101 | 51 | 50 | 50.5% |
| `crates` | 23 | 21 | 16 | 79 | 35 | 44 | 44.3% |
| `sveltekit-frontend/uploads` | 5 | 6 | 6 | 65 | 62 | 3 | 95.4% |
| `sveltekit-frontend/6_12atlas-open-lanes-todo-updated.md` | 0 | 1 | 1 | 50 | 4 | 46 | 8.0% |
| `sveltekit-frontend/claude.md` | 0 | 1 | 1 | 50 | 1 | 49 | 2.0% |
| `sveltekit-frontend/CLAUDE.md` | 0 | 1 | 1 | 50 | 7 | 43 | 14.0% |
| `sveltekit-frontend/CODEBASE_MAP.md` | 0 | 1 | 1 | 50 | 1 | 49 | 2.0% |
| `sveltekit-frontend/extraction-report-1783574377750.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-1783574393722.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-1783574417915.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-1783574553350.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-1783576072768.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-1787608969063.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-1787609211404.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/extraction-report-source-kind-1783576057159.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/mini_active_nvme_cache` | 0 | 1 | 1 | 50 | 3 | 47 | 6.0% |
| `sveltekit-frontend/next_steps_research.md` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/package.json` | 0 | 1 | 1 | 50 | 2 | 48 | 4.0% |
| `sveltekit-frontend/redis-monitoring-config.json` | 0 | 1 | 1 | 50 | 50 | 0 | 100.0% |
| `sveltekit-frontend/uno.config.ts` | 0 | 1 | 1 | 44 | 5 | 39 | 11.4% |
| `sveltekit-frontend/YOLO_EVIDENCE_PIPELINE.md` | 0 | 1 | 1 | 43 | 43 | 0 | 100.0% |
| `sveltekit-frontend/INFERENCE_ARCHITECTURE.md` | 0 | 1 | 1 | 42 | 9 | 33 | 21.4% |
| `sveltekit-frontend/gemini.md` | 0 | 1 | 1 | 40 | 40 | 0 | 100.0% |
| `sveltekit-frontend/phase110_proof_reports` | 5 | 5 | 5 | 39 | 39 | 0 | 100.0% |
| `sveltekit-frontend/opencode.json` | 0 | 1 | 1 | 33 | 3 | 30 | 9.1% |
| `sveltekit-frontend/copilot.md` | 0 | 1 | 1 | 31 | 6 | 25 | 19.4% |
| `sveltekit-frontend/phase-17-hyperrag-indexing-e2e.mjs` | 0 | 1 | 1 | 30 | 30 | 0 | 100.0% |
| `sveltekit-frontend/TEST-FILES-AUDIT-RANKING-2026-06-28.md` | 0 | 1 | 1 | 30 | 30 | 0 | 100.0% |
| `sveltekit-frontend/temp.svelte` | 0 | 1 | 1 | 29 | 29 | 0 | 100.0% |
| `sveltekit-frontend/vitest.config.ts` | 0 | 1 | 1 | 28 | 1 | 27 | 3.6% |
| `sveltekit-frontend/public` | 1 | 1 | 1 | 26 | 26 | 0 | 100.0% |
| `sveltekit-frontend/currentcodebase_map.md` | 0 | 1 | 1 | 26 | 3 | 23 | 11.5% |
| `sveltekit-frontend/vite.config.ts` | 0 | 1 | 1 | 23 | 1 | 22 | 4.3% |
| `sveltekit-frontend/VALIDATION-TEST-GUIDE-SESSION-115-116.md` | 0 | 1 | 1 | 22 | 22 | 0 | 100.0% |
| `sveltekit-frontend/SPRINT_4B_COMPLETE.md` | 0 | 1 | 1 | 20 | 20 | 0 | 100.0% |
| `sveltekit-frontend/EVIDENCE_UPLOAD_UX_FLOW.md` | 0 | 1 | 1 | 19 | 19 | 0 | 100.0% |
| `sveltekit-frontend/PHASE-18-ENVELOPE-WIRING-COMPLETE.md` | 0 | 1 | 1 | 19 | 4 | 15 | 21.1% |
| `sveltekit-frontend/sveltekit-frontend` | 1 | 1 | 1 | 18 | 18 | 0 | 100.0% |
| `sveltekit-frontend/GSD-DEEP-AUDIT-REMEDIATION.md` | 0 | 1 | 1 | 17 | 17 | 0 | 100.0% |
| `sveltekit-frontend/PHASE1-RRF-VERIFICATION-REPORT.md` | 0 | 1 | 1 | 17 | 17 | 0 | 100.0% |
| `sveltekit-frontend/rebuild_tools.cjs` | 0 | 1 | 1 | 16 | 16 | 0 | 100.0% |
| `sveltekit-frontend/svelte-errors-utf8.json` | 0 | 1 | 1 | 16 | 16 | 0 | 100.0% |
| `sveltekit-frontend/PHASE1-RRF-COMPLETION-SUMMARY.md` | 0 | 1 | 1 | 15 | 15 | 0 | 100.0% |
| `sveltekit-frontend/rebuild_hyper_tools.cjs` | 0 | 1 | 1 | 15 | 15 | 0 | 100.0% |
| `sveltekit-frontend/temp_integrated.svelte` | 0 | 1 | 1 | 15 | 15 | 0 | 100.0% |
| `sveltekit-frontend/CACHE_MONITOR_INTEGRATION.md` | 0 | 1 | 1 | 14 | 2 | 12 | 14.3% |
| `sveltekit-frontend/documents` | 3 | 3 | 3 | 13 | 13 | 0 | 100.0% |
| `sveltekit-frontend/SCRIPT_ORGANIZATION_GUIDE.md` | 0 | 1 | 1 | 13 | 13 | 0 | 100.0% |
| `sveltekit-frontend/schemas` | 4 | 4 | 4 | 12 | 12 | 0 | 100.0% |
| `sveltekit-frontend/docker-compose.full.yml` | 0 | 1 | 1 | 12 | 1 | 11 | 8.3% |
| `sveltekit-frontend/update_pathway.cjs` | 0 | 1 | 1 | 12 | 12 | 0 | 100.0% |
| `sveltekit-frontend/ecosystem.config.cjs` | 0 | 1 | 1 | 11 | 11 | 0 | 100.0% |
| `sveltekit-frontend/PHASE-102-PRODUCTION-DATAFLOW.md` | 0 | 1 | 1 | 11 | 11 | 0 | 100.0% |
| `sveltekit-frontend/PHASE-102-READY-TO-EXECUTE.md` | 0 | 1 | 1 | 11 | 11 | 0 | 100.0% |
| `sveltekit-frontend/production-launch-plan.yml` | 0 | 1 | 1 | 11 | 11 | 0 | 100.0% |
| `sveltekit-frontend/colab-enrich-clusters.py` | 0 | 1 | 1 | 10 | 10 | 0 | 100.0% |
| `sveltekit-frontend/PHASE-2F-1-IMPLEMENTATION-READY.md` | 0 | 1 | 1 | 10 | 10 | 0 | 100.0% |
| `sveltekit-frontend/TESTING_SPRINT_4B.md` | 0 | 1 | 1 | 10 | 10 | 0 | 100.0% |
| `sveltekit-frontend/fix_kb_tools.cjs` | 0 | 1 | 1 | 9 | 9 | 0 | 100.0% |
| `sveltekit-frontend/PHASE-102-6-TIER-CANONICAL-ARCHITECTURE.md` | 0 | 1 | 1 | 9 | 9 | 0 | 100.0% |
| `sveltekit-frontend/tsconfig.json` | 0 | 1 | 1 | 9 | 1 | 8 | 11.1% |
| `sveltekit-frontend/migrations` | 3 | 3 | 3 | 8 | 8 | 0 | 100.0% |
| `sveltekit-frontend/colab-export` | 2 | 2 | 2 | 8 | 8 | 0 | 100.0% |
| `sveltekit-frontend/server.js` | 0 | 1 | 1 | 8 | 8 | 0 | 100.0% |
| `sveltekit-frontend/karpathy-wiki` | 4 | 4 | 4 | 7 | 7 | 0 | 100.0% |
| `sveltekit-frontend/docker-compose.dev.yml` | 0 | 1 | 1 | 7 | 1 | 6 | 14.3% |
| `sveltekit-frontend/fix_kb_final.cjs` | 0 | 1 | 1 | 7 | 7 | 0 | 100.0% |
| `sveltekit-frontend/TODO_8_12.md` | 0 | 1 | 1 | 7 | 6 | 1 | 85.7% |
| `sveltekit-frontend/tsconfig.check.json` | 0 | 1 | 1 | 7 | 7 | 0 | 100.0% |
| `sveltekit-frontend/docker` | 3 | 2 | 1 | 6 | 2 | 4 | 33.3% |
| `sveltekit-frontend/audit-proto-registry.mjs` | 0 | 1 | 1 | 6 | 2 | 4 | 33.3% |
| `sveltekit-frontend/LLMS.md` | 0 | 1 | 1 | 6 | 6 | 0 | 100.0% |
| `sveltekit-frontend/security-config.yml` | 0 | 1 | 1 | 6 | 6 | 0 | 100.0% |
| `sveltekit-frontend/test` | 1 | 1 | 1 | 5 | 5 | 0 | 100.0% |
| `sveltekit-frontend/EXPORT-STACK-STATUS.md` | 0 | 1 | 1 | 5 | 5 | 0 | 100.0% |
| `sveltekit-frontend/init-db.sql` | 0 | 1 | 1 | 5 | 5 | 0 | 100.0% |
| `sveltekit-frontend/sub_agents.md` | 0 | 1 | 1 | 5 | 5 | 0 | 100.0% |
| `sveltekit-frontend/top50.json` | 0 | 1 | 1 | 5 | 5 | 0 | 100.0% |
| `sveltekit-frontend/.codex_louvain_audit.mjs` | 0 | 1 | 1 | 4 | 4 | 0 | 100.0% |
| `sveltekit-frontend/mcp.json` | 0 | 1 | 1 | 4 | 4 | 0 | 100.0% |
| `sveltekit-frontend/PACKAGE_SCRIPTS_SNIPPET.json` | 0 | 1 | 1 | 4 | 4 | 0 | 100.0% |
| `sveltekit-frontend/phase4-cuVS-recall-results.json` | 0 | 1 | 1 | 4 | 4 | 0 | 100.0% |
| `sveltekit-frontend/test-phase8-loop.mjs` | 0 | 1 | 1 | 4 | 4 | 0 | 100.0% |
| `sveltekit-frontend/vitest.setup.ts` | 0 | 1 | 1 | 4 | 4 | 0 | 100.0% |
| `sveltekit-frontend/classifier-models` | 3 | 3 | 3 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/phase6-synthesis-results` | 2 | 2 | 2 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/phase7-ace-results` | 2 | 2 | 2 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/master-pipeline-results` | 1 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/phase3-pipeline-results` | 1 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/docker-compose.light.yml` | 0 | 1 | 1 | 3 | 1 | 2 | 33.3% |
| `sveltekit-frontend/docker-compose.phase89.yml` | 0 | 1 | 1 | 3 | 1 | 2 | 33.3% |
| `sveltekit-frontend/package-clean.json` | 0 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/packetize-grpc-services.mjs` | 0 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/playwright.json-validation.config.js` | 0 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/top20_post_fix.json` | 0 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/types.d.ts` | 0 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/ws-server.ts` | 0 | 1 | 1 | 3 | 3 | 0 | 100.0% |
| `sveltekit-frontend/colab-export-clusters` | 1 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/mcp-multicore-config.json` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/playwright.integration.config.ts` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/register-turbovec-feature.mjs` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/scratch_dialog.mjs` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/setup-database.sql` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/test-binding-direct.mjs` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/test-rabbitmq-binding.mjs` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/test-unified-runtime.ts` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/tsconfig.frontend.json` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/tsconfig.scripts.json` | 0 | 1 | 1 | 2 | 1 | 1 | 50.0% |
| `sveltekit-frontend/vitest.config.integration.ts` | 0 | 1 | 1 | 2 | 2 | 0 | 100.0% |
| `sveltekit-frontend/phase110_qdrant_baseline` | 1 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/phase110_snapshot` | 1 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/fix_backticks.cjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/indexing.config.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/phase11-legal-mesh-report.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/playwright.phase94.config.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/playwright.quick.config.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/playwright.screenshot.config.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/playwright.simple.config.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/playwright.smoke.config.js` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/postcss.config.js` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/push.mjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/run_sql.mjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/svelte-errors.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/svelte-top100.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/temp_batch_texts.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/temp-dev-gpu.js` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test-couch.mjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test_drizzle.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test-fetch.mjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test-lucide.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test_pg.cjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test_query.mjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test-simple-runtime.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/test-template-gen.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/traverse-test.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/tsconfig.retrieval.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/turbovec-feature-manifest.json` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/turbovec-feature-manifest.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/verify-queues.mjs` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |
| `sveltekit-frontend/vitest.latent256.config.ts` | 0 | 1 | 1 | 1 | 1 | 0 | 100.0% |

## 2. Directories WITH Chunks but ZERO EG2 Embeddings (32 directory buckets)

| Directory | Snapshot Files | Chunked Files | Total Chunks | Reason |
|---|---:|---:|---:|---|
| `sveltekit-frontend/models` | 0 | 6 | 75 | Excluded / legacy / moved path |
| `sveltekit-frontend/AGENTS.md` | 0 | 1 | 50 | Excluded / legacy / moved path |
| `<root-files>` | 471 | 1 | 37 | Stale or unbound chunks |
| `sveltekit-frontend/codebase-index.json` | 0 | 1 | 30 | Excluded / legacy / moved path |
| `sveltekit-frontend/NEXT_STEPS_AI_PIPELINE.md` | 0 | 1 | 21 | Excluded / legacy / moved path |
| `sveltekit-frontend/test-results` | 0 | 3 | 20 | Excluded / legacy / moved path |
| `sveltekit-frontend/temp_upload.svelte` | 0 | 1 | 13 | Excluded / legacy / moved path |
| `sveltekit-frontend/temp_vector.svelte` | 0 | 1 | 13 | Excluded / legacy / moved path |
| `sveltekit-frontend/extraction-report-source-kind-1783576028686.json` | 0 | 1 | 11 | Excluded / legacy / moved path |
| `sveltekit-frontend/extraction-report-source-kind-1783576097096.json` | 0 | 1 | 11 | Excluded / legacy / moved path |
| `sveltekit-frontend/extraction-report-source-kind-1783576124318.json` | 0 | 1 | 11 | Excluded / legacy / moved path |
| `sveltekit-frontend/extraction-report-1783576090226.json` | 0 | 1 | 10 | Excluded / legacy / moved path |
| `sveltekit-frontend/playwright.config.ts` | 0 | 1 | 9 | Excluded / legacy / moved path |
| `sveltekit-frontend/drizzle.config.ts` | 0 | 1 | 7 | Excluded / legacy / moved path |
| `sveltekit-frontend/config` | 1 | 1 | 6 | Stale or unbound chunks |
| `sveltekit-frontend/add_kb_tools.cjs` | 0 | 1 | 6 | Excluded / legacy / moved path |
| `sveltekit-frontend/create_metadata_spine.sql` | 0 | 1 | 6 | Excluded / legacy / moved path |
| `sveltekit-frontend/svelte.config.js` | 0 | 1 | 6 | Excluded / legacy / moved path |
| `sveltekit-frontend/import-graph-report.json` | 0 | 1 | 5 | Excluded / legacy / moved path |
| `sveltekit-frontend/package-lock.json` | 0 | 1 | 5 | Excluded / legacy / moved path |
| `sveltekit-frontend/vendor` | 0 | 1 | 5 | Excluded / legacy / moved path |
| `sveltekit-frontend/CMakePresets.json` | 0 | 1 | 4 | Excluded / legacy / moved path |
| `sveltekit-frontend/asconfig.json` | 0 | 1 | 3 | Excluded / legacy / moved path |
| `sveltekit-frontend/CONTEXT-PACKET-SPEC.md` | 0 | 1 | 3 | Excluded / legacy / moved path |
| `sveltekit-frontend/vitest.lane-contracts.config.ts` | 0 | 1 | 3 | Excluded / legacy / moved path |
| `sveltekit-frontend/test-errors.svelte` | 0 | 1 | 2 | Excluded / legacy / moved path |
| `sveltekit-frontend/unreachable-classified.json` | 0 | 1 | 2 | Excluded / legacy / moved path |
| `sveltekit-frontend/ambient.d.ts` | 0 | 1 | 1 | Excluded / legacy / moved path |
| `sveltekit-frontend/any-type-fixes.json` | 0 | 1 | 1 | Excluded / legacy / moved path |
| `sveltekit-frontend/ast-scan-report.json` | 0 | 1 | 1 | Excluded / legacy / moved path |
| `sveltekit-frontend/create_ai_reports.sql` | 0 | 1 | 1 | Excluded / legacy / moved path |
| `sveltekit-frontend/test-errors-validation.svelte` | 0 | 1 | 1 | Excluded / legacy / moved path |

## 3. Admitted Snapshot Directories WITH ZERO Chunks & ZERO EG2 Embeddings (104 directory buckets)

| Directory | Snapshot Files | Status |
|---|---:|---|
| `python` | 804 | Not chunked in `codebase_chunk_index` |
| `claude-mem` | 763 | Not chunked in `codebase_chunk_index` |
| `openspec` | 653 | Not chunked in `codebase_chunk_index` |
| `.okf` | 420 | Not chunked in `codebase_chunk_index` |
| `next_steps` | 215 | Not chunked in `codebase_chunk_index` |
| `mcp-server-mcp` | 192 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend` | 165 | Not chunked in `codebase_chunk_index` |
| `memory` | 158 | Not chunked in `codebase_chunk_index` |
| `gsd_archives` | 115 | Not chunked in `codebase_chunk_index` |
| `drizzle` | 99 | Not chunked in `codebase_chunk_index` |
| `turbovec` | 93 | Not chunked in `codebase_chunk_index` |
| `parent_atlas_tensor_residency_integration_v2` | 87 | Not chunked in `codebase_chunk_index` |
| `experiments` | 73 | Not chunked in `codebase_chunk_index` |
| `.claude` | 69 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.docker-build` | 64 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-tensor-residency-integration` | 62 | Not chunked in `codebase_chunk_index` |
| `proto` | 50 | Not chunked in `codebase_chunk_index` |
| `tests` | 49 | Not chunked in `codebase_chunk_index` |
| `.opencode` | 43 | Not chunked in `codebase_chunk_index` |
| `docker` | 41 | Not chunked in `codebase_chunk_index` |
| `reports` | 41 | Not chunked in `codebase_chunk_index` |
| `atlas-openspec-awareness-v2` | 40 | Not chunked in `codebase_chunk_index` |
| `models` | 28 | Not chunked in `codebase_chunk_index` |
| `data` | 26 | Not chunked in `codebase_chunk_index` |
| `openwiki` | 26 | Not chunked in `codebase_chunk_index` |
| `.archive` | 24 | Not chunked in `codebase_chunk_index` |
| `sites` | 22 | Not chunked in `codebase_chunk_index` |
| `colab_atlas_gpu_analysis` | 20 | Not chunked in `codebase_chunk_index` |
| `deeds_labs` | 19 | Not chunked in `codebase_chunk_index` |
| `.github` | 18 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-gpu-math-bundle` | 18 | Not chunked in `codebase_chunk_index` |
| `triton-trt-llm` | 17 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.vscode` | 15 | Not chunked in `codebase_chunk_index` |
| `.codex` | 14 | Not chunked in `codebase_chunk_index` |
| `native` | 14 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-graph-runtime-enhancement` | 14 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-rtx-gpu-lab` | 14 | Not chunked in `codebase_chunk_index` |
| `vscode-extension` | 14 | Not chunked in `codebase_chunk_index` |
| `llm` | 13 | Not chunked in `codebase_chunk_index` |
| `specify` | 13 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.claude` | 13 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/proto` | 13 | Not chunked in `codebase_chunk_index` |
| `.parent-atlas` | 12 | Not chunked in `codebase_chunk_index` |
| `.cline` | 11 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-graph-revision-fix-v1` | 11 | Not chunked in `codebase_chunk_index` |
| `tools` | 11 | Not chunked in `codebase_chunk_index` |
| `.clinerules` | 10 | Not chunked in `codebase_chunk_index` |
| `granite-docling-258M` | 10 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-qas-bundle` | 10 | Not chunked in `codebase_chunk_index` |
| `phase13graph_exportgenerator` | 10 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.opencode` | 8 | Not chunked in `codebase_chunk_index` |
| `.planning` | 7 | Not chunked in `codebase_chunk_index` |
| `ace-vector-selection-slice` | 7 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-capability-census-v5` | 7 | Not chunked in `codebase_chunk_index` |
| `scripts-data` | 7 | Not chunked in `codebase_chunk_index` |
| `.proofs` | 6 | Not chunked in `codebase_chunk_index` |
| `go-retrieval-classifier` | 5 | Not chunked in `codebase_chunk_index` |
| `karpathy-wiki` | 5 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-rel-01a3-explicit-alias-review` | 5 | Not chunked in `codebase_chunk_index` |
| `datasets` | 4 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-rel-01a-current-ontology-cohort` | 4 | Not chunked in `codebase_chunk_index` |
| `python-workers` | 4 | Not chunked in `codebase_chunk_index` |
| `sql` | 4 | Not chunked in `codebase_chunk_index` |
| `.vscode` | 3 | Not chunked in `codebase_chunk_index` |
| `.woodpecker` | 3 | Not chunked in `codebase_chunk_index` |
| `examples` | 3 | Not chunked in `codebase_chunk_index` |
| `frozen_corpus` | 3 | Not chunked in `codebase_chunk_index` |
| `parent-atlas-ampere-quantization-proof-kit` | 3 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.github` | 3 | Not chunked in `codebase_chunk_index` |
| `.agents` | 2 | Not chunked in `codebase_chunk_index` |
| `config` | 2 | Not chunked in `codebase_chunk_index` |
| `duckdb` | 2 | Not chunked in `codebase_chunk_index` |
| `fixtures` | 2 | Not chunked in `codebase_chunk_index` |
| `migrations` | 2 | Not chunked in `codebase_chunk_index` |
| `openspec-changes` | 2 | Not chunked in `codebase_chunk_index` |
| `specs` | 2 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.agent` | 2 | Not chunked in `codebase_chunk_index` |
| `test` | 2 | Not chunked in `codebase_chunk_index` |
| `.clarity` | 1 | Not chunked in `codebase_chunk_index` |
| `.scripts` | 1 | Not chunked in `codebase_chunk_index` |
| `__tests__` | 1 | Not chunked in `codebase_chunk_index` |
| `archive` | 1 | Not chunked in `codebase_chunk_index` |
| `atlas-native-core` | 1 | Not chunked in `codebase_chunk_index` |
| `audit` | 1 | Not chunked in `codebase_chunk_index` |
| `cmd` | 1 | Not chunked in `codebase_chunk_index` |
| `configs` | 1 | Not chunked in `codebase_chunk_index` |
| `cypress` | 1 | Not chunked in `codebase_chunk_index` |
| `deeds-web-app` | 1 | Not chunked in `codebase_chunk_index` |
| `deeds_lab` | 1 | Not chunked in `codebase_chunk_index` |
| `graphify` | 1 | Not chunked in `codebase_chunk_index` |
| `infra` | 1 | Not chunked in `codebase_chunk_index` |
| `minio` | 1 | Not chunked in `codebase_chunk_index` |
| `neo4j` | 1 | Not chunked in `codebase_chunk_index` |
| `plans` | 1 | Not chunked in `codebase_chunk_index` |
| `qdrant` | 1 | Not chunked in `codebase_chunk_index` |
| `sidecars` | 1 | Not chunked in `codebase_chunk_index` |
| `skills` | 1 | Not chunked in `codebase_chunk_index` |
| `static` | 1 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/.kiro` | 1 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/deeds_labs` | 1 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/duckdb` | 1 | Not chunked in `codebase_chunk_index` |
| `sveltekit-frontend/undefined` | 1 | Not chunked in `codebase_chunk_index` |
| `vectors` | 1 | Not chunked in `codebase_chunk_index` |
| `workers` | 1 | Not chunked in `codebase_chunk_index` |
