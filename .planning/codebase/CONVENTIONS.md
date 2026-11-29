# Coding Conventions

**Analysis Date:** 2026-11-28

## Naming Patterns

**Files:**
- Versioned contract modules use kebab-case with a `-vN` suffix, e.g. `sveltekit-frontend/src/lib/server/atlas/retrieval/atlas-retrieval-admission-v1.ts`. A breaking change adds a new `-v2` file; it does not edit v1 in place.
- Svelte components are PascalCase (`Evidence3DModal.svelte`, `DepthReliefViewer.svelte`). Rune stores live in `*.svelte.ts`.
- Routes follow SvelteKit (`+server.ts`, `+page.svelte`, `+page.server.ts`).
- Repo scripts in `scripts/atlas/` are kebab-case `.mjs`/`.mts` with a `-v1` suffix (`service-capability-rank-v1.mjs`).
- Python modules are snake_case with a `_v1` suffix (`python/atlas_graph_runtime/obo_taxonomy_topk_helpers_v1.py`).
- Go tests: `*_test.go` next to source in `services/go-retrieval-service/`.

**Functions:**
- camelCase with a version suffix on contract functions: `admitRetrievalForTaskV1`, `attachOntologyProposalsToAdmittedCandidatesV1`.
- Python: snake_case with `_v1` (`parse_obo_terms_v1`, `rank_recommendation_topk_v1`).

**Variables:**
- camelCase. Module constants are SCREAMING_SNAKE (`RETRIEVAL_BACKENDS_V1`, `FAST_AST_SCORE_CAP`).
- Unused vars/args are prefixed `_` (ESLint `argsIgnorePattern: '^_'`).

**Types:**
- PascalCase with version suffix: `AtlasRetrievalHitV1`, `BackendHealthStatusV1`.
- Zod schema named `<Type>Schema`, with the type inferred from it: `export type AtlasRetrievalHitV1 = z.infer<typeof AtlasRetrievalHitV1Schema>`.
- Literal enums as `as const` tuples plus a derived union: `export type RetrievalBackendV1 = (typeof RETRIEVAL_BACKENDS_V1)[number]`.
- Drizzle types come from `$inferSelect` / `$inferInsert`, never a parallel type layer.

## Code Style

**Formatting:**
- Prettier, config `sveltekit-frontend/.prettierrc`: `singleQuote: true`, `semi: true`, `printWidth: 100`, `tabWidth: 2`, `trailingComma: "es5"`, `arrowParens: "always"`, `endOfLine: "lf"`, `prettier-plugin-svelte`.
- Many newer `src/lib/server/atlas/**` files use tabs and no trailing commas in practice. Match the surrounding file; don't reformat unrelated files.

**Linting:**
- ESLint flat config `sveltekit-frontend/eslint.config.mjs`: typescript-eslint + `eslint-plugin-svelte` recommended + prettier; `@typescript-eslint/no-unused-vars` is `warn`; TS/Svelte files use `projectService: true`.
- `npm run lint`, `npm run lint:svelte` (`scripts/lint-svelte-v1.mjs`).

**Type checking:**
- Authoritative gate: `npm run check` (full `svelte-check`, slow). `npm run check:fast` (`--incremental`) and `npm run check:native` (`svelte-check-native`) are pre-checks only; `check:fast` has hidden real errors before.
- Scripts: `npm run check:scripts:stable` (`tsc -p tsconfig.scripts.json`).

## Svelte 5 (required)

- Runes only: `$state`, `$derived`, `$derived.by`, `$effect`, `$props`, `$bindable`. Never `export let`, `$:`, `on:click`, `<slot>`, `createEventDispatcher`.
- Events as attributes (`onclick={fn}`); content as `{#snippet}` + `{@render}`.
- Bits UI v2 namespace imports (`import { Dialog } from 'bits-ui'`), `child` snippet pattern, no melt-ui builders.
- `import Button from '$lib/components/ui/Button.svelte'`.
- UnoCSS utilities with static class strings (dynamic expressions are not extracted).
- Global `$state` in `.svelte.ts` is client-only; per-request server state goes in `event.locals`.

