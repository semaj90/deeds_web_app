# Technology Stack

**Analysis Date:** 2026-11-28

## Languages

**Primary:**
- TypeScript 5.9.3 - `sveltekit-frontend/` app, `packages/*` (atlas-core, parent-atlas, etc.), `scripts/atlas/*.mts`
- Svelte 5 (runes only) - `sveltekit-frontend/src/**/*.svelte`

**Secondary:**
- JavaScript (ESM `.mjs`) - `scripts/`, `scripts/atlas/`
- Go 1.26 - `services/go-*` (retrieval, embedding, search, codeintel, index-worker, health-aggregator, agent-bridge); module `services/go-retrieval-service/go.mod`
- Python 3.13 (Windows `py -3.13`) and WSL conda env `atlas-rapids-cu13` - `python/` (NLP sidecar, OAK kernel, atlas_compute, graph runtime, trainers)
- C++17 (N-API, CUDA/LibTorch) - `simd-bridge/cpp/` (`binding.cc`, `CMakeLists.txt`, `binding.gyp`)
- Rust 2021 - `simd-bridge/rust-simdjson/` (`simd_bridge_rs` cdylib), `services/rust-index-advisor/`
- SQL - `sveltekit-frontend/drizzle/*.sql`, `drizzle/manual/*.sql`

## Runtime

**Environment:**
- Node.js (types pinned `@types/node` 20.19.27); SvelteKit via `@sveltejs/adapter-node` 5.4.0
- CUDA 13.0 + LibTorch `2.9.0+cu130` for native addon; RTX 3060 Ti (sm_86, 8 GiB)

**Package Manager:**
- npm (root `package.json` = `yorha-legal-ai-frontend`; app `sveltekit-frontend/package.json`)
- Lockfile: `package-lock.json` gitignored (re-run `npm install` after pull)
- Go modules (`go.sum`), Cargo, pip `python/requirements-*.txt`, conda (WSL)

## Frameworks

**Core:**
- SvelteKit ^2 + Svelte ^5 - web app (`sveltekit-frontend/`)
- Bits UI ^2 (v2.16.x) - headless components
- UnoCSS ^66 - styling (`sveltekit-frontend/unocss.config.ts`, svelte-scoped)
- sveltekit-superforms ^2 + Zod 4.4.3 - forms/validation
- Drizzle ORM 0.45.2 (drizzle-kit 0.31.10) - DB access; schema `src/lib/server/db/schema-postgres.ts`
- XState 5.24.0 - client state machines
- tRPC 11.18.0 - browser↔server RPC
- LangChain core 1.2.4 / LangGraph 1.4.7 (+ checkpoint-postgres) - orchestration
- MCP SDK 1.22.0 + fastmcp 4.21.2 - MCP servers (`src/mcp/server.ts`, `src/mcp/trace-mcp-server.ts`)
- Express 5.1.0 - auxiliary servers
- Three.js 0.186.1, Babylon.js 9.23.0, PlayCanvas 2.23.3 - 3D viewers
- Tiptap 3.30.6 - rich text editor
- Go: gRPC 1.85.0, pgx v5.7.6, qdrant go-client v1.20.2, go-redis v9.16.0
- Python: FastAPI sidecars (`:8095`, `:8098`, `:8121`), oaklib 0.7.4, spaCy, LangExtract, sklearn, PyTorch, RAPIDS cuDF/cuVS/cuGraph 26.06

**Testing:**
- Vitest ^3 - unit (`sveltekit-frontend/src/test-setup.ts`)
- Playwright 1.55.0 - E2E (`tests/e2e/`)
- @testing-library/svelte 5.4.2, fast-check 4.4.0
- `node --test` for `scripts/**/*.test.mjs`; pytest for `python/tests/`; `go test`

