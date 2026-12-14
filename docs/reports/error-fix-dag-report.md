# Error-Fix DAG Report
_Generated: 2026-12-14T00:27:35.451Z_

**Total findings:** 30  |  **Active error states:** 1

## Recommended Fix Order

| Order | State | Severity | Findings | Root Score | Downstream |
|-------|-------|----------|----------|------------|------------|
| 5 | **Schema Mismatch** | medium | 30 | 0.2 | — |

## HMM States

### 5. Schema Mismatch

Drizzle schema column type does not match the live Postgres column type.

**Validation commands:**
- `npm run db:check`
- `npm run audit:contracts`
- `npm run test:network-contracts`

**Findings (30):**
- `contract:drizzle-meta-stale_migration-035-6f4602d2`
- `contract:drizzle-meta-stale_migration-036-68651803`
- `contract:drizzle-meta-stale_migration-037-a99f92ab`
- `contract:drizzle-meta-stale_migration-038-ee4af613`
- `contract:drizzle-meta-stale_migration-039-4ee9f3c7`
- _… 25 more_
