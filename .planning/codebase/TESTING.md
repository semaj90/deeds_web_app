# Testing Patterns

**Analysis Date:** 2026-11-28

## Test Framework

**Runner:**
- Vitest, main config `sveltekit-frontend/vitest.config.ts` (jsdom environment, `globals: true`, `testTimeout`/`hookTimeout` 30000, setup files `src/test-setup.ts` and `tests/setup.ts`).
- Other configs: `vitest.config.integration.ts`, `vitest.config.live-integration.ts`, `vitest.lane-contracts.config.ts`, `vitest.latent256.config.ts`, `vitest.library-ingestion.config.ts`.
- Playwright for E2E: `playwright.config.ts` plus about 20 variants (`playwright.quick.config.ts`, `playwright.smoke.config.js`, `playwright.qa.config.ts`, ...).
- Node built-in test runner for `.mjs` scripts (`node --test scripts/atlas/*.test.mjs`).
- pytest for Python (`python/tests/`, about 200 files, plus `python/test_*.py`).
- `go test` in `services/go-retrieval-service/`.

**Assertion Library:**
- Vitest `expect`; `@testing-library/svelte` for components (`svelteTesting()` plugin); plain `assert` in pytest.

**Run Commands:**
```bash
cd sveltekit-frontend && npm run test:run          # all Vitest
cd sveltekit-frontend && npx vitest run path/to/x.spec.ts   # one file
cd sveltekit-frontend && npm test                  # watch mode
cd sveltekit-frontend && npx vitest run --coverage # coverage (v8)
npm run test:lane-contracts                         # lane contract suite
npx playwright test --config playwright.quick.config.ts
node --test scripts/atlas/ldr-report-v1.test.mjs
pytest python/tests/test_obo_taxonomy_topk_helpers_v1.py
cd services/go-retrieval-service && go test ./...
```

## Test File Organization

**Location:**
- Colocated: `foo-v1.spec.ts` next to `foo-v1.ts` under `sveltekit-frontend/src/**`.
- Route specs sit beside the route: `src/routes/api/health/database/server.route.spec.ts`.
- Legacy/cross-cutting Vitest specs in `sveltekit-frontend/tests/*.spec.ts` must be listed explicitly in `vitest.config.ts` `include` (the `tests/` folder also holds Playwright files). `tests/atlas/**` is globbed.
- Auto-generated route stubs: `tests/routes/auto/` (`scripts/generate-route-test-stubs.mjs`).
- Playwright: `sveltekit-frontend/tests/e2e/` (~100 files).
- Mocks for broken/optional packages: `sveltekit-frontend/tests/__mocks__/` (huggingface-transformers, onnxruntime-web, nodejs-whisper), wired through `test.alias`.

**Naming:**
- `*.spec.ts` (main), `*.test.ts` (some), `*.integration.spec.ts` (needs a real service, gated), `*.scratch.spec.ts` (opt-in live runs, e.g. `src/lib/server/investigation/investigation-e2e.scratch.spec.ts`), `*.retirement.spec.ts` (guards retired lanes).

**Structure:**
```
src/lib/server/atlas/retrieval/
  atlas-retrieval-admission-v1.ts
  atlas-retrieval-admission-v1.spec.ts
```

## Test Structure

**Suite Organization:**
```typescript
import { describe, expect, it } from 'vitest';
import { admitRetrievalForTaskV1, type AtlasRetrievalHitV1 } from './atlas-retrieval-admission-v1.js';

const SRC_REV = `sha256:${'a'.repeat(64)}`;

function makeHit(overrides: Partial<AtlasRetrievalHitV1> = {}): AtlasRetrievalHitV1 {
	return { taskId: 'T', stableKey: 'src/x.ts', packetKey: 'packet:abc123', sourceRevision: SRC_REV, /* ... */ ...overrides };
}

describe('atlas.retrieval-admission.v1', () => {
	it('promotes PROVEN only when all gates pass', () => { /* ... */ });
});
```

