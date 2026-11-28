# Codebase Structure

**Analysis Date:** 2026-11-28

## Directory Layout

```
deeds-web-app/
├── sveltekit-frontend/     # Main SvelteKit 2 app (Svelte 5)
│   ├── src/routes/(app)/   # Authenticated UI pages (~45 sections)
│   ├── src/routes/api/     # API endpoints (~158 dirs)
│   ├── src/lib/server/     # Server-only domain code
│   ├── src/lib/            # Shared/client code (ai, components, stores, reconstruction, splat, courtroom)
│   ├── src/mcp/            # TRACE MCP server + tool registries
│   ├── src/workers/        # Web/worker threads
│   ├── drizzle/            # Migrations (+ drizzle/manual/*.sql)
│   └── openspec/changes/   # App-scoped OpenSpec changes
├── packages/               # Library mirror: atlas-core, parent-atlas*, semantic-contracts
├── services/               # Go services (retrieval, embedding, search, codeintel) + GPU svc
├── python/                 # Sidecars, vision workers, training, atlas_compute
├── scripts/atlas/          # ~3.4k Atlas batch/audit scripts (new work lands here first)
├── simd-bridge/            # C++/Rust N-API native addons
├── docker/                 # Compose stacks and service Dockerfiles
├── docs/                   # Architecture, reports/receipts, archive
├── openspec/changes/       # Repo-level OpenSpec changes (~141)
├── models/                 # Model weights (not code)
└── deeds_labs/             # Gitignored cold storage (never move code here)
```

## Directory Purposes

**`sveltekit-frontend/src/lib/server/`:**
- Purpose: all server domain logic
- Key subdirs: `db/`, `retrieval/` (search-runtime, orchestrators), `search/`, `ace/`, `atlas/`, `evidence/`, `reconstruction/`, `mcp/`, `grpc/`, `llm/`, `identity/`, `cache/`
- Key files: `env.server.ts`, `redis.ts`, `lucia.ts`, `db/client.ts`, `db/schema-postgres.ts`

**`sveltekit-frontend/src/lib/reconstruction/`:** pure scene contracts (`scene-*-v1.ts` + specs)
**`sveltekit-frontend/src/lib/splat/`:** Three.js/splat loaders (`calibration.ts`, `spz-loader.ts`, `scene-document-v1.ts`)
**`sveltekit-frontend/src/lib/courtroom/`:** Babylon courtroom simulation (`courtroom-*-v1.ts`)
**`packages/atlas-core/src/`, `packages/parent-atlas/src/core/`:** canonical contracts — check first
**`services/go-retrieval-service/`:** `main.go`, read-only retrieval
**`python/`:** `miniforge_nlp_sidecar_v2.py`, `atlas_compute/`, `atlas_graph_runtime/`, `tests/`

## Key File Locations

**Entry Points:**
- `sveltekit-frontend/src/hooks.server.ts`: server hooks
- `sveltekit-frontend/src/hooks.client.ts`: client hooks
- `sveltekit-frontend/src/mcp/trace-mcp-server.ts`: TRACE MCP

**Configuration:**
- `sveltekit-frontend/src/lib/server/env.server.ts`: service URLs/env
- `sveltekit-frontend/drizzle.config.ts`: Drizzle (tablesFilter)
- `sveltekit-frontend/unocss.config.ts`, `svelte.config.js`, `vite.config.ts`
- `docs/architecture/runtime-ownership-registry.json`: capability owners
- `.opencode/opencode.jsonc`: OpenCode/MCP config

**Core Logic:**
- `src/lib/server/retrieval/search-runtime.ts`: fusion owner
- `src/lib/server/retrieval/orchestrator.ts`: retrieval boundary

**Testing:**
- Co-located `*.spec.ts` next to source; `sveltekit-frontend/tests/` (e2e under `tests/e2e/`, route stubs `tests/routes/auto/`); `python/tests/test_*.py`; `scripts/atlas/*.test.mjs`

## Naming Conventions

**Files:**
- Versioned contracts: kebab-case + `-v1` suffix: `scene-object-registry-v1.ts`
- Tests: `<name>.spec.ts` (TS), `<name>.test.mjs` (scripts), `test_<name>.py` (Python)
- Svelte components: PascalCase `.svelte`; rune stores `.svelte.ts`
- Python: snake_case with `_v1` suffix: `atlas_yolox_nano_v1.py`

**Directories:**
- kebab-case; SvelteKit groups in parentheses: `(app)`, `(admin)`

## Where to Add New Code

**New UI feature:**
- Page: `sveltekit-frontend/src/routes/(app)/<feature>/+page.svelte`
- Components: `sveltekit-frontend/src/lib/components/<area>/`
- Tests: co-located `*.spec.ts`; e2e `sveltekit-frontend/tests/e2e/`

**New API endpoint:**
- `sveltekit-frontend/src/routes/api/<area>/+server.ts` (Zod-validate; stable GET shape)

**New server module:**
- `sveltekit-frontend/src/lib/server/<domain>/<name>-v1.ts` + `<name>-v1.spec.ts`

**New Atlas capability:**
- First grep `packages/parent-atlas/src/core/`, `packages/atlas-core/src/`; implement in `scripts/atlas/`; mirror to `packages/` after validation

**New reconstruction contract:** `sveltekit-frontend/src/lib/reconstruction/`

**Utilities:** `sveltekit-frontend/src/lib/utils/` (client/shared), `src/lib/server/utils/` (server)

**Migrations:** `sveltekit-frontend/drizzle/manual/*.sql` with `IF NOT EXISTS`; never `drizzle-kit push`

## Special Directories

**`deeds_labs/`, `.tmp/`:** Generated/archive, gitignored, not committed
**`sveltekit-frontend/.svelte-kit/`, `build/`:** Generated, not committed
**`docs/reports/`:** Receipts (archive before overwrite to `docs/reports/archive/`), committed
**`src/lib/shims/`:** Browser shims, must be preserved
**`openwiki/`:** Generated wiki, do not hand-edit

---

*Structure analysis: 2026-11-28*
