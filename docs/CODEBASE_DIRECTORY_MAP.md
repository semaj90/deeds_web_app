/com# Codebase Directory Map
> Generated: 2026-12-12 23:27:27
> Source: `sveltekit-frontend/src/`
> Script: `scripts/tests/generate-codebase-directory-map.mjs`
> Wiki notes from Redis: 0 / 1334 directories

## Overview

| Tier | Count | Description |
|------|-------|-------------|
| 🔴 Critical (score < 40) | 3 | Auth/Zod/hardcoded-URL gaps |
| 🟡 Warning (40–69) | 194 | Minor production gaps |
| 🟢 Good (≥ 70) | 1137 | Production-ready |
| **Total** | **1334** | Directories with ≥1 code file(s) |

**Score formula:** Zod(20) + Auth(20) + NoTODO(15) + NoHardURL(20) + NoSvelte4(15) + HasExports(10) = 100

---

## Full Directory Scoreboard

| Tier | Directory | Files | Lines | Score | Issues | Tags |
|------|-----------|-------|-------|-------|--------|------|
| 🟢 | `./` | 21 | 4,976 | 75 | 2×TODO 3×URL |  |
| 🟡 | `lib/` | 11 | 1,568 | 60 | 1×URL |  |
| 🟢 | `lib/agent/` | 9 | 947 | 80 | ✅ |  |
| 🟢 | `lib/agent/tools/` | 12 | 1,053 | 100 | ✅ |  |
| 🟢 | `lib/ai/` | 56 | 6,382 | 80 | ✅ |  |
| 🟢 | `lib/ai/e2b/` | 5 | 763 | 75 | 1×TODO |  |
| 🟡 | `lib/ai/edge/` | 20 | 665 | 65 | 19×TODO |  |
| 🟢 | `lib/ai/onnx/` | 7 | 907 | 80 | ✅ |  |
| 🟢 | `lib/analytics/` | 2 | 18 | 80 | ✅ |  |
| 🟢 | `lib/atlas/` | 2 | 1,026 | 100 | ✅ |  |
| 🟡 | `lib/cache/` | 5 | 1,052 | 60 | no-zod |  |
| 🟢 | `lib/cache/__tests__/` | 1 | 389 | 70 | ✅ |  |
| 🟢 | `lib/canvas/` | 1 | 15 | 80 | ✅ |  |
| 🟢 | `lib/character-animation/` | 6 | 893 | 80 | ✅ |  |
| 🟢 | `lib/characters/` | 6 | 3,013 | 80 | ✅ |  |
| 🟡 | `lib/client/` | 11 | 1,601 | 60 | no-zod |  |
| 🟢 | `lib/client/atlas/visualization/` | 1 | 17 | 80 | ✅ |  |
| 🟢 | `lib/client/db/` | 1 | 91 | 80 | ✅ |  |
| 🟢 | `lib/client/scenes/` | 4 | 476 | 80 | ✅ |  |
| 🟡 | `lib/client/search/` | 2 | 39 | 60 | no-zod |  |
| 🟡 | `lib/client/ui/` | 2 | 184 | 50 | no-zod |  |
| 🟢 | `lib/client/video-editor/` | 5 | 674 | 80 | ✅ |  |
| 🟡 | `lib/collaboration/` | 1 | 267 | 60 | no-zod |  |
| 🟡 | `lib/components/` | 57 | 16,102 | 55 | 2×TODO no-zod |  |
| 🟡 | `lib/components/admin/` | 15 | 4,609 | 45 | 1×TODO no-zod |  |
| 🟡 | `lib/components/agent/` | 3 | 1,116 | 50 | no-zod |  |
| 🟡 | `lib/components/agentic/` | 2 | 588 | 50 | no-zod |  |
| 🟢 | `lib/components/agentic/__tests__/` | 1 | 687 | 70 | ✅ |  |
| 🟡 | `lib/components/ai/` | 50 | 22,557 | 60 | no-zod |  |
| 🟢 | `lib/components/ai/CaseScoringDashboard/` | 1 | 47 | 70 | ✅ |  |
| 🟡 | `lib/components/analysis/` | 3 | 2,810 | 50 | no-zod |  |
| 🟡 | `lib/components/analytics/` | 2 | 1,163 | 50 | no-zod |  |
| 🟡 | `lib/components/atlas/` | 18 | 2,751 | 65 | 1×TODO |  |
| 🟡 | `lib/components/audio/` | 1 | 632 | 50 | no-zod |  |
| 🟡 | `lib/components/cache/` | 3 | 1,005 | 50 | no-zod |  |
| 🟢 | `lib/components/canvas/` | 7 | 2,433 | 75 | 2×TODO |  |
| 🟢 | `lib/components/canvas/hybrid/` | 1 | 50 | 80 | ✅ |  |
| 🟢 | `lib/components/case/` | 3 | 682 | 70 | ✅ |  |
| 🟡 | `lib/components/cases/` | 12 | 3,585 | 60 | no-zod |  |
| 🟡 | `lib/components/charges/` | 1 | 359 | 50 | no-zod |  |
| 🟡 | `lib/components/chat/` | 4 | 819 | 50 | no-zod |  |
| 🟡 | `lib/components/citations/` | 5 | 2,052 | 50 | no-zod |  |
| 🟡 | `lib/components/codebase/` | 12 | 5,147 | 50 | no-zod |  |
| 🟡 | `lib/components/courtroom/` | 14 | 3,316 | 50 | no-zod |  |
| 🟡 | `lib/components/dashboard/` | 15 | 3,218 | 60 | no-zod |  |
| 🟢 | `lib/components/demos/` | 1 | 359 | 70 | ✅ |  |
| 🟡 | `lib/components/detective/` | 6 | 1,886 | 60 | no-zod |  |
| 🟡 | `lib/components/document/` | 1 | 401 | 50 | no-zod |  |
| 🟡 | `lib/components/editor/` | 7 | 2,449 | 60 | no-zod |  |
| 🟢 | `lib/components/editors/` | 1 | 55 | 70 | ✅ |  |
| 🟢 | `lib/components/evidence/` | 91 | 41,330 | 75 | 1×TODO |  |
| 🟢 | `lib/components/forms/` | 8 | 4,371 | 70 | ✅ |  |
| 🟡 | `lib/components/glyph/` | 1 | 784 | 50 | no-zod |  |
| 🟢 | `lib/components/glyphs/` | 2 | 67 | 80 | ✅ |  |
| 🟡 | `lib/components/graph/` | 5 | 2,370 | 60 | no-zod |  |
| 🟢 | `lib/components/intent/` | 1 | 75 | 70 | ✅ |  |
| 🟡 | `lib/components/layout/` | 2 | 2,656 | 50 | no-zod |  |
| 🟡 | `lib/components/legal/` | 34 | 11,289 | 40 | 1×URL no-zod |  |
| 🟡 | `lib/components/legal-ai/` | 20 | 7,385 | 60 | no-zod |  |
| 🟡 | `lib/components/legal-corpus/` | 8 | 2,919 | 50 | no-zod |  |
| 🟢 | `lib/components/library/reader/` | 1 | 70 | 70 | ✅ |  |
| 🟡 | `lib/components/modals/` | 2 | 1,073 | 50 | no-zod |  |
| 🟡 | `lib/components/monitoring/` | 3 | 852 | 50 | no-zod |  |
| 🟢 | `lib/components/nes/` | 1 | 185 | 70 | ✅ |  |
| 🟡 | `lib/components/onboarding/` | 1 | 1,068 | 50 | no-zod |  |
| 🟡 | `lib/components/phase78/` | 3 | 705 | 50 | no-zod |  |
| 🟢 | `lib/components/poi/` | 12 | 3,345 | 80 | ✅ |  |
| 🟡 | `lib/components/rag/` | 4 | 1,272 | 45 | 1×TODO no-zod |  |
| 🟡 | `lib/components/recommendations/` | 2 | 665 | 50 | no-zod |  |
| 🟢 | `lib/components/reconstruction/` | 8 | 2,711 | 70 | ✅ |  |
| 🟢 | `lib/components/reports/` | 1 | 280 | 70 | ✅ |  |
| 🟢 | `lib/components/research/` | 1 | 573 | 70 | ✅ |  |
| 🟢 | `lib/components/scene/` | 3 | 306 | 70 | ✅ |  |
| 🟢 | `lib/components/shells/` | 4 | 832 | 70 | ✅ |  |
| 🟢 | `lib/components/source-validation/` | 4 | 1,092 | 70 | ✅ |  |
| 🟢 | `lib/components/subcomponents/` | 1 | 67 | 70 | ✅ |  |
| 🟡 | `lib/components/telemetry/` | 1 | 244 | 50 | no-zod |  |
| 🟢 | `lib/components/terminal/` | 1 | 235 | 70 | ✅ |  |
| 🟡 | `lib/components/ui/` | 94 | 14,790 | 55 | 1×TODO no-zod |  |
| 🟢 | `lib/components/ui/alert-dialog/` | 14 | 650 | 80 | ✅ |  |
| 🟢 | `lib/components/ui/avatar/` | 5 | 236 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/badge/` | 3 | 126 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/bits/` | 5 | 434 | 80 | ✅ |  |
| 🟢 | `lib/components/ui/button/` | 2 | 44 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/card/` | 8 | 256 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/core/` | 2 | 69 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/dialog/` | 13 | 753 | 80 | ✅ |  |
| 🟢 | `lib/components/ui/dropdown/` | 1 | 207 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/enhanced/` | 1 | 37 | 80 | ✅ |  |
| 🟡 | `lib/components/ui/enhanced-bits/` | 2 | 48 | 65 | 2×TODO |  |
| 🟢 | `lib/components/ui/gaming/` | 1 | 58 | 80 | ✅ |  |
| 🟢 | `lib/components/ui/input/` | 4 | 266 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/label/` | 3 | 69 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/modal/` | 2 | 69 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/modular/` | 2 | 408 | 80 | ✅ |  |
| 🟢 | `lib/components/ui/progress/` | 5 | 255 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/QuickActionButton/` | 1 | 60 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/radio/` | 1 | 199 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/scrollarea/` | 2 | 61 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/search/` | 1 | 27 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/select/` | 5 | 166 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/StatsCard/` | 1 | 50 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/table/` | 8 | 220 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/tabs/` | 9 | 612 | 80 | ✅ |  |
| 🟢 | `lib/components/ui/textarea/` | 2 | 37 | 70 | ✅ |  |
| 🟢 | `lib/components/ui/user/` | 1 | 27 | 70 | ✅ |  |
| 🟡 | `lib/components/video/` | 1 | 891 | 50 | no-zod |  |
| 🟢 | `lib/components/visualization/` | 1 | 103 | 70 | ✅ |  |
| 🟡 | `lib/components/webgpu/` | 2 | 556 | 50 | no-zod |  |
| 🟡 | `lib/components/yorha/` | 21 | 7,734 | 60 | no-zod |  |
| 🟢 | `lib/components/yorha/_simulations/` | 6 | 2,198 | 70 | ✅ |  |
| 🟢 | `lib/components/yorha/cases/` | 3 | 423 | 70 | ✅ |  |
| 🟡 | `lib/components/yorha/dashboard/` | 7 | 894 | 45 | 1×TODO no-zod |  |
| 🟢 | `lib/components/yorha/evidence/` | 4 | 671 | 70 | ✅ |  |
| 🟢 | `lib/config/` | 13 | 1,953 | 100 | ✅ |  |
| 🟢 | `lib/contracts/` | 3 | 240 | 100 | ✅ |  |
| 🟢 | `lib/courtroom/` | 77 | 8,432 | 80 | ✅ |  |
| 🟢 | `lib/courtroom/n64/` | 7 | 594 | 80 | ✅ |  |
| 🟢 | `lib/courtroom/runtime/` | 13 | 1,021 | 80 | ✅ |  |
| 🟡 | `lib/courtroom/story/` | 15 | 2,422 | 60 | 2×URL |  |
| 🟢 | `lib/data/` | 3 | 1,374 | 80 | ✅ |  |
| 🟢 | `lib/db/` | 4 | 770 | 80 | no-auth |  |
| 🟢 | `lib/db/queries/` | 3 | 907 | 80 | no-auth |  |
| 🟢 | `lib/db/schema/` | 6 | 910 | 80 | ✅ |  |
| 🟢 | `lib/demos/` | 3 | 1,332 | 80 | ✅ |  |
| 🟢 | `lib/env/` | 2 | 27 | 80 | ✅ |  |
| 🟢 | `lib/evidence/video/` | 1 | 268 | 80 | ✅ |  |
| 🟢 | `lib/features/evidence-command-center/` | 5 | 435 | 70 | ✅ |  |
| 🟡 | `lib/features/poi/services/` | 1 | 124 | 60 | no-zod |  |
| 🟢 | `lib/generated/proto/` | 10 | 38,220 | 80 | ✅ |  |
| 🟡 | `lib/gpu/` | 39 | 9,601 | 40 | 5×URL no-zod |  |
| 🟡 | `lib/graph/` | 1 | 54 | 60 | no-zod |  |
| 🟢 | `lib/icons/yorha/` | 15 | 572 | 80 | ✅ |  |
| 🟢 | `lib/indexing/` | 2 | 195 | 80 | ✅ |  |
| 🟢 | `lib/intent/` | 1 | 239 | 80 | ✅ |  |
| 🟡 | `lib/library/` | 2 | 85 | 60 | no-zod |  |
| 🟡 | `lib/machines/` | 15 | 4,637 | 60 | no-zod |  |
| 🟢 | `lib/mcp/` | 3 | 53 | 80 | ✅ |  |
| 🟢 | `lib/messaging/` | 1 | 168 | 80 | ✅ |  |
| 🟡 | `lib/models/` | 1 | 1,192 | 60 | no-zod |  |
| 🟢 | `lib/n64-fsm/` | 5 | 833 | 80 | ✅ |  |
| 🟢 | `lib/phase72/` | 1 | 394 | 80 | ✅ |  |
| 🟢 | `lib/reconstruction/` | 58 | 10,354 | 100 | ✅ |  |
| 🟢 | `lib/runtime-cache/` | 6 | 458 | 80 | 2×URL |  |
| 🟢 | `lib/scene/` | 7 | 1,603 | 100 | ✅ |  |
| 🟢 | `lib/scene-composer/` | 2 | 319 | 80 | ✅ |  |
| 🟢 | `lib/scene/procedural/parent-atlas-east-quay-case-v1/` | 6 | 359 | 100 | ✅ |  |
| 🟢 | `lib/scene/procedural/parent-atlas-face-primitives-v1/` | 6 | 470 | 80 | ✅ |  |
| 🟢 | `lib/schemas/` | 9 | 1,778 | 95 | 1×TODO |  |
| 🟢 | `lib/server/` | 118 | 21,151 | 75 | 1×TODO 41×URL |  |
| 🟢 | `lib/server/__tests__/` | 1 | 43 | 70 | ✅ |  |
| 🟡 | `lib/server/ace/` | 144 | 27,004 | 45 | 3×TODO 11×URL no-auth |  |
| 🟢 | `lib/server/ace/cache/` | 2 | 48 | 80 | ✅ |  |
| 🟢 | `lib/server/ace/consumer/` | 2 | 89 | 70 | ✅ |  |
| 🟢 | `lib/server/ace/context/` | 2 | 235 | 100 | ✅ |  |
| 🟢 | `lib/server/ace/contracts/` | 4 | 38 | 80 | ✅ |  |
| 🟢 | `lib/server/ace/features/` | 10 | 1,452 | 100 | ✅ |  |
| 🟢 | `lib/server/ace/providers/` | 2 | 27 | 80 | ✅ |  |
| 🟢 | `lib/server/ace/ranking/` | 3 | 186 | 100 | ✅ |  |
| 🟡 | `lib/server/ace/retrieval/` | 4 | 411 | 40 | 1×URL no-zod |  |
| 🟢 | `lib/server/ace/state/` | 3 | 313 | 100 | ✅ |  |
| 🟢 | `lib/server/ace/tokenizer/` | 2 | 32 | 80 | ✅ |  |
| 🟢 | `lib/server/ace/tools/` | 2 | 236 | 100 | ✅ |  |
| 🟢 | `lib/server/ace/transport/` | 3 | 291 | 100 | ✅ |  |
| 🟢 | `lib/server/ace/vector/` | 2 | 4 | 70 | ✅ |  |
| 🟢 | `lib/server/acp/` | 12 | 2,940 | 80 | 6×URL |  |
| 🟢 | `lib/server/acp/tools/` | 1 | 331 | 80 | ✅ |  |
| 🟡 | `lib/server/adapters/` | 1 | 665 | 60 | no-zod no-auth |  |
| 🟡 | `lib/server/admin/` | 11 | 861 | 55 | 1×TODO no-zod no-auth |  |
| 🟡 | `lib/server/agent/` | 23 | 6,256 | 65 | 7×TODO 1×URL no-auth |  |
| 🟢 | `lib/server/agent/tools/` | 9 | 1,854 | 80 | ✅ |  |
| 🟢 | `lib/server/agentic/` | 2 | 196 | 80 | no-auth |  |
| 🟢 | `lib/server/agents/` | 8 | 1,003 | 100 | ✅ |  |
| 🟢 | `lib/server/agents-md/` | 3 | 439 | 100 | ✅ |  |
| 🟢 | `lib/server/agents/regen/` | 4 | 835 | 80 | ✅ |  |
| 🟢 | `lib/server/agui/` | 4 | 485 | 100 | ✅ |  |
| 🟡 | `lib/server/ai/` | 164 | 32,073 | 65 | 18×TODO 44×URL |  |
| 🟢 | `lib/server/ai/__tests__/` | 4 | 615 | 70 | ✅ |  |
| 🟢 | `lib/server/ai/error-agent/` | 19 | 2,708 | 80 | ✅ |  |
| 🟡 | `lib/server/ai/ldr/` | 2 | 136 | 60 | no-zod no-auth |  |
| 🟢 | `lib/server/ai/subagents/` | 1 | 115 | 80 | ✅ |  |
| 🟢 | `lib/server/ai/tools/` | 2 | 174 | 80 | ✅ |  |
| 🟡 | `lib/server/analysis/` | 100 | 18,253 | 45 | 14×TODO 15×URL no-auth |  |
| 🟢 | `lib/server/analytics/` | 27 | 3,502 | 80 | 1×URL |  |
| 🟢 | `lib/server/api/` | 3 | 651 | 80 | no-auth |  |
| 🟢 | `lib/server/ast/` | 2 | 403 | 80 | ✅ |  |
| 🟡 | `lib/server/atlas/` | 146 | 39,786 | 65 | 6×TODO 14×URL |  |
| 🟢 | `lib/server/atlas/acquisition/` | 6 | 1,070 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/adapters/` | 3 | 396 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/admission/` | 6 | 969 | 80 | no-auth |  |
| 🟢 | `lib/server/atlas/agentic/` | 32 | 7,661 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/agentic-file-compiler/` | 76 | 5,738 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/ai/` | 3 | 761 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/analysis/` | 2 | 258 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/authorization/` | 9 | 1,856 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/autoresearch/` | 4 | 525 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/board/` | 22 | 3,447 | 75 | 1×TODO 2×URL no-auth |  |
| 🟢 | `lib/server/atlas/cache/` | 38 | 7,768 | 95 | 1×TODO |  |
| 🟢 | `lib/server/atlas/classification/` | 35 | 3,987 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/code-archaeology/` | 4 | 815 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/context/` | 51 | 7,122 | 80 | 9×URL |  |
| 🟢 | `lib/server/atlas/contracts/` | 147 | 18,478 | 95 | 2×TODO |  |
| 🟢 | `lib/server/atlas/daily/` | 4 | 295 | 80 | ✅ |  |
| 🟡 | `lib/server/atlas/docs/` | 43 | 7,337 | 60 | 2×URL no-auth |  |
| 🟡 | `lib/server/atlas/embedding/` | 31 | 3,380 | 60 | 4×URL |  |
| 🟢 | `lib/server/atlas/envelope/` | 2 | 514 | 80 | ✅ |  |
| 🟡 | `lib/server/atlas/evals/` | 12 | 1,780 | 60 | 4×URL |  |
| 🟢 | `lib/server/atlas/evidence/` | 4 | 550 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/execution/` | 47 | 9,205 | 80 | 2×URL |  |
| 🟢 | `lib/server/atlas/feature-labels/` | 2 | 314 | 80 | no-auth |  |
| 🟢 | `lib/server/atlas/features/` | 56 | 10,784 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/fsm/` | 9 | 2,687 | 80 | 2×URL |  |
| 🟢 | `lib/server/atlas/function-registry/` | 16 | 3,119 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/geometry/` | 2 | 223 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/gpu/` | 17 | 1,804 | 80 | ✅ |  |
| 🟡 | `lib/server/atlas/graph/` | 132 | 18,183 | 60 | 11×URL no-auth |  |
| 🟢 | `lib/server/atlas/graphrag/` | 3 | 336 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/hardware/` | 1 | 88 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/helpers/` | 3 | 207 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/identity/` | 81 | 9,589 | 100 | no-auth |  |
| 🟢 | `lib/server/atlas/indexing/` | 85 | 16,378 | 100 | no-auth |  |
| 🟢 | `lib/server/atlas/ingest/` | 4 | 764 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/integration/` | 36 | 6,247 | 100 | no-auth |  |
| 🟡 | `lib/server/atlas/kanban/` | 2 | 753 | 60 | 11×URL |  |
| 🟢 | `lib/server/atlas/kernel/` | 8 | 1,190 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/knowledge/` | 9 | 885 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/language/` | 23 | 4,463 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/lineage/` | 9 | 1,027 | 100 | no-auth |  |
| 🟢 | `lib/server/atlas/materializers/` | 2 | 274 | 80 | no-auth |  |
| 🟢 | `lib/server/atlas/merkle/` | 5 | 323 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/neural/` | 14 | 1,669 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/neural-routing/` | 21 | 2,452 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/oaklib/` | 2 | 278 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/ontology/` | 1 | 66 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/openspec-board/` | 27 | 4,930 | 80 | 1×URL no-auth |  |
| 🟢 | `lib/server/atlas/operations/` | 4 | 671 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/orchestration/` | 16 | 3,119 | 95 | 1×TODO |  |
| 🟢 | `lib/server/atlas/pipeline/` | 2 | 356 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/policy/` | 70 | 5,654 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/prefill/` | 22 | 3,280 | 80 | 11×URL |  |
| 🟢 | `lib/server/atlas/procedural/` | 3 | 371 | 80 | 2×URL |  |
| 🟢 | `lib/server/atlas/projections/` | 6 | 1,355 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/ranking/` | 18 | 2,939 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/recommendation/` | 7 | 1,123 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/recommendations/` | 18 | 2,446 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/rendering/` | 2 | 394 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/representation/` | 4 | 579 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/representations/` | 2 | 369 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/research/` | 9 | 716 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/residency/` | 17 | 2,224 | 100 | ✅ |  |
| 🟡 | `lib/server/atlas/retrieval/` | 150 | 25,402 | 60 | 29×URL no-auth |  |
| 🟢 | `lib/server/atlas/rlm/` | 8 | 618 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/routing/` | 3 | 894 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/runtime/` | 21 | 2,852 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/sampling/` | 2 | 77 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/scenes/` | 4 | 373 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/semantic/` | 4 | 990 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/spectral/` | 5 | 488 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/streaming/` | 1 | 48 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/summary/` | 7 | 808 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/supervisor/` | 2 | 621 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/taxonomy/` | 10 | 1,888 | 100 | no-auth |  |
| 🟢 | `lib/server/atlas/telemetry/` | 2 | 337 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/temporal/` | 13 | 2,302 | 100 | no-auth |  |
| 🟢 | `lib/server/atlas/tensors/` | 99 | 11,912 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/topology/` | 3 | 719 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/tournament/` | 5 | 1,207 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/training/` | 6 | 788 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/transport/` | 5 | 1,563 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/vector/` | 4 | 286 | 80 | ✅ |  |
| 🟢 | `lib/server/atlas/visualization/` | 1 | 80 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/workflow/` | 14 | 4,280 | 100 | ✅ |  |
| 🟢 | `lib/server/atlas/workspace/` | 23 | 3,537 | 100 | ✅ |  |
| 🟢 | `lib/server/audit/` | 3 | 1,233 | 80 | no-auth |  |
| 🟡 | `lib/server/auth/` | 8 | 906 | 60 | 3×URL |  |
| 🟡 | `lib/server/bifrost/` | 2 | 184 | 60 | 1×URL |  |
| 🟢 | `lib/server/cache/` | 54 | 12,997 | 80 | 9×URL |  |
| 🟢 | `lib/server/cartridge/` | 8 | 1,863 | 80 | ✅ |  |
| 🟡 | `lib/server/cases/` | 2 | 365 | 60 | no-zod |  |
| 🟢 | `lib/server/chat/` | 3 | 235 | 80 | no-auth |  |
| 🟢 | `lib/server/chrrom/` | 3 | 408 | 80 | ✅ |  |
| 🟢 | `lib/server/classifier/` | 9 | 593 | 80 | ✅ |  |
| 🟢 | `lib/server/clients/` | 1 | 26 | 80 | ✅ |  |
| 🟢 | `lib/server/codeintel/` | 1 | 498 | 80 | ✅ |  |
| 🟡 | `lib/server/comfyui/` | 1 | 238 | 60 | no-zod |  |
| 🟢 | `lib/server/concurrency/` | 5 | 1,101 | 100 | ✅ |  |
| 🟡 | `lib/server/config/` | 15 | 1,421 | 60 | 7×URL |  |
| 🟢 | `lib/server/connections/` | 1 | 342 | 80 | ✅ |  |
| 🟢 | `lib/server/couchdb/` | 3 | 534 | 80 | no-auth |  |
| 🟢 | `lib/server/courtroom/` | 4 | 665 | 100 | ✅ |  |
| 🟢 | `lib/server/data/` | 2 | 459 | 80 | ✅ |  |
| 🟢 | `lib/server/db/` | 92 | 16,977 | 75 | 1×TODO 5×URL no-auth |  |
| 🟢 | `lib/server/db/archived-schemas/` | 11 | 546 | 80 | ✅ |  |
| 🟢 | `lib/server/db/schema/` | 155 | 11,507 | 100 | ✅ |  |
| 🟢 | `lib/server/dispatch/` | 3 | 1,143 | 95 | 1×TODO |  |
| 🟡 | `lib/server/dispatcher/` | 11 | 2,209 | 40 | 1×URL no-zod |  |
| 🟢 | `lib/server/embedding/` | 49 | 6,721 | 80 | 42×URL |  |
| 🟢 | `lib/server/embeddings/` | 5 | 640 | 80 | ✅ |  |
| 🟢 | `lib/server/engagement/` | 1 | 440 | 80 | ✅ |  |
| 🟢 | `lib/server/engram/` | 1 | 198 | 100 | ✅ |  |
| 🟢 | `lib/server/enrichment/` | 1 | 226 | 80 | ✅ |  |
| 🟢 | `lib/server/env/` | 1 | 10 | 80 | ✅ |  |
| 🟡 | `lib/server/error-brain/` | 5 | 886 | 60 | 4×URL |  |
| 🟢 | `lib/server/error-brain/transport/` | 6 | 271 | 80 | ✅ |  |
| 🟡 | `lib/server/evaluation/` | 2 | 559 | 40 | 2×URL no-zod |  |
| 🟡 | `lib/server/evidence/` | 93 | 12,422 | 60 | 29×URL no-auth |  |
| 🟢 | `lib/server/evidence/services/` | 4 | 108 | 80 | ✅ |  |
| 🟢 | `lib/server/evidence/synthesis/` | 12 | 2,169 | 80 | 2×URL |  |
| 🟢 | `lib/server/evidence/video/` | 9 | 2,624 | 80 | ✅ |  |
| 🟢 | `lib/server/execution/` | 2 | 94 | 100 | ✅ |  |
| 🟢 | `lib/server/executor/` | 2 | 310 | 80 | ✅ |  |
| 🟡 | `lib/server/extraction/` | 3 | 336 | 60 | 3×URL |  |
| 🟡 | `lib/server/features/` | 8 | 1,012 | 60 | no-zod no-auth |  |
| 🟢 | `lib/server/features/ai/` | 1 | 84 | 70 | ✅ |  |
| 🟡 | `lib/server/features/cases/` | 10 | 4,696 | 60 | no-zod no-auth |  |
| 🟢 | `lib/server/features/codebase-intel/` | 1 | 5 | 70 | ✅ |  |
| 🟢 | `lib/server/features/evidence/` | 4 | 1,533 | 95 | 1×TODO no-auth |  |
| 🟢 | `lib/server/features/identity/` | 1 | 2 | 70 | ✅ |  |
| 🟢 | `lib/server/features/legal-corpus/` | 1 | 5 | 70 | ✅ |  |
| 🟢 | `lib/server/features/observability/` | 9 | 3,232 | 80 | no-auth |  |
| 🟡 | `lib/server/features/rag/` | 14 | 3,533 | 60 | no-zod no-auth |  |
| 🟢 | `lib/server/ff1/` | 2 | 270 | 80 | ✅ |  |
| 🟡 | `lib/server/ff1/agent/` | 2 | 537 | 60 | no-zod |  |
| 🟢 | `lib/server/ff1/audit/` | 1 | 236 | 80 | ✅ |  |
| 🟢 | `lib/server/ff1/cli/` | 2 | 401 | 70 | ✅ |  |
| 🟢 | `lib/server/ff1/graph/` | 1 | 153 | 80 | ✅ |  |
| 🟢 | `lib/server/ff1/storage/` | 1 | 250 | 80 | ✅ |  |
| 🟢 | `lib/server/files/` | 1 | 79 | 80 | no-auth |  |
| 🟢 | `lib/server/fixer/` | 1 | 329 | 80 | no-auth |  |
| 🟡 | `lib/server/generation/` | 7 | 1,403 | 55 | 1×TODO 1×URL no-auth |  |
| 🟢 | `lib/server/glyph/` | 2 | 170 | 80 | ✅ |  |
| 🟡 | `lib/server/gpu/` | 39 | 8,855 | 55 | 1×TODO 7×URL no-auth |  |
| 🟡 | `lib/server/graph/` | 83 | 17,506 | 65 | 3×TODO 10×URL |  |
| 🟢 | `lib/server/graph/__tests__/` | 1 | 78 | 70 | ✅ |  |
| 🟡 | `lib/server/grpc/` | 19 | 5,940 | 55 | 1×TODO 15×URL |  |
| 🟢 | `lib/server/grpc/generated/` | 14 | 293 | 80 | ✅ |  |
| 🟡 | `lib/server/health/` | 1 | 268 | 40 | 5×URL no-zod |  |
| 🟡 | `lib/server/helpers/` | 2 | 341 | 60 | 1×URL |  |
| 🟢 | `lib/server/hypergraph/` | 6 | 1,129 | 80 | no-auth |  |
| 🟡 | `lib/server/hyperrag/` | 5 | 881 | 60 | 2×URL |  |
| 🟢 | `lib/server/identity/` | 1 | 43 | 80 | ✅ |  |
| 🟢 | `lib/server/image/` | 1 | 97 | 80 | ✅ |  |
| 🟢 | `lib/server/indexer/` | 29 | 6,867 | 80 | no-auth |  |
| 🟢 | `lib/server/indexer/pipeline/` | 3 | 357 | 80 | ✅ |  |
| 🟢 | `lib/server/indexer/workers/` | 1 | 145 | 80 | ✅ |  |
| 🟢 | `lib/server/inference/` | 10 | 2,867 | 80 | no-auth |  |
| 🟡 | `lib/server/ingest/` | 13 | 2,893 | 55 | 1×TODO 3×URL |  |
| 🟢 | `lib/server/init/` | 1 | 105 | 80 | ✅ |  |
| 🟡 | `lib/server/integrations/` | 1 | 279 | 60 | 2×URL |  |
| 🟢 | `lib/server/investigation/` | 8 | 1,618 | 100 | ✅ |  |
| 🟢 | `lib/server/kag/` | 1 | 68 | 80 | ✅ |  |
| 🟢 | `lib/server/kb/` | 11 | 1,740 | 80 | no-auth |  |
| 🟢 | `lib/server/labels/` | 6 | 899 | 100 | ✅ |  |
| 🟢 | `lib/server/langextract/` | 4 | 779 | 80 | ✅ |  |
| 🟢 | `lib/server/langgraph/` | 3 | 309 | 80 | ✅ |  |
| 🟢 | `lib/server/langgraph/cache/` | 1 | 67 | 80 | ✅ |  |
| 🟢 | `lib/server/langgraph/dispatcher-nodes/` | 14 | 925 | 80 | ✅ |  |
| 🟡 | `lib/server/ldr/` | 7 | 1,486 | 40 | 12×URL no-zod |  |
| 🟢 | `lib/server/learning/` | 3 | 631 | 80 | ✅ |  |
| 🟢 | `lib/server/legal/` | 11 | 1,507 | 80 | no-auth |  |
| 🟢 | `lib/server/library/` | 7 | 1,132 | 80 | no-auth |  |
| 🟢 | `lib/server/library-registry/` | 3 | 173 | 80 | no-auth |  |
| 🟡 | `lib/server/llm/` | 15 | 2,372 | 40 | 13×URL no-zod no-auth |  |
| 🟢 | `lib/server/llm-synthesis/` | 1 | 126 | 80 | ✅ |  |
| 🟢 | `lib/server/llms/` | 1 | 53 | 80 | ✅ |  |
| 🟢 | `lib/server/mcp/` | 22 | 3,054 | 80 | no-auth |  |
| 🟢 | `lib/server/memory/` | 7 | 920 | 80 | no-auth |  |
| 🟢 | `lib/server/middleware/` | 4 | 693 | 100 | ✅ |  |
| 🟢 | `lib/server/minio/` | 2 | 314 | 80 | ✅ |  |
| 🟡 | `lib/server/ml/` | 26 | 6,105 | 55 | 1×TODO 1×URL no-auth |  |
| 🟡 | `lib/server/models/` | 2 | 328 | 60 | 4×URL |  |
| 🟡 | `lib/server/nlp/` | 7 | 2,071 | 60 | 7×URL |  |
| 🟡 | `lib/server/notifications/` | 1 | 212 | 60 | no-zod |  |
| 🟢 | `lib/server/observability/` | 29 | 4,198 | 75 | 1×TODO 14×URL no-auth |  |
| 🟢 | `lib/server/obsidian/` | 2 | 386 | 80 | ✅ |  |
| 🟡 | `lib/server/ocr/` | 3 | 556 | 60 | no-zod |  |
| 🟢 | `lib/server/okf/` | 1 | 509 | 100 | ✅ |  |
| 🟢 | `lib/server/ontology/` | 2 | 345 | 100 | ✅ |  |
| 🟢 | `lib/server/opencode/` | 4 | 512 | 80 | ✅ |  |
| 🟢 | `lib/server/optimize/` | 1 | 205 | 80 | ✅ |  |
| 🟢 | `lib/server/orchestrators/` | 1 | 39 | 80 | ✅ |  |
| 🟢 | `lib/server/packet/` | 2 | 379 | 75 | 2×TODO |  |
| 🟢 | `lib/server/packets/` | 2 | 115 | 100 | ✅ |  |
| 🟢 | `lib/server/parent-atlas/precall/` | 4 | 358 | 100 | ✅ |  |
| 🟢 | `lib/server/pdf/` | 3 | 389 | 80 | ✅ |  |
| 🟢 | `lib/server/pgai/` | 3 | 61 | 80 | ✅ |  |
| 🟢 | `lib/server/phase72/` | 3 | 185 | 80 | ✅ |  |
| 🟢 | `lib/server/phase78/` | 1 | 402 | 80 | ✅ |  |
| 🟢 | `lib/server/pipeline/` | 3 | 524 | 80 | ✅ |  |
| 🟢 | `lib/server/policy/` | 1 | 135 | 80 | ✅ |  |
| 🟡 | `lib/server/qdrant/` | 2 | 200 | 60 | no-zod |  |
| 🟡 | `lib/server/queue/` | 55 | 11,007 | 60 | 6×URL no-auth |  |
| 🟢 | `lib/server/rag/` | 7 | 542 | 80 | ✅ |  |
| 🟢 | `lib/server/rate-limit/` | 2 | 320 | 80 | ✅ |  |
| 🟡 | `lib/server/reconstruction/` | 40 | 4,296 | 60 | 5×URL no-auth |  |
| 🟢 | `lib/server/reconstruction/behaviour-training/` | 2 | 318 | 100 | ✅ |  |
| 🟢 | `lib/server/reconstruction/case-reasoning/` | 4 | 665 | 100 | ✅ |  |
| 🟢 | `lib/server/reconstruction/fixtures/` | 6 | 673 | 100 | ✅ |  |
| 🟢 | `lib/server/redis/` | 1 | 26 | 80 | ✅ |  |
| 🟢 | `lib/server/rendering/` | 2 | 158 | 80 | ✅ |  |
| 🟢 | `lib/server/reports/` | 1 | 113 | 80 | no-auth |  |
| 🟢 | `lib/server/representations/` | 2 | 742 | 80 | no-auth |  |
| 🟡 | `lib/server/research/` | 16 | 1,756 | 60 | 1×URL |  |
| 🟡 | `lib/server/retrieval/` | 321 | 69,769 | 45 | 15×TODO 68×URL no-auth |  |
| 🔴 | `lib/server/retrieval/__tests__/` | 23 | 3,948 | 30 | 8×URL no-zod |  |
| 🟢 | `lib/server/retrieval/adapters/` | 11 | 1,003 | 80 | ✅ |  |
| 🟢 | `lib/server/rg-atlas/` | 10 | 782 | 80 | 5×URL |  |
| 🟢 | `lib/server/rlm/` | 2 | 640 | 80 | ✅ |  |
| 🟡 | `lib/server/router/` | 11 | 2,127 | 45 | 25×TODO no-zod |  |
| 🟡 | `lib/server/routes/` | 1 | 85 | 50 | 2×URL |  |
| 🟢 | `lib/server/routing/` | 1 | 220 | 80 | ✅ |  |
| 🟢 | `lib/server/scene/` | 2 | 178 | 80 | ✅ |  |
| 🟢 | `lib/server/scene-markers/` | 9 | 1,234 | 80 | 2×URL |  |
| 🟢 | `lib/server/scoring/` | 1 | 54 | 80 | ✅ |  |
| 🟡 | `lib/server/search/` | 39 | 6,476 | 45 | 3×TODO 3×URL no-auth |  |
| 🟡 | `lib/server/security/` | 7 | 338 | 60 | 17×URL |  |
| 🟢 | `lib/server/semantic-contracts/` | 1 | 250 | 80 | ✅ |  |
| 🟢 | `lib/server/semantic-loop/` | 1 | 381 | 80 | ✅ |  |
| 🟢 | `lib/server/serialization/` | 4 | 725 | 80 | no-auth |  |
| 🟢 | `lib/server/services/` | 6 | 1,261 | 80 | ✅ |  |
| 🟡 | `lib/server/services/error-analysis/` | 17 | 4,816 | 60 | no-zod |  |
| 🟡 | `lib/server/services/knowledge-search/` | 15 | 5,619 | 40 | 1×URL no-zod |  |
| 🟢 | `lib/server/simulation/` | 2 | 478 | 80 | ✅ |  |
| 🟢 | `lib/server/splat/` | 4 | 233 | 80 | ✅ |  |
| 🟢 | `lib/server/startup/` | 1 | 115 | 80 | ✅ |  |
| 🟢 | `lib/server/storage/` | 7 | 527 | 100 | ✅ |  |
| 🟡 | `lib/server/streaming/` | 6 | 849 | 60 | no-zod |  |
| 🟡 | `lib/server/tasks/` | 6 | 1,700 | 55 | 1×TODO 1×URL no-auth |  |
| 🟢 | `lib/server/telemetry/` | 26 | 3,576 | 100 | no-auth |  |
| 🟢 | `lib/server/tensor/` | 2 | 471 | 80 | ✅ |  |
| 🟢 | `lib/server/token-map/` | 6 | 744 | 80 | no-auth |  |
| 🟢 | `lib/server/tools/` | 2 | 547 | 100 | ✅ |  |
| 🟡 | `lib/server/tools/handlers/` | 11 | 1,494 | 60 | 2×URL |  |
| 🟢 | `lib/server/topology/` | 17 | 3,637 | 80 | no-auth |  |
| 🟢 | `lib/server/trace/` | 1 | 344 | 80 | ✅ |  |
| 🟢 | `lib/server/training/` | 1 | 111 | 80 | ✅ |  |
| 🟢 | `lib/server/trpc/` | 4 | 445 | 100 | ✅ |  |
| 🟢 | `lib/server/trpc/procedures/` | 1 | 238 | 100 | ✅ |  |
| 🟢 | `lib/server/trpc/routers/` | 10 | 978 | 100 | ✅ |  |
| 🟢 | `lib/server/types/` | 14 | 1,647 | 80 | ✅ |  |
| 🟢 | `lib/server/unified/` | 1 | 287 | 80 | ✅ |  |
| 🟢 | `lib/server/unknown/` | 4 | 2,087 | 100 | ✅ |  |
| 🟢 | `lib/server/utils/` | 19 | 1,400 | 100 | ✅ |  |
| 🟢 | `lib/server/validation/` | 2 | 403 | 100 | ✅ |  |
| 🟡 | `lib/server/vector/` | 41 | 8,182 | 55 | 1×TODO 5×URL no-auth |  |
| 🟢 | `lib/server/web/` | 2 | 140 | 80 | ✅ |  |
| 🟡 | `lib/server/wiki/` | 9 | 2,164 | 60 | no-zod no-auth |  |
| 🟡 | `lib/server/workers/` | 17 | 3,827 | 60 | 2×URL no-auth |  |
| 🟢 | `lib/server/workflows/` | 6 | 1,333 | 80 | no-auth |  |
| 🟡 | `lib/services/` | 6 | 761 | 60 | no-zod |  |
| 🟢 | `lib/shared/` | 17 | 1,792 | 100 | ✅ |  |
| 🟢 | `lib/shared/schemas/` | 1 | 32 | 80 | ✅ |  |
| 🟢 | `lib/shared/types/` | 1 | 14 | 80 | ✅ |  |
| 🟡 | `lib/shims/` | 11 | 1,248 | 60 | 4×URL |  |
| 🟢 | `lib/snes/` | 2 | 197 | 80 | ✅ |  |
| 🟢 | `lib/spatial/` | 2 | 507 | 80 | ✅ |  |
| 🟢 | `lib/splat/` | 104 | 12,820 | 100 | ✅ |  |
| 🟢 | `lib/splat/scene-ontology/` | 4 | 862 | 80 | ✅ |  |
| 🟢 | `lib/state/` | 1 | 8 | 80 | ✅ |  |
| 🟡 | `lib/stores/` | 17 | 3,150 | 60 | no-zod |  |
| 🟢 | `lib/stores/dashboard/` | 3 | 661 | 80 | ✅ |  |
| 🟡 | `lib/stores/unified/` | 7 | 1,340 | 60 | no-zod |  |
| 🟢 | `lib/test-utils/` | 1 | 11 | 80 | ✅ |  |
| 🟢 | `lib/types/` | 59 | 7,540 | 80 | ✅ |  |
| 🟡 | `lib/utils/` | 57 | 8,270 | 45 | 16×TODO 14×URL no-zod |  |
| 🟡 | `lib/webgpu/` | 31 | 7,549 | 60 | no-zod |  |
| 🟢 | `lib/workers/` | 12 | 2,369 | 75 | 2×TODO |  |
| 🟡 | `mcp/` | 73 | 30,138 | 65 | 5×TODO 16×URL |  |
| 🟡 | `mcp/tools/` | 11 | 3,720 | 60 | 12×URL no-auth |  |
| 🟢 | `mcp/zod-to-json-schema-bridge/` | 1 | 88 | 90 | ✅ |  |
| 🟢 | `routes/` | 6 | 3,056 | 80 | no-zod |  |
| 🟡 | `routes/(admin)/error-brain/components/` | 3 | 634 | 50 | no-zod |  |
| 🟢 | `routes/(analysis)/` | 2 | 81 | 80 | ✅ |  |
| 🟢 | `routes/(analysis)@/` | 2 | 81 | 80 | ✅ |  |
| 🟢 | `routes/(analysis)@/audio-analysis/[evidenceId]/` | 2 | 838 | 80 | no-zod |  |
| 🟢 | `routes/(analysis)@/document-analysis/[evidenceId]/` | 2 | 801 | 80 | no-zod |  |
| 🟢 | `routes/(analysis)@/video-analysis/[evidenceId]/` | 2 | 1,000 | 80 | no-zod |  |
| 🟢 | `routes/(analysis)/audio-analysis/[evidenceId]/` | 2 | 929 | 80 | no-zod |  |
| 🟢 | `routes/(analysis)/document-analysis/[evidenceId]/` | 2 | 935 | 80 | no-zod |  |
| 🟢 | `routes/(analysis)/video-analysis/[evidenceId]/` | 4 | 1,343 | 80 | no-zod |  |
| 🟢 | `routes/(app)/` | 2 | 329 | 80 | ✅ |  |
| 🟡 | `routes/(app)/acp/` | 1 | 616 | 50 | no-zod |  |
| 🟢 | `routes/(app)/active-cases/` | 2 | 1,162 | 80 | no-zod |  |
| 🟢 | `routes/(app)/admin/` | 2 | 917 | 70 | ✅ |  |
| 🟢 | `routes/(app)/admin/ai-dashboard/` | 3 | 1,315 | 80 | no-zod |  |
| 🟡 | `routes/(app)/admin/all-routes/` | 4 | 2,765 | 60 | no-zod |  |
| 🟡 | `routes/(app)/admin/ast-topology/` | 3 | 844 | 60 | no-zod |  |
| 🟡 | `routes/(app)/admin/atlas/` | 6 | 3,138 | 60 | 1×URL no-zod |  |
| 🟡 | `routes/(app)/admin/batch-embeddings/` | 2 | 407 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/batch-summaries/` | 1 | 29 | 70 | ✅ |  |
| 🟢 | `routes/(app)/admin/cache/` | 4 | 1,172 | 80 | no-zod |  |
| 🟡 | `routes/(app)/admin/case-graph/` | 2 | 662 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/chat-memory/` | 2 | 832 | 80 | no-zod |  |
| 🟡 | `routes/(app)/admin/codebase-graph/` | 1 | 866 | 50 | no-zod |  |
| 🟢 | `routes/(app)/admin/codebase-index/` | 3 | 406 | 80 | ✅ |  |
| 🟡 | `routes/(app)/admin/codebase-viewer/` | 3 | 674 | 60 | no-zod |  |
| 🟡 | `routes/(app)/admin/component-analysis/` | 2 | 878 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/deep-research/` | 2 | 403 | 80 | ✅ |  |
| 🟡 | `routes/(app)/admin/dev-tools/` | 2 | 1,378 | 40 | 1×URL no-zod |  |
| 🟢 | `routes/(app)/admin/document-search/` | 2 | 337 | 100 | ✅ |  |
| 🟡 | `routes/(app)/admin/domain-calibration/` | 1 | 36 | 60 | 2×URL |  |
| 🟡 | `routes/(app)/admin/error-analysis/` | 2 | 260 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/error-brain/` | 4 | 818 | 80 | no-zod |  |
| 🟡 | `routes/(app)/admin/explorer/` | 2 | 800 | 50 | no-zod |  |
| 🟡 | `routes/(app)/admin/face-gallery/` | 2 | 975 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/feature-labels/` | 2 | 110 | 80 | ✅ |  |
| 🟢 | `routes/(app)/admin/gpu-demo/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/admin/gpu-evidence-graph/` | 3 | 642 | 80 | ✅ |  |
| 🟢 | `routes/(app)/admin/graphify-readiness/` | 2 | 627 | 80 | no-zod |  |
| 🟡 | `routes/(app)/admin/kag-notebook/` | 2 | 335 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/knowledge-base/` | 2 | 674 | 80 | no-zod |  |
| 🟢 | `routes/(app)/admin/knowledge-search/` | 2 | 609 | 80 | ✅ |  |
| 🟡 | `routes/(app)/admin/library/` | 2 | 884 | 40 | 6×URL no-zod |  |
| 🟢 | `routes/(app)/admin/memory-inspector/` | 2 | 335 | 80 | no-zod |  |
| 🟡 | `routes/(app)/admin/onnx-gpu-test/` | 2 | 566 | 55 | 1×TODO no-zod |  |
| 🟡 | `routes/(app)/admin/phase7-monitor/` | 1 | 213 | 50 | no-zod |  |
| 🟢 | `routes/(app)/admin/phase78/` | 1 | 7 | 80 | ✅ |  |
| 🟡 | `routes/(app)/admin/phase89/` | 2 | 1,726 | 60 | no-zod |  |
| 🟡 | `routes/(app)/admin/qlora-training/` | 2 | 375 | 60 | no-zod |  |
| 🟢 | `routes/(app)/admin/scene-studio/` | 2 | 375 | 80 | ✅ |  |
| 🟢 | `routes/(app)/admin/search-intelligence/` | 3 | 4,596 | 80 | no-zod |  |
| 🟢 | `routes/(app)/admin/telemetry/` | 1 | 6 | 70 | ✅ |  |
| 🟡 | `routes/(app)/admin/topology/` | 1 | 664 | 50 | no-zod |  |
| 🟢 | `routes/(app)/admin/unified-indexing-studio/` | 2 | 756 | 80 | no-zod |  |
| 🟢 | `routes/(app)/admin/workflows/` | 2 | 142 | 80 | no-zod |  |
| 🟢 | `routes/(app)/ai-dashboard/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/all-routes/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/analysis-center/` | 4 | 2,158 | 100 | ✅ |  |
| 🟡 | `routes/(app)/analytics/` | 3 | 2,432 | 60 | no-zod |  |
| 🟢 | `routes/(app)/cache-monitor/` | 1 | 146 | 70 | ✅ |  |
| 🟢 | `routes/(app)/cases/` | 6 | 2,456 | 80 | 3×URL |  |
| 🟢 | `routes/(app)/cases/[id]/` | 6 | 3,060 | 80 | no-zod |  |
| 🟢 | `routes/(app)/cases/new/` | 3 | 1,051 | 100 | ✅ |  |
| 🟢 | `routes/(app)/chat/` | 2 | 315 | 80 | ✅ |  |
| 🟢 | `routes/(app)/chat/[id]/` | 2 | 571 | 80 | no-zod |  |
| 🟡 | `routes/(app)/citations/` | 3 | 1,679 | 60 | no-zod |  |
| 🟡 | `routes/(app)/citations/[...label]/` | 2 | 91 | 60 | no-zod |  |
| 🟢 | `routes/(app)/citations/law/` | 2 | 422 | 80 | ✅ |  |
| 🟢 | `routes/(app)/code-intel/` | 2 | 327 | 80 | no-zod |  |
| 🟢 | `routes/(app)/code-intel/audit/` | 2 | 88 | 80 | no-zod |  |
| 🟢 | `routes/(app)/code-intel/clusters/` | 2 | 91 | 80 | no-zod |  |
| 🟢 | `routes/(app)/code-intel/memory/` | 2 | 234 | 80 | no-zod |  |
| 🟡 | `routes/(app)/code-intel/research/` | 1 | 229 | 50 | no-zod |  |
| 🟢 | `routes/(app)/code-intel/retrieval/` | 2 | 386 | 80 | no-zod |  |
| 🟡 | `routes/(app)/code-intel/subagents/` | 1 | 344 | 50 | no-zod |  |
| 🟢 | `routes/(app)/code-intel/topology/` | 2 | 1,070 | 80 | no-zod |  |
| 🟢 | `routes/(app)/code-intel/wiki/` | 2 | 79 | 80 | no-zod |  |
| 🟡 | `routes/(app)/codebase-graph/` | 3 | 584 | 50 | no-zod |  |
| 🟡 | `routes/(app)/codebase-graph/fast-ast/` | 2 | 412 | 60 | no-zod |  |
| 🟢 | `routes/(app)/codebase-index/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/codebase-wiki/` | 1 | 25 | 70 | ✅ |  |
| 🟢 | `routes/(app)/command-center/` | 3 | 1,320 | 80 | ✅ |  |
| 🟡 | `routes/(app)/command-center/codebase/` | 1 | 662 | 50 | no-zod |  |
| 🟢 | `routes/(app)/command-center/retrieval/` | 2 | 160 | 80 | ✅ |  |
| 🔴 | `routes/(app)/couchdb-analytics/` | 5 | 1,838 | 30 | 1×URL no-zod |  |
| 🟢 | `routes/(app)/dashboard/` | 2 | 2,080 | 80 | no-zod |  |
| 🟢 | `routes/(app)/deep-research/` | 2 | 480 | 100 | ✅ |  |
| 🟢 | `routes/(app)/demos/` | 3 | 1,238 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/ace-pipeline/` | 2 | 129 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/agent-chat/` | 2 | 14 | 80 | ✅ |  |
| 🟡 | `routes/(app)/demos/agentic-errors/` | 3 | 489 | 50 | no-zod |  |
| 🟢 | `routes/(app)/demos/ai-assistant/` | 2 | 16 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/ai-chat-test/` | 2 | 22 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/ai-file-upload/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/ask-ai/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/bento-dashboard/` | 1 | 324 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/bits-ui/` | 2 | 8 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/cache/` | 2 | 8 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/case-form/` | 2 | 34 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/case-prediction/` | 1 | 184 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/case-scoring/` | 2 | 70 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/celestial-icons/` | 2 | 528 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/chat-messages/` | 2 | 33 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/chunks-ui/` | 1 | 225 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/citation-tools/` | 2 | 40 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/client-ai-chat/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/client-inference/` | 2 | 78 | 80 | ✅ |  |
| 🟡 | `routes/(app)/demos/codebase-graph/` | 1 | 268 | 50 | no-zod |  |
| 🟢 | `routes/(app)/demos/collab-canvas/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/context-menu/` | 2 | 49 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/contextual-chat/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/courtroom-n64/` | 1 | 48 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/courtroom-palette-chat/` | 1 | 378 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/courtroom-sim/` | 3 | 1,234 | 80 | no-zod |  |
| 🟡 | `routes/(app)/demos/courtroom-studio/` | 1 | 448 | 50 | no-zod |  |
| 🟢 | `routes/(app)/demos/courtroom-timeline/` | 1 | 37 | 70 | ✅ |  |
| 🟡 | `routes/(app)/demos/crime-reconstruction/` | 2 | 1,126 | 40 | 1×URL no-zod |  |
| 🟢 | `routes/(app)/demos/curfew-beach-scene/` | 2 | 344 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/depth-relief/` | 1 | 125 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/detective-command/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/detective-mode/` | 1 | 34 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/dialog-wrapper/` | 2 | 36 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/document-summarizer/` | 1 | 12 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/embedding-stream/` | 2 | 21 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/enhanced-upload/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/evidence-canvas/` | 2 | 844 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/evidence-dashboard/` | 2 | 41 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/evidence-form/` | 2 | 16 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/gemma4-mtp/` | 2 | 309 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/gpu-cache/` | 2 | 10 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/gpu-pipeline/` | 2 | 357 | 80 | no-zod |  |
| 🟢 | `routes/(app)/demos/hover-card/` | 2 | 46 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/icons/` | 1 | 6 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/indexed-palette-check/` | 1 | 212 | 70 | ✅ |  |
| 🟡 | `routes/(app)/demos/investigate/` | 1 | 675 | 45 | 1×TODO no-zod |  |
| 🟢 | `routes/(app)/demos/keyboard-shortcuts/` | 2 | 259 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/knowledge-graph/` | 1 | 48 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/legal-layout/` | 2 | 24 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/legal-spellbook/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/memory-palace/` | 2 | 500 | 80 | no-zod |  |
| 🟢 | `routes/(app)/demos/modals/` | 2 | 302 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/modular-upload/` | 2 | 43 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/morrow-bay-case-scene-e2e-01b/` | 2 | 391 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/n64-shader/` | 1 | 452 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/nes-bits-ui/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/nes-elements/` | 1 | 6 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/nes-graph/` | 2 | 327 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/nes-routes/` | 2 | 474 | 70 | ✅ |  |
| 🟡 | `routes/(app)/demos/nes-strategy-guide/` | 5 | 437 | 40 | 1×URL no-zod |  |
| 🟢 | `routes/(app)/demos/nes-toast/` | 2 | 62 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/nier-showcase/` | 2 | 463 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/notifications/` | 2 | 61 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/page-layouts/` | 1 | 765 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/particles/` | 1 | 367 | 70 | ✅ |  |
| 🟡 | `routes/(app)/demos/phantom-code-lab/` | 2 | 168 | 60 | no-zod |  |
| 🟢 | `routes/(app)/demos/prosecutor-dashboard/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/rag-documents/` | 1 | 12 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/retro-framebuffer/` | 1 | 93 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/retro-recommendations/` | 1 | 26 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/rich-text-editor/` | 2 | 35 | 80 | ✅ |  |
| 🟡 | `routes/(app)/demos/scene-intent-2d/` | 4 | 1,010 | 60 | no-zod |  |
| 🟢 | `routes/(app)/demos/search-comparison/` | 1 | 730 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/search-tools/` | 2 | 39 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/smart-positioning/` | 1 | 352 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/source-drawer/` | 2 | 37 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/spotlight/` | 1 | 242 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/spz-renderer/` | 1 | 2,112 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/stats-panel/` | 2 | 25 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/streaming/` | 2 | 48 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/svelte5-components/` | 2 | 202 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/svelte5-primitives/` | 2 | 123 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/synthesis-chat/` | 3 | 56 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/theory-board/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/toc-reader/` | 2 | 30 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/ui-components/` | 2 | 738 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/unified-dashboard/` | 1 | 1,303 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/vector-search/` | 1 | 14 | 70 | ✅ |  |
| 🟢 | `routes/(app)/demos/webgpu-memory-palace/` | 2 | 548 | 80 | ✅ |  |
| 🟡 | `routes/(app)/demos/webgpu-showcase/` | 2 | 881 | 55 | 1×TODO no-zod |  |
| 🟢 | `routes/(app)/demos/yorha/` | 2 | 71 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/yorha-assistant/` | 2 | 14 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/yorha-icons/` | 2 | 468 | 80 | ✅ |  |
| 🟢 | `routes/(app)/demos/yorha-terminal/` | 2 | 29 | 80 | ✅ |  |
| 🟢 | `routes/(app)/error-brain/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/evidence/` | 8 | 1,204 | 80 | 3×URL |  |
| 🟢 | `routes/(app)/evidence-board/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/evidence-library/` | 2 | 279 | 80 | no-zod |  |
| 🟢 | `routes/(app)/evidence/analyze/` | 2 | 685 | 80 | no-zod |  |
| 🟢 | `routes/(app)/evidence/hash/` | 2 | 643 | 80 | ✅ |  |
| 🟢 | `routes/(app)/evidence/manage/` | 2 | 197 | 80 | no-zod |  |
| 🟢 | `routes/(app)/evidence/realtime/` | 3 | 649 | 80 | ✅ |  |
| 🟢 | `routes/(app)/evidence/upload/` | 2 | 926 | 80 | no-zod |  |
| 🟢 | `routes/(app)/evidenceboard/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/fictional-cases/` | 2 | 602 | 80 | no-zod |  |
| 🟢 | `routes/(app)/fictional-cases/[id]/` | 2 | 411 | 80 | no-zod |  |
| 🟡 | `routes/(app)/global-search/` | 2 | 2,583 | 60 | no-zod |  |
| 🟢 | `routes/(app)/gpu-evidence-graph/` | 1 | 7 | 80 | ✅ |  |
| 🟡 | `routes/(app)/indexing/` | 1 | 966 | 50 | no-zod |  |
| 🟢 | `routes/(app)/knowledge/` | 1 | 555 | 70 | ✅ |  |
| 🟡 | `routes/(app)/legal-corpus/` | 4 | 1,275 | 60 | no-zod |  |
| 🟢 | `routes/(app)/legal-corpus-premium/` | 1 | 1,156 | 70 | ✅ |  |
| 🟡 | `routes/(app)/legal-corpus/[id]/` | 3 | 2,166 | 60 | no-zod no-auth |  |
| 🟢 | `routes/(app)/library/` | 3 | 600 | 80 | ✅ |  |
| 🟢 | `routes/(app)/library/[documentId]/` | 2 | 436 | 80 | no-auth |  |
| 🟡 | `routes/(app)/library/corpus/` | 2 | 808 | 60 | no-zod no-auth |  |
| 🟡 | `routes/(app)/library/glossary/` | 2 | 796 | 60 | no-zod no-auth |  |
| 🟡 | `routes/(app)/persons-of-interest/` | 3 | 1,971 | 60 | no-zod no-auth |  |
| 🟡 | `routes/(app)/persons-of-interest/[id]/` | 3 | 1,025 | 60 | no-zod no-auth |  |
| 🟢 | `routes/(app)/persons-of-interest/create/` | 2 | 132 | 100 | ✅ |  |
| 🟢 | `routes/(app)/rag-search/` | 2 | 376 | 80 | ✅ |  |
| 🟢 | `routes/(app)/recommendations/` | 2 | 1,225 | 80 | no-zod |  |
| 🟡 | `routes/(app)/reports/` | 1 | 473 | 50 | no-zod |  |
| 🟢 | `routes/(app)/reports/[id]/` | 3 | 325 | 80 | no-zod |  |
| 🟡 | `routes/(app)/reports/new/` | 1 | 936 | 50 | no-zod |  |
| 🟢 | `routes/(app)/simulation/` | 2 | 1,308 | 80 | no-zod |  |
| 🟡 | `routes/(app)/studio/` | 1 | 259 | 50 | no-zod |  |
| 🔴 | `routes/(app)/system-configuration/` | 1 | 962 | 30 | 1×URL no-zod |  |
| 🟢 | `routes/(app)/terminal/` | 3 | 1,128 | 80 | ✅ |  |
| 🟢 | `routes/(app)/webgpu-similarity/` | 1 | 12 | 70 | ✅ |  |
| 🟢 | `routes/(app)/yorha/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/yorha-command-center/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(app)/yorha-home/` | 1 | 7 | 80 | ✅ |  |
| 🟢 | `routes/(dev)/cache-demo/` | 1 | 261 | 70 | ✅ |  |
| 🟢 | `routes/(dev)/demo/bits-ui/` | 2 | 303 | 80 | ✅ |  |
| 🟢 | `routes/(dev)/demo/streaming/` | 1 | 280 | 70 | ✅ |  |
| 🟢 | `routes/(dev)/e2e/scene-video-events/` | 2 | 53 | 80 | ✅ |  |
| 🟢 | `routes/(dev)/e2e/video-viewer/` | 3 | 35 | 80 | ✅ |  |
| 🟢 | `routes/(dev)/intent-chat/` | 1 | 146 | 70 | ✅ |  |
| 🟢 | `routes/(dev)/odin/` | 2 | 323 | 80 | no-zod |  |
| 🟢 | `routes/(dev)/rune-reactivity/` | 1 | 227 | 70 | ✅ |  |
| 🟢 | `routes/(dev)/test-source-validation/` | 1 | 381 | 70 | ✅ |  |
| 🟢 | `routes/(dev)/tts-demo/` | 2 | 86 | 80 | ✅ |  |
| 🟢 | `routes/(dev)/voice-chat-demo/` | 2 | 330 | 80 | ✅ |  |
| 🟢 | `routes/admin/observability/` | 2 | 1,290 | 80 | no-zod |  |
| 🟢 | `routes/admin/parents-atlas/` | 2 | 1,415 | 80 | no-zod |  |
| 🟡 | `routes/api/` | 1 | 82 | 50 | 1×URL |  |
| 🟢 | `routes/api/ace/agent/` | 1 | 33 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/ask/` | 2 | 114 | 80 | 1×URL |  |
| 🟢 | `routes/api/ace/context/` | 1 | 148 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/error-kag/` | 1 | 39 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/health/` | 2 | 254 | 80 | no-zod |  |
| 🟢 | `routes/api/ace/ingest/` | 1 | 967 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/packet/` | 1 | 149 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/packets/` | 2 | 416 | 80 | 1×URL |  |
| 🟢 | `routes/api/ace/policy-orchestrator/` | 1 | 164 | 95 | 1×TODO |  |
| 🟢 | `routes/api/ace/rank/` | 1 | 133 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/recommendations/` | 1 | 115 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/route/` | 2 | 176 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/stage-5-policy/` | 1 | 88 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/status/` | 1 | 81 | 100 | ✅ |  |
| 🟢 | `routes/api/ace/stream/` | 2 | 315 | 80 | ✅ |  |
| 🟢 | `routes/api/ace/summarize/` | 2 | 309 | 80 | 3×URL |  |
| 🟢 | `routes/api/acp/execute/` | 2 | 343 | 80 | 2×URL |  |
| 🟢 | `routes/api/acp/kv-cache-stats/` | 1 | 47 | 80 | ✅ |  |
| 🟢 | `routes/api/acp/rpc/` | 1 | 157 | 80 | 2×URL |  |
| 🟡 | `routes/api/acp/service-ports/` | 1 | 128 | 60 | 1×URL |  |
| 🟢 | `routes/api/acp/tools/` | 1 | 131 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/ace-metrics/` | 1 | 37 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/ai-chat/` | 2 | 362 | 80 | 1×URL |  |
| 🟢 | `routes/api/admin/audit/` | 1 | 116 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/cache-stats/` | 1 | 134 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/chat/` | 2 | 279 | 80 | 1×URL |  |
| 🟢 | `routes/api/admin/diagnose/` | 1 | 29 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/domain-calibration-reviews/` | 1 | 110 | 80 | 2×URL |  |
| 🟢 | `routes/api/admin/gpu-lease/` | 2 | 163 | 80 | 1×URL |  |
| 🟢 | `routes/api/admin/inference-lane/` | 2 | 130 | 80 | no-zod |  |
| 🟢 | `routes/api/admin/inference-stats/` | 1 | 88 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/jobs/` | 1 | 34 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/knowledge/` | 1 | 127 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/legal-strategy/` | 1 | 29 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/observability/` | 1 | 106 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/phase7-metrics/` | 1 | 100 | 80 | no-zod |  |
| 🟢 | `routes/api/admin/qlora/` | 1 | 112 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/raptor-atlas/` | 1 | 37 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/recommendations/` | 1 | 33 | 80 | ✅ |  |
| 🟢 | `routes/api/admin/repair/` | 1 | 34 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/routes/` | 1 | 243 | 80 | no-zod |  |
| 🟢 | `routes/api/admin/seed-knowledge/` | 1 | 317 | 100 | ✅ |  |
| 🟢 | `routes/api/admin/weights/` | 1 | 132 | 100 | ✅ |  |
| 🟡 | `routes/api/agent/` | 4 | 398 | 50 | 10×URL |  |
| 🟢 | `routes/api/agent-work-receipts/` | 1 | 26 | 80 | ✅ |  |
| 🟢 | `routes/api/agent/execute/` | 1 | 510 | 100 | ✅ |  |
| 🟢 | `routes/api/agent/investigate/` | 1 | 455 | 85 | 3×TODO |  |
| 🟢 | `routes/api/agent/route/` | 1 | 189 | 100 | ✅ |  |
| 🟢 | `routes/api/agent/rpc/` | 1 | 231 | 100 | ✅ |  |
| 🟡 | `routes/api/agentic-events/` | 2 | 80 | 50 | 1×URL |  |
| 🟢 | `routes/api/agents/chat/` | 2 | 408 | 80 | 1×URL |  |
| 🟢 | `routes/api/ai/agent/` | 3 | 1,164 | 80 | 2×URL |  |
| 🟢 | `routes/api/ai/analyze-evidence/` | 1 | 107 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/ask/` | 1 | 61 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/bifrost/` | 1 | 87 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/case-prediction/` | 1 | 71 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/case-scoring/` | 1 | 63 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/chat/` | 2 | 108 | 80 | 1×URL |  |
| 🟢 | `routes/api/ai/chat-direct/` | 1 | 106 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/context/` | 1 | 112 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/contextual-chat/` | 1 | 120 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/cross-exam/` | 1 | 116 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/emotion/` | 2 | 213 | 80 | 3×URL |  |
| 🟢 | `routes/api/ai/error-agent/` | 2 | 341 | 80 | 3×URL |  |
| 🟢 | `routes/api/ai/feedback/` | 1 | 62 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/generate-image/` | 1 | 81 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/hermes-run/` | 2 | 205 | 80 | 1×URL |  |
| 🟢 | `routes/api/ai/intent-dispatch/` | 1 | 107 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/judge/` | 1 | 207 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/legal-research/` | 1 | 62 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/memo-skeleton/` | 1 | 103 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/models/` | 1 | 58 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/personas/` | 1 | 23 | 80 | ✅ |  |
| 🟢 | `routes/api/ai/policy/` | 1 | 116 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/route-intent/` | 1 | 110 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/scenario/` | 1 | 50 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/screen-analysis/` | 2 | 614 | 80 | 5×URL |  |
| 🟢 | `routes/api/ai/stats/` | 1 | 106 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/status/` | 1 | 53 | 80 | no-zod |  |
| 🟢 | `routes/api/ai/suggestions/` | 1 | 63 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/summarize/` | 1 | 54 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/tensorrt/` | 1 | 92 | 100 | ✅ |  |
| 🟢 | `routes/api/ai/vector-search/` | 1 | 36 | 100 | ✅ |  |
| 🟢 | `routes/api/analysis/page-context/` | 1 | 240 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/codebase-research/` | 1 | 84 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/context-timeline/` | 1 | 157 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/deep-research/` | 1 | 226 | 80 | 1×URL |  |
| 🟢 | `routes/api/analytics/events/` | 1 | 135 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/feedback/` | 2 | 154 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/file-activity/` | 1 | 64 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/focus/` | 1 | 54 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/generate-todos/` | 1 | 382 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/health/` | 1 | 100 | 80 | no-zod |  |
| 🟢 | `routes/api/analytics/knowledge-triples/` | 1 | 55 | 80 | ✅ |  |
| 🟢 | `routes/api/analytics/mapreduce-matrix/` | 1 | 158 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/mirror-health/` | 1 | 91 | 80 | ✅ |  |
| 🟢 | `routes/api/analytics/panel-activity/` | 1 | 63 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/patterns/` | 1 | 33 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/prompt-leaderboard/` | 1 | 88 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/qlora-dataset/` | 2 | 667 | 80 | 2×URL |  |
| 🟢 | `routes/api/analytics/research-graph/` | 1 | 166 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/research-index/` | 1 | 69 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/research-summaries/` | 1 | 240 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/research-topics/` | 2 | 365 | 80 | 3×URL |  |
| 🟢 | `routes/api/analytics/response-feedback/` | 2 | 186 | 80 | 3×URL |  |
| 🟢 | `routes/api/analytics/rl-signal/` | 1 | 87 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/search/` | 1 | 61 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/search-patterns/` | 1 | 270 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/similar-queries/` | 1 | 73 | 80 | ✅ |  |
| 🟢 | `routes/api/analytics/summary/` | 1 | 30 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/token-usage/` | 1 | 46 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/unified-research/` | 1 | 103 | 100 | ✅ |  |
| 🟢 | `routes/api/analytics/web-research/` | 1 | 332 | 100 | ✅ |  |
| 🟢 | `routes/api/analyze-file/` | 1 | 296 | 95 | 2×TODO |  |
| 🟢 | `routes/api/analyze-tag/` | 1 | 187 | 100 | ✅ |  |
| 🟢 | `routes/api/atlas/audit/` | 1 | 38 | 80 | ✅ |  |
| 🟢 | `routes/api/atlas/cards/` | 1 | 161 | 80 | ✅ |  |
| 🟢 | `routes/api/atlas/cluster-cards/` | 1 | 301 | 80 | ✅ |  |
| 🟢 | `routes/api/atlas/concept-tagging/` | 2 | 138 | 80 | 2×URL |  |
| 🟢 | `routes/api/atlas/feature-labels/` | 1 | 95 | 100 | ✅ |  |
| 🟢 | `routes/api/atlas/file-understanding/` | 2 | 346 | 80 | 2×URL |  |
| 🟢 | `routes/api/atlas/hyperrag-packet-rpc/` | 2 | 192 | 80 | 4×URL |  |
| 🟢 | `routes/api/atlas/index-doc/` | 1 | 362 | 80 | 2×URL |  |
| 🟢 | `routes/api/atlas/mastra-agent/` | 1 | 159 | 100 | ✅ |  |
| 🟢 | `routes/api/atlas/nes-chrom/` | 1 | 307 | 80 | ✅ |  |
| 🟢 | `routes/api/atlas/runtime-retrieve/` | 1 | 66 | 100 | ✅ |  |
| 🟢 | `routes/api/atlas/schema-dependents/` | 2 | 169 | 80 | 5×URL |  |
| 🟢 | `routes/api/atlas/search/` | 3 | 1,102 | 80 | 5×URL |  |
| 🟢 | `routes/api/atlas/summary/` | 1 | 67 | 100 | ✅ |  |
| 🟢 | `routes/api/atlas/token-cache-instructions/` | 2 | 192 | 80 | 3×URL |  |
| 🟢 | `routes/api/audio/search/` | 1 | 215 | 80 | no-zod |  |
| 🟢 | `routes/api/audio/upload/` | 1 | 123 | 100 | ✅ |  |
| 🟢 | `routes/api/audit/gpu/` | 1 | 110 | 100 | ✅ |  |
| 🟢 | `routes/api/audit/planner/` | 1 | 90 | 100 | ✅ |  |
| 🟢 | `routes/api/auth/debug/` | 1 | 23 | 80 | ✅ |  |
| 🟢 | `routes/api/auth/demo-login/` | 2 | 206 | 80 | 4×URL no-auth |  |
| 🟢 | `routes/api/auth/health/` | 1 | 117 | 80 | ✅ |  |
| 🟢 | `routes/api/auth/login/` | 1 | 75 | 100 | ✅ |  |
| 🟢 | `routes/api/auth/logout/` | 1 | 65 | 80 | ✅ |  |
| 🟢 | `routes/api/auth/me/` | 1 | 19 | 80 | ✅ |  |
| 🟢 | `routes/api/auth/profile/` | 1 | 65 | 100 | ✅ |  |
| 🟢 | `routes/api/auth/register/` | 1 | 90 | 100 | ✅ |  |
| 🟢 | `routes/api/auth/reset-password/` | 1 | 69 | 100 | no-auth |  |
| 🟢 | `routes/api/auth/session/` | 1 | 61 | 80 | ✅ |  |
| 🟢 | `routes/api/batch-summary/` | 1 | 27 | 70 | ✅ |  |
| 🟢 | `routes/api/batch-summary/hints/` | 1 | 73 | 95 | 2×TODO |  |
| 🟢 | `routes/api/batch-summary/jobs/` | 1 | 29 | 80 | ✅ |  |
| 🟡 | `routes/api/browser-context/snapshot/` | 2 | 178 | 60 | 1×URL |  |
| 🟢 | `routes/api/cache/` | 1 | 198 | 100 | ✅ |  |
| 🟢 | `routes/api/cache/bitfrost-effectiveness/` | 2 | 295 | 80 | 2×URL |  |
| 🟢 | `routes/api/cache/invalidate/` | 1 | 115 | 100 | ✅ |  |
| 🟢 | `routes/api/cache/metrics/` | 1 | 92 | 80 | ✅ |  |
| 🟢 | `routes/api/cache/nintendo/` | 1 | 50 | 80 | ✅ |  |
| 🟢 | `routes/api/cache/recent-queries/` | 1 | 72 | 100 | ✅ |  |
| 🟢 | `routes/api/cache/rpc/` | 1 | 187 | 100 | ✅ |  |
| 🟢 | `routes/api/cache/set/` | 1 | 37 | 100 | ✅ |  |
| 🟢 | `routes/api/cache/som/` | 1 | 149 | 100 | ✅ |  |
| 🟢 | `routes/api/cache/stats/` | 1 | 252 | 80 | ✅ |  |
| 🟢 | `routes/api/cache/warm-up/` | 1 | 126 | 100 | ✅ |  |
| 🟢 | `routes/api/canon/` | 1 | 107 | 100 | ✅ |  |
| 🟢 | `routes/api/canon/ingest/` | 1 | 213 | 100 | ✅ |  |
| 🟢 | `routes/api/canon/search/` | 1 | 202 | 100 | ✅ |  |
| 🟢 | `routes/api/cartridge/export/` | 1 | 201 | 100 | ✅ |  |
| 🟢 | `routes/api/cartridge/invalidate/` | 1 | 42 | 100 | ✅ |  |
| 🟢 | `routes/api/cartridge/search/` | 1 | 116 | 100 | ✅ |  |
| 🟢 | `routes/api/cartridge/stats/` | 1 | 57 | 80 | ✅ |  |
| 🟢 | `routes/api/cartridge/tile-atlas/` | 1 | 198 | 100 | ✅ |  |
| 🟢 | `routes/api/cartridge/timeline/` | 2 | 90 | 80 | 3×URL |  |
| 🟡 | `routes/api/cartridge/upsert-receipt/` | 2 | 69 | 60 | 1×URL |  |
| 🟢 | `routes/api/case-theory/` | 1 | 171 | 100 | ✅ |  |
| 🟢 | `routes/api/cases/` | 1 | 286 | 100 | ✅ |  |
| 🟢 | `routes/api/cases/__tests__/` | 1 | 230 | 90 | ✅ |  |
| 🟢 | `routes/api/cases/[id]/` | 1 | 182 | 100 | ✅ |  |
| 🟢 | `routes/api/cases/analytics/` | 1 | 256 | 100 | ✅ |  |
| 🟢 | `routes/api/cases/cluster/` | 1 | 365 | 100 | ✅ |  |
| 🟢 | `routes/api/charges/add/` | 1 | 46 | 100 | ✅ |  |
| 🟢 | `routes/api/chat/` | 1 | 199 | 80 | 1×URL |  |
| 🟢 | `routes/api/chat/migrate/` | 1 | 114 | 100 | ✅ |  |
| 🟢 | `routes/api/chat/replay/` | 1 | 55 | 100 | ✅ |  |
| 🟢 | `routes/api/chat/stream/` | 1 | 190 | 100 | ✅ |  |
| 🟢 | `routes/api/chrrom/events/` | 1 | 59 | 100 | ✅ |  |
| 🟢 | `routes/api/chrrom/precompute/` | 1 | 39 | 100 | ✅ |  |
| 🟢 | `routes/api/chrrom/push/` | 1 | 73 | 100 | ✅ |  |
| 🟢 | `routes/api/citations/` | 1 | 276 | 100 | ✅ |  |
| 🟢 | `routes/api/citations/annotations/` | 1 | 265 | 100 | ✅ |  |
| 🟢 | `routes/api/citations/collections/` | 1 | 96 | 100 | ✅ |  |
| 🟢 | `routes/api/citations/saved/` | 1 | 213 | 100 | ✅ |  |
| 🟢 | `routes/api/citations/search/` | 1 | 78 | 100 | ✅ |  |
| 🟢 | `routes/api/cline/chat/` | 1 | 174 | 80 | 2×URL |  |
| 🟢 | `routes/api/clusters/cards/` | 1 | 183 | 100 | ✅ |  |
| 🟢 | `routes/api/code-intel/claude-plan/` | 1 | 24 | 100 | ✅ |  |
| 🟢 | `routes/api/code-intel/clusters/` | 1 | 16 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/health/` | 1 | 15 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/latest-index/` | 1 | 9 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/memory-gain/` | 1 | 10 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/research-memory/` | 1 | 10 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/retrieval-runs/` | 1 | 10 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/search/` | 1 | 39 | 100 | ✅ |  |
| 🟢 | `routes/api/code-intel/topology/` | 1 | 10 | 80 | ✅ |  |
| 🟢 | `routes/api/code-intel/wiki-status/` | 1 | 67 | 80 | ✅ |  |
| 🟢 | `routes/api/codebase-graph/agents-freshness/` | 1 | 117 | 80 | ✅ |  |
| 🟢 | `routes/api/codebase-graph/json/` | 1 | 200 | 75 | 1×TODO |  |
| 🟢 | `routes/api/codebase-index/` | 1 | 209 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/agents-write/` | 2 | 343 | 75 | 1×TODO 2×URL |  |
| 🟢 | `routes/api/codebase-index/analyze/` | 2 | 426 | 80 | 3×URL |  |
| 🟢 | `routes/api/codebase-index/batch-gpu/` | 1 | 365 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/centroids/` | 1 | 63 | 80 | 1×URL |  |
| 🟢 | `routes/api/codebase-index/claude-assist/` | 1 | 582 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/cluster-assign/` | 1 | 160 | 80 | no-zod |  |
| 🟢 | `routes/api/codebase-index/cluster-detect/` | 1 | 124 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/cluster-summary/` | 1 | 126 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/clusters/` | 1 | 82 | 100 | ✅ |  |
| 🟡 | `routes/api/codebase-index/couchdb-pagerank/` | 1 | 208 | 60 | 1×URL |  |
| 🟢 | `routes/api/codebase-index/deep-research/` | 2 | 390 | 80 | 4×URL |  |
| 🟢 | `routes/api/codebase-index/directory-summaries/` | 1 | 64 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/enrich-qdrant/` | 1 | 542 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/error-filters/` | 1 | 64 | 80 | no-zod |  |
| 🟢 | `routes/api/codebase-index/errors/` | 1 | 118 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/evidence-analyze/` | 1 | 221 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/file-intel/` | 1 | 180 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/gpu-pipeline/` | 1 | 1,311 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/graph/` | 1 | 469 | 80 | no-zod |  |
| 🟢 | `routes/api/codebase-index/graph-sync/` | 1 | 165 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/index-stream/` | 1 | 454 | 80 | no-zod |  |
| 🟢 | `routes/api/codebase-index/ingest-errors/` | 1 | 425 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/ingest-log/` | 1 | 111 | 80 | ✅ |  |
| 🟢 | `routes/api/codebase-index/kag-notebook/` | 1 | 445 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/karpathy-hook/` | 1 | 52 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/karpathy-tag/` | 1 | 425 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/llm-output/` | 1 | 111 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/orchestrate/` | 1 | 1,716 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/recommendations/` | 1 | 125 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/reindex/` | 1 | 95 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/related/` | 1 | 137 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/route-components/` | 1 | 328 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/search/` | 2 | 158 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/stats/` | 1 | 158 | 80 | no-zod |  |
| 🟢 | `routes/api/codebase-index/summarize-dirs/` | 1 | 452 | 80 | no-zod |  |
| 🟢 | `routes/api/codebase-index/tags/` | 1 | 329 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase-index/topology-hits/` | 1 | 95 | 80 | ✅ |  |
| 🟢 | `routes/api/codebase-index/wiki/` | 1 | 155 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/analyze/` | 1 | 348 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/apply-patch/` | 1 | 142 | 95 | 2×TODO |  |
| 🟢 | `routes/api/codebase/auto-research/` | 1 | 388 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/buffer/` | 1 | 34 | 80 | ✅ |  |
| 🟢 | `routes/api/codebase/index/` | 1 | 210 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/narratives/` | 1 | 116 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/recall/` | 1 | 151 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/rerank/` | 1 | 106 | 100 | ✅ |  |
| 🟢 | `routes/api/codebase/wiki/` | 1 | 117 | 100 | ✅ |  |
| 🟢 | `routes/api/codeintel/ace/` | 1 | 94 | 100 | ✅ |  |
| 🟢 | `routes/api/codeintel/clusters/` | 1 | 76 | 80 | ✅ |  |
| 🟢 | `routes/api/codeintel/fix/` | 1 | 48 | 100 | ✅ |  |
| 🟢 | `routes/api/codeintel/health/` | 1 | 76 | 80 | no-zod |  |
| 🟡 | `routes/api/codeintel/semantic-health/` | 2 | 416 | 60 | 2×URL no-zod |  |
| 🟢 | `routes/api/codeintel/wiki/` | 1 | 94 | 100 | ✅ |  |
| 🟢 | `routes/api/collaboration/broadcast/` | 1 | 56 | 100 | ✅ |  |
| 🟢 | `routes/api/comfyui/health/` | 1 | 23 | 80 | ✅ |  |
| 🟢 | `routes/api/comfyui/render/` | 1 | 52 | 100 | ✅ |  |
| 🟢 | `routes/api/consolidation/status/` | 1 | 43 | 80 | ✅ |  |
| 🟢 | `routes/api/contextual/chat/` | 1 | 436 | 100 | ✅ |  |
| 🟢 | `routes/api/contextual/predictions/` | 1 | 91 | 100 | ✅ |  |
| 🟢 | `routes/api/contextual/state/` | 1 | 79 | 100 | ✅ |  |
| 🟢 | `routes/api/contextual/stats/` | 1 | 100 | 100 | ✅ |  |
| 🟢 | `routes/api/conversations/[id]/` | 1 | 151 | 100 | ✅ |  |
| 🟢 | `routes/api/couchdb/view/` | 1 | 75 | 80 | ✅ |  |
| 🟢 | `routes/api/courtroom/dialogue/` | 2 | 179 | 100 | ✅ |  |
| 🟢 | `routes/api/courtroom/models/` | 1 | 285 | 100 | ✅ |  |
| 🟢 | `routes/api/dashboard/stats/` | 1 | 111 | 80 | ✅ |  |
| 🟢 | `routes/api/db/health/` | 1 | 32 | 80 | ✅ |  |
| 🟢 | `routes/api/debug/retrieval-comparison/` | 1 | 43 | 80 | ✅ |  |
| 🟢 | `routes/api/detective/analyze/` | 1 | 242 | 100 | ✅ |  |
| 🟢 | `routes/api/detective/connections/` | 1 | 194 | 100 | ✅ |  |
| 🟢 | `routes/api/dev/login-demo/` | 1 | 64 | 80 | ✅ |  |
| 🟢 | `routes/api/dispatcher/audit/` | 1 | 64 | 80 | ✅ |  |
| 🟢 | `routes/api/docs/` | 1 | 57 | 100 | ✅ |  |
| 🟢 | `routes/api/document/[docId]/` | 1 | 34 | 80 | ✅ |  |
| 🟢 | `routes/api/documents/[id]/` | 1 | 119 | 100 | ✅ |  |
| 🟢 | `routes/api/documents/upload/` | 2 | 490 | 80 | 1×URL |  |
| 🟢 | `routes/api/embed/` | 2 | 390 | 80 | 1×URL |  |
| 🟢 | `routes/api/embedding-lanes/test/` | 1 | 111 | 100 | ✅ |  |
| 🟢 | `routes/api/engagement/heartbeat/` | 1 | 46 | 100 | ✅ |  |
| 🟢 | `routes/api/engagement/scan/` | 1 | 29 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/apply-fix/` | 1 | 170 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/auto-patch/` | 1 | 196 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/diagnose/` | 1 | 953 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/diagnosis-history/` | 1 | 233 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/generate-fix/` | 1 | 164 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/search/` | 2 | 275 | 80 | 2×URL |  |
| 🟢 | `routes/api/error-brain/suggestions/` | 1 | 73 | 100 | ✅ |  |
| 🟢 | `routes/api/error-brain/verify-fix/` | 1 | 100 | 100 | ✅ |  |
| 🟢 | `routes/api/errors/client-report/` | 1 | 78 | 100 | ✅ |  |
| 🟢 | `routes/api/errors/route-errors/` | 1 | 126 | 100 | ✅ |  |
| 🟢 | `routes/api/errors/summary/` | 1 | 49 | 80 | ✅ |  |
| 🟢 | `routes/api/evaluation/run-test-suite/` | 1 | 330 | 80 | 1×URL |  |
| 🟢 | `routes/api/evidence/` | 1 | 110 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/[id]/` | 1 | 216 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/analysis/` | 2 | 201 | 80 | 4×URL |  |
| 🟢 | `routes/api/evidence/analyze/` | 1 | 22 | 80 | no-zod |  |
| 🟢 | `routes/api/evidence/connections/` | 1 | 57 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/entities/` | 1 | 142 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/extract-docling/` | 1 | 68 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/realtime/` | 1 | 186 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/relationships/` | 1 | 104 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/search/` | 1 | 873 | 80 | 1×URL |  |
| 🟢 | `routes/api/evidence/search-by-image/` | 1 | 70 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/tags/` | 1 | 78 | 100 | ✅ |  |
| 🟢 | `routes/api/evidence/upload/` | 2 | 2,824 | 75 | 1×TODO 2×URL |  |
| 🟢 | `routes/api/evidence/upload-test/` | 1 | 55 | 100 | ✅ |  |
| 🟢 | `routes/api/feedback/` | 1 | 41 | 100 | ✅ |  |
| 🟢 | `routes/api/fictional-cases/` | 1 | 130 | 100 | ✅ |  |
| 🟢 | `routes/api/fictional-cases/[id]/` | 1 | 165 | 100 | ✅ |  |
| 🟢 | `routes/api/files/` | 1 | 127 | 100 | ✅ |  |
| 🟢 | `routes/api/files/[id]/` | 1 | 48 | 80 | ✅ |  |
| 🟢 | `routes/api/generate-cluster-summaries/` | 1 | 380 | 80 | ✅ |  |
| 🟢 | `routes/api/glossary/` | 1 | 133 | 100 | ✅ |  |
| 🟢 | `routes/api/glossary/search/` | 1 | 261 | 100 | ✅ |  |
| 🟢 | `routes/api/glossary/terms/` | 1 | 143 | 100 | ✅ |  |
| 🟢 | `routes/api/glyph/generate/` | 1 | 111 | 100 | ✅ |  |
| 🟢 | `routes/api/glyph/search/` | 1 | 209 | 100 | ✅ |  |
| 🟢 | `routes/api/glyph/tile-atlas/` | 1 | 172 | 100 | ✅ |  |
| 🟢 | `routes/api/gpu-wasm-integration/` | 1 | 287 | 100 | ✅ |  |
| 🟢 | `routes/api/gpu/compute/` | 1 | 93 | 100 | ✅ |  |
| 🟢 | `routes/api/gpu/lease/` | 1 | 98 | 100 | ✅ |  |
| 🟢 | `routes/api/gpu/queue/` | 1 | 90 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/analyze/` | 1 | 97 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/bow-texture/` | 1 | 161 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/cases/` | 1 | 143 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/cluster-summaries/` | 1 | 157 | 80 | ✅ |  |
| 🟡 | `routes/api/graph/colab-export/` | 1 | 659 | 60 | 3×URL |  |
| 🟢 | `routes/api/graph/connections/` | 1 | 55 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/docstore/` | 1 | 95 | 80 | ✅ |  |
| 🟢 | `routes/api/graph/fetch-rerank/` | 1 | 214 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/glyph-atlas/` | 1 | 109 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/hypergraph/` | 1 | 107 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/recommendations/` | 1 | 153 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/relationships/` | 1 | 63 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/som-topology/` | 1 | 111 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/sync/` | 1 | 37 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/timeline/` | 1 | 205 | 100 | ✅ |  |
| 🟢 | `routes/api/graph/topology-neighbors/` | 1 | 192 | 80 | ✅ |  |
| 🟢 | `routes/api/graph/traverse/` | 1 | 305 | 100 | ✅ |  |
| 🟡 | `routes/api/graphify/status/` | 1 | 231 | 60 | 1×URL |  |
| 🟢 | `routes/api/graphify/stream/` | 1 | 167 | 80 | ✅ |  |
| 🟢 | `routes/api/health/` | 1 | 538 | 80 | 1×URL no-auth |  |
| 🟢 | `routes/api/health/capabilities/` | 1 | 250 | 80 | no-zod |  |
| 🟢 | `routes/api/health/circuit-breakers/` | 1 | 23 | 80 | ✅ |  |
| 🟢 | `routes/api/health/database/` | 2 | 120 | 80 | ✅ |  |
| 🟢 | `routes/api/health/gpu/` | 1 | 93 | 80 | ✅ |  |
| 🟢 | `routes/api/health/inference/` | 1 | 56 | 80 | ✅ |  |
| 🟢 | `routes/api/health/neo4j/` | 1 | 47 | 80 | ✅ |  |
| 🟡 | `routes/api/health/obsidian/` | 1 | 93 | 60 | 2×URL |  |
| 🟢 | `routes/api/health/ocr/` | 1 | 347 | 100 | ✅ |  |
| 🟢 | `routes/api/health/ollama/` | 1 | 60 | 80 | no-zod |  |
| 🟢 | `routes/api/health/qdrant/` | 1 | 145 | 100 | ✅ |  |
| 🟢 | `routes/api/health/ready/` | 2 | 300 | 80 | no-zod |  |
| 🟢 | `routes/api/health/redis/` | 1 | 83 | 80 | ✅ |  |
| 🟢 | `routes/api/health/redis-pool/` | 1 | 85 | 80 | ✅ |  |
| 🟢 | `routes/api/health/services/` | 1 | 130 | 80 | ✅ |  |
| 🟢 | `routes/api/health/status/` | 1 | 43 | 80 | ✅ |  |
| 🟢 | `routes/api/health/system/` | 1 | 35 | 80 | ✅ |  |
| 🟢 | `routes/api/hypergraph/lookup/` | 1 | 150 | 80 | 1×URL |  |
| 🟢 | `routes/api/hypergraph/search/` | 1 | 104 | 100 | ✅ |  |
| 🟢 | `routes/api/hypergraph/traverse/` | 1 | 35 | 100 | ✅ |  |
| 🟢 | `routes/api/hyperrag/packet-rpc/` | 1 | 635 | 80 | ✅ |  |
| 🟢 | `routes/api/indexing/` | 1 | 495 | 100 | ✅ |  |
| 🟢 | `routes/api/indexing/queue/` | 1 | 84 | 75 | 1×TODO 1×URL |  |
| 🟢 | `routes/api/infrastructure/status/` | 1 | 340 | 80 | no-zod |  |
| 🟢 | `routes/api/ingest/` | 1 | 138 | 95 | 1×TODO |  |
| 🟢 | `routes/api/ingest-constitution/` | 1 | 39 | 80 | ✅ |  |
| 🟢 | `routes/api/ingest/legal/` | 1 | 240 | 100 | ✅ |  |
| 🟢 | `routes/api/ingestion/stream/` | 1 | 137 | 80 | ✅ |  |
| 🟢 | `routes/api/internal/index-memory/` | 1 | 73 | 100 | ✅ |  |
| 🟢 | `routes/api/investigate/suggest/` | 1 | 184 | 100 | ✅ |  |
| 🟢 | `routes/api/kb/search/` | 1 | 79 | 100 | ✅ |  |
| 🟢 | `routes/api/kb/validate/` | 1 | 174 | 100 | ✅ |  |
| 🟢 | `routes/api/knowledge/` | 1 | 528 | 100 | ✅ |  |
| 🟢 | `routes/api/knowledge/backfill/` | 1 | 56 | 100 | ✅ |  |
| 🟢 | `routes/api/knowledge/lint/` | 1 | 294 | 100 | ✅ |  |
| 🟢 | `routes/api/knowledge/search/` | 1 | 263 | 100 | ✅ |  |
| 🟢 | `routes/api/knowledge/stats/` | 1 | 69 | 80 | ✅ |  |
| 🟢 | `routes/api/knowledge/stream/` | 1 | 233 | 100 | ✅ |  |
| 🟢 | `routes/api/knowledge/youtube/` | 1 | 186 | 100 | ✅ |  |
| 🟢 | `routes/api/ldr/research/` | 2 | 239 | 80 | 2×URL |  |
| 🟢 | `routes/api/library/` | 1 | 80 | 70 | ✅ |  |
| 🟢 | `routes/api/library/citations/` | 1 | 31 | 100 | ✅ |  |
| 🟢 | `routes/api/library/crawl/` | 2 | 506 | 100 | ✅ |  |
| 🟢 | `routes/api/library/documents/` | 1 | 96 | 100 | ✅ |  |
| 🟢 | `routes/api/library/health/` | 1 | 179 | 80 | no-zod |  |
| 🟢 | `routes/api/library/ingest-codebase-docs/` | 1 | 295 | 80 | ✅ |  |
| 🟢 | `routes/api/library/ingest-dev-docs/` | 1 | 400 | 100 | ✅ |  |
| 🟢 | `routes/api/library/ingest-feature-docs/` | 1 | 138 | 100 | ✅ |  |
| 🟢 | `routes/api/library/resolve-citation/` | 1 | 63 | 100 | ✅ |  |
| 🟢 | `routes/api/library/search/` | 1 | 334 | 100 | ✅ |  |
| 🟢 | `routes/api/library/suggestions/` | 1 | 82 | 100 | ✅ |  |
| 🟢 | `routes/api/library/upload/` | 2 | 368 | 80 | 6×URL |  |
| 🟡 | `routes/api/llm/gemma4-chat-clean/` | 2 | 196 | 60 | 3×URL |  |
| 🟢 | `routes/api/llm/runtime-status/` | 1 | 46 | 80 | ✅ |  |
| 🟢 | `routes/api/mcp/` | 1 | 119 | 100 | ✅ |  |
| 🟢 | `routes/api/mcp/select-tools/` | 1 | 41 | 100 | ✅ |  |
| 🟢 | `routes/api/memory/agent-observation/` | 1 | 26 | 80 | ✅ |  |
| 🟢 | `routes/api/memory/claude-mem/` | 1 | 2 | 70 | ✅ |  |
| 🟢 | `routes/api/memory/status/` | 1 | 13 | 80 | ✅ |  |
| 🟡 | `routes/api/metrics/` | 1 | 84 | 60 | 1×URL |  |
| 🟡 | `routes/api/metrics/retrieval/` | 2 | 68 | 60 | 1×URL |  |
| 🟢 | `routes/api/ml/cluster-status/` | 1 | 132 | 100 | ✅ |  |
| 🟢 | `routes/api/nlp/analyze/` | 2 | 440 | 80 | 6×URL |  |
| 🟢 | `routes/api/nlp/classify/` | 1 | 31 | 100 | ✅ |  |
| 🟢 | `routes/api/nlp/query/` | 1 | 28 | 100 | ✅ |  |
| 🟢 | `routes/api/nlp/sentiment/` | 1 | 31 | 100 | ✅ |  |
| 🟢 | `routes/api/nlp/tuple-proposals/` | 2 | 327 | 80 | 5×URL |  |
| 🟢 | `routes/api/observability/inference-stats/` | 1 | 35 | 80 | ✅ |  |
| 🟢 | `routes/api/obsidian/` | 1 | 147 | 100 | ✅ |  |
| 🟢 | `routes/api/ollama/generate/` | 1 | 178 | 100 | ✅ |  |
| 🟢 | `routes/api/ollama/pull/` | 1 | 92 | 100 | ✅ |  |
| 🟢 | `routes/api/onboarding/` | 1 | 120 | 100 | ✅ |  |
| 🟢 | `routes/api/opencode/` | 1 | 90 | 100 | ✅ |  |
| 🟡 | `routes/api/opencode-dispatch/` | 1 | 410 | 60 | 1×URL no-zod |  |
| 🟢 | `routes/api/orchestrator/analyze/` | 1 | 79 | 100 | ✅ |  |
| 🟢 | `routes/api/persons/` | 1 | 150 | 100 | ✅ |  |
| 🟢 | `routes/api/persons-of-interest/` | 2 | 248 | 80 | 1×URL |  |
| 🟢 | `routes/api/persons-of-interest/__tests__/` | 1 | 173 | 90 | ✅ |  |
| 🟢 | `routes/api/persons-of-interest/[id]/` | 1 | 211 | 100 | ✅ |  |
| 🟢 | `routes/api/persons-of-interest/relationships/` | 1 | 57 | 100 | ✅ |  |
| 🟢 | `routes/api/persons-of-interest/search/` | 1 | 102 | 100 | ✅ |  |
| 🟢 | `routes/api/persons/face-synth/` | 2 | 329 | 100 | ✅ |  |
| 🟢 | `routes/api/pgai/analyze/` | 1 | 34 | 100 | ✅ |  |
| 🟢 | `routes/api/pgai/compare/` | 1 | 34 | 100 | ✅ |  |
| 🟢 | `routes/api/pgai/summarize/` | 1 | 39 | 100 | ✅ |  |
| 🟢 | `routes/api/phase102/retrieval-pipeline/` | 1 | 148 | 80 | ✅ |  |
| 🟢 | `routes/api/phase109/kag/` | 1 | 87 | 100 | ✅ |  |
| 🟢 | `routes/api/phase109/tag-chunks/` | 1 | 170 | 100 | ✅ |  |
| 🟢 | `routes/api/phase72/check-route/` | 1 | 20 | 100 | ✅ |  |
| 🟢 | `routes/api/phase72/errors/` | 1 | 78 | 100 | ✅ |  |
| 🟢 | `routes/api/phase72/similar/` | 1 | 190 | 100 | ✅ |  |
| 🟢 | `routes/api/phase72/suggest-fix/` | 1 | 109 | 100 | ✅ |  |
| 🟢 | `routes/api/phase78/monitor/` | 1 | 48 | 80 | ✅ |  |
| 🟢 | `routes/api/phase78/playwright-check/` | 1 | 45 | 100 | ✅ |  |
| 🟢 | `routes/api/phase78/route-health/` | 1 | 63 | 100 | ✅ |  |
| 🟢 | `routes/api/phase78/suggestion-state/` | 1 | 45 | 100 | ✅ |  |
| 🟢 | `routes/api/phase82/status/` | 1 | 54 | 100 | ✅ |  |
| 🟢 | `routes/api/phase82/upgrade-route/` | 1 | 37 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/activity/` | 1 | 70 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/agentic-fix/` | 1 | 190 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/analysis/` | 1 | 337 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/analyze/` | 1 | 158 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/clusters/` | 1 | 106 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/components/` | 1 | 121 | 80 | no-zod |  |
| 🟢 | `routes/api/phase89/config/` | 1 | 80 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/execute-command/` | 1 | 57 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/fix/` | 1 | 84 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/graph/` | 2 | 102 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/pipeline/` | 1 | 79 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/reindex/` | 1 | 53 | 80 | no-zod |  |
| 🟢 | `routes/api/phase89/search/` | 1 | 67 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/similar-clusters/` | 1 | 61 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/stats/` | 2 | 91 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/status/` | 1 | 167 | 80 | no-zod |  |
| 🟢 | `routes/api/phase89/stream/` | 1 | 88 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/topology/` | 2 | 133 | 80 | ✅ |  |
| 🟢 | `routes/api/phase89/vector-search/` | 1 | 90 | 100 | ✅ |  |
| 🟢 | `routes/api/phase89/workflow/` | 1 | 59 | 80 | ✅ |  |
| 🟢 | `routes/api/ping/` | 1 | 14 | 80 | ✅ |  |
| 🟢 | `routes/api/pipeline/run/` | 1 | 66 | 100 | ✅ |  |
| 🟢 | `routes/api/pipeline/status/` | 1 | 70 | 70 | ✅ |  |
| 🟢 | `routes/api/playwright/run-health-check/` | 1 | 45 | 100 | ✅ |  |
| 🟢 | `routes/api/precedents/` | 1 | 81 | 100 | ✅ |  |
| 🟢 | `routes/api/precedents/search/` | 1 | 272 | 100 | ✅ |  |
| 🟢 | `routes/api/push/` | 1 | 95 | 100 | ✅ |  |
| 🟢 | `routes/api/push/send/` | 1 | 91 | 100 | ✅ |  |
| 🟢 | `routes/api/qlora/generate/` | 1 | 21 | 80 | ✅ |  |
| 🟢 | `routes/api/queue/dispatch-stats/` | 1 | 28 | 80 | ✅ |  |
| 🟢 | `routes/api/rabbitmq/health/` | 1 | 46 | 80 | ✅ |  |
| 🟢 | `routes/api/rabbitmq/publish/` | 1 | 135 | 80 | 1×URL |  |
| 🟢 | `routes/api/rag/answer/` | 1 | 257 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/documents/` | 1 | 46 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/enhanced/` | 1 | 98 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/hyperrag/` | 2 | 453 | 80 | 5×URL |  |
| 🟢 | `routes/api/rag/process/` | 1 | 134 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/search/` | 3 | 280 | 80 | 2×URL |  |
| 🟢 | `routes/api/rag/search-fused/` | 1 | 150 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/suggestions/` | 1 | 139 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/todo-suggestions/` | 1 | 208 | 100 | ✅ |  |
| 🟢 | `routes/api/rag/unified/` | 1 | 63 | 80 | ✅ |  |
| 🟢 | `routes/api/rag/validate/` | 1 | 141 | 100 | ✅ |  |
| 🟢 | `routes/api/recommendations/` | 2 | 867 | 100 | ✅ |  |
| 🟢 | `routes/api/recommendations/[userId]/` | 1 | 363 | 100 | ✅ |  |
| 🟢 | `routes/api/recommendations/jobs/` | 1 | 43 | 70 | ✅ |  |
| 🟢 | `routes/api/recommendations/metrics/` | 1 | 42 | 100 | ✅ |  |
| 🟢 | `routes/api/recommendations/track/` | 1 | 190 | 100 | ✅ |  |
| 🟢 | `routes/api/reconstruction/compile/` | 1 | 53 | 80 | ✅ |  |
| 🟢 | `routes/api/reconstruction/scene-intent/` | 2 | 464 | 80 | 2×URL |  |
| 🟢 | `routes/api/reports/` | 1 | 321 | 100 | ✅ |  |
| 🟢 | `routes/api/reports/batch-export/` | 1 | 141 | 100 | ✅ |  |
| 🟢 | `routes/api/reports/generate/` | 1 | 385 | 100 | ✅ |  |
| 🟢 | `routes/api/reports/generate-from-template/` | 1 | 219 | 100 | ✅ |  |
| 🟢 | `routes/api/reports/police/` | 1 | 129 | 100 | ✅ |  |
| 🟢 | `routes/api/reports/save/` | 1 | 73 | 100 | ✅ |  |
| 🟢 | `routes/api/research/concurrent-deep/` | 1 | 218 | 100 | ✅ |  |
| 🟢 | `routes/api/research/deep/` | 1 | 244 | 100 | ✅ |  |
| 🟢 | `routes/api/research/encode/` | 1 | 92 | 100 | ✅ |  |
| 🟢 | `routes/api/research/external-deep/` | 1 | 57 | 100 | ✅ |  |
| 🟢 | `routes/api/research/ingest/` | 1 | 151 | 100 | ✅ |  |
| 🟢 | `routes/api/research/ldr-status/` | 1 | 95 | 80 | 1×URL |  |
| 🟢 | `routes/api/research/search/` | 1 | 88 | 100 | ✅ |  |
| 🟢 | `routes/api/research/topological-encyclopedia/` | 1 | 358 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/cache-layers/` | 1 | 109 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/canonical-rerank/` | 2 | 189 | 80 | 1×URL |  |
| 🟡 | `routes/api/retrieval/dual-lane/` | 1 | 212 | 60 | 1×URL |  |
| 🟢 | `routes/api/retrieval/executor-tree-test/` | 1 | 229 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/go/` | 1 | 188 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/multi-vector/` | 1 | 83 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/reranked-search/` | 1 | 205 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/rrf/` | 1 | 324 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/search-unified/` | 2 | 270 | 80 | 4×URL |  |
| 🟢 | `routes/api/retrieval/semantic-rerank/` | 1 | 161 | 100 | ✅ |  |
| 🟢 | `routes/api/retrieval/unified/` | 1 | 83 | 100 | ✅ |  |
| 🟢 | `routes/api/rg-atlas/search/` | 1 | 44 | 80 | ✅ |  |
| 🟢 | `routes/api/route-operations/log/` | 1 | 50 | 80 | ✅ |  |
| 🟢 | `routes/api/routes/events/` | 1 | 173 | 80 | ✅ |  |
| 🟢 | `routes/api/routes/metadata/` | 1 | 128 | 100 | ✅ |  |
| 🟢 | `routes/api/search/` | 1 | 715 | 100 | ✅ |  |
| 🟢 | `routes/api/search/ace/` | 2 | 137 | 80 | 3×URL |  |
| 🟢 | `routes/api/search/cases/` | 1 | 193 | 100 | ✅ |  |
| 🟢 | `routes/api/search/citations/` | 1 | 68 | 100 | ✅ |  |
| 🟢 | `routes/api/search/fabric/` | 1 | 475 | 100 | ✅ |  |
| 🟢 | `routes/api/search/filters/` | 1 | 191 | 100 | ✅ |  |
| 🟢 | `routes/api/search/hyperrag/` | 2 | 599 | 80 | 10×URL |  |
| 🟢 | `routes/api/search/laws/` | 1 | 141 | 100 | ✅ |  |
| 🟢 | `routes/api/search/rg/` | 1 | 296 | 75 | 1×TODO |  |
| 🟢 | `routes/api/search/rrf/` | 1 | 111 | 100 | ✅ |  |
| 🟢 | `routes/api/search/suggestions/` | 1 | 201 | 100 | ✅ |  |
| 🟢 | `routes/api/simulation/` | 1 | 322 | 100 | ✅ |  |
| 🟢 | `routes/api/simulation/[sessionId]/` | 2 | 622 | 80 | 1×URL |  |
| 🟢 | `routes/api/splat/calibrate/` | 1 | 54 | 80 | ✅ |  |
| 🟡 | `routes/api/sse/[id]/` | 2 | 504 | 60 | 1×URL |  |
| 🟢 | `routes/api/sse/chat/` | 2 | 3,185 | 80 | 1×URL |  |
| 🟢 | `routes/api/statutes/` | 1 | 137 | 100 | ✅ |  |
| 🟢 | `routes/api/statutes/[id]/` | 1 | 102 | 100 | ✅ |  |
| 🟢 | `routes/api/statutes/search/` | 1 | 126 | 100 | ✅ |  |
| 🟢 | `routes/api/storage/upload/` | 2 | 360 | 80 | 5×URL |  |
| 🟢 | `routes/api/stream/` | 1 | 50 | 100 | ✅ |  |
| 🟢 | `routes/api/stream/[chatId]/` | 1 | 55 | 80 | ✅ |  |
| 🟢 | `routes/api/summarize/` | 1 | 52 | 100 | ✅ |  |
| 🟢 | `routes/api/summarize/analyze/` | 1 | 73 | 80 | 1×URL |  |
| 🟢 | `routes/api/summarize/synthesize/` | 1 | 152 | 80 | 1×URL |  |
| 🟢 | `routes/api/sync/documents/` | 1 | 50 | 100 | ✅ |  |
| 🟢 | `routes/api/synthesis/generate/` | 2 | 1,682 | 95 | 1×TODO |  |
| 🟢 | `routes/api/synthesis/prompt-feedback/` | 1 | 88 | 100 | ✅ |  |
| 🟢 | `routes/api/synthesis/qlora-export/` | 1 | 117 | 80 | ✅ |  |
| 🟢 | `routes/api/synthesis/save/` | 1 | 78 | 100 | ✅ |  |
| 🟢 | `routes/api/synthesis/typing-context/` | 1 | 260 | 100 | ✅ |  |
| 🟢 | `routes/api/system/env/` | 1 | 31 | 80 | ✅ |  |
| 🟢 | `routes/api/system/health/` | 1 | 167 | 80 | no-zod |  |
| 🟢 | `routes/api/system/phase13/` | 1 | 84 | 80 | no-zod |  |
| 🟢 | `routes/api/system/services/` | 1 | 135 | 80 | no-zod |  |
| 🟢 | `routes/api/tags/` | 1 | 73 | 80 | ✅ |  |
| 🟢 | `routes/api/tags/[tagId]/` | 1 | 27 | 80 | ✅ |  |
| 🟢 | `routes/api/tags/search/` | 1 | 50 | 100 | ✅ |  |
| 🟢 | `routes/api/tasks/` | 1 | 115 | 100 | ✅ |  |
| 🟢 | `routes/api/tasks/[id]/` | 1 | 93 | 100 | ✅ |  |
| 🟢 | `routes/api/tasks/agent-pickup/` | 1 | 81 | 100 | ✅ |  |
| 🟢 | `routes/api/tasks/hmm-diagnosis/` | 1 | 100 | 100 | ✅ |  |
| 🟢 | `routes/api/tasks/packets/` | 1 | 160 | 100 | ✅ |  |
| 🟢 | `routes/api/telemetry/implementation-clusters/` | 1 | 221 | 80 | ✅ |  |
| 🟢 | `routes/api/test/cache-demo/` | 1 | 108 | 100 | ✅ |  |
| 🟢 | `routes/api/test/cache-simple/` | 1 | 150 | 100 | ✅ |  |
| 🟢 | `routes/api/test/cache-single-conn/` | 1 | 99 | 100 | ✅ |  |
| 🟢 | `routes/api/test/ollama-cached/` | 1 | 60 | 100 | ✅ |  |
| 🟢 | `routes/api/test/redis-direct/` | 1 | 62 | 80 | ✅ |  |
| 🟢 | `routes/api/test/redis-write/` | 1 | 46 | 80 | ✅ |  |
| 🟢 | `routes/api/test/tiered-cache/` | 1 | 136 | 100 | ✅ |  |
| 🟢 | `routes/api/test/tool-calls/` | 1 | 49 | 100 | ✅ |  |
| 🟢 | `routes/api/test/webgpu-modules/` | 1 | 137 | 80 | ✅ |  |
| 🟢 | `routes/api/tools/batch/` | 2 | 148 | 80 | 2×URL |  |
| 🟢 | `routes/api/tools/execute/` | 1 | 70 | 100 | ✅ |  |
| 🟢 | `routes/api/tools/list/` | 1 | 44 | 100 | ✅ |  |
| 🟢 | `routes/api/tools/rpc-search/` | 1 | 71 | 100 | ✅ |  |
| 🟢 | `routes/api/tools/search/` | 1 | 152 | 100 | ✅ |  |
| 🟢 | `routes/api/tools/stream/` | 1 | 111 | 100 | ✅ |  |
| 🟢 | `routes/api/topology/` | 1 | 122 | 80 | ✅ |  |
| 🟢 | `routes/api/topology/centroids/` | 1 | 51 | 80 | ✅ |  |
| 🟢 | `routes/api/topology/stream/` | 1 | 96 | 80 | ✅ |  |
| 🟢 | `routes/api/trpc/[...procedure]/` | 1 | 35 | 80 | ✅ |  |
| 🟢 | `routes/api/user/preferences/` | 1 | 91 | 100 | ✅ |  |
| 🟢 | `routes/api/v1/agentic/` | 1 | 225 | 100 | ✅ |  |
| 🟢 | `routes/api/v1/models/` | 1 | 27 | 80 | ✅ |  |
| 🟢 | `routes/api/v1/query/` | 2 | 141 | 80 | 1×URL |  |
| 🟢 | `routes/api/vector-search/` | 1 | 110 | 100 | ✅ |  |
| 🟢 | `routes/api/vision/analyze/` | 1 | 247 | 100 | ✅ |  |
| 🟡 | `routes/api/vlm/status/` | 1 | 53 | 60 | 1×URL no-zod |  |
| 🟢 | `routes/api/vlm/switch-mode/` | 1 | 43 | 100 | ✅ |  |
| 🟢 | `routes/api/web/crawl/` | 1 | 46 | 100 | ✅ |  |
| 🟢 | `routes/api/web/search/` | 1 | 35 | 100 | ✅ |  |
| 🟢 | `routes/api/websearch/` | 1 | 53 | 100 | ✅ |  |
| 🟢 | `routes/api/whisper/transcribe/` | 1 | 374 | 100 | ✅ |  |
| 🟢 | `routes/api/wiki/encyclopedia/` | 1 | 37 | 100 | ✅ |  |
| 🟢 | `routes/api/wiki/moc/` | 1 | 162 | 100 | ✅ |  |
| 🟢 | `routes/api/wiki/refresh-directory/` | 1 | 36 | 100 | ✅ |  |
| 🟢 | `routes/api/wiki/search/` | 1 | 55 | 100 | ✅ |  |
| 🟢 | `routes/api/wiki/status/` | 1 | 18 | 80 | ✅ |  |
| 🟢 | `routes/api/wiki/sync-to-obsidian/` | 1 | 101 | 100 | ✅ |  |
| 🟢 | `routes/api/wiki/watch/` | 1 | 47 | 80 | ✅ |  |
| 🟢 | `routes/api/workflow-events/[sessionId]/` | 1 | 133 | 80 | ✅ |  |
| 🟢 | `routes/api/workflow/status/` | 1 | 43 | 100 | ✅ |  |
| 🟢 | `routes/api/yorha/analytics/` | 1 | 190 | 100 | ✅ |  |
| 🟢 | `routes/api/yorha/cases/` | 1 | 99 | 100 | ✅ |  |
| 🟢 | `routes/api/yorha/cluster-health/` | 1 | 75 | 80 | ✅ |  |
| 🟢 | `routes/api/yorha/search/` | 1 | 150 | 100 | ✅ |  |
| 🟡 | `routes/atlas/library/` | 2 | 437 | 60 | no-zod no-auth |  |
| 🟢 | `routes/atlas/studio/openspec/` | 2 | 417 | 80 | ✅ |  |
| 🟢 | `routes/dashboard/atlas-control-panel/` | 2 | 844 | 75 | 1×TODO no-zod |  |
| 🟡 | `routes/debug/upload/` | 1 | 198 | 50 | no-zod |  |
| 🟢 | `routes/demos/indexing-loader/` | 1 | 41 | 70 | ✅ |  |
| 🟢 | `routes/demos/nes-fsm-chr-runtime/` | 2 | 362 | 80 | ✅ |  |
| 🟢 | `routes/demos/snes-book-loader/` | 1 | 34 | 70 | ✅ |  |
| 🟢 | `routes/dev/file-card/` | 1 | 38 | 70 | ✅ |  |
| 🟢 | `routes/dev/file-card/[...sourceRef]/` | 2 | 524 | 80 | no-zod |  |
| 🟢 | `routes/login/` | 3 | 903 | 100 | ✅ |  |
| 🟢 | `routes/minio/[...path]/` | 1 | 8 | 70 | ✅ |  |
| 🟢 | `routes/register/` | 3 | 627 | 100 | ✅ |  |
| 🟢 | `routes/seaweed/[...path]/` | 1 | 7 | 70 | ✅ |  |
| 🟢 | `shims/` | 1 | 1 | 70 | ✅ |  |
| 🟡 | `stores/` | 1 | 47 | 60 | no-zod |  |
| 🟢 | `tests/` | 1 | 10 | 70 | ✅ |  |
| 🟢 | `types/` | 27 | 951 | 80 | ✅ |  |
| 🟢 | `wasm/` | 2 | 573 | 80 | ✅ |  |
| 🟢 | `workers/` | 3 | 282 | 80 | ✅ |  |

---

## Tier Breakdown

### 🔴 Critical — needs immediate attention (3)

- `lib/server/retrieval/__tests__/` — 23 files, 3,948 lines, score **30/100**
- `routes/(app)/couchdb-analytics/` — 5 files, 1,838 lines, score **30/100**
- `routes/(app)/system-configuration/` — 1 files, 962 lines, score **30/100**


### 🟡 Warning — production gaps (194)

- `lib/` — 11 files, 1,568 lines, score **60/100**
- `lib/ai/edge/` — 20 files, 665 lines, score **65/100**
- `lib/cache/` — 5 files, 1,052 lines, score **60/100**
- `lib/client/` — 11 files, 1,601 lines, score **60/100**
- `lib/client/search/` — 2 files, 39 lines, score **60/100**
- `lib/client/ui/` — 2 files, 184 lines, score **50/100**
- `lib/collaboration/` — 1 files, 267 lines, score **60/100**
- `lib/components/` — 57 files, 16,102 lines, score **55/100**
- `lib/components/admin/` — 15 files, 4,609 lines, score **45/100**
- `lib/components/agent/` — 3 files, 1,116 lines, score **50/100**
- `lib/components/agentic/` — 2 files, 588 lines, score **50/100**
- `lib/components/ai/` — 50 files, 22,557 lines, score **60/100**
- `lib/components/analysis/` — 3 files, 2,810 lines, score **50/100**
- `lib/components/analytics/` — 2 files, 1,163 lines, score **50/100**
- `lib/components/atlas/` — 18 files, 2,751 lines, score **65/100**
- `lib/components/audio/` — 1 files, 632 lines, score **50/100**
- `lib/components/cache/` — 3 files, 1,005 lines, score **50/100**
- `lib/components/cases/` — 12 files, 3,585 lines, score **60/100**
- `lib/components/charges/` — 1 files, 359 lines, score **50/100**
- `lib/components/chat/` — 4 files, 819 lines, score **50/100**
- `lib/components/citations/` — 5 files, 2,052 lines, score **50/100**
- `lib/components/codebase/` — 12 files, 5,147 lines, score **50/100**
- `lib/components/courtroom/` — 14 files, 3,316 lines, score **50/100**
- `lib/components/dashboard/` — 15 files, 3,218 lines, score **60/100**
- `lib/components/detective/` — 6 files, 1,886 lines, score **60/100**
- `lib/components/document/` — 1 files, 401 lines, score **50/100**
- `lib/components/editor/` — 7 files, 2,449 lines, score **60/100**
- `lib/components/glyph/` — 1 files, 784 lines, score **50/100**
- `lib/components/graph/` — 5 files, 2,370 lines, score **60/100**
- `lib/components/layout/` — 2 files, 2,656 lines, score **50/100**
- `lib/components/legal/` — 34 files, 11,289 lines, score **40/100**
- `lib/components/legal-ai/` — 20 files, 7,385 lines, score **60/100**
- `lib/components/legal-corpus/` — 8 files, 2,919 lines, score **50/100**
- `lib/components/modals/` — 2 files, 1,073 lines, score **50/100**
- `lib/components/monitoring/` — 3 files, 852 lines, score **50/100**
- `lib/components/onboarding/` — 1 files, 1,068 lines, score **50/100**
- `lib/components/phase78/` — 3 files, 705 lines, score **50/100**
- `lib/components/rag/` — 4 files, 1,272 lines, score **45/100**
- `lib/components/recommendations/` — 2 files, 665 lines, score **50/100**
- `lib/components/telemetry/` — 1 files, 244 lines, score **50/100**
- `lib/components/ui/` — 94 files, 14,790 lines, score **55/100**
- `lib/components/ui/enhanced-bits/` — 2 files, 48 lines, score **65/100**
- `lib/components/video/` — 1 files, 891 lines, score **50/100**
- `lib/components/webgpu/` — 2 files, 556 lines, score **50/100**
- `lib/components/yorha/` — 21 files, 7,734 lines, score **60/100**
- `lib/components/yorha/dashboard/` — 7 files, 894 lines, score **45/100**
- `lib/courtroom/story/` — 15 files, 2,422 lines, score **60/100**
- `lib/features/poi/services/` — 1 files, 124 lines, score **60/100**
- `lib/gpu/` — 39 files, 9,601 lines, score **40/100**
- `lib/graph/` — 1 files, 54 lines, score **60/100**
- `lib/library/` — 2 files, 85 lines, score **60/100**
- `lib/machines/` — 15 files, 4,637 lines, score **60/100**
- `lib/models/` — 1 files, 1,192 lines, score **60/100**
- `lib/server/ace/` — 144 files, 27,004 lines, score **45/100**
- `lib/server/ace/retrieval/` — 4 files, 411 lines, score **40/100**
- `lib/server/adapters/` — 1 files, 665 lines, score **60/100**
- `lib/server/admin/` — 11 files, 861 lines, score **55/100**
- `lib/server/agent/` — 23 files, 6,256 lines, score **65/100**
- `lib/server/ai/` — 164 files, 32,073 lines, score **65/100**
- `lib/server/ai/ldr/` — 2 files, 136 lines, score **60/100**
- `lib/server/analysis/` — 100 files, 18,253 lines, score **45/100**
- `lib/server/atlas/` — 146 files, 39,786 lines, score **65/100**
- `lib/server/atlas/docs/` — 43 files, 7,337 lines, score **60/100**
- `lib/server/atlas/embedding/` — 31 files, 3,380 lines, score **60/100**
- `lib/server/atlas/evals/` — 12 files, 1,780 lines, score **60/100**
- `lib/server/atlas/graph/` — 132 files, 18,183 lines, score **60/100**
- `lib/server/atlas/kanban/` — 2 files, 753 lines, score **60/100**
- `lib/server/atlas/retrieval/` — 150 files, 25,402 lines, score **60/100**
- `lib/server/auth/` — 8 files, 906 lines, score **60/100**
- `lib/server/bifrost/` — 2 files, 184 lines, score **60/100**
- `lib/server/cases/` — 2 files, 365 lines, score **60/100**
- `lib/server/comfyui/` — 1 files, 238 lines, score **60/100**
- `lib/server/config/` — 15 files, 1,421 lines, score **60/100**
- `lib/server/dispatcher/` — 11 files, 2,209 lines, score **40/100**
- `lib/server/error-brain/` — 5 files, 886 lines, score **60/100**
- `lib/server/evaluation/` — 2 files, 559 lines, score **40/100**
- `lib/server/evidence/` — 93 files, 12,422 lines, score **60/100**
- `lib/server/extraction/` — 3 files, 336 lines, score **60/100**
- `lib/server/features/` — 8 files, 1,012 lines, score **60/100**
- `lib/server/features/cases/` — 10 files, 4,696 lines, score **60/100**
- `lib/server/features/rag/` — 14 files, 3,533 lines, score **60/100**
- `lib/server/ff1/agent/` — 2 files, 537 lines, score **60/100**
- `lib/server/generation/` — 7 files, 1,403 lines, score **55/100**
- `lib/server/gpu/` — 39 files, 8,855 lines, score **55/100**
- `lib/server/graph/` — 83 files, 17,506 lines, score **65/100**
- `lib/server/grpc/` — 19 files, 5,940 lines, score **55/100**
- `lib/server/health/` — 1 files, 268 lines, score **40/100**
- `lib/server/helpers/` — 2 files, 341 lines, score **60/100**
- `lib/server/hyperrag/` — 5 files, 881 lines, score **60/100**
- `lib/server/ingest/` — 13 files, 2,893 lines, score **55/100**
- `lib/server/integrations/` — 1 files, 279 lines, score **60/100**
- `lib/server/ldr/` — 7 files, 1,486 lines, score **40/100**
- `lib/server/llm/` — 15 files, 2,372 lines, score **40/100**
- `lib/server/ml/` — 26 files, 6,105 lines, score **55/100**
- `lib/server/models/` — 2 files, 328 lines, score **60/100**
- `lib/server/nlp/` — 7 files, 2,071 lines, score **60/100**
- `lib/server/notifications/` — 1 files, 212 lines, score **60/100**
- `lib/server/ocr/` — 3 files, 556 lines, score **60/100**
- `lib/server/qdrant/` — 2 files, 200 lines, score **60/100**
- `lib/server/queue/` — 55 files, 11,007 lines, score **60/100**
- `lib/server/reconstruction/` — 40 files, 4,296 lines, score **60/100**
- `lib/server/research/` — 16 files, 1,756 lines, score **60/100**
- `lib/server/retrieval/` — 321 files, 69,769 lines, score **45/100**
- `lib/server/router/` — 11 files, 2,127 lines, score **45/100**
- `lib/server/routes/` — 1 files, 85 lines, score **50/100**
- `lib/server/search/` — 39 files, 6,476 lines, score **45/100**
- `lib/server/security/` — 7 files, 338 lines, score **60/100**
- `lib/server/services/error-analysis/` — 17 files, 4,816 lines, score **60/100**
- `lib/server/services/knowledge-search/` — 15 files, 5,619 lines, score **40/100**
- `lib/server/streaming/` — 6 files, 849 lines, score **60/100**
- `lib/server/tasks/` — 6 files, 1,700 lines, score **55/100**
- `lib/server/tools/handlers/` — 11 files, 1,494 lines, score **60/100**
- `lib/server/vector/` — 41 files, 8,182 lines, score **55/100**
- `lib/server/wiki/` — 9 files, 2,164 lines, score **60/100**
- `lib/server/workers/` — 17 files, 3,827 lines, score **60/100**
- `lib/services/` — 6 files, 761 lines, score **60/100**
- `lib/shims/` — 11 files, 1,248 lines, score **60/100**
- `lib/stores/` — 17 files, 3,150 lines, score **60/100**
- `lib/stores/unified/` — 7 files, 1,340 lines, score **60/100**
- `lib/utils/` — 57 files, 8,270 lines, score **45/100**
- `lib/webgpu/` — 31 files, 7,549 lines, score **60/100**
- `mcp/` — 73 files, 30,138 lines, score **65/100**
- `mcp/tools/` — 11 files, 3,720 lines, score **60/100**
- `routes/(admin)/error-brain/components/` — 3 files, 634 lines, score **50/100**
- `routes/(app)/acp/` — 1 files, 616 lines, score **50/100**
- `routes/(app)/admin/all-routes/` — 4 files, 2,765 lines, score **60/100**
- `routes/(app)/admin/ast-topology/` — 3 files, 844 lines, score **60/100**
- `routes/(app)/admin/atlas/` — 6 files, 3,138 lines, score **60/100**
- `routes/(app)/admin/batch-embeddings/` — 2 files, 407 lines, score **60/100**
- `routes/(app)/admin/case-graph/` — 2 files, 662 lines, score **60/100**
- `routes/(app)/admin/codebase-graph/` — 1 files, 866 lines, score **50/100**
- `routes/(app)/admin/codebase-viewer/` — 3 files, 674 lines, score **60/100**
- `routes/(app)/admin/component-analysis/` — 2 files, 878 lines, score **60/100**
- `routes/(app)/admin/dev-tools/` — 2 files, 1,378 lines, score **40/100**
- `routes/(app)/admin/domain-calibration/` — 1 files, 36 lines, score **60/100**
- `routes/(app)/admin/error-analysis/` — 2 files, 260 lines, score **60/100**
- `routes/(app)/admin/explorer/` — 2 files, 800 lines, score **50/100**
- `routes/(app)/admin/face-gallery/` — 2 files, 975 lines, score **60/100**
- `routes/(app)/admin/kag-notebook/` — 2 files, 335 lines, score **60/100**
- `routes/(app)/admin/library/` — 2 files, 884 lines, score **40/100**
- `routes/(app)/admin/onnx-gpu-test/` — 2 files, 566 lines, score **55/100**
- `routes/(app)/admin/phase7-monitor/` — 1 files, 213 lines, score **50/100**
- `routes/(app)/admin/phase89/` — 2 files, 1,726 lines, score **60/100**
- `routes/(app)/admin/qlora-training/` — 2 files, 375 lines, score **60/100**
- `routes/(app)/admin/topology/` — 1 files, 664 lines, score **50/100**
- `routes/(app)/analytics/` — 3 files, 2,432 lines, score **60/100**
- `routes/(app)/citations/` — 3 files, 1,679 lines, score **60/100**
- `routes/(app)/citations/[...label]/` — 2 files, 91 lines, score **60/100**
- `routes/(app)/code-intel/research/` — 1 files, 229 lines, score **50/100**
- `routes/(app)/code-intel/subagents/` — 1 files, 344 lines, score **50/100**
- `routes/(app)/codebase-graph/` — 3 files, 584 lines, score **50/100**
- `routes/(app)/codebase-graph/fast-ast/` — 2 files, 412 lines, score **60/100**
- `routes/(app)/command-center/codebase/` — 1 files, 662 lines, score **50/100**
- `routes/(app)/demos/agentic-errors/` — 3 files, 489 lines, score **50/100**
- `routes/(app)/demos/codebase-graph/` — 1 files, 268 lines, score **50/100**
- `routes/(app)/demos/courtroom-studio/` — 1 files, 448 lines, score **50/100**
- `routes/(app)/demos/crime-reconstruction/` — 2 files, 1,126 lines, score **40/100**
- `routes/(app)/demos/investigate/` — 1 files, 675 lines, score **45/100**
- `routes/(app)/demos/nes-strategy-guide/` — 5 files, 437 lines, score **40/100**
- `routes/(app)/demos/phantom-code-lab/` — 2 files, 168 lines, score **60/100**
- `routes/(app)/demos/scene-intent-2d/` — 4 files, 1,010 lines, score **60/100**
- `routes/(app)/demos/webgpu-showcase/` — 2 files, 881 lines, score **55/100**
- `routes/(app)/global-search/` — 2 files, 2,583 lines, score **60/100**
- `routes/(app)/indexing/` — 1 files, 966 lines, score **50/100**
- `routes/(app)/legal-corpus/` — 4 files, 1,275 lines, score **60/100**
- `routes/(app)/legal-corpus/[id]/` — 3 files, 2,166 lines, score **60/100**
- `routes/(app)/library/corpus/` — 2 files, 808 lines, score **60/100**
- `routes/(app)/library/glossary/` — 2 files, 796 lines, score **60/100**
- `routes/(app)/persons-of-interest/` — 3 files, 1,971 lines, score **60/100**
- `routes/(app)/persons-of-interest/[id]/` — 3 files, 1,025 lines, score **60/100**
- `routes/(app)/reports/` — 1 files, 473 lines, score **50/100**
- `routes/(app)/reports/new/` — 1 files, 936 lines, score **50/100**
- `routes/(app)/studio/` — 1 files, 259 lines, score **50/100**
- `routes/api/` — 1 files, 82 lines, score **50/100**
- `routes/api/acp/service-ports/` — 1 files, 128 lines, score **60/100**
- `routes/api/agent/` — 4 files, 398 lines, score **50/100**
- `routes/api/agentic-events/` — 2 files, 80 lines, score **50/100**
- `routes/api/browser-context/snapshot/` — 2 files, 178 lines, score **60/100**
- `routes/api/cartridge/upsert-receipt/` — 2 files, 69 lines, score **60/100**
- `routes/api/codebase-index/couchdb-pagerank/` — 1 files, 208 lines, score **60/100**
- `routes/api/codeintel/semantic-health/` — 2 files, 416 lines, score **60/100**
- `routes/api/graph/colab-export/` — 1 files, 659 lines, score **60/100**
- `routes/api/graphify/status/` — 1 files, 231 lines, score **60/100**
- `routes/api/health/obsidian/` — 1 files, 93 lines, score **60/100**
- `routes/api/llm/gemma4-chat-clean/` — 2 files, 196 lines, score **60/100**
- `routes/api/metrics/` — 1 files, 84 lines, score **60/100**
- `routes/api/metrics/retrieval/` — 2 files, 68 lines, score **60/100**
- `routes/api/opencode-dispatch/` — 1 files, 410 lines, score **60/100**
- `routes/api/retrieval/dual-lane/` — 1 files, 212 lines, score **60/100**
- `routes/api/sse/[id]/` — 2 files, 504 lines, score **60/100**
- `routes/api/vlm/status/` — 1 files, 53 lines, score **60/100**
- `routes/atlas/library/` — 2 files, 437 lines, score **60/100**
- `routes/debug/upload/` — 1 files, 198 lines, score **50/100**
- `stores/` — 1 files, 47 lines, score **60/100**


### 🟢 Good — production-ready (1137)

- `./` — 21 files, 4,976 lines, score **75/100**
- `lib/agent/` — 9 files, 947 lines, score **80/100**
- `lib/agent/tools/` — 12 files, 1,053 lines, score **100/100**
- `lib/ai/` — 56 files, 6,382 lines, score **80/100**
- `lib/ai/e2b/` — 5 files, 763 lines, score **75/100**
- `lib/ai/onnx/` — 7 files, 907 lines, score **80/100**
- `lib/analytics/` — 2 files, 18 lines, score **80/100**
- `lib/atlas/` — 2 files, 1,026 lines, score **100/100**
- `lib/cache/__tests__/` — 1 files, 389 lines, score **70/100**
- `lib/canvas/` — 1 files, 15 lines, score **80/100**
- `lib/character-animation/` — 6 files, 893 lines, score **80/100**
- `lib/characters/` — 6 files, 3,013 lines, score **80/100**
- `lib/client/atlas/visualization/` — 1 files, 17 lines, score **80/100**
- `lib/client/db/` — 1 files, 91 lines, score **80/100**
- `lib/client/scenes/` — 4 files, 476 lines, score **80/100**
- `lib/client/video-editor/` — 5 files, 674 lines, score **80/100**
- `lib/components/agentic/__tests__/` — 1 files, 687 lines, score **70/100**
- `lib/components/ai/CaseScoringDashboard/` — 1 files, 47 lines, score **70/100**
- `lib/components/canvas/` — 7 files, 2,433 lines, score **75/100**
- `lib/components/canvas/hybrid/` — 1 files, 50 lines, score **80/100**
- `lib/components/case/` — 3 files, 682 lines, score **70/100**
- `lib/components/demos/` — 1 files, 359 lines, score **70/100**
- `lib/components/editors/` — 1 files, 55 lines, score **70/100**
- `lib/components/evidence/` — 91 files, 41,330 lines, score **75/100**
- `lib/components/forms/` — 8 files, 4,371 lines, score **70/100**
- `lib/components/glyphs/` — 2 files, 67 lines, score **80/100**
- `lib/components/intent/` — 1 files, 75 lines, score **70/100**
- `lib/components/library/reader/` — 1 files, 70 lines, score **70/100**
- `lib/components/nes/` — 1 files, 185 lines, score **70/100**
- `lib/components/poi/` — 12 files, 3,345 lines, score **80/100**
- `lib/components/reconstruction/` — 8 files, 2,711 lines, score **70/100**
- `lib/components/reports/` — 1 files, 280 lines, score **70/100**
- `lib/components/research/` — 1 files, 573 lines, score **70/100**
- `lib/components/scene/` — 3 files, 306 lines, score **70/100**
- `lib/components/shells/` — 4 files, 832 lines, score **70/100**
- `lib/components/source-validation/` — 4 files, 1,092 lines, score **70/100**
- `lib/components/subcomponents/` — 1 files, 67 lines, score **70/100**
- `lib/components/terminal/` — 1 files, 235 lines, score **70/100**
- `lib/components/ui/alert-dialog/` — 14 files, 650 lines, score **80/100**
- `lib/components/ui/avatar/` — 5 files, 236 lines, score **70/100**
- `lib/components/ui/badge/` — 3 files, 126 lines, score **70/100**
- `lib/components/ui/bits/` — 5 files, 434 lines, score **80/100**
- `lib/components/ui/button/` — 2 files, 44 lines, score **70/100**
- `lib/components/ui/card/` — 8 files, 256 lines, score **70/100**
- `lib/components/ui/core/` — 2 files, 69 lines, score **70/100**
- `lib/components/ui/dialog/` — 13 files, 753 lines, score **80/100**
- `lib/components/ui/dropdown/` — 1 files, 207 lines, score **70/100**
- `lib/components/ui/enhanced/` — 1 files, 37 lines, score **80/100**
- `lib/components/ui/gaming/` — 1 files, 58 lines, score **80/100**
- `lib/components/ui/input/` — 4 files, 266 lines, score **70/100**
- `lib/components/ui/label/` — 3 files, 69 lines, score **70/100**
- `lib/components/ui/modal/` — 2 files, 69 lines, score **70/100**
- `lib/components/ui/modular/` — 2 files, 408 lines, score **80/100**
- `lib/components/ui/progress/` — 5 files, 255 lines, score **70/100**
- `lib/components/ui/QuickActionButton/` — 1 files, 60 lines, score **70/100**
- `lib/components/ui/radio/` — 1 files, 199 lines, score **70/100**
- `lib/components/ui/scrollarea/` — 2 files, 61 lines, score **70/100**
- `lib/components/ui/search/` — 1 files, 27 lines, score **70/100**
- `lib/components/ui/select/` — 5 files, 166 lines, score **70/100**
- `lib/components/ui/StatsCard/` — 1 files, 50 lines, score **70/100**
- `lib/components/ui/table/` — 8 files, 220 lines, score **70/100**
- `lib/components/ui/tabs/` — 9 files, 612 lines, score **80/100**
- `lib/components/ui/textarea/` — 2 files, 37 lines, score **70/100**
- `lib/components/ui/user/` — 1 files, 27 lines, score **70/100**
- `lib/components/visualization/` — 1 files, 103 lines, score **70/100**
- `lib/components/yorha/_simulations/` — 6 files, 2,198 lines, score **70/100**
- `lib/components/yorha/cases/` — 3 files, 423 lines, score **70/100**
- `lib/components/yorha/evidence/` — 4 files, 671 lines, score **70/100**
- `lib/config/` — 13 files, 1,953 lines, score **100/100**
- `lib/contracts/` — 3 files, 240 lines, score **100/100**
- `lib/courtroom/` — 77 files, 8,432 lines, score **80/100**
- `lib/courtroom/n64/` — 7 files, 594 lines, score **80/100**
- `lib/courtroom/runtime/` — 13 files, 1,021 lines, score **80/100**
- `lib/data/` — 3 files, 1,374 lines, score **80/100**
- `lib/db/` — 4 files, 770 lines, score **80/100**
- `lib/db/queries/` — 3 files, 907 lines, score **80/100**
- `lib/db/schema/` — 6 files, 910 lines, score **80/100**
- `lib/demos/` — 3 files, 1,332 lines, score **80/100**
- `lib/env/` — 2 files, 27 lines, score **80/100**
- `lib/evidence/video/` — 1 files, 268 lines, score **80/100**
- `lib/features/evidence-command-center/` — 5 files, 435 lines, score **70/100**
- `lib/generated/proto/` — 10 files, 38,220 lines, score **80/100**
- `lib/icons/yorha/` — 15 files, 572 lines, score **80/100**
- `lib/indexing/` — 2 files, 195 lines, score **80/100**
- `lib/intent/` — 1 files, 239 lines, score **80/100**
- `lib/mcp/` — 3 files, 53 lines, score **80/100**
- `lib/messaging/` — 1 files, 168 lines, score **80/100**
- `lib/n64-fsm/` — 5 files, 833 lines, score **80/100**
- `lib/phase72/` — 1 files, 394 lines, score **80/100**
- `lib/reconstruction/` — 58 files, 10,354 lines, score **100/100**
- `lib/runtime-cache/` — 6 files, 458 lines, score **80/100**
- `lib/scene/` — 7 files, 1,603 lines, score **100/100**
- `lib/scene-composer/` — 2 files, 319 lines, score **80/100**
- `lib/scene/procedural/parent-atlas-east-quay-case-v1/` — 6 files, 359 lines, score **100/100**
- `lib/scene/procedural/parent-atlas-face-primitives-v1/` — 6 files, 470 lines, score **80/100**
- `lib/schemas/` — 9 files, 1,778 lines, score **95/100**
- `lib/server/` — 118 files, 21,151 lines, score **75/100**
- `lib/server/__tests__/` — 1 files, 43 lines, score **70/100**
- `lib/server/ace/cache/` — 2 files, 48 lines, score **80/100**
- `lib/server/ace/consumer/` — 2 files, 89 lines, score **70/100**
- `lib/server/ace/context/` — 2 files, 235 lines, score **100/100**
- `lib/server/ace/contracts/` — 4 files, 38 lines, score **80/100**
- `lib/server/ace/features/` — 10 files, 1,452 lines, score **100/100**
- `lib/server/ace/providers/` — 2 files, 27 lines, score **80/100**
- `lib/server/ace/ranking/` — 3 files, 186 lines, score **100/100**
- `lib/server/ace/state/` — 3 files, 313 lines, score **100/100**
- `lib/server/ace/tokenizer/` — 2 files, 32 lines, score **80/100**
- `lib/server/ace/tools/` — 2 files, 236 lines, score **100/100**
- `lib/server/ace/transport/` — 3 files, 291 lines, score **100/100**
- `lib/server/ace/vector/` — 2 files, 4 lines, score **70/100**
- `lib/server/acp/` — 12 files, 2,940 lines, score **80/100**
- `lib/server/acp/tools/` — 1 files, 331 lines, score **80/100**
- `lib/server/agent/tools/` — 9 files, 1,854 lines, score **80/100**
- `lib/server/agentic/` — 2 files, 196 lines, score **80/100**
- `lib/server/agents/` — 8 files, 1,003 lines, score **100/100**
- `lib/server/agents-md/` — 3 files, 439 lines, score **100/100**
- `lib/server/agents/regen/` — 4 files, 835 lines, score **80/100**
- `lib/server/agui/` — 4 files, 485 lines, score **100/100**
- `lib/server/ai/__tests__/` — 4 files, 615 lines, score **70/100**
- `lib/server/ai/error-agent/` — 19 files, 2,708 lines, score **80/100**
- `lib/server/ai/subagents/` — 1 files, 115 lines, score **80/100**
- `lib/server/ai/tools/` — 2 files, 174 lines, score **80/100**
- `lib/server/analytics/` — 27 files, 3,502 lines, score **80/100**
- `lib/server/api/` — 3 files, 651 lines, score **80/100**
- `lib/server/ast/` — 2 files, 403 lines, score **80/100**
- `lib/server/atlas/acquisition/` — 6 files, 1,070 lines, score **100/100**
- `lib/server/atlas/adapters/` — 3 files, 396 lines, score **100/100**
- `lib/server/atlas/admission/` — 6 files, 969 lines, score **80/100**
- `lib/server/atlas/agentic/` — 32 files, 7,661 lines, score **80/100**
- `lib/server/atlas/agentic-file-compiler/` — 76 files, 5,738 lines, score **100/100**
- `lib/server/atlas/ai/` — 3 files, 761 lines, score **80/100**
- `lib/server/atlas/analysis/` — 2 files, 258 lines, score **100/100**
- `lib/server/atlas/authorization/` — 9 files, 1,856 lines, score **100/100**
- `lib/server/atlas/autoresearch/` — 4 files, 525 lines, score **100/100**
- `lib/server/atlas/board/` — 22 files, 3,447 lines, score **75/100**
- `lib/server/atlas/cache/` — 38 files, 7,768 lines, score **95/100**
- `lib/server/atlas/classification/` — 35 files, 3,987 lines, score **100/100**
- `lib/server/atlas/code-archaeology/` — 4 files, 815 lines, score **100/100**
- `lib/server/atlas/context/` — 51 files, 7,122 lines, score **80/100**
- `lib/server/atlas/contracts/` — 147 files, 18,478 lines, score **95/100**
- `lib/server/atlas/daily/` — 4 files, 295 lines, score **80/100**
- `lib/server/atlas/envelope/` — 2 files, 514 lines, score **80/100**
- `lib/server/atlas/evidence/` — 4 files, 550 lines, score **100/100**
- `lib/server/atlas/execution/` — 47 files, 9,205 lines, score **80/100**
- `lib/server/atlas/feature-labels/` — 2 files, 314 lines, score **80/100**
- `lib/server/atlas/features/` — 56 files, 10,784 lines, score **100/100**
- `lib/server/atlas/fsm/` — 9 files, 2,687 lines, score **80/100**
- `lib/server/atlas/function-registry/` — 16 files, 3,119 lines, score **100/100**
- `lib/server/atlas/geometry/` — 2 files, 223 lines, score **100/100**
- `lib/server/atlas/gpu/` — 17 files, 1,804 lines, score **80/100**
- `lib/server/atlas/graphrag/` — 3 files, 336 lines, score **80/100**
- `lib/server/atlas/hardware/` — 1 files, 88 lines, score **80/100**
- `lib/server/atlas/helpers/` — 3 files, 207 lines, score **80/100**
- `lib/server/atlas/identity/` — 81 files, 9,589 lines, score **100/100**
- `lib/server/atlas/indexing/` — 85 files, 16,378 lines, score **100/100**
- `lib/server/atlas/ingest/` — 4 files, 764 lines, score **100/100**
- `lib/server/atlas/integration/` — 36 files, 6,247 lines, score **100/100**
- `lib/server/atlas/kernel/` — 8 files, 1,190 lines, score **100/100**
- `lib/server/atlas/knowledge/` — 9 files, 885 lines, score **100/100**
- `lib/server/atlas/language/` — 23 files, 4,463 lines, score **100/100**
- `lib/server/atlas/lineage/` — 9 files, 1,027 lines, score **100/100**
- `lib/server/atlas/materializers/` — 2 files, 274 lines, score **80/100**
- `lib/server/atlas/merkle/` — 5 files, 323 lines, score **80/100**
- `lib/server/atlas/neural/` — 14 files, 1,669 lines, score **100/100**
- `lib/server/atlas/neural-routing/` — 21 files, 2,452 lines, score **100/100**
- `lib/server/atlas/oaklib/` — 2 files, 278 lines, score **100/100**
- `lib/server/atlas/ontology/` — 1 files, 66 lines, score **100/100**
- `lib/server/atlas/openspec-board/` — 27 files, 4,930 lines, score **80/100**
- `lib/server/atlas/operations/` — 4 files, 671 lines, score **100/100**
- `lib/server/atlas/orchestration/` — 16 files, 3,119 lines, score **95/100**
- `lib/server/atlas/pipeline/` — 2 files, 356 lines, score **100/100**
- `lib/server/atlas/policy/` — 70 files, 5,654 lines, score **100/100**
- `lib/server/atlas/prefill/` — 22 files, 3,280 lines, score **80/100**
- `lib/server/atlas/procedural/` — 3 files, 371 lines, score **80/100**
- `lib/server/atlas/projections/` — 6 files, 1,355 lines, score **100/100**
- `lib/server/atlas/ranking/` — 18 files, 2,939 lines, score **100/100**
- `lib/server/atlas/recommendation/` — 7 files, 1,123 lines, score **100/100**
- `lib/server/atlas/recommendations/` — 18 files, 2,446 lines, score **100/100**
- `lib/server/atlas/rendering/` — 2 files, 394 lines, score **100/100**
- `lib/server/atlas/representation/` — 4 files, 579 lines, score **100/100**
- `lib/server/atlas/representations/` — 2 files, 369 lines, score **100/100**
- `lib/server/atlas/research/` — 9 files, 716 lines, score **100/100**
- `lib/server/atlas/residency/` — 17 files, 2,224 lines, score **100/100**
- `lib/server/atlas/rlm/` — 8 files, 618 lines, score **80/100**
- `lib/server/atlas/routing/` — 3 files, 894 lines, score **80/100**
- `lib/server/atlas/runtime/` — 21 files, 2,852 lines, score **100/100**
- `lib/server/atlas/sampling/` — 2 files, 77 lines, score **100/100**
- `lib/server/atlas/scenes/` — 4 files, 373 lines, score **100/100**
- `lib/server/atlas/semantic/` — 4 files, 990 lines, score **100/100**
- `lib/server/atlas/spectral/` — 5 files, 488 lines, score **100/100**
- `lib/server/atlas/streaming/` — 1 files, 48 lines, score **100/100**
- `lib/server/atlas/summary/` — 7 files, 808 lines, score **100/100**
- `lib/server/atlas/supervisor/` — 2 files, 621 lines, score **80/100**
- `lib/server/atlas/taxonomy/` — 10 files, 1,888 lines, score **100/100**
- `lib/server/atlas/telemetry/` — 2 files, 337 lines, score **80/100**
- `lib/server/atlas/temporal/` — 13 files, 2,302 lines, score **100/100**
- `lib/server/atlas/tensors/` — 99 files, 11,912 lines, score **100/100**
- `lib/server/atlas/topology/` — 3 files, 719 lines, score **100/100**
- `lib/server/atlas/tournament/` — 5 files, 1,207 lines, score **100/100**
- `lib/server/atlas/training/` — 6 files, 788 lines, score **100/100**
- `lib/server/atlas/transport/` — 5 files, 1,563 lines, score **100/100**
- `lib/server/atlas/vector/` — 4 files, 286 lines, score **80/100**
- `lib/server/atlas/visualization/` — 1 files, 80 lines, score **100/100**
- `lib/server/atlas/workflow/` — 14 files, 4,280 lines, score **100/100**
- `lib/server/atlas/workspace/` — 23 files, 3,537 lines, score **100/100**
- `lib/server/audit/` — 3 files, 1,233 lines, score **80/100**
- `lib/server/cache/` — 54 files, 12,997 lines, score **80/100**
- `lib/server/cartridge/` — 8 files, 1,863 lines, score **80/100**
- `lib/server/chat/` — 3 files, 235 lines, score **80/100**
- `lib/server/chrrom/` — 3 files, 408 lines, score **80/100**
- `lib/server/classifier/` — 9 files, 593 lines, score **80/100**
- `lib/server/clients/` — 1 files, 26 lines, score **80/100**
- `lib/server/codeintel/` — 1 files, 498 lines, score **80/100**
- `lib/server/concurrency/` — 5 files, 1,101 lines, score **100/100**
- `lib/server/connections/` — 1 files, 342 lines, score **80/100**
- `lib/server/couchdb/` — 3 files, 534 lines, score **80/100**
- `lib/server/courtroom/` — 4 files, 665 lines, score **100/100**
- `lib/server/data/` — 2 files, 459 lines, score **80/100**
- `lib/server/db/` — 92 files, 16,977 lines, score **75/100**
- `lib/server/db/archived-schemas/` — 11 files, 546 lines, score **80/100**
- `lib/server/db/schema/` — 155 files, 11,507 lines, score **100/100**
- `lib/server/dispatch/` — 3 files, 1,143 lines, score **95/100**
- `lib/server/embedding/` — 49 files, 6,721 lines, score **80/100**
- `lib/server/embeddings/` — 5 files, 640 lines, score **80/100**
- `lib/server/engagement/` — 1 files, 440 lines, score **80/100**
- `lib/server/engram/` — 1 files, 198 lines, score **100/100**
- `lib/server/enrichment/` — 1 files, 226 lines, score **80/100**
- `lib/server/env/` — 1 files, 10 lines, score **80/100**
- `lib/server/error-brain/transport/` — 6 files, 271 lines, score **80/100**
- `lib/server/evidence/services/` — 4 files, 108 lines, score **80/100**
- `lib/server/evidence/synthesis/` — 12 files, 2,169 lines, score **80/100**
- `lib/server/evidence/video/` — 9 files, 2,624 lines, score **80/100**
- `lib/server/execution/` — 2 files, 94 lines, score **100/100**
- `lib/server/executor/` — 2 files, 310 lines, score **80/100**
- `lib/server/features/ai/` — 1 files, 84 lines, score **70/100**
- `lib/server/features/codebase-intel/` — 1 files, 5 lines, score **70/100**
- `lib/server/features/evidence/` — 4 files, 1,533 lines, score **95/100**
- `lib/server/features/identity/` — 1 files, 2 lines, score **70/100**
- `lib/server/features/legal-corpus/` — 1 files, 5 lines, score **70/100**
- `lib/server/features/observability/` — 9 files, 3,232 lines, score **80/100**
- `lib/server/ff1/` — 2 files, 270 lines, score **80/100**
- `lib/server/ff1/audit/` — 1 files, 236 lines, score **80/100**
- `lib/server/ff1/cli/` — 2 files, 401 lines, score **70/100**
- `lib/server/ff1/graph/` — 1 files, 153 lines, score **80/100**
- `lib/server/ff1/storage/` — 1 files, 250 lines, score **80/100**
- `lib/server/files/` — 1 files, 79 lines, score **80/100**
- `lib/server/fixer/` — 1 files, 329 lines, score **80/100**
- `lib/server/glyph/` — 2 files, 170 lines, score **80/100**
- `lib/server/graph/__tests__/` — 1 files, 78 lines, score **70/100**
- `lib/server/grpc/generated/` — 14 files, 293 lines, score **80/100**
- `lib/server/hypergraph/` — 6 files, 1,129 lines, score **80/100**
- `lib/server/identity/` — 1 files, 43 lines, score **80/100**
- `lib/server/image/` — 1 files, 97 lines, score **80/100**
- `lib/server/indexer/` — 29 files, 6,867 lines, score **80/100**
- `lib/server/indexer/pipeline/` — 3 files, 357 lines, score **80/100**
- `lib/server/indexer/workers/` — 1 files, 145 lines, score **80/100**
- `lib/server/inference/` — 10 files, 2,867 lines, score **80/100**
- `lib/server/init/` — 1 files, 105 lines, score **80/100**
- `lib/server/investigation/` — 8 files, 1,618 lines, score **100/100**
- `lib/server/kag/` — 1 files, 68 lines, score **80/100**
- `lib/server/kb/` — 11 files, 1,740 lines, score **80/100**
- `lib/server/labels/` — 6 files, 899 lines, score **100/100**
- `lib/server/langextract/` — 4 files, 779 lines, score **80/100**
- `lib/server/langgraph/` — 3 files, 309 lines, score **80/100**
- `lib/server/langgraph/cache/` — 1 files, 67 lines, score **80/100**
- `lib/server/langgraph/dispatcher-nodes/` — 14 files, 925 lines, score **80/100**
- `lib/server/learning/` — 3 files, 631 lines, score **80/100**
- `lib/server/legal/` — 11 files, 1,507 lines, score **80/100**
- `lib/server/library/` — 7 files, 1,132 lines, score **80/100**
- `lib/server/library-registry/` — 3 files, 173 lines, score **80/100**
- `lib/server/llm-synthesis/` — 1 files, 126 lines, score **80/100**
- `lib/server/llms/` — 1 files, 53 lines, score **80/100**
- `lib/server/mcp/` — 22 files, 3,054 lines, score **80/100**
- `lib/server/memory/` — 7 files, 920 lines, score **80/100**
- `lib/server/middleware/` — 4 files, 693 lines, score **100/100**
- `lib/server/minio/` — 2 files, 314 lines, score **80/100**
- `lib/server/observability/` — 29 files, 4,198 lines, score **75/100**
- `lib/server/obsidian/` — 2 files, 386 lines, score **80/100**
- `lib/server/okf/` — 1 files, 509 lines, score **100/100**
- `lib/server/ontology/` — 2 files, 345 lines, score **100/100**
- `lib/server/opencode/` — 4 files, 512 lines, score **80/100**
- `lib/server/optimize/` — 1 files, 205 lines, score **80/100**
- `lib/server/orchestrators/` — 1 files, 39 lines, score **80/100**
- `lib/server/packet/` — 2 files, 379 lines, score **75/100**
- `lib/server/packets/` — 2 files, 115 lines, score **100/100**
- `lib/server/parent-atlas/precall/` — 4 files, 358 lines, score **100/100**
- `lib/server/pdf/` — 3 files, 389 lines, score **80/100**
- `lib/server/pgai/` — 3 files, 61 lines, score **80/100**
- `lib/server/phase72/` — 3 files, 185 lines, score **80/100**
- `lib/server/phase78/` — 1 files, 402 lines, score **80/100**
- `lib/server/pipeline/` — 3 files, 524 lines, score **80/100**
- `lib/server/policy/` — 1 files, 135 lines, score **80/100**
- `lib/server/rag/` — 7 files, 542 lines, score **80/100**
- `lib/server/rate-limit/` — 2 files, 320 lines, score **80/100**
- `lib/server/reconstruction/behaviour-training/` — 2 files, 318 lines, score **100/100**
- `lib/server/reconstruction/case-reasoning/` — 4 files, 665 lines, score **100/100**
- `lib/server/reconstruction/fixtures/` — 6 files, 673 lines, score **100/100**
- `lib/server/redis/` — 1 files, 26 lines, score **80/100**
- `lib/server/rendering/` — 2 files, 158 lines, score **80/100**
- `lib/server/reports/` — 1 files, 113 lines, score **80/100**
- `lib/server/representations/` — 2 files, 742 lines, score **80/100**
- `lib/server/retrieval/adapters/` — 11 files, 1,003 lines, score **80/100**
- `lib/server/rg-atlas/` — 10 files, 782 lines, score **80/100**
- `lib/server/rlm/` — 2 files, 640 lines, score **80/100**
- `lib/server/routing/` — 1 files, 220 lines, score **80/100**
- `lib/server/scene/` — 2 files, 178 lines, score **80/100**
- `lib/server/scene-markers/` — 9 files, 1,234 lines, score **80/100**
- `lib/server/scoring/` — 1 files, 54 lines, score **80/100**
- `lib/server/semantic-contracts/` — 1 files, 250 lines, score **80/100**
- `lib/server/semantic-loop/` — 1 files, 381 lines, score **80/100**
- `lib/server/serialization/` — 4 files, 725 lines, score **80/100**
- `lib/server/services/` — 6 files, 1,261 lines, score **80/100**
- `lib/server/simulation/` — 2 files, 478 lines, score **80/100**
- `lib/server/splat/` — 4 files, 233 lines, score **80/100**
- `lib/server/startup/` — 1 files, 115 lines, score **80/100**
- `lib/server/storage/` — 7 files, 527 lines, score **100/100**
- `lib/server/telemetry/` — 26 files, 3,576 lines, score **100/100**
- `lib/server/tensor/` — 2 files, 471 lines, score **80/100**
- `lib/server/token-map/` — 6 files, 744 lines, score **80/100**
- `lib/server/tools/` — 2 files, 547 lines, score **100/100**
- `lib/server/topology/` — 17 files, 3,637 lines, score **80/100**
- `lib/server/trace/` — 1 files, 344 lines, score **80/100**
- `lib/server/training/` — 1 files, 111 lines, score **80/100**
- `lib/server/trpc/` — 4 files, 445 lines, score **100/100**
- `lib/server/trpc/procedures/` — 1 files, 238 lines, score **100/100**
- `lib/server/trpc/routers/` — 10 files, 978 lines, score **100/100**
- `lib/server/types/` — 14 files, 1,647 lines, score **80/100**
- `lib/server/unified/` — 1 files, 287 lines, score **80/100**
- `lib/server/unknown/` — 4 files, 2,087 lines, score **100/100**
- `lib/server/utils/` — 19 files, 1,400 lines, score **100/100**
- `lib/server/validation/` — 2 files, 403 lines, score **100/100**
- `lib/server/web/` — 2 files, 140 lines, score **80/100**
- `lib/server/workflows/` — 6 files, 1,333 lines, score **80/100**
- `lib/shared/` — 17 files, 1,792 lines, score **100/100**
- `lib/shared/schemas/` — 1 files, 32 lines, score **80/100**
- `lib/shared/types/` — 1 files, 14 lines, score **80/100**
- `lib/snes/` — 2 files, 197 lines, score **80/100**
- `lib/spatial/` — 2 files, 507 lines, score **80/100**
- `lib/splat/` — 104 files, 12,820 lines, score **100/100**
- `lib/splat/scene-ontology/` — 4 files, 862 lines, score **80/100**
- `lib/state/` — 1 files, 8 lines, score **80/100**
- `lib/stores/dashboard/` — 3 files, 661 lines, score **80/100**
- `lib/test-utils/` — 1 files, 11 lines, score **80/100**
- `lib/types/` — 59 files, 7,540 lines, score **80/100**
- `lib/workers/` — 12 files, 2,369 lines, score **75/100**
- `mcp/zod-to-json-schema-bridge/` — 1 files, 88 lines, score **90/100**
- `routes/` — 6 files, 3,056 lines, score **80/100**
- `routes/(analysis)/` — 2 files, 81 lines, score **80/100**
- `routes/(analysis)@/` — 2 files, 81 lines, score **80/100**
- `routes/(analysis)@/audio-analysis/[evidenceId]/` — 2 files, 838 lines, score **80/100**
- `routes/(analysis)@/document-analysis/[evidenceId]/` — 2 files, 801 lines, score **80/100**
- `routes/(analysis)@/video-analysis/[evidenceId]/` — 2 files, 1,000 lines, score **80/100**
- `routes/(analysis)/audio-analysis/[evidenceId]/` — 2 files, 929 lines, score **80/100**
- `routes/(analysis)/document-analysis/[evidenceId]/` — 2 files, 935 lines, score **80/100**
- `routes/(analysis)/video-analysis/[evidenceId]/` — 4 files, 1,343 lines, score **80/100**
- `routes/(app)/` — 2 files, 329 lines, score **80/100**
- `routes/(app)/active-cases/` — 2 files, 1,162 lines, score **80/100**
- `routes/(app)/admin/` — 2 files, 917 lines, score **70/100**
- `routes/(app)/admin/ai-dashboard/` — 3 files, 1,315 lines, score **80/100**
- `routes/(app)/admin/batch-summaries/` — 1 files, 29 lines, score **70/100**
- `routes/(app)/admin/cache/` — 4 files, 1,172 lines, score **80/100**
- `routes/(app)/admin/chat-memory/` — 2 files, 832 lines, score **80/100**
- `routes/(app)/admin/codebase-index/` — 3 files, 406 lines, score **80/100**
- `routes/(app)/admin/deep-research/` — 2 files, 403 lines, score **80/100**
- `routes/(app)/admin/document-search/` — 2 files, 337 lines, score **100/100**
- `routes/(app)/admin/error-brain/` — 4 files, 818 lines, score **80/100**
- `routes/(app)/admin/feature-labels/` — 2 files, 110 lines, score **80/100**
- `routes/(app)/admin/gpu-demo/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/admin/gpu-evidence-graph/` — 3 files, 642 lines, score **80/100**
- `routes/(app)/admin/graphify-readiness/` — 2 files, 627 lines, score **80/100**
- `routes/(app)/admin/knowledge-base/` — 2 files, 674 lines, score **80/100**
- `routes/(app)/admin/knowledge-search/` — 2 files, 609 lines, score **80/100**
- `routes/(app)/admin/memory-inspector/` — 2 files, 335 lines, score **80/100**
- `routes/(app)/admin/phase78/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/admin/scene-studio/` — 2 files, 375 lines, score **80/100**
- `routes/(app)/admin/search-intelligence/` — 3 files, 4,596 lines, score **80/100**
- `routes/(app)/admin/telemetry/` — 1 files, 6 lines, score **70/100**
- `routes/(app)/admin/unified-indexing-studio/` — 2 files, 756 lines, score **80/100**
- `routes/(app)/admin/workflows/` — 2 files, 142 lines, score **80/100**
- `routes/(app)/ai-dashboard/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/all-routes/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/analysis-center/` — 4 files, 2,158 lines, score **100/100**
- `routes/(app)/cache-monitor/` — 1 files, 146 lines, score **70/100**
- `routes/(app)/cases/` — 6 files, 2,456 lines, score **80/100**
- `routes/(app)/cases/[id]/` — 6 files, 3,060 lines, score **80/100**
- `routes/(app)/cases/new/` — 3 files, 1,051 lines, score **100/100**
- `routes/(app)/chat/` — 2 files, 315 lines, score **80/100**
- `routes/(app)/chat/[id]/` — 2 files, 571 lines, score **80/100**
- `routes/(app)/citations/law/` — 2 files, 422 lines, score **80/100**
- `routes/(app)/code-intel/` — 2 files, 327 lines, score **80/100**
- `routes/(app)/code-intel/audit/` — 2 files, 88 lines, score **80/100**
- `routes/(app)/code-intel/clusters/` — 2 files, 91 lines, score **80/100**
- `routes/(app)/code-intel/memory/` — 2 files, 234 lines, score **80/100**
- `routes/(app)/code-intel/retrieval/` — 2 files, 386 lines, score **80/100**
- `routes/(app)/code-intel/topology/` — 2 files, 1,070 lines, score **80/100**
- `routes/(app)/code-intel/wiki/` — 2 files, 79 lines, score **80/100**
- `routes/(app)/codebase-index/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/codebase-wiki/` — 1 files, 25 lines, score **70/100**
- `routes/(app)/command-center/` — 3 files, 1,320 lines, score **80/100**
- `routes/(app)/command-center/retrieval/` — 2 files, 160 lines, score **80/100**
- `routes/(app)/dashboard/` — 2 files, 2,080 lines, score **80/100**
- `routes/(app)/deep-research/` — 2 files, 480 lines, score **100/100**
- `routes/(app)/demos/` — 3 files, 1,238 lines, score **80/100**
- `routes/(app)/demos/ace-pipeline/` — 2 files, 129 lines, score **80/100**
- `routes/(app)/demos/agent-chat/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/ai-assistant/` — 2 files, 16 lines, score **80/100**
- `routes/(app)/demos/ai-chat-test/` — 2 files, 22 lines, score **80/100**
- `routes/(app)/demos/ai-file-upload/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/ask-ai/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/bento-dashboard/` — 1 files, 324 lines, score **70/100**
- `routes/(app)/demos/bits-ui/` — 2 files, 8 lines, score **80/100**
- `routes/(app)/demos/cache/` — 2 files, 8 lines, score **80/100**
- `routes/(app)/demos/case-form/` — 2 files, 34 lines, score **80/100**
- `routes/(app)/demos/case-prediction/` — 1 files, 184 lines, score **70/100**
- `routes/(app)/demos/case-scoring/` — 2 files, 70 lines, score **70/100**
- `routes/(app)/demos/celestial-icons/` — 2 files, 528 lines, score **80/100**
- `routes/(app)/demos/chat-messages/` — 2 files, 33 lines, score **80/100**
- `routes/(app)/demos/chunks-ui/` — 1 files, 225 lines, score **70/100**
- `routes/(app)/demos/citation-tools/` — 2 files, 40 lines, score **80/100**
- `routes/(app)/demos/client-ai-chat/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/client-inference/` — 2 files, 78 lines, score **80/100**
- `routes/(app)/demos/collab-canvas/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/context-menu/` — 2 files, 49 lines, score **80/100**
- `routes/(app)/demos/contextual-chat/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/courtroom-n64/` — 1 files, 48 lines, score **70/100**
- `routes/(app)/demos/courtroom-palette-chat/` — 1 files, 378 lines, score **70/100**
- `routes/(app)/demos/courtroom-sim/` — 3 files, 1,234 lines, score **80/100**
- `routes/(app)/demos/courtroom-timeline/` — 1 files, 37 lines, score **70/100**
- `routes/(app)/demos/curfew-beach-scene/` — 2 files, 344 lines, score **80/100**
- `routes/(app)/demos/depth-relief/` — 1 files, 125 lines, score **70/100**
- `routes/(app)/demos/detective-command/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/detective-mode/` — 1 files, 34 lines, score **70/100**
- `routes/(app)/demos/dialog-wrapper/` — 2 files, 36 lines, score **80/100**
- `routes/(app)/demos/document-summarizer/` — 1 files, 12 lines, score **70/100**
- `routes/(app)/demos/embedding-stream/` — 2 files, 21 lines, score **80/100**
- `routes/(app)/demos/enhanced-upload/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/evidence-canvas/` — 2 files, 844 lines, score **80/100**
- `routes/(app)/demos/evidence-dashboard/` — 2 files, 41 lines, score **80/100**
- `routes/(app)/demos/evidence-form/` — 2 files, 16 lines, score **80/100**
- `routes/(app)/demos/gemma4-mtp/` — 2 files, 309 lines, score **70/100**
- `routes/(app)/demos/gpu-cache/` — 2 files, 10 lines, score **80/100**
- `routes/(app)/demos/gpu-pipeline/` — 2 files, 357 lines, score **80/100**
- `routes/(app)/demos/hover-card/` — 2 files, 46 lines, score **80/100**
- `routes/(app)/demos/icons/` — 1 files, 6 lines, score **70/100**
- `routes/(app)/demos/indexed-palette-check/` — 1 files, 212 lines, score **70/100**
- `routes/(app)/demos/keyboard-shortcuts/` — 2 files, 259 lines, score **80/100**
- `routes/(app)/demos/knowledge-graph/` — 1 files, 48 lines, score **70/100**
- `routes/(app)/demos/legal-layout/` — 2 files, 24 lines, score **80/100**
- `routes/(app)/demos/legal-spellbook/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/memory-palace/` — 2 files, 500 lines, score **80/100**
- `routes/(app)/demos/modals/` — 2 files, 302 lines, score **80/100**
- `routes/(app)/demos/modular-upload/` — 2 files, 43 lines, score **80/100**
- `routes/(app)/demos/morrow-bay-case-scene-e2e-01b/` — 2 files, 391 lines, score **80/100**
- `routes/(app)/demos/n64-shader/` — 1 files, 452 lines, score **70/100**
- `routes/(app)/demos/nes-bits-ui/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/demos/nes-elements/` — 1 files, 6 lines, score **70/100**
- `routes/(app)/demos/nes-graph/` — 2 files, 327 lines, score **70/100**
- `routes/(app)/demos/nes-routes/` — 2 files, 474 lines, score **70/100**
- `routes/(app)/demos/nes-toast/` — 2 files, 62 lines, score **80/100**
- `routes/(app)/demos/nier-showcase/` — 2 files, 463 lines, score **80/100**
- `routes/(app)/demos/notifications/` — 2 files, 61 lines, score **80/100**
- `routes/(app)/demos/page-layouts/` — 1 files, 765 lines, score **70/100**
- `routes/(app)/demos/particles/` — 1 files, 367 lines, score **70/100**
- `routes/(app)/demos/prosecutor-dashboard/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/rag-documents/` — 1 files, 12 lines, score **70/100**
- `routes/(app)/demos/retro-framebuffer/` — 1 files, 93 lines, score **70/100**
- `routes/(app)/demos/retro-recommendations/` — 1 files, 26 lines, score **70/100**
- `routes/(app)/demos/rich-text-editor/` — 2 files, 35 lines, score **80/100**
- `routes/(app)/demos/search-comparison/` — 1 files, 730 lines, score **70/100**
- `routes/(app)/demos/search-tools/` — 2 files, 39 lines, score **80/100**
- `routes/(app)/demos/smart-positioning/` — 1 files, 352 lines, score **70/100**
- `routes/(app)/demos/source-drawer/` — 2 files, 37 lines, score **80/100**
- `routes/(app)/demos/spotlight/` — 1 files, 242 lines, score **70/100**
- `routes/(app)/demos/spz-renderer/` — 1 files, 2,112 lines, score **70/100**
- `routes/(app)/demos/stats-panel/` — 2 files, 25 lines, score **80/100**
- `routes/(app)/demos/streaming/` — 2 files, 48 lines, score **80/100**
- `routes/(app)/demos/svelte5-components/` — 2 files, 202 lines, score **80/100**
- `routes/(app)/demos/svelte5-primitives/` — 2 files, 123 lines, score **80/100**
- `routes/(app)/demos/synthesis-chat/` — 3 files, 56 lines, score **80/100**
- `routes/(app)/demos/theory-board/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/toc-reader/` — 2 files, 30 lines, score **80/100**
- `routes/(app)/demos/ui-components/` — 2 files, 738 lines, score **80/100**
- `routes/(app)/demos/unified-dashboard/` — 1 files, 1,303 lines, score **70/100**
- `routes/(app)/demos/vector-search/` — 1 files, 14 lines, score **70/100**
- `routes/(app)/demos/webgpu-memory-palace/` — 2 files, 548 lines, score **80/100**
- `routes/(app)/demos/yorha/` — 2 files, 71 lines, score **80/100**
- `routes/(app)/demos/yorha-assistant/` — 2 files, 14 lines, score **80/100**
- `routes/(app)/demos/yorha-icons/` — 2 files, 468 lines, score **80/100**
- `routes/(app)/demos/yorha-terminal/` — 2 files, 29 lines, score **80/100**
- `routes/(app)/error-brain/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/evidence/` — 8 files, 1,204 lines, score **80/100**
- `routes/(app)/evidence-board/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/evidence-library/` — 2 files, 279 lines, score **80/100**
- `routes/(app)/evidence/analyze/` — 2 files, 685 lines, score **80/100**
- `routes/(app)/evidence/hash/` — 2 files, 643 lines, score **80/100**
- `routes/(app)/evidence/manage/` — 2 files, 197 lines, score **80/100**
- `routes/(app)/evidence/realtime/` — 3 files, 649 lines, score **80/100**
- `routes/(app)/evidence/upload/` — 2 files, 926 lines, score **80/100**
- `routes/(app)/evidenceboard/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/fictional-cases/` — 2 files, 602 lines, score **80/100**
- `routes/(app)/fictional-cases/[id]/` — 2 files, 411 lines, score **80/100**
- `routes/(app)/gpu-evidence-graph/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/knowledge/` — 1 files, 555 lines, score **70/100**
- `routes/(app)/legal-corpus-premium/` — 1 files, 1,156 lines, score **70/100**
- `routes/(app)/library/` — 3 files, 600 lines, score **80/100**
- `routes/(app)/library/[documentId]/` — 2 files, 436 lines, score **80/100**
- `routes/(app)/persons-of-interest/create/` — 2 files, 132 lines, score **100/100**
- `routes/(app)/rag-search/` — 2 files, 376 lines, score **80/100**
- `routes/(app)/recommendations/` — 2 files, 1,225 lines, score **80/100**
- `routes/(app)/reports/[id]/` — 3 files, 325 lines, score **80/100**
- `routes/(app)/simulation/` — 2 files, 1,308 lines, score **80/100**
- `routes/(app)/terminal/` — 3 files, 1,128 lines, score **80/100**
- `routes/(app)/webgpu-similarity/` — 1 files, 12 lines, score **70/100**
- `routes/(app)/yorha/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/yorha-command-center/` — 1 files, 7 lines, score **80/100**
- `routes/(app)/yorha-home/` — 1 files, 7 lines, score **80/100**
- `routes/(dev)/cache-demo/` — 1 files, 261 lines, score **70/100**
- `routes/(dev)/demo/bits-ui/` — 2 files, 303 lines, score **80/100**
- `routes/(dev)/demo/streaming/` — 1 files, 280 lines, score **70/100**
- `routes/(dev)/e2e/scene-video-events/` — 2 files, 53 lines, score **80/100**
- `routes/(dev)/e2e/video-viewer/` — 3 files, 35 lines, score **80/100**
- `routes/(dev)/intent-chat/` — 1 files, 146 lines, score **70/100**
- `routes/(dev)/odin/` — 2 files, 323 lines, score **80/100**
- `routes/(dev)/rune-reactivity/` — 1 files, 227 lines, score **70/100**
- `routes/(dev)/test-source-validation/` — 1 files, 381 lines, score **70/100**
- `routes/(dev)/tts-demo/` — 2 files, 86 lines, score **80/100**
- `routes/(dev)/voice-chat-demo/` — 2 files, 330 lines, score **80/100**
- `routes/admin/observability/` — 2 files, 1,290 lines, score **80/100**
- `routes/admin/parents-atlas/` — 2 files, 1,415 lines, score **80/100**
- `routes/api/ace/agent/` — 1 files, 33 lines, score **100/100**
- `routes/api/ace/ask/` — 2 files, 114 lines, score **80/100**
- `routes/api/ace/context/` — 1 files, 148 lines, score **100/100**
- `routes/api/ace/error-kag/` — 1 files, 39 lines, score **100/100**
- `routes/api/ace/health/` — 2 files, 254 lines, score **80/100**
- `routes/api/ace/ingest/` — 1 files, 967 lines, score **100/100**
- `routes/api/ace/packet/` — 1 files, 149 lines, score **100/100**
- `routes/api/ace/packets/` — 2 files, 416 lines, score **80/100**
- `routes/api/ace/policy-orchestrator/` — 1 files, 164 lines, score **95/100**
- `routes/api/ace/rank/` — 1 files, 133 lines, score **100/100**
- `routes/api/ace/recommendations/` — 1 files, 115 lines, score **100/100**
- `routes/api/ace/route/` — 2 files, 176 lines, score **100/100**
- `routes/api/ace/stage-5-policy/` — 1 files, 88 lines, score **100/100**
- `routes/api/ace/status/` — 1 files, 81 lines, score **100/100**
- `routes/api/ace/stream/` — 2 files, 315 lines, score **80/100**
- `routes/api/ace/summarize/` — 2 files, 309 lines, score **80/100**
- `routes/api/acp/execute/` — 2 files, 343 lines, score **80/100**
- `routes/api/acp/kv-cache-stats/` — 1 files, 47 lines, score **80/100**
- `routes/api/acp/rpc/` — 1 files, 157 lines, score **80/100**
- `routes/api/acp/tools/` — 1 files, 131 lines, score **100/100**
- `routes/api/admin/ace-metrics/` — 1 files, 37 lines, score **80/100**
- `routes/api/admin/ai-chat/` — 2 files, 362 lines, score **80/100**
- `routes/api/admin/audit/` — 1 files, 116 lines, score **100/100**
- `routes/api/admin/cache-stats/` — 1 files, 134 lines, score **80/100**
- `routes/api/admin/chat/` — 2 files, 279 lines, score **80/100**
- `routes/api/admin/diagnose/` — 1 files, 29 lines, score **100/100**
- `routes/api/admin/domain-calibration-reviews/` — 1 files, 110 lines, score **80/100**
- `routes/api/admin/gpu-lease/` — 2 files, 163 lines, score **80/100**
- `routes/api/admin/inference-lane/` — 2 files, 130 lines, score **80/100**
- `routes/api/admin/inference-stats/` — 1 files, 88 lines, score **80/100**
- `routes/api/admin/jobs/` — 1 files, 34 lines, score **80/100**
- `routes/api/admin/knowledge/` — 1 files, 127 lines, score **100/100**
- `routes/api/admin/legal-strategy/` — 1 files, 29 lines, score **100/100**
- `routes/api/admin/observability/` — 1 files, 106 lines, score **100/100**
- `routes/api/admin/phase7-metrics/` — 1 files, 100 lines, score **80/100**
- `routes/api/admin/qlora/` — 1 files, 112 lines, score **80/100**
- `routes/api/admin/raptor-atlas/` — 1 files, 37 lines, score **80/100**
- `routes/api/admin/recommendations/` — 1 files, 33 lines, score **80/100**
- `routes/api/admin/repair/` — 1 files, 34 lines, score **100/100**
- `routes/api/admin/routes/` — 1 files, 243 lines, score **80/100**
- `routes/api/admin/seed-knowledge/` — 1 files, 317 lines, score **100/100**
- `routes/api/admin/weights/` — 1 files, 132 lines, score **100/100**
- `routes/api/agent-work-receipts/` — 1 files, 26 lines, score **80/100**
- `routes/api/agent/execute/` — 1 files, 510 lines, score **100/100**
- `routes/api/agent/investigate/` — 1 files, 455 lines, score **85/100**
- `routes/api/agent/route/` — 1 files, 189 lines, score **100/100**
- `routes/api/agent/rpc/` — 1 files, 231 lines, score **100/100**
- `routes/api/agents/chat/` — 2 files, 408 lines, score **80/100**
- `routes/api/ai/agent/` — 3 files, 1,164 lines, score **80/100**
- `routes/api/ai/analyze-evidence/` — 1 files, 107 lines, score **100/100**
- `routes/api/ai/ask/` — 1 files, 61 lines, score **100/100**
- `routes/api/ai/bifrost/` — 1 files, 87 lines, score **100/100**
- `routes/api/ai/case-prediction/` — 1 files, 71 lines, score **100/100**
- `routes/api/ai/case-scoring/` — 1 files, 63 lines, score **100/100**
- `routes/api/ai/chat/` — 2 files, 108 lines, score **80/100**
- `routes/api/ai/chat-direct/` — 1 files, 106 lines, score **100/100**
- `routes/api/ai/context/` — 1 files, 112 lines, score **100/100**
- `routes/api/ai/contextual-chat/` — 1 files, 120 lines, score **100/100**
- `routes/api/ai/cross-exam/` — 1 files, 116 lines, score **100/100**
- `routes/api/ai/emotion/` — 2 files, 213 lines, score **80/100**
- `routes/api/ai/error-agent/` — 2 files, 341 lines, score **80/100**
- `routes/api/ai/feedback/` — 1 files, 62 lines, score **100/100**
- `routes/api/ai/generate-image/` — 1 files, 81 lines, score **100/100**
- `routes/api/ai/hermes-run/` — 2 files, 205 lines, score **80/100**
- `routes/api/ai/intent-dispatch/` — 1 files, 107 lines, score **100/100**
- `routes/api/ai/judge/` — 1 files, 207 lines, score **100/100**
- `routes/api/ai/legal-research/` — 1 files, 62 lines, score **100/100**
- `routes/api/ai/memo-skeleton/` — 1 files, 103 lines, score **100/100**
- `routes/api/ai/models/` — 1 files, 58 lines, score **100/100**
- `routes/api/ai/personas/` — 1 files, 23 lines, score **80/100**
- `routes/api/ai/policy/` — 1 files, 116 lines, score **100/100**
- `routes/api/ai/route-intent/` — 1 files, 110 lines, score **100/100**
- `routes/api/ai/scenario/` — 1 files, 50 lines, score **100/100**
- `routes/api/ai/screen-analysis/` — 2 files, 614 lines, score **80/100**
- `routes/api/ai/stats/` — 1 files, 106 lines, score **100/100**
- `routes/api/ai/status/` — 1 files, 53 lines, score **80/100**
- `routes/api/ai/suggestions/` — 1 files, 63 lines, score **100/100**
- `routes/api/ai/summarize/` — 1 files, 54 lines, score **100/100**
- `routes/api/ai/tensorrt/` — 1 files, 92 lines, score **100/100**
- `routes/api/ai/vector-search/` — 1 files, 36 lines, score **100/100**
- `routes/api/analysis/page-context/` — 1 files, 240 lines, score **100/100**
- `routes/api/analytics/codebase-research/` — 1 files, 84 lines, score **100/100**
- `routes/api/analytics/context-timeline/` — 1 files, 157 lines, score **100/100**
- `routes/api/analytics/deep-research/` — 1 files, 226 lines, score **80/100**
- `routes/api/analytics/events/` — 1 files, 135 lines, score **100/100**
- `routes/api/analytics/feedback/` — 2 files, 154 lines, score **100/100**
- `routes/api/analytics/file-activity/` — 1 files, 64 lines, score **100/100**
- `routes/api/analytics/focus/` — 1 files, 54 lines, score **100/100**
- `routes/api/analytics/generate-todos/` — 1 files, 382 lines, score **100/100**
- `routes/api/analytics/health/` — 1 files, 100 lines, score **80/100**
- `routes/api/analytics/knowledge-triples/` — 1 files, 55 lines, score **80/100**
- `routes/api/analytics/mapreduce-matrix/` — 1 files, 158 lines, score **100/100**
- `routes/api/analytics/mirror-health/` — 1 files, 91 lines, score **80/100**
- `routes/api/analytics/panel-activity/` — 1 files, 63 lines, score **100/100**
- `routes/api/analytics/patterns/` — 1 files, 33 lines, score **100/100**
- `routes/api/analytics/prompt-leaderboard/` — 1 files, 88 lines, score **100/100**
- `routes/api/analytics/qlora-dataset/` — 2 files, 667 lines, score **80/100**
- `routes/api/analytics/research-graph/` — 1 files, 166 lines, score **100/100**
- `routes/api/analytics/research-index/` — 1 files, 69 lines, score **100/100**
- `routes/api/analytics/research-summaries/` — 1 files, 240 lines, score **100/100**
- `routes/api/analytics/research-topics/` — 2 files, 365 lines, score **80/100**
- `routes/api/analytics/response-feedback/` — 2 files, 186 lines, score **80/100**
- `routes/api/analytics/rl-signal/` — 1 files, 87 lines, score **100/100**
- `routes/api/analytics/search/` — 1 files, 61 lines, score **100/100**
- `routes/api/analytics/search-patterns/` — 1 files, 270 lines, score **100/100**
- `routes/api/analytics/similar-queries/` — 1 files, 73 lines, score **80/100**
- `routes/api/analytics/summary/` — 1 files, 30 lines, score **100/100**
- `routes/api/analytics/token-usage/` — 1 files, 46 lines, score **100/100**
- `routes/api/analytics/unified-research/` — 1 files, 103 lines, score **100/100**
- `routes/api/analytics/web-research/` — 1 files, 332 lines, score **100/100**
- `routes/api/analyze-file/` — 1 files, 296 lines, score **95/100**
- `routes/api/analyze-tag/` — 1 files, 187 lines, score **100/100**
- `routes/api/atlas/audit/` — 1 files, 38 lines, score **80/100**
- `routes/api/atlas/cards/` — 1 files, 161 lines, score **80/100**
- `routes/api/atlas/cluster-cards/` — 1 files, 301 lines, score **80/100**
- `routes/api/atlas/concept-tagging/` — 2 files, 138 lines, score **80/100**
- `routes/api/atlas/feature-labels/` — 1 files, 95 lines, score **100/100**
- `routes/api/atlas/file-understanding/` — 2 files, 346 lines, score **80/100**
- `routes/api/atlas/hyperrag-packet-rpc/` — 2 files, 192 lines, score **80/100**
- `routes/api/atlas/index-doc/` — 1 files, 362 lines, score **80/100**
- `routes/api/atlas/mastra-agent/` — 1 files, 159 lines, score **100/100**
- `routes/api/atlas/nes-chrom/` — 1 files, 307 lines, score **80/100**
- `routes/api/atlas/runtime-retrieve/` — 1 files, 66 lines, score **100/100**
- `routes/api/atlas/schema-dependents/` — 2 files, 169 lines, score **80/100**
- `routes/api/atlas/search/` — 3 files, 1,102 lines, score **80/100**
- `routes/api/atlas/summary/` — 1 files, 67 lines, score **100/100**
- `routes/api/atlas/token-cache-instructions/` — 2 files, 192 lines, score **80/100**
- `routes/api/audio/search/` — 1 files, 215 lines, score **80/100**
- `routes/api/audio/upload/` — 1 files, 123 lines, score **100/100**
- `routes/api/audit/gpu/` — 1 files, 110 lines, score **100/100**
- `routes/api/audit/planner/` — 1 files, 90 lines, score **100/100**
- `routes/api/auth/debug/` — 1 files, 23 lines, score **80/100**
- `routes/api/auth/demo-login/` — 2 files, 206 lines, score **80/100**
- `routes/api/auth/health/` — 1 files, 117 lines, score **80/100**
- `routes/api/auth/login/` — 1 files, 75 lines, score **100/100**
- `routes/api/auth/logout/` — 1 files, 65 lines, score **80/100**
- `routes/api/auth/me/` — 1 files, 19 lines, score **80/100**
- `routes/api/auth/profile/` — 1 files, 65 lines, score **100/100**
- `routes/api/auth/register/` — 1 files, 90 lines, score **100/100**
- `routes/api/auth/reset-password/` — 1 files, 69 lines, score **100/100**
- `routes/api/auth/session/` — 1 files, 61 lines, score **80/100**
- `routes/api/batch-summary/` — 1 files, 27 lines, score **70/100**
- `routes/api/batch-summary/hints/` — 1 files, 73 lines, score **95/100**
- `routes/api/batch-summary/jobs/` — 1 files, 29 lines, score **80/100**
- `routes/api/cache/` — 1 files, 198 lines, score **100/100**
- `routes/api/cache/bitfrost-effectiveness/` — 2 files, 295 lines, score **80/100**
- `routes/api/cache/invalidate/` — 1 files, 115 lines, score **100/100**
- `routes/api/cache/metrics/` — 1 files, 92 lines, score **80/100**
- `routes/api/cache/nintendo/` — 1 files, 50 lines, score **80/100**
- `routes/api/cache/recent-queries/` — 1 files, 72 lines, score **100/100**
- `routes/api/cache/rpc/` — 1 files, 187 lines, score **100/100**
- `routes/api/cache/set/` — 1 files, 37 lines, score **100/100**
- `routes/api/cache/som/` — 1 files, 149 lines, score **100/100**
- `routes/api/cache/stats/` — 1 files, 252 lines, score **80/100**
- `routes/api/cache/warm-up/` — 1 files, 126 lines, score **100/100**
- `routes/api/canon/` — 1 files, 107 lines, score **100/100**
- `routes/api/canon/ingest/` — 1 files, 213 lines, score **100/100**
- `routes/api/canon/search/` — 1 files, 202 lines, score **100/100**
- `routes/api/cartridge/export/` — 1 files, 201 lines, score **100/100**
- `routes/api/cartridge/invalidate/` — 1 files, 42 lines, score **100/100**
- `routes/api/cartridge/search/` — 1 files, 116 lines, score **100/100**
- `routes/api/cartridge/stats/` — 1 files, 57 lines, score **80/100**
- `routes/api/cartridge/tile-atlas/` — 1 files, 198 lines, score **100/100**
- `routes/api/cartridge/timeline/` — 2 files, 90 lines, score **80/100**
- `routes/api/case-theory/` — 1 files, 171 lines, score **100/100**
- `routes/api/cases/` — 1 files, 286 lines, score **100/100**
- `routes/api/cases/__tests__/` — 1 files, 230 lines, score **90/100**
- `routes/api/cases/[id]/` — 1 files, 182 lines, score **100/100**
- `routes/api/cases/analytics/` — 1 files, 256 lines, score **100/100**
- `routes/api/cases/cluster/` — 1 files, 365 lines, score **100/100**
- `routes/api/charges/add/` — 1 files, 46 lines, score **100/100**
- `routes/api/chat/` — 1 files, 199 lines, score **80/100**
- `routes/api/chat/migrate/` — 1 files, 114 lines, score **100/100**
- `routes/api/chat/replay/` — 1 files, 55 lines, score **100/100**
- `routes/api/chat/stream/` — 1 files, 190 lines, score **100/100**
- `routes/api/chrrom/events/` — 1 files, 59 lines, score **100/100**
- `routes/api/chrrom/precompute/` — 1 files, 39 lines, score **100/100**
- `routes/api/chrrom/push/` — 1 files, 73 lines, score **100/100**
- `routes/api/citations/` — 1 files, 276 lines, score **100/100**
- `routes/api/citations/annotations/` — 1 files, 265 lines, score **100/100**
- `routes/api/citations/collections/` — 1 files, 96 lines, score **100/100**
- `routes/api/citations/saved/` — 1 files, 213 lines, score **100/100**
- `routes/api/citations/search/` — 1 files, 78 lines, score **100/100**
- `routes/api/cline/chat/` — 1 files, 174 lines, score **80/100**
- `routes/api/clusters/cards/` — 1 files, 183 lines, score **100/100**
- `routes/api/code-intel/claude-plan/` — 1 files, 24 lines, score **100/100**
- `routes/api/code-intel/clusters/` — 1 files, 16 lines, score **80/100**
- `routes/api/code-intel/health/` — 1 files, 15 lines, score **80/100**
- `routes/api/code-intel/latest-index/` — 1 files, 9 lines, score **80/100**
- `routes/api/code-intel/memory-gain/` — 1 files, 10 lines, score **80/100**
- `routes/api/code-intel/research-memory/` — 1 files, 10 lines, score **80/100**
- `routes/api/code-intel/retrieval-runs/` — 1 files, 10 lines, score **80/100**
- `routes/api/code-intel/search/` — 1 files, 39 lines, score **100/100**
- `routes/api/code-intel/topology/` — 1 files, 10 lines, score **80/100**
- `routes/api/code-intel/wiki-status/` — 1 files, 67 lines, score **80/100**
- `routes/api/codebase-graph/agents-freshness/` — 1 files, 117 lines, score **80/100**
- `routes/api/codebase-graph/json/` — 1 files, 200 lines, score **75/100**
- `routes/api/codebase-index/` — 1 files, 209 lines, score **100/100**
- `routes/api/codebase-index/agents-write/` — 2 files, 343 lines, score **75/100**
- `routes/api/codebase-index/analyze/` — 2 files, 426 lines, score **80/100**
- `routes/api/codebase-index/batch-gpu/` — 1 files, 365 lines, score **100/100**
- `routes/api/codebase-index/centroids/` — 1 files, 63 lines, score **80/100**
- `routes/api/codebase-index/claude-assist/` — 1 files, 582 lines, score **100/100**
- `routes/api/codebase-index/cluster-assign/` — 1 files, 160 lines, score **80/100**
- `routes/api/codebase-index/cluster-detect/` — 1 files, 124 lines, score **100/100**
- `routes/api/codebase-index/cluster-summary/` — 1 files, 126 lines, score **100/100**
- `routes/api/codebase-index/clusters/` — 1 files, 82 lines, score **100/100**
- `routes/api/codebase-index/deep-research/` — 2 files, 390 lines, score **80/100**
- `routes/api/codebase-index/directory-summaries/` — 1 files, 64 lines, score **100/100**
- `routes/api/codebase-index/enrich-qdrant/` — 1 files, 542 lines, score **100/100**
- `routes/api/codebase-index/error-filters/` — 1 files, 64 lines, score **80/100**
- `routes/api/codebase-index/errors/` — 1 files, 118 lines, score **100/100**
- `routes/api/codebase-index/evidence-analyze/` — 1 files, 221 lines, score **100/100**
- `routes/api/codebase-index/file-intel/` — 1 files, 180 lines, score **100/100**
- `routes/api/codebase-index/gpu-pipeline/` — 1 files, 1,311 lines, score **100/100**
- `routes/api/codebase-index/graph/` — 1 files, 469 lines, score **80/100**
- `routes/api/codebase-index/graph-sync/` — 1 files, 165 lines, score **100/100**
- `routes/api/codebase-index/index-stream/` — 1 files, 454 lines, score **80/100**
- `routes/api/codebase-index/ingest-errors/` — 1 files, 425 lines, score **100/100**
- `routes/api/codebase-index/ingest-log/` — 1 files, 111 lines, score **80/100**
- `routes/api/codebase-index/kag-notebook/` — 1 files, 445 lines, score **100/100**
- `routes/api/codebase-index/karpathy-hook/` — 1 files, 52 lines, score **100/100**
- `routes/api/codebase-index/karpathy-tag/` — 1 files, 425 lines, score **100/100**
- `routes/api/codebase-index/llm-output/` — 1 files, 111 lines, score **100/100**
- `routes/api/codebase-index/orchestrate/` — 1 files, 1,716 lines, score **100/100**
- `routes/api/codebase-index/recommendations/` — 1 files, 125 lines, score **100/100**
- `routes/api/codebase-index/reindex/` — 1 files, 95 lines, score **100/100**
- `routes/api/codebase-index/related/` — 1 files, 137 lines, score **100/100**
- `routes/api/codebase-index/route-components/` — 1 files, 328 lines, score **100/100**
- `routes/api/codebase-index/search/` — 2 files, 158 lines, score **100/100**
- `routes/api/codebase-index/stats/` — 1 files, 158 lines, score **80/100**
- `routes/api/codebase-index/summarize-dirs/` — 1 files, 452 lines, score **80/100**
- `routes/api/codebase-index/tags/` — 1 files, 329 lines, score **100/100**
- `routes/api/codebase-index/topology-hits/` — 1 files, 95 lines, score **80/100**
- `routes/api/codebase-index/wiki/` — 1 files, 155 lines, score **100/100**
- `routes/api/codebase/analyze/` — 1 files, 348 lines, score **100/100**
- `routes/api/codebase/apply-patch/` — 1 files, 142 lines, score **95/100**
- `routes/api/codebase/auto-research/` — 1 files, 388 lines, score **100/100**
- `routes/api/codebase/buffer/` — 1 files, 34 lines, score **80/100**
- `routes/api/codebase/index/` — 1 files, 210 lines, score **100/100**
- `routes/api/codebase/narratives/` — 1 files, 116 lines, score **100/100**
- `routes/api/codebase/recall/` — 1 files, 151 lines, score **100/100**
- `routes/api/codebase/rerank/` — 1 files, 106 lines, score **100/100**
- `routes/api/codebase/wiki/` — 1 files, 117 lines, score **100/100**
- `routes/api/codeintel/ace/` — 1 files, 94 lines, score **100/100**
- `routes/api/codeintel/clusters/` — 1 files, 76 lines, score **80/100**
- `routes/api/codeintel/fix/` — 1 files, 48 lines, score **100/100**
- `routes/api/codeintel/health/` — 1 files, 76 lines, score **80/100**
- `routes/api/codeintel/wiki/` — 1 files, 94 lines, score **100/100**
- `routes/api/collaboration/broadcast/` — 1 files, 56 lines, score **100/100**
- `routes/api/comfyui/health/` — 1 files, 23 lines, score **80/100**
- `routes/api/comfyui/render/` — 1 files, 52 lines, score **100/100**
- `routes/api/consolidation/status/` — 1 files, 43 lines, score **80/100**
- `routes/api/contextual/chat/` — 1 files, 436 lines, score **100/100**
- `routes/api/contextual/predictions/` — 1 files, 91 lines, score **100/100**
- `routes/api/contextual/state/` — 1 files, 79 lines, score **100/100**
- `routes/api/contextual/stats/` — 1 files, 100 lines, score **100/100**
- `routes/api/conversations/[id]/` — 1 files, 151 lines, score **100/100**
- `routes/api/couchdb/view/` — 1 files, 75 lines, score **80/100**
- `routes/api/courtroom/dialogue/` — 2 files, 179 lines, score **100/100**
- `routes/api/courtroom/models/` — 1 files, 285 lines, score **100/100**
- `routes/api/dashboard/stats/` — 1 files, 111 lines, score **80/100**
- `routes/api/db/health/` — 1 files, 32 lines, score **80/100**
- `routes/api/debug/retrieval-comparison/` — 1 files, 43 lines, score **80/100**
- `routes/api/detective/analyze/` — 1 files, 242 lines, score **100/100**
- `routes/api/detective/connections/` — 1 files, 194 lines, score **100/100**
- `routes/api/dev/login-demo/` — 1 files, 64 lines, score **80/100**
- `routes/api/dispatcher/audit/` — 1 files, 64 lines, score **80/100**
- `routes/api/docs/` — 1 files, 57 lines, score **100/100**
- `routes/api/document/[docId]/` — 1 files, 34 lines, score **80/100**
- `routes/api/documents/[id]/` — 1 files, 119 lines, score **100/100**
- `routes/api/documents/upload/` — 2 files, 490 lines, score **80/100**
- `routes/api/embed/` — 2 files, 390 lines, score **80/100**
- `routes/api/embedding-lanes/test/` — 1 files, 111 lines, score **100/100**
- `routes/api/engagement/heartbeat/` — 1 files, 46 lines, score **100/100**
- `routes/api/engagement/scan/` — 1 files, 29 lines, score **100/100**
- `routes/api/error-brain/apply-fix/` — 1 files, 170 lines, score **100/100**
- `routes/api/error-brain/auto-patch/` — 1 files, 196 lines, score **100/100**
- `routes/api/error-brain/diagnose/` — 1 files, 953 lines, score **100/100**
- `routes/api/error-brain/diagnosis-history/` — 1 files, 233 lines, score **100/100**
- `routes/api/error-brain/generate-fix/` — 1 files, 164 lines, score **100/100**
- `routes/api/error-brain/search/` — 2 files, 275 lines, score **80/100**
- `routes/api/error-brain/suggestions/` — 1 files, 73 lines, score **100/100**
- `routes/api/error-brain/verify-fix/` — 1 files, 100 lines, score **100/100**
- `routes/api/errors/client-report/` — 1 files, 78 lines, score **100/100**
- `routes/api/errors/route-errors/` — 1 files, 126 lines, score **100/100**
- `routes/api/errors/summary/` — 1 files, 49 lines, score **80/100**
- `routes/api/evaluation/run-test-suite/` — 1 files, 330 lines, score **80/100**
- `routes/api/evidence/` — 1 files, 110 lines, score **100/100**
- `routes/api/evidence/[id]/` — 1 files, 216 lines, score **100/100**
- `routes/api/evidence/analysis/` — 2 files, 201 lines, score **80/100**
- `routes/api/evidence/analyze/` — 1 files, 22 lines, score **80/100**
- `routes/api/evidence/connections/` — 1 files, 57 lines, score **100/100**
- `routes/api/evidence/entities/` — 1 files, 142 lines, score **100/100**
- `routes/api/evidence/extract-docling/` — 1 files, 68 lines, score **100/100**
- `routes/api/evidence/realtime/` — 1 files, 186 lines, score **100/100**
- `routes/api/evidence/relationships/` — 1 files, 104 lines, score **100/100**
- `routes/api/evidence/search/` — 1 files, 873 lines, score **80/100**
- `routes/api/evidence/search-by-image/` — 1 files, 70 lines, score **100/100**
- `routes/api/evidence/tags/` — 1 files, 78 lines, score **100/100**
- `routes/api/evidence/upload/` — 2 files, 2,824 lines, score **75/100**
- `routes/api/evidence/upload-test/` — 1 files, 55 lines, score **100/100**
- `routes/api/feedback/` — 1 files, 41 lines, score **100/100**
- `routes/api/fictional-cases/` — 1 files, 130 lines, score **100/100**
- `routes/api/fictional-cases/[id]/` — 1 files, 165 lines, score **100/100**
- `routes/api/files/` — 1 files, 127 lines, score **100/100**
- `routes/api/files/[id]/` — 1 files, 48 lines, score **80/100**
- `routes/api/generate-cluster-summaries/` — 1 files, 380 lines, score **80/100**
- `routes/api/glossary/` — 1 files, 133 lines, score **100/100**
- `routes/api/glossary/search/` — 1 files, 261 lines, score **100/100**
- `routes/api/glossary/terms/` — 1 files, 143 lines, score **100/100**
- `routes/api/glyph/generate/` — 1 files, 111 lines, score **100/100**
- `routes/api/glyph/search/` — 1 files, 209 lines, score **100/100**
- `routes/api/glyph/tile-atlas/` — 1 files, 172 lines, score **100/100**
- `routes/api/gpu-wasm-integration/` — 1 files, 287 lines, score **100/100**
- `routes/api/gpu/compute/` — 1 files, 93 lines, score **100/100**
- `routes/api/gpu/lease/` — 1 files, 98 lines, score **100/100**
- `routes/api/gpu/queue/` — 1 files, 90 lines, score **100/100**
- `routes/api/graph/analyze/` — 1 files, 97 lines, score **100/100**
- `routes/api/graph/bow-texture/` — 1 files, 161 lines, score **100/100**
- `routes/api/graph/cases/` — 1 files, 143 lines, score **100/100**
- `routes/api/graph/cluster-summaries/` — 1 files, 157 lines, score **80/100**
- `routes/api/graph/connections/` — 1 files, 55 lines, score **100/100**
- `routes/api/graph/docstore/` — 1 files, 95 lines, score **80/100**
- `routes/api/graph/fetch-rerank/` — 1 files, 214 lines, score **100/100**
- `routes/api/graph/glyph-atlas/` — 1 files, 109 lines, score **100/100**
- `routes/api/graph/hypergraph/` — 1 files, 107 lines, score **100/100**
- `routes/api/graph/recommendations/` — 1 files, 153 lines, score **100/100**
- `routes/api/graph/relationships/` — 1 files, 63 lines, score **100/100**
- `routes/api/graph/som-topology/` — 1 files, 111 lines, score **100/100**
- `routes/api/graph/sync/` — 1 files, 37 lines, score **100/100**
- `routes/api/graph/timeline/` — 1 files, 205 lines, score **100/100**
- `routes/api/graph/topology-neighbors/` — 1 files, 192 lines, score **80/100**
- `routes/api/graph/traverse/` — 1 files, 305 lines, score **100/100**
- `routes/api/graphify/stream/` — 1 files, 167 lines, score **80/100**
- `routes/api/health/` — 1 files, 538 lines, score **80/100**
- `routes/api/health/capabilities/` — 1 files, 250 lines, score **80/100**
- `routes/api/health/circuit-breakers/` — 1 files, 23 lines, score **80/100**
- `routes/api/health/database/` — 2 files, 120 lines, score **80/100**
- `routes/api/health/gpu/` — 1 files, 93 lines, score **80/100**
- `routes/api/health/inference/` — 1 files, 56 lines, score **80/100**
- `routes/api/health/neo4j/` — 1 files, 47 lines, score **80/100**
- `routes/api/health/ocr/` — 1 files, 347 lines, score **100/100**
- `routes/api/health/ollama/` — 1 files, 60 lines, score **80/100**
- `routes/api/health/qdrant/` — 1 files, 145 lines, score **100/100**
- `routes/api/health/ready/` — 2 files, 300 lines, score **80/100**
- `routes/api/health/redis/` — 1 files, 83 lines, score **80/100**
- `routes/api/health/redis-pool/` — 1 files, 85 lines, score **80/100**
- `routes/api/health/services/` — 1 files, 130 lines, score **80/100**
- `routes/api/health/status/` — 1 files, 43 lines, score **80/100**
- `routes/api/health/system/` — 1 files, 35 lines, score **80/100**
- `routes/api/hypergraph/lookup/` — 1 files, 150 lines, score **80/100**
- `routes/api/hypergraph/search/` — 1 files, 104 lines, score **100/100**
- `routes/api/hypergraph/traverse/` — 1 files, 35 lines, score **100/100**
- `routes/api/hyperrag/packet-rpc/` — 1 files, 635 lines, score **80/100**
- `routes/api/indexing/` — 1 files, 495 lines, score **100/100**
- `routes/api/indexing/queue/` — 1 files, 84 lines, score **75/100**
- `routes/api/infrastructure/status/` — 1 files, 340 lines, score **80/100**
- `routes/api/ingest/` — 1 files, 138 lines, score **95/100**
- `routes/api/ingest-constitution/` — 1 files, 39 lines, score **80/100**
- `routes/api/ingest/legal/` — 1 files, 240 lines, score **100/100**
- `routes/api/ingestion/stream/` — 1 files, 137 lines, score **80/100**
- `routes/api/internal/index-memory/` — 1 files, 73 lines, score **100/100**
- `routes/api/investigate/suggest/` — 1 files, 184 lines, score **100/100**
- `routes/api/kb/search/` — 1 files, 79 lines, score **100/100**
- `routes/api/kb/validate/` — 1 files, 174 lines, score **100/100**
- `routes/api/knowledge/` — 1 files, 528 lines, score **100/100**
- `routes/api/knowledge/backfill/` — 1 files, 56 lines, score **100/100**
- `routes/api/knowledge/lint/` — 1 files, 294 lines, score **100/100**
- `routes/api/knowledge/search/` — 1 files, 263 lines, score **100/100**
- `routes/api/knowledge/stats/` — 1 files, 69 lines, score **80/100**
- `routes/api/knowledge/stream/` — 1 files, 233 lines, score **100/100**
- `routes/api/knowledge/youtube/` — 1 files, 186 lines, score **100/100**
- `routes/api/ldr/research/` — 2 files, 239 lines, score **80/100**
- `routes/api/library/` — 1 files, 80 lines, score **70/100**
- `routes/api/library/citations/` — 1 files, 31 lines, score **100/100**
- `routes/api/library/crawl/` — 2 files, 506 lines, score **100/100**
- `routes/api/library/documents/` — 1 files, 96 lines, score **100/100**
- `routes/api/library/health/` — 1 files, 179 lines, score **80/100**
- `routes/api/library/ingest-codebase-docs/` — 1 files, 295 lines, score **80/100**
- `routes/api/library/ingest-dev-docs/` — 1 files, 400 lines, score **100/100**
- `routes/api/library/ingest-feature-docs/` — 1 files, 138 lines, score **100/100**
- `routes/api/library/resolve-citation/` — 1 files, 63 lines, score **100/100**
- `routes/api/library/search/` — 1 files, 334 lines, score **100/100**
- `routes/api/library/suggestions/` — 1 files, 82 lines, score **100/100**
- `routes/api/library/upload/` — 2 files, 368 lines, score **80/100**
- `routes/api/llm/runtime-status/` — 1 files, 46 lines, score **80/100**
- `routes/api/mcp/` — 1 files, 119 lines, score **100/100**
- `routes/api/mcp/select-tools/` — 1 files, 41 lines, score **100/100**
- `routes/api/memory/agent-observation/` — 1 files, 26 lines, score **80/100**
- `routes/api/memory/claude-mem/` — 1 files, 2 lines, score **70/100**
- `routes/api/memory/status/` — 1 files, 13 lines, score **80/100**
- `routes/api/ml/cluster-status/` — 1 files, 132 lines, score **100/100**
- `routes/api/nlp/analyze/` — 2 files, 440 lines, score **80/100**
- `routes/api/nlp/classify/` — 1 files, 31 lines, score **100/100**
- `routes/api/nlp/query/` — 1 files, 28 lines, score **100/100**
- `routes/api/nlp/sentiment/` — 1 files, 31 lines, score **100/100**
- `routes/api/nlp/tuple-proposals/` — 2 files, 327 lines, score **80/100**
- `routes/api/observability/inference-stats/` — 1 files, 35 lines, score **80/100**
- `routes/api/obsidian/` — 1 files, 147 lines, score **100/100**
- `routes/api/ollama/generate/` — 1 files, 178 lines, score **100/100**
- `routes/api/ollama/pull/` — 1 files, 92 lines, score **100/100**
- `routes/api/onboarding/` — 1 files, 120 lines, score **100/100**
- `routes/api/opencode/` — 1 files, 90 lines, score **100/100**
- `routes/api/orchestrator/analyze/` — 1 files, 79 lines, score **100/100**
- `routes/api/persons/` — 1 files, 150 lines, score **100/100**
- `routes/api/persons-of-interest/` — 2 files, 248 lines, score **80/100**
- `routes/api/persons-of-interest/__tests__/` — 1 files, 173 lines, score **90/100**
- `routes/api/persons-of-interest/[id]/` — 1 files, 211 lines, score **100/100**
- `routes/api/persons-of-interest/relationships/` — 1 files, 57 lines, score **100/100**
- `routes/api/persons-of-interest/search/` — 1 files, 102 lines, score **100/100**
- `routes/api/persons/face-synth/` — 2 files, 329 lines, score **100/100**
- `routes/api/pgai/analyze/` — 1 files, 34 lines, score **100/100**
- `routes/api/pgai/compare/` — 1 files, 34 lines, score **100/100**
- `routes/api/pgai/summarize/` — 1 files, 39 lines, score **100/100**
- `routes/api/phase102/retrieval-pipeline/` — 1 files, 148 lines, score **80/100**
- `routes/api/phase109/kag/` — 1 files, 87 lines, score **100/100**
- `routes/api/phase109/tag-chunks/` — 1 files, 170 lines, score **100/100**
- `routes/api/phase72/check-route/` — 1 files, 20 lines, score **100/100**
- `routes/api/phase72/errors/` — 1 files, 78 lines, score **100/100**
- `routes/api/phase72/similar/` — 1 files, 190 lines, score **100/100**
- `routes/api/phase72/suggest-fix/` — 1 files, 109 lines, score **100/100**
- `routes/api/phase78/monitor/` — 1 files, 48 lines, score **80/100**
- `routes/api/phase78/playwright-check/` — 1 files, 45 lines, score **100/100**
- `routes/api/phase78/route-health/` — 1 files, 63 lines, score **100/100**
- `routes/api/phase78/suggestion-state/` — 1 files, 45 lines, score **100/100**
- `routes/api/phase82/status/` — 1 files, 54 lines, score **100/100**
- `routes/api/phase82/upgrade-route/` — 1 files, 37 lines, score **100/100**
- `routes/api/phase89/activity/` — 1 files, 70 lines, score **80/100**
- `routes/api/phase89/agentic-fix/` — 1 files, 190 lines, score **100/100**
- `routes/api/phase89/analysis/` — 1 files, 337 lines, score **80/100**
- `routes/api/phase89/analyze/` — 1 files, 158 lines, score **100/100**
- `routes/api/phase89/clusters/` — 1 files, 106 lines, score **80/100**
- `routes/api/phase89/components/` — 1 files, 121 lines, score **80/100**
- `routes/api/phase89/config/` — 1 files, 80 lines, score **80/100**
- `routes/api/phase89/execute-command/` — 1 files, 57 lines, score **100/100**
- `routes/api/phase89/fix/` — 1 files, 84 lines, score **100/100**
- `routes/api/phase89/graph/` — 2 files, 102 lines, score **80/100**
- `routes/api/phase89/pipeline/` — 1 files, 79 lines, score **100/100**
- `routes/api/phase89/reindex/` — 1 files, 53 lines, score **80/100**
- `routes/api/phase89/search/` — 1 files, 67 lines, score **100/100**
- `routes/api/phase89/similar-clusters/` — 1 files, 61 lines, score **100/100**
- `routes/api/phase89/stats/` — 2 files, 91 lines, score **80/100**
- `routes/api/phase89/status/` — 1 files, 167 lines, score **80/100**
- `routes/api/phase89/stream/` — 1 files, 88 lines, score **80/100**
- `routes/api/phase89/topology/` — 2 files, 133 lines, score **80/100**
- `routes/api/phase89/vector-search/` — 1 files, 90 lines, score **100/100**
- `routes/api/phase89/workflow/` — 1 files, 59 lines, score **80/100**
- `routes/api/ping/` — 1 files, 14 lines, score **80/100**
- `routes/api/pipeline/run/` — 1 files, 66 lines, score **100/100**
- `routes/api/pipeline/status/` — 1 files, 70 lines, score **70/100**
- `routes/api/playwright/run-health-check/` — 1 files, 45 lines, score **100/100**
- `routes/api/precedents/` — 1 files, 81 lines, score **100/100**
- `routes/api/precedents/search/` — 1 files, 272 lines, score **100/100**
- `routes/api/push/` — 1 files, 95 lines, score **100/100**
- `routes/api/push/send/` — 1 files, 91 lines, score **100/100**
- `routes/api/qlora/generate/` — 1 files, 21 lines, score **80/100**
- `routes/api/queue/dispatch-stats/` — 1 files, 28 lines, score **80/100**
- `routes/api/rabbitmq/health/` — 1 files, 46 lines, score **80/100**
- `routes/api/rabbitmq/publish/` — 1 files, 135 lines, score **80/100**
- `routes/api/rag/answer/` — 1 files, 257 lines, score **100/100**
- `routes/api/rag/documents/` — 1 files, 46 lines, score **100/100**
- `routes/api/rag/enhanced/` — 1 files, 98 lines, score **100/100**
- `routes/api/rag/hyperrag/` — 2 files, 453 lines, score **80/100**
- `routes/api/rag/process/` — 1 files, 134 lines, score **100/100**
- `routes/api/rag/search/` — 3 files, 280 lines, score **80/100**
- `routes/api/rag/search-fused/` — 1 files, 150 lines, score **100/100**
- `routes/api/rag/suggestions/` — 1 files, 139 lines, score **100/100**
- `routes/api/rag/todo-suggestions/` — 1 files, 208 lines, score **100/100**
- `routes/api/rag/unified/` — 1 files, 63 lines, score **80/100**
- `routes/api/rag/validate/` — 1 files, 141 lines, score **100/100**
- `routes/api/recommendations/` — 2 files, 867 lines, score **100/100**
- `routes/api/recommendations/[userId]/` — 1 files, 363 lines, score **100/100**
- `routes/api/recommendations/jobs/` — 1 files, 43 lines, score **70/100**
- `routes/api/recommendations/metrics/` — 1 files, 42 lines, score **100/100**
- `routes/api/recommendations/track/` — 1 files, 190 lines, score **100/100**
- `routes/api/reconstruction/compile/` — 1 files, 53 lines, score **80/100**
- `routes/api/reconstruction/scene-intent/` — 2 files, 464 lines, score **80/100**
- `routes/api/reports/` — 1 files, 321 lines, score **100/100**
- `routes/api/reports/batch-export/` — 1 files, 141 lines, score **100/100**
- `routes/api/reports/generate/` — 1 files, 385 lines, score **100/100**
- `routes/api/reports/generate-from-template/` — 1 files, 219 lines, score **100/100**
- `routes/api/reports/police/` — 1 files, 129 lines, score **100/100**
- `routes/api/reports/save/` — 1 files, 73 lines, score **100/100**
- `routes/api/research/concurrent-deep/` — 1 files, 218 lines, score **100/100**
- `routes/api/research/deep/` — 1 files, 244 lines, score **100/100**
- `routes/api/research/encode/` — 1 files, 92 lines, score **100/100**
- `routes/api/research/external-deep/` — 1 files, 57 lines, score **100/100**
- `routes/api/research/ingest/` — 1 files, 151 lines, score **100/100**
- `routes/api/research/ldr-status/` — 1 files, 95 lines, score **80/100**
- `routes/api/research/search/` — 1 files, 88 lines, score **100/100**
- `routes/api/research/topological-encyclopedia/` — 1 files, 358 lines, score **100/100**
- `routes/api/retrieval/cache-layers/` — 1 files, 109 lines, score **100/100**
- `routes/api/retrieval/canonical-rerank/` — 2 files, 189 lines, score **80/100**
- `routes/api/retrieval/executor-tree-test/` — 1 files, 229 lines, score **100/100**
- `routes/api/retrieval/go/` — 1 files, 188 lines, score **100/100**
- `routes/api/retrieval/multi-vector/` — 1 files, 83 lines, score **100/100**
- `routes/api/retrieval/reranked-search/` — 1 files, 205 lines, score **100/100**
- `routes/api/retrieval/rrf/` — 1 files, 324 lines, score **100/100**
- `routes/api/retrieval/search-unified/` — 2 files, 270 lines, score **80/100**
- `routes/api/retrieval/semantic-rerank/` — 1 files, 161 lines, score **100/100**
- `routes/api/retrieval/unified/` — 1 files, 83 lines, score **100/100**
- `routes/api/rg-atlas/search/` — 1 files, 44 lines, score **80/100**
- `routes/api/route-operations/log/` — 1 files, 50 lines, score **80/100**
- `routes/api/routes/events/` — 1 files, 173 lines, score **80/100**
- `routes/api/routes/metadata/` — 1 files, 128 lines, score **100/100**
- `routes/api/search/` — 1 files, 715 lines, score **100/100**
- `routes/api/search/ace/` — 2 files, 137 lines, score **80/100**
- `routes/api/search/cases/` — 1 files, 193 lines, score **100/100**
- `routes/api/search/citations/` — 1 files, 68 lines, score **100/100**
- `routes/api/search/fabric/` — 1 files, 475 lines, score **100/100**
- `routes/api/search/filters/` — 1 files, 191 lines, score **100/100**
- `routes/api/search/hyperrag/` — 2 files, 599 lines, score **80/100**
- `routes/api/search/laws/` — 1 files, 141 lines, score **100/100**
- `routes/api/search/rg/` — 1 files, 296 lines, score **75/100**
- `routes/api/search/rrf/` — 1 files, 111 lines, score **100/100**
- `routes/api/search/suggestions/` — 1 files, 201 lines, score **100/100**
- `routes/api/simulation/` — 1 files, 322 lines, score **100/100**
- `routes/api/simulation/[sessionId]/` — 2 files, 622 lines, score **80/100**
- `routes/api/splat/calibrate/` — 1 files, 54 lines, score **80/100**
- `routes/api/sse/chat/` — 2 files, 3,185 lines, score **80/100**
- `routes/api/statutes/` — 1 files, 137 lines, score **100/100**
- `routes/api/statutes/[id]/` — 1 files, 102 lines, score **100/100**
- `routes/api/statutes/search/` — 1 files, 126 lines, score **100/100**
- `routes/api/storage/upload/` — 2 files, 360 lines, score **80/100**
- `routes/api/stream/` — 1 files, 50 lines, score **100/100**
- `routes/api/stream/[chatId]/` — 1 files, 55 lines, score **80/100**
- `routes/api/summarize/` — 1 files, 52 lines, score **100/100**
- `routes/api/summarize/analyze/` — 1 files, 73 lines, score **80/100**
- `routes/api/summarize/synthesize/` — 1 files, 152 lines, score **80/100**
- `routes/api/sync/documents/` — 1 files, 50 lines, score **100/100**
- `routes/api/synthesis/generate/` — 2 files, 1,682 lines, score **95/100**
- `routes/api/synthesis/prompt-feedback/` — 1 files, 88 lines, score **100/100**
- `routes/api/synthesis/qlora-export/` — 1 files, 117 lines, score **80/100**
- `routes/api/synthesis/save/` — 1 files, 78 lines, score **100/100**
- `routes/api/synthesis/typing-context/` — 1 files, 260 lines, score **100/100**
- `routes/api/system/env/` — 1 files, 31 lines, score **80/100**
- `routes/api/system/health/` — 1 files, 167 lines, score **80/100**
- `routes/api/system/phase13/` — 1 files, 84 lines, score **80/100**
- `routes/api/system/services/` — 1 files, 135 lines, score **80/100**
- `routes/api/tags/` — 1 files, 73 lines, score **80/100**
- `routes/api/tags/[tagId]/` — 1 files, 27 lines, score **80/100**
- `routes/api/tags/search/` — 1 files, 50 lines, score **100/100**
- `routes/api/tasks/` — 1 files, 115 lines, score **100/100**
- `routes/api/tasks/[id]/` — 1 files, 93 lines, score **100/100**
- `routes/api/tasks/agent-pickup/` — 1 files, 81 lines, score **100/100**
- `routes/api/tasks/hmm-diagnosis/` — 1 files, 100 lines, score **100/100**
- `routes/api/tasks/packets/` — 1 files, 160 lines, score **100/100**
- `routes/api/telemetry/implementation-clusters/` — 1 files, 221 lines, score **80/100**
- `routes/api/test/cache-demo/` — 1 files, 108 lines, score **100/100**
- `routes/api/test/cache-simple/` — 1 files, 150 lines, score **100/100**
- `routes/api/test/cache-single-conn/` — 1 files, 99 lines, score **100/100**
- `routes/api/test/ollama-cached/` — 1 files, 60 lines, score **100/100**
- `routes/api/test/redis-direct/` — 1 files, 62 lines, score **80/100**
- `routes/api/test/redis-write/` — 1 files, 46 lines, score **80/100**
- `routes/api/test/tiered-cache/` — 1 files, 136 lines, score **100/100**
- `routes/api/test/tool-calls/` — 1 files, 49 lines, score **100/100**
- `routes/api/test/webgpu-modules/` — 1 files, 137 lines, score **80/100**
- `routes/api/tools/batch/` — 2 files, 148 lines, score **80/100**
- `routes/api/tools/execute/` — 1 files, 70 lines, score **100/100**
- `routes/api/tools/list/` — 1 files, 44 lines, score **100/100**
- `routes/api/tools/rpc-search/` — 1 files, 71 lines, score **100/100**
- `routes/api/tools/search/` — 1 files, 152 lines, score **100/100**
- `routes/api/tools/stream/` — 1 files, 111 lines, score **100/100**
- `routes/api/topology/` — 1 files, 122 lines, score **80/100**
- `routes/api/topology/centroids/` — 1 files, 51 lines, score **80/100**
- `routes/api/topology/stream/` — 1 files, 96 lines, score **80/100**
- `routes/api/trpc/[...procedure]/` — 1 files, 35 lines, score **80/100**
- `routes/api/user/preferences/` — 1 files, 91 lines, score **100/100**
- `routes/api/v1/agentic/` — 1 files, 225 lines, score **100/100**
- `routes/api/v1/models/` — 1 files, 27 lines, score **80/100**
- `routes/api/v1/query/` — 2 files, 141 lines, score **80/100**
- `routes/api/vector-search/` — 1 files, 110 lines, score **100/100**
- `routes/api/vision/analyze/` — 1 files, 247 lines, score **100/100**
- `routes/api/vlm/switch-mode/` — 1 files, 43 lines, score **100/100**
- `routes/api/web/crawl/` — 1 files, 46 lines, score **100/100**
- `routes/api/web/search/` — 1 files, 35 lines, score **100/100**
- `routes/api/websearch/` — 1 files, 53 lines, score **100/100**
- `routes/api/whisper/transcribe/` — 1 files, 374 lines, score **100/100**
- `routes/api/wiki/encyclopedia/` — 1 files, 37 lines, score **100/100**
- `routes/api/wiki/moc/` — 1 files, 162 lines, score **100/100**
- `routes/api/wiki/refresh-directory/` — 1 files, 36 lines, score **100/100**
- `routes/api/wiki/search/` — 1 files, 55 lines, score **100/100**
- `routes/api/wiki/status/` — 1 files, 18 lines, score **80/100**
- `routes/api/wiki/sync-to-obsidian/` — 1 files, 101 lines, score **100/100**
- `routes/api/wiki/watch/` — 1 files, 47 lines, score **80/100**
- `routes/api/workflow-events/[sessionId]/` — 1 files, 133 lines, score **80/100**
- `routes/api/workflow/status/` — 1 files, 43 lines, score **100/100**
- `routes/api/yorha/analytics/` — 1 files, 190 lines, score **100/100**
- `routes/api/yorha/cases/` — 1 files, 99 lines, score **100/100**
- `routes/api/yorha/cluster-health/` — 1 files, 75 lines, score **80/100**
- `routes/api/yorha/search/` — 1 files, 150 lines, score **100/100**
- `routes/atlas/studio/openspec/` — 2 files, 417 lines, score **80/100**
- `routes/dashboard/atlas-control-panel/` — 2 files, 844 lines, score **75/100**
- `routes/demos/indexing-loader/` — 1 files, 41 lines, score **70/100**
- `routes/demos/nes-fsm-chr-runtime/` — 2 files, 362 lines, score **80/100**
- `routes/demos/snes-book-loader/` — 1 files, 34 lines, score **70/100**
- `routes/dev/file-card/` — 1 files, 38 lines, score **70/100**
- `routes/dev/file-card/[...sourceRef]/` — 2 files, 524 lines, score **80/100**
- `routes/login/` — 3 files, 903 lines, score **100/100**
- `routes/minio/[...path]/` — 1 files, 8 lines, score **70/100**
- `routes/register/` — 3 files, 627 lines, score **100/100**
- `routes/seaweed/[...path]/` — 1 files, 7 lines, score **70/100**
- `shims/` — 1 files, 1 lines, score **70/100**
- `tests/` — 1 files, 10 lines, score **70/100**
- `types/` — 27 files, 951 lines, score **80/100**
- `wasm/` — 2 files, 573 lines, score **80/100**
- `workers/` — 3 files, 282 lines, score **80/100**


---

## LLM Directory Summaries (KAG Wiki Notes)

_No wiki notes found. Run `deep-directory-audit.mjs` (any target) to populate._


---

## How to Update This Map

```bash
# Re-generate (structural metrics only):
node scripts/tests/generate-codebase-directory-map.mjs

# Populate Redis wiki notes first (uses TurboQuant/Ollama for AI summaries):
node scripts/tests/deep-directory-audit.mjs lib/server --direct --no-graph
node scripts/tests/deep-directory-audit.mjs routes/api --direct --no-graph
node scripts/tests/deep-directory-audit.mjs lib --direct --no-graph --depth 3

# Then re-generate with wiki notes:
node scripts/tests/generate-codebase-directory-map.mjs
```

## Integration with ACE Context

Directory summaries cached in Redis under `wiki:note:dir:*` are automatically
injected into ACE context as KAG notes when queries match the directory path.

Key in Redis: `wiki:note:dir:dir_{sanitized_path}` (24h TTL)
Populated by: `/api/codebase-index/summarize-dirs` (POST) or `deep-directory-audit.mjs`
Consumed by: `getDirectoryKAGContext()` in `community-graph.ts`
Injected by: `assembleACEContext()` → `webSearchContext` → `## KAG Directory Audit Notes`