**Patterns:**
- `describe` named after the contract ID; `it` names state the behavior, including fail-closed cases.
- Setup in `beforeEach` with `vi.clearAllMocks()`.
- Server-only specs put `// @vitest-environment node` on line 1 (default env is jsdom).
- Assert exact shapes (e.g. sorted top-level key lists for the degraded GET response contract).

## Mocking

**Framework:** Vitest `vi`.

**Patterns:**
```typescript
const mocks = vi.hoisted(() => ({ dbExecute: vi.fn(), getPoolStatus: vi.fn(() => ({ poolHealthy: true })) }));

vi.mock('$lib/server/db/client', () => ({ db: { execute: mocks.dbExecute }, getPoolStatus: mocks.getPoolStatus }));
vi.mock('drizzle-orm', () => ({ sql: (...parts: unknown[]) => parts }));

import { GET } from './+server';

const res = await GET({ locals: { user: { id: 'test-user' } } } as never);
```
(from `src/routes/api/health/database/server.route.spec.ts`; see also `src/lib/server/atlas/atlas-semantic-tools.spec.ts` with `vi.mocked(fn).mockResolvedValueOnce(...)`).

**What to Mock:**
- DB client, Redis/Valkey, gRPC/HTTP clients (`$lib/server/grpc/*`, `$lib/server/mcp/*`), LLM calls.
- If you mock `$lib/server/env.server.js`, supply every var a transitively imported module reads at import time (e.g. `ROTORQUANT_MODEL_PATH`).

**What NOT to Mock:**
- The pure contract/validator under test, Zod schemas, and fusion/ranking math.

## Fixtures and Factories

**Test Data:**
```typescript
const REPO_REV = 'git:4ae8253ab6e7';
const SRC_REV = `sha256:${'a'.repeat(64)}`;
function makeHit(overrides = {}) { return { ...defaults, ...overrides }; }
```
- Use well-formed revision strings (`sha256:<64 hex>`), never `0` or empty identity.
- Python tests read real repo fixtures (e.g. `.okf/ontologies/atlas-domain-and-language-terms-v1.obo`) and use numpy arrays inline.

**Location:**
- Inline factories in each spec; shared mocks in `sveltekit-frontend/tests/__mocks__/`.

## Coverage

**Requirements:** none enforced.

**View Coverage:**
```bash
cd sveltekit-frontend && npx vitest run --coverage   # v8; text, json, html reporters
```

## Test Types

**Unit Tests:**
- Pure contract/validator specs colocated in `src/lib/**`; fast, no network.

**Integration Tests:**
- `*.integration.spec.ts` gated by env, e.g. `const enabled = process.env.ATLAS_SSE_SCRATCH_DB_TEST === '1'; describe.skipIf(!enabled)(...)` in `src/lib/server/analysis/analysis-job-progress-events-v1.integration.spec.ts`. Use a disposable DB, never live data.
- `npm run test:lane:live-integration` uses `vitest.config.live-integration.ts`.

**E2E Tests:**
- Playwright in `sveltekit-frontend/tests/e2e/`. For broken UI, write a forensic spec capturing `console`, `pageerror`, `request`, `response`, `requestfailed` (template `tests/e2e/upload-button-diagnostic.spec.ts`).
- `PLAYWRIGHT_SKIP_GLOBAL_SETUP=true` skips the seeding global setup.

## Common Patterns

**Async Testing:**
```typescript
it('returns degraded shape when DB fails', async () => {
	mocks.dbExecute.mockRejectedValueOnce(new Error('down'));
	const res = await getHealth();
	expect(Object.keys(await res.json()).sort()).toEqual(expectedKeys);
});
```

**Error Testing:**
```typescript
it('rejects a hit with a mismatched source revision', () => {
	const res = admitRetrievalForTaskV1({ /* ... */ hits: [makeHit({ sourceRevision: 'sha256:' + 'b'.repeat(64) })] });
	expect(res.status).not.toBe('PROVEN');
});
```

## Rules

- A passing unit test is not end-to-end proof; don't mark OpenSpec tasks DONE on it alone.
- Never delete working tests or scripts; move them to `scripts/tests/` or archive.
- Run the narrowest relevant spec first, then `npm run check` as the type gate.

---

*Testing analysis: 2026-11-28*