## Import Organization

**Order:**
1. Test/framework imports (`vitest`, `@sveltejs/kit`)
2. Node built-ins with `node:` prefix (`node:fs`, `node:path`)
3. Third-party (`zod`, `drizzle-orm`)
4. `$lib/...` aliases
5. Relative imports

**Extensions:** use `.js` on relative and `$lib` imports to `.ts` sources (`from './atlas-retrieval-admission-v1.js'`). `vitest.config.ts` has a `sourceJsSpecifierFallback` plugin that maps them to `.ts`. Exception: `import { db } from '$lib/server/db/client'` (no extension).

**Path Aliases:**
- `$lib` -> `sveltekit-frontend/src/lib`. Not available to `tsx` run from the repo root; run such scripts from `sveltekit-frontend/`.

## Error Handling

**Patterns:**
- Validate every `request.json()` with Zod; prefer `.strict()` objects.
- Fail closed: missing identity/revision (`packet_key`, `source_ref`, `sourceRevision`, `workspaceRevision`) returns an explicit rejection/`UNRESOLVED`, never a default value. See the invariants header in `atlas-retrieval-admission-v1.ts`.
- GET API routes return the same top-level keys on failure with empty defaults and HTTP 200 (degraded response contract). Mutating routes may return `{ error }`.
- Page `load()` uses a `safe(promise, fallback)` helper and a `loadError` field instead of `throw error(500)`. `throw redirect()` stays for auth.
- Optional services degrade gracefully (gRPC -> HTTP -> inline TS); embedding/backfill writers must not substitute placeholder vectors.
- Statuses use the evidence vocabulary (`CREATED`, `WIRED`, `DRY_RUN_PROVEN`, `APPLY_PROVEN`, `NOT_PROVEN`, `BLOCKED`); never upgrade a status without a receipt.

## Logging

**Framework:** `console` is widely used. Logger modules also exist (`sveltekit-frontend/src/lib/server/logger.ts`, `production-logger.ts`); how widely each is used was not measured.

**Patterns:**
- Long-running scripts write bounded output via `sveltekit-frontend/scripts/lib/bounded-output.mjs` and support `--quiet` / `--summary-only`.
- Scripts write JSON receipts (`docs/reports/...` or `.tmp/atlas/...`); archive an existing receipt before overwriting.
- Never log credentials or persist hidden reasoning / KV cache / tensors.

## Comments

**When to Comment:**
- Every contract module starts with a block comment naming the contract ID (e.g. `atlas.retrieval-admission.v1`) and its invariants.
- Comments explain why (decisions, incidents, dates) — see the inline notes in `vitest.config.ts` aliases.

**JSDoc/TSDoc:**
- Module-level doc blocks are common; per-function JSDoc is occasional.

## Function Design

**Size:** small pure functions for validation/fusion; I/O at the edges.

**Parameters:** a single typed input object (`admitRetrievalForTaskV1({ taskId, expectedRepositoryRevision, hits, ... })`).

**Return Values:** structured result objects carrying status and reason codes rather than throwing; `readonly` fields on interfaces.

## Module Design

**Exports:** named exports only; export schema, type and function together from the contract module.

**Barrel Files:** rare; import the specific module.

**Ownership:** before adding a module, grep `packages/parent-atlas/src/core/`, `packages/atlas-core/src/`, then `scripts/atlas/` and `sveltekit-frontend/src` for an existing owner (`docs/architecture/runtime-ownership-registry.json`, `npm run atlas:audit:ownership`). New Atlas work lands in `scripts/atlas/` first; `packages/` is a mirror.

## CLI scripts

- Entry guard: `if (process.argv[1] === fileURLToPath(import.meta.url)) main()` (the `file://` string comparison never matches on Windows).
- Dry-run by default; writes need explicit flags/env (`--apply`, `*_APPLY_AUTHORIZED=1`), rehearsal with `ROLLBACK`, and readback.
- ioredis: options object (`host/port/password`), `lazyConnect`, an `error` listener; never a password-bearing URL.

---

*Convention analysis: 2026-11-28*
