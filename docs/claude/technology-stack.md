## Technology Stack

- **Frontend**: SvelteKit 2 + Svelte 5 (runes) + bits-ui v2.16.2 + UnoCSS v66.5 (svelte-scoped)
- **Forms**: sveltekit-superforms v2 + Zod validation
- **Local Cache**: IndexedDB + Loki.js
- **Server Cache**: Valkey (`valkey/valkey-bundle:8` — AGPL-free Redis Stack drop-in with valkey-json + valkey-search; bind `127.0.0.1:6379`; zero ioredis code changes)
- **Database**: PostgreSQL 18.4 + Drizzle ORM 0.45.2 (drizzle-kit 0.31.10) + pgvector 0.8.3 (verified 2026-11-04 on `legal-ai-postgres`; the older "0.44" references are stale)
- **Native addons**: C++ N-API (`node-addon-api` 6.1.0, `simd-bridge/cpp/binding.gyp`) and a Rust addon (`simd-bridge/rust-simdjson`). Toolchain verified 2026-11-04: clang/clang++ 20.1.2, CMake 4.0.0, Ninja 1.13.1, node-gyp, Visual Studio present.
- **Vector DB**: Qdrant (GPU-accelerated)
- **AI Models**:
    - **Embeddings Lane**: EG2 target (`google/embeddinggemma-2`, see the Embedding Rule section); runtime is still EG1 Ollama (`embeddinggemma:latest` via `/api/embed`) until the cutover gates pass. No new Ollama embedding callers.
    - **Generation Lane**: Ornith 1.5 9B via `llama-server` `:8090` (see "Chat/Synthesis Model Switch")
    - **Vision**: Ornith 1.5 with its vision projector, profile `ornith-1.5-vlm` (see "Chat/Synthesis Model Switch")
- **Client AI**: ONNX Runtime (WebGPU → WASM SIMD → CPU) + gemma 270M quantized
- **Renderer ownership (proposed 2026-11-04, one engine per viewer surface; not yet an operator-approved decision)**: Three.js (`three` 0.186.1) is the primary evidence viewer: photo depth relief, OBJ/GLB inspection, draggable evidence markers, scene picking and experimental splat rendering (`Evidence3DModal.svelte`, `DepthReliefViewer.svelte`). Babylon.js (`@babylonjs/core` 9.23.0, WebGPU with WebGL fallback) owns the courtroom simulation and animated reconstructions (actor movement, camera controls and timeline playback are proven on it, so do not replace it). PlayCanvas SuperSplat is an optional offline splat-preparation tool, not a runtime viewer. MapLibre GL JS is the map and globe pane. Do not run two of these engines in one modal. The earlier wording that made Three.js comparison-only for the case board is superseded by this split. Engine-agnostic splat code: `sveltekit-frontend/src/lib/splat/calibration.ts` (similarity transform, metric marker sizing) and `spz-loader.ts` (SPZ v4 decoder, `fzstd` 0.1.1 for ZSTD). The loader rejects legacy gzip, extension records and any file that fails size checks. Real-file conformance against a Niantic-produced v4 file is still open. Tasks: `legal/openspec/changes/courtroom-upload-story-pipeline/tasks.md` §13 (SCENE-12 to SCENE-15).
- **Real-Time**: Server-Sent Events (SSE)
- **State Machines**: XState v5 (client orchestration) + RabbitMQ (server async)
- **Message Queue**: RabbitMQ (7 queues, 5 exchanges)
- **MCP**: FastMCP agentic tool calling (`src/mcp/server.ts`; tool count and selection are described under "Client-Backend Multi-Tier Architecture")

---