**Build/Dev:**
- Vite ^6, `@sveltejs/vite-plugin-svelte` 5.1.1
- svelte-check 4.7.8 (`npm run check`, `check:fast` incremental)
- `@typescript/native-preview` (tsgo) - `typecheck:native`
- tsx 4.20.6 - running `.mts` scripts
- ESLint ^8 + typescript-eslint, Prettier ^3 + prettier-plugin-svelte
- CMake 4 / clang 20 / MSVC VS 2022 / node-gyp - native addon builds (`scripts/dev/clang-vs.bat`)
- ast-grep 0.45.3, tree-sitter 0.25, ts-morph 27 - code analysis

## Key Dependencies

**Critical:**
- `drizzle-orm` 0.45.2, `pg` ^8, `postgres` 3.4.7 - Postgres truth
- `ioredis` ^5 - Valkey cache
- `@qdrant/js-client-rest` 1.19.0 - vector mirror
- `neo4j-driver` ^6 - topology mirror
- `amqplib` 0.10.9 - RabbitMQ
- `@aws-sdk/client-s3` 3.1121.0, `minio` ^7 - SeaweedFS S3
- `ollama` ^0.6, `@ai-sdk/openai-compatible`, `ai` 6.0.190, `@langchain/openai`, `@langchain/ollama` - LLM/embedding clients
- `onnxruntime-web`/`-node` 1.29.0, `@huggingface/transformers` 4.2.0 - client/browser inference (`static/ort/`, `static/gemma4_e2b_onnx/`); `onnxruntime-node` is also used server-side, e.g. `src/lib/server/evidence/embeddinggemma2-onnx-image-v1.ts` (EmbeddingGemma 2 text, vision, audio), `src/lib/server/embedding/onnx-embed.ts`, `src/lib/server/ai/onnx-server.ts`

**Infrastructure:**
- `@opentelemetry/*` - tracing/metrics
- `nats` 2.29.3 - event bus
- `apache-arrow` 21.1.0, `@msgpack/msgpack` - binary transport
- `duckdb` 1.4.4 - offline analytics (`packages/atlas-duckdb`)
- `dexie`, `idb`, `idb-keyval` - IndexedDB browser cache
- `sharp`, `tesseract.js`, `pdf-parse`, `mammoth`, `pdf-lib` - evidence processing
- Rust: `napi` 2, `simd-json` 0.17, `rayon`

## Configuration

**Environment:**
- Central accessor: `sveltekit-frontend/src/lib/server/env.server.ts` (maps `SEAWEED_*` onto `MINIO_*`)
- `.env`, `.env.local` at root and in `sveltekit-frontend/` (gitignored; examples `.env.example`, `.env.local.example`)
- Key vars: `DATABASE_URL`, `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD`, `QDRANT_URL`, `RABBITMQ_URL`, `NATS_URL`, `LLAMA_SERVER_URL`, `OLLAMA_BASE_URL`, `EMBEDDING_BASE_URL`, `GO_RETRIEVAL_HTTP_URL`, `MINIO_*`, `DEV_BYPASS_AUTH`
- Audit env presence: `npm run env:audit`

**Build:**
- `sveltekit-frontend/vite.config.ts`, `svelte.config.js`, `tsconfig.json`, `unocss.config.ts`, `drizzle.config.ts`
- `simd-bridge/cpp/CMakeLists.txt`, `binding.gyp`; `simd-bridge/rust-simdjson/Cargo.toml`
- Docker: `docker-compose.yml`, `docker/docker-compose.gpu.yml`, `docker-compose.{dev,production,test,vector}.yml`

## Platform Requirements

**Development:**
- Windows 10 + Git Bash/PowerShell; Docker Desktop (WSL2); WSL Ubuntu with miniforge envs for RAPIDS
- NVIDIA GPU with CUDA 13.0 driver; VS 2022 for native builds

**Production:**
- Node adapter server + Docker Compose stack (Postgres, Valkey, Qdrant, RabbitMQ, SeaweedFS); local llama-server `:8090`

---

*Stack analysis: 2026-11-28*
